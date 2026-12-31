package scheduler

import (
	"context"
	"log/slog"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
)

const (
	DefaultClientType    = "Official"
	AutoUpdateScheduleID = "auto-update"
)

type TaskExecutor interface {
	RunTask(ctx context.Context, taskConfig map[string]any, wait bool) (domainrun.DTO, error)
	RunCommand(ctx context.Context, command string, args []string, taskName, taskType string, wait bool) (domainrun.DTO, error)
	Stop(ctx context.Context) error
}

type DropRecorder interface{ RecordDrops(payload any) error }
type AutoUpdater interface {
	Run(ctx context.Context, config map[string]any) error
}
type ConfigSource interface {
	Load(configType string) (map[string]any, error)
}
type SmartStagesUpdater interface{ UpdateSmartTrainingStages() error }
type SmartStageProgressRecorder interface {
	RecordSmartStageProgress(stage string, completedRuns int) error
}
type ModuleMissionRunOutcome struct {
	TaskName string
	Stage    string
	Times    int
	Status   string // "success" | "failed" | "skipped"
	Message  string
	Error    string
}
type ModuleMissionRunner interface {
	RunPendingModuleMissions(ctx context.Context, defaults ConnectionDefaults) ([]ModuleMissionRunOutcome, bool)
}
type DepotRecognizer interface {
	RecognizeDepot(ctx context.Context) error
}
type OperBoxRecognizer interface {
	RecognizeOperBox(ctx context.Context) error
}
type StageOpenChecker interface {
	IsStageOpen(stage, clientType string) (bool, string)
}

type TaskCallbackReader interface {
	Checkpoint(ctx context.Context) string
	Log(ctx context.Context, checkpoint string) string
}

type FightCallbackReader interface {
	Checkpoint(ctx context.Context) string
	Summary(ctx context.Context, checkpoint string) *FightCallbackResult
}

type FightCallbackResult struct {
	Stage              string
	SanityUsed         float64
	Items              []FightDropItem
	Battles            int
	RemainingSanity    float64
	HasRemainingSanity bool
}

type DeviceProbe interface {
	TestConnection(ctx context.Context, adbPath, address string) error
	GameForeground(ctx context.Context, adbPath, address, clientType string) (bool, string, error)
	CaptureScreen(ctx context.Context, adbPath, address string) error
}

type ConnectionDefaults struct {
	ADBPath    string `json:"adbPath,omitempty"`
	Address    string `json:"address,omitempty"`
	ClientType string `json:"clientType,omitempty"`
}

type MaintenanceWindow struct {
	ID         string    `json:"id,omitempty"`
	Title      string    `json:"title"`
	UpdateType string    `json:"updateType,omitempty"`
	URL        string    `json:"url,omitempty"`
	StartAt    time.Time `json:"startAt"`
	EndAt      time.Time `json:"endAt"`
}

type MaintenanceGuard interface {
	ActiveMaintenance(ctx context.Context, clientType string) (*MaintenanceWindow, bool)
}

type DeferredSchedule struct {
	ScheduleID string `json:"scheduleId"`
	DeferredAt string `json:"deferredAt"`
	ResumeAt   string `json:"resumeAt"`
	Reason     string `json:"reason"`
}

type Options struct {
	Logger                     *slog.Logger
	Paths                      config.Paths
	ConfigSource               ConfigSource
	ConnectionDefaults         ConnectionDefaults
	ConnectionDefaultsProvider func() ConnectionDefaults
	DropRecorder               DropRecorder
	AutoUpdater                AutoUpdater
	StageOpenChecker           StageOpenChecker
	OnProgress                 func(progress map[string]any, taskResults []ScheduleTaskResult)
	Now                        func() time.Time
	Delay                      func(ctx context.Context, duration time.Duration) bool
	DisableCronSchedule        bool
	WrapDailyFlow              func(ctx context.Context, scheduleID string, run func(context.Context) DailyFlowResult) DailyFlowResult
	ResolveStage               func(stage, clientType string) string
	ActivityEndTime            func(ctx context.Context, clientType string) *time.Time
	StageCostLookup            func(stage string) float64
	DepotRecognizer            DepotRecognizer
	OperBoxRecognizer          OperBoxRecognizer
	SmartStagesUpdater         SmartStagesUpdater
	ModuleMissionRunner        ModuleMissionRunner
	CompletionNotifier         func(ctx context.Context, scheduleID string, summary *ExecutionSummary) error
	DeviceProbe                DeviceProbe
	FightCallbacks             FightCallbackReader
	TaskCallbacks              TaskCallbackReader
	MaintenanceGuard           MaintenanceGuard
}

