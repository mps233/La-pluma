package app

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/activity"
	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	configapp "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/app/copilot"
	"github.com/mps233/la-pluma/go/internal/app/drops"
	"github.com/mps233/la-pluma/go/internal/app/execution"
	maaapp "github.com/mps233/la-pluma/go/internal/app/maa"
	"github.com/mps233/la-pluma/go/internal/app/maintenance"
	"github.com/mps233/la-pluma/go/internal/app/mastery"
	"github.com/mps233/la-pluma/go/internal/app/notifications"
	"github.com/mps233/la-pluma/go/internal/app/recognition"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/skland"
	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/app/updates"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/adb"
	"github.com/mps233/la-pluma/go/internal/infra/gamedata"
	"github.com/mps233/la-pluma/go/internal/infra/maa/logtail"
	maaresults "github.com/mps233/la-pluma/go/internal/infra/maa/results"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

var (
	hdStagePattern           = regexp.MustCompile(`(?i)^hd-(\d+)$`)
	foregroundPackagePattern = regexp.MustCompile(`\s([A-Za-z0-9_.]+)/[A-Za-z0-9_.$]+`)
	gamePackages             = map[string]string{"Official": "com.hypergryph.arknights", "Bilibili": "com.hypergryph.arknights.bilibili"}
)

func asstLogPath(p config.Paths) string { return p.MaaLogPath() }

func convertJSON(src, dst any) error {
	data, err := json.Marshal(src)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, dst)
}

func errDependency(code, msg string) error {
	return apperrors.WithStatus(code, msg, http.StatusServiceUnavailable, false, nil)
}

// --- Shared asst.log readers ---

type asstLog struct{ path string }

func (l asstLog) Checkpoint(_ context.Context) string { return logtail.Checkpoint(l.path) }
func (l asstLog) ReadSince(_ context.Context, cp string) string {
	text, _ := logtail.ReadHeadSince(l.path, cp, 4*1024*1024)
	return text
}
func (l asstLog) Log(_ context.Context, cp string) string {
	text, _ := logtail.ReadMatchingLinesSince(l.path, cp, maaresults.CallbackMarker, 64*1024*1024, 4*1024*1024)
	return text
}

type copilotBattleSampler struct{ path string }

func newCopilotBattleSampler(p config.Paths) copilotBattleSampler {
	return copilotBattleSampler{path: asstLogPath(p)}
}
func (s copilotBattleSampler) Checkpoint(context.Context) string { return logtail.Checkpoint(s.path) }
func (s copilotBattleSampler) ReadLogSince(_ context.Context, cp string) string {
	text, _ := logtail.ReadTailSince(s.path, cp, 1024*1024)
	return text
}
func (s copilotBattleSampler) SampleBattleProgress(ctx context.Context, cp string, expected *int) (*copilot.BattleProgress, error) {
	b := copilot.ParseBattleProgress(s.ReadLogSince(ctx, cp))
	if b == nil || (expected != nil && b.Total != *expected) {
		return nil, nil
	}
	return b, nil
}

type schedulerFightCallbacks struct{ path string }

func (c schedulerFightCallbacks) Checkpoint(context.Context) string {
	return logtail.Checkpoint(c.path)
}
func (c schedulerFightCallbacks) Summary(_ context.Context, cp string) *scheduler.FightCallbackResult {
	text, err := logtail.ReadMatchingLinesSince(c.path, cp, maaresults.CallbackMarker, 64*1024*1024, 4*1024*1024)
	if err != nil || text == "" {
		return nil
	}
	s := maaresults.SummarizeFightCallbacks(text)
	items := make([]scheduler.FightDropItem, len(s.Items))
	for i, it := range s.Items {
		items[i] = scheduler.FightDropItem{ItemID: it.ItemID, Name: it.Name, Count: it.Count}
	}
	return &scheduler.FightCallbackResult{
		Stage: s.Stage, SanityUsed: s.SanityUsed, Items: items, Battles: s.Battles,
		RemainingSanity: s.RemainingSanity, HasRemainingSanity: s.HasRemainingSanity,
	}
}

// --- MAA & ADB adapters ---

type maaServiceAdapter struct{ service *maaapp.Service }

