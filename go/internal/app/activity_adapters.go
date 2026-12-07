package app

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"

	"github.com/mps233/la-pluma/go/internal/app/activity"
	"github.com/mps233/la-pluma/go/internal/app/copilot"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maa/logtail"
	maaresults "github.com/mps233/la-pluma/go/internal/infra/maa/results"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

type activityPlanProvider struct{ service *copilot.Service }

func (p activityPlanProvider) BuildPlan(ctx context.Context, setId, raid string) (activity.Plan, error) {
	if p.service == nil {
		return activity.Plan{}, errDependency("ACTIVITY_PLAN_PROVIDER_UNAVAILABLE", "作业计划服务未接入")
	}
	plan, err := p.service.BuildPlan(ctx, setId, raid)
	if err != nil {
		return activity.Plan{}, err
	}
	var converted activity.Plan
	if err := convertJSON(plan, &converted); err != nil {
		return activity.Plan{}, err
	}
	return converted, nil
}

type activityPlanExecutor struct{ service *copilot.Service }

func (e activityPlanExecutor) ExecutePlan(ctx context.Context, request activity.PlanExecution) (*activity.ExecutionResult, error) {
	if e.service == nil {
		return nil, errDependency("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业执行服务未接入")
	}
	converted := copilot.PlanExecution{
		SetID:           request.SetID,
		Raid:            request.Raid,
		SelectedIndexes: request.SelectedIndexes,
		Options:         request.Options,
	}
	if request.Plan != nil {
		var plan copilot.Plan
		if err := convertJSON(request.Plan, &plan); err != nil {
			return nil, err
		}
		converted.Plan = &plan
	}
	if request.Lifecycle != nil {
		converted.Lifecycle = &copilot.ExecutionLifecycle{
			RunID:     request.Lifecycle.RunID,
			OnStarted: request.Lifecycle.OnStarted,
			OnProgress: func(progress map[string]any, taskResults []copilot.ProgressEntryResult) {
				var values []any
				_ = convertJSON(taskResults, &values)
				request.Lifecycle.OnProgress(progress, values)
			},
		}
	}
	result, err := e.service.ExecutePlan(ctx, converted)
	if result == nil {
		return nil, err
	}
	var output activity.ExecutionResult
	if err := convertJSON(map[string]any{"results": result.Results, "data": result.Data}, &output); err != nil {
		return nil, err
	}
	if output.Data == nil {
		output.Data = result.Data
	}
	return &output, err
}

func (e activityPlanExecutor) ExecuteSelectedEntries(ctx context.Context, request activity.EntriesExecution) (*activity.ExecutionResult, error) {
	if e.service == nil {
		return nil, errDependency("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业执行服务未接入")
	}
	var entries []copilot.PlanEntry
	if err := convertJSON(request.Entries, &entries); err != nil {
		return nil, err
	}
	converted := copilot.EntriesExecution{
		PlanID:  request.PlanID,
		Name:    request.Name,
		Entries: entries,
		Options: request.Options,
	}
	if request.Lifecycle != nil {
		converted.Lifecycle = &copilot.ExecutionLifecycle{
			RunID:     request.Lifecycle.RunID,
			OnStarted: request.Lifecycle.OnStarted,
			OnProgress: func(progress map[string]any, taskResults []copilot.ProgressEntryResult) {
				var values []any
				_ = convertJSON(taskResults, &values)
				request.Lifecycle.OnProgress(progress, values)
			},
		}
	}
	result, err := e.service.ExecuteSelectedEntries(ctx, converted)
	if result == nil {
		return nil, err
	}
	var output activity.ExecutionResult
	if err := convertJSON(map[string]any{"results": result.Results, "data": result.Data}, &output); err != nil {
		return nil, err
	}
	if output.Data == nil {
		output.Data = result.Data
	}
	return &output, err
}

type activityCurrentMapPreparer struct{}

func (activityCurrentMapPreparer) EnsureCurrentMapActivityResource(ctx context.Context, configDir, activityCode string, stages []string) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	values := make([]any, 0, len(stages))
	for _, stage := range stages {
		values = append(values, stage)
	}
	return copilot.EnsureCurrentMapActivityResource(configDir, activityCode, values)
}

// activityLeaseRunner keeps the activity run API's lease contract without
// double-locking: each underlying MAA task already takes the shared lease in
// the MAA adapter. Cross-task interleaving remains possible, but no task can
// overlap another device operation.
type activityLeaseRunner struct{}

func (activityLeaseRunner) Run(ctx context.Context, _ activity.LeaseRequest, fn func(context.Context) error) error {
	return fn(ctx)
}

type activityNavigationLog struct{ path string }

const activityNavigationLogMaxBytes = 4 * 1024 * 1024

func (l activityNavigationLog) Checkpoint(_ context.Context) string {
	return logtail.Checkpoint(l.path)
}

func (l activityNavigationLog) ReadSince(_ context.Context, checkpoint string) string {
	text, err := logtail.ReadHeadSince(l.path, checkpoint, activityNavigationLogMaxBytes)
	if err != nil {
		return ""
	}
	return text
}

func newActivityNavigationLog(paths config.Paths) activityNavigationLog {
	return activityNavigationLog{path: filepath.Join(paths.MaaStateDir, "debug", "asst.log")}
}

func convertJSON(source, target any) error {
	data, err := json.Marshal(source)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, target)
}

func errDependency(code, message string) error {
	return apperrors.WithStatus(code, message, http.StatusServiceUnavailable, false, nil)
}

// schedulerFightCallbacks reads the MaaCore callback window a fight produced.
// Drops and sanity come from MaaCore itself, so a fight still records them
// when maa-cli's summary block is missing or trimmed.
type schedulerFightCallbacks struct{ path string }

// fightCallbackMaxBytes bounds one fight's log window. A battle writes roughly
// 80 KB of trace lines, so this covers a long sanity dump plus the callbacks.
const fightCallbackMaxBytes = 16 * 1024 * 1024

func newSchedulerFightCallbacks(paths config.Paths) schedulerFightCallbacks {
	return schedulerFightCallbacks{path: filepath.Join(paths.MaaStateDir, "debug", "asst.log")}
}

func (c schedulerFightCallbacks) Checkpoint(_ context.Context) string {
	return logtail.Checkpoint(c.path)
}

func (c schedulerFightCallbacks) Summary(_ context.Context, checkpoint string) *scheduler.FightCallbackResult {
	logText, err := logtail.ReadHeadSince(c.path, checkpoint, fightCallbackMaxBytes)
	if err != nil || logText == "" {
		return nil
	}
	summary := maaresults.SummarizeFightCallbacks(logText)
	items := make([]scheduler.FightDropItem, 0, len(summary.Items))
	for _, item := range summary.Items {
		items = append(items, scheduler.FightDropItem{ItemID: item.ItemID, Name: item.Name, Count: item.Count})
	}
	return &scheduler.FightCallbackResult{
		Stage:      summary.Stage,
		SanityUsed: summary.SanityUsed,
		Items:      items,
		Battles:    summary.Battles,
	}
}
