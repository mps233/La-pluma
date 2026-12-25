package main

import (
	"bytes"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/mps233/la-pluma/go/internal/app/drops"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/skland"
)

func TestComputeLiveSanity(t *testing.T) {
	now := time.Date(2026, 12, 25, 14, 0, 0, 0, time.Local)

	t.Run("uses CompleteRecoveryTime", func(t *testing.T) {
		completeAt := now.Add(30 * time.Minute)
		cur, maxVal, rem := computeLiveSanity(skland.Sanity{
			Current:              120,
			Max:                  135,
			CompleteRecoveryTime: completeAt.Unix(),
		}, now)
		if cur != 130 || maxVal != 135 {
			t.Fatalf("got %d/%d, want 130/135", cur, maxVal)
		}
		if rem != 30*time.Minute {
			t.Fatalf("got remain %v, want 30m", rem)
		}
	})

	t.Run("caps at max when recovery passed", func(t *testing.T) {
		cur, maxVal, rem := computeLiveSanity(skland.Sanity{
			Current:              100,
			Max:                  135,
			CompleteRecoveryTime: now.Add(-5 * time.Minute).Unix(),
		}, now)
		if cur != 135 || maxVal != 135 || rem != 0 {
			t.Fatalf("got %d/%d rem=%v, want 135/135 rem=0", cur, maxVal, rem)
		}
	})

	t.Run("falls back to ReportAt elapsed recovery", func(t *testing.T) {
		cur, maxVal, rem := computeLiveSanity(skland.Sanity{
			Current:  100,
			Max:      135,
			ReportAt: now.Add(-18 * time.Minute).Format(time.RFC3339Nano),
		}, now)
		if cur != 103 || maxVal != 135 {
			t.Fatalf("got %d/%d, want 103/135", cur, maxVal)
		}
		if rem != 32*6*time.Minute {
			t.Fatalf("got remain %v, want %v", rem, 32*6*time.Minute)
		}
	})

	t.Run("already full", func(t *testing.T) {
		cur, maxVal, rem := computeLiveSanity(skland.Sanity{Current: 140, Max: 135}, now)
		if cur != 140 || maxVal != 135 || rem != 0 {
			t.Fatalf("got %d/%d rem=%v, want 140/135 rem=0", cur, maxVal, rem)
		}
	})
}

func TestBuildTraySanitySnapshot(t *testing.T) {
	now := time.Date(2026, 12, 25, 22, 30, 0, 0, time.Local)
	snap := buildTraySanitySnapshot(skland.Snapshot{
		Nickname:  "羽毛笔",
		FetchedAt: now.Add(-10 * time.Minute).Format(time.RFC3339Nano),
		Profile:   &skland.Profile{Level: 120, SecretaryCharID: "char_421_crow"},
		Sanity: &skland.Sanity{
			Current:              100,
			Max:                  135,
			CompleteRecoveryTime: now.Add(3*time.Hour + 30*time.Minute).Unix(),
		},
		Routine: &skland.Routine{
			DailyCurrent:  100,
			DailyTotal:    100,
			WeeklyCurrent: 800,
			WeeklyTotal:   1000,
		},
		Campaign: &skland.Campaign{Current: 1800, Total: 1800},
		Training: &skland.Training{TraineeName: "维什戴尔", TrainerName: "艾丽妮", RemainSecs: 3600},
		Building: &skland.BuildingSummary{LaborCurrent: 186, LaborMax: 200, RecruitReady: 2, RecruitTotal: 4, TiredCount: 3, ClueBoardCount: 5, ClueSharing: true},
	}, now)

	if !snap.Available || snap.Nickname != "羽毛笔" || snap.Level != 120 || snap.AvatarCharID != "char_421_crow" {
		t.Fatalf("unexpected header fields: %+v", snap)
	}
	if snap.ClockLabel != "明日 02:00" {
		t.Fatalf("got ClockLabel %q, want 明日 02:00", snap.ClockLabel)
	}
	if snap.DailyCur != 100 || snap.WeeklyCur != 800 || snap.CampaignCur != 1800 || snap.LaborCur != 186 {
		t.Fatalf("unexpected routine/building stats: %+v", snap)
	}
	if snap.RecruitReady != 2 || snap.TiredCount != 3 || snap.ClueCount != 5 || !snap.ClueSharing || snap.TrainingName != "维什戴尔" {
		t.Fatalf("unexpected base details: %+v", snap)
	}
}