func (e maaServiceAdapter) RunTask(ctx context.Context, tc map[string]any, wait bool) (domainrun.DTO, error) {
	addr, _ := tc["address"].(string)
	if t, _ := tc["type"].(string); t == "StartUp" {
		params, _ := tc["params"].(map[string]any)
		if startGame, ok := params["start_game_enabled"].(bool); !ok || startGame {
			ct, _ := tc["client_type"].(string)
			if ct == "" {
				ct = "Official"
			}
			args := []string{ct}
			if trimmedAddr := strings.TrimSpace(addr); trimmedAddr != "" {
				args = append(args, "--addr", trimmedAddr)
			}
			run, _, err := e.service.Run(ctx, maaapp.RunRequest{
				OperationID: "run_task", Command: "startup", Args: args,
				TaskName: "启动游戏", TaskType: "StartUp", Wait: wait, Input: tc,
				Metadata: map[string]any{"taskName": "启动游戏", "taskType": "StartUp"},
			})
			return run, err
		}
	}
	run, _, err := e.service.RunTaskWithOptions(ctx, tc, wait, nil, maaapp.RunTaskOptions{Address: addr})
	return run, err
}

func (e maaServiceAdapter) RunTaskWithOptions(ctx context.Context, tc map[string]any, wait bool, idempotencyKey *string, operationID, address string) (domainrun.DTO, bool, error) {
	addr := strings.TrimSpace(address)
	if addr == "" {
		addr, _ = tc["address"].(string)
	}
	return e.service.RunTaskWithOptions(ctx, tc, wait, idempotencyKey, maaapp.RunTaskOptions{
		OperationID: operationID,
		Address:     addr,
	})
}

func (e maaServiceAdapter) RunUserTask(ctx context.Context, tc map[string]any, wait bool) (domainrun.DTO, error) {
	addr, _ := tc["address"].(string)
	run, _, err := e.service.RunTaskWithOptions(ctx, tc, wait, nil, maaapp.RunTaskOptions{Address: addr, UserResource: true})
	return run, err
}

func (e maaServiceAdapter) RunCommand(ctx context.Context, cmd string, args []string, name, typ string, wait bool) (domainrun.DTO, error) {
	run, _, err := e.service.Run(ctx, maaapp.RunRequest{
		OperationID: "run_task", Command: cmd, Args: args, TaskName: name, TaskType: typ, Wait: wait,
		Input: map[string]any{"command": cmd, "args": args}, Metadata: map[string]any{"taskName": name, "taskType": typ},
	})
	return run, err
}

func (e maaServiceAdapter) Stop(ctx context.Context) error { return e.service.Stop(ctx) }

type adbDeviceProbe struct{}

func (adbDeviceProbe) TestConnection(ctx context.Context, adbPath, address string) error {
	client := adb.New(adbPath)
	hasDevice := func(items []adb.Device) bool {
		for _, d := range items {
			if d.Serial == address && d.State == "device" {
				return true
			}
		}
		return false
	}
	devices, err := client.Devices(ctx)
	if err != nil || hasDevice(devices) {
		return err
	}
	if strings.Contains(address, ":") {
		_, _ = client.Connect(ctx, address)
		if devices, err = client.Devices(ctx); err != nil || hasDevice(devices) {
			return err
		}
	}
	return fmt.Errorf("模拟器未连接：%s", address)
}

func (adbDeviceProbe) GameForeground(ctx context.Context, adbPath, address, clientType string) (bool, string, error) {
	out, err := adb.New(adbPath).Shell(ctx, address, "dumpsys", "window")
	if err != nil {
		return false, "", err
	}
	fg := ""
	for _, line := range strings.Split(out, "\n") {
		if !strings.Contains(line, "mCurrentFocus") && !strings.Contains(line, "mFocusedApp") {
			continue
		}
		if m := foregroundPackagePattern.FindStringSubmatch(line); len(m) == 2 {
			fg = m[1]
			break
		}
	}
	expected := gamePackages[clientType]
	if expected == "" {
		expected = gamePackages["Official"]
	}
	return fg == expected, fg, nil
}

func (adbDeviceProbe) CaptureScreen(ctx context.Context, adbPath, address string) error {
	_, err := adb.New(adbPath).Screenshot(ctx, address)
	return err
}

// --- Activity / Copilot adapters ---

type activityCopilotAdapter struct{ service *copilot.Service }

func (a activityCopilotAdapter) BuildPlan(ctx context.Context, setID, raid string) (activity.Plan, error) {
	if a.service == nil {
		return activity.Plan{}, errDependency("ACTIVITY_PLAN_PROVIDER_UNAVAILABLE", "作业计划服务未接入")
	}
	plan, err := a.service.BuildPlan(ctx, setID, raid)
	if err != nil {
		return activity.Plan{}, err
	}
	var out activity.Plan
	err = convertJSON(plan, &out)
	return out, err
}

func convertLifecycle(lc *activity.Lifecycle) *copilot.ExecutionLifecycle {
	if lc == nil {
		return nil
	}
	return &copilot.ExecutionLifecycle{
		RunID: lc.RunID, OnStarted: lc.OnStarted,
		OnProgress: func(p map[string]any, tr []copilot.ProgressEntryResult) {
			var vals []any
			_ = convertJSON(tr, &vals)
			lc.OnProgress(p, vals)
		},
	}
}

