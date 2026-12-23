package copilot

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"math"
	"net/http"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	infraMaa "github.com/mps233/la-pluma/go/internal/infra/maa"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	executionPlanSource  = "copilot-set"
	activityPlanSource   = "activity-copilot"
	executionPlanCommand = "copilot-plan"
	activityTaskPrefix   = "activity_copilot"
	planTaskPrefix       = "copilot_plan"
)

var (
	errExecutionStopped        = errors.New("作业集执行已停止")
	transientCopilotRetryDelay = 2 * time.Second
	planIDPattern              = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)
	activityCodePattern        = regexp.MustCompile(`^[A-Z0-9]{2,8}$`)
	userAdditionalSeparators   = regexp.MustCompile(`[,，\n]`)
	userSkillSeparators        = regexp.MustCompile(`[:：]`)
	leadingIntPattern          = regexp.MustCompile(`^[+-]?\d+`)
)

type Executor interface {
	RunTask(ctx context.Context, taskConfig map[string]any, wait bool) (domainrun.DTO, error)
	RunCommand(ctx context.Context, command string, args []string, taskName, taskType string, wait bool) (domainrun.DTO, error)
	Stop(ctx context.Context) error
}

type LeaseRequest struct{ Source, TaskName, Command string }
type LeaseRunner interface {
	Run(ctx context.Context, request LeaseRequest, fn func(ctx context.Context) error) error
}

type ExecutionLifecycle struct {
	RunID      string
	OnStarted  func()
	OnProgress func(progress map[string]any, taskResults []ProgressEntryResult)
}

type PlanExecution struct {
	SetID, Raid     string
	SelectedIndexes []int
	Options         map[string]any
	Lifecycle       *ExecutionLifecycle
	Plan            *Plan
}

type EntriesExecution struct {
	PlanID, Name string
	Entries      []PlanEntry
	Options      map[string]any
	Lifecycle    *ExecutionLifecycle
}

type ExecutionEntryResult struct {
	Key               string `json:"key,omitempty"`
	ItemIndex         int    `json:"itemIndex"`
	CopilotID         int    `json:"copilotId"`
	OriginalCopilotID int    `json:"originalCopilotId,omitempty"`
	Substituted       bool   `json:"substituted,omitempty"`
	StageID           string `json:"stageId,omitempty"`
	DisplayStage      string `json:"displayStage"`
	Mode              string `json:"mode,omitempty"`
	Success           bool   `json:"success"`
	Error             string `json:"error,omitempty"`
}

type ExecutionResult struct {
	Results     []ExecutionEntryResult `json:"results"`
	TaskResults []ProgressEntryResult  `json:"taskResults,omitempty"`
	Data        map[string]any         `json:"-"`
}

type dynamicExecution struct {
	planID, name, navigationStage, clientType, address, taskPrefix string
	plan                                                           *Plan
	entries                                                        []PlanEntry
	options                                                        map[string]any
	lifecycle                                                      *ExecutionLifecycle
	tracker                                                        *ProgressTracker
	loopTimes                                                      int
	preTasks                                                       []any
	persistCompletion                                              bool
	completed                                                      map[string]struct{}
}

func (s *Service) ManualStepExecutor() StepExecutor {
	if s.executor == nil {
		return nil
	}
	return func(ctx context.Context, req ManualStepRequest) ([]any, error) {
		res, err := s.ExecutePlan(ctx, PlanExecution{
			SetID: req.SetID, Raid: req.Raid, SelectedIndexes: []int{req.ItemIndex},
			Options: req.Options, Plan: req.Plan, Lifecycle: &ExecutionLifecycle{RunID: req.RunID},
		})
		out := []any{}
		if res != nil {
			for _, it := range res.TaskResults {
				out = append(out, it)
			}
		}
		return out, err
	}
}

func (s *Service) ExecutePlan(ctx context.Context, req PlanExecution) (*ExecutionResult, error) {
	if s.executor == nil {
		return nil, apperrors.WithStatus("COPILOT_EXECUTOR_UNAVAILABLE", "作业集执行服务未接入", http.StatusServiceUnavailable, false, map[string]any{})
	}
	planID, err := SanitizePlanID(req.SetID)
	if err != nil {
		return nil, err
	}
	raid := strings.TrimSpace(req.Raid)
	if raid == "" {
		raid = "normal"
	}
	opts := req.Options
	if opts == nil {
		opts = map[string]any{}
	}
	plan := req.Plan
	if plan == nil || plan.SetID != planID {
		if plan, err = s.BuildPlan(ctx, planID, raid); err != nil {
			return nil, err
		}
	}
	selected := selectPlanEntries(plan.Entries, req.SelectedIndexes)
	completed := progressSet(s.LoadProgress()[planID])
	pending := pendingPlanEntries(selected, completed)
	loopTimes := NormalizeCopilotLoopTimes(opts["loopTimes"])
	tracker := trackerForLifecycle(req.Lifecycle, pending)
	preTasks := jsval.Array(opts["preTasks"])
	nativeDelegation := true
	if b, ok := opts["nativeDelegation"].(bool); ok {
		nativeDelegation = b
	}
	emitExecutionProgress(req.Lifecycle, tracker, map[string]any{
		"setId": planID, "name": plan.Name, "phase": "starting", "message": "准备执行", "currentStep": 0, "totalSteps": len(uniqueItemSteps(pending)),
	})
	copOpts := ParseCopilotOptions(opts)
	hasPreset := planHasPresetFormation(plan)
	totalItems := len(plan.Items)
	if totalItems == 0 {
		totalItems = len(plan.Entries)
	}
	selAny := make([]any, len(req.SelectedIndexes))
	for i, v := range req.SelectedIndexes {
		selAny[i] = v
	}
	if tracker == nil && len(preTasks) == 0 && nativeDelegation && CanUseNativeCopilotSet(NativeSetOptions{
		Entries: selected, TotalItems: totalItems, HasPresetFormation: &hasPreset, Raid: raid,
		LoopTimes: loopTimes, SelectedIndexes: selAny, CompletedKeys: sortedSetKeys(completed),
		FormationMode: copOpts.FormationMode, UserAdditional: opts["userAdditional"],
	}) {
		return s.executeNativePlan(ctx, plan, planID, raid, opts, selected, completed, loopTimes, req.Lifecycle)
	}
	return s.executeWithLease(ctx, LeaseRequest{executionPlanSource, plan.Name, executionPlanCommand}, dynamicExecution{
		planID: planID, name: plan.Name, plan: plan, entries: pending, options: opts, lifecycle: req.Lifecycle,
		tracker: tracker, loopTimes: loopTimes, preTasks: preTasks, navigationStage: jsval.StringOrEmpty(opts["navigationStage"]),
		clientType: executionClientType(opts), address: jsval.StringOrEmpty(opts["address"]),
		persistCompletion: true, taskPrefix: planTaskPrefix, completed: completed,
	})
}

