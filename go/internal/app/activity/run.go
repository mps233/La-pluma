package activity

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

func shouldRefreshWithInterval(preflight NavigationResult, lastAttemptAt, now time.Time, interval time.Duration) bool {
	if interval <= 0 {
		interval = defaultResourceRefreshInterval
	}
	return preflight.ReasonCode != nil && *preflight.ReasonCode == "navigation-resource-unavailable" &&
		preflight.Activity.Code != nil && *preflight.Activity.Code != "" && now.Sub(lastAttemptAt) >= interval
}

func basePreparationTasks(clientType string) []PreparationTask {
	return []PreparationTask{
		{Name: "关闭游戏", Type: "CloseDown", Params: map[string]any{"client_type": clientType}},
		{Name: "启动游戏", Type: "StartUp", Params: map[string]any{"client_type": clientType, "start_game_enabled": true}},
		{Name: "进入终端", Type: "Custom", Params: map[string]any{"task_names": []string{"Terminal-Entry"}}},
		{Name: "等待终端加载", Type: "Custom", Params: map[string]any{"task_names": []string{"SleepThenStop"}}},
		{Name: "等待终端加载 2", Type: "Custom", Params: map[string]any{"task_names": []string{"SleepThenStop"}}},
	}
}

func BuildActivityPreparationTasks(candidates *Candidates, clientType, navigationStage string) []PreparationTask {
	if candidates == nil || candidates.NavigationMode == "current-map-fallback" || candidates.Preflight.Navigation == nil {
		return []PreparationTask{}
	}
	entryTask := strings.TrimSpace(candidates.Preflight.Navigation.EntryTask)
	if entryTask == "" {
		return []PreparationTask{}
	}
	navTask, lastName := entryTask, "打开活动页"
	req := strings.ToUpper(strings.TrimSpace(navigationStage))
	if req != "" {
		if _, ok := activityStageSet(candidates.Preflight.Activity.Stages)[req]; ok {
			navTask, lastName = req, "选择活动关卡 "+req
		}
	}
	return append(basePreparationTasks(clientType), PreparationTask{Name: lastName, Type: "Custom", Params: map[string]any{"task_names": []string{navTask}}})
}

func BuildActivityZonePreparationTasks(clientType, zoneName string) []PreparationTask {
	if strings.TrimSpace(zoneName) == "" {
		return []PreparationTask{}
	}
	return append(basePreparationTasks(clientType),
		PreparationTask{Name: "打开活动页", Type: "Custom", Params: map[string]any{"task_names": []string{"LaPlumaActivityPage"}}},
		PreparationTask{Name: "选择活动章节 " + zoneName, Type: "Custom", Params: map[string]any{"task_names": []string{"LaPlumaActivityChapter"}}},
	)
}

func activityStageSet(stages []string) map[string]struct{} {
	out := make(map[string]struct{}, len(stages))
	for _, st := range stages {
		if v := strings.ToUpper(jsval.StringOrEmpty(st)); v != "" {
			out[v] = struct{}{}
		}
	}
	return out
}

func SelectActivitySetEntries(entries []PlanEntry, activityStages any, selectedIndexes []int) []PlanEntry {
	stages := activityStageSet(strictStringSlice(activityStages))
	out := []PlanEntry{}
	for _, e := range entries {
		if _, ok := stages[strings.ToUpper(jsval.StringOrEmpty(e.DisplayStage))]; !ok {
			continue
		}
		if len(selectedIndexes) > 0 && !slices.Contains(selectedIndexes, e.ItemIndex) {
			continue
		}
		out = append(out, e)
	}
	return out
}

func BuildActivityExecutionOptions(preferences any, clientType, navigationMode string) map[string]any {
	res := copyRecord(jsval.Record(preferences))
	res["clientType"], res["useSanityPotion"], res["nativeDelegation"] = clientType, true, false
	if navigationMode == "current-map-fallback" {
		res["userResource"] = true
	}
	return res
}