func convertCopilotExecResult(res *copilot.ExecutionResult, err error) (*activity.ExecutionResult, error) {
	if res == nil {
		return nil, err
	}
	var out activity.ExecutionResult
	if cerr := convertJSON(map[string]any{"results": res.Results, "data": res.Data}, &out); cerr != nil {
		return nil, cerr
	}
	if out.Data == nil {
		out.Data = res.Data
	}
	return &out, err
}

func (a activityCopilotAdapter) ExecutePlan(ctx context.Context, req activity.PlanExecution) (*activity.ExecutionResult, error) {
	if a.service == nil {
		return nil, errDependency("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业执行服务未接入")
	}
	conv := copilot.PlanExecution{SetID: req.SetID, Raid: req.Raid, SelectedIndexes: req.SelectedIndexes, Options: req.Options, Lifecycle: convertLifecycle(req.Lifecycle)}
	if req.Plan != nil {
		var p copilot.Plan
		if err := convertJSON(req.Plan, &p); err != nil {
			return nil, err
		}
		conv.Plan = &p
	}
	return convertCopilotExecResult(a.service.ExecutePlan(ctx, conv))
}

func (a activityCopilotAdapter) ExecuteSelectedEntries(ctx context.Context, req activity.EntriesExecution) (*activity.ExecutionResult, error) {
	if a.service == nil {
		return nil, errDependency("ACTIVITY_PLAN_EXECUTOR_UNAVAILABLE", "作业执行服务未接入")
	}
	var entries []copilot.PlanEntry
	if err := convertJSON(req.Entries, &entries); err != nil {
		return nil, err
	}
	return convertCopilotExecResult(a.service.ExecuteSelectedEntries(ctx, copilot.EntriesExecution{
		PlanID: req.PlanID, Name: req.Name, Entries: entries, Options: req.Options, Lifecycle: convertLifecycle(req.Lifecycle),
	}))
}

type activityCurrentMapPreparer struct{}

func (activityCurrentMapPreparer) EnsureCurrentMapActivityResource(ctx context.Context, configDir, code string, stages []string) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	vals := make([]any, len(stages))
	for i, s := range stages {
		vals[i] = s
	}
	return copilot.EnsureCurrentMapActivityResource(configDir, code, vals)
}

type activityLeaseRunner struct{}

func (activityLeaseRunner) Run(ctx context.Context, _ activity.LeaseRequest, fn func(context.Context) error) error {
	return fn(ctx)
}

// --- Scheduler, Drops, Training, Updates adapters ---

func replaceActivityCode(svc *activity.Service, stage, clientType string) string {
	m := hdStagePattern.FindStringSubmatch(strings.TrimSpace(stage))
	if len(m) != 2 || svc == nil {
		return stage
	}
	info, err := svc.GetStageActivityInfo(context.Background(), clientType, svc.Now())
	if err != nil || info == nil || strings.TrimSpace(info.Code) == "" {
		return stage
	}
	return strings.TrimSpace(info.Code) + "-" + m[1]
}

func newStageCostLookup(paths config.Paths) func(stage string) float64 {
	var (
		mu       sync.Mutex
		loadedAt time.Time
		costs    map[string]float64
	)
	load := func() map[string]float64 {
		mu.Lock()
		defer mu.Unlock()
		if costs != nil && time.Since(loadedAt) < 5*time.Minute {
			return costs
		}
		m := map[string]float64{}
		candidates := []string{
			filepath.Join(paths.MaaResourceDir(), "stages.json"),
			filepath.Join(paths.DataDir, "stages.json"),
		}
		record := func(rec map[string]any) {
			if rec == nil {
				return
			}
			code := strings.ToUpper(strings.TrimSpace(jsval.Text(rec["code"])))
			if code == "" {
				return
			}
			cost, ok := jsval.FiniteNumber(rec["apCost"])
			if ok && cost > 0 {
				m[code] = cost
			}
		}
		for _, p := range candidates {
			raw, err := jsonstore.Read(p, nil)
			if err != nil || raw == nil {
				continue
			}
			switch typed := raw.(type) {
			case []any:
				for _, entry := range typed {
					record(jsval.Record(entry))
				}
			case map[string]any:
				for key, entry := range typed {
					rec := jsval.Record(entry)
					if rec == nil {
						continue
					}
					if strings.TrimSpace(jsval.Text(rec["code"])) == "" {
						cost, ok := jsval.FiniteNumber(rec["apCost"])
						if ok && cost > 0 {
							m[strings.ToUpper(strings.TrimSpace(key))] = cost
						}
						continue
					}
					record(rec)
				}
			}
		}
		costs, loadedAt = m, time.Now()
		return costs
	}
	return func(stage string) float64 {
		key := strings.ToUpper(strings.TrimSpace(stage))
		if key == "" {
			return 0
		}
		return load()[key]
	}
}

