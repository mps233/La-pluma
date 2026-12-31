package activity

import (
	"context"

	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	prtsinfra "github.com/mps233/la-pluma/go/internal/infra/prts"
)

const DefaultClientType = "Official"

type HTTPClient = prtsinfra.HTTPClient

type StageDetail struct {
	Value             string `json:"value"`
	Display           string `json:"display,omitempty"`
	Drop              string `json:"drop,omitempty"`
	OrundumEfficiency string `json:"orundumEfficiency,omitempty"`
}

type StageActivity struct {
	Code            string        `json:"code"`
	Name            string        `json:"name"`
	Source          string        `json:"source"`
	StartTime       int64         `json:"startTime"`
	EndTime         *int64        `json:"endTime"`
	Stages          []string      `json:"stages"`
	StageDetails    []StageDetail `json:"stageDetails,omitempty"`
	MinimumRequired any           `json:"minimumRequired"`
}

type PenguinActivity struct {
	Code      string   `json:"code"`
	Name      string   `json:"name"`
	Source    string   `json:"source"`
	StartTime int64    `json:"startTime"`
	EndTime   *int64   `json:"endTime"`
	Stages    []string `json:"stages"`
}

type Failure struct {
	Source  string `json:"source"`
	Message string `json:"message"`
}

type Info struct {
	Code          *string       `json:"code"`
	Name          *string       `json:"name"`
	Source        *string       `json:"source"`
	StartTime     any           `json:"startTime,omitempty"`
	EndTime       any           `json:"endTime,omitempty"`
	Stages        []string      `json:"stages"`
	StageDetails  []StageDetail `json:"stageDetails,omitempty"`
	Timestamp     *int64        `json:"timestamp,omitempty"`
	TTL           *int64        `json:"ttl,omitempty"`
	Status        string        `json:"status,omitempty"`
	DataUpdatedAt *int64        `json:"dataUpdatedAt,omitempty"`
	LastSuccessAt *int64        `json:"lastSuccessAt,omitempty"`
	Failure       *Failure      `json:"failure,omitempty"`
}

type NavigationActivity struct {
	Code   *string  `json:"code"`
	Name   *string  `json:"name"`
	Source *string  `json:"source"`
	Stages []string `json:"stages"`
}

type NavigationInfo struct {
	Source        string `json:"source"`
	StageFile     string `json:"stageFile"`
	StageCount    int    `json:"stageCount"`
	EntryTask     string `json:"entryTask"`
	SpecialStages bool   `json:"specialStages,omitempty"`
}

type NavigationResult struct {
	State      string             `json:"state"`
	CanPrepare bool               `json:"canPrepare"`
	CanRun     bool               `json:"canRun"`
	ReasonCode *string            `json:"reasonCode"`
	Reason     string             `json:"reason"`
	Activity   NavigationActivity `json:"activity"`
	Navigation *NavigationInfo    `json:"navigation"`
}

type MissingOperatorInfo struct {
	Names         []string `json:"names"`
	Count         int      `json:"count"`
	MissingGroups int      `json:"missingGroups"`
	Unknown       bool     `json:"unknown,omitempty"`
}

type CombatCopilotPreferences struct {
	Raid                    string `json:"raid"`
	LoopTimes               any    `json:"loopTimes"`
	IgnoreRequirements      bool   `json:"ignoreRequirements"`
	UseSanityPotion         bool   `json:"useSanityPotion"`
	AddTrust                bool   `json:"addTrust"`
	FormationIndex          any    `json:"formationIndex"`
	SupportUsage            any    `json:"supportUsage"`
	SupportName             any    `json:"supportName"`
	AllowOneMissingOperator bool   `json:"allowOneMissingOperator"`
	FormationMode           string `json:"formationMode"`
}

func (p CombatCopilotPreferences) Map() map[string]any {
	return map[string]any{
		"raid": p.Raid, "loopTimes": p.LoopTimes, "ignoreRequirements": p.IgnoreRequirements,
		"useSanityPotion": p.UseSanityPotion, "addTrust": p.AddTrust, "formationIndex": p.FormationIndex,
		"supportUsage": p.SupportUsage, "supportName": p.SupportName,
		"allowOneMissingOperator": p.AllowOneMissingOperator, "formationMode": p.FormationMode,
	}
}

type SelectionContext struct {
	Preferences     CombatCopilotPreferences
	OwnedOperators  map[string]struct{}
	UsableOperators map[string]struct{}
}

type CopilotCandidate struct {
	ID                   int      `json:"id"`
	URI                  string   `json:"uri"`
	Stage                string   `json:"stage"`
	Title                string   `json:"title"`
	StageName            string   `json:"stageName"`
	PresetFormation      bool     `json:"presetFormation"`
	Uploader             *string  `json:"uploader"`
	UploadTime           *string  `json:"uploadTime"`
	RatingLevel          float64  `json:"ratingLevel"`
	RatingRatio          float64  `json:"ratingRatio"`
	NotEnoughRating      bool     `json:"notEnoughRating"`
	HotScore             float64  `json:"hotScore"`
	Views                float64  `json:"views"`
	MissingOperators     []string `json:"missingOperators"`
	MissingOperatorCount int      `json:"missingOperatorCount"`
	RequiresSupport      bool     `json:"requiresSupport"`
	Allowed              bool     `json:"allowed"`
}

