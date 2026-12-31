package scheduler

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

type stubMaintenanceGuard struct {
	mu     sync.Mutex
	window *MaintenanceWindow
	active bool
}

func (g *stubMaintenanceGuard) ActiveMaintenance(context.Context, string) (*MaintenanceWindow, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.active || g.window == nil {
		return nil, false
	}
	cp := *g.window
	return &cp, true
}

func (g *stubMaintenanceGuard) clear() {
	g.mu.Lock()
	g.active = false
	g.mu.Unlock()
}

func TestTriggerTaskFlowDefersDuringMaintenanceAndResumesAfter(t *testing.T) {
	now := time.Date(2026, 12, 31, 11, 0, 0, 0, time.UTC)
	guard := &stubMaintenanceGuard{
		active: true,
		window: &MaintenanceWindow{
			ID:         "m-1",
			Title:      "停机维护公告",
			UpdateType: "major",
			StartAt:    now.Add(-time.Hour),
			EndAt:      now.Add(2 * time.Hour),
		},
	}

	delayStarted := make(chan time.Duration, 1)
	releaseDelay := make(chan struct{})
	var executed atomic.Int32

	svc := New(nil, config.Paths{DataDir: t.TempDir()}, Options{
		DisableCronSchedule: true,
		Now:                 func() time.Time { return now },
		MaintenanceGuard:    guard,
		Delay: func(ctx context.Context, d time.Duration) bool {
			delayStarted <- d
			select {
			case <-releaseDelay:
				return true
			case <-ctx.Done():
				return false
			}
		},
		WrapDailyFlow: func(_ context.Context, _ string, _ func(context.Context) DailyFlowResult) DailyFlowResult {
			executed.Add(1)
			return DailyFlowResult{Success: true}
		},
	})
	defer svc.Close()

	svc.triggerTaskFlow([]any{}, "daily-0")

	select {
	case wait := <-delayStarted:
		if wait != 2*time.Hour+maintenanceResumeBuffer {
			t.Fatalf("wait = %v, want %v", wait, 2*time.Hour+maintenanceResumeBuffer)
		}
	case <-time.After(time.Second):
		t.Fatal("expected scheduler to defer during maintenance")
	}

	if executed.Load() != 0 {
		t.Fatal("task flow must not execute while maintenance is active")
	}
	deferred := svc.DeferredSchedules()
	if len(deferred) != 1 || deferred[0].ScheduleID != "daily-0" || deferred[0].Reason != "停机维护公告" {
		t.Fatalf("deferred = %+v", deferred)
	}

	// End maintenance and release delay -> flow resumes automatically.
	guard.clear()
	close(releaseDelay)

	deadline := time.Now().Add(time.Second)
	for executed.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if executed.Load() != 1 {
		t.Fatalf("executed = %d, want 1 after maintenance ends", executed.Load())
	}
	if got := svc.DeferredSchedules(); len(got) != 0 {
		t.Fatalf("deferred should be cleared after resume, got %+v", got)
	}
}