type taskCompletionNotifier struct{ service *notifications.Service }

func (n taskCompletionNotifier) Notify(ctx context.Context, scheduleID string, s *scheduler.ExecutionSummary) error {
	if n.service == nil || s == nil || !n.service.GetConfig().Enabled {
		return nil
	}
	info := notifications.TaskInfo{
		TaskName: "定时任务 " + scheduleID, TotalTasks: s.SuccessCount + s.FailedCount + s.SkippedCount,
		SuccessTasks: s.SuccessCount, FailedTasks: s.FailedCount, SkippedTasks: s.SkippedCount, Duration: float64(s.DurationMS),
	}
	for _, w := range s.Warnings {
		info.Warnings = append(info.Warnings, w)
	}
	for _, e := range s.Errors {
		info.Errors = append(info.Errors, map[string]any{"task": e.Task, "error": e.Error})
	}
	for _, it := range s.Summaries {
		entry := notifications.TaskSummary{Task: it.Task, Stage: it.Stage, Times: it.Times, Duration: it.Duration, Medicine: it.Medicine, Stone: it.Stone, Drops: it.Drops, Infrast: it.Infrast}
		for _, r := range it.Recruits {
			tags, ok := r.Tags.(string)
			if !ok && r.Tags != nil {
				tags = fmt.Sprint(r.Tags)
			}
			entry.Recruits = append(entry.Recruits, notifications.TaskRecruit{Tags: tags, Stars: r.Stars})
		}
		info.Summaries = append(info.Summaries, entry)
	}
	for _, a := range s.Actions {
		info.Actions = append(info.Actions, notifications.TaskAction{Task: a.Task, Status: a.Status, Message: a.Message})
	}
	for _, r := range s.Reports {
		info.Reports = append(info.Reports, notifications.TaskReport{Status: r.Status, Provider: r.Provider, Message: r.Message})
	}
	if res := n.service.SendTaskCompletion(ctx, info); !res.Success {
		msg := res.Message
		if msg == "" {
			msg = "任务完成通知发送失败"
		}
		return apperrors.New("NOTIFICATION_SEND_FAILED", msg)
	}
	return nil
}

type trainingSmartStagesUpdater struct {
	service     *training.Service
	afterUpdate func()
}

func (u trainingSmartStagesUpdater) UpdateSmartTrainingStages() error {
	if u.service == nil {
		return apperrors.New("TRAINING_UNAVAILABLE", "养成服务未接入")
	}
	err := u.service.UpdateSmartTrainingStages()
	if u.afterUpdate != nil {
		u.afterUpdate()
	}
	return err
}

func (u trainingSmartStagesUpdater) RecordSmartStageProgress(stage string, completedRuns int) error {
	if u.service == nil {
		return nil
	}
	return u.service.RecordSmartStageProgress(stage, completedRuns)
}

type depotRecognizerAdapter struct{ service *recognition.Service }

func (a depotRecognizerAdapter) RecognizeDepot(ctx context.Context) error {
	if a.service == nil {
		return apperrors.New("RECOGNITION_UNAVAILABLE", "仓库识别服务未接入")
	}
	_, err := a.service.RecognizeDepot(ctx)
	return err
}

type operBoxRecognizerAdapter struct{ service *recognition.Service }

func (a operBoxRecognizerAdapter) RecognizeOperBox(ctx context.Context) error {
	if a.service == nil {
		return apperrors.New("RECOGNITION_UNAVAILABLE", "干员识别服务未接入")
	}
	_, err := a.service.RecognizeOperBox(ctx)
	return err
}

type dropsRecorder struct{ service *drops.Service }

func (r dropsRecorder) RecordDrops(payload any) error {
	_, err := r.service.RecordDrops(payload)
	return err
}

type trainingStageChecker struct{ service *training.Service }

func (c trainingStageChecker) IsStageOpen(stage, ct string) (bool, string) {
	return c.service.IsStageOpen(stage, ct)
}

type trainingMaterialFetcher struct{ paths config.Paths }

func (f trainingMaterialFetcher) FetchOperatorMaterials(ctx context.Context) (training.FetchMaterialsResponse, error) {
	res, err := gamedata.Seed(ctx, gamedata.NewClient(gamedata.ClientOptions{}), f.paths.DataDir)
	if err != nil {
		return training.FetchMaterialsResponse{}, err
	}
	return training.FetchMaterialsResponse{Success: true, Scripts: []training.FetchMaterialScriptResult{{
		Script: "gamedata-seed", OK: true,
		Stdout: fmt.Sprintf("stages=%d paradox=%d operators=%d mastery=%d/%d modules=%d/%d", res.StageCount, res.ParadoxOperatorCount, res.OperatorMaterialsCount, res.MasteryOperatorCount, res.MasterySkillCount, res.ModuleOperatorCount, res.ModuleCount),
	}}}, nil
}

