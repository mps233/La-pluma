//go:build !windows

package maa

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLatestRoguelikeProgressCachesAndFallsBackToBackupLog(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	debugDir := filepath.Join(root, "debug")
	if err := os.MkdirAll(debugDir, 0o700); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(debugDir, "asst.log")
	bakPath := filepath.Join(debugDir, "asst.bak.log")

	bakContent := `Assistant::append_callback | TaskChainStart {"what":"TaskChainStart","taskchain":"Roguelike","details":{"theme":"BlackFlow"}}` + "\n" +
		`Assistant::append_callback | BlackFlowRoutingDecision {"what":"BlackFlowRoutingDecision","taskchain":"Roguelike","details":{"profile":"investment","floor":3,"node_name":"诡意行商","action_points_after":2}}` + "\n"
	if err := os.WriteFile(bakPath, []byte(bakContent), 0o600); err != nil {
		t.Fatalf("write backup log: %v", err)
	}
	writeAsstLog(t, service, "no roguelike callbacks yet\n")

	got, ok, err := service.LatestRoguelikeProgress(t.Context())
	if err != nil || !ok {
		t.Fatalf("fallback read = (%+v, %v, %v)", got, ok, err)
	}
	if got.Theme != "BlackFlow" || got.Floor != 3 || got.CurrentNode != "诡意行商" || got.ActionPoints == nil || *got.ActionPoints != 2 {
		t.Fatalf("unexpected fallback progress = %+v", got)
	}

	// Second read hits cache when mtime/size are unchanged.
	got2, ok2, err2 := service.LatestRoguelikeProgress(t.Context())
	if err2 != nil || !ok2 || got2.Floor != 3 {
		t.Fatalf("cached read = (%+v, %v, %v)", got2, ok2, err2)
	}

	// Updating primary log invalidates cache and reflects the new session.
	primaryContent := `Assistant::append_callback | TaskChainStart {"what":"TaskChainStart","taskchain":"Roguelike","details":{"theme":"Sami"}}` + "\n" +
		`Assistant::append_callback | RoguelikeSettlement {"what":"RoguelikeSettlement","taskchain":"Roguelike","details":{"game_pass":true,"floor":5,"score":1999}}` + "\n" +
		`Assistant::append_callback | TaskChainCompleted {"what":"TaskChainCompleted","taskchain":"Roguelike","details":{}}` + "\n"
	if err := os.WriteFile(logPath, []byte(primaryContent), 0o600); err != nil {
		t.Fatalf("update primary log: %v", err)
	}
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(logPath, future, future)

	got3, ok3, err3 := service.LatestRoguelikeProgress(t.Context())
	if err3 != nil || !ok3 {
		t.Fatalf("updated read = (%+v, %v, %v)", got3, ok3, err3)
	}
	if got3.Theme != "Sami" || got3.Status != "completed" || got3.Settlement == nil || got3.Settlement.Score != 1999 {
		t.Fatalf("unexpected updated progress = %+v", got3)
	}
}