func BuildActivityCopilotRunPlan(candidates *Candidates, preferences map[string]any) *RunPlan {
	if candidates == nil || candidates.State != "candidates-ready" {
		reason := "活动作业候选尚未就绪。"
		if candidates != nil && candidates.Reason != "" {
			reason = candidates.Reason
		}
		return &RunPlan{State: "blocked", Reason: reason, Entries: []RunPlanEntry{}}
	}
	var missing []string
	for _, st := range candidates.Stages {
		if len(st.Candidates) == 0 {
			missing = append(missing, st.Stage)
		}
	}
	if len(missing) > 0 {
		return &RunPlan{State: "blocked", Reason: "以下活动关卡没有可靠作业，未执行不完整流程：" + strings.Join(missing, "、"), Entries: []RunPlanEntry{}}
	}
	raid := jsval.Text(preferences["raid"])
	if raid == "" {
		raid = "normal"
	}
	modes := []string{raid}
	if raid == "both" {
		modes = []string{"normal", "raid"}
	}
	entries := []RunPlanEntry{}
	var unsupportedRaid []string
	for _, st := range candidates.Stages {
		if len(st.Candidates) == 0 {
			continue
		}
		c := st.Candidates[0]
		for _, mode := range modes {
			if mode == "raid" && c.PresetFormation {
				if raid == "raid" {
					unsupportedRaid = append(unsupportedRaid, st.Stage)
				}
				continue
			}
			missOps := c.MissingOperators
			if missOps == nil {
				missOps = []string{}
			}
			entries = append(entries, RunPlanEntry{
				CopilotID: c.ID, URI: c.URI, DisplayStage: st.Stage, Mode: mode, PresetFormation: c.PresetFormation,
				Title: c.Title, RatingLevel: c.RatingLevel, RatingRatio: c.RatingRatio, MissingOperators: missOps, RequiresSupport: c.RequiresSupport,
			})
		}
	}
	if len(unsupportedRaid) > 0 || len(entries) == 0 {
		reason := "没有与当前作业偏好兼容的活动作业。"
		if len(unsupportedRaid) > 0 {
			reason = "以下关卡只有预设编队作业，不能执行突袭：" + strings.Join(unsupportedRaid, "、")
		}
		return &RunPlan{State: "blocked", Reason: reason, Entries: []RunPlanEntry{}}
	}
	act := candidates.Preflight.Activity
	return &RunPlan{State: "ready", Reason: "已为每个当前活动关卡选择一份可靠作业，将按关卡顺序执行。", Activity: &act, Entries: entries}
}

func HasCompletedActivityNavigation(logText string, expectedTaskID int) bool {
	const marker = "TaskChainCompleted "
	for _, line := range strings.Split(logText, "\n") {
		idx := strings.Index(line, marker)
		if idx < 0 {
			continue
		}
		v, err := jsval.ParseJSON([]byte(line[idx+len(marker):]))
		if err != nil {
			continue
		}
		p := jsval.Record(v)
		if jsval.Text(p["taskchain"]) == "Custom" && jsval.NumberOrZero(p["taskid"]) == float64(expectedTaskID) {
			return true
		}
	}
	return false
}

// --- Progress ---

func (s *Service) LoadActivityProgress() ActivityProgress {
	v, err := jsonstore.Read(s.ProgressPath(), map[string]any{})
	if err != nil {
		return ActivityProgress{}
	}
	rec := jsval.Record(v)
	out := make(ActivityProgress, len(rec))
	for code, raw := range rec {
		if entry := jsval.Record(raw); entry != nil {
			out[code] = ActivityProgressEntry{Stages: stagesFromAny(entry["stages"]), UpdatedAt: jsval.Text(entry["updatedAt"])}
		}
	}
	return out
}

func (s *Service) SaveActivityProgress(progress ActivityProgress) error {
	if progress == nil {
		progress = ActivityProgress{}
	}
	if err := jsonstore.Write(s.ProgressPath(), progress, true); err != nil {
		return apperrors.WithStatus("ACTIVITY_PROGRESS_WRITE_FAILED", "保存活动作业进度失败", http.StatusInternalServerError, false, map[string]any{"path": s.ProgressPath(), "error": err.Error()})
	}
	return nil
}

func SummarizeActivityCompletion(activity any, progress ActivityProgress) ProgressSummary {
	rec := activityRecordForProgress(activity)
	var stages []string
	for _, raw := range strictStringSlice(rec["stages"]) {
		if st := strings.ToUpper(jsval.StringOrEmpty(raw)); st != "" && !slices.Contains(stages, st) {
			stages = append(stages, st)
		}
	}
	const src = "local-activity-progress"
	if !jsval.Truthy(rec["code"]) || len(stages) == 0 {
		return ProgressSummary{CompletedStages: []string{}, TotalStages: len(stages), Source: src}
	}
	done := map[string]struct{}{}
	for _, st := range progress[strings.ToUpper(jsval.String(rec["code"]))].Stages {
		done[st] = struct{}{}
	}
	completed, complete := []string{}, true
	for _, st := range stages {
		if _, ok := done[st]; ok {
			completed = append(completed, st)
		} else {
			complete = false
		}
	}
	return ProgressSummary{Known: true, Complete: complete, CompletedStages: completed, TotalStages: len(stages), Source: src}
}

func (s *Service) GetActivityCompletion(_ context.Context, activity any) ProgressSummary {
	return SummarizeActivityCompletion(activity, s.LoadActivityProgress())
}

func (s *Service) recordActivityCompletion(activity any, entries []CompletionEntry) error {
	progress := s.LoadActivityProgress()
	code := strings.ToUpper(jsval.String(activityRecordForProgress(activity)["code"]))
	existing := map[string]struct{}{}
	for _, st := range progress[code].Stages {
		existing[st] = struct{}{}
	}
	for _, e := range completedEntries(entries) {
		existing[e.DisplayStage] = struct{}{}
	}
	stages := make([]string, 0, len(existing))
	for st := range existing {
		stages = append(stages, st)
	}
	sort.Strings(stages)
	progress[code] = ActivityProgressEntry{Stages: stages, UpdatedAt: timefmt.FormatMillis(s.now())}
	return s.SaveActivityProgress(progress)
}

