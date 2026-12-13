package maccapture

import (
	"errors"
	"log/slog"
	"math"
)

var (
	// ErrUnsupported is returned on non-macOS platforms or builds without CGO.
	ErrUnsupported = errors.New("maccapture: native macOS hardware capture is unsupported on this platform")
	// ErrPermissionDenied is returned when macOS Screen Recording permission has not been granted.
	ErrPermissionDenied = errors.New("maccapture: macOS Screen Recording permission is not granted")
	// ErrWindowNotFound is returned when no matching MuMu emulator window can be found.
	ErrWindowNotFound = errors.New("maccapture: MuMu emulator window not found")
)

// Options configures native macOS ScreenCaptureKit + VideoToolbox capture.
type Options struct {
	MaxSize      int
	MaxFPS       int
	BitRate      int
	DeviceWidth  int
	DeviceHeight int
	Logger       *slog.Logger
}

// CropRect defines a sub-rectangle within a macOS window in point coordinates.
type CropRect struct {
	X, Y, W, H int
}

// OrientedDisplaySize aligns an Android display size (devW, devH) to the
// orientation of the captured window (winW, winH).
func OrientedDisplaySize(winW, winH, devW, devH int) (int, int) {
	if devW <= 0 || devH <= 0 {
		return winW, winH
	}
	lo, hi := min(devW, devH), max(devW, devH)
	if winW >= winH {
		return hi, lo
	}
	return lo, hi
}

// ComputeCropRect detects and strips a macOS emulator titlebar (typically 28–48pt,
// 38pt on MuMu) so the captured video matches the Android display aspect ratio 1:1.
func ComputeCropRect(winW, winH, devW, devH int) CropRect {
	if winW <= 0 || winH <= 0 {
		return CropRect{}
	}
	aspectW, aspectH := 16, 9
	if devW > 0 && devH > 0 {
		aspectW, aspectH = OrientedDisplaySize(winW, winH, devW, devH)
	} else if winH > winW {
		aspectW, aspectH = 9, 16
	}
	expectedH := int(math.Round(float64(winW) * float64(aspectH) / float64(aspectW)))
	diff := winH - expectedH
	if diff >= 20 && diff <= 64 && expectedH >= 160 {
		return CropRect{X: 0, Y: diff, W: winW, H: winH - diff}
	}
	return CropRect{X: 0, Y: 0, W: winW, H: winH}
}

// ComputeOutputSize calculates even H.264 encoder dimensions preserving srcW:srcH
// while honoring maxSize and display backing scale (e.g. 2.0 on Retina).
func ComputeOutputSize(srcW, srcH, maxSize int, pixelScale float64) (int, int) {
	if srcW <= 0 || srcH <= 0 {
		return 0, 0
	}
	if pixelScale < 1 {
		pixelScale = 1
	}
	backingW := float64(srcW) * pixelScale
	backingH := float64(srcH) * pixelScale
	longEdge := math.Max(backingW, backingH)
	targetLong := longEdge
	if maxSize > 0 && float64(maxSize) < targetLong {
		targetLong = float64(maxSize)
	}
	scale := targetLong / longEdge
	outW := evenFloor(int(math.Round(backingW * scale)))
	outH := evenFloor(int(math.Round(backingH * scale)))
	if outW < 16 {
		outW = 16
	}
	if outH < 16 {
		outH = 16
	}
	return outW, outH
}

func evenFloor(v int) int {
	if v <= 0 {
		return 0
	}
	return v &^ 1
}
