package scrcpy

import (
	"bufio"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"log/slog"
	"math"
	"math/rand/v2"
	"net"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/adb"
	"github.com/mps233/la-pluma/go/internal/infra/process"
)

const (
	CodecH264 uint32 = 0x68323634
	CodecH265 uint32 = 0x68323635
	CodecAV1  uint32 = 0x00617631

	FlagSession  uint64 = 1 << 63
	FlagConfig   uint64 = 1 << 62
	FlagKeyFrame uint64 = 1 << 61
	PTSMask      uint64 = FlagKeyFrame - 1

	CtrlInjectKeycode     byte = 0
	CtrlInjectText        byte = 1
	CtrlInjectTouchEvent  byte = 2
	CtrlInjectScrollEvent byte = 3
	CtrlGetClipboard      byte = 8
	CtrlSetClipboard      byte = 9
	CtrlSetDisplayPower   byte = 10
	CtrlResetVideo        byte = 17

	DeviceMsgClipboard    byte = 0
	DeviceMsgAckClipboard byte = 1
	MaxClipboardBytes          = 262130

	TouchActionDown   = 0
	TouchActionUp     = 1
	TouchActionMove   = 2
	TouchActionCancel = 3
	KeyActionDown     = 0
	KeyActionUp       = 1
	KeycodeHome       = 3
	KeycodeBack       = 4
	KeycodeAppSwitch  = 187

	defaultServerVersion = "5.2"
	defaultBitRate       = 8_000_000
	connectTimeout       = 10 * time.Second
	remoteServerPath     = "/data/local/tmp/scrcpy-server.jar"
	deviceNameBytes      = 64
)

type VideoHeader struct {
	Codec, Width, Height uint32
}
type PacketHeader struct {
	PTSAndFlags uint64
	Size        uint32
}

func (h PacketHeader) IsSession() bool  { return h.PTSAndFlags&FlagSession != 0 }
func (h PacketHeader) IsConfig() bool   { return h.PTSAndFlags&FlagConfig != 0 }
func (h PacketHeader) IsKeyFrame() bool { return h.PTSAndFlags&FlagKeyFrame != 0 }
func (h PacketHeader) PTS() uint64      { return h.PTSAndFlags & PTSMask }

func ReadCodecID(r io.Reader) (uint32, error) {
	var b [4]byte
	if _, err := io.ReadFull(r, b[:]); err != nil {
		return 0, fmt.Errorf("read codec id: %w", err)
	}
	return binary.BigEndian.Uint32(b[:]), nil
}

func ReadSessionHeader(r io.Reader) (PacketHeader, uint32, uint32, bool, error) {
	var b [12]byte
	if _, err := io.ReadFull(r, b[:]); err != nil {
		return PacketHeader{}, 0, 0, false, fmt.Errorf("read session header: %w", err)
	}
	h := PacketHeader{PTSAndFlags: binary.BigEndian.Uint64(b[0:8]), Size: binary.BigEndian.Uint32(b[8:12])}
	if !h.IsSession() {
		return PacketHeader{}, 0, 0, false, fmt.Errorf("expected session header, got flags %016x", h.PTSAndFlags)
	}
	return h, binary.BigEndian.Uint32(b[4:8]), binary.BigEndian.Uint32(b[8:12]), b[3]&1 != 0, nil
}

func ReadVideoHeader(r io.Reader) (VideoHeader, error) {
	codec, err := ReadCodecID(r)
	if err != nil {
		return VideoHeader{}, err
	}
	_, w, h, _, err := ReadSessionHeader(r)
	return VideoHeader{Codec: codec, Width: w, Height: h}, err
}

func ReadPacketHeader(r io.Reader) (PacketHeader, error) {
	var b [12]byte
	if _, err := io.ReadFull(r, b[:]); err != nil {
		return PacketHeader{}, err
	}
	return PacketHeader{PTSAndFlags: binary.BigEndian.Uint64(b[0:8]), Size: binary.BigEndian.Uint32(b[8:12])}, nil
}