func activityRecordForProgress(act any) map[string]any {
	toNavRec := func(a *NavigationActivity) map[string]any {
		r := map[string]any{"stages": []string{}}
		if a == nil {
			return r
		}
		if a.Code != nil {
			r["code"] = *a.Code
		}
		if a.Name != nil {
			r["name"] = *a.Name
		}
		if a.Source != nil {
			r["source"] = *a.Source
		}
		if a.Stages != nil {
			r["stages"] = a.Stages
		}
		return r
	}
	switch t := act.(type) {
	case map[string]any:
		return t
	case NavigationActivity:
		return toNavRec(&t)
	case *NavigationActivity:
		return toNavRec(t)
	case Info:
		return toNavRec(&NavigationActivity{Code: t.Code, Name: t.Name, Source: t.Source, Stages: t.Stages})
	case *Info:
		if t != nil {
			return toNavRec(&NavigationActivity{Code: t.Code, Name: t.Name, Source: t.Source, Stages: t.Stages})
		}
	}
	return map[string]any{}
}

// --- Preparation & Execution ---

func (s *Service) executeWithPreparation(ctx context.Context, preflight NavigationResult, clientType, navigationStage, zoneName string, exec func(context.Context) (*ExecutionResult, error)) (*ExecutionResult, error) {
	if s.lease == nil {
		return nil, dependencyError("ACTIVITY_EXECUTION_LEASE_UNAVAILABLE", "MAA 执行租约未接入，未启动活动作业。")
	}
	var result *ExecutionResult
	err := s.lease.Run(ctx, LeaseRequest{Source: "activity-copilot", TaskName: "当前活动作业", Command: "activity-copilot"}, func(leaseCtx context.Context) error {
		if strings.TrimSpace(zoneName) != "" {
			if err := s.runActivityZonePreparation(leaseCtx, clientType, zoneName, preflight); err != nil {
				return err
			}
		} else if _, err := s.runActivityPreparation(leaseCtx, &Candidates{Preflight: preflight}, clientType, navigationStage); err != nil {
			return err
		}
		var err error
		result, err = exec(leaseCtx)
		return err
	})
	return result, err
}

func (s *Service) runNavigationTasks(ctx context.Context, tasks []PreparationTask, label, hint string, run func(map[string]any) error) error {
	cp := ""
	if s.navigationLog != nil {
		cp = s.navigationLog.Checkpoint(ctx)
	}
	if err := run(map[string]any{"tasks": tasks}); err != nil {
		return navigationFailedError(label+"未完成，已停止活动作业："+errorMessage(err), err)
	}
	logText := ""
	if s.navigationLog != nil {
		logText = s.navigationLog.ReadSince(ctx, cp)
	}
	if !HasCompletedActivityNavigation(logText, len(tasks)) {
		return navigationFailedError(label+"未完成，已停止活动作业；"+hint, nil)
	}
	return nil
}

func (s *Service) runActivityZonePreparation(ctx context.Context, clientType, zoneName string, preflight NavigationResult) error {
	tasks := BuildActivityZonePreparationTasks(clientType, zoneName)
	if len(tasks) == 0 {
		return dependencyError("ACTIVITY_ZONE_NAVIGATION_UNAVAILABLE", "未找到活动章节信息，无法自动进入活动章节。")
	}
	userExec, ok := s.executor.(UserResourceExecutor)
	if !ok {
		return dependencyError("ACTIVITY_USER_RESOURCE_EXECUTOR_UNAVAILABLE", "MAA 用户资源任务服务未接入，无法自动进入活动章节。")
	}
	if err := s.ensureActivityZoneTasks(derefPtr(preflight.Activity.Code), zoneName); err != nil {
		return err
	}
	return s.runNavigationTasks(ctx, tasks, "活动章节导航", "请检查游戏是否已进入活动章节。", func(cfg map[string]any) error {
		_, err := userExec.RunUserTask(ctx, cfg, true)
		if err != nil && apperrors.IsTransientMAAUpdateFailure(err) && ctx.Err() == nil {
			select {
			case <-time.After(2 * time.Second):
				_, err = userExec.RunUserTask(ctx, cfg, true)
			case <-ctx.Done():
				err = ctx.Err()
			}
		}
		return err
	})
}

func (s *Service) ensureActivityZoneTasks(activityCode, zoneName string) error {
	configDir := strings.TrimSpace(s.paths.MaaUserResourceDir())
	if configDir == "" {
		return dependencyError("ACTIVITY_CONFIG_UNAVAILABLE", "MAA 用户资源目录未接入，无法准备活动章节导航。")
	}
	tasksPath := filepath.Join(configDir, "resource", "tasks", "tasks.json")
	val, _ := jsonstore.Read(tasksPath, map[string]any{})
	existing := copyRecord(jsval.Record(val))
	existing["LaPlumaActivityPage"] = map[string]any{
		"baseTask": strings.ToUpper(strings.TrimSpace(activityCode)) + "-OpenOcr",
		"next":     []any{"Stop"},
	}
	existing["LaPlumaActivityChapter"] = map[string]any{
		"algorithm": "OcrDetect", "action": "ClickSelf", "text": []any{strings.TrimSpace(zoneName)},
		"roi": []any{0, 0, 1280, 720}, "postDelay": 3000, "next": []any{"Stop"},
	}
	if err := jsonstore.Write(tasksPath, existing, true); err != nil {
		return apperrors.WithStatus("ACTIVITY_ZONE_TASKS_WRITE_FAILED", "写入活动章节导航任务失败", http.StatusInternalServerError, false, map[string]any{"path": tasksPath, "error": err.Error()})
	}
	return nil
}

