//go:build darwin

package maccapture

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
)

//go:embed helper_darwin.objc
var helperObjCSource []byte

const (
	helperMagic        = "LPMC"
	helperHeaderBytes  = 20
	helperStartTimeout = 6 * time.Second
	maxPacketBytes     = 16 << 20
)

var (
	helperBuildMu      sync.Mutex
	helperBinCached    string
	permissionPrompted atomic.Bool
)

// Session captures the MuMu emulator window via macOS ScreenCaptureKit and
// encodes H.264 on Apple Silicon / macOS hardware via VideoToolbox using a
// dedicated helper process (keeping the Go module 100% pure Go / CGO-free).
type Session struct {
	cmd       *exec.Cmd
	stdin     io.WriteCloser
	stdout    io.ReadCloser
	reader    *bufio.Reader
	logger    *slog.Logger
	width     int
	height    int
	winWidth  int
	winHeight int
	stdinMu   sync.Mutex
	closeOnce sync.Once
	closed    chan struct{}
}

// Start launches the ScreenCaptureKit + VideoToolbox capture helper targeting
// the running MuMu emulator window.
func Start(ctx context.Context, opts Options) (*Session, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if opts.Logger == nil {
		opts.Logger = slog.Default()
	}
	if opts.MaxFPS <= 0 {
		opts.MaxFPS = 60
	}
	if opts.BitRate <= 0 {
		opts.BitRate = 4_000_000
	}

	if !HasScreenRecordingPermission() {
		if permissionPrompted.CompareAndSwap(false, true) {
			opts.Logger.Info("requesting macOS Screen Recording permission from host app")
			RequestScreenRecordingPermission()
		}
		return nil, ErrPermissionDenied
	}

	binPath, err := ensureHelperBinary(ctx)
	if err != nil {
		return nil, fmt.Errorf("prepare maccapture helper: %w", err)
	}

	args := []string{
		"--max-size", strconv.Itoa(opts.MaxSize),
		"--max-fps", strconv.Itoa(opts.MaxFPS),
		"--bitrate", strconv.Itoa(opts.BitRate),
		"--dev-w", strconv.Itoa(opts.DeviceWidth),
		"--dev-h", strconv.Itoa(opts.DeviceHeight),
	}
	cmd := exec.Command(binPath, args...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("maccapture stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("maccapture stdout pipe: %w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, fmt.Errorf("maccapture stderr pipe: %w", err)
	}
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		_ = stderr.Close()
		return nil, fmt.Errorf("start maccapture helper: %w", err)
	}

	var stderrBuf bytes.Buffer
	var stderrMu sync.Mutex
	stderrDone := make(chan struct{})
	go func() {
		defer close(stderrDone)
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			line := sc.Text()
			stderrMu.Lock()
			if stderrBuf.Len() < 4096 {
				stderrBuf.WriteString(line)
				stderrBuf.WriteByte('\n')
			}
			stderrMu.Unlock()
			if strings.HasPrefix(line, "INFO:") {
				opts.Logger.Info("maccapture hardware capture active", "detail", strings.TrimPrefix(line, "INFO:"))
			} else if strings.HasPrefix(line, "ERR:") {
				opts.Logger.Debug("maccapture helper message", "detail", line)
			}
		}
	}()

	reader := bufio.NewReaderSize(stdout, 256*1024)
	type helloResult struct {
		hdr [helperHeaderBytes]byte
		err error
	}
	helloCh := make(chan helloResult, 1)
	go func() {
		var res helloResult
		_, res.err = io.ReadFull(reader, res.hdr[:])
		helloCh <- res
	}()

	var hdr [helperHeaderBytes]byte
	startTimer := time.NewTimer(helperStartTimeout)
	defer startTimer.Stop()
	select {
	case res := <-helloCh:
		if res.err != nil {
			_ = stdin.Close()
			_ = cmd.Wait()
			<-stderrDone
			stderrMu.Lock()
			msg := strings.TrimSpace(stderrBuf.String())
			stderrMu.Unlock()
			return nil, classifyHelperError(msg, res.err)
		}
		hdr = res.hdr
	case <-startTimer.C:
		_ = stdin.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, fmt.Errorf("maccapture helper handshake timed out")
	case <-ctx.Done():
		_ = stdin.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, ctx.Err()
	}

	if string(hdr[0:4]) != helperMagic {
		_ = stdin.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, fmt.Errorf("maccapture helper invalid header magic %q", string(hdr[0:4]))
	}

	s := &Session{
		cmd:       cmd,
		stdin:     stdin,
		stdout:    stdout,
		reader:    reader,
		logger:    opts.Logger,
		width:     int(binary.BigEndian.Uint32(hdr[4:8])),
		height:    int(binary.BigEndian.Uint32(hdr[8:12])),
		winWidth:  int(binary.BigEndian.Uint32(hdr[12:16])),
		winHeight: int(binary.BigEndian.Uint32(hdr[16:20])),
		closed:    make(chan struct{}),
	}
	return s, nil
}

