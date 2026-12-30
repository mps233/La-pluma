package agentapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/activity"
	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/copilot"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	copilotSearchLimit    = 10
	copilotSearchPageSize = 50
	copilotSearchMaxPages = 5
)

func (h *Handler) getCopilot(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	v, err := h.app.Copilot.PRTS().GetCopilotRaw(ctx, r.PathValue("id"))
	respond(w, v, err)
}

func (h *Handler) getCopilotSet(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	v, err := h.app.Copilot.PRTS().GetSetRaw(ctx, r.PathValue("id"))
	respond(w, v, err)
}

func (h *Handler) getCopilotSetPlan(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	plan, err := h.app.Copilot.BuildPlan(ctx, r.PathValue("id"), firstNonEmpty(r.URL.Query().Get("raid"), "normal"))
	respond(w, plan, err)
}

func (h *Handler) resetCopilotProgress(w http.ResponseWriter, r *http.Request) {
	respondMsg(w, map[string]any{"reset": true}, "进度已重置", h.app.Copilot.ResetProgress(r.PathValue("id")))
}

func parseCopilotSearchItem(item any) map[string]any {
	rec, _ := item.(map[string]any)
	if rec == nil {
		return nil
	}
	title, stageName := "无标题", ""
	difficulty, difficultyMode := 0, "unknown"
	if doc, ok := rec["doc"].(map[string]any); ok {
		if v, ok := doc["title"].(string); ok && v != "" {
			title = v
		}
	}
	if text, ok := rec["content"].(string); ok && text != "" {
		var content map[string]any
		if json.Unmarshal([]byte(text), &content) == nil {
			if doc, ok := content["doc"].(map[string]any); ok {
				if v, ok := doc["title"].(string); ok && v != "" {
					title = v
				}
			}
			stageName, _ = content["stage_name"].(string)
			difficulty, difficultyMode = copilot.ResolveCopilotDifficulty(content, copilot.IsPresetFormationCopilot(content))
		}
	}
	id := rec["id"]
	return map[string]any{
		"id": id, "uri": "prts://" + fmt.Sprint(id), "views": rec["views"],
		"hotScore": rec["hot_score"], "uploader": rec["uploader_id"], "title": title, "stageName": stageName,
		"difficulty": difficulty, "difficultyMode": difficultyMode,
	}
}

func (h *Handler) searchCopilots(w http.ResponseWriter, r *http.Request) {
	stage := strings.TrimSpace(r.URL.Query().Get("stage"))
	if stage == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_STAGE_REQUIRED", "缺少 stage 参数", nil))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	copilots, keywords, err := searchCopilotsByKeywords(ctx, h.app.Copilot.PRTS(), stage, h.app.Copilot.Resource().StageIDsByCode(stage), copilotSearchLimit)
	if err != nil {
		writeError(w, err)
		return
	}
	if len(copilots) == 0 {
		details := map[string]any{"stage": stage}
		if len(keywords) > 0 {
			details["searchKeyword"] = keywords[0]
		}
		writeError(w, apperrors.NotFound("AGENT_COPILOT_NOT_FOUND", fmt.Sprintf("未找到关卡%q的作业", stage), details))
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"stage": stage, "copilots": copilots, "recommended": copilots[0]}, "", nil)
}

