package app

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"sync"

	"github.com/mps233/la-pluma/go/internal/app/activity"
	"github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/appupdate"
	"github.com/mps233/la-pluma/go/internal/app/auth"
	configapp "github.com/mps233/la-pluma/go/internal/app/config"
	connectionapp "github.com/mps233/la-pluma/go/internal/app/connection"
	"github.com/mps233/la-pluma/go/internal/app/copilot"
	"github.com/mps233/la-pluma/go/internal/app/customtools"
	"github.com/mps233/la-pluma/go/internal/app/drops"
	"github.com/mps233/la-pluma/go/internal/app/execution"
	"github.com/mps233/la-pluma/go/internal/app/logs"
	maaapp "github.com/mps233/la-pluma/go/internal/app/maa"
	"github.com/mps233/la-pluma/go/internal/app/maintenance"
	"github.com/mps233/la-pluma/go/internal/app/mastery"
	"github.com/mps233/la-pluma/go/internal/app/notifications"
	"github.com/mps233/la-pluma/go/internal/app/quotes"
	"github.com/mps233/la-pluma/go/internal/app/recognition"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/skland"
	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/app/updates"
	webrtcapp "github.com/mps233/la-pluma/go/internal/app/webrtc"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/assets"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/instancelock"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

type App struct {
	cfg           config.Config
	logger        *slog.Logger
	Runs          *agentrun.Service
	Auth          *auth.Service
	Execution     *execution.Manager
	ConfigStore   *configapp.Storage
	Profiles      *configapp.Profiles
	CLIConfig     *configapp.RuntimeConfig
	MAAService    *maaapp.Service
	Logs          *logs.Service
	Drops         *drops.Service
	Scheduler     *scheduler.Service
	Training      *training.Service
	Activity      *activity.Service
	Copilot       *copilot.Service
	Connection    *connectionapp.Service
	Notifications *notifications.Service
	Quotes        *quotes.Service
	CustomTools   *customtools.Service
	Recognition   *recognition.Service
	Updates       *updates.Service
	AppUpdate     *appupdate.Service
	Maintenance   *maintenance.Service
	Mastery       *mastery.Service
	Skland        *skland.Service
	Assets        *assets.Service
	WebRTC        *webrtcapp.Service
	Bot           *notifications.Bot
	instanceLock  *instancelock.Lock
	closeOnce     sync.Once
}

type TaskStatus struct {
	IsRunning     bool   `json:"isRunning"`
	TaskName      string `json:"taskName,omitempty"`
	TaskType      string `json:"taskType,omitempty"`
	StopRequested bool   `json:"stopRequested"`
	PID           int    `json:"pid,omitempty"`
	StartedAt     string `json:"startedAt,omitempty"`
}

