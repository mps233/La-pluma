package mastery

import (
	"context"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
)

func TestComputeHalfOffSwapPlanWithAndWithoutAscalon(t *testing.T) {
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)

	// Guard M1 (8h base) with +60% trainer (165% rate) -> 290.9m remaining = 17454s.
	noAscalon := ComputeHalfOffSwapPlan(HalfOffSwapInput{
		Now:                      now,
		RemainSecs:               17454,
		CurrentTrainerName:       "逻各斯",
		CurrentTrainerEfficiency: 60,
		SwapOperator:             DefaultHalfOffSwapOperator,
		SwapOperatorEfficiency:   30,
		AscalonActive:            false,
		HasNextStep:              true,
		BufferMinutes:            10,
	})
	if !noAscalon.Eligible || noAscalon.ShouldSwapNow || noAscalon.Status != SwapStatusScheduled || noAscalon.PlannedAt == nil {
		t.Fatalf("noAscalon plan = %+v", noAscalon)
	}
	// Expected wait ~37 minutes.
	if noAscalon.WaitDuration < 35*time.Minute || noAscalon.WaitDuration > 40*time.Minute {
		t.Fatalf("noAscalon wait = %v, want ~37m", noAscalon.WaitDuration)
	}

	// With Ascalon in Control Center (+5%): currentRate=170, tailRate=140, wait drops to ~27m.
	withAscalon := ComputeHalfOffSwapPlan(HalfOffSwapInput{
		Now:                      now,
		RemainSecs:               16941, // 480m / 1.70
		CurrentTrainerName:       "逻各斯",
		CurrentTrainerEfficiency: 60,
		SwapOperator:             DefaultHalfOffSwapOperator,
		SwapOperatorEfficiency:   30,
		AscalonActive:            true,
		HasNextStep:              true,
		BufferMinutes:            10,
	})
	if !withAscalon.Eligible || withAscalon.Status != SwapStatusScheduled {
		t.Fatalf("withAscalon plan = %+v", withAscalon)
	}
	if withAscalon.WaitDuration >= noAscalon.WaitDuration {
		t.Fatalf("expected Ascalon to pull swap earlier: with=%v without=%v", withAscalon.WaitDuration, noAscalon.WaitDuration)
	}

	// Too late (< 5h remaining at Irene's rate).
	tooLate := ComputeHalfOffSwapPlan(HalfOffSwapInput{
		Now:                      now,
		RemainSecs:               4 * 3600,
		CurrentTrainerName:       "逻各斯",
		CurrentTrainerEfficiency: 60,
		SwapOperator:             DefaultHalfOffSwapOperator,
		SwapOperatorEfficiency:   30,
		HasNextStep:              true,
		BufferMinutes:            10,
	})
	if tooLate.Eligible || tooLate.Status != SwapStatusTooLate {
		t.Fatalf("tooLate plan = %+v", tooLate)
	}

	// Final mastery step (no successor) -> skipped.
	skipped := ComputeHalfOffSwapPlan(HalfOffSwapInput{
		Now:                      now,
		RemainSecs:               8 * 3600,
		CurrentTrainerName:       "逻各斯",
		CurrentTrainerEfficiency: 60,
		SwapOperator:             DefaultHalfOffSwapOperator,
		SwapOperatorEfficiency:   30,
		HasNextStep:              false,
		BufferMinutes:            10,
	})
	if skipped.Eligible || skipped.Status != SwapStatusSkipped {
		t.Fatalf("skipped plan = %+v", skipped)
	}
}

type swapCapturingExecutor struct {
	calls []map[string]any
}

func (e *swapCapturingExecutor) RunTask(_ context.Context, taskConfig map[string]any, _ bool) (domainrun.DTO, error) {
	e.calls = append(e.calls, taskConfig)
	return domainrun.DTO{RunID: "swap-run-1"}, nil
}

func (e *swapCapturingExecutor) Stop(context.Context) error { return nil }

type staticTrainingProbe struct {
	state TrainingState
	ok    bool
}

func (p staticTrainingProbe) TrainingState(context.Context) (TrainingState, bool) {
	return p.state, p.ok
}

type staticMaintenanceGuard struct {
	active bool
}

func (g staticMaintenanceGuard) IsUnderMaintenance(context.Context, string) bool {
	return g.active
}

