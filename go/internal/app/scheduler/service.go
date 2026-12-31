package scheduler

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	maaresults "github.com/mps233/la-pluma/go/internal/infra/maa/results"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	lastExecutionSummaryFile = "last-execution-summary.json"
	awardMonthlyStateFile    = "award-monthly-state.json"
	maintenanceResumeBuffer  = 2 * time.Minute
	activityEndMedicineHours = 48 * time.Hour
)

var (
	transientRetryDelay = 2 * time.Second
	awardItemKeys       = []string{
		"award", "mail", "recruit", "orundum", "mining", "specialaccess", "signinevent",
		"green_ticket_floor1", "green_ticket_floor2_headhunting_permit", "green_ticket_floor2_recruitment_permit",
		"yellow_ticket_headhunting_permit", "yellow_ticket_module_data_block",
		"red_ticket_module_data_block",
	}
	greenTicketAwardKeys  = []string{"green_ticket_floor1", "green_ticket_floor2_headhunting_permit", "green_ticket_floor2_recruitment_permit"}
	yellowTicketAwardKeys = []string{"yellow_ticket_headhunting_permit", "yellow_ticket_module_data_block"}
	redTicketAwardKeys    = []string{"red_ticket_module_data_block"}
)

type executionStatus struct {
	isRunning          bool
	scheduleID         *string
	currentStep        int
	totalSteps         int
	currentTask        *string
	currentTaskID      *string
	message            string
	startTime          *int64
	shouldStop         bool
	lastResult         any
	lastResultRevision int64
	liveResult         any
	liveResultRevision int64
}

type dailyJob struct {
	time     string
	cancel   chan struct{}
	stopOnce sync.Once
}

func (j *dailyJob) stop() { j.stopOnce.Do(func() { close(j.cancel) }) }

type deferredJob struct {
	info   DeferredSchedule
	cancel context.CancelFunc
}

type Service struct {
	executor     TaskExecutor
	options      Options
	paths        config.Paths
	logger       *slog.Logger
	now          func() time.Time
	delay        func(context.Context, time.Duration) bool
	baseCtx      context.Context
	baseCancel   context.CancelFunc
	mu           sync.Mutex
	schedules    map[string][]*dailyJob
	deferred     map[string]*deferredJob
	status       executionStatus
	activeCancel context.CancelFunc
	activeRunID  int64
}

func New(executor TaskExecutor, paths config.Paths, options Options) *Service {
	if options.Logger == nil {
		options.Logger = slog.Default()
	}
	if options.Paths.DataDir != "" {
		paths = options.Paths
	}
	options.Paths = paths
	if options.Now == nil {
		options.Now = time.Now
	}
	if options.Delay == nil {
		options.Delay = waitForDelay
	}
	if options.ConfigSource == nil {
		options.ConfigSource = NewFileConfigSource(paths)
	}
	baseCtx, baseCancel := context.WithCancel(context.Background())
	svc := &Service{
		executor: executor, options: options, paths: paths, logger: options.Logger,
		now: options.Now, delay: options.Delay, baseCtx: baseCtx, baseCancel: baseCancel,
		schedules: map[string][]*dailyJob{}, deferred: map[string]*deferredJob{}, status: executionStatus{currentStep: -1},
	}
	if persisted := svc.loadPersistedSummary(); persisted != nil {
		svc.status.lastResult = persisted
		svc.status.lastResultRevision = 1
	}
	return svc
}

func waitForDelay(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
		return true
	case <-ctx.Done():
		return false
	}
}

func (s *Service) connectionDefaults() ConnectionDefaults {
	d := s.options.ConnectionDefaults
	if s.options.ConnectionDefaultsProvider != nil {
		d = s.options.ConnectionDefaultsProvider()
	}
	if d.ClientType == "" {
		d.ClientType = DefaultClientType
	}
	return d
}

func (s *Service) nowMillis() int64 { return s.now().UnixMilli() }
func (s *Service) nowISO() string   { return isoMillis(s.nowMillis()) }

func (s *Service) RegisterScheduleForClient(id string, times []string, taskFlow any, clientType string) ScheduleResult {
	if !taskFlowIsArray(taskFlow) {
		return ScheduleResult{Message: "任务流程格式无效"}
	}
	normalized := NormalizeScheduleTimes(times)
	if len(normalized) == 0 {
		return ScheduleResult{Message: "没有设置执行时间"}
	}
	s.stopScheduleJobs(id)
	loc := gameLocation(clientType)
	jobs := make([]*dailyJob, 0, len(normalized))
	for i, clock := range normalized {
		if h, m, ok := ParseClock(clock); ok {
			sid := fmt.Sprintf("%s-%d", id, i)
			jobs = append(jobs, s.newDailyJob(clock, loc, h, m, func() { s.triggerTaskFlow(taskFlow, sid) }))
		}
	}
	if len(jobs) == 0 {
		return ScheduleResult{Message: "没有成功设置任何定时任务"}
	}
	s.mu.Lock()
	s.schedules[id] = jobs
	s.mu.Unlock()
	s.logger.Info("定时任务已设置", "scheduleId", id, "count", len(jobs), "times", strings.Join(normalized, ", "))
	return ScheduleResult{Success: true, Message: fmt.Sprintf("已设置 %d 个定时任务", len(jobs)), Times: normalized}
}

func (s *Service) newDailyJob(clock string, loc *time.Location, hour, minute int, run func()) *dailyJob {
	job := &dailyJob{time: clock, cancel: make(chan struct{})}
	if s.options.DisableCronSchedule {
		return job
	}
	go func() {
		target := nextDailyOccurrence(s.now(), loc, hour, minute)
		for {
			now := s.now()
			if wait := target.Sub(now); wait > 0 {
				timer := time.NewTimer(wait)
				select {
				case <-timer.C:
				case <-job.cancel:
					timer.Stop()
					return
				case <-s.baseCtx.Done():
					timer.Stop()
					return
				}
				now = s.now()
				if now.Before(target) {
					continue
				}
			}
			select {
			case <-job.cancel:
				return
			case <-s.baseCtx.Done():
				return
			default:
			}
			go run()
			after := target
			if now.After(after) {
				after = now
			}
			target = nextDailyOccurrence(after, loc, hour, minute)
		}
	}()
	return job
}

func (s *Service) stopScheduleJobs(id string) []*dailyJob {
	s.mu.Lock()
	jobs := s.schedules[id]
	delete(s.schedules, id)
	var cancelDeferred []context.CancelFunc
	for key, dj := range s.deferred {
		if key == id || strings.HasPrefix(key, id+"-") {
			cancelDeferred = append(cancelDeferred, dj.cancel)
			delete(s.deferred, key)
		}
	}
	s.mu.Unlock()
	for _, j := range jobs {
		j.stop()
	}
	for _, cancel := range cancelDeferred {
		cancel()
	}
	return jobs
}

func (s *Service) StopSchedule(id string) ScheduleResult {
	jobs := s.stopScheduleJobs(id)
	if len(jobs) == 0 {
		return ScheduleResult{Message: "没有找到该定时任务"}
	}
	return ScheduleResult{Success: true, Message: "定时任务已停止"}
}

func (s *Service) ScheduleStatus() []ScheduleState {
	s.mu.Lock()
	defer s.mu.Unlock()
	ids := make([]string, 0, len(s.schedules))
	for id := range s.schedules {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	states := make([]ScheduleState, 0, len(ids))
	for _, id := range ids {
		jobs := s.schedules[id]
		times := make([]string, 0, len(jobs))
		for _, j := range jobs {
			times = append(times, j.time)
		}
		states = append(states, ScheduleState{ScheduleID: id, Times: times, Count: len(jobs)})
	}
	return states
}

func (s *Service) DeferredSchedules() []DeferredSchedule {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.deferred) == 0 {
		return []DeferredSchedule{}
	}
	out := make([]DeferredSchedule, 0, len(s.deferred))
	for _, dj := range s.deferred {
		out = append(out, dj.info)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ScheduleID < out[j].ScheduleID })
	return out
}

