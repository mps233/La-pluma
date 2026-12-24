package webrtc

import (
	"bytes"
	"math"
	"testing"
)

func TestNormalizeInputCoordsEdgeCases(t *testing.T) {
	cases := []struct {
		name           string
		rx, ry, rw, rh float64
	}{
		{"nan_coords", math.NaN(), math.NaN(), 1280, 720},
		{"inf_coords", math.Inf(1), math.Inf(-1), 1280, 720},
		{"nan_inf_bounds", 100, 200, math.NaN(), math.Inf(1)},
		{"uint16_overflow", 1e12, 1e12, 70000, 70000},
		{"int32_overflow_zero_bounds", 1e12, 1e12, 0, 0},
		{"negative_bounds", -50, -50, -100, -100},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			x, y, w, h := normalizeInputCoords(tc.rx, tc.ry, tc.rw, tc.rh, nil)
			if x < 0 || y < 0 {
				t.Fatalf("negative coords: x=%d y=%d w=%d h=%d", x, y, w, h)
			}
			if w > 0 && x >= int32(w) {
				t.Fatalf("x=%d out of bounds for w=%d", x, w)
			}
			if h > 0 && y >= int32(h) {
				t.Fatalf("y=%d out of bounds for h=%d", y, h)
			}
		})
	}
}

func FuzzNormalizeInputCoords(f *testing.F) {
	f.Add(100.0, 200.0, 1280.0, 720.0)
	f.Add(-10.0, 9999.0, 1920.0, 1080.0)
	f.Add(math.NaN(), math.Inf(1), math.Inf(-1), 0.0)
	f.Add(1e12, 1e12, 70000.0, 70000.0)
	f.Add(1e12, 1e12, 0.0, 0.0)

	f.Fuzz(func(t *testing.T, rx, ry, rw, rh float64) {
		x, y, w, h := normalizeInputCoords(rx, ry, rw, rh, nil)
		if x < 0 || y < 0 {
			t.Fatalf("negative coords for (%v, %v, %v, %v): x=%d y=%d w=%d h=%d", rx, ry, rw, rh, x, y, w, h)
		}
		if w > 0 && x >= int32(w) {
			t.Fatalf("x out of bounds for (%v, %v, %v, %v): x=%d >= w=%d", rx, ry, rw, rh, x, w)
		}
		if h > 0 && y >= int32(h) {
			t.Fatalf("y out of bounds for (%v, %v, %v, %v): y=%d >= h=%d", rx, ry, rw, rh, y, h)
		}
	})
}

func FuzzNalAndSPS(f *testing.F) {
	f.Add([]byte{0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0, 0, 1, 0x68, 0xce})
	f.Add([]byte{0, 0, 1, 0x67, 0x42, 0xe0})
	f.Add([]byte{0, 0, 0, 1})
	f.Add([]byte{})

	f.Fuzz(func(t *testing.T, data []byte) {
		_ = nalTypes(data)
		_ = spsProfileLevelID(data)
	})
}

func FuzzCandidateSummary(f *testing.F) {
	f.Add("candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host")
	f.Add("candidate:")
	f.Add("")

	f.Fuzz(func(t *testing.T, s string) {
		_ = candidateSummary(s)
	})
}

func BenchmarkNalTypes_64KB(b *testing.B) {
	frame := append([]byte{0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80, 0, 0, 0, 1, 0x65}, bytes.Repeat([]byte{0xab}, 64*1024)...)
	b.SetBytes(int64(len(frame)))
	b.ResetTimer()
	for b.Loop() {
		_ = nalTypes(frame)
	}
}

func BenchmarkSPSProfileLevelID_64KB(b *testing.B) {
	frame := append(bytes.Repeat([]byte{0xab}, 64*1024), 0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f)
	b.SetBytes(int64(len(frame)))
	b.ResetTimer()
	for b.Loop() {
		_ = spsProfileLevelID(frame)
	}
}
