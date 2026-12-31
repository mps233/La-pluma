package mastery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	defaultStepTimeout    = 900 * time.Second
	defaultLogMaxBytes    = 2 * 1024 * 1024
	callbackMarker        = "Assistant::append_callback | "
	defaultTickInterval   = 60 * time.Second
	transientRetryDelay   = 60 * time.Second
	maxTrainingProbeDefer = 25 * time.Hour
)

var versionPattern = regexp.MustCompile(`^\d+(?:\.\d+)+`)

type Executor interface {
	RunTask(ctx context.Context, taskConfig map[string]any, wait bool) (domainrun.DTO, error)
	Stop(ctx context.Context) error
}
type VersionProvider interface {
	MAAVersion(ctx context.Context) (string, string, error)
}
type LogCheckpoint struct {
	Path string
	Size int64
}
type LogReader interface {
	CreateCheckpoint(ctx context.Context) (*LogCheckpoint, error)
	ReadSince(ctx context.Context, checkpoint *LogCheckpoint, maxBytes int64) (string, error)
}
type GameStateProbe interface {
	GameRunning(ctx context.Context, clientType, profileID string) (bool, error)
}
type ExternalExecutionProbe interface {
	ExternalExecutionActive(ctx context.Context) bool
}
type Notifier interface {
	Notify(ctx context.Context, title, content, level string) error
}

type SkillMasteryProvider interface {
	SkillMasteryLevels() map[string]map[string]int
}

type ServiceOptions struct {
	Paths             config.Paths
	Logger            *slog.Logger
	Now               func() time.Time
	Material          *MaterialDatabase
	SkillMastery      SkillMasteryProvider
	Executor          Executor
	Versions          VersionProvider
	Logs              LogReader
	GameState         GameStateProbe
	ExternalExecution ExternalExecutionProbe
	Notifier          Notifier
	Training          TrainingProbe
	Farmer            MaterialFarmer
	Maintenance       MaintenanceGuard
	TickInterval      time.Duration
	StepTimeout       time.Duration
}

type Service struct {
	Data      *DataService
	Queue     *QueueService
	Run       *RunService
	Scheduler *SchedulerService
}

func NewService(o ServiceOptions) *Service {
	data := NewDataService(DataOptions{Paths: o.Paths, Logger: o.Logger, Now: o.Now, Material: o.Material, SkillMastery: o.SkillMastery})
	queue := NewQueueService(QueueOptions{Paths: o.Paths, Logger: o.Logger, Now: o.Now})
	runs := NewRunService(RunOptions{Executor: o.Executor, Versions: o.Versions, Logs: o.Logs, GameState: o.GameState, Logger: o.Logger, StepTimeout: o.StepTimeout})
	sched := NewSchedulerService(queue, runs, SchedulerOptions{Paths: o.Paths, Logger: o.Logger, Now: o.Now, TickInterval: o.TickInterval, ExternalExecution: o.ExternalExecution, Notifier: o.Notifier, Training: o.Training, SkillMastery: o.SkillMastery, Data: data, Farmer: o.Farmer, Maintenance: o.Maintenance})
	return &Service{Data: data, Queue: queue, Run: runs, Scheduler: sched}
}

// SyncFromSkland reconciles mastery queue state against fresh Skland skill
// levels and training-room availability, then triggers a tick if work is ready.
func (s *Service) SyncFromSkland(ctx context.Context) {
	if s == nil || s.Scheduler == nil {
		return
	}
	if changed := s.Scheduler.syncExternalState(ctx); changed {
		s.triggerTickIfRunning()
	}
}

func (s *Service) Preflight(ctx context.Context, clientType string) (PreflightResponse, error) {
	dp, err := s.Data.Preflight(clientType)
	if err != nil {
		return PreflightResponse{}, err
	}
	rt := s.Run.CheckRuntimeSupport(ctx)
	dp.Supported = dp.Supported && rt.Supported
	return PreflightResponse{MasteryDataPreflight: dp, Runtime: rt}, nil
}

func (s *Service) Catalog(o CatalogOptions) (MasteryCandidateList, error) {
	return s.Data.GetCandidates(o)
}
func (s *Service) OperatorDetail(id string, o OperatorDetailOptions) (MasteryOperatorDetail, error) {
	return s.Data.GetOperatorDetail(id, o)
}
func (s *Service) Status() (MasteryStatusResponse, error) {
	st, err := s.Queue.Status()
	if err != nil {
		return MasteryStatusResponse{}, err
	}
	return MasteryStatusResponse{
		MasteryQueueStatus: st,
		Scheduler:          s.Scheduler.Status(),
		AutoFarm:           s.Scheduler.AutoFarmStatus(st.Campaign.Settings.AutoFarmMaterials),
		SupportSwap:        s.Scheduler.SupportSwapStatus(st.Campaign.Settings),
	}, nil
}
func (s *Service) triggerTickIfRunning() {
	if s.Scheduler == nil || !s.Scheduler.Status().Running {
		return
	}
	if st, err := s.Queue.Status(); err == nil && st.Campaign.Status == CampaignRunning {
		go s.Scheduler.Tick(context.Background())
	}
}

func (s *Service) AddItems(in []AddItemInput, ctx CampaignContext) (AddItemsResult, error) {
	res, err := s.Queue.AddItems(in, s.Data, ctx)
	if err == nil {
		s.Scheduler.syncAutoFarm()
		s.triggerTickIfRunning()
	}
	return res, err
}
func (s *Service) UpdateItem(id string, p ItemPatch) (MasteryQueueItem, error) {
	item, err := s.Queue.UpdateItem(id, p)
	if err == nil {
		s.Scheduler.syncAutoFarm()
	}
	return item, err
}
func (s *Service) RemoveItem(id string) error {
	err := s.Queue.RemoveItem(id)
	if err == nil {
		s.Scheduler.syncAutoFarm()
	}
	return err
}
func (s *Service) Reorder(o []string) ([]MasteryQueueItem, error) {
	items, err := s.Queue.Reorder(o)
	if err == nil {
		s.Scheduler.syncAutoFarm()
	}
	return items, err
}
func (s *Service) UpdateSettings(p map[string]any) (QueueSettings, error) {
	st, err := s.Queue.UpdateSettings(p)
	if err == nil {
		s.Scheduler.syncAutoFarm()
		s.Scheduler.invalidateSupportSwapPlan()
		if st.HalfOffSwapEnabled {
			s.triggerTickIfRunning()
		}
	}
	return st, err
}
func (s *Service) PauseCampaign(r *string) (MasteryQueueStatus, error) {
	return s.Queue.PauseCampaign(r)
}
func (s *Service) RetryItem(id string) (MasteryQueueItem, error) {
	item, err := s.Queue.RetryItem(id)
	if err == nil {
		s.Scheduler.syncAutoFarm()
		s.triggerTickIfRunning()
	}
	return item, err
}
func (s *Service) RecoverOnStartup() error {
	err := s.Queue.RecoverOnStartup()
	if err == nil {
		s.Scheduler.syncAutoFarm()
	}
	return err
}
func (s *Service) StartScheduler(ctx context.Context) { s.Scheduler.Start(ctx) }
func (s *Service) StopScheduler()                     { s.Scheduler.Stop() }
func (s *Service) SchedulerStatus() SchedulerStatus   { return s.Scheduler.Status() }