func (s *Service) triggerTaskFlow(taskFlow any, scheduleID string) {
	if s.baseCtx.Err() != nil {
		return
	}
	if s.deferIfUnderMaintenance(taskFlow, scheduleID) {
		return
	}
	exec := func(ctx context.Context) DailyFlowResult {
		return s.StartDailyFlow(ctx, DailyFlowRequest{ScheduleID: scheduleID, TaskFlow: taskFlow})
	}
	var res DailyFlowResult
	if s.options.WrapDailyFlow != nil {
		res = s.options.WrapDailyFlow(s.baseCtx, scheduleID, exec)
	} else {
		res = exec(s.baseCtx)
	}
	if !res.Success {
		s.logger.Warn("定时任务执行失败", "scheduleId", scheduleID, "message", res.Message)
	}
}

func (s *Service) deferIfUnderMaintenance(taskFlow any, scheduleID string) bool {
	if s.options.MaintenanceGuard == nil {
		return false
	}
	clientType := s.connectionDefaults().ClientType
	win, active := s.options.MaintenanceGuard.ActiveMaintenance(s.baseCtx, clientType)
	if !active || win == nil {
		return false
	}
	resumeAt := win.EndAt.Add(maintenanceResumeBuffer)
	wait := resumeAt.Sub(s.now())
	if wait < 0 {
		wait = maintenanceResumeBuffer
	}
	deferCtx, cancel := context.WithCancel(s.baseCtx)
	info := DeferredSchedule{
		ScheduleID: scheduleID,
		DeferredAt: s.now().UTC().Format(time.RFC3339),
		ResumeAt:   resumeAt.UTC().Format(time.RFC3339),
		Reason:     win.Title,
	}
	s.mu.Lock()
	if prev, exists := s.deferred[scheduleID]; exists {
		prev.cancel()
	}
	s.deferred[scheduleID] = &deferredJob{info: info, cancel: cancel}
	s.mu.Unlock()

	s.logger.Info("检测到停服维护，已自动延后定时任务并在维护结束后补跑",
		"scheduleId", scheduleID, "maintenance", win.Title, "resumeAt", info.ResumeAt)

	go func() {
		defer cancel()
		ok := s.delay(deferCtx, wait)
		s.mu.Lock()
		if cur, exists := s.deferred[scheduleID]; exists && cur.info.DeferredAt == info.DeferredAt {
			delete(s.deferred, scheduleID)
		}
		s.mu.Unlock()
		if !ok || deferCtx.Err() != nil {
			return
		}
		s.triggerTaskFlow(taskFlow, scheduleID)
	}()
	return true
}

func (s *Service) SetupAutoUpdate(cfg map[string]any, clientType string) SetupAutoUpdateResult {
	if cfg == nil {
		cfg = map[string]any{}
	}
	s.stopScheduleJobs(AutoUpdateScheduleID)
	clock := stringField(cfg, "time")
	if !jsval.Truthy(cfg["enabled"]) || clock == "" {
		return SetupAutoUpdateResult{Message: "自动更新未启用"}
	}
	h, m, ok := ParseClock(clock)
	if !ok {
		return SetupAutoUpdateResult{Message: "时间格式错误"}
	}
	job := s.newDailyJob(clock, gameLocation(clientType), h, m, func() { s.triggerAutoUpdate(cfg) })
	s.mu.Lock()
	s.schedules[AutoUpdateScheduleID] = []*dailyJob{job}
	s.mu.Unlock()
	s.logger.Info("自动更新已设置", "time", clock)
	return SetupAutoUpdateResult{Success: true, Message: fmt.Sprintf("自动更新已设置，每天 %s 执行", clock), Config: cfg}
}

func (s *Service) triggerAutoUpdate(cfg map[string]any) {
	if s.baseCtx.Err() != nil {
		return
	}
	if s.options.AutoUpdater == nil {
		s.logger.Warn("自动更新触发，但未配置 AutoUpdater")
		return
	}
	if err := s.options.AutoUpdater.Run(s.baseCtx, cfg); err != nil {
		s.logger.Error("自动更新失败", "error", err.Error())
	}
}

func (s *Service) AutoUpdateStatus() AutoUpdateStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	if jobs := s.schedules[AutoUpdateScheduleID]; len(jobs) > 0 {
		t := jobs[0].time
		return AutoUpdateStatus{Enabled: true, Time: &t}
	}
	return AutoUpdateStatus{}
}

func (s *Service) RestoreFromConfig() RestoreSummary {
	var summary RestoreSummary
	if cfg, err := s.options.ConfigSource.Load("automation-tasks"); err != nil {
		summary.Schedule.Error = err.Error()
		s.logger.Error("运行时配置加载异常", "configType", "automation-tasks", "error", err.Error())
	} else if cfg != nil {
		summary.Schedule = s.restoreAutomation(cfg)
	}
	if cfg, err := s.options.ConfigSource.Load("auto-update"); err != nil {
		summary.AutoUpdate.Error = err.Error()
		s.logger.Error("运行时配置加载异常", "configType", "auto-update", "error", err.Error())
	} else if cfg != nil {
		summary.AutoUpdate = s.restoreAutoUpdate(cfg)
	}
	return summary
}

func (s *Service) RestoreFromMaps(automationCfg, autoUpdateCfg map[string]any) RestoreSummary {
	var summary RestoreSummary
	if automationCfg != nil {
		summary.Schedule = s.restoreAutomation(automationCfg)
	}
	if autoUpdateCfg != nil {
		summary.AutoUpdate = s.restoreAutoUpdate(autoUpdateCfg)
	}
	return summary
}

func (s *Service) restoreAutomation(cfg map[string]any) RestoreEntry {
	schedule := mapField(cfg, "schedule")
	if !jsval.Truthy(schedule["enabled"]) {
		return RestoreEntry{}
	}
	taskFlow := cfg["taskFlow"]
	if !taskFlowIsArray(taskFlow) {
		taskFlow = []any{}
	}
	ct := firstNonEmptyString(cfg["clientType"], schedule["clientType"], s.connectionDefaults().ClientType)
	res := s.RegisterScheduleForClient("default", stringList(schedule["times"]), taskFlow, ct)
	if !res.Success {
		s.logger.Warn("默认定时任务恢复失败", "message", res.Message)
	}
	return RestoreEntry{Restored: res.Success, Message: res.Message}
}

func (s *Service) restoreAutoUpdate(cfg map[string]any) RestoreEntry {
	if !jsval.Truthy(cfg["enabled"]) {
		return RestoreEntry{}
	}
	res := s.SetupAutoUpdate(cfg, firstNonEmptyString(cfg["clientType"]))
	if !res.Success {
		s.logger.Warn("自动更新任务恢复失败", "message", res.Message)
	}
	return RestoreEntry{Restored: res.Success, Message: res.Message}
}

func (s *Service) ExecutionStatus() ExecutionStatus           { return s.executionStatus(false) }
func (s *Service) ExecutionStatusWithResult() ExecutionStatus { return s.executionStatus(true) }

func (s *Service) executionStatus(includeResult bool) ExecutionStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	cloneStr := func(p *string) *string {
		if p == nil {
			return nil
		}
		v := *p
		return &v
	}
	st := ExecutionStatus{
		IsRunning: s.status.isRunning, ScheduleID: cloneStr(s.status.scheduleID),
		CurrentStep: s.status.currentStep, TotalSteps: s.status.totalSteps,
		CurrentTask: cloneStr(s.status.currentTask), CurrentTaskID: cloneStr(s.status.currentTaskID),
		Message: s.status.message, ShouldStop: s.status.shouldStop,
		HasLastResult: s.status.lastResult != nil, LastResultRevision: s.status.lastResultRevision,
		HasLiveResult: s.status.liveResult != nil, LiveResultRevision: s.status.liveResultRevision,
	}
	if s.status.startTime != nil {
		v := *s.status.startTime
		st.StartTime = &v
	}
	if includeResult {
		st.LastResult = s.status.lastResult
		st.LiveResult = s.status.liveResult
	}
	return st
}