func (s *Service) runActivityPreparation(ctx context.Context, candidates *Candidates, clientType, navigationStage string) (bool, error) {
	code := ""
	if candidates != nil {
		code = derefPtr(candidates.Preflight.Activity.Code)
	}
	tasks := BuildActivityPreparationTasks(candidates, clientType, s.resolvePreparationStage(navigationStage, code))
	if len(tasks) == 0 {
		return false, nil
	}
	if s.executor == nil {
		return false, dependencyError("ACTIVITY_EXECUTOR_UNAVAILABLE", "MAA 执行器未接入，未启动活动作业。")
	}
	err := s.runNavigationTasks(ctx, tasks, "活动导航", "请检查游戏是否已进入活动关卡。", func(cfg map[string]any) error {
		_, err := s.executor.RunTask(ctx, cfg, true)
		return err
	})
	return err == nil, err
}

func (s *Service) resolvePreparationStage(requestedStage, activityCode string) string {
	code := strings.ToUpper(strings.TrimSpace(activityCode))
	if code == "" {
		return ""
	}
	req := strings.ToUpper(strings.TrimSpace(requestedStage))
	v, _ := readJSONFile(filepath.Join(s.paths.MaaResourceDir(), "tasks", "Stages", code+".json"))
	pat := regexp.MustCompile(`(?i)^` + regexp.QuoteMeta(code) + `-\d+$`)
	var avail []string
	for k := range jsval.Record(v) {
		if u := strings.ToUpper(k); pat.MatchString(u) {
			avail = append(avail, u)
		}
	}
	if len(avail) == 0 {
		return ""
	}
	sort.Strings(avail)
	if slices.Contains(avail, req) {
		return req
	}
	if req != "" && !pat.MatchString(req) {
		return ""
	}
	numOf := func(st string) int {
		if n := activityStageNumber(st); n != nil {
			return *n
		}
		return 0
	}
	sort.SliceStable(avail, func(i, j int) bool {
		if li, ri := numOf(avail[i]), numOf(avail[j]); li != ri {
			return li < ri
		}
		return avail[i] < avail[j]
	})
	reqNum := activityStageNumber(req)
	if reqNum == nil {
		return avail[0]
	}
	sort.SliceStable(avail, func(i, j int) bool {
		ld, rd := absInt(numOf(avail[i])-*reqNum), absInt(numOf(avail[j])-*reqNum)
		if ld != rd {
			return ld < rd
		}
		return avail[i] < avail[j]
	})
	return avail[0]
}

// --- Runners ---

