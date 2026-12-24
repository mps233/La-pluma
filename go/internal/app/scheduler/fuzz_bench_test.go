package scheduler

import "testing"

func FuzzParseClockAndDropTargets(f *testing.F) {
	f.Add("08:30", "30013=5,30023=10")
	f.Add("24:00", "30013=0")
	f.Add("23:59", "30013=9999999999999999999999999999")
	f.Add("", "")

	f.Fuzz(func(t *testing.T, clock, drops string) {
		h, m, ok := ParseClock(clock)
		if ok && (h < 0 || h > 23 || m < 0 || m > 59) {
			t.Fatalf("invalid parsed clock %q -> %d:%d", clock, h, m)
		}
		entries, ok := parseDropTargetEntries(drops)
		if ok {
			_ = dropTargetMap(entries)
		}
	})
}

func FuzzParseTaskSummary(f *testing.F) {
	f.Add("[Fight] 10:00:00 - 10:05:00 (5m 0s)\nFight 1-7 10 times, used 1 medicine, used 0 stone\ntotal drops: 固源岩 × 12, 固源岩组 × 2")
	f.Add("1. ★★★★★ 资深干员, 狙击, Recruited\nRecruited 2 times\nRefreshed 1 times")
	f.Add("Control: 凯尔希\nMfg: 砾, 槐琥")
	f.Add("")

	f.Fuzz(func(t *testing.T, output string) {
		if len(output) > 32*1024 {
			return
		}
		_ = ParseTaskSummary("理智作战", output)
		_ = IsFightSanityDepleted(output, "1-7")
	})
}

func BenchmarkParseTaskSummary(b *testing.B) {
	sample := "Summary\n------------\n[Fight] 10:00:00 - 10:15:32 (15m 32s) Completed\nFight 1-7 12 times, used 2 medicine, used 0 stone\ntotal drops: 固源岩 × 15, 固源岩组 × 3, 龙门币 × 2400\n1. ★★★★☆ 医疗, 费用回复, Recruited\nRecruited 1 times\nRefreshed 2 times\nControl: 阿米娅, 凯尔希\nMfg: 砾, 槐琥, 泡泡\n"
	b.SetBytes(int64(len(sample)))
	b.ResetTimer()
	for b.Loop() {
		_ = ParseTaskSummary("理智作战", sample)
	}
}

func BenchmarkBuildScheduledTaskFlowPlan(b *testing.B) {
	flow := []map[string]any{
		{"id": "startup", "commandId": "startup", "name": "启动游戏", "enabled": true, "params": map[string]any{"clientType": "Official"}},
		{"id": "fight", "commandId": "fight", "name": "理智作战", "enabled": true, "params": map[string]any{"stage": "1-7", "times": 6, "series": "0", "drops": "30013=5,30023=3", "report_to_penguin": true}},
		{"id": "infrast", "commandId": "infrast", "name": "基建换班", "enabled": true, "taskType": "Infrast", "params": map[string]any{"mode": 0}},
		{"id": "recruit", "commandId": "recruit", "name": "自动公招", "enabled": true, "taskType": "Recruit", "params": map[string]any{"skip_robot": true}},
		{"id": "mall", "commandId": "mall", "name": "信用收支", "enabled": true, "taskType": "Mall", "params": map[string]any{}},
		{"id": "award", "commandId": "award", "name": "领取奖励", "enabled": true, "taskType": "Award", "params": map[string]any{}},
		{"id": "closedown", "commandId": "closedown", "name": "关闭游戏", "enabled": true, "params": map[string]any{"recognizeDepotBeforeClose": true}},
	}
	defaults := ConnectionDefaults{Address: "127.0.0.1:5555", ClientType: "Official"}
	b.ResetTimer()
	for b.Loop() {
		res := BuildScheduledTaskFlowPlan(flow, defaults)
		if !res.Success {
			b.Fatalf("unexpected failure: %s", res.Message)
		}
	}
}
