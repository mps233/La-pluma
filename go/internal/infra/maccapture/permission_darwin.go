//go:build darwin

package maccapture

import (
	"sync"

	"github.com/ebitengine/purego"
)

var (
	cgInitOnce  sync.Once
	cgPreflight func() bool
	cgRequest   func() bool
	cgLoaded    bool
)

func initCoreGraphicsTCC() {
	cgInitOnce.Do(func() {
		lib, err := purego.Dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", purego.RTLD_LAZY|purego.RTLD_GLOBAL)
		if err != nil {
			return
		}
		var mainDisplay func() uint32
		purego.RegisterLibFunc(&mainDisplay, lib, "CGMainDisplayID")
		_ = mainDisplay()
		purego.RegisterLibFunc(&cgPreflight, lib, "CGPreflightScreenCaptureAccess")
		purego.RegisterLibFunc(&cgRequest, lib, "CGRequestScreenCaptureAccess")
		cgLoaded = true
	})
}

// HasScreenRecordingPermission reports whether the current app process has
// macOS Screen Recording permission without prompting the user.
func HasScreenRecordingPermission() bool {
	initCoreGraphicsTCC()
	if !cgLoaded || cgPreflight == nil {
		return false
	}
	return cgPreflight()
}

// RequestScreenRecordingPermission triggers macOS's native Screen Recording
// authorization prompt from this app process (registering the host .app bundle
// directly in System Settings -> Privacy & Security -> Screen Recording).
func RequestScreenRecordingPermission() bool {
	initCoreGraphicsTCC()
	if !cgLoaded || cgRequest == nil {
		return false
	}
	return cgRequest()
}
