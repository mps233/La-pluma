//go:build darwin || linux

package maacore

import (
	"fmt"

	"github.com/ebitengine/purego"
)

type unixLibrary struct {
	handle uintptr
}

func openNativeLibrary(path string) (libraryHandle, error) {
	h, err := purego.Dlopen(path, purego.RTLD_NOW|purego.RTLD_LOCAL)
	if err != nil {
		return nil, fmt.Errorf("maacore: dlopen %s: %w", path, err)
	}
	return &unixLibrary{handle: h}, nil
}

func (l *unixLibrary) sym(name string) (uintptr, error) {
	ptr, err := purego.Dlsym(l.handle, name)
	if err != nil {
		return 0, fmt.Errorf("maacore: dlsym %s: %w", name, err)
	}
	return ptr, nil
}

func (l *unixLibrary) close() error {
	if l == nil || l.handle == 0 {
		return nil
	}
	err := purego.Dlclose(l.handle)
	l.handle = 0
	return err
}
