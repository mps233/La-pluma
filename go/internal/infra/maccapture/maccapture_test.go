package maccapture

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestComputeCropRectMuMuTitlebar(t *testing.T) {
	// Observed MuMu macOS window: 800x488 points for 16:9 Android display (720x1280).
	// Expected content height = 450, titlebar = 38pt.
	got := ComputeCropRect(800, 488, 720, 1280)
	want := CropRect{X: 0, Y: 38, W: 800, H: 450}
	if got != want {
		t.Fatalf("ComputeCropRect(800,488,720,1280) = %+v, want %+v", got, want)
	}
}

func TestComputeCropRectPortraitAndExactFit(t *testing.T) {
	// Portrait MuMu window with 38pt titlebar: 450x838 -> 450x800
	got := ComputeCropRect(450, 838, 720, 1280)
	want := CropRect{X: 0, Y: 38, W: 450, H: 800}
	if got != want {
		t.Fatalf("portrait crop = %+v, want %+v", got, want)
	}

	// Borderless / fullscreen window with exact 16:9 ratio: no crop
	exact := ComputeCropRect(1280, 720, 720, 1280)
	if exact != (CropRect{X: 0, Y: 0, W: 1280, H: 720}) {
		t.Fatalf("exact fit crop = %+v, want no crop", exact)
	}
}

func TestComputeOutputSizeRetinaAndEvenDimensions(t *testing.T) {
	// 800x450 points on 2x Retina = 1600x900 backing pixels, capped at maxSize=960 -> 960x540
	w, h := ComputeOutputSize(800, 450, 960, 2.0)
	if w != 960 || h != 540 {
		t.Fatalf("ComputeOutputSize(800,450,960,2.0) = %dx%d, want 960x540", w, h)
	}

	// 800x450 points on 2x Retina with maxSize=1920 -> don't upscale past 1600x900
	w, h = ComputeOutputSize(800, 450, 1920, 2.0)
	if w != 1600 || h != 900 {
		t.Fatalf("ComputeOutputSize(800,450,1920,2.0) = %dx%d, want 1600x900", w, h)
	}

	// Odd input dimensions must round to even for H.264 NV12
	w, h = ComputeOutputSize(801, 451, 961, 1.0)
	if w%2 != 0 || h%2 != 0 {
		t.Fatalf("ComputeOutputSize returned odd dimensions: %dx%d", w, h)
	}
}

func TestOrientedDisplaySize(t *testing.T) {
	w, h := OrientedDisplaySize(800, 488, 720, 1280)
	if w != 1280 || h != 720 {
		t.Fatalf("landscape OrientedDisplaySize = %dx%d, want 1280x720", w, h)
	}
	w, h = OrientedDisplaySize(450, 838, 720, 1280)
	if w != 720 || h != 1280 {
		t.Fatalf("portrait OrientedDisplaySize = %dx%d, want 720x1280", w, h)
	}
}

func TestLiveHardwareCaptureSmoke(t *testing.T) {
	if os.Getenv("LA_PLUMA_MACCAPTURE_LIVE_TEST") != "1" {
		t.Skip("set LA_PLUMA_MACCAPTURE_LIVE_TEST=1 to run live ScreenCaptureKit smoke test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	t0 := time.Now()
	s, err := Start(ctx, Options{
		MaxSize: 960, MaxFPS: 60, BitRate: 4_000_000,
		DeviceWidth: 720, DeviceHeight: 1280,
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer s.Close()

	w, h := s.FrameSize()
	ww, wh := s.WindowSize()
	t.Logf("started in %v: output=%dx%d window=%dx%d", time.Since(t0), w, h, ww, wh)

	var configs, keys, deltas int
	var resetAt time.Time
	resetSent := false

	go func() {
		time.Sleep(800 * time.Millisecond)
		_ = s.Close()
	}()

	for {
		hdr, data, err := s.ReadVideoPacket()
		if err != nil {
			break
		}
		if hdr.IsConfig() {
			configs++
		} else if hdr.IsKeyFrame() {
			keys++
			if resetSent {
				t.Logf("forced IDR keyframe arrived in %v (%d bytes)", time.Since(resetAt), len(data))
				resetSent = false
			}
			if keys == 1 {
				resetAt = time.Now()
				resetSent = true
				_ = s.ResetVideo()
			}
		} else {
			deltas++
		}
	}
	t.Logf("packets received in 800ms: configs=%d keys=%d deltas=%d", configs, keys, deltas)
	if configs == 0 || keys < 2 {
		t.Fatalf("expected SPS/PPS config + initial & forced IDR keyframes, got configs=%d keys=%d deltas=%d", configs, keys, deltas)
	}
}