func searchCopilotsByKeywords(ctx context.Context, prts *copilot.PRTSClient, stage string, localIDs []string, limit int) ([]map[string]any, []string, error) {
	if limit <= 0 {
		limit = copilotSearchLimit
	}
	normStage := strings.ToUpper(strings.TrimSpace(stage))
	results := make([]map[string]any, 0, limit)
	keywords := make([]string, 0, len(localIDs)+2)
	seenIDs, seenKW := map[string]struct{}{}, map[string]struct{}{}
	var lastErr error
	succeeded := false

	queryGroup := func(group []string) {
		for _, kw := range group {
			kw = strings.TrimSpace(kw)
			normKW := strings.ToUpper(kw)
			if kw == "" {
				continue
			}
			if _, ok := seenKW[normKW]; ok {
				continue
			}
			seenKW[normKW] = struct{}{}
			keywords = append(keywords, kw)
			for page := 1; page <= copilotSearchMaxPages && len(results) < limit; page++ {
				items, err := prts.QueryCopilots(ctx, kw, page, copilotSearchPageSize, "hot")
				if err != nil {
					lastErr = err
					break
				}
				succeeded = true
				if len(items) == 0 {
					break
				}
				pageMatch := false
				for _, item := range items {
					parsed := parseCopilotSearchItem(item)
					if parsed == nil {
						continue
					}
					sn := strings.ToUpper(strings.TrimSpace(stringField(parsed, "stageName")))
					stageMatch := sn != "" && (sn == normKW || sn == normStage)
					if stageMatch {
						pageMatch = true
					}
					if !stageMatch && copilotTitleStagePattern.FindString(strings.ToUpper(stringField(parsed, "title"))) != normStage {
						continue
					}
					id := fmt.Sprint(parsed["id"])
					if _, dup := seenIDs[id]; dup {
						continue
					}
					seenIDs[id] = struct{}{}
					results = append(results, parsed)
					if len(results) >= limit {
						break
					}
				}
				if (page == 1 && !pageMatch) || len(items) < copilotSearchPageSize {
					break
				}
			}
			if len(results) >= limit {
				return
			}
		}
	}

	queryGroup(localIDs)
	if len(results) == 0 {
		queryGroup(prts.ResolveStageIDs(ctx, stage))
	}
	if len(results) == 0 {
		queryGroup([]string{stage})
	}
	if len(results) == 0 && !succeeded && lastErr != nil {
		return nil, keywords, lastErr
	}
	return results, keywords, nil
}

func (h *Handler) paradoxSearch(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if name == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_OPERATOR_NAME_REQUIRED", "请提供干员名字", nil))
		return
	}
	value, err := jsonstore.Read(filepath.Join(h.app.Config().Paths.DataDir, "paradox-operators.json"), []any{})
	if err != nil {
		writeError(w, err)
		return
	}
	var operator map[string]any
	for _, item := range jsval.Array(value) {
		if rec, ok := item.(map[string]any); ok {
			cand := firstNonEmpty(stringField(rec, "name"), stringField(rec, "operator"))
			if strings.Contains(cand, name) || strings.Contains(name, cand) {
				operator = rec
				break
			}
		}
	}
	if operator == nil {
		writeError(w, apperrors.NotFound("AGENT_PARADOX_OPERATOR_NOT_FOUND", fmt.Sprintf("未找到干员%q的悖论模拟关卡", name), map[string]any{"name": name}))
		return
	}
	opName := firstNonEmpty(stringField(operator, "name"), stringField(operator, "operator"))
	stageID := firstNonEmpty(stringField(operator, "stage_id"), stringField(operator, "stageId"))
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	items, err := h.app.Copilot.PRTS().QueryCopilots(ctx, stageID, 1, 10, "hot")
	if err != nil {
		writeError(w, err)
		return
	}
	copilots := make([]map[string]any, 0, len(items))
	for _, item := range items {
		if parsed := parseCopilotSearchItem(item); parsed != nil {
			copilots = append(copilots, parsed)
		}
	}
	if len(copilots) == 0 {
		writeError(w, apperrors.NotFound("AGENT_PARADOX_COPILOT_NOT_FOUND", fmt.Sprintf("未找到干员%q的作业", opName), map[string]any{"operator": opName, "stageId": stageID}))
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"operator": opName, "stageId": stageID, "copilots": copilots, "recommended": copilots[0]}, "", nil)
}

