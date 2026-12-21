package assets

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
)

func makeTestPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 4))
	img.Set(0, 0, color.RGBA{R: 30, G: 120, B: 240, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestNormalizeActivityName(t *testing.T) {
	cases := map[string]string{
		"SideStory「未许之地」复刻":   "未许之地",
		"未许之地·复刻":             "未许之地",
		"时间啊，向前！":             "时间啊向前",
		"SSReopen-直到大地变成一颗酸橙": "直到大地变成一颗酸橙",
	}
	for input, want := range cases {
		if got := NormalizeActivityName(input); got != want {
			t.Errorf("NormalizeActivityName(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestActivityBannerResolvesLocalStagesAndCaches(t *testing.T) {
	pngBytes := makeTestPNG(t)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path == "/assets/dyn/activity/[uc]act53side/prefabs/res_holder/stage_act_entry_act53side.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	dir := t.TempDir()
	stagesPath := filepath.Join(dir, "stages.json")
	if err := os.WriteFile(stagesPath, []byte(`{"OO-1":{"code":"OO-1","zoneId":"act53side_zone1","zoneName":"直到大地变成一颗酸橙"}}`), 0o600); err != nil {
		t.Fatal(err)
	}

	svc := NewService(config.Paths{CacheDir: dir}, Config{
		StagesPath:        stagesPath,
		HTTPClient:        srv.Client(),
		GameDataBaseURLs:  []string{srv.URL},
		AssetRepoBaseURLs: []string{srv.URL},
	})

	file, ok, err := svc.ActivityBannerFile(context.Background(), "OO", "直到大地变成一颗酸橙")
	if err != nil || !ok {
		t.Fatalf("first resolve: ok=%v err=%v", ok, err)
	}
	if filepath.Base(file) != "act53side.png" {
		t.Fatalf("unexpected cache filename: %s", file)
	}
	beforeHits := hits.Load()

	// Second call must hit disk cache with zero upstream requests.
	file2, ok2, err2 := svc.ActivityBannerFile(context.Background(), "OO", "直到大地变成一颗酸橙")
	if err2 != nil || !ok2 || file2 != file {
		t.Fatalf("cached resolve: file=%s ok=%v err=%v", file2, ok2, err2)
	}
	if hits.Load() != beforeHits {
		t.Fatalf("expected cache hit with 0 extra HTTP requests, got %d", hits.Load()-beforeHits)
	}
}

func TestActivityBannerResolvesRemoteCatalogAndRerunFallback(t *testing.T) {
	pngBytes := makeTestPNG(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/excel/activity_table.json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"basicInfo":{"act47sre":{"id":"act47sre","name":"未许之地·复刻","displayType":"SIDESTORY","startTime":1798574400,"isReplicate":true,"hasStage":true}}}`))
		case "/assets/dyn/arts/ui/storyreview/hubs/activity/storyentrypic_act47side.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	svc := NewService(config.Paths{CacheDir: t.TempDir()}, Config{
		HTTPClient:        srv.Client(),
		GameDataBaseURLs:  []string{srv.URL},
		AssetRepoBaseURLs: []string{srv.URL},
	})

	file, ok, err := svc.ActivityBannerFile(context.Background(), "SSReopen", "SideStory「未许之地」复刻")
	if err != nil || !ok {
		t.Fatalf("rerun resolve: ok=%v err=%v", ok, err)
	}
	if filepath.Base(file) != "act47sre.png" {
		t.Fatalf("expected act47sre.png, got %s", file)
	}
}

func TestActivityBannerRejectsCorruptPNG(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html>not a png</html>"))
	}))
	defer srv.Close()

	svc := NewService(config.Paths{CacheDir: t.TempDir()}, Config{
		HTTPClient:        srv.Client(),
		GameDataBaseURLs:  []string{srv.URL},
		AssetRepoBaseURLs: []string{srv.URL},
	})

	_, ok, err := svc.ActivityBannerFile(context.Background(), "act99side", "")
	if err != nil || ok {
		t.Fatalf("expected corrupt payload to be rejected, ok=%v err=%v", ok, err)
	}
}

func TestTrimTransparentLogoPNG(t *testing.T) {
	// Transparent 10x6 image with opaque 4x2 logo centered at (3,2)..(6,3).
	img := image.NewNRGBA(image.Rect(0, 0, 10, 6))
	for y := 2; y <= 3; y++ {
		for x := 3; x <= 6; x++ {
			img.Set(x, y, color.NRGBA{R: 255, G: 255, B: 255, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	trimmed, ok := trimTransparentLogoPNG(buf.Bytes())
	if !ok {
		t.Fatal("expected transparent logo to pass")
	}
	decoded, err := png.Decode(bytes.NewReader(trimmed))
	if err != nil {
		t.Fatal(err)
	}
	if decoded.Bounds().Dx() != 4 || decoded.Bounds().Dy() != 2 {
		t.Fatalf("expected trimmed bounds 4x2, got %dx%d", decoded.Bounds().Dx(), decoded.Bounds().Dy())
	}

	// Fully opaque rectangular banner must be rejected as a pure logo.
	opaqueImg := image.NewNRGBA(image.Rect(0, 0, 8, 4))
	for y := 0; y < 4; y++ {
		for x := 0; x < 8; x++ {
			opaqueImg.Set(x, y, color.NRGBA{R: 30, G: 120, B: 240, A: 255})
		}
	}
	var opaqueBuf bytes.Buffer
	if err := png.Encode(&opaqueBuf, opaqueImg); err != nil {
		t.Fatal(err)
	}
	if _, ok := trimTransparentLogoPNG(opaqueBuf.Bytes()); ok {
		t.Fatal("expected fully opaque banner to be rejected by trimTransparentLogoPNG")
	}
}