func (s *Service) Stop(ctx context.Context) bool {
	s.mu.Lock()
	if !s.status.isRunning {
		s.mu.Unlock()
		return false
	}
	s.status.shouldStop, s.status.message = true, "正在终止任务流程"
	cancel := s.activeCancel
	s.mu.Unlock()
	s.logger.Warn("设置停止标志，正在终止任务流程")
	if cancel != nil {
		cancel()
	}
	if s.executor != nil {
		if err := s.executor.Stop(ctx); err != nil {
			s.logger.Error("停止 MAA 任务失败", "error", err.Error())
		}
	}
	return true
}

func (s *Service) Close() {
	s.mu.Lock()
	var allJobs []*dailyJob
	for _, jobs := range s.schedules {
		allJobs = append(allJobs, jobs...)
	}
	s.schedules = map[string][]*dailyJob{}
	running := s.status.isRunning
	if running {
		s.status.shouldStop, s.status.message = true, "正在终止任务流程"
	}
	activeCancel := s.activeCancel
	s.mu.Unlock()
	for _, j := range allJobs {
		j.stop()
	}
	if s.baseCancel != nil {
		s.baseCancel()
	}
	if running {
		if activeCancel != nil {
			activeCancel()
		}
		if s.executor != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_ = s.executor.Stop(ctx)
			cancel()
		}
	}
}

// --- Flow Execution ---

type flowExecution struct {
	startupFailed                           bool
	successCount, failedCount, skippedCount int
	scheduleID                              string
	errors                                  []TaskErrorEntry
	summaries                               []TaskSummary
	reports                                 []FightReportResult
	actions                                 []TaskActionResult
	warnings                                []string
	taskResults                             []ScheduleTaskResult
	activeIndex, lastSuccess, lastFailed    int
}

func newFlowExecution(scheduleID string) *flowExecution {
	return &flowExecution{
		scheduleID: scheduleID, errors: []TaskErrorEntry{}, summaries: []TaskSummary{},
		reports: []FightReportResult{}, actions: []TaskActionResult{}, warnings: []string{},
		taskResults: []ScheduleTaskResult{}, activeIndex: -1,
	}
}

func (e *flowExecution) recordError(task string, err error) {
	e.failedCount++
	e.errors = append(e.errors, TaskErrorEntry{Task: task, Error: err.Error()})
}

func (e *flowExecution) addFightAction(action TaskActionResult) {
	e.actions = append(e.actions, action)
	if action.Status == "failed" {
		e.errors = append(e.errors, TaskErrorEntry{Task: action.Task, Error: action.Message})
	}
}

func (e *flowExecution) countFightActions(start int) {
	failed, succeeded := false, false
	for _, a := range e.actions[start:] {
		if a.Status == "failed" {
			failed = true
		} else if a.Status == "success" {
			succeeded = true
		}
	}
	switch {
	case failed:
		e.failedCount++
	case succeeded:
		e.successCount++
	default:
		e.skippedCount++
	}
}

func (e *flowExecution) finalizeActive(forcedState, now string) {
	if e.activeIndex < 0 {
		return
	}
	entry := &e.taskResults[e.activeIndex]
	state := forcedState
	if state == "" {
		switch {
		case e.failedCount-e.lastFailed > 0:
			state = "failed"
		case e.successCount-e.lastSuccess > 0:
			state = "success"
		default:
			state = "skipped"
		}
	}
	entry.State, entry.FinishedAt = state, now
	e.lastSuccess, e.lastFailed, e.activeIndex = e.successCount, e.failedCount, -1
}

func (e *flowExecution) snapshot(duration int64) *ExecutionSummary {
	summaries := make([]TaskSummary, len(e.summaries))
	for i, item := range e.summaries {
		item.DropItems = slices.Clone(item.DropItems)
		item.Recruits = slices.Clone(item.Recruits)
		summaries[i] = item
	}
	actions := make([]TaskActionResult, len(e.actions))
	for i, item := range e.actions {
		item.PreservedTags = slices.Clone(item.PreservedTags)
		item.ObservedFacilities = slices.Clone(item.ObservedFacilities)
		if item.ConfiguredFacilities != nil {
			cloned := slices.Clone(*item.ConfiguredFacilities)
			item.ConfiguredFacilities = &cloned
		}
		actions[i] = item
	}
	return &ExecutionSummary{
		SuccessCount: e.successCount,
		FailedCount:  e.failedCount,
		SkippedCount: e.skippedCount,
		DurationMS:   duration,
		Summaries:    summaries,
		Reports:      slices.Clone(e.reports),
		Actions:      actions,
		TaskResults:  slices.Clone(e.taskResults),
		Errors:       slices.Clone(e.errors),
		Warnings:     slices.Clone(e.warnings),
	}
}

func EnabledTaskCount(taskFlow any) int {
	tasks, ok := taskFlowSlice(taskFlow)
	if !ok {
		return 0
	}
	count := 0
	for _, t := range tasks {
		if jsval.Truthy(t["enabled"]) {
			count++
		}
	}
	return count
}

