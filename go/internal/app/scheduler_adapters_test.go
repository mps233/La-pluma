package app

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/activity"
	"github.com/mps233/la-pluma/go/internal/app/mastery"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maa/logtail"
)

func TestReplaceActivityCodeUsesCurrentActivityPrefix(t *testing.T) {
	now := time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "StageActivityV2.json")
	data, err := json.Marshal(map[string]any{
		"Official": map[string]any{
			"sideStoryStage": map[string]any{
				"act_test": map[string]any{
					"Activity": map[string]any{
						"StageName":     "测试活动",
						"UtcStartTime":  "2026/11/08 00:00:00",
						"UtcExpireTime": "2026/11/09 00:00:00",
						"TimeZone":      float64(0),
					},
					"Stages": []any{map[string]any{"Value": "ACT-1"}, map[string]any{"Value": "ACT-2"}},
				},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	service := activity.NewWithOptions(activity.Options{
		Paths:             config.Paths{CacheDir: filepath.Dir(path)},
		StageActivityPath: path,
		Now:               func() time.Time { return now },
	})
	if got := replaceActivityCode(service, "HD-7", "Official"); got != "ACT-7" {
		t.Fatalf("resolved stage = %q", got)
	}
	if got := replaceActivityCode(service, "1-7", "Official"); got != "1-7" {
		t.Fatalf("plain stage = %q", got)
	}
}

func TestAdbDeviceProbeImplementsSchedulerProbe(t *testing.T) {
	var _ scheduler.DeviceProbe = adbDeviceProbe{}
}

func TestTaskCompletionNotifierToleratesMissingService(t *testing.T) {
	notifier := taskCompletionNotifier{}
	if err := notifier.Notify(context.Background(), "schedule-1", nil); err != nil {
		t.Fatalf("nil summary = %v", err)
	}
	if err := notifier.Notify(context.Background(), "schedule-1", &scheduler.ExecutionSummary{SuccessCount: 1}); err != nil {
		t.Fatalf("nil service = %v", err)
	}
}

func TestSchedulerFightCallbacksReadsOnlyTheFightWindow(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "asst.log")
	first := `[2026-11-30 07:00:00.000][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo {"details":{"stats":[{"addQuantity":9,"itemId":"4001","itemName":"龙门币"}],"stage":{"stageCode":"1-7"}},"what":"StageDrops"}` + "\n"
	if err := os.WriteFile(logPath, []byte(first), 0o600); err != nil {
		t.Fatal(err)
	}
	adapter := schedulerFightCallbacks{path: logPath}
	checkpoint := adapter.Checkpoint(context.Background())
	if checkpoint == "" {
		t.Fatal("expected a checkpoint")
	}

	appendLine := `[2026-11-30 08:20:50.597][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo {"details":{"stats":[{"addQuantity":2,"itemId":"31053","itemName":"化合切削液"}],"stage":{"stageCode":"OS-9"}},"what":"StageDrops"}` + "\n" +
		`[2026-11-30 08:20:57.000][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo {"details":{"sanity_cost":21},"what":"FightTimes"}` + "\n"
	file, err := os.OpenFile(logPath, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.WriteString(appendLine); err != nil {
		t.Fatal(err)
	}
	_ = file.Close()

	result := adapter.Summary(context.Background(), checkpoint)
	if result == nil {
		t.Fatal("expected a callback summary")
	}
	// Only the window after the checkpoint counts: the earlier 1-7 battle is
	// not part of this fight.
	if result.Stage != "OS-9" || result.SanityUsed != 21 {
		t.Fatalf("result = %+v", result)
	}
	if len(result.Items) != 1 || result.Items[0].Name != "化合切削液" || result.Items[0].Count != 2 {
		t.Fatalf("items = %#v", result.Items)
	}
}

func TestSchedulerFightCallbacksKeepsTheWindowStart(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "asst.log")
	if err := os.WriteFile(logPath, []byte("seed\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	adapter := schedulerFightCallbacks{path: logPath}
	checkpoint := adapter.Checkpoint(context.Background())

	// The first callback must survive even when the window exceeds the cap.
	head := `Assistant::append_callback | SubTaskExtraInfo {"details":{"stats":[{"addQuantity":2,"itemId":"31053","itemName":"化合切削液"}],"stage":{"stageCode":"OS-9"}},"what":"StageDrops"}` + "\n"
	tail := strings.Repeat("noise line\n", 64*1024)
	file, err := os.OpenFile(logPath, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.WriteString(head + tail); err != nil {
		t.Fatal(err)
	}
	_ = file.Close()

	window, err := logtail.ReadHeadSince(logPath, checkpoint, int64(len(head)))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(window, `"stageCode":"OS-9"`) {
		t.Fatalf("window lost its start: %q", window[:min(len(window), 80)])
	}
	result := adapter.Summary(context.Background(), checkpoint)
	if result == nil || result.Stage != "OS-9" || len(result.Items) != 1 {
		t.Fatalf("result = %+v", result)
	}
}

func TestMasteryLogReaderStreamsPastNoiseAndHandlesRotation(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "asst.log")
	if err := os.WriteFile(logPath, []byte("old seed line\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	reader := masteryLogReader{path: logPath}
	cp, err := reader.CreateCheckpoint(context.Background())
	if err != nil || cp == nil {
		t.Fatalf("CreateCheckpoint: %v", err)
	}

	// Write >2MB of verbose non-callback noise before the terminal OperProgressDetail.
	f, err := os.OpenFile(logPath, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	chunk := strings.Repeat("[TRC] verbose template scan line 0123456789abcdef\n", 1000)
	for range 50 {
		_, _ = f.WriteString(chunk)
	}
	detail := `[INF] Assistant::append_callback | SubTaskExtraInfo {"what":"OperProgressDetail","details":{"name":"玛恩纳","result":"Success","result_detail":"Completed","skill_mastery":[0,0,3]}}` + "\n"
	_, _ = f.WriteString(detail)
	_ = f.Close()

	got, err := reader.ReadSince(context.Background(), cp, 2*1024*1024)
	if err != nil {
		t.Fatalf("ReadSince: %v", err)
	}
	if !strings.Contains(got, `"OperProgressDetail"`) || !strings.Contains(got, `"玛恩纳"`) {
		t.Fatalf("expected terminal OperProgressDetail past >2MB noise, got len=%d", len(got))
	}

	// Simulate asst.log rotation where file size drops below cp.Size.
	cpLarge := &mastery.LogCheckpoint{Path: logPath, Size: 99 * 1024 * 1024}
	if err := os.WriteFile(logPath, []byte(detail), 0o600); err != nil {
		t.Fatal(err)
	}
	rotated, err := reader.ReadSince(context.Background(), cpLarge, 2*1024*1024)
	if err != nil {
		t.Fatalf("ReadSince rotated: %v", err)
	}
	if !strings.Contains(rotated, `"OperProgressDetail"`) {
		t.Fatalf("expected callback after log rotation, got %q", rotated)
	}
}
