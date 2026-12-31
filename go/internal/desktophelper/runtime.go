package desktophelper

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

// Options configures embedded desktop helper behavior for cmd/server --desktop.
type Options struct {
	ParentPID    int
	AppBundle    string
	ResourcesDir string
	DataDir      string
	CacheDir     string
	LogsDir      string
	Version      string
	Host         string
	Port         int
}

// DefaultMacDirs returns the canonical macOS Application Support, Caches, and Logs
// directories shared with the existing La Pluma desktop runtime.
func DefaultMacDirs() (dataDir, cacheDir, logsDir string, err error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", "", "", fmt.Errorf("resolve home directory: %w", err)
	}
	return filepath.Join(home, "Library", "Application Support", "La Pluma", "data"),
		filepath.Join(home, "Library", "Caches", "La Pluma"),
		filepath.Join(home, "Library", "Logs", "La Pluma"),
		nil
}

// RotatingFileWriter writes log output with size-based file rotation.
type RotatingFileWriter struct {
	path    string
	maxSize int64
	keep    int
	mu      sync.Mutex
	file    *os.File
	size    int64
}

// NewRotatingFileWriter opens or creates a rotating log file.
func NewRotatingFileWriter(path string, maxSize int64, keep int) (*RotatingFileWriter, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	w := &RotatingFileWriter{path: path, maxSize: maxSize, keep: keep}
	return w, w.open()
}

func (w *RotatingFileWriter) open() error {
	f, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return err
	}
	w.file, w.size = f, info.Size()
	return nil
}

func (w *RotatingFileWriter) Write(data []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		if err := w.open(); err != nil {
			return 0, err
		}
	}
	if w.maxSize > 0 && w.size > 0 && w.size+int64(len(data)) > w.maxSize {
		_ = w.file.Close()
		w.file = nil
		if w.keep > 0 {
			for i := w.keep - 1; i >= 1; i-- {
				_ = os.Rename(fmt.Sprintf("%s.%d", w.path, i), fmt.Sprintf("%s.%d", w.path, i+1))
			}
			_ = os.Rename(w.path, w.path+".1")
		} else {
			_ = os.Remove(w.path)
		}
		w.size = 0
		if err := w.open(); err != nil {
			return 0, err
		}
	}
	n, err := w.file.Write(data)
	w.size += int64(n)
	return n, err
}

func (w *RotatingFileWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	err := w.file.Close()
	w.file = nil
	return err
}

// RequiredSeedFiles lists the static Arknights gamedata JSON files needed for
// training, mastery, module planning, paradox lookup, and stage schedules.
var RequiredSeedFiles = []string{
	"material-formulas.json",
	"materials.json",
	"operator-mastery.json",
	"operator-materials.json",
	"operator-modules.json",
	"paradox-operators.json",
	"stages.json",
}

// MissingSeedFiles returns the names of any required seed JSON files missing or empty in dataDir.
func MissingSeedFiles(dataDir string) []string {
	if strings.TrimSpace(dataDir) == "" {
		return nil
	}
	var missing []string
	for _, name := range RequiredSeedFiles {
		info, err := os.Stat(filepath.Join(dataDir, name))
		if err != nil || info.IsDir() || info.Size() == 0 {
			missing = append(missing, name)
		}
	}
	return missing
}

// SeedDataDir copies bundled seed JSON files into dataDir when missing, empty, or newer.
func SeedDataDir(resourcesDir, dataDir string) {
	if strings.TrimSpace(resourcesDir) == "" || strings.TrimSpace(dataDir) == "" {
		return
	}
	seedDir := filepath.Join(resourcesDir, "seed")
	entries, err := os.ReadDir(seedDir)
	if err != nil {
		return
	}
	_ = os.MkdirAll(dataDir, 0o700)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		src := filepath.Join(seedDir, e.Name())
		dst := filepath.Join(dataDir, e.Name())
		if info, err := os.Stat(dst); err == nil && info.Size() > 0 {
			if !seedFileHasNewerVersion(src, dst) {
				continue
			}
		}
		if data, err := os.ReadFile(src); err == nil {
			_ = jsonstore.WriteRaw(dst, data)
		}
	}
}

func seedFileHasNewerVersion(src, dst string) bool {
	readVersion := func(path string) string {
		raw, err := jsonstore.Read(path, nil)
		if err != nil {
			return ""
		}
		rec, _ := raw.(map[string]any)
		meta, _ := rec["metadata"].(map[string]any)
		ver, _ := meta["version"].(string)
		return strings.TrimSpace(ver)
	}
	srcVer, dstVer := readVersion(src), readVersion(dst)
	return srcVer != "" && srcVer != dstVer && compareSemverLike(srcVer, dstVer) > 0
}

func compareSemverLike(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	n := max(len(pa), len(pb))
	for i := range n {
		var va, vb int
		if i < len(pa) {
			va, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			vb, _ = strconv.Atoi(pb[i])
		}
		if va != vb {
			if va > vb {
				return 1
			}
			return -1
		}
	}
	return 0
}

// WatchParentPID monitors parentPID and calls onExit if the parent process terminates.
func WatchParentPID(ctx context.Context, parentPID int, onExit func()) {
	if parentPID <= 1 {
		return
	}
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if os.Getppid() != parentPID && !isProcessAlive(parentPID) {
				if onExit != nil {
					onExit()
				}
				return
			}
		}
	}
}

// ResolveClientDist returns the first existing client dist directory.
func ResolveClientDist(resourcesDir, envClientDist string) string {
	if envDist := strings.TrimSpace(envClientDist); envDist != "" {
		if abs, err := filepath.Abs(envDist); err == nil {
			return abs
		}
		return envDist
	}
	candidates := []string{}
	if strings.TrimSpace(resourcesDir) != "" {
		candidates = append(candidates,
			filepath.Join(resourcesDir, "dist"),
			filepath.Join(resourcesDir, "client"),
		)
	}
	candidates = append(candidates, filepath.Join("..", "client", "dist"))
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && info.IsDir() {
			if abs, err := filepath.Abs(c); err == nil {
				return abs
			}
			return c
		}
	}
	return ""
}

// ResolveBundledScrcpyServer returns the bundled scrcpy-server path when available.
func ResolveBundledScrcpyServer(resourcesDir string) string {
	if strings.TrimSpace(resourcesDir) == "" {
		return ""
	}
	cand := filepath.Join(resourcesDir, "scrcpy-server")
	if info, err := os.Stat(cand); err == nil && !info.IsDir() {
		return cand
	}
	return ""
}

// ResolveBundledADB returns the bundled adb executable path inside resourcesDir when available.
func ResolveBundledADB(resourcesDir string) string {
	return resolveBundledADBForOS(resourcesDir, runtime.GOOS)
}

func resolveBundledADBForOS(resourcesDir, goos string) string {
	if strings.TrimSpace(resourcesDir) == "" {
		return ""
	}
	name := "adb"
	if goos == "windows" {
		name = "adb.exe"
	}
	candidates := []string{
		filepath.Join(resourcesDir, "adb", name),
		filepath.Join(resourcesDir, name),
	}
	for _, cand := range candidates {
		if info, err := os.Stat(cand); err == nil && !info.IsDir() {
			if abs, err := filepath.Abs(cand); err == nil {
				return abs
			}
			return cand
		}
	}
	return ""
}
