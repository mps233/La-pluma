package assets

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
)

func makeTinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.NRGBA{R: 255, G: 255, B: 255, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestNormalizeModuleTypeIcon(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"cru-x", "cru-x"},
		{"WAH-Y", "wah-y"},
		{"dec-X.png", "dec-x"},
		{"  aft-d  ", "aft-d"},
		{"../secret", ""},
		{"bad!key", ""},
		{"", ""},
	}
	for _, tc := range cases {
		if got := NormalizeModuleTypeIcon(tc.in); got != tc.want {
			t.Fatalf("NormalizeModuleTypeIcon(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestModuleTypeIconFileCachesAndFallsBack(t *testing.T) {
	pngBytes := makeTinyPNG(t)
	var primaryHits atomic.Int32
	var fallbackHits atomic.Int32

	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		primaryHits.Add(1)
		if r.URL.Path == "/cru-x.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
			return
		}
		http.NotFound(w, r)
	}))
	defer primary.Close()

	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fallbackHits.Add(1)
		if r.URL.Path == "/wah-y.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
			return
		}
		if r.URL.Path == "/corrupt.png" {
			_, _ = w.Write([]byte("not a png"))
			return
		}
		http.NotFound(w, r)
	}))
	defer fallback.Close()

	svc := NewService(config.Paths{CacheDir: t.TempDir()}, Config{
		HTTPClient:         primary.Client(),
		ModuleTypeBaseURLs: []string{primary.URL, fallback.URL},
	})

	// Primary hit + disk cache hit on second call
	file1, ok, err := svc.ModuleTypeIconFile(context.Background(), "CRU-X")
	if err != nil || !ok || file1 == "" {
		t.Fatalf("first fetch failed: file=%q ok=%v err=%v", file1, ok, err)
	}
	file2, ok, err := svc.ModuleTypeIconFile(context.Background(), "cru-x")
	if err != nil || !ok || file2 != file1 {
		t.Fatalf("cached fetch failed: file=%q ok=%v err=%v", file2, ok, err)
	}
	if primaryHits.Load() != 1 {
		t.Fatalf("expected 1 upstream hit due to disk cache, got %d", primaryHits.Load())
	}

	// Fallback hit with mixed-case input
	file3, ok, err := svc.ModuleTypeIconFile(context.Background(), "WAH-Y")
	if err != nil || !ok || file3 == "" {
		t.Fatalf("fallback fetch failed: file=%q ok=%v err=%v", file3, ok, err)
	}
	if fallbackHits.Load() != 1 {
		t.Fatalf("expected 1 fallback hit, got %d", fallbackHits.Load())
	}

	// Non-PNG payload rejected
	if _, ok, err := svc.ModuleTypeIconFile(context.Background(), "corrupt"); err != nil || ok {
		t.Fatalf("expected corrupt payload rejected, got ok=%v err=%v", ok, err)
	}
}