func (s *Service) StartCampaign(ctx context.Context, cctx CampaignContext) (MasteryQueueStatus, error) {
	dp, err := s.Data.Preflight(derefString(cctx.ClientType))
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	rt := s.Run.CheckRuntimeSupport(ctx)
	if !dp.Supported || !rt.Supported {
		msg := nonEmptyStr(derefString(rt.Reason), derefString(dp.MasteryData.Error), "专精运行前检查未通过")
		return MasteryQueueStatus{}, apperrors.WithStatus("AGENT_MASTERY_UNSUPPORTED_VERSION", msg, http.StatusConflict, true, map[string]any{"dataPreflight": dp, "runtime": rt})
	}
	st, err := s.Queue.StartCampaign(cctx)
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	go s.Scheduler.Tick(context.Background())
	return st, nil
}

func (s *Service) ResumeCampaign() (MasteryQueueStatus, error) {
	st, err := s.Queue.ResumeCampaign()
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	go s.Scheduler.Tick(context.Background())
	return st, nil
}

func (s *Service) StopCampaign(ctx context.Context) (MasteryQueueStatus, error) {
	_ = s.Queue.MarkStopping()
	_ = s.Run.Stop(ctx)
	return s.Queue.StopCampaign()
}

// --- Run Service ---

type RunOptions struct {
	Executor    Executor
	Versions    VersionProvider
	Logs        LogReader
	GameState   GameStateProbe
	Logger      *slog.Logger
	StepTimeout time.Duration
}

type TaskBuildOptions struct{ StartGameEnabled, CloseDown, CloseDownAfter bool }
type StepOptions struct {
	StartGameEnabled bool
	CloseDownAfter   bool
	ProfileID        string
}

type RunService struct {
	executor    Executor
	versions    VersionProvider
	logs        LogReader
	gameState   GameStateProbe
	logger      *slog.Logger
	stepTimeout time.Duration
}

func NewRunService(o RunOptions) *RunService {
	s := &RunService{executor: o.Executor, versions: o.Versions, logs: o.Logs, gameState: o.GameState, logger: slog.Default(), stepTimeout: defaultStepTimeout}
	if o.Logger != nil {
		s.logger = o.Logger
	}
	if o.StepTimeout > 0 {
		s.stepTimeout = o.StepTimeout
	}
	return s
}

func ParseVersion(v string) []int {
	text := strings.TrimLeft(strings.TrimSpace(v), "vV")
	m := versionPattern.FindString(text)
	if m == "" {
		return nil
	}
	parts := strings.Split(m, ".")
	out := make([]int, 0, len(parts))
	for _, p := range parts {
		n, err := strconv.ParseInt(p, 10, 32)
		if err != nil {
			return nil
		}
		out = append(out, int(n))
	}
	return out
}

func CompareVersions(actual, minimum []int) int {
	if actual == nil {
		return -1
	}
	n := max(len(actual), len(minimum))
	for i := range n {
		l, r := 0, 0
		if i < len(actual) {
			l = actual[i]
		}
		if i < len(minimum) {
			r = minimum[i]
		}
		if l != r {
			return l - r
		}
	}
	return 0
}

func (s *RunService) CheckRuntimeSupport(ctx context.Context) RuntimeSupport {
	fail := func(msg string) RuntimeSupport {
		return RuntimeSupport{MinimumCLI: minimumCLIVersion, MinimumCore: minimumCoreVersion, Reason: &msg}
	}
	if s.versions == nil {
		return fail("无法读取 MAA 版本：未配置 MAA 版本读取器")
	}
	cli, core, err := s.versions.MAAVersion(ctx)
	if err != nil {
		return fail("无法读取 MAA 版本：" + errorMessage(err))
	}
	ok := CompareVersions(ParseVersion(core), ParseVersion(minimumCoreVersion)) >= 0
	var reason *string
	if !ok {
		msg := fmt.Sprintf("需要 MaaCore %s+，当前为 %s", minimumCoreVersion, nonEmptyStr(core, "未知"))
		reason = &msg
	}
	return RuntimeSupport{Supported: ok, CLI: cli, Core: core, MinimumCLI: minimumCLIVersion, MinimumCore: minimumCoreVersion, Reason: reason}
}

func maaOperatorName(item MasteryQueueItem) string {
	return nonEmptyStr(item.NameForMaa, item.OperatorName)
}

func BuildOperProgressTaskConfig(item MasteryQueueItem, stepTarget int, clientType string, o TaskBuildOptions) (map[string]any, error) {
	ct, err := normalizeClientType(clientType)
	if err != nil {
		return nil, err
	}
	sm := []int{0, 0, 0}
	if item.SkillIndex >= 1 && item.SkillIndex <= 3 {
		sm[item.SkillIndex-1] = stepTarget
	}
	tasks := make([]any, 0, 4)
	if o.CloseDown {
		tasks = append(tasks, map[string]any{"name": "关闭游戏", "type": "CloseDown", "params": map[string]any{"client_type": ct}})
	}
	tasks = append(tasks, map[string]any{"name": "启动游戏", "type": "StartUp", "params": map[string]any{"client_type": ct, "start_game_enabled": o.StartGameEnabled}})
	plan := map[string]any{"name": maaOperatorName(item), "skill_mastery": sm}
	if item.Role != nil && *item.Role != "" {
		plan["role"] = *item.Role
	}
	tasks = append(tasks, map[string]any{"name": fmt.Sprintf("专精 %s %s M%d", item.OperatorName, item.SkillName, stepTarget), "type": "OperProgress", "params": map[string]any{"plans": []any{plan}}})
	if o.CloseDownAfter {
		tasks = append(tasks, map[string]any{"name": "关闭游戏", "type": "CloseDown", "params": map[string]any{"client_type": ct}})
	}
	return map[string]any{"client_type": ct, "tasks": tasks}, nil
}