func (h *Handler) executeCopilotSet(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	conn, err := h.resolveRequestConnection(r, body)
	if err != nil {
		writeError(w, err)
		return
	}
	selectedIndexes := intSlice(body["selectedIndexes"])
	options := mapField(body["options"])
	injectConnectionOptions(options, conn)
	raid, setID := firstNonEmpty(stringField(body, "raid"), "normal"), r.PathValue("id")
	h.runTrackedHTTP(w, r, "run_copilot_set", 2*time.Hour, map[string]any{
		"clientType": conn.ClientType, "setId": setID, "selectedIndexes": selectedIndexes, "raid": raid, "options": options,
	}, map[string]any{"taskName": "作业集执行", "taskType": "copilot", "setId": setID}, "作业集执行完成", func(actionCtx context.Context) (any, error) {
		scope, hasScope := runapp.ScopeFrom(actionCtx)
		result, err := h.app.Copilot.ExecutePlan(actionCtx, copilot.PlanExecution{
			SetID: setID, Raid: raid, SelectedIndexes: selectedIndexes, Options: options,
			Lifecycle: &copilot.ExecutionLifecycle{
				RunID: runapp.ParentRunID(actionCtx),
				OnProgress: func(progress map[string]any, taskResults []copilot.ProgressEntryResult) {
					if !hasScope {
						return
					}
					res := make([]any, len(taskResults))
					for i, item := range taskResults {
						res[i] = item
					}
					_, _ = scope.Progress(progress, res)
				},
			},
		})
		if err != nil {
			return nil, err
		}
		data := map[string]any{"results": result.Results, "taskResults": result.TaskResults}
		for k, v := range result.Data {
			data[k] = v
		}
		return data, nil
	})
}

func (h *Handler) writeManualWaitingProgress(scope *runapp.Scope, result *copilot.ManualStepResult) {
	if scope == nil || result == nil || !result.WaitingForNext {
		return
	}
	progress := map[string]any{"phase": "waiting_for_next", "setId": result.SetID, "selectedIndexes": result.SelectedItemIndexes, "message": "等待开始下一关"}
	if result.NextItemIndex != nil {
		progress["nextItemIndex"] = *result.NextItemIndex
	}
	taskResults := result.TaskResults
	if taskResults == nil {
		taskResults = []any{}
	}
	if _, err := scope.Progress(progress, taskResults); err != nil && h.logger != nil {
		h.logger.Warn("写入手动作业集等待进度失败", "runId", result.RunID, "error", err.Error())
	}
}

func (h *Handler) runManualStep(w http.ResponseWriter, scope *runapp.Scope, runID string, step func(context.Context) (*copilot.ManualStepResult, error)) {
	if _, err := scope.Start(); err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()
	result, actionErr := step(runapp.WithParentRun(ctx, runID))
	if result != nil && result.RunID == "" {
		result.RunID = runID
	}
	var outcome runapp.Outcome
	if result != nil {
		outcome = runapp.Outcome{Result: result, Stopped: result.Stopped, Finished: result.Finished}
	}
	if err := scope.Settle(outcome, actionErr); err != nil {
		if cur, ok := scope.Run(); ok && (cur.State == agentrun.StatusFailed || cur.State == agentrun.StatusInterrupted) {
			sendRunFailureResponse(w, cur)
			return
		}
		writeError(w, err)
		return
	}
	if result == nil {
		result = &copilot.ManualStepResult{RunID: runID, State: copilot.ManualStateSucceeded, Finished: true}
	}
	h.writeManualWaitingProgress(scope, result)
	data := structMap(result)
	if run, ok := h.app.Runs.Get(runID); ok {
		data["run"] = run
	}
	httpx.Success(w, http.StatusOK, data, result.Message, nil)
}

func (h *Handler) startManualCopilotSet(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	conn, err := h.resolveRequestConnection(r, body)
	if err != nil {
		writeError(w, err)
		return
	}
	options := mapField(body["options"])
	injectConnectionOptions(options, conn)
	setID, raid, selectedIndexes := r.PathValue("id"), firstNonEmpty(stringField(body, "raid"), "normal"), jsval.Array(body["selectedIndexes"])
	scope, _, err := h.app.Runs.Open(runapp.Request{
		OperationID: "run_copilot_set_manual",
		Input:       map[string]any{"clientType": conn.ClientType, "setId": setID, "selectedIndexes": selectedIndexes, "raid": raid, "options": options},
		Metadata:    map[string]any{"taskName": "手动作业集", "taskType": "copilot", "setId": setID},
	})
	if err != nil {
		writeError(w, err)
		return
	}
	runID := scope.RunID()
	h.runManualStep(w, scope, runID, func(ctx context.Context) (*copilot.ManualStepResult, error) {
		return h.app.Copilot.Manual().StartManualSet(ctx, copilot.ManualStartRequest{
			SetID: setID, Raid: raid, SelectedIndexes: selectedIndexes, Options: options, RunID: runID,
		})
	})
}