func (s *Service) RunCurrentActivitySet(ctx context.Context, input SetExecutionOptions, lifecycle *Lifecycle) (map[string]any, error) {
	setID := strings.TrimSpace(input.SetID)
	if setID == "" {
		return nil, apperrors.Validation("ACTIVITY_SET_ID_REQUIRED", "缺少活动作业集 ID", nil)
	}
	clientType, raid := input.ClientType, input.Raid
	if clientType == "" {
		clientType = DefaultClientType
	}
	if raid == "" {
		raid = "normal"
	}
	preflight, err := s.Check(ctx, clientType)
	if err != nil {
		return nil, err
	}
	if preflight.State != "ready" && preflight.ReasonCode != nil && *preflight.ReasonCode == "navigation-resource-unavailable" && s.resourceUpdater != nil {
		if _, uerr := s.resourceUpdater.Update(ctx); uerr == nil {
			if updated, cerr := s.Check(ctx, clientType); cerr == nil {
				preflight = updated
			}
		}
	}
	if preflight.State != "ready" {
		return nil, navigationNotReadyError(preflight.Reason)
	}
	act := preflight.Activity
	if len(activityStageSet(act.Stages)) == 0 {
		return nil, apperrors.Validation("ACTIVITY_NO_STAGES", "当前活动没有可执行关卡", nil)
	}
	if s.planProvider == nil {
		return nil, dependencyError("ACTIVITY_PLAN_PROVIDER_UNAVAILABLE", "作业集计划服务未接入。")
	}
	if s.planExecutor == nil {
		return nil, dependencyError("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业集执行服务未接入。")
	}
	setPlan, err := s.planProvider.BuildPlan(ctx, setID, raid)
	if err != nil {
		return nil, err
	}
	code := derefPtr(act.Code)
	allowedStages := append([]string{}, act.Stages...)
	for _, e := range setPlan.Entries {
		if st := strings.ToUpper(strings.TrimSpace(e.DisplayStage)); st != "" && strings.HasPrefix(st, code+"-") && s.StageZoneName(st) != "" {
			allowedStages = append(allowedStages, st)
		}
	}
	selectedEntries := SelectActivitySetEntries(setPlan.Entries, allowedStages, input.SelectedIndexes)
	if len(selectedEntries) == 0 {
		return nil, apperrors.Validation("ACTIVITY_SET_STAGE_MISMATCH", "作业集不包含当前活动关卡", nil)
	}
	zoneName := ""
	specialStages, selectedStageSet := map[string]struct{}{}, map[string]struct{}{}
	for _, e := range selectedEntries {
		if st := strings.ToUpper(strings.TrimSpace(e.DisplayStage)); st != "" {
			selectedStageSet[st] = struct{}{}
			if !autoNavigableStagePattern.MatchString(st) {
				specialStages[st] = struct{}{}
			}
		}
	}
	if len(specialStages) > 0 {
		if len(specialStages) != len(selectedStageSet) {
			return nil, apperrors.Validation("ACTIVITY_MIXED_NAVIGATION_UNSUPPORTED", "普通关卡与 EX/特殊关卡混选暂不支持，请分开执行。", nil)
		}
		if zoneName = s.StageZoneName(selectedEntries[0].DisplayStage); zoneName == "" {
			return nil, apperrors.WithStatus("ACTIVITY_ZONE_UNAVAILABLE", "未找到该关卡的章节信息，请先刷新游戏数据或手动进入活动关卡地图。", http.StatusConflict, false, map[string]any{"stage": selectedEntries[0].DisplayStage})
		}
	}
	sel := s.LoadActivitySelectionContext(ctx)
	execPlan, subs, skips := s.resolveSetSubstitutions(ctx, setPlan, selectedEntries, sel)
	selectedIndexes := uniqueItemIndexes(selectedEntries)
	navStage := selectedEntries[0].DisplayStage
	execOpts := BuildActivityExecutionOptions(input.Options, clientType, "home-navigation")
	if navStage != "" {
		execOpts["navigationStage"] = navStage
	}
	subByItem, skipByItem := map[int]ActivitySubstitution{}, map[int]ActivitySkippedStage{}
	for _, x := range subs {
		subByItem[x.ItemIndex] = x
	}
	for _, x := range skips {
		skipByItem[x.ItemIndex] = x
	}
	var finalResult *ExecutionResult
	var finalErr error
	allResults := []CompletionEntry{}
	tried := map[int]map[int]struct{}{}
	for attempt := 0; attempt < 8; attempt++ {
		curPlan := execPlan
		curPlan.Entries = append([]PlanEntry(nil), execPlan.Entries...)
		res, err := s.executeWithPreparation(ctx, preflight, clientType, navStage, zoneName, func(execCtx context.Context) (*ExecutionResult, error) {
			return s.planExecutor.ExecutePlan(execCtx, PlanExecution{SetID: setID, Raid: raid, SelectedIndexes: selectedIndexes, Options: execOpts, Lifecycle: lifecycle, Plan: &curPlan})
		})
		finalResult, finalErr = res, err
		if err == nil || isStoppedActivityAttempt(err) || ctx.Err() != nil {
			break
		}
		failed := firstFailedCompletion(res)
		if failed == nil {
			break
		}
		idx := failed.ItemIndex
		if tried[idx] == nil {
			tried[idx] = map[int]struct{}{}
		}
		failedEntry := PlanEntry{ItemIndex: idx, StageID: failed.StageID, DisplayStage: failed.DisplayStage, Mode: failed.Mode}
		for _, e := range execPlan.Entries {
			if e.ItemIndex == idx {
				failedEntry = e
				tried[idx][e.CopilotID] = struct{}{}
				if e.OriginalCopilotID > 0 {
					tried[idx][e.OriginalCopilotID] = struct{}{}
				}
				break
			}
		}
		allResults = append(allResults, res.Results...)
		ops := sel.UsableOperators
		if len(ops) == 0 {
			ops = sel.OwnedOperators
		}
		candSel := sel
		candSel.OwnedOperators = ops
		origID := failedEntry.OriginalCopilotID
		if origID == 0 {
			origID = failedEntry.CopilotID
		}
		if cand := s.nextStageCandidate(ctx, failedEntry, tried[idx], candSel); cand != nil {
			for i := range execPlan.Entries {
				if execPlan.Entries[i].ItemIndex == idx {
					if execPlan.Entries[i].OriginalCopilotID == 0 {
						execPlan.Entries[i].OriginalCopilotID = origID
					}
					execPlan.Entries[i].CopilotID, execPlan.Entries[i].PresetFormation = cand.ID, cand.PresetFormation
				}
			}
			subByItem[idx] = ActivitySubstitution{ItemIndex: idx, Stage: failedEntry.DisplayStage, Mode: failedEntry.Mode, OriginalCopilotID: origID, CopilotID: cand.ID, Title: cand.Title}
			continue
		}
		execPlan = removePlanItem(execPlan, idx)
		reason := "自动替换的作业仍无法编队，已跳过该关"
		if strings.TrimSpace(failed.Error) != "" {
			reason = "作业执行失败，已跳过该关：" + failed.Error
		}
		skipByItem[idx] = ActivitySkippedStage{ItemIndex: idx, Stage: failedEntry.DisplayStage, Mode: failedEntry.Mode, CopilotID: origID, Reason: reason}
		if !slices.ContainsFunc(execPlan.Entries, func(e PlanEntry) bool { return slices.Contains(selectedIndexes, e.ItemIndex) }) {
			break
		}
	}
	subs, skips = sortedValues(subByItem, func(a, b ActivitySubstitution) bool { return a.ItemIndex < b.ItemIndex }),
		sortedValues(skipByItem, func(a, b ActivitySkippedStage) bool { return a.ItemIndex < b.ItemIndex })
	if finalErr == nil && finalResult != nil {
		appendSkippedPending(finalResult, setPlan, skips)
		if err := s.recordActivityCompletion(act, append(append([]CompletionEntry{}, allResults...), finalResult.Results...)); err != nil {
			return nil, err
		}
		return buildSetResponse(finalResult, act, true, "", subs, skips), nil
	}
	if len(skips) > 0 {
		syn := &ExecutionResult{
			Results: allResults,
			Data: map[string]any{
				"setId": setID, "name": setPlan.Name, "plan": setPlan, "results": allResults,
				"completed": []any{}, "pending": []any{}, "loopTimes": 1, "source": "dynamic",
			},
		}
		appendSkippedPending(syn, setPlan, skips)
		_ = s.recordActivityCompletion(act, allResults)
		return buildSetResponse(syn, act, false, "所选关卡没有可执行的兼容作业，已保留为待执行。", subs, skips), nil
	}
	entries := partialResultsFromError(finalErr)
	if finalResult != nil {
		entries = append(append([]CompletionEntry{}, finalResult.Results...), entries...)
	}
	_ = s.recordActivityCompletion(act, entries)
	return nil, finalErr
}

