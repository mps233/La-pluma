//go:build windows

package maacore

import (
	"fmt"
	"path/filepath"

	"golang.org/x/sys/windows"
)

type windowsLibrary struct {
	handle windows.Handle
}

func openNativeLibrary(path string) (libraryHandle, error) {
	absPath, err := filepath.Abs(path)
	if err != nil {
		absPath = path
	}
	// LOAD_WITH_ALTERED_SEARCH_PATH ensures sibling DLLs (MaaAdbControlUnit.dll,
	// onnxruntime.dll, etc.) in the same directory as MaaCore.dll are resolved.
	h, err := windows.LoadLibraryEx(absPath, 0, windows.LOAD_WITH_ALTERED_SEARCH_PATH)
	if err != nil {
		h, err = windows.LoadLibrary(absPath)
		if err != nil {
			return nil, fmt.Errorf("maacore: LoadLibrary %s: %w", absPath, err)
		}
	}
	return &windowsLibrary{handle: h}, nil
}

func (l *windowsLibrary) sym(name string) (uintptr, error) {
	ptr, err := windows.GetProcAddress(l.handle, name)
	if err != nil {
		return 0, fmt.Errorf("maacore: GetProcAddress %s: %w", name, err)
	}
	return ptr, nil
}

func (l *windowsLibrary) close() error {
	if l == nil || l.handle == 0 {
		return nil
	}
	err := windows.FreeLibrary(l.handle)
	l.handle = 0
	return err
}
