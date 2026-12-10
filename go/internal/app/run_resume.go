package app

import (
	"context"
	"log/slog"
	"strconv"

	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

var scheduleResumeOperations = map[string]bool{"execute_schedule": true, "run_daily_flow": true}

type scheduleResumePlan struct {
	scheduleID string
	taskFlow   any
	nextStep   int
	totalSteps int
	reason     string
}

func (a *App) ResumeInterruptedFlows(ctx context.Context, logger *slog.Logger) int {
	if a == nil || a.Runs == nil || a.Scheduler == nil || (ctx != nil && ctx.Err() != nil) {
		return 0
	}
	if logger == nil {
		logger = a.logger
	}
	candidates := a.Runs.ResumeCandidates()
	if len(candidates) == 0 {
		return 0
	}
	chosen := &candidates[len(candidates)-1]
	if !scheduleResumeOperations[chosen.OperationID] {
		logger.Info("interrupted operation is not resumable", "runId", chosen.RunID, "operationId", chosen.OperationID)
		return 0
	}
	plan, ok := resumePlanFor(*chosen)
	if !ok {
		_ = a.Runs.MarkResumeSkipped(chosen.RunID, plan.reason)
		return 0
	}
	for i := range candidates {
		if c := &candidates[i]; c.RunID != chosen.RunID && scheduleResumeOperations[c.OperationID] {
			_ = a.Runs.MarkResumeSkipped(c.RunID, "superseded")
		}
	}
	newRun, err := a.startResumedFlow(*chosen, plan)
	if err != nil {
		logger.Error("resume interrupted flow failed", "runId", chosen.RunID, "error", err.Error())
		return 0
	}
	if err := a.Runs.MarkResumed(chosen.RunID, newRun.RunID); err != nil {
		if scope, ok := a.Runs.Scope(newRun.RunID); ok {
			_ = scope.Settle(runapp.Outcome{}, err)
		}
		logger.Error("mark interrupted flow resumed failed", "runId", chosen.RunID, "error", err.Error())
		return 0
	}
	logger.Info("resuming interrupted schedule flow", "runId", chosen.RunID, "newRunId", newRun.RunID, "scheduleId", plan.scheduleID, "fromStep", plan.nextStep+1, "totalSteps", plan.totalSteps)
	return 1
}

func resumePlanFor(c runapp.ResumeCandidate) (scheduleResumePlan, bool) {
	input, ok := c.Input.(map[string]any)
	if !ok {
		return scheduleResumePlan{reason: "input_unavailable"}, false
	}
	taskFlow := input["taskFlow"]
	if taskFlow == nil {
		return scheduleResumePlan{reason: "task_flow_missing"}, false
	}
	if !scheduler.ValidateScheduledTaskFlow(taskFlow).Success {
		return scheduleResumePlan{reason: "task_flow_invalid"}, false
	}
	scheduleID, _ := input["scheduleId"].(string)
	if scheduleID == "" {
		scheduleID = "default"
	}
	total := scheduler.EnabledTaskCount(taskFlow)
	if total == 0 {
		return scheduleResumePlan{reason: "task_flow_empty"}, false
	}
	next, resumable := nextResumeStep(c, total)
	if !resumable {
		return scheduleResumePlan{reason: "flow_already_finished"}, false
	}
	return scheduleResumePlan{scheduleID: scheduleID, taskFlow: taskFlow, nextStep: next, totalSteps: total}, true
}

func nextResumeStep(c runapp.ResumeCandidate, total int) (int, bool) {
	next := 0
	startupFailed := false
	for _, r := range c.TaskResults {
		entry, ok := r.(map[string]any)
		if !ok {
			continue
		}
		state := resultState(entry)
		if state != "" && !isActiveResultState(state) {
			next++
		}
		if entry["taskName"] == "启动游戏" && state == "failed" {
			startupFailed = true
		}
	}
	if progress, ok := c.Progress.(map[string]any); ok {
		if step, ok := jsval.Numeric(progress["currentStep"]); ok && int(step)-1 > next {
			next = int(step) - 1
		}
	}
	if startupFailed || next < 0 {
		next = 0
	}
	if next >= total {
		return 0, false
	}
	return next, true
}

func terminalResults(results []any) []any {
	out := make([]any, 0, len(results))
	for _, r := range results {
		if entry, ok := r.(map[string]any); ok && isActiveResultState(resultState(entry)) {
			continue
		}
		out = append(out, r)
	}
	return out
}

func isActiveResultState(s string) bool { return s == "running" || s == "pending" || s == "accepted" }

func resultState(e map[string]any) string {
	if s, ok := e["state"].(string); ok {
		return s
	}
	s, _ := e["status"].(string)
	return s
}

func (a *App) startResumedFlow(c runapp.ResumeCandidate, plan scheduleResumePlan) (domainrun.DTO, error) {
	scope, _, err := a.Runs.Open(runapp.Request{
		OperationID: c.OperationID,
		Input:       map[string]any{"scheduleId": plan.scheduleID, "taskFlow": plan.taskFlow, "resumeFrom": plan.nextStep, "resumedFrom": c.RunID},
		Metadata:    map[string]any{"taskName": "定时任务 " + plan.scheduleID, "taskType": "schedule", "resumedFrom": c.RunID},
		Trigger:     map[string]any{"type": "resume", "fromRunId": c.RunID},
		Progress:    map[string]any{"currentStep": plan.nextStep + 1, "totalSteps": plan.totalSteps, "message": "继续执行上次任务流程", "resumedFrom": c.RunID},
		TaskResults: terminalResults(c.TaskResults),
	})
	if err != nil {
		return domainrun.DTO{}, err
	}
	run, _ := scope.Run()
	if _, err := scope.Start(); err != nil {
		return domainrun.DTO{}, err
	}
	go func() {
		_, _ = scope.Execute(context.Background(), func(flowCtx context.Context) (any, error) {
			res := a.Scheduler.StartDailyFlow(flowCtx, scheduler.DailyFlowRequest{ScheduleID: plan.scheduleID, TaskFlow: plan.taskFlow, ResumeFrom: plan.nextStep})
			if res.Summary != nil {
				res.Summary.Warnings = append(res.Summary.Warnings, "该流程在服务重启后从第 "+strconv.Itoa(plan.nextStep+1)+" 项继续执行")
			}
			switch {
			case res.Stopped:
				return nil, runapp.ErrActionStopped
			case !res.Success:
				return nil, apperrors.WithStatus("AGENT_RESUME_FAILED", res.Message, 500, true, map[string]any{"scheduleId": plan.scheduleID, "fromStep": plan.nextStep + 1})
			default:
				return res, nil
			}
		})
	}()
	return run, nil
}