func (h *Handler) continueManualCopilotSet(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	runID := strings.TrimSpace(stringField(body, "runId"))
	if runID == "" {
		writeError(w, apperrors.Validation("AGENT_RUN_ID_REQUIRED", "继续手动作业集需要 runId", nil))
		return
	}
	conn, err := h.resolveRequestConnection(r, body)
	if err != nil {
		writeError(w, err)
		return
	}
	options := mapField(body["options"])
	injectConnectionOptions(options, conn)
	scope, ok := h.app.Runs.Scope(runID)
	if !ok {
		writeError(w, apperrors.WithStatus("AGENT_RUN_NOT_FOUND", "未找到 Agent run: "+runID, http.StatusNotFound, false, map[string]any{"runId": runID}))
		return
	}
	if run, _ := scope.Run(); run.State.Terminal() {
		writeError(w, apperrors.WithStatus("AGENT_RUN_NOT_RUNNING", "手动作业集 Run 已结束", http.StatusConflict, false, map[string]any{"runId": runID, "state": run.State}))
		return
	}
	h.runManualStep(w, scope, runID, func(ctx context.Context) (*copilot.ManualStepResult, error) {
		return h.app.Copilot.Manual().ContinueManualSet(ctx, runID, options)
	})
}

func (h *Handler) manualCopilotSession(w http.ResponseWriter, r *http.Request) {
	runID := r.PathValue("runId")
	s, ok := h.app.Copilot.Manual().ManualSession(runID)
	if !ok || s.SetID != r.PathValue("id") {
		writeError(w, apperrors.NotFound("COPILOT_MANUAL_SESSION_NOT_FOUND", "手动作业集会话不存在或已结束", nil))
		return
	}
	data := map[string]any{"runId": s.RunID, "setId": s.SetID, "name": s.Name, "raid": s.Raid, "selectedItemIndexes": s.SelectedItemIndexes, "options": s.Options}
	if run, exists := h.app.Runs.Get(runID); exists {
		data["run"] = run
	}
	httpx.Success(w, http.StatusOK, data, "", nil)
}

// --- Activity ---

func (h *Handler) activity(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	info, err := h.app.Activity.CurrentActivity(ctx, firstNonEmpty(r.URL.Query().Get("clientType"), "Official"))
	if err != nil {
		writeError(w, err)
		return
	}
	infoMap := structMap(info)
	infoMap["completion"] = h.app.Activity.GetActivityCompletion(ctx, infoMap)
	infoMap["available"] = info.Code != nil && *info.Code != ""
	httpx.Success(w, http.StatusOK, infoMap, "", nil)
}

func (h *Handler) activityPreflight(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	res, err := h.app.Activity.GetActivityRunPreflight(ctx, firstNonEmpty(r.URL.Query().Get("clientType"), "Official"))
	respond(w, res, err)
}

func (h *Handler) activityCandidates(w http.ResponseWriter, r *http.Request) {
	clientType := firstNonEmpty(r.URL.Query().Get("clientType"), "Official")
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	preflight, err := h.app.Activity.GetActivityRunPreflight(ctx, clientType)
	if err != nil {
		writeError(w, err)
		return
	}
	cands, err := h.app.Activity.FindActivityCopilotCandidates(ctx, clientType, activity.DiscoveryOptions{Preflight: &preflight})
	respond(w, cands, err)
}