func (s *Service) StartDailyFlow(ctx context.Context, req DailyFlowRequest) DailyFlowResult {
	scheduleID := firstNonEmptyString(strings.TrimSpace(req.ScheduleID), "default")
	defaults := s.connectionDefaults()
	if req.DryRun {
		plan := BuildScheduledTaskFlowPlan(req.TaskFlow, defaults)
		if !plan.Success {
			return DailyFlowResult{Message: plan.Message, ScheduleID: scheduleID}
		}
		return DailyFlowResult{Success: true, Message: "Dry run only", ScheduleID: scheduleID, DryRun: true, TotalSteps: plan.TotalSteps, Plan: plan.Steps}
	}
	if v := ValidateScheduledTaskFlow(req.TaskFlow); !v.Success {
		return DailyFlowResult{Message: v.Message, ScheduleID: scheduleID}
	}
	tasks, _ := taskFlowSlice(req.TaskFlow)
	enabled := make([]map[string]any, 0, len(tasks))
	for _, t := range tasks {
		if jsval.Truthy(t["enabled"]) {
			enabled = append(enabled, t)
		}
	}
	totalSteps := len(enabled)
	startIndex := min(max(req.ResumeFrom, 0), totalSteps)

	s.mu.Lock()
	if s.status.isRunning {
		s.mu.Unlock()
		return DailyFlowResult{Message: "已有任务流程正在执行", Busy: true, ScheduleID: scheduleID}
	}
	runCtx, cancel := context.WithCancel(ctx)
	startMillis := s.nowMillis()
	initStep, initMsg := -1, "开始执行任务流程"
	if startIndex > 0 {
		initStep, initMsg = startIndex, "继续执行上次任务流程"
	}
	s.status = executionStatus{
		isRunning:          true,
		scheduleID:         &scheduleID,
		currentStep:        initStep,
		totalSteps:         totalSteps,
		message:            initMsg,
		startTime:          &startMillis,
		lastResult:         s.status.lastResult,
		lastResultRevision: s.status.lastResultRevision,
	}
	s.activeCancel = cancel
	s.activeRunID++
	runID := s.activeRunID
	s.mu.Unlock()
	defer func() {
		cancel()
		s.mu.Lock()
		if s.activeRunID == runID {
			s.activeCancel = nil
		}
		s.mu.Unlock()
	}()

	e := newFlowExecution(scheduleID)
	stopped := false
	hasFightStep := false
	for idx := startIndex; idx < len(enabled); idx++ {
		if taskCommandID(enabled[idx]) == "fight" {
			hasFightStep = true
			break
		}
	}
	moduleMissionsRan := false
	runAutoModuleMissions := func(stepIdx int) bool {
		if moduleMissionsRan || e.startupFailed || s.options.ModuleMissionRunner == nil {
			return false
		}
		moduleMissionsRan = true
		return s.executeAutoModuleMissions(runCtx, e, defaults, stepIdx, totalSteps, startMillis)
	}
	for i := startIndex; i < len(enabled); i++ {
		task := enabled[i]
		if s.stopRequested(runCtx) {
			stopped = true
			break
		}
		e.finalizeActive("", s.nowISO())
		name, id, cmdID := taskName(task), taskID(task), taskCommandID(task)
		if e.startupFailed && cmdID != "closedown" {
			e.skippedCount++
			e.actions = append(e.actions, TaskActionResult{Task: name, Action: cmdID, Status: "skipped", Message: "启动游戏失败，已跳过后续游戏任务"})
			ts := s.nowISO()
			e.taskResults = append(e.taskResults, ScheduleTaskResult{ID: id, Name: name, State: "running", StartedAt: ts})
			e.activeIndex = len(e.taskResults) - 1
			e.finalizeActive("skipped", ts)
			s.publishLiveSummary(e, startMillis)
			msg := fmt.Sprintf("已跳过: %s（启动游戏失败）", name)
			s.setCurrentTask(i, name, id, msg)
			s.emitProgress(i+1, totalSteps, name, id, msg, e.taskResults)
			continue
		}
		msg := fmt.Sprintf("正在执行: %s (%d/%d)", name, i+1, totalSteps)
		s.setCurrentTask(i, name, id, msg)
		e.taskResults = append(e.taskResults, ScheduleTaskResult{ID: id, Name: name, State: "running", StartedAt: s.nowISO()})
		e.activeIndex = len(e.taskResults) - 1
		s.emitProgress(i+1, totalSteps, name, id, msg, e.taskResults)

		var taskStopped bool
		switch cmdID {
		case "award", "recruit", "infrast", "mall":
			taskStopped = s.executeSimpleCommand(runCtx, e, task, defaults, cmdID)
		case "startup":
			var failed bool
			taskStopped, failed = s.executeStartup(runCtx, e, task, defaults)
			if failed {
				e.startupFailed = true
			} else if !taskStopped && !hasFightStep {
				e.finalizeActive("", s.nowISO())
				s.publishLiveSummary(e, startMillis)
				if runAutoModuleMissions(i) {
					taskStopped = true
				}
			}
		case "fight":
			if runAutoModuleMissions(i) {
				taskStopped = true
				break
			}
			taskStopped = s.executeFight(runCtx, e, task, defaults)
		default:
			taskStopped = s.executeGeneric(runCtx, e, task, defaults, cmdID)
		}
		if taskStopped {
			stopped = true
			s.markStopping()
			break
		}
		e.finalizeActive("", s.nowISO())
		s.publishLiveSummary(e, startMillis)
	}

	wasStopped := stopped || s.stopRequested(runCtx)
	forcedState := ""
	if wasStopped {
		forcedState = "stopped"
	}
	e.finalizeActive(forcedState, s.nowISO())
	duration := max(s.nowMillis()-startMillis, int64(0))
	reportFailures := 0
	for _, r := range e.reports {
		if r.Status == "failed" {
			reportFailures++
		}
	}
	skipSuffix := ""
	if e.skippedCount > 0 {
		skipSuffix = fmt.Sprintf("，%d 项任务跳过", e.skippedCount)
	}
	msg := "任务流程执行完成"
	switch {
	case wasStopped:
		msg = "任务流程已被用户终止"
	case reportFailures > 0:
		msg = fmt.Sprintf("任务流程执行完成，%d 项掉落汇报失败%s", reportFailures, skipSuffix)
	case e.failedCount > 0:
		msg = fmt.Sprintf("任务流程执行完成，%d 项任务失败%s", e.failedCount, skipSuffix)
	case e.skippedCount > 0:
		msg += skipSuffix
	}
	summary := e.snapshot(duration)
	curStep := totalSteps
	s.mu.Lock()
	if wasStopped {
		curStep = max(s.status.currentStep, -1)
	}
	s.status.isRunning, s.status.scheduleID, s.status.currentStep, s.status.currentTask, s.status.currentTaskID = false, nil, curStep, nil, nil
	s.status.message, s.status.shouldStop, s.status.lastResult = msg, false, summary
	s.status.lastResultRevision++
	s.status.liveResult, s.status.liveResultRevision = nil, 0
	s.mu.Unlock()
	s.persistSummary(summary)

	s.emitProgress(curStep, totalSteps, "", "", msg, e.taskResults)
	if !wasStopped && s.options.SmartStagesUpdater != nil {
		go func() {
			if err := s.options.SmartStagesUpdater.UpdateSmartTrainingStages(); err != nil {
				s.logger.Error("动态更新智能养成关卡失败", "scheduleId", scheduleID, "error", err.Error())
			}
		}()
	}
	if !wasStopped && s.options.CompletionNotifier != nil {
		go func() {
			if err := s.options.CompletionNotifier(context.Background(), scheduleID, summary); err != nil {
				s.logger.Error("发送任务完成通知失败", "scheduleId", scheduleID, "error", err.Error())
			}
		}()
	}
	return DailyFlowResult{Success: true, Stopped: wasStopped, Message: msg, Summary: summary, ScheduleID: scheduleID}
}

func (s *Service) stopRequested(ctx context.Context) bool {
	s.mu.Lock()
	shouldStop := s.status.shouldStop
	s.mu.Unlock()
	if ctx.Err() != nil || shouldStop {
		s.markStopping()
		return true
	}
	return false
}

func (s *Service) markStopping() {
	s.mu.Lock()
	if s.status.isRunning {
		s.status.message = "正在终止任务流程"
	}
	s.mu.Unlock()
}

func (s *Service) setCurrentTask(index int, name, id, message string) {
	s.mu.Lock()
	s.status.currentStep, s.status.currentTask, s.status.currentTaskID, s.status.message = index, &name, &id, message
	s.mu.Unlock()
}

func (s *Service) publishLiveSummary(e *flowExecution, startMillis int64) {
	snapshot := e.snapshot(max(s.nowMillis()-startMillis, int64(0)))
	s.mu.Lock()
	if s.status.isRunning {
		s.status.liveResult = snapshot
		s.status.liveResultRevision++
	}
	s.mu.Unlock()
}

func (s *Service) lastSummaryPath() string {
	if strings.TrimSpace(s.paths.DataDir) == "" {
		return ""
	}
	return filepath.Join(s.paths.DataDir, lastExecutionSummaryFile)
}

func (s *Service) loadPersistedSummary() *ExecutionSummary {
	path := s.lastSummaryPath()
	if path == "" {
		return nil
	}
	loaded, err := jsonstore.ReadTyped[*ExecutionSummary](path, nil)
	if err != nil {
		s.logger.Warn("加载最近执行记录失败", "path", path, "error", err.Error())
		return nil
	}
	if loaded == nil {
		return nil
	}
	if loaded.Summaries == nil {
		loaded.Summaries = []TaskSummary{}
	}
	if loaded.Reports == nil {
		loaded.Reports = []FightReportResult{}
	}
	if loaded.Actions == nil {
		loaded.Actions = []TaskActionResult{}
	}
	if loaded.TaskResults == nil {
		loaded.TaskResults = []ScheduleTaskResult{}
	}
	if loaded.Errors == nil {
		loaded.Errors = []TaskErrorEntry{}
	}
	if loaded.Warnings == nil {
		loaded.Warnings = []string{}
	}
	if loaded.SuccessCount == 0 && loaded.FailedCount == 0 && loaded.SkippedCount == 0 &&
		len(loaded.Summaries) == 0 && len(loaded.Actions) == 0 && len(loaded.TaskResults) == 0 && len(loaded.Errors) == 0 {
		return nil
	}
	return loaded
}

func (s *Service) persistSummary(summary *ExecutionSummary) {
	path := s.lastSummaryPath()
	if path == "" || summary == nil {
		return
	}
	if err := jsonstore.Write(path, summary, false); err != nil {
		s.logger.Warn("保存最近执行记录失败", "path", path, "error", err.Error())
	}
}

func (s *Service) emitProgress(cur, total int, name, id, msg string, results []ScheduleTaskResult) {
	if s.options.OnProgress == nil {
		return
	}
	p := map[string]any{"currentStep": cur, "totalSteps": total, "message": msg, "updatedAt": s.nowISO(), "currentTask": nil, "currentTaskId": nil}
	if name != "" {
		p["currentTask"] = name
	}
	if id != "" {
		p["currentTaskId"] = id
	}
	s.options.OnProgress(p, slices.Clone(results))
}