func New(cfg config.Config, logger *slog.Logger) (*App, error) {
	if logger == nil {
		logger = slog.Default()
	}
	if err := jsonstore.EnsureDir(cfg.Paths.DataDir); err != nil {
		return nil, apperrors.WithStatus("LA_PLUMA_DATA_DIR_FAILED", "无法创建数据目录", 500, false, map[string]any{"path": cfg.Paths.DataDir, "error": err.Error()})
	}
	lock, err := instancelock.AcquireAs(filepath.Join(cfg.Paths.DataDir, instancelock.FileName), instanceRole())
	if err != nil {
		return nil, err
	}

	runs := agentrun.New(filepath.Join(cfg.Paths.DataDir, "agent-runs.json"), logger)
	if _, err := runs.Initialize(); err != nil {
		logger.Error("agent run store unavailable", "error", err)
	}
	authSvc := auth.NewService(auth.Options{Paths: cfg.Paths})
	host, _ := os.Hostname()
	if host == "" {
		host = "la-pluma"
	}
	execMgr := execution.NewManager(filepath.Join(cfg.Paths.DataDir, "maa-execution.lock"), host, logger)
	worker := maaworker.NewClient(nil)
	maaSvc := maaapp.NewService(cfg, logger, worker, execMgr, runs)
	maaAdapter := maaServiceAdapter{service: maaSvc}
	logSvc := logs.NewPersistent(cfg.LogBufferSize, filepath.Join(cfg.Paths.DataDir, "realtime-logs.json"))
	cfgStore := configapp.NewStorage(cfg.Paths)
	profiles := configapp.NewProfiles(cfg.Paths.UserConfigDir())
	cliCfg := configapp.NewRuntimeConfig(cfg.Paths.UserConfigDir())
	cliCfg.ApplyNetworkConfig()
	maaSvc.SetConnectionResolver(func() maaworker.ConnectionParams {
		profile, _ := profiles.Load(configapp.DefaultProfileName)
		resolved, _ := configapp.ResolveConnection(profile, nil)
		connCfg, _ := profile["config"].(string)
		gpuOCR, _ := profile["gpu_ocr"].(string)
		deployPause, _ := profile["deployment_with_pause"].(bool)
		adbLite, _ := profile["adb_lite_enabled"].(bool)
		var extras map[string]json.RawMessage
		if rawExt, ok := profile["connection_extras"].(map[string]any); ok && len(rawExt) > 0 {
			extras = make(map[string]json.RawMessage, len(rawExt))
			for k, v := range rawExt {
				if encoded, err := json.Marshal(v); err == nil && len(encoded) > 0 {
					extras[k] = encoded
				}
			}
		}
		return maaworker.ConnectionParams{
			ADBPath:             resolved.ADBPath,
			Address:             resolved.Address,
			Config:              connCfg,
			TouchMode:           resolved.TouchMode,
			ClientType:          resolved.ClientType,
			GPUOCR:              gpuOCR,
			DeploymentWithPause: deployPause,
			AdbLiteEnabled:      adbLite,
			ConnectionExtras:    extras,
		}
	})
	dropSvc := drops.NewWithOptions(cfg.Paths, drops.Options{
		TimeZone: cfg.Tuning.TimeZone,
		StatsTTL: cfg.Tuning.DropStatsTTL,
		Materials: func() (map[string]drops.MaterialInfo, error) {
			return drops.LoadMaterials(cfg.Paths.MaaResourceDir())
		},
	})
	trainingSvc := training.NewWithOptions(training.Options{Paths: cfg.Paths, Logger: logger, Fetcher: trainingMaterialFetcher{paths: cfg.Paths}})
	copilotSvc := copilot.NewWithOptions(copilot.ServiceOptions{
		Paths: cfg.Paths, Logger: logger, Executor: maaAdapter, DropRecorder: dropsRecorder{service: dropSvc},
		BattleSampler: newCopilotBattleSampler(cfg.Paths), BattleOCRDisabled: cfg.Tuning.BattleOCRDisabled, BattleInterval: cfg.Tuning.BattleOCRInterval,
	})
	maaSvc.SetCopilotURIResolver(copilotSvc.ResolveCopilotURI)
	activitySvc := activity.NewWithOptions(activity.Options{
		Paths: cfg.Paths, Logger: logger, ConfigLoader: cfgStore, Executor: maaAdapter,
		PlanProvider: activityCopilotAdapter{service: copilotSvc}, PlanExecutor: activityCopilotAdapter{service: copilotSvc},
		CurrentMapPreparer: activityCurrentMapPreparer{}, LeaseRunner: activityLeaseRunner{},
		NavigationLog: asstLog{path: asstLogPath(cfg.Paths)},
	})
	assetCfg := assets.Config{Logger: logger, WebPEncoder: assets.NewDefaultWebPEncoder(), WebPConcurrency: cfg.Tuning.AssetWebPConcurrency}
	if cfg.Tuning.AssetWebPDisabled {
		assetCfg.WebPEncoder = nil
	}
	notifSvc := notifications.New(notifications.Options{Paths: cfg.Paths, Logger: logger})
	if loaded, err := notifSvc.Load(); err == nil {
		notifSvc.SetConfig(loaded)
	}
	updatesSvc := updates.NewWithOptions(updates.Options{
		Paths:       cfg.Paths,
		Logger:      logger,
		CoreVersion: maaSvc.CoreVersion,
		OnCoreUpdated: func(ctx context.Context) {
			_ = maaSvc.RestartWorker(ctx)
		},
		OnResourcesUpdated: func() {
			_ = maaSvc.RestartWorker(context.Background())
			copilotSvc.Resource().ClearCache()
			activitySvc.ClearResourceCache()
		},
	})
	recogSvc := recognition.New(recognition.Options{Paths: cfg.Paths, Logger: logger})
	maintSvc := maintenance.New(maintenance.Options{Paths: cfg.Paths, Logger: logger})
	var masterySvc *mastery.Service
	sklandSvc := skland.NewService(skland.Options{
		Paths:         cfg.Paths,
		Logger:        logger,
		Notifier:      masteryNotifier{notifications: notifSvc},
		DefaultUserID: authSvc.FirstAdminUserID,
		OnSync: func(snap skland.Snapshot) {
			syncRecognitionFromSkland(recogSvc, snap, logger)
			if (len(snap.Items) > 0 || len(snap.Characters) > 0) && trainingSvc != nil {
				if err := trainingSvc.UpdateSmartTrainingStages(); err != nil {
					logger.Warn("森空岛同步后更新智能养成关卡失败", "error", err)
				}
			}
			if masterySvc != nil {
				masterySvc.SyncFromSkland(context.Background())
			}
		},
	})
	schedulerSvc := newScheduler(cfg, logger, runs, maaSvc, dropSvc, trainingSvc, copilotSvc, activitySvc, recogSvc, notifSvc, maintSvc, cfgStore, updatesAutoUpdater{service: updatesSvc}, profiles, func() {
		if masterySvc != nil {
			masterySvc.SyncFromSkland(context.Background())
		}
	})
	masterySvc = newMasteryService(cfg, logger, maaAdapter, execMgr, notifSvc, maintSvc, masteryTrainingProbe{service: sklandSvc}, trainingSvc, updatesSvc)
	sklandSvc.StartAutoSync(context.Background())

	maaSvc.SetLineHandler(func(stream, line string) {
		runID, opID := "", ""
		if cur, ok := runs.Current(); ok {
			runID, opID = cur.RunID, cur.OperationID
		}
		logSvc.AppendLineWithRun(stream, line, runID, opID)
	})

	a := &App{
		cfg: cfg, logger: logger, Runs: runs, Auth: authSvc, Execution: execMgr, ConfigStore: cfgStore, Profiles: profiles, CLIConfig: cliCfg,
		MAAService: maaSvc, Logs: logSvc, Drops: dropSvc, Scheduler: schedulerSvc, Training: trainingSvc,
		Activity: activitySvc, Copilot: copilotSvc, Connection: connectionapp.New(connectionapp.Options{Logger: logger, BundledADBPath: cfg.Tuning.BundledADBPath}),
		Notifications: notifSvc, Quotes: quotes.New(cfg.Paths, logger), CustomTools: customtools.New(cfg.Paths, maaAdapter),
		Recognition: recogSvc, Updates: updatesSvc, AppUpdate: appupdate.New(appupdate.Options{Repo: cfg.Tuning.UpdateRepo}), Maintenance: maintSvc, Mastery: masterySvc, Skland: sklandSvc,
		Assets: assets.NewService(cfg.Paths, assetCfg), WebRTC: webrtcapp.New(cfg, logger), instanceLock: lock,
	}
	a.Bot = notifications.NewBot(notifications.BotOptions{Paths: cfg.Paths, Connection: cfg.Tuning, Logger: logger, Handler: telegramCommandHandler{app: a}})
	if err := a.ConfigureTelegramBot(context.Background(), notifSvc.GetConfig()); err != nil {
		logger.Warn("Telegram Bot 启动失败", "error", err)
	}
	return a, nil
}