func (h *Handler) activityRun(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	conn, err := h.resolveRequestConnection(r, body)
	if err != nil {
		writeError(w, err)
		return
	}
	clientType := firstNonEmpty(stringField(body, "clientType"), conn.ClientType)
	options := mapField(body["options"])
	if _, exists := options["address"]; !exists && conn.Address != "" {
		options["address"] = conn.Address
	}
	setID, selectedIndexes, raid := stringField(body, "setId"), intSlice(body["selectedIndexes"]), firstNonEmpty(stringField(body, "raid"), "normal")
	activityMeta := map[string]any{"taskName": "当前活动作业", "taskType": "activity"}
	if setID != "" {
		activityMeta["setId"] = setID
	}
	h.runTrackedHTTP(w, r, "run_current_activity_copilots", 2*time.Hour, map[string]any{
		"clientType": clientType, "setId": setID, "selectedIndexes": selectedIndexes, "raid": raid, "options": options,
	}, activityMeta, "活动作业执行完成", func(actionCtx context.Context) (any, error) {
		scope, hasScope := runapp.ScopeFrom(actionCtx)
		lc := &activity.Lifecycle{
			RunID: runapp.ParentRunID(actionCtx),
			OnProgress: func(progress any, taskResults []any) any {
				if !hasScope {
					return nil
				}
				updated, _ := scope.Progress(progress, taskResults)
				return updated
			},
		}
		var (
			result map[string]any
			runErr error
		)
		if setID != "" {
			result, runErr = h.app.Activity.RunCurrentActivitySet(actionCtx, activity.SetExecutionOptions{
				SetID: setID, SelectedIndexes: selectedIndexes, Raid: raid, Options: options, ClientType: clientType,
			}, lc)
		} else {
			result, runErr = h.app.Activity.RunCurrentActivityCopilotsWithConnection(actionCtx, clientType, conn.Address, lc)
		}
		if runErr != nil {
			return nil, runErr
		}
		if stopped, _ := result["stopped"].(bool); stopped {
			return nil, runapp.ErrActionStopped
		}
		return result, nil
	})
}

// --- Schedule & Snapshots ---

func (h *Handler) openStages(w http.ResponseWriter, r *http.Request) {
	ct := firstNonEmpty(r.URL.Query().Get("clientType"), "Official")
	httpx.Success(w, http.StatusOK, h.app.Training.TodayOpenStages(ct, h.app.Training.ResourceCollectionOpen(ct)), "已获取今日开放日常关卡", nil)
}

func readSnapshot(w http.ResponseWriter, path string, decode func(any) (any, error)) {
	value, err := jsonstore.Read(path, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	if value == nil {
		httpx.Success(w, http.StatusOK, map[string]any{}, "", nil)
		return
	}
	if doc, err := decode(value); err == nil {
		httpx.Success(w, http.StatusOK, doc, "", nil)
		return
	}
	httpx.Success(w, http.StatusOK, value, "", nil)
}

func (h *Handler) operboxData(w http.ResponseWriter, r *http.Request) {
	readSnapshot(w, h.app.Config().Paths.OperBoxPath(), func(v any) (any, error) { return snapshot.DecodeOperBox(v) })
}

func (h *Handler) depotData(w http.ResponseWriter, r *http.Request) {
	readSnapshot(w, h.app.Config().Paths.DepotPath(), func(v any) (any, error) { return snapshot.DecodeDepot(v) })
}

func (h *Handler) scheduleStatus(w http.ResponseWriter, r *http.Request) {
	httpx.Success(w, http.StatusOK, h.app.Scheduler.ScheduleStatus(), "", nil)
}

func (h *Handler) scheduleExecution(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("includeResult") == "true" {
		httpx.Success(w, http.StatusOK, h.app.Scheduler.ExecutionStatusWithResult(), "", nil)
		return
	}
	httpx.Success(w, http.StatusOK, h.app.Scheduler.ExecutionStatus(), "", nil)
}

func (h *Handler) setupSchedule(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ScheduleID string   `json:"scheduleId"`
		Times      []string `json:"times"`
		TaskFlow   any      `json:"taskFlow"`
		ClientType string   `json:"clientType"`
	}
	if err := decodeRequiredJSON(r, &body, "AGENT_SCHEDULE_SETUP_FAILED", "定时任务格式无效"); err != nil {
		writeError(w, err)
		return
	}
	sid := firstNonEmpty(body.ScheduleID, "default")
	res := h.app.Scheduler.RegisterScheduleForClient(sid, body.Times, body.TaskFlow, firstNonEmpty(body.ClientType, "Official"))
	if !res.Success {
		writeError(w, apperrors.Validation("AGENT_SCHEDULE_SETUP_FAILED", res.Message, map[string]any{"scheduleId": sid}))
		return
	}
	httpx.Success(w, http.StatusOK, res, res.Message, nil)
}