func ExtractResultDetail(logOutput string, item MasteryQueueItem) ResultDetail {
	var all, matching []map[string]any
	maaName := maaOperatorName(item)
	for _, line := range strings.Split(logOutput, "\n") {
		idx := strings.Index(line, callbackMarker)
		if idx == -1 {
			continue
		}
		rest := line[idx+len(callbackMarker):]
		jIdx := strings.IndexByte(rest, '{')
		if jIdx == -1 {
			continue
		}
		dec := json.NewDecoder(strings.NewReader(rest[jIdx:]))
		dec.UseNumber()
		var parsed any
		if dec.Decode(&parsed) != nil {
			continue
		}
		rec := jsval.Record(parsed)
		if rec["what"] != "OperProgressDetail" {
			continue
		}
		det := jsval.Record(rec["details"])
		all = append(all, det)
		if name, _ := det["name"].(string); name == "" || name == maaName {
			matching = append(matching, det)
		}
	}
	var chosen map[string]any
	if len(matching) > 0 {
		chosen = matching[len(matching)-1]
	} else if len(all) > 0 {
		chosen = all[len(all)-1]
	} else {
		return ResultDetail{ResultDetail: "Unknown"}
	}
	rd, ok := chosen["result_detail"].(string)
	if !ok {
		rd = "Unknown"
	}
	return ResultDetail{ResultDetail: rd, Result: optStr(chosen, "result"), SkillMastery: flexNumbers(chosen["skill_mastery"]), LogCheckpointPresent: true}
}

func (s *RunService) ExecuteStep(ctx context.Context, item MasteryQueueItem, clientType string, opts StepOptions) (StepOutcome, error) {
	if item.ConfirmedLevel >= item.TargetLevel {
		return StepOutcome{}, apperrors.WithStatus("AGENT_MASTERY_ALREADY_COMPLETED", "该专精目标已经完成", http.StatusConflict, false, map[string]any{"itemId": item.ID})
	}
	stepTarget := min(item.TargetLevel, item.ConfirmedLevel+1)
	sup := s.CheckRuntimeSupport(ctx)
	if !sup.Supported {
		return StepOutcome{}, apperrors.WithStatus("AGENT_MASTERY_UNSUPPORTED_VERSION", nonEmptyStr(derefString(sup.Reason), "当前 MAA 版本不支持专精任务"), http.StatusConflict, true, map[string]any{"cli": sup.CLI, "core": sup.Core, "minimumCli": sup.MinimumCLI, "minimumCore": sup.MinimumCore})
	}
	closeDown := false
	if opts.StartGameEnabled && s.gameState != nil {
		if running, err := s.gameState.GameRunning(ctx, clientType, nonEmptyStr(opts.ProfileID, "default")); err == nil {
			closeDown = running
		}
	}
	tc, err := BuildOperProgressTaskConfig(item, stepTarget, clientType, TaskBuildOptions{
		StartGameEnabled: opts.StartGameEnabled,
		CloseDown:        closeDown,
		CloseDownAfter:   opts.CloseDownAfter,
	})
	if err != nil {
		return StepOutcome{}, err
	}
	if s.executor == nil {
		return StepOutcome{}, apperrors.WithStatus("AGENT_MASTERY_EXECUTION_UNAVAILABLE", "专精执行器未配置", http.StatusServiceUnavailable, true, map[string]any{"itemId": item.ID})
	}
	var cp *LogCheckpoint
	if s.logs != nil {
		cp, _ = s.logs.CreateCheckpoint(ctx)
	}
	stepCtx, cancel := ctx, func() {}
	if s.stepTimeout > 0 {
		stepCtx, cancel = context.WithTimeout(ctx, s.stepTimeout)
	}
	defer cancel()
	dto, runErr := s.executor.RunTask(stepCtx, tc, true)
	timedOut := errors.Is(stepCtx.Err(), context.DeadlineExceeded)
	logText := ""
	if s.logs != nil && cp != nil {
		rCtx, rCancel := context.WithTimeout(context.Background(), 5*time.Second)
		logText, _ = s.logs.ReadSince(rCtx, cp, defaultLogMaxBytes)
		rCancel()
	}
	if logText == "" {
		var b strings.Builder
		collectText(&b, dto.Result)
		collectText(&b, dto.TaskResults)
		logText = b.String()
	}
	parsed := ExtractResultDetail(logText, item)
	outcome := StepOutcome{ResultDetail: parsed.ResultDetail, Result: parsed.Result, SkillMastery: parsed.SkillMastery, LogCheckpointPresent: parsed.LogCheckpointPresent}
	if outcome.ResultDetail == "RecognitionFailed" && strings.Contains(logText, "select_training_trainee | oper not found") {
		msg := "训练室选人未找到目标干员（该干员可能正在基建值班，被设施标签遮挡导致 MAA 无法识别；撤下基建后重试）"
		outcome.Message = &msg
	}
	if dto.RunID != "" {
		id := dto.RunID
		outcome.RunID = &id
	}
	if timedOut {
		sCtx, sCancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = s.executor.Stop(sCtx)
		sCancel()
		msg := "专精步骤超时，已停止 MAA 任务"
		if parsed.LogCheckpointPresent && isMasterySuccessDetail(parsed.ResultDetail) {
			outcome.Message = &msg
			return outcome, nil
		}
		return StepOutcome{}, apperrors.WithStatus("AGENT_MASTERY_STEP_TIMEOUT", msg, http.StatusConflict, true, map[string]any{"itemId": item.ID, "stepTarget": stepTarget, "timeoutMs": s.stepTimeout.Milliseconds()})
	}
	if runErr != nil {
		msg := errorMessage(runErr)
		var st interface{ Stopped() bool }
		canceledOrStopped := (errors.As(runErr, &st) && st.Stopped()) || errors.Is(ctx.Err(), context.Canceled)
		if parsed.LogCheckpointPresent && (!canceledOrStopped || isMasterySuccessDetail(parsed.ResultDetail)) {
			outcome.Message = &msg
			return outcome, nil
		}
		if appErr, ok := apperrors.As(runErr); ok && appErr.Code == "MAA_EXECUTION_BUSY" {
			return StepOutcome{}, apperrors.WithStatus("AGENT_MASTERY_EXECUTION_BUSY", "MAA 正在被其他任务使用，稍后重试", http.StatusConflict, true, map[string]any{"itemId": item.ID})
		}
		if canceledOrStopped {
			return StepOutcome{}, apperrors.WithStatus("AGENT_MASTERY_STOPPED", "专精步骤已停止，结果需要复核", http.StatusConflict, true, map[string]any{"itemId": item.ID, "runId": dto.RunID})
		}
		return StepOutcome{}, runErr
	}
	return outcome, nil
}