func (s *Service) ExecuteSelectedEntries(ctx context.Context, req EntriesExecution) (*ExecutionResult, error) {
	if s.executor == nil {
		return nil, apperrors.WithStatus("COPILOT_EXECUTOR_UNAVAILABLE", "作业条目执行服务未接入", http.StatusServiceUnavailable, false, map[string]any{})
	}
	planID, err := SanitizePlanID(req.PlanID)
	if err != nil {
		return nil, err
	}
	entries := make([]PlanEntry, 0, len(req.Entries))
	for _, e := range req.Entries {
		if strings.TrimSpace(e.DisplayStage) != "" {
			entries = append(entries, e)
		}
	}
	if len(entries) == 0 {
		return nil, apperrors.Validation("COPILOT_ENTRIES_EMPTY", "没有可执行的作业条目", map[string]any{"planId": planID})
	}
	opts := req.Options
	if opts == nil {
		opts = map[string]any{}
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = "活动作业"
	}
	tracker := trackerForLifecycle(req.Lifecycle, entries)
	emitExecutionProgress(req.Lifecycle, tracker, map[string]any{
		"setId": planID, "name": name, "phase": "starting", "message": "准备执行", "currentStep": 0, "totalSteps": len(uniqueItemSteps(entries)),
	})
	return s.executeWithLease(ctx, LeaseRequest{activityPlanSource, name, executionPlanCommand}, dynamicExecution{
		planID: planID, name: name, entries: entries, options: opts, lifecycle: req.Lifecycle, tracker: tracker,
		loopTimes: NormalizeCopilotLoopTimes(opts["loopTimes"]), preTasks: jsval.Array(opts["preTasks"]),
		navigationStage: jsval.StringOrEmpty(opts["navigationStage"]), clientType: executionClientType(opts),
		address: jsval.StringOrEmpty(opts["address"]), taskPrefix: activityTaskPrefix, completed: map[string]struct{}{},
	})
}

func (s *Service) executeWithLease(ctx context.Context, req LeaseRequest, exec dynamicExecution) (*ExecutionResult, error) {
	if s.lease == nil {
		return s.executeDynamicEntries(ctx, exec)
	}
	var res *ExecutionResult
	var runErr error
	leaseErr := s.lease.Run(ctx, req, func(lCtx context.Context) error {
		res, runErr = s.executeDynamicEntries(lCtx, exec)
		return runErr
	})
	if runErr != nil {
		return res, runErr
	}
	if leaseErr != nil {
		if res == nil {
			data := exec.data([]ExecutionEntryResult{}, exec.completed)
			data["success"] = false
			res = &ExecutionResult{Results: []ExecutionEntryResult{}, Data: data}
		}
		return res, leaseErr
	}
	return res, nil
}

func (s *Service) executeNativePlan(ctx context.Context, plan *Plan, planID, raid string, opts map[string]any, entries []PlanEntry, completed map[string]struct{}, loopTimes int, lifecycle *ExecutionLifecycle) (*ExecutionResult, error) {
	memberIDs := make([]int, len(entries))
	for i, e := range entries {
		memberIDs[i] = e.CopilotID
	}
	infraMaa.InvalidateCopilotCache(s.paths.MaaCacheDir, memberIDs)
	args := BuildNativeCopilotCommand(planID, raid, ParseCopilotOptions(opts))
	emitExecutionStarted(lifecycle)
	dto, err := s.executor.RunCommand(ctx, "copilot", args, plan.Name, "copilot", true)
	if err == nil {
		err = runDTOError(dto)
	}
	cmdStr := "maa copilot " + strings.Join(args, " ")
	if err != nil {
		msg := executionErrorMessage(err)
		results := make([]ExecutionEntryResult, len(entries))
		for i, e := range entries {
			results[i] = makeEntryResult(e, false, msg)
		}
		data := planExecutionData(plan, "native", results, entries, completed, loopTimes)
		data["success"], data["command"] = false, cmdStr
		return &ExecutionResult{Results: results, Data: data}, executionRunError(err, isStoppedExecution(err, ctx, dto), data)
	}
	results := make([]ExecutionEntryResult, len(entries))
	for i, e := range entries {
		results[i] = makeEntryResult(e, true, "")
	}
	s.recordCompletedEntries(entries, loopTimes)
	if keys := entryKeys(entries); len(keys) > 0 {
		if err := s.MarkCompleted(planID, keys); err != nil {
			data := planExecutionData(plan, "native", results, entries, completed, loopTimes)
			data["success"], data["command"] = true, cmdStr
			return &ExecutionResult{Results: results, Data: data}, err
		}
	}
	completed = progressSet(s.LoadProgress()[planID])
	data := planExecutionData(plan, "native", results, entries, completed, loopTimes)
	data["success"], data["command"] = true, cmdStr
	if out := dtoOutput(dto); out != "" {
		data["output"] = out
	}
	return &ExecutionResult{Results: results, Data: data}, nil
}

