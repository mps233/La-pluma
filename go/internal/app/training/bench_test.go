package training

import (
	"fmt"
	"path/filepath"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

func setupTrainingBenchFixtures(b *testing.B, numOps int) *Service {
	b.Helper()
	dir := b.TempDir()
	paths := config.Paths{
		DataDir:     filepath.Join(dir, "data"),
		MaaDataDir:  filepath.Join(dir, "maa"),
		MaaCacheDir: filepath.Join(dir, "cache"),
	}
	profs := []string{"GUARD", "SNIPER", "CASTER", "MEDIC", "TANK", "VANGUARD", "SUPPORT", "SPECIAL"}
	chars := make(map[string]any, numOps)
	opMats := make(map[string]any, numOps)
	operBox := make([]any, 0, numOps)
	for i := 0; i < numOps; i++ {
		id := fmt.Sprintf("char_%03d_op%d", i, i)
		name := fmt.Sprintf("干员%03d号", i)
		rarity := float64((i % 4) + 3)
		prof := profs[i%len(profs)]
		chars[id] = map[string]any{
			"name": name, "rarity": rarity, "profession": prof, "position": "MELEE",
		}
		opMats[id] = map[string]any{
			"name": name, "rarity": rarity, "profession": prof,
			"elite1": map[string]any{
				"lmd": 30000,
				"materials": []any{
					map[string]any{"id": "30012", "name": "固源岩", "count": 5},
					map[string]any{"id": "30022", "name": "糖", "count": 4},
				},
				"chips": []any{map[string]any{"id": "3211", "name": "先锋芯片", "count": 5}},
			},
			"elite2": map[string]any{
				"lmd": 180000,
				"materials": []any{
					map[string]any{"id": "30014", "name": "提纯源岩", "count": 4},
					map[string]any{"id": "30064", "name": "改量装置", "count": 6},
				},
				"chips": []any{map[string]any{"id": "3213", "name": "先锋双芯片", "count": 4}},
			},
		}
		if i%2 == 0 {
			operBox = append(operBox, map[string]any{
				"id": id, "name": name, "rarity": rarity, "elite": float64(i % 3), "level": float64(50), "potential": float64(1), "own": true,
			})
		}
	}
	if err := jsonstore.Write(filepath.Join(paths.MaaDataDir, "resource", "battle_data.json"), map[string]any{"chars": chars}, false); err != nil {
		b.Fatal(err)
	}
	if err := jsonstore.Write(filepath.Join(paths.DataDir, "operator-materials.json"), map[string]any{"operators": opMats}, false); err != nil {
		b.Fatal(err)
	}
	if err := jsonstore.Write(paths.OperBoxPath(), map[string]any{"data": operBox}, false); err != nil {
		b.Fatal(err)
	}
	if err := jsonstore.Write(paths.DepotPath(), map[string]any{"items": []any{
		map[string]any{"id": "30012", "count": 50},
		map[string]any{"id": "30014", "count": 2},
		map[string]any{"id": "4001", "count": 500000},
	}}, false); err != nil {
		b.Fatal(err)
	}
	return NewWithOptions(Options{Paths: paths})
}

func BenchmarkGetOperatorList_350Ops(b *testing.B) {
	svc := setupTrainingBenchFixtures(b, 350)
	b.ResetTimer()
	for b.Loop() {
		ops, err := svc.GetOperatorList(OperatorFilters{Status: "all"})
		if err != nil || len(ops) != 350 {
			b.Fatalf("unexpected: len=%d err=%v", len(ops), err)
		}
	}
}

func BenchmarkGetOperatorCounts_350Ops(b *testing.B) {
	svc := setupTrainingBenchFixtures(b, 350)
	b.ResetTimer()
	for b.Loop() {
		if _, err := svc.GetOperatorCounts(nil); err != nil {
			b.Fatal(err)
		}
	}
}