func isMasterySuccessDetail(detail string) bool {
	switch detail {
	case "AlreadySatisfied", "Completed", "PrerequisiteTraining":
		return true
	default:
		return false
	}
}

func (s *RunService) Stop(ctx context.Context) error {
	if s.executor == nil {
		return nil
	}
	return s.executor.Stop(ctx)
}

func collectText(b *strings.Builder, v any) {
	switch t := v.(type) {
	case string:
		b.WriteString(t)
		b.WriteByte('\n')
	case []any:
		for _, it := range t {
			collectText(b, it)
		}
	case map[string]any:
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			collectText(b, t[k])
		}
	}
}

// --- Scheduler Service ---

type SchedulerOptions struct {
	Paths             config.Paths
	Logger            *slog.Logger
	Now               func() time.Time
	TickInterval      time.Duration
	ExternalExecution ExternalExecutionProbe
	Notifier          Notifier
	Training          TrainingProbe
	SkillMastery      SkillMasteryProvider
	Data              *DataService
	Farmer            MaterialFarmer
	Maintenance       MaintenanceGuard
}

type SchedulerService struct {
	paths          config.Paths
	queue          *QueueService
	runs           *RunService
	data           *DataService
	farmer         MaterialFarmer
	maintenance    MaintenanceGuard
	logger         *slog.Logger
	now            func() time.Time
	tickInterval   time.Duration
	probe          ExternalExecutionProbe
	notifier       Notifier
	training       TrainingProbe
	skillMastery   SkillMasteryProvider
	mu             sync.Mutex
	cancel         context.CancelFunc
	running        bool
	tickInFlight   bool
	lastTickAt     *string
	lastTickErr    *string
	lastAutoFarm   *MaterialFarmSyncResult
	lastAutoFarmAt *string
	supportSwap    *SupportSwapStatus
	swappedSteps   map[string]bool
}

func NewSchedulerService(q *QueueService, r *RunService, o SchedulerOptions) *SchedulerService {
	s := &SchedulerService{
		paths: o.Paths, queue: q, runs: r, data: o.Data, farmer: o.Farmer, maintenance: o.Maintenance, logger: slog.Default(), now: func() time.Time { return time.Now().UTC() },
		tickInterval: defaultTickInterval, probe: o.ExternalExecution, notifier: o.Notifier, training: o.Training, skillMastery: o.SkillMastery,
		swappedSteps: map[string]bool{},
	}
	if o.Logger != nil {
		s.logger = o.Logger
	}
	if o.Now != nil {
		s.now = o.Now
	}
	if o.TickInterval > 0 {
		s.tickInterval = o.TickInterval
	}
	return s
}

func (s *SchedulerService) Start(ctx context.Context) {
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return
	}
	rCtx, cancel := context.WithCancel(ctx)
	s.cancel, s.running = cancel, true
	interval := s.tickInterval
	s.mu.Unlock()
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		s.Tick(rCtx)
		for {
			select {
			case <-rCtx.Done():
				return
			case <-t.C:
				s.Tick(rCtx)
			}
		}
	}()
}

func (s *SchedulerService) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	s.running = false
}

func (s *SchedulerService) Status() SchedulerStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return SchedulerStatus{Running: s.running, TickMS: s.tickInterval.Milliseconds(), LastTickAt: s.lastTickAt, LastTickError: s.lastTickErr, TickInFlight: s.tickInFlight}
}

func (s *SchedulerService) ResetForTests() {
	s.Stop()
	s.mu.Lock()
	s.tickInFlight, s.lastTickAt, s.lastTickErr = false, nil, nil
	s.mu.Unlock()
}

func (s *SchedulerService) Tick(ctx context.Context) {
	s.mu.Lock()
	if s.tickInFlight {
		s.mu.Unlock()
		return
	}
	now := formatISO(s.now())
	s.tickInFlight, s.lastTickAt = true, &now
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.tickInFlight = false
		s.mu.Unlock()
	}()
	if err := s.tick(ctx); err != nil {
		s.handleTickError(ctx, err)
	}
}

func (s *SchedulerService) AutoFarmStatus(enabled bool) *AutoFarmStatus {
	if s == nil || s.farmer == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := &AutoFarmStatus{
		Enabled:      enabled,
		SyncedStages: []MaterialFarmStage{},
		ClosedStages: []MaterialFarmStage{},
		Warnings:     []string{},
		UpdatedAt:    s.lastAutoFarmAt,
	}
	if s.lastAutoFarm != nil {
		out.SyncedStages = append(out.SyncedStages, s.lastAutoFarm.OpenStages...)
		out.ClosedStages = append(out.ClosedStages, s.lastAutoFarm.ClosedStages...)
		out.Warnings = append(out.Warnings, s.lastAutoFarm.Warnings...)
	}
	return out
}