func (s *Service) RunCurrentActivityCopilots(ctx context.Context, clientType string, lifecycle *Lifecycle) (map[string]any, error) {
	return s.RunCurrentActivityCopilotsWithConnection(ctx, clientType, "", lifecycle)
}

func (s *Service) RunCurrentActivityCopilotsWithConnection(ctx context.Context, clientType, address string, lifecycle *Lifecycle) (map[string]any, error) {
	if clientType == "" {
		clientType = DefaultClientType
	}
	sel := s.LoadActivitySelectionContext(ctx)
	candidates, err := s.FindActivityCopilotCandidates(ctx, clientType, DiscoveryOptions{AllowCurrentMap: true, Selection: &sel})
	if err != nil {
		return nil, err
	}
	refreshKey := clientType + ":" + strings.ToUpper(derefPtr(candidates.Preflight.Activity.Code))
	s.refreshMu.Lock()
	lastAttemptAt := s.resourceRefreshAttempts[refreshKey]
	s.refreshMu.Unlock()
	var resourceRefresh map[string]any
	if shouldRefreshWithInterval(candidates.Preflight, lastAttemptAt, s.now(), s.refreshInterval) {
		s.refreshMu.Lock()
		s.resourceRefreshAttempts[refreshKey] = s.now()
		s.refreshMu.Unlock()
		resourceRefresh = map[string]any{"attempted": true}
		if s.resourceUpdater == nil {
			resourceRefresh["error"] = "资源更新服务未接入"
		} else if upd, uerr := s.resourceUpdater.Update(ctx); uerr != nil {
			resourceRefresh["error"] = uerr.Error()
		} else {
			for k, v := range upd {
				resourceRefresh[k] = v
			}
			if refreshed, rerr := s.FindActivityCopilotCandidates(ctx, clientType, DiscoveryOptions{AllowCurrentMap: true, Selection: &sel}); rerr != nil {
				resourceRefresh = map[string]any{"attempted": true, "error": rerr.Error()}
			} else {
				candidates = refreshed
			}
		}
	}
	prefs := sel.Preferences
	prefsMap := prefs.Map()
	if addr := strings.TrimSpace(address); addr != "" {
		prefsMap["address"] = addr
	}
	plan := BuildActivityCopilotRunPlan(candidates, prefsMap)
	act := candidates.Preflight.Activity
	if plan.Activity != nil {
		act = *plan.Activity
	}
	stageScore, setScore := 0.0, 0.0
	if plan.State == "ready" {
		stageScore = averageRunPlanRating(plan.Entries)
	}
	useSet := candidates.MatchingSet != nil
	mode := "per-stage"
	if useSet {
		setScore, mode = candidates.MatchingSet.RatingScore, "matching-set"
	}
	selSummary := map[string]any{"mode": mode, "setRatingScore": setScore, "stageRatingScore": stageScore}
	if !useSet && plan.State != "ready" {
		return map[string]any{"executed": false, "candidates": candidates, "preferences": prefs, "plan": plan, "resourceRefresh": resourceRefresh, "selection": selSummary}, nil
	}
	if candidates.NavigationMode == "current-map-fallback" {
		plan.NavigationMode, plan.RequiresUserOnActivityMap = "current-map-fallback", true
		var stageList []string
		if len(plan.Entries) > 0 {
			for _, e := range plan.Entries {
				stageList = append(stageList, e.DisplayStage)
			}
		} else if useSet {
			for _, m := range candidates.MatchingSet.Members {
				if m.Stage != nil {
					stageList = append(stageList, *m.Stage)
				}
			}
		}
		if s.currentMapPreparer == nil {
			return nil, dependencyError("ACTIVITY_CURRENT_MAP_PREPARER_UNAVAILABLE", "当前地图备用资源服务未接入。")
		}
		res, err := s.currentMapPreparer.EnsureCurrentMapActivityResource(ctx, strings.TrimSpace(s.paths.MaaUserResourceDir()), derefPtr(act.Code), stageList)
		if err != nil {
			return nil, err
		}
		plan.CurrentMapResource = res
	}
	baseOpts := BuildActivityExecutionOptions(prefsMap, clientType, candidates.NavigationMode)
	execOptsFor := func(navStage string) map[string]any {
		o := copyRecord(baseOpts)
		if navStage != "" {
			o["navigationStage"] = navStage
		}
		return o
	}
	if useSet {
		set := *candidates.MatchingSet
		if s.planProvider == nil {
			return nil, dependencyError("ACTIVITY_PLAN_PROVIDER_UNAVAILABLE", "作业集计划服务未接入。")
		}
		if s.planExecutor == nil {
			return nil, dependencyError("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业集执行服务未接入。")
		}
		setPlan, err := s.planProvider.BuildPlan(ctx, set.ID, prefs.Raid)
		if err != nil {
			return nil, err
		}
		actStages := activityStageSet(act.Stages)
		matched := SelectActivitySetEntries(setPlan.Entries, act.Stages, nil)
		selectedIndexes := uniqueItemIndexes(matched)
		if len(selectedIndexes) == 0 {
			return nil, apperrors.Validation("ACTIVITY_SET_STAGE_MISMATCH", "匹配作业集不包含当前活动关卡", nil)
		}
		navStage := matched[0].DisplayStage
		var compEntries []CompletionEntry
		if plan.State == "ready" {
			for _, e := range plan.Entries {
				compEntries = append(compEntries, CompletionEntry{DisplayStage: e.DisplayStage})
			}
		} else {
			okVal := true
			for _, m := range set.Members {
				if m.Stage != nil {
					if _, ok := actStages[strings.ToUpper(jsval.StringOrEmpty(*m.Stage))]; ok {
						compEntries = append(compEntries, CompletionEntry{DisplayStage: *m.Stage, Success: &okVal})
					}
				}
			}
		}
		res, err := s.executeWithPreparation(ctx, candidates.Preflight, clientType, navStage, "", func(execCtx context.Context) (*ExecutionResult, error) {
			return s.planExecutor.ExecutePlan(execCtx, PlanExecution{SetID: set.ID, Raid: prefs.Raid, SelectedIndexes: selectedIndexes, Options: execOptsFor(navStage), Lifecycle: lifecycle})
		})
		if err != nil {
			entries := partialResultsFromError(err)
			if res != nil {
				entries = append(append([]CompletionEntry{}, res.Results...), entries...)
			}
			_ = s.recordActivityCompletion(act, entries)
			return nil, err
		}
		if res == nil {
			return nil, dependencyError("ACTIVITY_PLAN_RESULT_MISSING", "作业集执行未返回结果。")
		}
		if err := s.recordActivityCompletion(act, compEntries); err != nil {
			return nil, err
		}
		pm := runPlanMap(plan)
		pm["activity"], pm["set"], pm["selection"] = act, set, selSummary
		return map[string]any{"executed": true, "source": "matching-set", "candidates": candidates, "preferences": prefs, "plan": pm, "execution": executionMap(res), "resourceRefresh": resourceRefresh}, nil
	}
	if s.planExecutor == nil {
		return nil, dependencyError("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业集执行服务未接入。")
	}
	planID := fmt.Sprintf("activity-%s-%d", derefPtr(act.Code), s.now().UnixMilli())
	navStage := ""
	if len(plan.Entries) > 0 {
		navStage = plan.Entries[0].DisplayStage
	}
	planEntries := make([]PlanEntry, len(plan.Entries))
	for i, e := range plan.Entries {
		planEntries[i] = PlanEntry{Key: fmt.Sprintf("activity:%d:%d:%s", i, e.CopilotID, e.Mode), ItemIndex: i, CopilotID: e.CopilotID, DisplayStage: e.DisplayStage, Mode: e.Mode, PresetFormation: e.PresetFormation}
	}
	name := derefPtr(act.Name)
	if name == "" {
		name = derefPtr(act.Code)
	}
	res, err := s.executeWithPreparation(ctx, candidates.Preflight, clientType, navStage, "", func(execCtx context.Context) (*ExecutionResult, error) {
		return s.planExecutor.ExecuteSelectedEntries(execCtx, EntriesExecution{PlanID: planID, Name: name + " 活动作业", Entries: planEntries, Options: execOptsFor(navStage), Lifecycle: lifecycle})
	})
	if err != nil {
		return nil, err
	}
	if res == nil {
		return nil, dependencyError("ACTIVITY_PLAN_RESULT_MISSING", "活动作业执行未返回结果。")
	}
	if err := s.recordActivityCompletion(act, res.Results); err != nil {
		return nil, err
	}
	pm := runPlanMap(plan)
	pm["planId"], pm["selection"] = planID, selSummary
	return map[string]any{"executed": true, "source": "composed-candidates", "candidates": candidates, "preferences": prefs, "plan": pm, "execution": executionMap(res), "resourceRefresh": resourceRefresh}, nil
}