func (s *Service) executeDynamicEntries(ctx context.Context, exec dynamicExecution) (*ExecutionResult, error) {
	emitExecutionStarted(exec.lifecycle)
	configDir := strings.TrimSpace(s.paths.MaaConfigDir)
	if configDir == "" {
		return nil, apperrors.WithStatus("COPILOT_EXECUTION_CONFIG_UNAVAILABLE", "MAA 配置目录未接入，无法执行作业集", http.StatusServiceUnavailable, false, map[string]any{"planId": exec.planID})
	}
	planDir := filepath.Join(configDir, "copilot-plans", exec.planID)
	if err := jsonstore.EnsureDir(planDir); err != nil {
		return nil, apperrors.WithStatus("COPILOT_EXECUTION_WORKDIR_FAILED", "无法创建作业执行目录", http.StatusInternalServerError, false, map[string]any{"path": planDir, "error": err.Error()})
	}

	ordered := OrderEntriesForNavigation(exec.entries, exec.navigationStage)
	groups := groupPlanEntries(ordered)
	stepByItem := uniqueItemSteps(ordered)
	totalSteps := len(stepByItem)
	results := make([]ExecutionEntryResult, 0, len(ordered))
	copOpts := ParseCopilotOptions(exec.options)
	completed := exec.completed
	if completed == nil {
		completed = map[string]struct{}{}
	}

	failOut := func(err error, stopped bool, output string, emit bool) (*ExecutionResult, error) {
		data := exec.data(results, completed)
		data["success"] = false
		if output != "" {
			data["output"] = output
		}
		if emit {
			phase := "failed"
			if stopped {
				phase = "stopping"
			}
			emitExecutionProgress(exec.lifecycle, exec.tracker, map[string]any{
				"setId": exec.planID, "name": exec.name, "phase": phase, "message": executionErrorMessage(err),
			})
		}
		return &ExecutionResult{Results: slices.Clone(results), TaskResults: exec.tracker.Snapshot(), Data: data}, executionRunError(err, stopped, data)
	}

	for gIdx, group := range groups {
		if err := ctx.Err(); err != nil {
			return failOut(err, errors.Is(err, context.Canceled), "", false)
		}
		var list []any
		var progressItems []StageProgressItem
		var buildErr error
		for _, entry := range group.entries {
			data, err := s.prts.GetCopilot(ctx, jsval.String(entry.CopilotID))
			if err != nil {
				buildErr = err
				break
			}
			content := NormalizeCopilotContentForMAA(ParseCopilotContent(data))
			for _, f := range BuildCopilotRepeatFiles(RepeatSource{entry.ItemIndex, entry.CopilotID, entry.Mode}, exec.loopTimes, planDir) {
				if err := jsonstore.Write(f.Filename, content, true); err != nil {
					buildErr = apperrors.WithStatus("COPILOT_REPEAT_FILE_FAILED", "写入作业副本失败", http.StatusInternalServerError, false, map[string]any{"path": f.Filename, "error": err.Error()})
					break
				}
				list = append(list, map[string]any{"id": len(list), "filename": f.Filename, "stage_name": entry.DisplayStage, "nav_name_override": entry.DisplayStage, "is_raid": entry.Mode == "raid"})
				ec := entry
				progressItems = append(progressItems, StageProgressItem{Filename: f.Filename, DisplayStage: entry.DisplayStage, Entry: &ec})
			}
			if buildErr != nil {
				break
			}
		}
		if buildErr != nil {
			return failOut(buildErr, isStoppedExecution(buildErr, ctx, domainrun.DTO{}), "", true)
		}
		if len(list) == 0 {
			continue
		}

		var preTasks []any
		if gIdx == 0 {
			preTasks = exec.preTasks
			if len(preTasks) == 0 {
				preTasks = []any{BuildCopilotStartUpTask(exec.clientType)}
			}
		}
		taskConfig := BuildCopilotDynamicTaskConfig(preTasks, map[string]any{
			"name":   fmt.Sprintf("%s_%s_%d_%d", exec.taskPrefix, exec.planID, s.now().UnixMilli(), gIdx),
			"type":   "Copilot",
			"params": BuildCopilotTaskParams(list, group.presetFormation, copOpts),
		})
		if displayName := strings.TrimSpace(exec.name); displayName != "" {
			taskConfig["name"] = displayName
		} else {
			taskConfig["name"] = "自动战斗作业"
		}
		if exec.clientType != "" {
			taskConfig["client_type"] = exec.clientType
		}
		if exec.address != "" {
			taskConfig["address"] = exec.address
		}
		if exec.tracker != nil {
			exec.tracker.MarkRunning(group.entries[0])
		}
		baseProgress := map[string]any{
			"setId": exec.planID, "name": exec.name, "phase": "running", "message": "正在执行作业集",
			"currentStage": group.entries[0].DisplayStage, "currentMode": group.entries[0].Mode,
			"currentStep": stepByItem[group.entries[0].ItemIndex], "totalSteps": totalSteps,
		}
		emitExecutionProgress(exec.lifecycle, exec.tracker, baseProgress)

		if preErr := s.preGroupCheck(group.entries, group.presetFormation, configDir); preErr != nil {
			gr, _ := settleGroupFailure(exec.tracker, group.entries, progressItems, "", executionErrorMessage(preErr), false)
			results = append(results, gr...)
			return failOut(preErr, false, "", true)
		}

		stopSampler := s.startExecutionProgressSampler(ctx, exec.lifecycle, exec.tracker, baseProgress, progressItems, stepByItem, totalSteps)
		dto, err := s.executor.RunTask(ctx, taskConfig, true)
		if err != nil && apperrors.IsTransientMAAUpdateFailure(err) && ctx.Err() == nil {
			select {
			case <-time.After(transientCopilotRetryDelay):
				dto, err = s.executor.RunTask(ctx, taskConfig, true)
			case <-ctx.Done():
			}
		}
		stopSampler()
		if err == nil {
			err = runDTOError(dto)
		}
		if err != nil {
			stopped := isStoppedExecution(err, ctx, dto)
			gr, okKeys := settleGroupFailure(exec.tracker, group.entries, progressItems, dtoOutput(dto), executionErrorMessage(err), stopped)
			results = append(results, gr...)
			if exec.persistCompletion && len(okKeys) > 0 {
				if markErr := s.MarkCompleted(exec.planID, okKeys); markErr != nil {
					data := exec.data(results, completed)
					data["success"] = false
					return &ExecutionResult{Results: slices.Clone(results), TaskResults: exec.tracker.Snapshot(), Data: data}, markErr
				}
				for _, k := range okKeys {
					completed[k] = struct{}{}
				}
			}
			return failOut(err, stopped, dtoOutput(dto), true)
		}

		for _, e := range group.entries {
			results = append(results, makeEntryResult(e, true, ""))
			if exec.persistCompletion {
				completed[progressEntryKey(e)] = struct{}{}
			}
		}
		s.recordCompletedEntries(group.entries, exec.loopTimes)
		exec.tracker.MarkGroupSuccess(group.entries)
		if exec.persistCompletion {
			if err := s.MarkCompleted(exec.planID, entryKeys(group.entries)); err != nil {
				data := exec.data(results, completed)
				data["success"] = true
				return &ExecutionResult{Results: slices.Clone(results), TaskResults: exec.tracker.Snapshot(), Data: data}, err
			}
		}
		emitExecutionProgress(exec.lifecycle, exec.tracker, map[string]any{"setId": exec.planID, "name": exec.name, "phase": "running", "message": "正在执行作业集"})
	}

	data := exec.data(results, completed)
	data["success"] = true
	return &ExecutionResult{Results: results, TaskResults: exec.tracker.Snapshot(), Data: data}, nil
}