func (s *SchedulerService) syncAutoFarm() *MaterialFarmSyncResult {
	if s == nil || s.farmer == nil || s.data == nil || s.queue == nil {
		return nil
	}
	status, err := s.queue.Status()
	if err != nil {
		return nil
	}
	clientType := nonEmptyStr(derefString(status.Campaign.ClientType), defaultClientType)
	var materials []MasteryMaterial
	var labels []string
	if status.Campaign.Settings.AutoFarmMaterials {
		totals := map[string]float64{}
		names := map[string]string{}
		order := []string{}
		for _, it := range status.Items {
			if !it.Enabled {
				continue
			}
			needsFarm := it.Phase == PhaseQueued || it.Phase == PhaseTraining ||
				(it.Phase == PhaseBlocked && it.Blocked != nil && it.Blocked.Code == "AGENT_MASTERY_RESOURCE_INSUFFICIENT")
			if !needsFarm {
				continue
			}
			eval := s.data.EvaluateItemMaterials(it)
			if !eval.Known || len(eval.RemainingNeeded) == 0 {
				continue
			}
			labels = append(labels, fmt.Sprintf("%s·%s", it.OperatorName, it.SkillName))
			for _, m := range eval.RemainingNeeded {
				if _, seen := totals[m.ID]; !seen {
					order = append(order, m.ID)
					names[m.ID] = m.Name
				}
				totals[m.ID] += m.Count
			}
		}
		materials = make([]MasteryMaterial, 0, len(order))
		for _, id := range order {
			materials = append(materials, MasteryMaterial{ID: id, Name: names[id], Count: totals[id]})
		}
	}
	res, err := s.farmer.SyncMasterySmartStages(materials, labels, clientType)
	if err != nil {
		s.logger.Warn("同步专精自动刷取关卡失败", "error", err)
		return nil
	}
	now := formatISO(s.now())
	cp := res
	s.mu.Lock()
	s.lastAutoFarm = &cp
	s.lastAutoFarmAt = &now
	s.mu.Unlock()
	return &cp
}

func formatAutoFarmParkMessage(res *MaterialFarmSyncResult) string {
	if res == nil {
		return "专精材料不足，已自动加入每日作战刷取，集齐后将自动继续"
	}
	if len(res.OpenStages) > 0 {
		names := make([]string, 0, len(res.OpenStages))
		for _, st := range res.OpenStages {
			if st.IsActivity {
				names = append(names, st.Stage+"(活动)")
			} else {
				names = append(names, st.Stage)
			}
		}
		return "专精材料不足，已自动加入每日作战（" + strings.Join(names, "、") + "），集齐后将自动继续"
	}
	if len(res.ClosedStages) > 0 {
		names := make([]string, 0, len(res.ClosedStages))
		for _, st := range res.ClosedStages {
			names = append(names, st.Stage)
		}
		return "专精材料不足，对应关卡（" + strings.Join(names, "、") + "）今日未开放，开放后将自动加入每日作战"
	}
	if len(res.Warnings) > 0 {
		return "专精材料不足：" + res.Warnings[0]
	}
	return "专精材料不足，等待材料补齐后自动继续"
}

func (s *SchedulerService) syncExternalState(ctx context.Context) bool {
	changed := false
	if s.skillMastery != nil {
		if levels := s.skillMastery.SkillMasteryLevels(); len(levels) > 0 {
			completed, updatedCount, err := s.queue.SyncFromSkillMastery(levels)
			if err == nil && updatedCount > 0 {
				changed = true
				settings, _ := s.queue.Settings()
				for _, item := range completed {
					if settings.NotifyOnComplete {
						s.notify(ctx, "专精目标完成", item.OperatorName+" · "+item.SkillName+" 已确认达到 M"+strconv.Itoa(item.TargetLevel), "success")
					}
				}
				if status, stErr := s.queue.Status(); stErr == nil && status.Campaign.Status == CampaignRunning {
					if adv, advErr := s.queue.AdvanceCampaign(); advErr == nil && adv.Campaign.Status == CampaignCompleted {
						s.notify(ctx, "专精队列完成", "所有专精目标已处理完成", "success")
					}
				}
			}
		}
	}
	if s.training != nil {
		if status, err := s.queue.Status(); err == nil {
			hasBusyBlocked := false
			hasBaseWatch := false
			for _, it := range status.Items {
				if !it.Enabled || it.Blocked == nil {
					continue
				}
				if it.Phase == PhaseBlocked && it.Blocked.Code == "AGENT_MASTERY_TRAINING_ROOM_BUSY" {
					hasBusyBlocked = true
				}
				if (it.Phase == PhaseBlocked && (it.Blocked.Code == "AGENT_MASTERY_BASE_STATIONED" || it.Blocked.Code == "AGENT_MASTERY_OPERATOR_NOT_FOUND")) ||
					(it.Phase == PhaseFailed && it.Blocked.Code == "AGENT_MASTERY_RECOGNITION_FAILED") {
					hasBaseWatch = true
				}
			}
			if hasBusyBlocked || hasBaseWatch {
				if st, ok := s.training.TrainingState(ctx); ok {
					if hasBusyBlocked && !isTrainingSlotActive(st) {
						if recovered, recErr := s.queue.RecoverTrainingRoomBusy(); recErr == nil && recovered > 0 {
							changed = true
							s.logger.Info("训练室已空闲，已自动恢复因训练室占用受阻的专精目标", "recovered", recovered)
						}
					}
					if hasBaseWatch && st.StationedKnown {
						if recovered, recErr := s.queue.RecoverBaseStationed(func(operatorID string) (string, bool) {
							fac, stationed := st.StationedOperators[operatorID]
							return fac, stationed
						}); recErr == nil && recovered > 0 {
							changed = true
							s.logger.Info("目标干员已离开基建值班，已自动恢复受阻的专精目标", "recovered", recovered)
						}
					}
				}
			}
		}
	}
	if s.data != nil {
		if recovered, recErr := s.queue.RecoverResourceInsufficient(func(it MasteryQueueItem) bool {
			eval := s.data.EvaluateItemMaterials(it)
			if !eval.Known || !eval.HasDepot || !eval.NextStepReady {
				return false
			}
			detail := jsval.Record(it.Blocked.Detail)
			source := strings.TrimSpace(jsval.Text(detail["source"]))
			if source == "auto_farm" {
				return true
			}
			// For MAA-reported ResourceInsufficient, only auto-recover once depot.json
			// has a strictly newer snapshot than when the block happened so stale
			// inventory or locked workshop formulas never cause a retry loop.
			if eval.DepotTimestamp == "" {
				return false
			}
			recordedTS := strings.TrimSpace(jsval.Text(detail["depotTimestamp"]))
			if recordedTS != "" {
				if eval.DepotTimestamp == recordedTS {
					return false
				}
				curT, okCur := parseTimestamp(eval.DepotTimestamp)
				recT, okRec := parseTimestamp(recordedTS)
				if okCur && okRec && !curT.After(recT) {
					return false
				}
				return true
			}
			curT, okCur := parseTimestamp(eval.DepotTimestamp)
			blkT, okBlk := parseTimestamp(it.Blocked.At)
			return okCur && okBlk && curT.After(blkT)
		}); recErr == nil && recovered > 0 {
			changed = true
			s.logger.Info("专精材料已补齐，已自动恢复受阻的专精目标", "recovered", recovered)
		}
	}
	s.syncAutoFarm()
	return changed
}