func (s *Service) runSpec(ctx context.Context, spec CommandSpec, task map[string]any) (string, string, error) {
	if s.executor == nil {
		return "", "", apperrors.New("SCHEDULER_EXECUTOR_MISSING", "任务执行器未配置")
	}
	if spec.TaskConfig != nil {
		if _, ok := spec.TaskConfig["address"]; !ok {
			if addr := s.connectionDefaults().Address; addr != "" {
				spec.TaskConfig["address"] = addr
			}
		}
	}
	var res domainrun.DTO
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			if s.stopRequested(ctx) || !s.delay(ctx, time.Duration(attempt)*transientRetryDelay) {
				break
			}
		}
		if spec.TaskConfig != nil {
			res, err = s.executor.RunTask(ctx, spec.TaskConfig, true)
		} else {
			res, err = s.executor.RunCommand(ctx, spec.Command, spec.Args, taskName(task), stringField(task, "taskType"), true)
		}
		if err == nil || !apperrors.IsTransientMAAUpdateFailure(err) || s.stopRequested(ctx) {
			break
		}
	}
	if err != nil {
		out, errOut := errorOutput(err)
		return out, errOut, err
	}
	out, errOut := resultOutput(res)
	return out, errOut, nil
}

func (s *Service) executeSimpleCommand(ctx context.Context, e *flowExecution, task map[string]any, defaults ConnectionDefaults, kind string) bool {
	name, params := taskName(task), taskParams(task)
	var skipReason string
	switch kind {
	case "infrast":
		if len(stringList(params["facility"])) == 0 {
			skipReason = "未选择任何基建设施，已跳过"
		}
	case "mall":
		if isFalse(params["visit_friends"]) && isFalse(params["shopping"]) && isFalse(params["credit_fight"]) {
			skipReason = "未启用好友访问、信用购物或信用作战，已跳过"
		}
	case "award":
		ct := firstNonEmptyString(params["clientType"], params["client_type"], defaults.ClientType)
		filteredTask, filteredParams, skippedStores := s.applyMonthlyAwardSkip(task, params, ct)
		task, params = filteredTask, filteredParams
		enabled := false
		for _, k := range awardItemKeys {
			if boolField(params, k) {
				enabled = true
				break
			}
		}
		if !enabled {
			if len(skippedStores) > 0 {
				skipReason = "当月凭证交易所兑换已全部完成，已跳过"
			} else {
				skipReason = "未启用任何领取项目，已跳过"
			}
		}
	}
	makeAction := func(status, msg string) TaskActionResult {
		a := TaskActionResult{Task: name, Action: kind, Status: status, Message: msg}
		if kind == "infrast" {
			facs := uniqueNonEmpty(stringList(params["facility"]))
			a.ConfiguredFacilities = &facs
		}
		return a
	}
	if skipReason != "" {
		e.skippedCount++
		e.actions = append(e.actions, makeAction("skipped", skipReason))
		return false
	}
	failMsg := func(err error) string {
		prefix := map[string]string{"award": "领取奖励失败：", "recruit": "自动公招失败：", "infrast": "基建任务失败：", "mall": "信用收支失败："}[kind]
		return prefix + err.Error()
	}
	spec, err := BuildScheduledTaskCommand(task, defaults)
	if err != nil {
		e.recordError(name, err)
		e.actions = append(e.actions, makeAction("failed", failMsg(err)))
		return false
	}
	checkpoint := ""
	if s.options.TaskCallbacks != nil {
		checkpoint = s.options.TaskCallbacks.Checkpoint(ctx)
	}
	stdout, _, runErr := s.runSpec(ctx, spec, task)
	if runErr != nil {
		if s.stopRequested(ctx) {
			return true
		}
		e.recordError(name, runErr)
		action := makeAction("failed", failMsg(runErr))
		s.applySimpleTaskCallbacks(ctx, e, &action, kind, params, checkpoint, false, false)
		e.actions = append(e.actions, action)
		return false
	}
	sm := s.recordSummary(e, name, stdout)
	okMsg := map[string]string{
		"award": "领取奖励流程已完成", "recruit": "自动公招流程已完成",
		"infrast": fmt.Sprintf("基建流程已完成，按配置处理 %d 类设施", len(stringList(params["facility"]))),
		"mall":    "信用收支流程已完成",
	}[kind]
	action := makeAction("success", okMsg)
	s.applySimpleTaskCallbacks(ctx, e, &action, kind, params, checkpoint, true, sm == nil)
	e.successCount++
	e.actions = append(e.actions, action)
	const warmStepDelay = 300 * time.Millisecond
	return !s.delay(ctx, warmStepDelay)
}

func (s *Service) applySimpleTaskCallbacks(ctx context.Context, e *flowExecution, action *TaskActionResult, kind string, params map[string]any, checkpoint string, overrideMsg, backfillSummary bool) {
	if s.options.TaskCallbacks == nil || checkpoint == "" {
		return
	}
	logText := s.options.TaskCallbacks.Log(ctx, checkpoint)
	if logText == "" {
		return
	}
	switch kind {
	case "award":
		ct := firstNonEmptyString(params["clientType"], params["client_type"], s.connectionDefaults().ClientType)
		if completed := s.recordMonthlyAwardCompletions(logText, ct); len(completed) > 0 && overrideMsg {
			action.Message = "领取奖励已完成（本月已完成兑换：" + strings.Join(completed, "、") + "）"
		}
	case "recruit":
		sm := maaresults.SummarizeRecruitCallbacks(logText, stringListParam(params, "preserve_tags"))
		if !sm.Observed {
			return
		}
		action.StartedCount, action.CollectedCount, action.ExpeditedCount, action.RefreshCount, action.HighestLevel, action.PreservedTags =
			sm.StartedCount, sm.CollectedCount, sm.ExpeditedCount, sm.RefreshCount, sm.HighestLevel, sm.PreservedTags
		if overrideMsg {
			var p []string
			if sm.StartedCount > 0 {
				p = append(p, fmt.Sprintf("开始 %d 次招募", sm.StartedCount))
			}
			if sm.CollectedCount > 0 {
				p = append(p, fmt.Sprintf("收取 %d 次结果", sm.CollectedCount))
			}
			if sm.ExpeditedCount > 0 {
				p = append(p, fmt.Sprintf("加急 %d 次", sm.ExpeditedCount))
			}
			if sm.RefreshCount > 0 {
				p = append(p, fmt.Sprintf("刷新 %d 次", sm.RefreshCount))
			}
			if sm.HighestLevel > 0 {
				p = append(p, fmt.Sprintf("最高 %d 星组合", sm.HighestLevel))
			}
			switch {
			case len(p) > 0:
				action.Message = "公招处理完成：" + strings.Join(p, "；")
			case len(sm.PreservedTags) > 0:
				action.Message = "发现保留标签 " + strings.Join(sm.PreservedTags, "、") + "，已保留该槽位"
			case sm.NoPermit:
				action.Message = "招聘许可不足，未开始新的公招"
			default:
				action.Message = "自动公招流程已完成"
			}
		}
		if backfillSummary && e != nil && (sm.HighestLevel > 0 || len(sm.PreservedTags) > 0 || sm.StartedCount > 0 || sm.RefreshCount > 0) {
			ts := TaskSummary{Task: action.Task}
			if sm.StartedCount > 0 {
				v := sm.StartedCount
				ts.RecruitCount = &v
			}
			if sm.RefreshCount > 0 {
				v := sm.RefreshCount
				ts.RefreshCount = &v
			}
			if sm.HighestLevel > 0 || len(sm.PreservedTags) > 0 {
				tags := any(sm.PreservedTags)
				if len(sm.PreservedTags) == 0 {
					tags = nil
				}
				ts.Recruits = []RecruitSummary{{Stars: sm.HighestLevel, Tags: tags}}
			}
			e.summaries = append(e.summaries, ts)
		}
	case "infrast":
		sm := maaresults.SummarizeInfrastCallbacks(logText)
		if !sm.Observed {
			return
		}
		action.ObservedFacilities, action.RewardCollected, action.RotationApplied, action.DroneUsed = sm.ObservedFacilities, sm.RewardCollected, sm.RotationApplied, sm.DroneUsed
		action.CluesReceived, action.CluesSent, action.ClueExchange = sm.CluesReceived, sm.CluesSent, sm.ClueExchange
		action.TrainingContinued, action.TrainingCompleted, action.TrainingProcessing = sm.TrainingContinued, sm.TrainingCompleted, sm.TrainingProcessing
		if overrideMsg {
			var d []string
			if sm.RewardCollected {
				d = append(d, "已收取产物")
			}
			if sm.RotationApplied {
				d = append(d, "已执行换班")
			}
			if sm.DroneUsed {
				d = append(d, "已使用无人机")
			}
			if sm.CluesReceived > 0 {
				d = append(d, fmt.Sprintf("收取 %d 次线索", sm.CluesReceived))
			}
			if sm.CluesSent > 0 {
				d = append(d, fmt.Sprintf("赠送 %d 次线索", sm.CluesSent))
			}
			if sm.ClueExchange {
				d = append(d, "已处理线索交流")
			}
			switch {
			case sm.TrainingContinued:
				d = append(d, "已继续专精训练")
			case sm.TrainingCompleted:
				d = append(d, "专精训练已完成")
			case sm.TrainingProcessing:
				d = append(d, "专精训练进行中")
			}
			if len(d) > 0 {
				action.Message = "基建流程完成：" + strings.Join(d, "；")
			} else if action.ConfiguredFacilities != nil && len(*action.ConfiguredFacilities) > 0 {
				action.Message = fmt.Sprintf("基建流程已完成，按配置处理 %d 类设施", len(*action.ConfiguredFacilities))
			} else {
				action.Message = "基建流程已完成"
			}
		}
		if backfillSummary && e != nil && len(sm.ObservedFacilities) > 0 {
			e.summaries = append(e.summaries, TaskSummary{
				Task:    action.Task,
				Infrast: strings.Join(sm.ObservedFacilities, ", "),
			})
		}
	case "mall":
		sm := maaresults.SummarizeMallCallbacks(logText)
		if !sm.Observed {
			return
		}
		action.VisitedCount, action.CreditCollected, action.PurchasedCount, action.NoMoney, action.VisitLimited, action.NoFriends =
			sm.VisitedCount, sm.CreditCollected, sm.PurchasedCount, sm.NoMoney, sm.VisitLimited, sm.NoFriends
		if overrideMsg {
			var d []string
			if sm.VisitedCount > 0 {
				d = append(d, fmt.Sprintf("访问 %d 位好友", sm.VisitedCount))
			}
			if sm.CreditCollected {
				d = append(d, "已领取信用")
			}
			if sm.PurchasedCount > 0 {
				d = append(d, fmt.Sprintf("购买 %d 件商品", sm.PurchasedCount))
			}
			if sm.NoMoney {
				d = append(d, "信用不足")
			}
			if sm.VisitLimited {
				d = append(d, "好友访问已达上限")
			}
			if sm.NoFriends {
				d = append(d, "暂无可访问好友")
			}
			if len(d) > 0 {
				action.Message = "信用收支完成：" + strings.Join(d, "；")
			} else {
				action.Message = "信用收支流程已完成"
			}
		}
	}
}