type GameZone struct {
	UTCOffsetHours int
	TimeZone       string
}

type NormalizedFightStage struct {
	Stage    string
	Times    string
	TimesRaw any
}

type ScheduleResult struct {
	Success bool     `json:"success"`
	Message string   `json:"message,omitempty"`
	Times   []string `json:"times,omitempty"`
}

type ScheduleState struct {
	ScheduleID string   `json:"scheduleId"`
	Times      []string `json:"times"`
	Count      int      `json:"count"`
}

type AutoUpdateStatus struct {
	Enabled bool    `json:"enabled"`
	Time    *string `json:"time"`
}

type SetupAutoUpdateResult struct {
	Success bool           `json:"success"`
	Message string         `json:"message,omitempty"`
	Config  map[string]any `json:"config,omitempty"`
}

type ValidationResult struct {
	Success bool           `json:"success"`
	Message string         `json:"message,omitempty"`
	Details map[string]any `json:"details,omitempty"`
}

type PlanPreAction struct {
	Action string `json:"action"`
}

type PlanStep struct {
	Index       int             `json:"index"`
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Command     string          `json:"command"`
	Args        []string        `json:"args"`
	DynamicTask bool            `json:"dynamicTask"`
	TaskConfig  map[string]any  `json:"taskConfig,omitempty"`
	PreActions  []PlanPreAction `json:"preActions,omitempty"`
}

type PlanResult struct {
	Success    bool           `json:"success"`
	Message    string         `json:"message,omitempty"`
	TotalSteps int            `json:"totalSteps,omitempty"`
	Steps      []PlanStep     `json:"steps,omitempty"`
	Details    map[string]any `json:"details,omitempty"`
}

type CommandSpec struct {
	Command    string
	Args       []string
	TaskConfig map[string]any
}

type FightDropItem struct {
	ItemID string  `json:"itemId,omitempty"`
	Name   string  `json:"name"`
	Count  float64 `json:"count"`
}

type RecruitSummary struct {
	Stars any `json:"stars"`
	Tags  any `json:"tags"`
	State any `json:"state,omitempty"`
}

type TaskSummary struct {
	Task         string           `json:"task,omitempty"`
	Stage        string           `json:"stage,omitempty"`
	Times        string           `json:"times,omitempty"`
	Drops        string           `json:"drops,omitempty"`
	DropItems    []FightDropItem  `json:"dropItems,omitempty"`
	Medicine     string           `json:"medicine,omitempty"`
	Stone        string           `json:"stone,omitempty"`
	Duration     string           `json:"duration,omitempty"`
	Recruits     []RecruitSummary `json:"recruits,omitempty"`
	RecruitCount *int             `json:"recruitCount,omitempty"`
	RefreshCount *int             `json:"refreshCount,omitempty"`
	Infrast      string           `json:"infrast,omitempty"`
	Sanity       float64          `json:"sanity,omitempty"`
}

type FightReportResult struct {
	Provider string `json:"provider"`
	Stage    string `json:"stage"`
	Status   string `json:"status"`
	Message  string `json:"message"`
}