func (a *App) ConfigureTelegramBot(ctx context.Context, cfg notifications.Config) error {
	if a.Bot == nil {
		return nil
	}
	botCfg := notifications.BotConfigFromChannel(cfg.Channels["telegram"])
	if !cfg.Enabled {
		botCfg.Enabled = false
	}
	if a.Profiles != nil {
		if profile, err := a.Profiles.Load(configapp.DefaultProfileName); err == nil {
			if resolved, err := configapp.ResolveConnection(profile, nil); err == nil {
				botCfg.ADBPath, botCfg.ADBAddress = resolved.ADBPath, resolved.Address
			}
		}
	}
	_ = a.Bot.Stop(ctx)
	return a.Bot.Init(context.Background(), botCfg)
}

func (a *App) Config() config.Config { return a.cfg }

func (a *App) TaskStatus() TaskStatus {
	if a.MAAService != nil {
		if running, name := a.MAAService.TaskRunning(); running {
			return TaskStatus{IsRunning: true, TaskName: name}
		}
	}
	return TaskStatus{}
}

func (a *App) CurrentRun() (domainrun.DTO, bool) { return a.Runs.Current() }

func (a *App) LatestTerminalRun() (domainrun.DTO, bool) {
	list := a.Runs.List()
	for i := len(list) - 1; i >= 0; i-- {
		if list[i].State.Terminal() {
			return list[i], true
		}
	}
	return domainrun.DTO{}, false
}

func (a *App) LeaseSnapshot() map[string]any {
	s := a.Execution.Status()
	return map[string]any{"state": s.State, "lockPath": s.LockPath, "owner": s.Owner}
}

func (a *App) Close(ctx context.Context) error {
	var first error
	record := func(err error) {
		if err != nil && first == nil {
			first = err
		}
	}
	a.closeOnce.Do(func() {
		if a.Bot != nil {
			record(a.Bot.Stop(ctx))
		}
		if cur, ok := a.Runs.Current(); ok {
			if scope, exists := a.Runs.Scope(cur.RunID); exists {
				_, err := scope.Interrupt("server_shutdown")
				record(err)
			}
		}
		a.Execution.CloseAdmission("server_shutdown")
		if a.Scheduler != nil {
			a.Scheduler.Close()
		}
		if a.Mastery != nil {
			a.Mastery.StopScheduler()
		}
		if a.Skland != nil {
			a.Skland.StopAutoSync()
		}
		if err := a.MAAService.Close(ctx); err != nil {
			first = err
		}
		record(a.WebRTC.Stop(ctx))
		record(a.Runs.Flush())
		if a.Logs != nil {
			record(a.Logs.Close())
		}
		record(a.instanceLock.Release())
	})
	return first
}

func instanceRole() string {
	if exe, err := os.Executable(); err == nil && exe != "" {
		return filepath.Base(exe)
	}
	return "la-pluma"
}