const maxDirectPacketAlloc = 256 << 10

func ReadVideoPacket(r io.Reader) (PacketHeader, []byte, *PacketHeader, error) {
	return readVideoPacketInto(r, nil)
}

func readVideoPacketInto(r io.Reader, reuse []byte) (PacketHeader, []byte, *PacketHeader, error) {
	h, err := ReadPacketHeader(r)
	if err != nil {
		return PacketHeader{}, nil, nil, err
	}
	if h.IsSession() {
		return h, nil, &h, nil
	}
	if h.Size > 64<<20 {
		return PacketHeader{}, nil, nil, fmt.Errorf("scrcpy packet too large: %d", h.Size)
	}
	data, err := readPacketPayload(r, h.Size, reuse)
	if err != nil {
		return PacketHeader{}, nil, nil, fmt.Errorf("read packet data: %w", err)
	}
	return h, data, nil, nil
}

// readPacketPayload reads exactly size bytes from r, reusing dst when it has
// sufficient capacity. For large declared sizes (> maxDirectPacketAlloc) that
// exceed dst's capacity, it grows progressively as bytes arrive so a truncated
// or corrupted header cannot trigger an upfront 64 MiB allocation.
func readPacketPayload(r io.Reader, size uint32, dst []byte) ([]byte, error) {
	n := int(size)
	if n == 0 {
		if dst != nil {
			return dst[:0], nil
		}
		return []byte{}, nil
	}
	if size <= maxDirectPacketAlloc || cap(dst) >= n {
		buf := dst
		if cap(buf) < n {
			buf = make([]byte, n)
		} else {
			buf = buf[:n]
		}
		if _, err := io.ReadFull(r, buf); err != nil {
			return nil, err
		}
		return buf, nil
	}
	buf := make([]byte, 0, 32<<10)
	var chunk [32 << 10]byte
	remaining := n
	for remaining > 0 {
		want := min(remaining, len(chunk))
		readN, err := r.Read(chunk[:want])
		if readN > 0 {
			buf = append(buf, chunk[:readN]...)
			remaining -= readN
		}
		if err != nil {
			if err == io.EOF && remaining == 0 {
				break
			}
			if err == io.EOF {
				return nil, io.ErrUnexpectedEOF
			}
			return nil, err
		}
	}
	return buf, nil
}

func WriteKeycode(w io.Writer, action, keycode, repeat, metaState int) error {
	var b [14]byte
	b[0], b[1] = CtrlInjectKeycode, byte(action)
	binary.BigEndian.PutUint32(b[2:6], uint32(keycode))
	binary.BigEndian.PutUint32(b[6:10], uint32(repeat))
	binary.BigEndian.PutUint32(b[10:14], uint32(metaState))
	_, err := w.Write(b[:])
	return err
}

func WriteTouch(w io.Writer, action int, pointerID uint64, x, y int32, width, height uint16, pressure float32, actionButton, buttons int) error {
	var b [32]byte
	b[0], b[1] = CtrlInjectTouchEvent, byte(action)
	binary.BigEndian.PutUint64(b[2:10], pointerID)
	binary.BigEndian.PutUint32(b[10:14], uint32(x))
	binary.BigEndian.PutUint32(b[14:18], uint32(y))
	binary.BigEndian.PutUint16(b[18:20], width)
	binary.BigEndian.PutUint16(b[20:22], height)
	binary.BigEndian.PutUint16(b[22:24], uint16(clampF32(pressure, 0, 1)*0xFFFF))
	binary.BigEndian.PutUint32(b[24:28], uint32(actionButton))
	binary.BigEndian.PutUint32(b[28:32], uint32(buttons))
	_, err := w.Write(b[:])
	return err
}