type TaskActionResult struct {
	Task                 string    `json:"task,omitempty"`
	Action               string    `json:"action"`
	Status               string    `json:"status"`
	Message              string    `json:"message"`
	Stage                string    `json:"stage,omitempty"`
	Times                float64   `json:"times,omitempty"`
	DropCount            int       `json:"dropCount,omitempty"`
	Drops                string    `json:"drops,omitempty"`
	Medicine             float64   `json:"medicine,omitempty"`
	Stone                float64   `json:"stone,omitempty"`
	Sanity               float64   `json:"sanity,omitempty"`
	Duration             string    `json:"duration,omitempty"`
	SanityDepleted       bool      `json:"sanityDepleted,omitempty"`
	StartedCount         int       `json:"startedCount,omitempty"`
	CollectedCount       int       `json:"collectedCount,omitempty"`
	ExpeditedCount       int       `json:"expeditedCount,omitempty"`
	RefreshCount         int       `json:"refreshCount,omitempty"`
	HighestLevel         int       `json:"highestLevel,omitempty"`
	PreservedTags        []string  `json:"preservedTags,omitempty"`
	ConfiguredFacilities *[]string `json:"configuredFacilities,omitempty"`
	ObservedFacilities   []string  `json:"observedFacilities,omitempty"`
	RewardCollected      bool      `json:"rewardCollected,omitempty"`
	RotationApplied      bool      `json:"rotationApplied,omitempty"`
	DroneUsed            bool      `json:"droneUsed,omitempty"`
	CluesReceived        int       `json:"cluesReceived,omitempty"`
	CluesSent            int       `json:"cluesSent,omitempty"`
	ClueExchange         bool      `json:"clueExchange,omitempty"`
	TrainingContinued    bool      `json:"trainingContinued,omitempty"`
	TrainingCompleted    bool      `json:"trainingCompleted,omitempty"`
	TrainingProcessing   bool      `json:"trainingProcessing,omitempty"`
	VisitedCount         int       `json:"visitedCount,omitempty"`
	CreditCollected      bool      `json:"creditCollected,omitempty"`
	PurchasedCount       int       `json:"purchasedCount,omitempty"`
	NoMoney              bool      `json:"noMoney,omitempty"`
	VisitLimited         bool      `json:"visitLimited,omitempty"`
	NoFriends            bool      `json:"noFriends,omitempty"`
}

type TaskErrorEntry struct {
	Task  string `json:"task,omitempty"`
	Error string `json:"error"`
}

type ScheduleTaskResult struct {
	ID         string `json:"id"`
	Name       string `json:"name,omitempty"`
	State      string `json:"state"`
	StartedAt  string `json:"startedAt"`
	FinishedAt string `json:"finishedAt,omitempty"`
}

type ExecutionSummary struct {
	SuccessCount int                  `json:"successCount"`
	FailedCount  int                  `json:"failedCount"`
	SkippedCount int                  `json:"skippedCount"`
	DurationMS   int64                `json:"durationMs"`
	Summaries    []TaskSummary        `json:"summaries"`
	Reports      []FightReportResult  `json:"reports"`
	Actions      []TaskActionResult   `json:"actions"`
	TaskResults  []ScheduleTaskResult `json:"taskResults"`
	Errors       []TaskErrorEntry     `json:"errors"`
	Warnings     []string             `json:"warnings"`
}

type ExecutionStatus struct {
	IsRunning          bool    `json:"isRunning"`
	ScheduleID         *string `json:"scheduleId"`
	CurrentStep        int     `json:"currentStep"`
	TotalSteps         int     `json:"totalSteps"`
	CurrentTask        *string `json:"currentTask"`
	CurrentTaskID      *string `json:"currentTaskId,omitempty"`
	Message            string  `json:"message"`
	StartTime          *int64  `json:"startTime"`
	ShouldStop         bool    `json:"shouldStop"`
	HasLastResult      bool    `json:"hasLastResult"`
	LastResultRevision int64   `json:"lastResultRevision"`
	LastResult         any     `json:"lastResult,omitempty"`
	HasLiveResult      bool    `json:"hasLiveResult,omitempty"`
	LiveResultRevision int64   `json:"liveResultRevision,omitempty"`
	LiveResult         any     `json:"liveResult,omitempty"`
}

type DailyFlowRequest struct {
	ScheduleID string
	TaskFlow   any
	DryRun     bool
	ResumeFrom int
}

type DailyFlowResult struct {
	Success    bool              `json:"success"`
	Message    string            `json:"message,omitempty"`
	Stopped    bool              `json:"stopped,omitempty"`
	Busy       bool              `json:"busy,omitempty"`
	Owner      any               `json:"owner,omitempty"`
	Summary    *ExecutionSummary `json:"summary,omitempty"`
	RunID      string            `json:"runId,omitempty"`
	ScheduleID string            `json:"scheduleId,omitempty"`
	DryRun     bool              `json:"dryRun,omitempty"`
	TotalSteps int               `json:"totalSteps,omitempty"`
	Plan       []PlanStep        `json:"plan,omitempty"`
}

type RestoreEntry struct {
	Restored bool   `json:"restored"`
	Message  string `json:"message,omitempty"`
	Error    string `json:"error,omitempty"`
}

type RestoreSummary struct {
	Schedule   RestoreEntry `json:"schedule"`
	AutoUpdate RestoreEntry `json:"autoUpdate"`
}
