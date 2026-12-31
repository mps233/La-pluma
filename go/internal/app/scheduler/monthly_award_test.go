package scheduler

import (
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

func TestMonthlyAwardTrackingSkipsCompletedStoresInSameMonth(t *testing.T) {
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.FixedZone("CST", 8*3600))
	paths := config.Paths{DataDir: t.TempDir()}
	svc := New(nil, paths, Options{Now: func() time.Time { return now }})

	completed := svc.recordMonthlyAwardCompletions(
		`SubTaskCompleted {"task":"MonthlyGreenTicketCompleted"}`+"\n"+
			`SubTaskCompleted {"task":"MonthlyRedTicketCompleted"}`,
		"Official",
	)
	if len(completed) != 2 {
		t.Fatalf("expected 2 completed stores, got %v", completed)
	}

	task := map[string]any{
		"id":       "award",
		"taskType": "Award",
		"params": map[string]any{
			"award":                           true,
			"green_ticket_floor1":             true,
			"yellow_ticket_module_data_block": true,
			"red_ticket_module_data_block":    true,
		},
	}
	_, filtered, skipped := svc.applyMonthlyAwardSkip(task, taskParams(task), "Official")
	if len(skipped) != 2 {
		t.Fatalf("expected green & red skipped, got %v", skipped)
	}
	if boolField(filtered, "green_ticket_floor1") || boolField(filtered, "red_ticket_module_data_block") {
		t.Fatalf("completed monthly ticket stores should be disabled: %#v", filtered)
	}
	if !boolField(filtered, "yellow_ticket_module_data_block") {
		t.Fatalf("incomplete yellow ticket store should remain enabled: %#v", filtered)
	}

	// Next month after 04:00 reset: nothing should be skipped.
	now = time.Date(2027, 1, 1, 5, 0, 0, 0, time.FixedZone("CST", 8*3600))
	_, nextMonthFiltered, nextMonthSkipped := svc.applyMonthlyAwardSkip(task, taskParams(task), "Official")
	if len(nextMonthSkipped) != 0 || !boolField(nextMonthFiltered, "green_ticket_floor1") {
		t.Fatalf("expected monthly skip reset in new month, skipped=%v filtered=%#v", nextMonthSkipped, nextMonthFiltered)
	}
}

func TestDaysUntilGameWeekEnd(t *testing.T) {
	cst := time.FixedZone("CST", 8*3600)
	// Thursday 10:00 -> Thu/Fri/Sat/Sun = 4 days left until Monday 04:00.
	thu := time.Date(2026, 12, 31, 10, 0, 0, 0, cst)
	if got := daysUntilGameWeekEnd(thu, "Official"); got != 4 {
		t.Fatalf("Thursday 10:00 -> got %d, want 4", got)
	}
	// Monday 02:00 is still Sunday in game day -> 1 day left.
	monEarly := time.Date(2027, 1, 4, 2, 0, 0, 0, cst)
	if got := daysUntilGameWeekEnd(monEarly, "Official"); got != 1 {
		t.Fatalf("Monday 02:00 -> got %d, want 1", got)
	}
	// Monday 05:00 is fresh Monday -> 7 days left.
	monFresh := time.Date(2027, 1, 4, 5, 0, 0, 0, cst)
	if got := daysUntilGameWeekEnd(monFresh, "Official"); got != 7 {
		t.Fatalf("Monday 05:00 -> got %d, want 7", got)
	}
}