// --- Run Helpers ---

func buildSetResponse(res *ExecutionResult, act NavigationActivity, executed bool, reason string, subs []ActivitySubstitution, skips []ActivitySkippedStage) map[string]any {
	resp := executionMap(res)
	resp["executed"], resp["source"], resp["activity"] = executed, "matching-set", act
	if reason != "" {
		resp["reason"] = reason
	}
	if len(subs) > 0 {
		resp["substitutions"] = subs
	}
	if len(skips) > 0 {
		resp["skipped"] = skips
	}
	pm := map[string]any{}
	if existing, ok := resp["plan"].(map[string]any); ok {
		pm = copyRecord(existing)
	}
	pm["activity"] = act
	resp["plan"] = pm
	return resp
}

func runPlanMap(p *RunPlan) map[string]any {
	m := map[string]any{"state": p.State, "entries": p.Entries}
	if p.Reason != "" {
		m["reason"] = p.Reason
	}
	if p.Activity != nil {
		m["activity"] = p.Activity
	}
	if p.NavigationMode != "" {
		m["navigationMode"] = p.NavigationMode
	}
	if p.RequiresUserOnActivityMap {
		m["requiresUserOnActivityMap"] = true
	}
	if p.CurrentMapResource != nil {
		m["currentMapResource"] = p.CurrentMapResource
	}
	return m
}

