//go:build !windows

package maa

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLatestRoguelikeProgressCachesAndFallsBackToBackupLog(t *testing.T) {
	service, _ := newTestService(t)
	debugDir := service.cfg.Paths.MaaLogDir()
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

	// Verify >2MB combat trace noise does not truncate earlier BlackFlowStrategyStarted / TaskChainStart.
	noise := strings.Repeat("[2026-12-29 16:40:00][TRC] analyze | MatchTemplate noisy_combat_line_padding_0123456789\n", 30000)
	largeLog := `Assistant::append_callback | SubTaskExtraInfo {"what":"BlackFlowStrategyStarted","taskchain":"Roguelike","details":{"profile":"burn_with_investment"}}` + "\n" +
		`Assistant::append_callback | TaskChainStart {"taskchain":"Roguelike","taskid":2}` + "\n" +
		noise +
		`Assistant::append_callback | SubTaskExtraInfo {"what":"StageInfo","taskchain":"Roguelike","details":{"name":"急不可耐"}}` + "\n"
	if err := os.WriteFile(logPath, []byte(largeLog), 0o600); err != nil {
		t.Fatalf("write large log: %v", err)
	}
	future2 := time.Now().Add(4 * time.Second)
	_ = os.Chtimes(logPath, future2, future2)
	got4, ok4, err4 := service.LatestRoguelikeProgress(t.Context())
	if err4 != nil || !ok4 {
		t.Fatalf("large log read = (%+v, %v, %v)", got4, ok4, err4)
	}
	if got4.Theme != "BlackFlow" || got4.Strategy != "burn_with_investment" || got4.CurrentNode != "急不可耐" {
		t.Fatalf("large log truncated early session metadata: %+v", got4)
	}

	// Verify mid-run log rotation bridges TaskChainStart/Strategy/RunsCompleted from asst.bak.log into asst.log.
	bakRotated := strings.Join([]string{
		`Assistant::append_callback | SubTaskExtraInfo {"what":"BlackFlowStrategyStarted","taskchain":"Roguelike","details":{"profile":"burn_with_investment"}}`,
		`Assistant::append_callback | TaskChainStart {"taskchain":"Roguelike","taskid":2}`,
		`Assistant::append_callback | SubTaskExtraInfo {"what":"RoguelikeSettlement","taskchain":"Roguelike","details":{"game_pass":false,"floor":1,"score":69}}`,
		`Assistant::append_callback | SubTaskExtraInfo {"what":"BlackFlowMilestoneChanged","taskchain":"Roguelike","details":{"milestone_id":"burn_floor1_shop","floor":1,"status":"available"}}`,
	}, "\n") + "\n"
	primaryRotated := strings.Join([]string{
		`Assistant::append_callback | SubTaskExtraInfo {"what":"BlackFlowRoutingDecision","taskchain":"Roguelike","details":{"floor":2,"node_name":"险路尽头","action_points_after":4}}`,
		`Assistant::append_callback | SubTaskExtraInfo {"what":"RoguelikeSettlement","taskchain":"Roguelike","details":{"game_pass":false,"floor":2,"score":125}}`,
		`Assistant::append_callback | TaskChainCompleted {"taskchain":"Roguelike","taskid":2}`,
	}, "\n") + "\n"
	if err := os.WriteFile(bakPath, []byte(bakRotated), 0o600); err != nil {
		t.Fatalf("write rotated bak: %v", err)
	}
	if err := os.WriteFile(logPath, []byte(primaryRotated), 0o600); err != nil {
		t.Fatalf("write rotated primary: %v", err)
	}
	future3 := time.Now().Add(6 * time.Second)
	_ = os.Chtimes(bakPath, future3, future3)
	_ = os.Chtimes(logPath, future3, future3)
	got5, ok5, err5 := service.LatestRoguelikeProgress(t.Context())
	if err5 != nil || !ok5 {
		t.Fatalf("rotated read = (%+v, %v, %v)", got5, ok5, err5)
	}
	if got5.Theme != "BlackFlow" || got5.Strategy != "burn_with_investment" || got5.RunsCompleted != 2 || got5.CurrentNode != "险路尽头" || got5.Status != "completed" {
		t.Fatalf("mid-run rotation did not bridge bak+primary: %+v", got5)
	}
}

func TestBuildTaskFilePrependsStartUpForRoguelikeAndReclamation(t *testing.T) {
	for _, taskType := range []string{"Roguelike", "Reclamation"} {
		out, err := buildTaskFile(map[string]any{
			"name":        "集成战略",
			"type":        taskType,
			"client_type": "Official",
			"params":      map[string]any{"theme": "BlackFlow", "starts_count": 1},
		})
		if err != nil {
			t.Fatalf("buildTaskFile(%s): %v", taskType, err)
		}
		tasks, _ := out["tasks"].([]any)
		if len(tasks) != 2 {
			t.Fatalf("%s: expected [StartUp, %s], got %d tasks: %+v", taskType, taskType, len(tasks), tasks)
		}
		first, _ := tasks[0].(map[string]any)
		second, _ := tasks[1].(map[string]any)
		if first["type"] != "StartUp" || second["type"] != taskType {
			t.Fatalf("%s: unexpected task order: %+v", taskType, tasks)
		}
		params, _ := first["params"].(map[string]any)
		if enabled, _ := params["start_game_enabled"].(bool); !enabled {
			t.Fatalf("%s: expected StartUp start_game_enabled=true, got %+v", taskType, params)
		}
	}

	// Explicit StartUp must not be duplicated.
	explicit, err := buildTaskFile(map[string]any{
		"tasks": []any{
			map[string]any{"name": "启动游戏", "type": "StartUp", "params": map[string]any{"start_game_enabled": false}},
			map[string]any{"name": "集成战略", "type": "Roguelike", "params": map[string]any{"theme": "Phantom"}},
		},
	})
	if err != nil {
		t.Fatalf("explicit StartUp: %v", err)
	}
	if tasks, _ := explicit["tasks"].([]any); len(tasks) != 2 {
		t.Fatalf("explicit StartUp should not duplicate, got %d tasks", len(tasks))
	}
}