type updatesAutoUpdater struct{ service *updates.Service }

func (u updatesAutoUpdater) Run(ctx context.Context, cfg map[string]any) error {
	if u.service == nil {
		return nil
	}
	return u.service.RunAutoUpdate(ctx, cfg)
}

type trackedFlowWrapper struct{ runs *runapp.Service }

func (w trackedFlowWrapper) WrapDailyFlow(ctx context.Context, scheduleID string, run func(context.Context) scheduler.DailyFlowResult) scheduler.DailyFlowResult {
	scope, _, err := w.runs.Open(runapp.Request{
		OperationID: "run_daily_flow", Input: map[string]any{"scheduleId": scheduleID},
		Metadata: map[string]any{"taskName": "今日流程 " + scheduleID, "taskType": "schedule"},
		Trigger:  map[string]any{"type": "schedule", "scheduleId": scheduleID, "source": "cron"},
	})
	if err != nil {
		return scheduler.DailyFlowResult{Success: false, Message: err.Error(), ScheduleID: scheduleID}
	}
	var res scheduler.DailyFlowResult
	ran := false
	_, execErr := scope.Execute(ctx, func(actionCtx context.Context) (any, error) {
		ran = true
		res = run(actionCtx)
		res.RunID = scope.RunID()
		switch {
		case res.Stopped:
			return nil, runapp.ErrActionStopped
		case !res.Success:
			code, status := "AGENT_DAILY_FLOW_REJECTED", 400
			if res.Busy {
				code, status = "AGENT_SCHEDULE_ALREADY_RUNNING", 409
			}
			return nil, apperrors.WithStatus(code, res.Message, status, res.Busy, map[string]any{"scheduleId": res.ScheduleID})
		default:
			return res, nil
		}
	})
	if !ran {
		msg := "今日流程启动失败"
		if execErr != nil {
			msg = execErr.Error()
		}
		return scheduler.DailyFlowResult{Success: false, Message: msg, ScheduleID: scheduleID}
	}
	return res
}

type schedulerMaintenanceGuard struct{ service *maintenance.Service }

func (g schedulerMaintenanceGuard) ActiveMaintenance(ctx context.Context, clientType string) (*scheduler.MaintenanceWindow, bool) {
	if g.service == nil {
		return nil, false
	}
	win, active := g.service.ActiveWindow(ctx, clientType)
	if !active || win == nil {
		return nil, false
	}
	return &scheduler.MaintenanceWindow{
		ID:         win.ID,
		Title:      win.Title,
		UpdateType: win.UpdateType,
		URL:        win.URL,
		StartAt:    win.StartTime,
		EndAt:      win.EndTime,
	}, true
}

type masteryMaintenanceGuard struct{ service *maintenance.Service }

func (g masteryMaintenanceGuard) IsUnderMaintenance(ctx context.Context, clientType string) bool {
	if g.service == nil {
		return false
	}
	_, active := g.service.ActiveWindow(ctx, clientType)
	return active
}