// isTrainingSlotActive reports whether Skland's training room currently has an
// active in-progress mastery session. In Skland's building payload, slotState=2
// denotes a built/normal facility slot (always 2 for a Lv.3 training room), so
// active vs finished is determined strictly by TraineeID != "" && RemainSecs > 0.
func isTrainingSlotActive(st TrainingState) bool {
	return st.TraineeID != "" && st.RemainSecs > 0
}

func trainingProbeDeferDuration(remainSecs int) time.Duration {
	if remainSecs <= 0 {
		return 0
	}
	const maxSecs = int(maxTrainingProbeDefer / time.Second)
	if remainSecs >= maxSecs {
		return maxTrainingProbeDefer
	}
	d := time.Duration(remainSecs)*time.Second + 2*time.Minute
	if d > maxTrainingProbeDefer {
		return maxTrainingProbeDefer
	}
	return d
}

func (s *SchedulerService) SupportSwapStatus(settings QueueSettings) *SupportSwapStatus {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.supportSwap != nil {
		cp := *s.supportSwap
		cp.Enabled = settings.HalfOffSwapEnabled
		cp.SwapOperator = nonEmptyStr(settings.HalfOffSwapOperator, DefaultHalfOffSwapOperator)
		cp.BufferMinutes = settings.HalfOffSwapBufferMinutes
		return &cp
	}
	return &SupportSwapStatus{
		Enabled:       settings.HalfOffSwapEnabled,
		Status:        SwapStatusIdle,
		SwapOperator:  nonEmptyStr(settings.HalfOffSwapOperator, DefaultHalfOffSwapOperator),
		BufferMinutes: settings.HalfOffSwapBufferMinutes,
	}
}

func (s *SchedulerService) setSupportSwapStatus(st SupportSwapStatus) {
	s.mu.Lock()
	cp := st
	s.supportSwap = &cp
	s.mu.Unlock()
}

func (s *SchedulerService) invalidateSupportSwapPlan() {
	s.mu.Lock()
	s.supportSwap = nil
	s.mu.Unlock()
}