func TestBuildTrayDropsSnapshot(t *testing.T) {
	ds := buildTrayDropsSnapshot(drops.DropStatistics{
		Total: drops.DropTotals{Sanity: 1420, Battles: 78, Medicine: 4, Stone: 1},
		Stages: map[string]*drops.DropStatisticStage{
			"1-7":  {Sanity: 360, Battles: 60},
			"RS-8": {Sanity: 720, Battles: 40},
			"CE-6": {Sanity: 340, Battles: 10},
		},
		DailyTrend: []drops.DailyDropTrend{
			{Date: "2026-12-19", Sanity: 220, Battles: 12},
			{Date: "2026-12-20", Sanity: 0, Battles: 0},
			{Date: "2026-12-21", Sanity: 360, Battles: 18},
		},
	}, 7)
	if ds.ActiveDays != 2 || ds.StageCount != 3 || len(ds.TopStages) != 3 {
		t.Fatalf("unexpected drops snapshot: %+v", ds)
	}
	if ds.TopStages[0].Stage != "RS-8" {
		t.Fatalf("expected RS-8 top stage, got %+v", ds.TopStages[0])
	}
}

func TestFormatNextSchedule(t *testing.T) {
	now := time.Date(2026, 12, 25, 14, 15, 0, 0, time.Local)

	t.Run("picks earliest upcoming today and ignores auto-update", func(t *testing.T) {
		got := formatNextSchedule([]scheduler.ScheduleState{
			{ScheduleID: scheduler.AutoUpdateScheduleID, Times: []string{"14:20"}},
			{ScheduleID: "daily", Times: []string{"08:00", "20:30", "16:00"}},
		}, now)
		if got != "今日 16:00" {
			t.Fatalf("got %q, want 今日 16:00", got)
		}
	})

	t.Run("rolls over to tomorrow when all clocks passed", func(t *testing.T) {
		got := formatNextSchedule([]scheduler.ScheduleState{
			{ScheduleID: "daily", Times: []string{"07:30", "12:00"}},
		}, now)
		if got != "明日 07:30" {
			t.Fatalf("got %q, want 明日 07:30", got)
		}
	})

	t.Run("no enabled schedule", func(t *testing.T) {
		got := formatNextSchedule(nil, now)
		if got != "未启用" {
			t.Fatalf("got %q, want 未启用", got)
		}
	})
}

func TestFormatLastExecutionSummaryAndTooltip(t *testing.T) {
	summary, dur, failed := formatLastExecutionSummary(&scheduler.ExecutionSummary{
		SuccessCount: 7,
		SkippedCount: 2,
		DurationMS:   int64((12*time.Minute + 20*time.Second) / time.Millisecond),
	})
	if summary != "成功 7 · 跳过 2" {
		t.Fatalf("unexpected summary: %q", summary)
	}
	if dur != "13m" || failed {
		t.Fatalf("unexpected duration=%q failed=%v", dur, failed)
	}

	tip := formatTrayTooltip(trayPanelSnapshot{
		Running:     true,
		StatusBadge: "运行中",
		StepText:    "3/7",
		Sanity:      traySanitySnapshot{Available: true, Current: 112, Max: 135},
	})
	if tip != "La Pluma · 运行中 3/7 · 理智 112/135" {
		t.Fatalf("unexpected tooltip: %q", tip)
	}
}

func TestBuildTrayIconPNG(t *testing.T) {
	raw := buildTrayIconPNG()
	if len(raw) == 0 {
		t.Fatal("buildTrayIconPNG returned empty bytes")
	}
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("png decode failed: %v", err)
	}
	b := img.Bounds()
	if b.Dx() != 44 || b.Dy() != 44 {
		t.Fatalf("got %dx%d, want 44x44", b.Dx(), b.Dy())
	}
	opaquePixels := 0
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			_, _, _, a := img.At(x, y).RGBA()
			if a > 0 {
				opaquePixels++
			}
		}
	}
	if opaquePixels < 150 || opaquePixels > 1200 {
		t.Fatalf("unexpected opaque pixel count %d for 44x44 quill icon", opaquePixels)
	}
}