func newScheduler(cfg config.Config, logger *slog.Logger, runs *runapp.Service, execSvc *maaapp.Service, dropSvc *drops.Service, trainingSvc *training.Service, copilotSvc *copilot.Service, activitySvc *activity.Service, recogSvc *recognition.Service, notifSvc *notifications.Service, maintSvc *maintenance.Service, cfgSrc scheduler.ConfigSource, autoUpdater scheduler.AutoUpdater, profiles *configapp.Profiles, afterSmartUpdate func()) *scheduler.Service {
	resolveDefaults := func() scheduler.ConnectionDefaults {
		profile, _ := profiles.Load(configapp.DefaultProfileName)
		r, _ := configapp.ResolveConnection(profile, nil)
		return scheduler.ConnectionDefaults{ADBPath: r.ADBPath, Address: r.Address, ClientType: r.ClientType}
	}
	logPath := asstLogPath(cfg.Paths)
	svc := scheduler.New(maaServiceAdapter{service: execSvc}, cfg.Paths, scheduler.Options{
		Logger: logger, ConfigSource: cfgSrc, ConnectionDefaults: resolveDefaults(), ConnectionDefaultsProvider: resolveDefaults,
		DropRecorder: dropsRecorder{service: dropSvc}, StageOpenChecker: trainingStageChecker{service: trainingSvc},
		AutoUpdater: autoUpdater, WrapDailyFlow: trackedFlowWrapper{runs: runs}.WrapDailyFlow,
		OnProgress: func(progress map[string]any, _ []scheduler.ScheduleTaskResult) {
			if cur, ok := runs.Current(); ok {
				if scope, exists := runs.Scope(cur.RunID); exists {
					_, _ = scope.Progress(progress, nil)
				}
			}
		},
		ResolveStage: func(stage, ct string) string { return replaceActivityCode(activitySvc, stage, ct) },
		ActivityEndTime: func(ctx context.Context, ct string) *time.Time {
			if activitySvc == nil {
				return nil
			}
			info, err := activitySvc.CurrentActivity(ctx, ct)
			if err != nil || info == nil || info.EndTime == nil {
				return nil
			}
			if ms, ok := jsval.Number(info.EndTime); ok && ms > 0 {
				t := time.UnixMilli(int64(ms))
				return &t
			}
			return nil
		},
		StageCostLookup:    newStageCostLookup(cfg.Paths),
		DepotRecognizer:    depotRecognizerAdapter{service: recogSvc},
		OperBoxRecognizer:  operBoxRecognizerAdapter{service: recogSvc},
		SmartStagesUpdater: trainingSmartStagesUpdater{service: trainingSvc, afterUpdate: afterSmartUpdate},
		ModuleMissionRunner: moduleMissionRunner{
			paths: cfg.Paths, logger: logger, training: trainingSvc, copilot: copilotSvc, maa: execSvc,
		},
		DeviceProbe:        adbDeviceProbe{},
		FightCallbacks:     schedulerFightCallbacks{path: logPath},
		TaskCallbacks:      asstLog{path: logPath},
		CompletionNotifier: taskCompletionNotifier{service: notifSvc}.Notify,
		MaintenanceGuard:   schedulerMaintenanceGuard{service: maintSvc},
	})
	svc.RestoreFromConfig()
	return svc
}

// --- Mastery adapters ---

type masteryVersionProvider struct{ updates *updates.Service }

func (v masteryVersionProvider) MAAVersion(ctx context.Context) (string, string, error) {
	if v.updates == nil {
		return "", "", fmt.Errorf("未配置 MaaCore 版本读取器")
	}
	info, err := v.updates.GetVersion(ctx)
	if err != nil {
		return "", "", err
	}
	core := strings.TrimPrefix(strings.TrimSpace(info.Core), "v")
	if core == "" {
		return "", "", fmt.Errorf("无法读取 MaaCore 版本")
	}
	return "", core, nil
}

type masteryLogReader struct{ path string }

func (r masteryLogReader) CreateCheckpoint(context.Context) (*mastery.LogCheckpoint, error) {
	info, err := os.Stat(r.path)
	if os.IsNotExist(err) {
		return &mastery.LogCheckpoint{Path: r.path}, nil
	}
	if err != nil {
		return nil, err
	}
	return &mastery.LogCheckpoint{Path: r.path, Size: info.Size()}, nil
}

func (r masteryLogReader) ReadSince(ctx context.Context, cp *mastery.LogCheckpoint, maxBytes int64) (string, error) {
	if err := ctx.Err(); err != nil || cp == nil {
		return "", err
	}
	if maxBytes <= 0 || maxBytes > 4*1024*1024 {
		maxBytes = 4 * 1024 * 1024
	}
	offset := cp.Size
	if info, err := os.Stat(cp.Path); err == nil && info.Size() < offset {
		// Handle asst.log rotation/truncation during a step instead of seeking past EOF.
		offset = 0
	}
	marker := fmt.Sprintf("%s|%d", cp.Path, offset)
	return logtail.ReadAnyMatchingLinesSince(cp.Path, marker, []string{
		maaresults.CallbackMarker,
		"select_training_trainee | oper not found",
	}, 64*1024*1024, maxBytes)
}

type masteryExternalExecution struct{ execution *execution.Manager }

func (e masteryExternalExecution) ExternalExecutionActive(context.Context) bool {
	return e.execution != nil && e.execution.Status().State == "held"
}

type masteryNotifier struct{ notifications *notifications.Service }

func (n masteryNotifier) Notify(ctx context.Context, title, content, level string) error {
	if n.notifications == nil {
		return nil
	}
	if res := n.notifications.Send(ctx, notifications.Message{Title: title, Content: content, Level: level}); !res.Success {
		return fmt.Errorf("%s", res.Message)
	}
	return nil
}

type masteryTrainingProbe struct{ service *skland.Service }

func (p masteryTrainingProbe) TrainingState(ctx context.Context) (mastery.TrainingState, bool) {
	if p.service == nil {
		return mastery.TrainingState{}, false
	}
	s, ok, err := p.service.Training(ctx)
	if err != nil || !ok {
		return mastery.TrainingState{}, false
	}
	return mastery.TrainingState{
		TraineeID:          s.TraineeID,
		TraineeName:        s.TraineeName,
		TrainerID:          s.TrainerID,
		TrainerName:        s.TrainerName,
		RemainSecs:         s.RemainSecs,
		SlotState:          s.SlotState,
		StationedOperators: s.StationedOperators,
		StationedKnown:     s.StationedKnown,
	}, true
}