func TestSchedulerExecutesIreneSwapAtWindowAndPausesDuringMaintenance(t *testing.T) {
	paths := config.Paths{DataDir: t.TempDir()}
	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	exec := &swapCapturingExecutor{}
	probe := &staticTrainingProbe{
		ok: true,
		state: TrainingState{
			TraineeID:          "char_002_amiya",
			TraineeName:        "阿米娅",
			TrainerID:          "char_4133_logos",
			TrainerName:        "逻各斯",
			RemainSecs:         306 * 60, // inside swap window (target 310m at tail rate)
			SlotState:          2,
			StationedKnown:     true,
			StationedOperators: map[string]string{AscalonCharID: controlCenterLabel},
		},
	}
	maint := &staticMaintenanceGuard{active: true}

	q := NewQueueService(QueueOptions{Paths: paths, Now: func() time.Time { return now }})
	r := NewRunService(RunOptions{Executor: exec})
	sched := NewSchedulerService(q, r, SchedulerOptions{
		Paths:       paths,
		Now:         func() time.Time { return now },
		Training:    probe,
		Maintenance: maint,
	})

	// Seed a running campaign with an active training item targeting M3 (has successor!).
	started := 1
	nowISO := formatISO(now)
	q.mu.Lock()
	q.state = &MasteryQueueData{
		SchemaVersion: queueSchemaVersion,
		Campaign: MasteryCampaign{
			Status: CampaignRunning,
			Settings: QueueSettings{
				ProbeIntervalMinutes:     60,
				OnItemBlocked:            "skip",
				AutoStartGame:            true,
				AutoCloseGame:            false,
				HalfOffSwapEnabled:       true,
				HalfOffSwapOperator:      DefaultHalfOffSwapOperator,
				HalfOffSwapBufferMinutes: 10,
			},
			UpdatedAt: nowISO,
		},
		Items: []MasteryQueueItem{{
			ID:                "char_002_amiya:1",
			OperatorID:        "char_002_amiya",
			OperatorName:      "阿米娅",
			SkillIndex:        1,
			SkillName:         "战术咏唱·γ型",
			TargetLevel:       3,
			ConfirmedLevel:    0,
			StartedLevel:      &started,
			Phase:             PhaseTraining,
			Enabled:           true,
			TrainingStartedAt: &nowISO,
			AddedAt:           nowISO,
			UpdatedAt:         nowISO,
		}},
		UpdatedAt: nowISO,
	}
	q.loaded = true
	q.mu.Unlock()

	// Under maintenance -> tick pauses without executing anything.
	sched.Tick(context.Background())
	if len(exec.calls) != 0 {
		t.Fatalf("expected 0 calls during maintenance, got %d", len(exec.calls))
	}

	// Lift maintenance -> first tick at 306m (170% rate) is still before swap window (~200.6m),
	// so it schedules a future swap instead of swapping prematurely.
	maint.active = false
	sched.Tick(context.Background())
	if len(exec.calls) != 0 {
		t.Fatalf("expected 0 calls before swap window, got %d", len(exec.calls))
	}
	preSwap := sched.SupportSwapStatus(q.state.Campaign.Settings)
	if preSwap.Status != SwapStatusScheduled || !preSwap.AscalonActive || preSwap.PlannedAt == nil {
		t.Fatalf("preSwap = %+v, want scheduled with Ascalon active", preSwap)
	}

	// Advance into the swap window (200m left at 170% rate -> ~309m left at Irene's 110% rate).
	probe.state.RemainSecs = 200 * 60
	now = now.Add(2 * time.Hour)
	sched.Tick(context.Background())
	if len(exec.calls) != 1 {
		t.Fatalf("expected 1 trainer swap call, got %d", len(exec.calls))
	}
	tasks, _ := exec.calls[0]["tasks"].([]any)
	foundInfrast := false
	for _, raw := range tasks {
		tm, _ := raw.(map[string]any)
		if tm["type"] == "Infrast" {
			foundInfrast = true
			params, _ := tm["params"].(map[string]any)
			if params["mode"] != 10000 {
				t.Fatalf("Infrast mode = %v, want 10000", params["mode"])
			}
		}
	}
	if !foundInfrast {
		t.Fatalf("expected Infrast Training swap task in %+v", exec.calls[0])
	}
	swStatus := sched.SupportSwapStatus(q.state.Campaign.Settings)
	if swStatus.Status != SwapStatusSwapped || !swStatus.AscalonActive || swStatus.ExecutedAt == nil {
		t.Fatalf("supportSwap = %+v", swStatus)
	}

	// Subsequent tick on the same step does not re-swap.
	sched.Tick(context.Background())
	if len(exec.calls) != 1 {
		t.Fatalf("expected no duplicate swap call, got %d", len(exec.calls))
	}
}