func TestRenderTrayPanelAllTabs(t *testing.T) {
	snap := trayPanelSnapshot{
		Version:      "1.1.9",
		StatusBadge:  "空闲",
		TaskKind:     "automation",
		LastSummary:  "成功 7 · 跳过 2",
		LastDuration: "13m",
		NextSchedule: "今日 20:00",
		Schedules: []trayScheduleEntry{
			{Label: "今日流程", Times: []string{"08:00", "20:00"}},
		},
		Sanity: traySanitySnapshot{
			Available:      true,
			Nickname:       "陈",
			Level:          120,
			Current:        118,
			Max:            135,
			High:           true,
			ClockLabel:     "18:30",
			RemainShort:    "1h42m",
			DailyCur:       100,
			DailyMax:       100,
			WeeklyCur:      800,
			WeeklyMax:      1000,
			CampaignCur:    1800,
			CampaignMax:    1800,
			LaborCur:       194,
			LaborMax:       200,
			RecruitReady:   2,
			RecruitTotal:   4,
			TiredCount:     0,
			ClueCount:      6,
			ClueSharing:    true,
			HireRefresh:    3,
			TrainingName:   "维什戴尔",
			TrainerName:    "艾丽妮",
			TrainingRemain: "1h15m",
		},
		Drops: trayDropsSnapshot{
			Days:        14,
			TotalSanity: 2840,
			TotalBattle: 146,
			TotalMed:    6,
			TotalStone:  0,
			ActiveDays:  12,
			StageCount:  5,
			Daily: []trayDailyPoint{
				{Date: "2026-12-12", Sanity: 240, Battles: 12},
				{Date: "2026-12-13", Sanity: 180, Battles: 9},
				{Date: "2026-12-14", Sanity: 320, Battles: 16},
				{Date: "2026-12-15", Sanity: 260, Battles: 13},
				{Date: "2026-12-16", Sanity: 120, Battles: 6},
				{Date: "2026-12-17", Sanity: 280, Battles: 14},
				{Date: "2026-12-18", Sanity: 420, Battles: 21},
				{Date: "2026-12-19", Sanity: 200, Battles: 10},
				{Date: "2026-12-20", Sanity: 0, Battles: 0},
				{Date: "2026-12-21", Sanity: 240, Battles: 12},
				{Date: "2026-12-22", Sanity: 180, Battles: 9},
				{Date: "2026-12-23", Sanity: 160, Battles: 8},
				{Date: "2026-12-24", Sanity: 240, Battles: 12},
				{Date: "2026-12-25", Sanity: 300, Battles: 15},
			},
			TopStages: []trayStageRank{
				{Stage: "EP-8", Sanity: 1440, Battles: 72},
				{Stage: "1-7", Sanity: 720, Battles: 120},
				{Stage: "CE-6", Sanity: 480, Battles: 14},
			},
		},
	}

	var brand *ui.Bitmap
	if data, err := os.ReadFile(filepath.Join("resources", "icon.png")); err == nil {
		brand, _ = ui.DecodeBitmap(data)
	}

	for _, tc := range []struct {
		name   string
		tab    trayTab
		height float32
		want   []string
	}{
		{"overview", trayTabOverview, 390, []string{"La Pluma", "118", "/135", "100/100", "1800", "最近执行", "退出"}},
		{"base", trayTabBase, 420, []string{"无人机充能", "公开招募", "会客室线索", "维什戴尔"}},
		{"drops", trayTabDrops, 490, []string{"消耗理智", "2,840", "作战次数", "EP-8", "1-7"}},
		{"schedule", trayTabSchedule, 340, []string{"定时计划", "08:00", "20:00", "今日流程"}},
	} {
		st := &trayPanelUIState{Tab: tc.tab, DropDays: 14}
		tt := ui.NewTesterWith(func() {
			renderTrayPanel(snap, trayPanelActions{
				BrandIcon: brand,
				CanSync:   true,
				State:     st,
			})
		}, 388, tc.height, ui.TesterOptions{Dark: true})
		tt.SetScale(2)
		tt.Frame()
		texts := strings.Join(tt.Texts(), " ")
		for _, w := range tc.want {
			if !strings.Contains(texts, w) {
				t.Fatalf("tab %s missing %q in %q", tc.name, w, texts)
			}
		}
	}
}