func (s *Service) executeStartup(ctx context.Context, e *flowExecution, task map[string]any, defaults ConnectionDefaults) (bool, bool) {
	name, params := taskName(task), taskParams(task)
	launchGame := !isFalse(params["startGameEnabled"])
	maxRetries := 0
	if launchGame {
		maxRetries = 2
	}
	spec, err := BuildScheduledTaskCommand(task, defaults)
	if err != nil {
		e.recordError(name, err)
		e.actions = append(e.actions, TaskActionResult{Task: name, Action: "startup", Status: "failed", Message: err.Error()})
		return false, true
	}
	ct := firstNonEmptyString(params["clientType"], defaults.ClientType, DefaultClientType)
	if s.options.DeviceProbe != nil {
		if err := s.options.DeviceProbe.TestConnection(ctx, defaults.ADBPath, defaults.Address); err != nil {
			e.recordError(name, err)
			e.actions = append(e.actions, TaskActionResult{Task: name, Action: "startup", Status: "failed", Message: "模拟器连接失败：" + err.Error()})
			return false, true
		}
	}
	var lastErr error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		if s.stopRequested(ctx) {
			return true, false
		}
		if attempt > 0 && !s.delay(ctx, 3*time.Second) {
			return true, false
		}
		if !launchGame && s.options.DeviceProbe != nil {
			if running, fg, err := s.options.DeviceProbe.GameForeground(ctx, defaults.ADBPath, defaults.Address, ct); err != nil || !running {
				lastErr = fmt.Errorf("启动游戏客户端未勾选，且游戏未在前台运行（当前应用：%s）", firstNonEmptyString(fg, "未知"))
				continue
			}
		}
		if _, _, runErr := s.runSpec(ctx, spec, task); runErr == nil {
			if s.options.DeviceProbe != nil {
				if running, fg, err := s.options.DeviceProbe.GameForeground(ctx, defaults.ADBPath, defaults.Address, ct); err != nil || !running {
					lastErr = fmt.Errorf("游戏未在前台，当前应用：%s", firstNonEmptyString(fg, "未知"))
					continue
				}
				if err := s.options.DeviceProbe.CaptureScreen(ctx, defaults.ADBPath, defaults.Address); err != nil {
					lastErr = fmt.Errorf("游戏截图校验失败：%w", err)
					continue
				}
			}
			acc := stringField(params, "accountName")
			msg := "仅建立 MAA 连接，游戏已在前台运行"
			switch {
			case launchGame && acc != "":
				msg = fmt.Sprintf("游戏已启动，账号 %s 已匹配", acc)
			case launchGame:
				msg = "游戏已启动并进入前台"
			case acc != "":
				msg = fmt.Sprintf("游戏已在前台，账号 %s 已匹配", acc)
			}
			e.successCount++
			e.actions = append(e.actions, TaskActionResult{Task: name, Action: "startup", Status: "success", Message: msg})
			return false, false
		} else {
			if s.stopRequested(ctx) {
				return true, false
			}
			lastErr = runErr
			if attempt >= 1 && apperrors.IsTransientMAAUpdateFailure(runErr) {
				// runSpec already retried transient maa-cli network failures; avoid multiplying retries beyond 2 outer rounds.
				break
			}
		}
	}
	if lastErr == nil {
		lastErr = apperrors.New("SCHEDULER_STARTUP_FAILED", "启动游戏失败")
	}
	e.recordError(name, lastErr)
	e.actions = append(e.actions, TaskActionResult{Task: name, Action: "startup", Status: "failed", Message: lastErr.Error()})
	return false, true
}

func (s *Service) executeGeneric(ctx context.Context, e *flowExecution, task map[string]any, defaults ConnectionDefaults, commandID string) bool {
	name := taskName(task)
	if commandID == "closedown" && !e.startupFailed {
		params := taskParams(task)
		if boolField(params, "recognizeDepotBeforeClose") && s.options.DepotRecognizer != nil {
			tc := map[string]any{"name": "仓库识别", "type": "Depot", "params": map[string]any{"enable": true}}
			if defaults.ClientType != "" {
				tc["client_type"] = defaults.ClientType
			}
			if _, err := s.executor.RunTask(ctx, tc, true); err == nil {
				_ = s.options.DepotRecognizer.RecognizeDepot(ctx)
			}
			if s.stopRequested(ctx) {
				return true
			}
		}
		if boolField(params, "recognizeOperBoxBeforeClose") && s.options.OperBoxRecognizer != nil {
			tc := map[string]any{"name": "干员识别", "type": "OperBox", "params": map[string]any{"enable": true}}
			if defaults.ClientType != "" {
				tc["client_type"] = defaults.ClientType
			}
			if _, err := s.executor.RunTask(ctx, tc, true); err == nil {
				_ = s.options.OperBoxRecognizer.RecognizeOperBox(ctx)
			}
			if s.stopRequested(ctx) {
				return true
			}
		}
	}
	spec, err := BuildScheduledTaskCommand(task, defaults)
	if err != nil {
		e.recordError(name, err)
		if commandID == "closedown" {
			e.actions = append(e.actions, TaskActionResult{Task: name, Action: "closedown", Status: "failed", Message: "关闭游戏失败：" + err.Error()})
		}
		return false
	}
	stdout, _, runErr := s.runSpec(ctx, spec, task)
	if s.stopRequested(ctx) {
		return true
	}
	if runErr != nil {
		if commandID == "closedown" {
			e.actions = append(e.actions, TaskActionResult{Task: name, Action: "closedown", Status: "failed", Message: "关闭游戏失败：" + runErr.Error()})
		}
		e.recordError(name, runErr)
		return false
	}
	if commandID == "closedown" {
		e.actions = append(e.actions, TaskActionResult{Task: name, Action: "closedown", Status: "success", Message: "游戏客户端已关闭"})
	}
	e.successCount++
	s.recordSummary(e, name, stdout)
	d := 300 * time.Millisecond
	if commandID == "closedown" {
		d = 500 * time.Millisecond
	}
	return !s.delay(ctx, d)
}

