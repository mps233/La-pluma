//go:build darwin

package main

import (
	"github.com/ebitengine/purego/objc"

	"github.com/egoist/mygo"
)

// roundWindowCorners keeps the macOS main window on WindowServer's hardware
// opaque-window fast path with a cached shadow while preserving
// TitleBarHiddenInset's native continuous rounded corners and traffic lights.
// Switching a titled NSWindow to setOpaque:NO + clearColor forces macOS
// WindowServer to recompute full-Retina alpha shadows on every frame.
func roundWindowCorners(window *mygo.Window, _ float64) {
	handle := window.NativeHandle()
	if handle == 0 {
		return
	}
	win := objc.ID(handle)
	if !objc.Send[bool](win, objc.RegisterName("isOpaque")) {
		objc.Send[objc.ID](win, objc.RegisterName("setOpaque:"), uintptr(1))
	}
	if view := objc.Send[objc.ID](win, objc.RegisterName("contentView")); view != 0 {
		objc.Send[objc.ID](view, objc.RegisterName("setWantsLayer:"), uintptr(1))
		if layer := objc.Send[objc.ID](view, objc.RegisterName("layer")); layer != 0 {
			objc.Send[objc.ID](layer, objc.RegisterName("setOpaque:"), uintptr(1))
		}
	}
}
