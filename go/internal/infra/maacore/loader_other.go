//go:build !darwin && !linux && !windows

package maacore

func openNativeLibrary(string) (libraryHandle, error) {
	return nil, ErrUnsupportedPlatform
}