type CopilotSetMember struct {
	ID                   int      `json:"id"`
	Stage                *string  `json:"stage"`
	RatingLevel          float64  `json:"ratingLevel"`
	RatingRatio          float64  `json:"ratingRatio"`
	NotEnoughRating      bool     `json:"notEnoughRating"`
	MissingOperators     []string `json:"missingOperators"`
	MissingOperatorCount int      `json:"missingOperatorCount"`
	RequiresSupport      bool     `json:"requiresSupport"`
	Allowed              bool     `json:"allowed"`
}

type CopilotSetScore struct {
	RatingScore       float64 `json:"ratingScore"`
	RatingRatio       float64 `json:"ratingRatio"`
	UnratedMainStages int     `json:"unratedMainStages"`
}

type CopilotSetMatch struct {
	ID                string             `json:"id"`
	Name              string             `json:"name"`
	Creator           *string            `json:"creator"`
	UpdatedAt         *string            `json:"updatedAt"`
	Stages            []string           `json:"stages"`
	Members           []CopilotSetMember `json:"members"`
	RatingScore       float64            `json:"ratingScore"`
	RatingRatio       float64            `json:"ratingRatio"`
	UnratedMainStages int                `json:"unratedMainStages"`
	Source            string             `json:"source"`
}

type StageCandidateResult struct {
	Stage      string             `json:"stage"`
	StageID    *string            `json:"stageId"`
	Query      *string            `json:"query"`
	Candidates []CopilotCandidate `json:"candidates"`
	Error      string             `json:"error,omitempty"`
}

type DiscoveryExecution struct {
	Mode       string `json:"mode"`
	Executable bool   `json:"executable"`
}

type DiscoverySource struct {
	Provider string `json:"provider"`
	Endpoint string `json:"endpoint"`
	OrderBy  string `json:"orderBy"`
}

type Candidates struct {
	Execution      DiscoveryExecution     `json:"execution"`
	Source         DiscoverySource        `json:"source"`
	Ranking        []string               `json:"ranking"`
	Preflight      NavigationResult       `json:"preflight"`
	State          string                 `json:"state"`
	Reason         string                 `json:"reason,omitempty"`
	Stages         []StageCandidateResult `json:"stages"`
	MatchingSet    *CopilotSetMatch       `json:"matchingSet,omitempty"`
	MatchingSets   []CopilotSetMatch      `json:"matchingSets,omitempty"`
	NavigationMode string                 `json:"navigationMode,omitempty"`
}

type PreparationTask struct {
	Name   string         `json:"name"`
	Type   string         `json:"type"`
	Params map[string]any `json:"params"`
}

type RunPlanEntry struct {
	CopilotID        int      `json:"copilotId"`
	URI              string   `json:"uri"`
	DisplayStage     string   `json:"displayStage"`
	Mode             string   `json:"mode"`
	PresetFormation  bool     `json:"presetFormation"`
	Title            string   `json:"title"`
	RatingLevel      float64  `json:"ratingLevel"`
	RatingRatio      float64  `json:"ratingRatio"`
	MissingOperators []string `json:"missingOperators"`
	RequiresSupport  bool     `json:"requiresSupport"`
}

type RunPlan struct {
	State                     string              `json:"state"`
	Reason                    string              `json:"reason,omitempty"`
	Activity                  *NavigationActivity `json:"activity,omitempty"`
	Entries                   []RunPlanEntry      `json:"entries"`
	NavigationMode            string              `json:"navigationMode,omitempty"`
	RequiresUserOnActivityMap bool                `json:"requiresUserOnActivityMap,omitempty"`
	CurrentMapResource        any                 `json:"currentMapResource,omitempty"`
}

type CompletionEntry struct {
	Key               string `json:"key,omitempty"`
	ItemIndex         int    `json:"itemIndex,omitempty"`
	CopilotID         int    `json:"copilotId,omitempty"`
	OriginalCopilotID int    `json:"originalCopilotId,omitempty"`
	StageID           string `json:"stageId,omitempty"`
	Mode              string `json:"mode,omitempty"`
	DisplayStage      string `json:"displayStage,omitempty"`
	Stage             string `json:"stage,omitempty"`
	Success           *bool  `json:"success,omitempty"`
	Error             string `json:"error,omitempty"`
}

type ProgressSummary struct {
	Known           bool     `json:"known"`
	Complete        bool     `json:"complete"`
	CompletedStages []string `json:"completedStages"`
	TotalStages     int      `json:"totalStages"`
	Source          string   `json:"source"`
}