func (s *Service) preGroupCheck(entries []PlanEntry, preset bool, configDir string) error {
	if s != nil && s.resource != nil {
		var missing []string
		for _, e := range entries {
			sid := strings.TrimSpace(e.StageID)
			if sid == "" || s.resource.HasStageTile(sid) {
				continue
			}
			lbl := strings.TrimSpace(e.DisplayStage)
			if lbl == "" {
				lbl = sid
			} else {
				lbl += "（" + sid + "）"
			}
			missing = append(missing, lbl)
		}
		if len(missing) > 0 {
			return apperrors.WithStatus("MAA_COPILOT_STAGE_UNAVAILABLE", "当前 MAA 资源不包含作业关卡 "+strings.Join(missing, "、")+"，请先热更新 MAA 资源后重试", http.StatusConflict, false, map[string]any{"stages": missing, "action": "maa hot-update"})
		}
	}
	if preset {
		return EnsurePresetFormationResource(s.resource.ResourceDir(), configDir)
	}
	return nil
}

func (e dynamicExecution) data(results []ExecutionEntryResult, completed map[string]struct{}) map[string]any {
	if e.plan != nil {
		return planExecutionData(e.plan, "dynamic", results, e.entries, completed, e.loopTimes)
	}
	return map[string]any{"setId": e.planID, "name": e.name, "results": results, "loopTimes": e.loopTimes, "source": "dynamic"}
}

func planExecutionData(plan *Plan, source string, results []ExecutionEntryResult, selected []PlanEntry, completed map[string]struct{}, loopTimes int) map[string]any {
	return map[string]any{
		"setId": plan.SetID, "name": plan.Name, "plan": plan, "results": results,
		"completed": sortedSetKeys(completed), "pending": pendingPlanEntries(selected, completed), "loopTimes": loopTimes, "source": source,
	}
}

func settleGroupFailure(tracker *ProgressTracker, entries []PlanEntry, items []StageProgressItem, output, msg string, stopped bool) ([]ExecutionEntryResult, []string) {
	curIdx := -1
	if output != "" {
		if p := FindCopilotStageProgress(items, output); p != nil {
			curIdx = p.Index
		}
	}
	results, okKeys := make([]ExecutionEntryResult, 0, len(entries)), []string{}
	for _, entry := range entries {
		key := progressEntryKey(entry)
		var idxs []int
		for i, it := range items {
			if it.Entry != nil && progressEntryKey(*it.Entry) == key {
				idxs = append(idxs, i)
			}
		}
		success := tracker.statusOf(key) == ProgressSuccess
		if !success && curIdx > 0 && len(idxs) > 0 {
			success = !slices.ContainsFunc(idxs, func(i int) bool { return i >= curIdx })
		}
		started := tracker.statusOf(key) == ProgressRunning || (curIdx >= 0 && slices.ContainsFunc(idxs, func(i int) bool { return i <= curIdx }))
		status := ProgressPending
		if success {
			status = ProgressSuccess
			okKeys = append(okKeys, key)
			results = append(results, makeEntryResult(entry, true, ""))
		} else {
			if started && stopped {
				status = ProgressStopped
			} else if started {
				status = ProgressFailed
			}
			results = append(results, makeEntryResult(entry, false, msg))
		}
		errMsg := ""
		if status == ProgressFailed {
			errMsg = msg
		}
		tracker.MarkSettled(entry, status, errMsg)
	}
	if stopped {
		tracker.SettleRunning(ProgressStopped, msg)
	}
	return results, okKeys
}