func (s *Service) executeFight(ctx context.Context, e *flowExecution, task map[string]any, defaults ConnectionDefaults) bool {
	params := copyMap(taskParams(task))
	ct := firstNonEmptyString(params["clientType"], params["client_type"], defaults.ClientType)
	taskChanged := false
	if s.options.ResolveStage != nil {
		if st, ok := params["stage"].(string); ok {
			params["stage"] = s.options.ResolveStage(st, ct)
		}
		if stages, ok := params["stages"].([]any); ok {
			resolved := make([]any, 0, len(stages))
			for _, raw := range stages {
				switch t := raw.(type) {
				case string:
					resolved = append(resolved, s.options.ResolveStage(t, ct))
				case map[string]any:
					it := copyMap(t)
					if st, ok := it["stage"].(string); ok {
						it["stage"] = s.options.ResolveStage(st, ct)
					}
					resolved = append(resolved, it)
				default:
					resolved = append(resolved, raw)
				}
			}
			params["stages"] = resolved
		}
		taskChanged = true
	}
	if boolField(params, "useExpiringMedicineBeforeActivityEnd") && s.options.ActivityEndTime != nil {
		if endAt := s.options.ActivityEndTime(ctx, ct); endAt != nil {
			rem := endAt.Sub(s.now())
			if rem > 0 && rem <= activityEndMedicineHours {
				weekDays := daysUntilGameWeekEnd(s.now(), ct)
				curDays, _ := numberField(params, "medicineExpireDays")
				if curDays == 0 {
					curDays, _ = numberField(params, "medicine_expire_days")
				}
				if float64(weekDays) > curDays {
					params["medicineExpireDays"] = weekDays
					params["medicine_expire_days"] = weekDays
					taskChanged = true
					s.logger.Info("当期活动剩余不足 48 小时，自动启用本周过期理智药",
						"clientType", ct, "remainingHours", int(rem.Hours()), "medicineExpireDays", weekDays)
				}
			}
		}
	}
	if taskChanged {
		task = copyMap(task)
		task["params"] = params
	}
	spec, err := BuildScheduledTaskCommand(task, defaults)
	if err != nil {
		name := taskName(task)
		e.recordError(name, err)
		e.actions = append(e.actions, buildFightAction(name, configuredFightStage(task), nil, "", err, ""))
		return false
	}
	name, start := taskName(task), len(e.actions)
	if spec.TaskConfig != nil || len(spec.Args) == 0 {
		stage := ""
		if spec.TaskConfig != nil {
			stage = configuredFightStage(task)
		}
		stopped, _, _, _ := s.runFightAttempt(ctx, e, task, spec, name, stage)
		if stopped {
			return true
		}
		e.countFightActions(start)
		const warmStepDelay = 300 * time.Millisecond
		return !s.delay(ctx, warmStepDelay)
	}
	entries := parseStageEntries(spec.Args[0])
	if len(entries) == 0 {
		stopped, _, _, _ := s.runFightAttempt(ctx, e, task, spec, name, "")
		if stopped {
			return true
		}
		e.countFightActions(start)
		const warmStepDelay = 300 * time.Millisecond
		return !s.delay(ctx, warmStepDelay)
	}

	allowsRefill := fightAllowsSanityRefill(task)
	sanityDepleted, stopped := false, false
	var remainingSanity float64
	hasRemainingSanity := false
	for i, entry := range entries {
		if s.stopRequested(ctx) {
			stopped = true
			break
		}
		display := fmt.Sprintf("%s (%s)", name, entry.Stage)
		if unresolvedHDStagePattern.MatchString(strings.TrimSpace(entry.Stage)) {
			e.addFightAction(buildFightAction(display, entry.Stage, nil, "", nil, "当前无开放活动"))
			continue
		}
		if !allowsRefill && hasRemainingSanity && s.options.StageCostLookup != nil && !annihilationPattern.MatchString(entry.Stage) {
			if cost := s.options.StageCostLookup(entry.Stage); cost > 0 && remainingSanity < cost {
				e.addFightAction(buildFightAction(display, entry.Stage, nil, "", nil, fmt.Sprintf("剩余理智不足（当前 %.0f，需要 %.0f）", remainingSanity, cost)))
				continue
			}
		}
		if sanityDepleted {
			affordableCheaperStage := !allowsRefill && hasRemainingSanity && s.options.StageCostLookup != nil &&
				!annihilationPattern.MatchString(entry.Stage) && func() bool {
				cost := s.options.StageCostLookup(entry.Stage)
				return cost > 0 && remainingSanity >= cost
			}()
			if !affordableCheaperStage {
				e.addFightAction(buildFightAction(display, entry.Stage, nil, "", nil, "理智已耗尽"))
				continue
			}
		}
		if s.options.StageOpenChecker != nil {
			if open, reason := s.options.StageOpenChecker.IsStageOpen(entry.Stage, s.connectionDefaults().ClientType); !open {
				e.addFightAction(buildFightAction(display, entry.Stage, nil, "", nil, firstNonEmptyString(reason, "关卡今日未开放")))
				continue
			}
		}
		rest := spec.Args[1:]
		args := []string{entry.Stage}
		if entry.Times != "" {
			if !slices.Contains(rest, "--times") {
				args = append(args, "--times", entry.Times)
			}
			timesVal, hasTimesVal := configuredNumber(entry.Times)
			for j := 0; j < len(rest); j++ {
				if rawVal, ok := strings.CutPrefix(rest[j], "--series="); ok {
					args = append(args, "--series="+clampSeriesForTimes(rawVal, timesVal, hasTimesVal))
					continue
				}
				if rest[j] == "--series" && j+1 < len(rest) {
					args = append(args, "--series", clampSeriesForTimes(rest[j+1], timesVal, hasTimesVal))
					j++
					continue
				}
				args = append(args, rest[j])
			}
		} else {
			args = append(args, rest...)
		}
		stageSpec := spec
		stageSpec.Args = args
		var depleted bool
		var rem float64
		var hasRem bool
		stopped, depleted, rem, hasRem = s.runFightAttempt(ctx, e, task, stageSpec, display, entry.Stage)
		if stopped {
			break
		}
		if hasRem {
			remainingSanity, hasRemainingSanity = rem, true
		}
		if depleted {
			sanityDepleted = true
		}
		if i < len(entries)-1 && !s.delay(ctx, 300*time.Millisecond) {
			stopped = true
			break
		}
	}
	e.countFightActions(start)
	if stopped {
		return true
	}
	const warmStepDelay = 300 * time.Millisecond
	return !s.delay(ctx, warmStepDelay)
}

func fightAllowsSanityRefill(task map[string]any) bool {
	params := taskParams(task)
	for _, k := range []string{"medicine", "expiringMedicine", "medicineExpireDays", "medicine_expire_days", "stone"} {
		if n, ok := numberField(params, k); ok && n > 0 {
			return true
		}
	}
	return false
}

