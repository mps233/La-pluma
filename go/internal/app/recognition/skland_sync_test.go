package recognition

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

func TestSyncOperBoxFromSklandMergesCatalog(t *testing.T) {
	dataDir := t.TempDir()
	maaDir := t.TempDir()
	paths := config.Paths{DataDir: dataDir, MaaDataDir: maaDir}

	if err := jsonstore.Write(filepath.Join(maaDir, "resource", "battle_data.json"), map[string]any{
		"chars": map[string]any{
			"char_002_amiya":  map[string]any{"name": "阿米娅", "rarity": 5, "profession": "CASTER", "position": "RANGED"},
			"char_172_svrash": map[string]any{"name": "银灰", "rarity": 6, "profession": "WARRIOR", "position": "MELEE"},
		},
	}, true); err != nil {
		t.Fatalf("write battle_data: %v", err)
	}

	svc := New(Options{Paths: paths, Now: func() time.Time { return time.Date(2026, 12, 11, 5, 0, 0, 0, time.UTC) }})
	err := svc.SyncOperBoxFromSkland([]SklandOperatorInput{
		{
			ID: "char_172_svrash", Name: "银灰", Rarity: 6, EvolvePhase: 2, Level: 90,
			PotentialRank: 5, FavorPercent: 200,
			Skills: []SklandSkillInput{{ID: "skchr_svrash_3", Level: 3}},
			Equips: []SklandEquipInput{{ID: "uniequip_002_svrash", Name: "雪境", Level: 3}},
		},
	}, "2026-12-11T05:00:00.000Z")
	if err != nil {
		t.Fatalf("sync operbox: %v", err)
	}

	raw, err := jsonstore.Read(paths.OperBoxPath(), nil)
	if err != nil {
		t.Fatalf("read operbox: %v", err)
	}
	doc, err := snapshot.DecodeOperBox(raw)
	if err != nil {
		t.Fatalf("decode operbox: %v", err)
	}
	if doc.Source != "skland" || doc.OperCount != 1 || doc.TotalOperCount != 2 {
		t.Fatalf("unexpected operbox meta: %+v", doc)
	}
	entry := doc.Data[0].(map[string]any)
	if entry["id"] != "char_172_svrash" || entry["profession"] != "WARRIOR" {
		t.Fatalf("unexpected owned entry: %+v", entry)
	}
	if pot, _ := entry["potential"].(interface{ String() string }); pot == nil || pot.String() != "6" {
		t.Fatalf("expected potential 6, got %#v", entry["potential"])
	}
}

func TestSyncDepotFromSklandPreservesNonOverlappingItems(t *testing.T) {
	dataDir := t.TempDir()
	maaDir := t.TempDir()
	paths := config.Paths{DataDir: dataDir, MaaDataDir: maaDir}

	if err := jsonstore.Write(filepath.Join(maaDir, "resource", "item_index.json"), map[string]any{
		"30013": map[string]any{"name": "固源岩组", "classifyType": "MATERIAL", "sortId": 10},
		"4001":  map[string]any{"name": "龙门币", "classifyType": "NORMAL", "sortId": 1},
	}, true); err != nil {
		t.Fatalf("write item_index: %v", err)
	}
	if err := jsonstore.Write(filepath.Join(maaDir, "resource", "gamedata", "excel", "item_table.json"), map[string]any{
		"items": map[string]any{
			"30013": map[string]any{"name": "固源岩组", "iconId": "MTL_SL_R3", "classifyType": "MATERIAL", "sortId": 10},
			"4001":  map[string]any{"name": "龙门币", "iconId": "GOLD", "classifyType": "NORMAL", "sortId": 1},
		},
	}, true); err != nil {
		t.Fatalf("write item_table: %v", err)
	}

	// Pre-populate depot with an old item count and an extra non-Skland item.
	if err := jsonstore.Write(paths.DepotPath(), DepotOutput{
		Timestamp: "2026-12-10T00:00:00.000Z",
		Source:    "maa",
		ItemCount: 2,
		Complete:  true,
		Items: []DepotItem{
			{ID: "30013", Name: "固源岩组", Count: 5, IconID: "MTL_SL_R3", ClassifyType: "MATERIAL", SortID: 10},
			{ID: "7001", Name: "招聘许可", Count: 88, IconID: "TKT_RECRUIT", ClassifyType: "TKT", SortID: 20},
		},
	}, true); err != nil {
		t.Fatalf("seed depot: %v", err)
	}

	svc := New(Options{Paths: paths})
	err := svc.SyncDepotFromSkland([]SklandItemInput{
		{ID: "30013", Count: 42},
		{ID: "4001", Count: 500000},
	}, "2026-12-11T05:00:00.000Z")
	if err != nil {
		t.Fatalf("sync depot: %v", err)
	}

	raw, err := jsonstore.Read(paths.DepotPath(), nil)
	if err != nil {
		t.Fatalf("read depot: %v", err)
	}
	doc, err := snapshot.DecodeDepot(raw)
	if err != nil {
		t.Fatalf("decode depot: %v", err)
	}
	if doc.Source != "skland" || doc.ItemCount != 3 || !doc.Complete {
		t.Fatalf("unexpected depot header: %+v", doc)
	}
	byID := map[string]DepotItem{}
	for _, it := range doc.Items {
		byID[it.ID] = it
	}
	if byID["30013"].Count.(interface{ String() string }).String() != "42" {
		t.Fatalf("30013 should be updated to 42, got %#v", byID["30013"].Count)
	}
	if byID["4001"].Name != "龙门币" {
		t.Fatalf("4001 should be enriched, got %+v", byID["4001"])
	}
	if byID["7001"].Count.(interface{ String() string }).String() != "88" {
		t.Fatalf("existing non-overlapping item 7001 should be preserved, got %+v", byID["7001"])
	}
}
