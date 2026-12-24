package assets

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

func FuzzSafeJoinAndNormalize(f *testing.F) {
	f.Add("30013")
	f.Add("../etc/passwd")
	f.Add("..\\..\\windows\\system32")
	f.Add("char_002_amiya")
	f.Add("MTL_SL_G4.PNG")
	f.Add("\x00bad")

	root := "/tmp/la-pluma-root"
	f.Fuzz(func(t *testing.T, input string) {
		if joined, ok := safeJoin(root, "template", "items", input); ok {
			if !strings.HasPrefix(joined, root+string(filepath.Separator)) && joined != root {
				t.Fatalf("safeJoin escaped root: input=%q joined=%q", input, joined)
			}
		}
		normItem := NormalizeItemKey(input)
		if normItem != "" && (strings.Contains(normItem, "/") || strings.Contains(normItem, "\\") || strings.Contains(normItem, "..")) {
			t.Fatalf("NormalizeItemKey allowed traversal: %q -> %q", input, normItem)
		}
		normAv := NormalizeAvatarID(input)
		if normAv != "" && (strings.Contains(normAv, "/") || strings.Contains(normAv, "\\") || strings.Contains(normAv, "..")) {
			t.Fatalf("NormalizeAvatarID allowed traversal: %q -> %q", input, normAv)
		}
	})
}

func writeSynthPNG(b *testing.B, path string, w, h int) {
	b.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		b.Fatal(err)
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{
				R: uint8((x*3 + y) & 0xff),
				G: uint8((y*5 + x*2) & 0xff),
				B: uint8((x ^ y) & 0xff),
				A: 255,
			})
		}
	}
	f, err := os.Create(path)
	if err != nil {
		b.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		b.Fatal(err)
	}
}

func setupAssetBenchFixtures(b *testing.B) (*Service, string, string) {
	b.Helper()
	resDir := b.TempDir()
	itemIndex := make(map[string]any, 1200)
	tableItems := make(map[string]any, 1200)
	for i := 0; i < 1200; i++ {
		id := fmt.Sprintf("3%04d", i)
		iconID := fmt.Sprintf("MTL_SL_%04d", i)
		itemIndex[id] = map[string]any{"name": fmt.Sprintf("材料_%d", i), "rarity": (i % 5) + 1}
		tableItems[id] = map[string]any{
			"itemId": id, "name": fmt.Sprintf("材料_%d", i), "iconId": iconID, "rarity": (i % 5) + 1,
			"description": "用于精英化与技能专精的工业合成材料。",
		}
	}
	if err := jsonstore.Write(filepath.Join(resDir, "item_index.json"), itemIndex, false); err != nil {
		b.Fatal(err)
	}
	if err := jsonstore.Write(filepath.Join(resDir, "gamedata", "excel", "item_table.json"), map[string]any{"items": tableItems}, false); err != nil {
		b.Fatal(err)
	}
	itemPNG := filepath.Join(resDir, "template", "items", "30001.png")
	avatarPNG := filepath.Join(resDir, "template", "avatar", "char_002_amiya.png")
	writeSynthPNG(b, itemPNG, 128, 128)
	writeSynthPNG(b, avatarPNG, 180, 180)
	svc := NewService(config.Paths{}, Config{ResourceDir: resDir, WebPEncoder: NewPureGoWebPEncoder()})
	return svc, itemPNG, avatarPNG
}

func BenchmarkItemFile_DirectHit(b *testing.B) {
	svc, _, _ := setupAssetBenchFixtures(b)
	b.ResetTimer()
	for b.Loop() {
		if _, ok, err := svc.ItemFile("30001"); err != nil || !ok {
			b.Fatalf("expected hit: ok=%v err=%v", ok, err)
		}
	}
}

func BenchmarkItemFile_IconIDLookup(b *testing.B) {
	svc, _, _ := setupAssetBenchFixtures(b)
	b.ResetTimer()
	for b.Loop() {
		if _, ok, err := svc.ItemFile("MTL_SL_0001"); err != nil || !ok {
			b.Fatalf("expected hit: ok=%v err=%v", ok, err)
		}
	}
}