func WriteScroll(w io.Writer, x, y int32, width, height uint16, hScroll, vScroll float32, buttons int) error {
	var b [21]byte
	b[0] = CtrlInjectScrollEvent
	binary.BigEndian.PutUint32(b[1:5], uint32(x))
	binary.BigEndian.PutUint32(b[5:9], uint32(y))
	binary.BigEndian.PutUint16(b[9:11], width)
	binary.BigEndian.PutUint16(b[11:13], height)
	binary.BigEndian.PutUint16(b[13:15], uint16(int16(clampF32(hScroll/16, -1, 1)*0x7FFF)))
	binary.BigEndian.PutUint16(b[15:17], uint16(int16(clampF32(vScroll/16, -1, 1)*0x7FFF)))
	binary.BigEndian.PutUint32(b[17:21], uint32(buttons))
	_, err := w.Write(b[:])
	return err
}

func NormalizeTouchAction(action int) int {
	if action == TouchActionCancel {
		return TouchActionUp
	}
	return action
}

func WriteGetClipboard(w io.Writer, copyKey byte) error {
	_, err := w.Write([]byte{CtrlGetClipboard, copyKey})
	return err
}

func WriteSetClipboard(w io.Writer, sequence uint64, paste bool, text string) error {
	if len(text) > MaxClipboardBytes {
		return fmt.Errorf("clipboard text too large: %d", len(text))
	}
	b := make([]byte, 14+len(text))
	b[0] = CtrlSetClipboard
	binary.BigEndian.PutUint64(b[1:9], sequence)
	if paste {
		b[9] = 1
	}
	binary.BigEndian.PutUint32(b[10:14], uint32(len(text)))
	copy(b[14:], text)
	_, err := w.Write(b)
	return err
}

func WriteText(w io.Writer, text string) error {
	b := make([]byte, 5+len(text))
	b[0] = CtrlInjectText
	binary.BigEndian.PutUint32(b[1:5], uint32(len(text)))
	copy(b[5:], text)
	_, err := w.Write(b)
	return err
}