func (h *Handler) stopSchedule(w http.ResponseWriter, r *http.Request) {
	res := h.app.Scheduler.StopSchedule(r.PathValue("scheduleId"))
	httpx.Success(w, http.StatusOK, res, res.Message, nil)
}

func (h *Handler) dailyFlowAction(scheduleID string, taskFlow any, fallbackCode string) func(context.Context) (any, error) {
	return func(actionCtx context.Context) (any, error) {
		res := h.app.Scheduler.StartDailyFlow(actionCtx, scheduler.DailyFlowRequest{ScheduleID: scheduleID, TaskFlow: taskFlow})
		if !res.Success {
			code, status, retryable := fallbackCode, http.StatusBadRequest, false
			if res.Busy {
				code, status, retryable = "AGENT_SCHEDULE_ALREADY_RUNNING", http.StatusConflict, true
			}
			return nil, apperrors.WithStatus(code, firstNonEmpty(res.Message, "任务流程执行失败"), status, retryable, map[string]any{"scheduleId": res.ScheduleID, "owner": res.Owner})
		}
		if res.Stopped {
			return nil, runapp.ErrActionStopped
		}
		return structMap(res), nil
	}
}

func (h *Handler) executeSchedule(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	taskFlow, ok := body["taskFlow"].([]any)
	if !ok {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_TASK_FLOW_INVALID", "任务流程格式无效", nil))
		return
	}
	wait, err := parseWaitForCompletion(body, true)
	if err != nil {
		writeError(w, err)
		return
	}
	sid := r.PathValue("scheduleId")
	input, meta := map[string]any{"scheduleId": sid, "taskFlow": taskFlow}, map[string]any{"taskName": "定时任务 " + sid, "taskType": "schedule"}
	action := h.dailyFlowAction(sid, taskFlow, "AGENT_SCHEDULE_EXECUTE_FAILED")
	if !wait {
		run, replayed, err := h.executeTrackedOperationBackground("execute_schedule", input, meta, idempotencyKey(r), action)
		if err != nil {
			writeError(w, err)
			return
		}
		sendRunResponse(w, run, replayed, true, nil)
		return
	}
	h.runTrackedHTTP(w, r, "execute_schedule", 6*time.Hour, input, meta, "定时任务执行完成", action)
}

func (h *Handler) runDailyFlow(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ScheduleID string `json:"scheduleId"`
		TaskFlow   any    `json:"taskFlow"`
		DryRun     bool   `json:"dryRun"`
	}
	if err := decodeOptionalJSON(r, &body); err != nil {
		writeError(w, err)
		return
	}
	sid := firstNonEmpty(body.ScheduleID, "default")
	taskFlow := body.TaskFlow
	if taskFlow != nil {
		if _, ok := taskFlow.([]any); !ok {
			writeError(w, apperrors.Validation("AGENT_VALIDATION_TASK_FLOW_INVALID", "任务流程格式无效", nil))
			return
		}
	} else {
		val, err := h.app.ConfigStore.Load("automation-tasks")
		if err != nil {
			writeError(w, err)
			return
		}
		if flow, ok := val["taskFlow"]; ok && flow != nil {
			taskFlow = flow
		} else {
			writeError(w, apperrors.Validation("AGENT_VALIDATION_EMPTY_TASK_FLOW", "没有可执行的自动化任务", nil))
			return
		}
	}
	if body.DryRun {
		res := h.app.Scheduler.StartDailyFlow(r.Context(), scheduler.DailyFlowRequest{ScheduleID: sid, TaskFlow: taskFlow, DryRun: true})
		if !res.Success {
			writeError(w, apperrors.Validation("AGENT_DAILY_FLOW_FAILED", res.Message, nil))
			return
		}
		httpx.Success(w, http.StatusOK, res, res.Message, map[string]any{"dryRun": true})
		return
	}
	h.runTrackedHTTP(w, r, "run_daily_flow", 6*time.Hour,
		map[string]any{"scheduleId": sid, "taskFlow": taskFlow},
		map[string]any{"taskName": "今日流程 " + sid, "taskType": "schedule"},
		"今日流程执行完成", h.dailyFlowAction(sid, taskFlow, "AGENT_DAILY_FLOW_REJECTED"))
}