func classifyHelperError(stderr string, fallback error) error {
	for _, line := range strings.Split(stderr, "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "ERR:PERMISSION:"):
			return fmt.Errorf("%w: %s", ErrPermissionDenied, strings.TrimPrefix(line, "ERR:PERMISSION:"))
		case strings.HasPrefix(line, "ERR:NO_WINDOW:"):
			return fmt.Errorf("%w: %s", ErrWindowNotFound, strings.TrimPrefix(line, "ERR:NO_WINDOW:"))
		case strings.HasPrefix(line, "ERR:"):
			return fmt.Errorf("maccapture: %s", strings.TrimPrefix(line, "ERR:"))
		}
	}
	if stderr != "" {
		return fmt.Errorf("maccapture helper failed: %s", stderr)
	}
	return fmt.Errorf("maccapture helper failed: %w", fallback)
}

// ReadVideoPacket reads the next framed Annex-B H.264 packet from the helper.
func (s *Session) ReadVideoPacket() (scrcpy.PacketHeader, []byte, error) {
	var raw [12]byte
	if _, err := io.ReadFull(s.reader, raw[:]); err != nil {
		return scrcpy.PacketHeader{}, nil, err
	}
	hdr := scrcpy.PacketHeader{
		PTSAndFlags: binary.BigEndian.Uint64(raw[0:8]),
		Size:        binary.BigEndian.Uint32(raw[8:12]),
	}
	if hdr.Size == 0 || hdr.Size > maxPacketBytes {
		return scrcpy.PacketHeader{}, nil, fmt.Errorf("maccapture invalid packet size: %d", hdr.Size)
	}
	payload := make([]byte, hdr.Size)
	if _, err := io.ReadFull(s.reader, payload); err != nil {
		return scrcpy.PacketHeader{}, nil, err
	}
	return hdr, payload, nil
}

// FrameSize returns the encoded video dimensions.
func (s *Session) FrameSize() (int, int) {
	return s.width, s.height
}

// WindowSize returns the captured macOS MuMu window dimensions in points.
func (s *Session) WindowSize() (int, int) {
	return s.winWidth, s.winHeight
}

// ResetVideo requests an immediate hardware IDR keyframe from VideoToolbox.
func (s *Session) ResetVideo() error {
	s.stdinMu.Lock()
	defer s.stdinMu.Unlock()
	if s.stdin == nil {
		return io.ErrClosedPipe
	}
	_, err := s.stdin.Write([]byte{'K'})
	return err
}

// Close terminates the helper process and releases pipes cleanly.
func (s *Session) Close() error {
	s.closeOnce.Do(func() {
		close(s.closed)
		s.stdinMu.Lock()
		if s.stdin != nil {
			_, _ = s.stdin.Write([]byte{'Q'})
			_ = s.stdin.Close()
			s.stdin = nil
		}
		s.stdinMu.Unlock()
		if s.stdout != nil {
			_ = s.stdout.Close()
		}
		if s.cmd != nil && s.cmd.Process != nil {
			done := make(chan struct{})
			go func() {
				_ = s.cmd.Wait()
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(1500 * time.Millisecond):
				_ = s.cmd.Process.Kill()
				<-done
			}
		}
	})
	return nil
}

func ensureHelperBinary(ctx context.Context) (string, error) {
	helperBuildMu.Lock()
	defer helperBuildMu.Unlock()

	if helperBinCached != "" {
		if info, err := os.Stat(helperBinCached); err == nil && !info.IsDir() {
			return helperBinCached, nil
		}
		helperBinCached = ""
	}

	// Prefer a pre-built helper bundled alongside the executable when present.
	if exe, err := os.Executable(); err == nil {
		bundled := filepath.Join(filepath.Dir(exe), "maccapture-helper")
		if info, err := os.Stat(bundled); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
			helperBinCached = bundled
			return bundled, nil
		}
	}

	sum := sha256.Sum256(helperObjCSource)
	hash := hex.EncodeToString(sum[:6])
	cacheBase, err := os.UserCacheDir()
	if err != nil || cacheBase == "" {
		cacheBase = os.TempDir()
	}
	dir := filepath.Join(cacheBase, "la-pluma")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	target := filepath.Join(dir, "maccapture-helper-"+hash)
	if info, err := os.Stat(target); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
		helperBinCached = target
		return target, nil
	}

	clangPath, err := exec.LookPath("clang")
	if err != nil {
		return "", fmt.Errorf("clang not available: %w", err)
	}
	tmpDir, err := os.MkdirTemp(dir, "maccap-build-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmpDir)

	tmpBin := filepath.Join(tmpDir, "maccapture-helper")

	buildCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(buildCtx, clangPath,
		"-x", "objective-c",
		"-O2", "-fobjc-arc",
		"-framework", "ScreenCaptureKit",
		"-framework", "VideoToolbox",
		"-framework", "CoreMedia",
		"-framework", "CoreVideo",
		"-framework", "CoreGraphics",
		"-framework", "Foundation",
		"-o", tmpBin,
		"-",
	)
	cmd.Stdin = bytes.NewReader(helperObjCSource)
	if out, err := cmd.CombinedOutput(); err != nil {
		return "", fmt.Errorf("compile maccapture helper: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	if err := os.Chmod(tmpBin, 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(tmpBin, target); err != nil {
		return "", err
	}
	helperBinCached = target
	return target, nil
}