func (s *Service) runFightAttempt(ctx context.Context, e *flowExecution, task map[string]any, spec CommandSpec, displayName, stage string) (stopped, depleted bool, remainingSanity float64, hasRemainingSanity bool) {
	checkpoint := ""
	if s.options.FightCallbacks != nil {
		checkpoint = s.options.FightCallbacks.Checkpoint(ctx)
	}
	stdout, stderr, runErr := s.runSpec(ctx, spec, task)
	if s.stopRequested(ctx) {
		return true, false, 0, false
	}
	var cbRes *FightCallbackResult
	if checkpoint != "" && s.options.FightCallbacks != nil {
		cbRes = s.options.FightCallbacks.Summary(ctx, checkpoint)
	}
	if cbRes != nil && cbRes.HasRemainingSanity {
		remainingSanity, hasRemainingSanity = cbRes.RemainingSanity, true
	}
	if runErr != nil {
		action := buildFightAction(displayName, stage, nil, stdout+stderr, runErr, "")
		e.addFightAction(action)
		return false, action.SanityDepleted, remainingSanity, hasRemainingSanity
	}
	e.reports = append(e.reports, GetFightReportResults(task, stage, stdout, stderr)...)
	summary := s.recordSummary(e, displayName, stdout)
	summary = s.mergeFightCallbacks(e, displayName, summary, cbRes)
	s.recordDrops(summary, e.scheduleID)
	s.recordSmartStageProgress(stage, summary)
	action := buildFightAction(displayName, stage, summary, stdout+stderr, nil, "")
	e.addFightAction(action)
	return false, action.SanityDepleted, remainingSanity, hasRemainingSanity
}

func (s *Service) recordSmartStageProgress(stage string, summary *TaskSummary) {
	if summary == nil || s.options.SmartStagesUpdater == nil {
		return
	}
	rec, ok := s.options.SmartStagesUpdater.(SmartStageProgressRecorder)
	if !ok {
		return
	}
	runs, err := strconv.Atoi(strings.TrimSpace(summary.Times))
	if err != nil || runs <= 0 {
		return
	}
	targetStage := firstNonEmptyString(stage, summary.Stage)
	if targetStage == "" {
		return
	}
	if err := rec.RecordSmartStageProgress(targetStage, runs); err != nil {
		s.logger.Warn("扣减智能养成关卡剩余次数失败", "stage", targetStage, "runs", runs, "error", err)
	}
}

func (s *Service) recordSummary(e *flowExecution, name, stdout string) *TaskSummary {
	if stdout == "" {
		return nil
	}
	sm := ParseTaskSummary(name, stdout)
	if sm != nil {
		e.summaries = append(e.summaries, *sm)
	}
	return sm
}

func (s *Service) mergeFightCallbacks(e *flowExecution, name string, summary *TaskSummary, res *FightCallbackResult) *TaskSummary {
	if res == nil {
		return summary
	}
	created := summary == nil
	if created {
		summary = &TaskSummary{Task: name}
	}
	if summary.Stage == "" && res.Stage != "" {
		summary.Stage = res.Stage
	}
	if len(res.Items) > 0 {
		summary.DropItems = slices.Clone(res.Items)
		parts := make([]string, 0, len(res.Items))
		for _, it := range res.Items {
			parts = append(parts, it.Name+" × "+strconv.FormatFloat(it.Count, 'f', -1, 64))
		}
		summary.Drops = strings.Join(parts, ", ")
	}
	if res.SanityUsed > 0 {
		summary.Sanity = res.SanityUsed
	}
	if res.Battles > 0 {
		summary.Times = strconv.Itoa(res.Battles)
	}
	if created && !summaryHasContent(summary) {
		return nil
	}
	if created {
		e.summaries = append(e.summaries, *summary)
	}
	return summary
}

func (s *Service) recordDrops(summary *TaskSummary, scheduleID string) {
	if summary == nil || summary.Stage == "" || s.options.DropRecorder == nil {
		return
	}
	times := 1.0
	if n, ok := configuredNumber(summary.Times); ok && n > 1 {
		times = n
	}
	items := make([]any, 0, len(summary.DropItems))
	for _, it := range summary.DropItems {
		items = append(items, map[string]any{"name": it.Name, "count": it.Count})
	}
	med, _ := configuredNumber(summary.Medicine)
	stone, _ := configuredNumber(summary.Stone)
	payload := map[string]any{
		"stage": summary.Stage, "times": times, "items": items,
		"sanity": math.Max(0, summary.Sanity), "medicine": math.Max(0, med), "stone": math.Max(0, stone),
	}
	if err := s.options.DropRecorder.RecordDrops(payload); err != nil {
		s.logger.Error("掉落记录保存失败", "scheduleId", scheduleID, "error", err.Error())
	}
}

func clampSeriesForTimes(rawSeries string, times float64, hasTimes bool) string {
	if !hasTimes || times < 1 {
		return rawSeries
	}
	seriesVal, ok := configuredNumber(rawSeries)
	if !ok || seriesVal <= 0 {
		// Keep -1 (disabled) and 0 (auto max series) untouched.
		return rawSeries
	}
	if seriesVal > times {
		return strconv.Itoa(int(times))
	}
	return rawSeries
}

func configuredFightStage(task map[string]any) string {
	params := taskParams(task)
	if stages, ok := params["stages"].([]any); ok && len(stages) > 0 {
		if st := stringField(jsval.Record(stages[0]), "stage"); st != "" {
			return st
		}
	}
	return stringField(params, "stage")
}

func parseStageEntries(input string) []NormalizedFightStage {
	var out []NormalizedFightStage
	for _, entry := range strings.Split(input, ",") {
		if entry = strings.TrimSpace(entry); entry == "" {
			continue
		}
		stage, rawTimes, hasTimes := strings.Cut(entry, ":")
		stage = strings.TrimSpace(stage)
		if stage == "" {
			continue
		}
		var times string
		var timesRaw any
		if hasTimes {
			times = strings.TrimSpace(rawTimes)
			timesRaw = times
		}
		out = append(out, NormalizedFightStage{Stage: stage, Times: times, TimesRaw: timesRaw})
	}
	return out
}

func stringList(v any) []string {
	switch t := v.(type) {
	case []string:
		return slices.Clone(t)
	case []any:
		out := make([]string, 0, len(t))
		for _, item := range t {
			if s, ok := item.(string); ok {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func uniqueNonEmpty(vals []string) []string {
	out, seen := make([]string, 0, len(vals)), map[string]bool{}
	for _, v := range vals {
		if v != "" && !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	return out
}

func (s *Service) executeAutoModuleMissions(ctx context.Context, e *flowExecution, defaults ConnectionDefaults, stepIdx, totalSteps int, startMillis int64) bool {
	if s.options.ModuleMissionRunner == nil {
		return false
	}
	outcomes, stopped := s.options.ModuleMissionRunner.RunPendingModuleMissions(ctx, defaults)
	if len(outcomes) == 0 {
		return stopped || s.stopRequested(ctx)
	}
	for _, out := range outcomes {
		name := firstNonEmptyString(out.TaskName, "模组解锁任务")
		action := TaskActionResult{
			Task:    name,
			Action:  "module_mission",
			Status:  firstNonEmptyString(out.Status, "success"),
			Message: out.Message,
			Stage:   out.Stage,
			Times:   float64(out.Times),
		}
		e.actions = append(e.actions, action)
		switch action.Status {
		case "success":
			e.successCount++
		case "failed":
			e.recordError(name, fmt.Errorf("%s", firstNonEmptyString(out.Error, out.Message, "模组解锁任务执行失败")))
		default:
			e.skippedCount++
		}
	}
	s.publishLiveSummary(e, startMillis)
	s.emitProgress(stepIdx+1, totalSteps, "模组解锁任务", "module-mission", "模组解锁任务处理完成", e.taskResults)
	return stopped || s.stopRequested(ctx)
}

func stringListParam(params map[string]any, key string) []string {
	var raw []string
	if s, ok := params[key].(string); ok {
		raw = strings.Split(s, ",")
	} else {
		raw = stringList(params[key])
	}
	out := make([]string, 0, len(raw))
	for _, v := range raw {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}