func clampF32(v, lo, hi float32) float32 {
	if math.IsNaN(float64(v)) {
		if lo <= 0 && 0 <= hi {
			return 0
		}
		return lo
	}
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// --- Session ---

type Options struct {
	ADB                                                       *adb.Client
	Serial, ServerPath, ServerVersion, VideoCodec             string
	BitRate, MaxSize, MaxFPS                                  int
	Control, Audio, NoVideo, ClipboardAutosync, TunnelForward bool
	Logger                                                    *slog.Logger
}

type Session struct {
	opts           Options
	adb            *adb.Client
	logger         *slog.Logger
	scid           uint32
	socket         string
	VideoHeader    VideoHeader
	Width, Height  int
	widthMu        sync.RWMutex
	videoConn      net.Conn
	ctrlConn       net.Conn
	video          *bufio.Reader
	videoBuf       []byte
	clipboardMu    sync.Mutex
	clipboard      string
	clipboardKnown bool
	clipboardCh    chan struct{}
	listener       net.Listener
	reverseUsed    bool
	forwardPort    int
	server         *process.Process
	ctrlMu         sync.Mutex
	mu             sync.Mutex
	closed         bool
}

func New(o Options) *Session {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.ServerVersion == "" {
		o.ServerVersion = defaultServerVersion
	}
	if o.BitRate <= 0 {
		o.BitRate = defaultBitRate
	}
	if o.VideoCodec == "" {
		o.VideoCodec = "h264"
	}
	if o.ADB == nil {
		o.ADB = adb.New("adb")
	}
	scid := rand.Uint32N(0x7fffffff) + 1
	return &Session{opts: o, adb: o.ADB, logger: o.Logger, scid: scid, socket: fmt.Sprintf("scrcpy_%08x", scid)}
}

func (s *Session) Start(ctx context.Context) error {
	if s.opts.Serial == "" {
		return fmt.Errorf("scrcpy: device serial is required")
	}
	if s.opts.ServerPath == "" {
		return fmt.Errorf("scrcpy: server jar path is required")
	}
	if _, err := os.Stat(s.opts.ServerPath); err != nil {
		return fmt.Errorf("scrcpy server jar: %w", err)
	}
	if err := s.adb.Push(ctx, s.opts.Serial, s.opts.ServerPath, remoteServerPath); err != nil {
		return fmt.Errorf("push scrcpy server: %w", err)
	}
	if err := s.setupTunnel(ctx); err != nil {
		return err
	}
	if err := s.startServer(); err != nil {
		s.cleanupTunnel(ctx)
		return err
	}
	if err := s.connectStreams(); err != nil {
		s.Close()
		return err
	}
	if s.opts.Control {
		s.startControlReader()
	}
	if !s.opts.NoVideo {
		if err := s.readDeviceNameAndHeader(); err != nil {
			s.Close()
			return err
		}
	}
	s.cleanupTunnel(ctx)
	return nil
}

func (s *Session) setupTunnel(ctx context.Context) error {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	local, remote := "tcp:"+strconv.Itoa(port), "localabstract:"+s.socket
	if s.opts.TunnelForward {
		ln.Close()
		if err := s.adb.Forward(ctx, s.opts.Serial, local, remote); err != nil {
			return fmt.Errorf("adb forward: %w", err)
		}
		s.forwardPort = port
		return nil
	}
	if err := s.adb.Reverse(ctx, s.opts.Serial, remote, local); err != nil {
		ln.Close()
		return fmt.Errorf("adb reverse: %w", err)
	}
	s.listener, s.reverseUsed = ln, true
	return nil
}

func (s *Session) startServer() error {
	args := []string{"-s", s.opts.Serial, "shell", "CLASSPATH=" + remoteServerPath, "app_process", "/", "com.genymobile.scrcpy.Server",
		s.opts.ServerVersion, fmt.Sprintf("scid=%08x", s.scid), "log_level=info",
		fmt.Sprintf("clipboard_autosync=%t", s.opts.ClipboardAutosync)}
	if s.opts.NoVideo {
		args = append(args, "video=false", "send_device_meta=false")
	} else {
		args = append(args, "video_codec_options=i-frame-interval:int=5,max-bframes:int=0,profile:int=65536,complexity:int=0,latency:int=0,repeat-previous-frame-after:long=100000")
		if s.opts.BitRate != defaultBitRate {
			args = append(args, fmt.Sprintf("video_bit_rate=%d", s.opts.BitRate))
		}
		if s.opts.VideoCodec != "h264" {
			args = append(args, "video_codec="+s.opts.VideoCodec)
		}
		if s.opts.MaxSize > 0 {
			args = append(args, fmt.Sprintf("max_size=%d", s.opts.MaxSize))
		}
		if s.opts.MaxFPS > 0 {
			args = append(args, fmt.Sprintf("max_fps=%d", s.opts.MaxFPS))
		}
	}
	if !s.opts.Audio {
		args = append(args, "audio=false")
	}
	if !s.opts.Control {
		args = append(args, "control=false")
	}
	if s.opts.TunnelForward {
		args = append(args, "tunnel_forward=true")
	}
	lw := &logWriter{logger: s.logger, prefix: "scrcpy-server"}
	srv, err := process.Start(s.adb.Path, args, process.Options{Stdout: lw, Stderr: lw})
	if err != nil {
		return fmt.Errorf("start scrcpy server: %w", err)
	}
	s.server = srv
	return nil
}

func (s *Session) connectStreams() error {
	open := func(label string) (net.Conn, error) {
		var (
			conn net.Conn
			err  error
		)
		if s.opts.TunnelForward {
			conn, err = net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", s.forwardPort), connectTimeout)
		} else {
			if tcp, ok := s.listener.(*net.TCPListener); ok {
				_ = tcp.SetDeadline(time.Now().Add(connectTimeout))
			}
			conn, err = s.listener.Accept()
		}
		if err != nil {
			return nil, fmt.Errorf("connect %s: %w", label, err)
		}
		if tcp, ok := conn.(*net.TCPConn); ok {
			_ = tcp.SetNoDelay(true)
			_ = tcp.SetReadBuffer(1 << 20)
		}
		return conn, nil
	}
	if !s.opts.NoVideo {
		video, err := open("video")
		if err != nil {
			return err
		}
		s.videoConn = video
	}
	if s.opts.Control {
		ctrl, err := open("control")
		if err != nil {
			if s.videoConn != nil {
				s.videoConn.Close()
			}
			return err
		}
		if s.opts.NoVideo && s.opts.TunnelForward {
			var dummy [1]byte
			if _, err := io.ReadFull(ctrl, dummy[:]); err != nil {
				ctrl.Close()
				return fmt.Errorf("read control forward dummy byte: %w", err)
			}
		}
		s.ctrlConn = ctrl
	}
	return nil
}

func (s *Session) startControlReader() {
	s.mu.Lock()
	conn := s.ctrlConn
	if s.clipboardCh == nil {
		s.clipboardCh = make(chan struct{}, 1)
	}
	s.mu.Unlock()
	if conn != nil {
		go s.readControlLoop(bufio.NewReader(conn))
	}
}

func (s *Session) readControlLoop(r *bufio.Reader) {
	for {
		msgType, err := r.ReadByte()
		if err != nil {
			return
		}
		switch msgType {
		case DeviceMsgClipboard:
			var lb [4]byte
			if _, err := io.ReadFull(r, lb[:]); err != nil {
				return
			}
			n := binary.BigEndian.Uint32(lb[:])
			if n > MaxClipboardBytes {
				return
			}
			data := make([]byte, n)
			if _, err := io.ReadFull(r, data); err != nil {
				return
			}
			s.setClipboard(string(data))
		case DeviceMsgAckClipboard:
			var seq [8]byte
			if _, err := io.ReadFull(r, seq[:]); err != nil {
				return
			}
		default:
			return
		}
	}
}

func (s *Session) setClipboard(text string) {
	s.clipboardMu.Lock()
	s.clipboard, s.clipboardKnown = text, true
	ch := s.clipboardCh
	s.clipboardMu.Unlock()
	if ch != nil {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (s *Session) withCtrl(fn func(net.Conn) error) error {
	s.ctrlMu.Lock()
	defer s.ctrlMu.Unlock()
	if s.ctrlConn == nil {
		return fmt.Errorf("scrcpy control is disabled")
	}
	return fn(s.ctrlConn)
}

func (s *Session) GetClipboard(ctx context.Context) (string, error) {
	s.mu.Lock()
	if s.clipboardCh == nil {
		s.clipboardCh = make(chan struct{}, 1)
	}
	ch := s.clipboardCh
	s.mu.Unlock()
	select {
	case <-ch:
	default:
	}
	if err := s.withCtrl(func(c net.Conn) error { return WriteGetClipboard(c, 0) }); err != nil {
		return "", err
	}
	select {
	case <-ch:
		s.clipboardMu.Lock()
		text := s.clipboard
		s.clipboardMu.Unlock()
		return text, nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func (s *Session) SetClipboard(_ context.Context, text string, paste bool) error {
	return s.withCtrl(func(c net.Conn) error { return WriteSetClipboard(c, 0, paste, text) })
}

func (s *Session) readDeviceNameAndHeader() error {
	s.video = bufio.NewReaderSize(s.videoConn, 1<<20)
	if s.opts.TunnelForward {
		var dummy [1]byte
		if _, err := io.ReadFull(s.video, dummy[:]); err != nil {
			return fmt.Errorf("read forward dummy byte: %w", err)
		}
	}
	var name [deviceNameBytes]byte
	if _, err := io.ReadFull(s.video, name[:]); err != nil {
		return fmt.Errorf("read device name: %w", err)
	}
	hdr, err := ReadVideoHeader(s.video)
	if err != nil {
		return err
	}
	if hdr.Codec != CodecH264 {
		return fmt.Errorf("unsupported scrcpy video codec: %08x", hdr.Codec)
	}
	s.VideoHeader = hdr
	s.setFrameSize(hdr.Width, hdr.Height)
	return nil
}

func (s *Session) setFrameSize(w, h uint32) {
	if w == 0 || h == 0 {
		return
	}
	s.widthMu.Lock()
	s.Width, s.Height, s.VideoHeader.Width, s.VideoHeader.Height = int(w), int(h), w, h
	s.widthMu.Unlock()
}

func (s *Session) SetFrameSize(w, h int) {
	if w <= 0 || h <= 0 {
		return
	}
	s.setFrameSize(uint32(w), uint32(h))
}

func (s *Session) FrameSize() (int, int) {
	s.widthMu.RLock()
	defer s.widthMu.RUnlock()
	return s.Width, s.Height
}

// ReadVideoPacket reads the next non-session video packet from the stream.
// The returned payload slice reuses Session's internal receive buffer and is
// valid until the next ReadVideoPacket call.
func (s *Session) ReadVideoPacket() (PacketHeader, []byte, error) {
	s.mu.Lock()
	r := s.video
	s.mu.Unlock()
	if r == nil {
		return PacketHeader{}, nil, fmt.Errorf("video stream is not ready")
	}
	for {
		hdr, data, sess, err := readVideoPacketInto(r, s.videoBuf)
		if err != nil {
			return PacketHeader{}, nil, err
		}
		if sess != nil {
			s.setFrameSize(uint32(sess.PTSAndFlags), sess.Size)
			continue
		}
		s.videoBuf = data
		return hdr, data, nil
	}
}

func (s *Session) SendTouch(action int, pointerID uint64, x, y int32, width, height uint16, pressure float32) error {
	return s.withCtrl(func(c net.Conn) error {
		action = NormalizeTouchAction(action)
		btn, actBtn := 1, 1
		if action == TouchActionUp || action == TouchActionCancel {
			btn, actBtn, pressure = 0, 0, 0
		}
		return WriteTouch(c, action, pointerID, x, y, width, height, pressure, actBtn, btn)
	})
}
func (s *Session) SendKey(action, keycode int) error {
	return s.withCtrl(func(c net.Conn) error { return WriteKeycode(c, action, keycode, 0, 0) })
}
func (s *Session) SendKeyTap(keycode int) error {
	if err := s.SendKey(KeyActionDown, keycode); err != nil {
		return err
	}
	return s.SendKey(KeyActionUp, keycode)
}
func (s *Session) ResetVideo() error {
	return s.withCtrl(func(c net.Conn) error { _, err := c.Write([]byte{CtrlResetVideo}); return err })
}
func (s *Session) SendText(text string) error {
	return s.withCtrl(func(c net.Conn) error { return WriteText(c, text) })
}
func (s *Session) SendScroll(x, y int32, width, height uint16, hScroll, vScroll float32, buttons int) error {
	return s.withCtrl(func(c net.Conn) error { return WriteScroll(c, x, y, width, height, hScroll, vScroll, buttons) })
}

func (s *Session) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	srv, video, ctrl, ln := s.server, s.videoConn, s.ctrlConn, s.listener
	s.mu.Unlock()
	for _, c := range []io.Closer{video, ctrl, ln} {
		if c != nil {
			_ = c.Close()
		}
	}
	if srv != nil {
		_ = srv.Terminate(3 * time.Second)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	s.cleanupTunnel(ctx)
	return nil
}

func (s *Session) cleanupTunnel(ctx context.Context) {
	s.mu.Lock()
	ln := s.listener
	s.listener = nil
	s.mu.Unlock()
	if ln != nil {
		_ = ln.Close()
	}
	if s.forwardPort != 0 {
		_ = s.adb.RemoveForward(ctx, s.opts.Serial, "tcp:"+strconv.Itoa(s.forwardPort))
	}
	if s.reverseUsed {
		_ = s.adb.RemoveReverse(ctx, s.opts.Serial, "localabstract:"+s.socket)
	}
}

type logWriter struct {
	logger *slog.Logger
	prefix string
}

func (w *logWriter) Write(data []byte) (int, error) {
	if len(data) > 0 && w.logger != nil {
		w.logger.Debug(w.prefix, "line", string(data))
	}
	return len(data), nil
}