func (s *SchedulerService) needsSupportSwapEvaluation(item *MasteryQueueItem) bool {
	if item == nil || item.Phase != PhaseTraining {
		return false
	}
	currentStep := item.ConfirmedLevel + 1
	if item.StartedLevel != nil && *item.StartedLevel > currentStep {
		currentStep = *item.StartedLevel
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.supportSwap == nil {
		return true
	}
	return s.supportSwap.ItemID != item.ID || s.supportSwap.TargetStep != currentStep || s.supportSwap.Status == SwapStatusIdle
}

func (s *SchedulerService) traineeProfessionID(operatorID string) string {
	if s.data == nil || strings.TrimSpace(operatorID) == "" {
		return ""
	}
	if detail, err := s.data.GetOperatorDetail(operatorID, OperatorDetailOptions{}); err == nil {
		return detail.ProfessionID
	}
	return ""
}

func (s *SchedulerService) handleHalfOffSwap(ctx context.Context, status MasteryQueueStatus, item *MasteryQueueItem, st TrainingState) (time.Time, bool) {
	settings := status.Campaign.Settings
	swapOp := nonEmptyStr(settings.HalfOffSwapOperator, DefaultHalfOffSwapOperator)
	ascalon := isAscalonInControlCenter(st)
	currentStep := item.ConfirmedLevel + 1
	if item.StartedLevel != nil && *item.StartedLevel > currentStep {
		currentStep = *item.StartedLevel
	}
	stepKey := fmt.Sprintf("%s:%d", item.ID, currentStep)

	base := SupportSwapStatus{
		Enabled:        settings.HalfOffSwapEnabled,
		ItemID:         item.ID,
		OperatorName:   item.OperatorName,
		TargetStep:     currentStep,
		SwapOperator:   swapOp,
		BufferMinutes:  settings.HalfOffSwapBufferMinutes,
		CurrentTrainer: nonEmptyStr(st.TrainerName, st.TrainerID),
		AscalonActive:  ascalon,
	}

	if !settings.HalfOffSwapEnabled {
		base.Status = SwapStatusIdle
		s.setSupportSwapStatus(base)
		return time.Time{}, false
	}

	s.mu.Lock()
	alreadySwapped := s.swappedSteps[stepKey]
	s.mu.Unlock()
	if alreadySwapped || isSameTrainer(st.TrainerID, st.TrainerName, swapOp) {
		base.Status = SwapStatusSwapped
		base.Message = swapOp + " 已负责当前专精减半协助"
		s.setSupportSwapStatus(base)
		return time.Time{}, false
	}

	plan := ComputeHalfOffSwapPlan(HalfOffSwapInput{
		Now:                      s.now(),
		RemainSecs:               st.RemainSecs,
		CurrentTrainerID:         st.TrainerID,
		CurrentTrainerName:       st.TrainerName,
		CurrentTrainerEfficiency: estimateTrainerEfficiency(st.TrainerID, st.TrainerName),
		SwapOperator:             swapOp,
		SwapOperatorEfficiency:   estimateSwapOperatorEfficiency(swapOp, s.traineeProfessionID(item.OperatorID)),
		AscalonActive:            ascalon,
		HasNextStep:              hasHalvingSuccessor(*item, status.Items),
		BufferMinutes:            settings.HalfOffSwapBufferMinutes,
	})
	base.Status = plan.Status
	base.Message = plan.Message
	if plan.PlannedAt != nil {
		iso := formatISO(*plan.PlannedAt)
		base.PlannedAt = &iso
	}
	s.setSupportSwapStatus(base)

	if !plan.Eligible {
		return time.Time{}, false
	}
	if !plan.ShouldSwapNow && plan.PlannedAt != nil {
		return *plan.PlannedAt, true
	}

	clientType := nonEmptyStr(derefString(status.Campaign.ClientType), defaultClientType)
	err := s.runs.ExecuteTrainerSwap(ctx, s.paths, swapOp, clientType, StepOptions{
		StartGameEnabled: settings.AutoStartGame,
		CloseDownAfter:   settings.AutoCloseGame,
		ProfileID:        nonEmptyStr(derefString(status.Campaign.ClientProfileID), "default"),
	})
	if err != nil {
		base.Status = SwapStatusFailed
		base.Message = "换入" + swapOp + "失败：" + errorMessage(err)
		s.setSupportSwapStatus(base)
		s.logger.Warn("专精减半换人失败，不影响当前进行中的训练", "itemId", item.ID, "swapOperator", swapOp, "error", err)
		return s.now().Add(min(15*time.Minute, trainingProbeDeferDuration(st.RemainSecs))), true
	}

	nowISO := formatISO(s.now())
	s.mu.Lock()
	s.swappedSteps[stepKey] = true
	s.mu.Unlock()
	base.Status = SwapStatusSwapped
	base.ExecutedAt = &nowISO
	base.Message = "已将训练室协助干员切换为 " + swapOp
	s.setSupportSwapStatus(base)
	if settings.NotifyOnComplete {
		s.notify(ctx, "专精减半换人完成", item.OperatorName+" · "+item.SkillName+" 已换入 "+swapOp+" 协助专精", "success")
	}
	return time.Time{}, false
}

func (s *SchedulerService) tick(ctx context.Context) error {
	s.syncExternalState(ctx)
	status, err := s.queue.Status()
	if err != nil || status.Campaign.Status != CampaignRunning || (s.probe != nil && s.probe.ExternalExecutionActive(ctx)) {
		return err
	}
	if s.maintenance != nil && s.maintenance.IsUnderMaintenance(ctx, nonEmptyStr(derefString(status.Campaign.ClientType), defaultClientType)) {
		s.logger.Info("检测到停服维护，暂停本轮专精自动检查")
		return nil
	}
	item := status.NextActionableItem
	if status.ActiveItem != nil && actionPhases[status.ActiveItem.Phase] {
		item = status.ActiveItem
	}
	if item == nil {
		_, err = s.queue.AdvanceCampaign()
		return err
	}
	if executingPhases[item.Phase] {
		return nil
	}
	if item.Phase == PhaseBlocked || item.Phase == PhaseFailed {
		msg := blockedMsg(item)
		if status.Campaign.Settings.OnItemBlocked == "pause" {
			if err := s.queue.MarkCampaignBlocked(msg); err != nil {
				return err
			}
			s.notifyBlocked(ctx, *item, status.Campaign.Settings, msg)
			return nil
		}
		_, err = s.queue.AdvanceCampaign()
		return err
	}
	var trainingState TrainingState
	trainingStateOK := false
	needSwapEval := item.Phase == PhaseTraining && status.Campaign.Settings.HalfOffSwapEnabled && s.needsSupportSwapEvaluation(item)
	if s.training != nil && (nextProbeReached(item, s.now()) || needSwapEval) {
		if st, ok := s.training.TrainingState(ctx); ok {
			trainingState, trainingStateOK = st, true
			switch item.Phase {
			case PhaseTraining:
				if st.TraineeID != "" && st.TraineeID != item.OperatorID {
					_, err = s.queue.MarkTrainingInterrupted(item.ID, "训练室正在训练其他干员："+nonEmptyStr(st.TraineeName, st.TraineeID))
					return err
				}
				if st.TraineeID == item.OperatorID && st.RemainSecs > 0 {
					nextAt := s.now().Add(trainingProbeDeferDuration(st.RemainSecs))
					if swapAt, override := s.handleHalfOffSwap(ctx, status, item, st); override && swapAt.Before(nextAt) {
						nextAt = swapAt
					}
					_, err = s.queue.ScheduleProbe(item.ID, nextAt)
					return err
				}
			case PhaseQueued:
				// Avoid launching the game and burning TrainingRoomBusy strikes
				// while another (or this) operator is actively training.
				if isTrainingSlotActive(st) {
					_, err = s.queue.ScheduleProbe(item.ID, s.now().Add(trainingProbeDeferDuration(st.RemainSecs)))
					return err
				}
			}
		}
	}
	if !nextProbeReached(item, s.now()) {
		return nil
	}
	settings, err := s.queue.Settings()
	if err != nil {
		return err
	}
	// Preflight queued items before launching the game:
	//   1) If Skland reports the target operator is stationed in a base facility
	//      (other than the training room trainee slot), park the item until
	//      they rotate out instead of failing OCR against the facility banner.
	//   2) If auto-farming is enabled and depot data shows materials are short,
	//      sync farming stages and park until materials arrive.
	checkAutoFarm := settings.AutoFarmMaterials && s.farmer != nil && s.data != nil
	checkBaseStationed := trainingStateOK && trainingState.StationedKnown
	if checkAutoFarm || checkBaseStationed {
		for range max(len(status.Items), 1) {
			if item == nil || item.Phase != PhaseQueued || item.SkipAutoFarmPreflight {
				break
			}
			parked := false
			parkMsg := ""
			if checkBaseStationed {
				if facility, stationed := trainingState.StationedOperators[item.OperatorID]; stationed {
					parkMsg = formatBaseStationedMessage(facility)
					if _, parkErr := s.queue.ParkForBaseStationed(item.ID, facility); parkErr != nil {
						return parkErr
					}
					parked = true
				}
			}
			if !parked && checkAutoFarm {
				eval := s.data.EvaluateItemMaterials(*item)
				if eval.Known && eval.HasDepot && !eval.NextStepReady {
					farmRes := s.syncAutoFarm()
					parkMsg = formatAutoFarmParkMessage(farmRes)
					if _, parkErr := s.queue.ParkForAutoFarm(item.ID, eval.DepotTimestamp, parkMsg); parkErr != nil {
						return parkErr
					}
					parked = true
				}
			}
			if !parked {
				break
			}
			if settings.OnItemBlocked == "pause" {
				return s.queue.MarkCampaignBlocked(parkMsg)
			}
			adv, advErr := s.queue.AdvanceCampaign()
			if advErr != nil {
				return advErr
			}
			if adv.Campaign.Status != CampaignRunning || adv.NextActionableItem == nil || adv.NextActionableItem.ID == item.ID {
				return nil
			}
			status = adv
			item = adv.NextActionableItem
			if executingPhases[item.Phase] || !nextProbeReached(item, s.now()) {
				return nil
			}
			if s.training != nil {
				if st, ok := s.training.TrainingState(ctx); ok {
					trainingState, trainingStateOK = st, true
					checkBaseStationed = st.StationedKnown
					if item.Phase == PhaseQueued && isTrainingSlotActive(st) {
						_, err = s.queue.ScheduleProbe(item.ID, s.now().Add(trainingProbeDeferDuration(st.RemainSecs)))
						return err
					}
				}
			}
		}
	}
	outcome, err := s.runs.ExecuteStep(ctx, *item, nonEmptyStr(derefString(status.Campaign.ClientType), defaultClientType), StepOptions{
		StartGameEnabled: settings.AutoStartGame,
		CloseDownAfter:   settings.AutoCloseGame,
		ProfileID:        nonEmptyStr(derefString(status.Campaign.ClientProfileID), "default"),
	})
	if err != nil {
		return err
	}
	updated, err := s.queue.ApplyStepOutcome(item.ID, outcome, settings)
	if err != nil {
		return err
	}
	if updated.Phase == PhaseBlocked && updated.Blocked != nil && updated.Blocked.Code == "AGENT_MASTERY_RESOURCE_INSUFFICIENT" {
		depotTS := ""
		if s.data != nil {
			depotTS = s.data.EvaluateItemMaterials(updated).DepotTimestamp
		}
		var farmRes *MaterialFarmSyncResult
		if settings.AutoFarmMaterials {
			farmRes = s.syncAutoFarm()
		}
		autoMsg := ""
		if settings.AutoFarmMaterials && farmRes != nil && (len(farmRes.OpenStages) > 0 || len(farmRes.ClosedStages) > 0) {
			autoMsg = formatAutoFarmParkMessage(farmRes)
		}
		if annotated, annErr := s.queue.AnnotateResourceBlocked(updated.ID, depotTS, autoMsg); annErr == nil {
			updated = annotated
		}
	} else {
		if (updated.Phase == PhaseBlocked || updated.Phase == PhaseFailed) && updated.Blocked != nil &&
			(updated.Blocked.Code == "AGENT_MASTERY_OPERATOR_NOT_FOUND" || updated.Blocked.Code == "AGENT_MASTERY_RECOGNITION_FAILED") &&
			s.training != nil {
			if st, ok := s.training.TrainingState(ctx); ok && st.StationedKnown {
				if facility, stationed := st.StationedOperators[updated.OperatorID]; stationed {
					if annotated, annErr := s.queue.AnnotateBaseStationed(updated.ID, facility); annErr == nil {
						updated = annotated
					}
				}
			}
		}
		s.syncAutoFarm()
	}
	if updated.Phase == PhaseCompleted && settings.NotifyOnComplete {
		s.notify(ctx, "专精目标完成", updated.OperatorName+" · "+updated.SkillName+" 已确认达到 M"+strconv.Itoa(updated.TargetLevel), "success")
	}
	if updated.Phase == PhaseBlocked || updated.Phase == PhaseFailed {
		msg := blockedMsg(&updated)
		s.notifyBlocked(ctx, updated, settings, msg)
		if settings.OnItemBlocked == "pause" {
			return s.queue.MarkCampaignBlocked(msg)
		}
	}
	adv, err := s.queue.AdvanceCampaign()
	if err != nil {
		return err
	}
	switch adv.Campaign.Status {
	case CampaignCompleted:
		s.notify(ctx, "专精队列完成", "所有专精目标已处理完成", "success")
	case CampaignBlocked:
		s.notify(ctx, "专精队列已暂停", nonEmptyStr(derefString(adv.Campaign.PausedReason), "所有剩余目标都需要人工处理"), "warning")
	}
	return nil
}

func (s *SchedulerService) handleTickError(ctx context.Context, err error) {
	msg := errorMessage(err)
	s.mu.Lock()
	s.lastTickErr = &msg
	s.mu.Unlock()
	status, err2 := s.queue.Status()
	if err2 != nil || status.Campaign.Status != CampaignRunning {
		return
	}
	active := status.ActiveItem
	if active == nil {
		active = status.NextActionableItem
	}
	if active == nil {
		return
	}
	code := ""
	if appErr, ok := apperrors.As(err); ok {
		code = appErr.Code
	}
	reset, resetErr := s.queue.ResetItemAfterTransientError(active.ID, TransientReset{
		Code: nonEmptyStr(code, "AGENT_MASTERY_TRANSIENT_ERROR"), Message: msg, RetryAt: formatISO(s.now().Add(transientRetryDelay)),
	})
	if code == "AGENT_MASTERY_UNSUPPORTED_VERSION" || code == "AGENT_MASTERY_DATA_MISSING" || code == "AGENT_MASTERY_DATA_UNAVAILABLE" {
		_ = s.queue.MarkCampaignBlocked(msg)
		s.notify(ctx, "专精队列已暂停", msg, "warning")
	} else if resetErr == nil && reset.ConsecutiveFailures >= 5 {
		reason := "专精步骤连续失败，已暂停自动执行"
		_ = s.queue.MarkCampaignBlocked(reason)
		s.notify(ctx, "专精队列已暂停", reason, "warning")
	}
}

func nextProbeReached(item *MasteryQueueItem, now time.Time) bool {
	if item.NextProbeAt == nil || *item.NextProbeAt == "" {
		return true
	}
	t, ok := parseTimestamp(*item.NextProbeAt)
	return !ok || !now.Before(t)
}

func blockedMsg(it *MasteryQueueItem) string {
	if it.Blocked != nil && it.Blocked.Message != "" {
		return it.Blocked.Message
	}
	return "专精目标受阻"
}

func (s *SchedulerService) notifyBlocked(ctx context.Context, it MasteryQueueItem, st QueueSettings, reason string) {
	if st.NotifyOnBlocked {
		s.notify(ctx, "专精目标受阻", it.OperatorName+" · "+it.SkillName+"："+reason, "warning")
	}
}

func (s *SchedulerService) notify(ctx context.Context, title, content, level string) {
	if s.notifier != nil {
		_ = s.notifier.Notify(ctx, title, content, level)
	}
}
