package maacore

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Core manages a loaded MaaCore dynamic library and its global resource state.
type Core struct {
	mu          sync.RWMutex
	api         API
	libraryPath string
	userDir     string
	resourceDir string
	closed      bool
}

// Open dynamically loads MaaCore from cfg.LibraryPath (or searches if it is a directory),
// configures user dir, static options, and loads the base resource directory.
func Open(cfg CoreConfig) (*Core, error) {
	libPath, err := FindLibrary(cfg.LibraryPath)
	if err != nil {
		return nil, err
	}
	api, err := loadNativeAPI(libPath)
	if err != nil {
		return nil, err
	}
	c, err := openWithAPI(api, libPath, cfg)
	if err != nil {
		_ = api.Close()
		return nil, err
	}
	return c, nil
}

// OpenWithAPI constructs a Core backed by a custom API implementation (for tests).
func OpenWithAPI(api API, cfg CoreConfig) (*Core, error) {
	if api == nil {
		return nil, fmt.Errorf("%w: api is nil", ErrInvalidInput)
	}
	return openWithAPI(api, cfg.LibraryPath, cfg)
}

func openWithAPI(api API, libPath string, cfg CoreConfig) (*Core, error) {
	userDir := strings.TrimSpace(cfg.UserDir)
	if userDir != "" {
		if err := os.MkdirAll(userDir, 0o755); err != nil {
			return nil, fmt.Errorf("maacore: create user dir %s: %w", userDir, err)
		}
		if !api.SetUserDir(userDir) {
			return nil, fmt.Errorf("maacore: AsstSetUserDir(%s) rejected: %w", userDir, ErrRejected)
		}
	}

	for key, val := range cfg.StaticOptions {
		if key == StaticOptionInvalid {
			continue
		}
		api.SetStaticOption(key, val)
	}

	resourceDir := strings.TrimSpace(cfg.ResourceDir)
	if resourceDir != "" {
		resRoot := normalizeResourceRoot(resourceDir)
		if !api.LoadResource(resRoot) {
			return nil, fmt.Errorf("maacore: AsstLoadResource(%s) rejected: %w", resRoot, ErrRejected)
		}
	}

	userResDir := strings.TrimSpace(cfg.UserResourceDir)
	if userResDir != "" {
		if info, err := os.Stat(userResDir); err == nil && info.IsDir() {
			// Optional overlay; MaaCore loads user resource on top of base resource.
			_ = api.LoadResource(normalizeResourceRoot(userResDir))
		}
	}

	return &Core{
		api:         api,
		libraryPath: libPath,
		userDir:     userDir,
		resourceDir: resourceDir,
	}, nil
}

// normalizeResourceRoot returns the parent directory containing "resource/" if path
// itself points directly to a "resource" folder, matching MaaCore's AsstLoadResource convention.
func normalizeResourceRoot(path string) string {
	clean := filepath.Clean(path)
	if strings.EqualFold(filepath.Base(clean), "resource") {
		if info, err := os.Stat(filepath.Join(clean, "tasks")); err == nil && info.IsDir() {
			return filepath.Dir(clean)
		}
	}
	return clean
}

// LibraryPath returns the resolved path to the loaded dynamic library.
func (c *Core) LibraryPath() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.libraryPath
}

// Version returns MaaCore's native version string (e.g. "v6.23.5").
func (c *Core) Version() (string, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closed || c.api == nil {
		return "", ErrCoreClosed
	}
	return strings.TrimSpace(c.api.GetVersion()), nil
}

// LoadResource loads or overlays a resource directory into MaaCore.
func (c *Core) LoadResource(path string) error {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closed || c.api == nil {
		return ErrCoreClosed
	}
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return fmt.Errorf("%w: resource path is empty", ErrInvalidInput)
	}
	if !c.api.LoadResource(normalizeResourceRoot(trimmed)) {
		return fmt.Errorf("maacore: AsstLoadResource(%s) rejected: %w", trimmed, ErrRejected)
	}
	return nil
}

// SetStaticOption sets a process-wide MaaCore static option (e.g. CpuOCR/GpuOCR).
func (c *Core) SetStaticOption(key StaticOptionKey, value string) error {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closed || c.api == nil {
		return ErrCoreClosed
	}
	if !c.api.SetStaticOption(key, value) {
		return fmt.Errorf("maacore: AsstSetStaticOption(%d) rejected: %w", key, ErrRejected)
	}
	return nil
}

// SetConnectionExtras configures process-level connection extras JSON (e.g. WSA, ARPS, MaaFw, MuMuEmulator12).
func (c *Core) SetConnectionExtras(name, extrasJSON string) error {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closed || c.api == nil {
		return ErrCoreClosed
	}
	trimmedName := strings.TrimSpace(name)
	trimmedJSON := strings.TrimSpace(extrasJSON)
	if trimmedName == "" || trimmedJSON == "" {
		return fmt.Errorf("%w: connection extras name and json are required", ErrInvalidInput)
	}
	extAPI, ok := c.api.(ConnectionExtrasAPI)
	if !ok {
		return ErrUnsupportedSymbol
	}
	if !extAPI.SetConnectionExtras(trimmedName, trimmedJSON) {
		return ErrUnsupportedSymbol
	}
	return nil
}

// EvalOCR runs MaaCore's offline OCR compatibility evaluation (MaaCore v6.24.0+).
func (c *Core) EvalOCR(requestJSON string, cb CallbackFunc) (bool, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closed || c.api == nil {
		return false, ErrCoreClosed
	}
	trimmed := strings.TrimSpace(requestJSON)
	if trimmed == "" {
		return false, fmt.Errorf("%w: request json is empty", ErrInvalidInput)
	}
	evalAPI, ok := c.api.(EvalOCRAPI)
	if !ok {
		return false, ErrUnsupportedSymbol
	}
	return evalAPI.EvalOCR(trimmed, cb)
}

// NewSession creates a new MaaCore Assistant handle with callback routing.
func (c *Core) NewSession(opts SessionOptions) (*Session, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closed || c.api == nil {
		return nil, ErrCoreClosed
	}
	return newSession(c.api, opts)
}

// Close releases the underlying library handle. All sessions must be closed first.
func (c *Core) Close() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return nil
	}
	c.closed = true
	if c.api == nil {
		return nil
	}
	err := c.api.Close()
	c.api = nil
	return err
}