func (s *Service) startExecutionProgressSampler(ctx context.Context, lifecycle *ExecutionLifecycle, tracker *ProgressTracker, base map[string]any, items []StageProgressItem, stepByItem map[int]int, totalSteps int) func() {
	if s == nil || s.battleSampler == nil || lifecycle == nil || lifecycle.OnProgress == nil || s.battleDisabled {
		return func() {}
	}
	interval := s.battleInterval
	if interval <= 0 {
		interval = defaultBattleProgressInterval
	}
	cp := s.battleSampler.Checkpoint(ctx)
	sCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		lastKills, lastTotal, lastStageIdx, lastStep, lastStage, lastMode := -1, -1, -1, 0, "", ""
		sample := func() {
			if sCtx.Err() != nil {
				return
			}
			prog := maps.Clone(base)
			changed := false
			if text := s.battleSampler.ReadLogSince(sCtx, cp); text != "" {
				if st := FindCopilotStageProgress(items, text); st != nil && st.Index >= 0 && st.Index != lastStageIdx {
					lastStageIdx, lastStage, changed = st.Index, st.DisplayStage, true
					if st.Index < len(items) && items[st.Index].Entry != nil {
						e := *items[st.Index].Entry
						if e.Mode != "" {
							lastMode = e.Mode
						}
						if step, ok := stepByItem[e.ItemIndex]; ok {
							lastStep = step
						}
						tracker.MarkRunning(e)
					}
				}
			}
			if lastStageIdx >= 0 {
				prog["currentStage"], prog["totalSteps"] = lastStage, totalSteps
				if lastMode != "" {
					prog["currentMode"] = lastMode
				}
				if lastStep > 0 {
					prog["currentStep"] = lastStep
				}
			}
			if b, err := s.battleSampler.SampleBattleProgress(sCtx, cp, nil); err == nil && b != nil && (b.Kills != lastKills || b.Total != lastTotal) {
				lastKills, lastTotal, changed = b.Kills, b.Total, true
				prog["battle"] = map[string]any{"kills": b.Kills, "total": b.Total}
			}
			if changed {
				lifecycle.OnProgress(prog, tracker.Snapshot())
			}
		}
		sample()
		for {
			select {
			case <-sCtx.Done():
				return
			case <-ticker.C:
				sample()
			}
		}
	}()
	return func() { cancel(); <-done }
}

func (s *Service) recordCompletedEntries(entries []PlanEntry, loopTimes int) {
	if s.dropRecorder == nil || len(entries) == 0 {
		return
	}
	loopTimes = max(loopTimes, 1)
	for _, e := range entries {
		sanity := 0.0
		if e.APCost != nil {
			sanity = *e.APCost * float64(loopTimes)
		}
		_ = s.dropRecorder.RecordDrops(map[string]any{
			"stage": e.DisplayStage, "times": loopTimes, "sanity": sanity, "medicine": 0, "stone": 0, "items": []any{}, "source": "copilot", "mode": e.Mode,
		})
	}
}

// --- Copilot Task & Option Builders ---

type CopilotOptions struct {
	FormationMode                                             string
	UserAdditional, FormationIndex, SupportUsage, SupportName any
	Profile, ProfileID, Address                               any
	IgnoreRequirements                                        *bool
	UseSanityPotion, AddTrust, UserResource                   bool
}

type UserAdditional struct {
	Name  string `json:"name"`
	Skill int    `json:"skill"`
}

type RepeatSource struct{ ItemIndex, CopilotID, Mode any }
type RepeatFile struct {
	Repeat   int    `json:"repeat"`
	Filename string `json:"filename"`
}
type CurrentMapTask struct {
	Text []string `json:"text"`
}
type CurrentMapResource struct {
	StageFile string   `json:"stageFile"`
	Stages    []string `json:"stages"`
}
type NativeSetOptions struct {
	Entries            []PlanEntry
	TotalItems         int
	HasPresetFormation *bool
	Raid               string
	LoopTimes          int
	SelectedIndexes    []any
	CompletedKeys      []string
	FormationMode      string
	UserAdditional     any
}

func ParseCopilotOptions(v any) CopilotOptions {
	r := jsval.Record(v)
	if r == nil {
		return CopilotOptions{}
	}
	o := CopilotOptions{
		FormationMode: jsval.Text(r["formationMode"]), UserAdditional: r["userAdditional"],
		FormationIndex: r["formationIndex"], SupportUsage: r["supportUsage"], SupportName: r["supportName"],
		Profile: r["profile"], ProfileID: r["profileId"], Address: r["address"],
		UseSanityPotion: r["useSanityPotion"] == true, AddTrust: r["addTrust"] == true, UserResource: r["userResource"] == true,
	}
	if b, ok := r["ignoreRequirements"].(bool); ok {
		o.IgnoreRequirements = &b
	}
	return o
}