func (p masteryTrainingProbe) SkillMasteryLevels() map[string]map[string]int {
	if p.service == nil {
		return nil
	}
	snap, ok, err := p.service.Snapshot()
	if err != nil || !ok || len(snap.Characters) == 0 {
		return nil
	}
	out := make(map[string]map[string]int, len(snap.Characters))
	for _, ch := range snap.Characters {
		if ch.ID == "" || len(ch.Skills) == 0 {
			continue
		}
		m := make(map[string]int, len(ch.Skills))
		for _, sk := range ch.Skills {
			if sk.ID == "" {
				continue
			}
			m[sk.ID] = sk.Level
		}
		if len(m) > 0 {
			out[ch.ID] = m
		}
	}
	return out
}

func syncRecognitionFromSkland(recogSvc *recognition.Service, snap skland.Snapshot, logger *slog.Logger) {
	if recogSvc == nil {
		return
	}
	if len(snap.Characters) > 0 {
		ops := make([]recognition.SklandOperatorInput, 0, len(snap.Characters))
		for _, ch := range snap.Characters {
			skills := make([]recognition.SklandSkillInput, 0, len(ch.Skills))
			for _, sk := range ch.Skills {
				skills = append(skills, recognition.SklandSkillInput{ID: sk.ID, Level: sk.Level})
			}
			equips := make([]recognition.SklandEquipInput, 0, len(ch.Equips))
			for _, eq := range ch.Equips {
				equips = append(equips, recognition.SklandEquipInput{
					ID: eq.ID, Name: eq.Name, TypeIcon: eq.TypeIcon, Level: eq.Level, Locked: eq.Locked,
				})
			}
			ops = append(ops, recognition.SklandOperatorInput{
				ID: ch.ID, Name: ch.Name, Rarity: ch.Rarity, Profession: ch.Profession,
				EvolvePhase: ch.EvolvePhase, Level: ch.Level, PotentialRank: ch.PotentialRank,
				FavorPercent: ch.FavorPercent, MainSkillLevel: ch.MainSkillLevel,
				SkinID: ch.SkinID, DefaultEquipID: ch.DefaultEquipID, Skills: skills, Equips: equips,
			})
		}
		if err := recogSvc.SyncOperBoxFromSkland(ops, snap.FetchedAt); err != nil && logger != nil {
			logger.Warn("同步森空岛干员箱到 operbox 失败", "error", err)
		}
	}
	if len(snap.Items) > 0 {
		items := make([]recognition.SklandItemInput, 0, len(snap.Items))
		for _, it := range snap.Items {
			items = append(items, recognition.SklandItemInput{ID: it.ID, Count: it.Count})
		}
		if err := recogSvc.SyncDepotFromSkland(items, snap.FetchedAt); err != nil && logger != nil {
			logger.Warn("同步森空岛仓库材料到 depot 失败", "error", err)
		}
	}
}

type masteryMaterialFarmer struct{ service *training.Service }

func (f masteryMaterialFarmer) SyncMasterySmartStages(materials []mastery.MasteryMaterial, labels []string, clientType string) (mastery.MaterialFarmSyncResult, error) {
	if f.service == nil {
		return mastery.MaterialFarmSyncResult{OpenStages: []mastery.MaterialFarmStage{}, ClosedStages: []mastery.MaterialFarmStage{}, Warnings: []string{}, Ready: true}, nil
	}
	reqs := make([]training.MaterialRequirement, 0, len(materials))
	for _, m := range materials {
		reqs = append(reqs, training.MaterialRequirement{ID: m.ID, Name: m.Name, Count: m.Count})
	}
	res, err := f.service.SyncMasterySmartStages(reqs, labels, clientType)
	if err != nil {
		return mastery.MaterialFarmSyncResult{}, err
	}
	out := mastery.MaterialFarmSyncResult{
		OpenStages:   make([]mastery.MaterialFarmStage, 0, len(res.OpenStages)),
		ClosedStages: make([]mastery.MaterialFarmStage, 0, len(res.ClosedStages)),
		Warnings:     res.Warnings,
		Ready:        res.Ready,
	}
	for _, st := range res.OpenStages {
		out.OpenStages = append(out.OpenStages, mastery.MaterialFarmStage{
			Stage: st.Stage, Times: st.Times, IsActivity: st.IsActivity, ActivityName: st.ActivityName,
		})
	}
	for _, st := range res.ClosedStages {
		out.ClosedStages = append(out.ClosedStages, mastery.MaterialFarmStage{
			Stage: st.Stage, Times: st.Times, IsActivity: st.IsActivity, ActivityName: st.ActivityName,
		})
	}
	return out, nil
}