func executionMap(res *ExecutionResult) map[string]any {
	if res == nil {
		return map[string]any{"results": []CompletionEntry{}}
	}
	out := copyRecord(res.Data)
	out["results"] = res.Results
	return out
}

func completedEntries(results []CompletionEntry) []CompletionEntry {
	out := make([]CompletionEntry, 0, len(results))
	for _, e := range results {
		if (e.Success == nil || *e.Success) && e.DisplayStage != "" {
			out = append(out, e)
		}
	}
	return out
}

func partialResultsFromError(err error) []CompletionEntry {
	if p, ok := err.(PartialResultsError); ok {
		return p.ActivityPartialResults()
	}
	return nil
}

func firstFailedCompletion(res *ExecutionResult) *CompletionEntry {
	if res == nil {
		return nil
	}
	for i := range res.Results {
		if res.Results[i].Success != nil && !*res.Results[i].Success {
			cp := res.Results[i]
			return &cp
		}
	}
	return nil
}

func isStoppedActivityAttempt(err error) bool {
	if appErr, ok := apperrors.As(err); ok {
		stopped, _ := appErr.Details["stopped"].(bool)
		return appErr.Code == "COPILOT_PLAN_STOPPED" || stopped
	}
	return false
}

func removePlanItem(plan Plan, itemIndex int) Plan {
	out := plan
	out.Entries = make([]PlanEntry, 0, len(plan.Entries))
	for _, e := range plan.Entries {
		if e.ItemIndex != itemIndex {
			out.Entries = append(out.Entries, e)
		}
	}
	return out
}

func uniqueItemIndexes(entries []PlanEntry) []int {
	var out []int
	for _, e := range entries {
		if !slices.Contains(out, e.ItemIndex) {
			out = append(out, e.ItemIndex)
		}
	}
	return out
}

func sortedValues[K comparable, V any](m map[K]V, less func(a, b V) bool) []V {
	out := make([]V, 0, len(m))
	for _, v := range m {
		out = append(out, v)
	}
	sort.SliceStable(out, func(i, j int) bool { return less(out[i], out[j]) })
	return out
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

func dependencyError(code, msg string) error {
	return apperrors.WithStatus(code, msg, http.StatusServiceUnavailable, false, map[string]any{})
}

func navigationNotReadyError(reason string) error {
	if reason == "" {
		reason = "活动导航资源未就绪"
	}
	return apperrors.WithStatus("ACTIVITY_NAVIGATION_NOT_READY", reason, http.StatusConflict, false, map[string]any{})
}

func navigationFailedError(msg string, cause error) error {
	details := map[string]any{}
	if cause != nil {
		details["error"] = cause.Error()
	}
	return apperrors.WithStatus("ACTIVITY_NAVIGATION_FAILED", msg, http.StatusUnprocessableEntity, true, details)
}