func NormalizeUserAdditional(v any) []UserAdditional {
	clampSkill := func(raw any) int {
		if n, ok := jsval.Integer(raw); ok && n >= 1 && n <= 3 {
			return n
		}
		return 0
	}
	if arr, ok := v.([]any); ok {
		out := make([]UserAdditional, 0, len(arr))
		for _, raw := range arr {
			if r := jsval.Record(raw); r != nil && r["name"] != nil {
				if name := strings.TrimSpace(jsval.String(r["name"])); name != "" {
					out = append(out, UserAdditional{Name: name, Skill: clampSkill(r["skill"])})
				}
			}
		}
		return out
	}
	text, ok := v.(string)
	if !ok || strings.TrimSpace(text) == "" {
		return nil
	}
	var out []UserAdditional
	for _, entry := range userAdditionalSeparators.Split(text, -1) {
		parts := userSkillSeparators.Split(entry, -1)
		if name := strings.TrimSpace(parts[0]); name != "" {
			skill := 0
			if len(parts) > 1 {
				skill = clampSkill(strings.TrimSpace(parts[1]))
			}
			out = append(out, UserAdditional{Name: name, Skill: skill})
		}
	}
	return out
}

func BuildCopilotTaskParams(list []any, presetFormation bool, o CopilotOptions) map[string]any {
	formation := !presetFormation && o.FormationMode != "off"
	ignoreReq := o.IgnoreRequirements == nil || *o.IgnoreRequirements
	p := map[string]any{
		"copilot_list": list, "formation": formation, "ignore_requirements": ignoreReq,
		"use_sanity_potion": o.UseSanityPotion, "add_trust": o.AddTrust,
		"formation_index": jsval.NumberOrZero(o.FormationIndex), "support_unit_usage": jsval.NumberOrZero(o.SupportUsage),
		"support_unit_name": jsval.StringOrEmpty(o.SupportName),
	}
	if formation {
		if ua := NormalizeUserAdditional(o.UserAdditional); len(ua) > 0 {
			p["user_additional"] = ua
		}
	}
	return p
}

func NormalizeCopilotLoopTimes(v any) int {
	text := "1"
	if jsval.Truthy(v) {
		text = strings.TrimSpace(jsval.String(v))
	}
	n := 1
	if m := leadingIntPattern.FindString(text); m != "" {
		if parsed, err := strconv.Atoi(m); err == nil && parsed != 0 {
			n = parsed
		} else if errors.Is(err, strconv.ErrRange) && !strings.HasPrefix(m, "-") {
			n = 99
		}
	}
	return min(max(n, 1), 99)
}

func SanitizePlanID(v any) (string, error) {
	id := strings.TrimSpace(jsval.StringOrEmpty(v))
	if !planIDPattern.MatchString(id) {
		return "", apperrors.WithStatus("COPILOT_PLAN_ID_INVALID", "作业集 ID 不合法", http.StatusBadRequest, false, map[string]any{"value": jsval.StringOrEmpty(v)})
	}
	return id, nil
}

func BuildCopilotRepeatFiles(e RepeatSource, loopTimes any, planDir string) []RepeatFile {
	count := NormalizeCopilotLoopTimes(loopTimes)
	files := make([]RepeatFile, count)
	for i := range count {
		files[i] = RepeatFile{
			Repeat:   i + 1,
			Filename: filepath.Join(planDir, fmt.Sprintf("%s-%s-%s-%d.json", jsval.String(e.ItemIndex), jsval.String(e.CopilotID), jsval.String(e.Mode), i+1)),
		}
	}
	return files
}

func BuildCopilotStartUpTask(clientType string) map[string]any {
	t := map[string]any{"name": "startup", "type": "StartUp", "params": map[string]any{"start_game_enabled": true}}
	if ct := strings.TrimSpace(clientType); ct != "" {
		t["client_type"] = ct
	}
	return t
}

func BuildCopilotDynamicTaskConfig(preTasks []any, task map[string]any) map[string]any {
	tasks := make([]any, 0, len(preTasks)+1)
	for _, raw := range preTasks {
		if jsval.Record(raw) != nil {
			tasks = append(tasks, raw)
		}
	}
	return map[string]any{"tasks": append(tasks, task)}
}

func OrderEntriesForNavigation(entries []PlanEntry, navStage any) []PlanEntry {
	stage := strings.ToUpper(strings.TrimSpace(jsval.StringOrEmpty(navStage)))
	if stage == "" {
		return entries
	}
	var head, tail []PlanEntry
	for _, e := range entries {
		if strings.ToUpper(strings.TrimSpace(e.DisplayStage)) == stage {
			head = append(head, e)
		} else {
			tail = append(tail, e)
		}
	}
	return append(head, tail...)
}

func MergePresetFormationTasks(installedTasks, userTasks map[string]any) map[string]any {
	merged := copyRecord(userTasks)
	bs := copyRecord(jsval.Record(installedTasks["BattleStart"]))
	maps.Copy(bs, jsval.Record(userTasks["BattleStart"]))
	bs["next"] = []string{"BattleOfficiallyBegin", "LaPlumaPresetBattleConfirm", "SkipThePreBattlePlot", "Stop"}
	merged["LaPlumaPresetBattleConfirm"] = map[string]any{
		"algorithm": "OcrDetect", "text": []string{"开始战斗", "是否开始战斗"}, "roi": []int{700, 430, 560, 280},
		"action": "ClickSelf", "postDelay": 2000, "next": []string{"BattleOfficiallyBegin", "SkipThePreBattlePlot", "Stop"},
	}
	merged["BattleStart"] = bs
	return merged
}