func newMasteryService(cfg config.Config, logger *slog.Logger, execAdapter maaServiceAdapter, execMgr *execution.Manager, notifSvc *notifications.Service, maintSvc *maintenance.Service, probe masteryTrainingProbe, trainingSvc *training.Service, updatesSvc *updates.Service) *mastery.Service {
	svc := mastery.NewService(mastery.ServiceOptions{
		Paths: cfg.Paths, Logger: logger, Executor: execAdapter, SkillMastery: probe,
		Versions: masteryVersionProvider{updates: updatesSvc}, Logs: masteryLogReader{path: asstLogPath(cfg.Paths)},
		ExternalExecution: masteryExternalExecution{execution: execMgr}, Notifier: masteryNotifier{notifications: notifSvc},
		Training: probe, Farmer: masteryMaterialFarmer{service: trainingSvc}, Maintenance: masteryMaintenanceGuard{service: maintSvc},
		TickInterval: cfg.Tuning.MasteryTick,
	})
	if err := svc.RecoverOnStartup(); err != nil {
		logger.Warn("恢复专精队列状态失败", "error", err)
	}
	svc.StartScheduler(context.Background())
	return svc
}

// --- Telegram Bot command adapter ---

type telegramCommandHandler struct{ app *App }

func (h telegramCommandHandler) TaskStatus(context.Context) notifications.TaskStatus {
	task, sched := h.app.TaskStatus(), h.app.Scheduler.ExecutionStatus()
	out := notifications.TaskStatus{IsRunning: task.IsRunning || sched.IsRunning, TaskName: task.TaskName}
	if sched.IsRunning && sched.CurrentTask != nil && *sched.CurrentTask != "" {
		out.TaskName = *sched.CurrentTask
	}
	if sched.StartTime != nil {
		out.StartTime = sched.StartTime
	} else if cur, ok := h.app.CurrentRun(); ok && cur.StartedAt != nil {
		if parsed, err := time.Parse(time.RFC3339, *cur.StartedAt); err == nil {
			ms := parsed.UnixMilli()
			out.StartTime = &ms
		}
	}
	return out
}

func (h telegramCommandHandler) StopTask(ctx context.Context) notifications.StopResult {
	outcome := h.app.MAAService.StopCurrent(ctx)
	schedStopped := h.app.Scheduler.Stop(ctx)
	msg := outcome.Message
	if schedStopped && !outcome.Success {
		msg = "已终止任务流程"
	}
	return notifications.StopResult{Success: outcome.Success || schedStopped, Message: msg}
}

func (h telegramCommandHandler) ExecuteTask(ctx context.Context, req notifications.TaskRequest) error {
	_, _, err := h.app.MAAService.Run(ctx, maaapp.RunRequest{
		OperationID: "run_task", Command: req.Command, Args: req.Args, TaskName: req.TaskName, TaskType: req.TaskType, Wait: false,
		Input: map[string]any{"command": req.Command, "args": req.Args, "source": "telegram"}, Metadata: map[string]any{"taskName": req.TaskName, "taskType": req.TaskType},
	})
	return err
}

func (h telegramCommandHandler) CaptureScreenshot(ctx context.Context) (string, error) {
	img, err := h.app.WebRTC.Screenshot(ctx)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(img), nil
}

func (h telegramCommandHandler) ScheduleStatus(context.Context) notifications.ScheduleStatus {
	s := h.app.Scheduler.ExecutionStatus()
	out := notifications.ScheduleStatus{IsRunning: s.IsRunning, CurrentStep: s.CurrentStep, TotalSteps: s.TotalSteps, StartTime: s.StartTime}
	if s.ScheduleID != nil {
		out.ScheduleID = *s.ScheduleID
	}
	if s.CurrentTask != nil {
		out.CurrentTask = *s.CurrentTask
	}
	return out
}

func (h telegramCommandHandler) RunFlow(_ context.Context, flowType string, tasks []map[string]any) error {
	scheduleID := "bot-" + flowType
	flow := make([]any, len(tasks))
	for i, t := range tasks {
		flow[i] = t
	}
	go func() {
		res := trackedFlowWrapper{runs: h.app.Runs}.WrapDailyFlow(context.Background(), scheduleID, func(ctx context.Context) scheduler.DailyFlowResult {
			return h.app.Scheduler.StartDailyFlow(ctx, scheduler.DailyFlowRequest{ScheduleID: scheduleID, TaskFlow: flow})
		})
		if !res.Success {
			h.app.logger.Warn("Telegram 流程执行失败", "flowType", flowType, "message", res.Message)
		}
	}()
	return nil
}