type ActivityProgressEntry struct {
	Stages    []string `json:"stages"`
	UpdatedAt string   `json:"updatedAt,omitempty"`
}

type ActivityProgress map[string]ActivityProgressEntry

type ActivitySubstitution struct {
	ItemIndex         int      `json:"itemIndex"`
	Stage             string   `json:"stage"`
	Mode              string   `json:"mode"`
	OriginalCopilotID int      `json:"originalCopilotId"`
	CopilotID         int      `json:"copilotId"`
	Title             string   `json:"title,omitempty"`
	MissingOperators  []string `json:"missingOperators,omitempty"`
}

type ActivitySkippedStage struct {
	ItemIndex        int      `json:"itemIndex"`
	Stage            string   `json:"stage"`
	Mode             string   `json:"mode"`
	CopilotID        int      `json:"copilotId"`
	Reason           string   `json:"reason"`
	MissingOperators []string `json:"missingOperators,omitempty"`
}

type PlanItem struct {
	ID              int    `json:"id"`
	StageID         string `json:"stageId"`
	Stage           string `json:"stage"`
	PresetFormation bool   `json:"presetFormation"`
	SupportsRaid    bool   `json:"supportsRaid"`
}

type PlanEntry struct {
	Key               string `json:"key,omitempty"`
	ItemIndex         int    `json:"itemIndex"`
	CopilotID         int    `json:"copilotId"`
	OriginalCopilotID int    `json:"originalCopilotId,omitempty"`
	StageID           string `json:"stageId,omitempty"`
	DisplayStage      string `json:"displayStage"`
	Mode              string `json:"mode,omitempty"`
	PresetFormation   bool   `json:"presetFormation,omitempty"`
}

type Plan struct {
	SetID   string      `json:"setId"`
	Name    string      `json:"name"`
	Items   []PlanItem  `json:"items,omitempty"`
	Entries []PlanEntry `json:"entries"`
}

type ExecutionResult struct {
	Results []CompletionEntry `json:"results"`
	Data    map[string]any    `json:"-"`
}

type Lifecycle struct {
	RunID      string
	OnStarted  func()
	OnProgress func(progress any, taskResults []any) any
}

type SetExecutionOptions struct {
	SetID, Raid, ClientType string
	SelectedIndexes         []int
	Options                 map[string]any
}

type LeaseRequest struct{ Source, TaskName, Command string }

type PlanExecution struct {
	SetID, Raid     string
	SelectedIndexes []int
	Options         map[string]any
	Lifecycle       *Lifecycle
	Plan            *Plan
}

type EntriesExecution struct {
	PlanID, Name string
	Entries      []PlanEntry
	Options      map[string]any
	Lifecycle    *Lifecycle
}

type PartialResultsError interface{ ActivityPartialResults() []CompletionEntry }
type PlanProvider interface {
	BuildPlan(ctx context.Context, setId, raid string) (Plan, error)
}
type PlanExecutor interface {
	ExecutePlan(ctx context.Context, request PlanExecution) (*ExecutionResult, error)
	ExecuteSelectedEntries(ctx context.Context, request EntriesExecution) (*ExecutionResult, error)
}
type Executor interface {
	RunTask(ctx context.Context, taskConfig map[string]any, wait bool) (domainrun.DTO, error)
	RunCommand(ctx context.Context, command string, args []string, taskName, taskType string, wait bool) (domainrun.DTO, error)
	Stop(ctx context.Context) error
}
type UntrackedExecutor interface {
	RunCommandUntracked(ctx context.Context, command string, args []string) (domainrun.DTO, error)
}
type UserResourceExecutor interface {
	RunUserTask(ctx context.Context, taskConfig map[string]any, wait bool) (domainrun.DTO, error)
}
type Preflight interface {
	Check(ctx context.Context, clientType string) (NavigationResult, error)
}
type LeaseRunner interface {
	Run(ctx context.Context, request LeaseRequest, fn func(ctx context.Context) error) error
}
type ResourceUpdater interface {
	Update(ctx context.Context) (map[string]any, error)
}
type CurrentMapPreparer interface {
	EnsureCurrentMapActivityResource(ctx context.Context, configDir, activityCode string, stages []string) (any, error)
}
type ActivityProvider interface {
	CurrentActivity(ctx context.Context, clientType string) (*Info, error)
}
type ConfigLoader interface {
	Load(configType string) (map[string]any, error)
}
type OperBoxLoader interface {
	LoadOperBox(ctx context.Context) (any, error)
}
type ActivityCacheStore interface {
	Load(ctx context.Context) (map[string]any, error)
	Save(ctx context.Context, value map[string]any) error
}
type StageResolver interface {
	StageID(ctx context.Context, code string) (string, bool)
}
type ResourceDirProvider interface {
	ResourceDir(ctx context.Context) (string, error)
}
type NavigationLog interface {
	Checkpoint(ctx context.Context) string
	ReadSince(ctx context.Context, checkpoint string) string
}