func EnsureCurrentMapActivityResource(configDir string, activityCode any, stages []any) (*CurrentMapResource, error) {
	code := strings.ToUpper(strings.TrimSpace(jsval.StringOrEmpty(activityCode)))
	if !activityCodePattern.MatchString(code) {
		return nil, apperrors.WithStatus("COPILOT_ACTIVITY_CODE_INVALID", "活动代号格式不合法", http.StatusBadRequest, false, map[string]any{"code": code})
	}
	var norm []string
	for _, raw := range stages {
		if st := strings.ToUpper(strings.TrimSpace(jsval.StringOrEmpty(raw))); st != "" && !slices.Contains(norm, st) {
			norm = append(norm, st)
		}
	}
	if len(norm) == 0 {
		return nil, apperrors.WithStatus("COPILOT_ACTIVITY_STAGES_EMPTY", "没有可写入的活动关卡", http.StatusBadRequest, false, map[string]any{"code": code})
	}
	tasks := make(map[string]CurrentMapTask, len(norm))
	for _, st := range norm {
		tasks[st] = CurrentMapTask{Text: []string{st}}
	}
	stageFile := filepath.Join(configDir, "resource", "tasks", "Stages", code+".json")
	if err := jsonstore.Write(stageFile, tasks, true); err != nil {
		return nil, apperrors.WithStatus("COPILOT_ACTIVITY_STAGE_RESOURCE_FAILED", "写入活动关卡资源失败", http.StatusInternalServerError, false, map[string]any{"path": stageFile, "error": err.Error()})
	}
	return &CurrentMapResource{StageFile: stageFile, Stages: norm}, nil
}

func EnsurePresetFormationResource(installedResourceDir, configDir string) error {
	instPath := filepath.Join(installedResourceDir, "tasks", "tasks.json")
	if !jsonstore.Exists(instPath) {
		return apperrors.WithStatus("COPILOT_PRESET_RESOURCE_FAILED", "读取 MAA 任务资源失败", http.StatusInternalServerError, false, map[string]any{"path": instPath})
	}
	instVal, err := jsonstore.Read(instPath, map[string]any{})
	if err != nil {
		return apperrors.WithStatus("COPILOT_PRESET_RESOURCE_FAILED", "读取 MAA 任务资源失败", http.StatusInternalServerError, false, map[string]any{"path": instPath, "error": err.Error()})
	}
	userPath := filepath.Join(configDir, "resource", "tasks", "tasks.json")
	userVal, _ := jsonstore.Read(userPath, map[string]any{})
	if err := jsonstore.Write(userPath, MergePresetFormationTasks(copyRecord(jsval.Record(instVal)), copyRecord(jsval.Record(userVal))), true); err != nil {
		return apperrors.WithStatus("COPILOT_PRESET_RESOURCE_FAILED", "写入预设编队任务失败", http.StatusInternalServerError, false, map[string]any{"path": userPath, "error": err.Error()})
	}
	return nil
}

func CanUseNativeCopilotSet(o NativeSetOptions) bool {
	if len(o.Entries) == 0 || (o.LoopTimes != 0 && o.LoopTimes != 1) || len(o.CompletedKeys) > 0 {
		return false
	}
	total := o.TotalItems
	if total == 0 {
		total = len(o.Entries)
	}
	if len(o.SelectedIndexes) > 0 {
		seen := map[int]bool{}
		for _, raw := range o.SelectedIndexes {
			idx, ok := jsval.Integer(raw)
			if !ok || idx < 0 || idx >= total {
				return false
			}
			seen[idx] = true
		}
		if len(seen) != total {
			return false
		}
	}
	hasPreset := (o.HasPresetFormation != nil && *o.HasPresetFormation) || slices.ContainsFunc(o.Entries, func(e PlanEntry) bool { return e.PresetFormation })
	if hasPreset || userAdditionalTruthy(o.UserAdditional) {
		return false
	}
	fm := o.FormationMode
	if fm == "" {
		fm = "auto"
	}
	if (fm == "auto" && total < 2) || (fm == "off" && total >= 2) {
		return false
	}
	raid := o.Raid
	if raid == "" {
		raid = "normal"
	}
	return !(raid == "raid" && total < 2) && (raid == "normal" || raid == "raid" || raid == "both")
}

func userAdditionalTruthy(v any) bool {
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t) != ""
	case []any:
		return len(t) > 0
	case map[string]any:
		return len(t) > 0
	}
	return false
}

func BuildNativeCopilotCommand(setId any, raid string, o CopilotOptions) []string {
	if raid == "" {
		raid = "normal"
	}
	args := []string{"prts://s" + jsval.String(setId), "--batch"}
	if raid == "raid" || raid == "both" {
		args = append(args, "--raid", raid)
	}
	if o.FormationMode == "on" {
		args = append(args, "--formation")
	}
	if fi := jsval.NumberOrZero(o.FormationIndex); !math.IsNaN(fi) && !math.IsInf(fi, 0) && fi > 0 {
		args = append(args, "--formation-index", jsval.String(fi))
	}
	if o.AddTrust {
		args = append(args, "--add-trust")
	}
	if o.IgnoreRequirements != nil && *o.IgnoreRequirements {
		args = append(args, "--ignore-requirements")
	}
	if o.UseSanityPotion {
		args = append(args, "--use-sanity-potion")
	}
	if su := jsval.NumberOrZero(o.SupportUsage); !math.IsNaN(su) && !math.IsInf(su, 0) && su > 0 {
		args = append(args, "--support-unit-usage", jsval.String(su))
	}
	if sn, ok := o.SupportName.(string); ok && strings.TrimSpace(sn) != "" {
		args = append(args, "--support-unit-name", strings.TrimSpace(sn))
	}
	if o.UserResource {
		args = append(args, "--user-resource")
	}
	profile := o.Profile
	if !jsval.Truthy(profile) {
		profile = o.ProfileID
	}
	if jsval.Truthy(profile) {
		args = append(args, "-p", jsval.String(profile))
	}
	if jsval.Truthy(o.Address) {
		args = append(args, "-a", jsval.String(o.Address))
	}
	return args
}

// --- Execution Helpers ---

type planEntryGroup struct {
	presetFormation bool
	entries         []PlanEntry
}

func groupPlanEntries(entries []PlanEntry) []planEntryGroup {
	var groups []planEntryGroup
	for _, e := range entries {
		if n := len(groups); n > 0 && groups[n-1].presetFormation == e.PresetFormation {
			groups[n-1].entries = append(groups[n-1].entries, e)
		} else {
			groups = append(groups, planEntryGroup{e.PresetFormation, []PlanEntry{e}})
		}
	}
	return groups
}

func makeEntryResult(e PlanEntry, ok bool, errMsg string) ExecutionEntryResult {
	return ExecutionEntryResult{
		Key: e.Key, ItemIndex: e.ItemIndex, CopilotID: e.CopilotID, OriginalCopilotID: e.OriginalCopilotID,
		Substituted: e.OriginalCopilotID > 0, StageID: e.StageID, DisplayStage: e.DisplayStage, Mode: e.Mode, Success: ok, Error: errMsg,
	}
}

func runDTOError(dto domainrun.DTO) error {
	switch dto.State {
	case domainrun.StatusStopped, domainrun.StatusStopping:
		return errExecutionStopped
	case domainrun.StatusFailed, domainrun.StatusInterrupted:
		if dto.Error != nil && strings.TrimSpace(dto.Error.Message) != "" {
			return errors.New(dto.Error.Message)
		}
		return fmt.Errorf("MAA 作业结束状态为 %s", dto.State)
	}
	return nil
}

func isStoppedExecution(err error, ctx context.Context, dto domainrun.DTO) bool {
	return errors.Is(err, errExecutionStopped) || errors.Is(err, context.Canceled) ||
		dto.State == domainrun.StatusStopped || dto.State == domainrun.StatusStopping ||
		(ctx != nil && errors.Is(ctx.Err(), context.Canceled))
}

func executionRunError(cause error, stopped bool, details map[string]any) error {
	if details == nil {
		details = map[string]any{}
	}
	if cause != nil {
		details["error"] = cause.Error()
	}
	if stopped {
		details["stopped"] = true
		return apperrors.WithStatus("COPILOT_PLAN_STOPPED", "作业集执行已停止", http.StatusConflict, false, details)
	}
	if appErr, ok := apperrors.As(cause); ok && appErr.Code != "" {
		merged := copyRecord(appErr.Details)
		maps.Copy(merged, details)
		return apperrors.WithStatus(appErr.Code, appErr.Message, appErr.StatusCode, appErr.Retryable, merged)
	}
	return apperrors.WithStatus("COPILOT_PLAN_FAILED", "作业集执行失败", http.StatusUnprocessableEntity, true, details)
}

func executionErrorMessage(err error) string {
	if appErr, ok := apperrors.As(err); ok && appErr.Message != "" {
		return appErr.Message
	}
	if err != nil && strings.TrimSpace(err.Error()) != "" {
		return strings.TrimSpace(err.Error())
	}
	return "作业集执行失败"
}

func dtoOutput(dto domainrun.DTO) string {
	rec := jsval.Record(dto.Result)
	if out := jsval.Text(rec["stdout"]); strings.TrimSpace(out) != "" {
		return out
	}
	return jsval.Text(rec["stderr"])
}

func emitExecutionStarted(l *ExecutionLifecycle) {
	if l != nil && l.OnStarted != nil {
		l.OnStarted()
	}
}

func emitExecutionProgress(l *ExecutionLifecycle, t *ProgressTracker, p map[string]any) {
	if l != nil && l.OnProgress != nil {
		l.OnProgress(p, t.Snapshot())
	}
}

func trackerForLifecycle(l *ExecutionLifecycle, entries []PlanEntry) *ProgressTracker {
	if l == nil || l.RunID == "" {
		return nil
	}
	return NewProgressTracker(entries)
}

func uniqueItemSteps(entries []PlanEntry) map[int]int {
	steps := map[int]int{}
	for _, e := range entries {
		if _, ok := steps[e.ItemIndex]; !ok {
			steps[e.ItemIndex] = len(steps) + 1
		}
	}
	return steps
}

func selectPlanEntries(entries []PlanEntry, indexes []int) []PlanEntry {
	if len(indexes) == 0 {
		return slices.Clone(entries)
	}
	out := make([]PlanEntry, 0, len(entries))
	for _, e := range entries {
		if slices.Contains(indexes, e.ItemIndex) {
			out = append(out, e)
		}
	}
	return out
}

func pendingPlanEntries(entries []PlanEntry, completed map[string]struct{}) []PlanEntry {
	out := make([]PlanEntry, 0, len(entries))
	for _, e := range entries {
		if _, done := completed[progressEntryKey(e)]; !done {
			out = append(out, e)
		}
	}
	return out
}

func entryKeys(entries []PlanEntry) []string {
	keys := make([]string, len(entries))
	for i, e := range entries {
		keys[i] = progressEntryKey(e)
	}
	return keys
}

func progressSet(keys []string) map[string]struct{} {
	set := make(map[string]struct{}, len(keys))
	for _, k := range keys {
		set[k] = struct{}{}
	}
	return set
}

func sortedSetKeys(set map[string]struct{}) []string {
	keys := make([]string, 0, len(set))
	for k := range set {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func planHasPresetFormation(p *Plan) bool {
	return slices.ContainsFunc(p.Items, func(i PlanItem) bool { return i.PresetFormation }) ||
		slices.ContainsFunc(p.Entries, func(e PlanEntry) bool { return e.PresetFormation })
}

func executionClientType(opts map[string]any) string {
	if v := jsval.StringOrEmpty(opts["clientType"]); v != "" {
		return v
	}
	return jsval.StringOrEmpty(opts["client_type"])
}
