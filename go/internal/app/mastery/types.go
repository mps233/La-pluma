package mastery

import "context"

const (
	CampaignIdle        = "idle"
	CampaignRunning     = "running"
	CampaignPaused      = "paused"
	CampaignStopping    = "stopping"
	CampaignBlocked     = "blocked"
	CampaignCompleted   = "completed"
	CampaignInterrupted = "interrupted"

	PhaseQueued      = "queued"
	PhaseStarting    = "starting"
	PhaseRunning     = "running"
	PhaseTraining    = "training"
	PhaseVerifying   = "verifying"
	PhaseBlocked     = "blocked"
	PhaseSkipped     = "skipped"
	PhaseCompleted   = "completed"
	PhaseFailed      = "failed"
	PhaseInterrupted = "interrupted"

	CandidateStatusEligible MasteryCandidateStatus = "eligible"
	CandidateStatusOwned    MasteryCandidateStatus = "owned"
	CandidateStatusAll      MasteryCandidateStatus = "all"
)

type MasteryCandidateStatus string

type MasteryMaterial struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Count float64 `json:"count"`
}

type MasteryUnlock struct {
	Phase *string  `json:"phase,omitempty"`
	Level *float64 `json:"level,omitempty"`
}

type MasteryLevel struct {
	Level     float64           `json:"level"`
	Materials []MasteryMaterial `json:"materials"`
	Unlock    *MasteryUnlock    `json:"unlock,omitempty"`
}

type SkillDetailLevel struct {
	MasteryLevel  int     `json:"masteryLevel"`
	Description   string  `json:"description"`
	SpCost        int     `json:"spCost"`
	InitSp        int     `json:"initSp"`
	Duration      float64 `json:"duration"`
	MaxChargeTime int     `json:"maxChargeTime,omitempty"`
}

type OperatorSkill struct {
	Index        float64            `json:"index"`
	SkillID      string             `json:"skillId"`
	Name         string             `json:"name"`
	IconID       *string            `json:"iconId"`
	SpType       string             `json:"spType,omitempty"`
	SkillType    string             `json:"skillType,omitempty"`
	LevelDetails []SkillDetailLevel `json:"levelDetails,omitempty"`
	Mastery      []MasteryLevel     `json:"mastery"`
}

type OperatorMastery struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	Rarity       float64         `json:"rarity"`
	Profession   string          `json:"profession"`
	ProfessionID string          `json:"professionId"`
	Skills       []OperatorSkill `json:"skills"`
}

type MasteryDataFile struct {
	Operators map[string]OperatorMastery
	Metadata  map[string]any
}

type MasterySkillSummary struct {
	Index          int     `json:"index"`
	SkillID        string  `json:"skillId"`
	Name           string  `json:"name"`
	IconID         *string `json:"iconId,omitempty"`
	CurrentMastery *int    `json:"currentMastery"`
}

type MasteryCandidate struct {
	ID              string                `json:"id"`
	Name            string                `json:"name"`
	Rarity          float64               `json:"rarity"`
	Profession      string                `json:"profession"`
	ProfessionID    string                `json:"professionId"`
	CurrentElite    float64               `json:"currentElite"`
	CurrentLevel    float64               `json:"currentLevel"`
	Owned           bool                  `json:"owned"`
	OwnedStateKnown bool                  `json:"ownedStateKnown"`
	SkillCount      int                   `json:"skillCount"`
	Skills          []MasterySkillSummary `json:"skills,omitempty"`
	Eligible        bool                  `json:"eligible"`
	DisabledReason  *string               `json:"disabledReason"`
}

type MasteryMaterialNode struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	IconID      string  `json:"iconId"`
	Count       float64 `json:"count"`
	Have        float64 `json:"have"`
	Needed      float64 `json:"needed"`
	StillNeeded float64 `json:"stillNeeded"`
	Craftable   bool    `json:"craftable,omitempty"`
}

type MasteryLevelDetail struct {
	Level         float64               `json:"level"`
	Materials     []MasteryMaterial     `json:"materials"`
	Unlock        *MasteryUnlock        `json:"unlock,omitempty"`
	MaterialNodes []MasteryMaterialNode `json:"materialNodes"`
}

type MasterySkillDetail struct {
	Index             float64               `json:"index"`
	SkillID           string                `json:"skillId"`
	Name              string                `json:"name"`
	IconID            *string               `json:"iconId"`
	IconURL           string                `json:"iconUrl,omitempty"`
	SpType            string                `json:"spType,omitempty"`
	SkillType         string                `json:"skillType,omitempty"`
	LevelDetails      []SkillDetailLevel    `json:"levelDetails,omitempty"`
	CurrentMastery    *int                  `json:"currentMastery,omitempty"`
	Mastery           []MasteryLevel        `json:"mastery"`
	Levels            []MasteryLevelDetail  `json:"levels"`
	NextLevel         *MasteryLevelDetail   `json:"nextLevel"`
	NextMaterialNodes []MasteryMaterialNode `json:"nextMaterialNodes"`
}

type FreshnessEntry struct {
	Timestamp *string `json:"timestamp"`
	AgeDays   *int    `json:"ageDays"`
}

type MasteryFreshness struct {
	LastUpdated *string `json:"lastUpdated"`
}

type CandidateFreshness struct {
	Operbox FreshnessEntry   `json:"operbox"`
	Mastery MasteryFreshness `json:"mastery"`
}

type DetailFreshness struct {
	Operbox FreshnessEntry   `json:"operbox"`
	Depot   FreshnessEntry   `json:"depot"`
	Mastery MasteryFreshness `json:"mastery"`
}

type MasteryCandidateList struct {
	Operators     []MasteryCandidate `json:"operators"`
	Total         int                `json:"total"`
	DataFreshness CandidateFreshness `json:"dataFreshness"`
}

type MasteryOperatorDetail struct {
	ID              string               `json:"id"`
	Name            string               `json:"name"`
	NameForMaa      string               `json:"nameForMaa"`
	Role            *string              `json:"role"`
	Rarity          float64              `json:"rarity"`
	Profession      string               `json:"profession"`
	ProfessionID    string               `json:"professionId"`
	CurrentElite    float64              `json:"currentElite"`
	CurrentLevel    float64              `json:"currentLevel"`
	Owned           bool                 `json:"owned"`
	OwnedStateKnown bool                 `json:"ownedStateKnown"`
	Skills          []MasterySkillDetail `json:"skills"`
	ClientType      string               `json:"clientType"`
	DataFreshness   DetailFreshness      `json:"dataFreshness"`
}

type MasteryDataPreflight struct {
	Supported             bool                        `json:"supported"`
	MasteryData           MasteryDataPreflightDetails `json:"masteryData"`
	ClientType            string                      `json:"clientType"`
	MinimumMaaCliVersion  string                      `json:"minimumMaaCliVersion"`
	MinimumMaaCoreVersion string                      `json:"minimumMaaCoreVersion"`
}

type MasteryDataPreflightDetails struct {
	Available     bool    `json:"available"`
	OperatorCount int     `json:"operatorCount"`
	Error         *string `json:"error"`
}

type RuntimeSupport struct {
	Supported   bool    `json:"supported"`
	CLI         string  `json:"cli"`
	Core        string  `json:"core"`
	MinimumCLI  string  `json:"minimumCli"`
	MinimumCore string  `json:"minimumCore"`
	Reason      *string `json:"reason"`
}

type PreflightResponse struct {
	MasteryDataPreflight
	Runtime RuntimeSupport `json:"runtime"`
}

type QueueSettings struct {
	ProbeIntervalMinutes     int    `json:"probeIntervalMinutes"`
	OnItemBlocked            string `json:"onItemBlocked"`
	AutoStartGame            bool   `json:"autoStartGame"`
	AutoCloseGame            bool   `json:"autoCloseGame"`
	NotifyOnComplete         bool   `json:"notifyOnComplete"`
	NotifyOnBlocked          bool   `json:"notifyOnBlocked"`
	AutoFarmMaterials        bool   `json:"autoFarmMaterials"`
	HalfOffSwapEnabled       bool   `json:"halfOffSwapEnabled"`
	HalfOffSwapOperator      string `json:"halfOffSwapOperator"`
	HalfOffSwapBufferMinutes int    `json:"halfOffSwapBufferMinutes"`
}

type MasteryItemOutcome struct {
	Result               *string    `json:"result"`
	ResultDetail         *string    `json:"resultDetail"`
	SkillMastery         []*float64 `json:"skillMastery"`
	RunID                *string    `json:"runId"`
	At                   *string    `json:"at"`
	LogCheckpointPresent bool       `json:"logCheckpointPresent"`
}

type MasteryBlocked struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Detail    any    `json:"detail"`
	Retryable bool   `json:"retryable"`
	At        string `json:"at"`
}

type MasteryRecovery struct {
	PreviousPhase string  `json:"previousPhase"`
	PreviousRunID *string `json:"previousRunId"`
	DetectedAt    string  `json:"detectedAt"`
}

type MasteryQueueItem struct {
	ID                    string              `json:"id"`
	OperatorID            string              `json:"operatorId"`
	OperatorName          string              `json:"operatorName"`
	NameForMaa            string              `json:"nameForMaa"`
	Role                  *string             `json:"role"`
	SkillIndex            int                 `json:"skillIndex"`
	SkillID               *string             `json:"skillId"`
	SkillName             string              `json:"skillName"`
	TargetLevel           int                 `json:"targetLevel"`
	DeclaredLevel         int                 `json:"declaredLevel"`
	ConfirmedLevel        int                 `json:"confirmedLevel"`
	LevelVerified         bool                `json:"levelVerified"`
	StartedLevel          *int                `json:"startedLevel"`
	Phase                 string              `json:"phase"`
	Enabled               bool                `json:"enabled"`
	Order                 int                 `json:"order"`
	VerifyCount           int                 `json:"verifyCount"`
	Attempts              int                 `json:"attempts"`
	ConsecutiveFailures   int                 `json:"consecutiveFailures"`
	LastErrorCode         *string             `json:"lastErrorCode"`
	LastOutcome           *MasteryItemOutcome `json:"lastOutcome"`
	TrainingStartedAt     *string             `json:"trainingStartedAt"`
	NextProbeAt           *string             `json:"nextProbeAt"`
	ProbeBackoffIndex     int                 `json:"probeBackoffIndex"`
	Blocked               *MasteryBlocked     `json:"blocked"`
	ActiveRunID           *string             `json:"activeRunId"`
	LastRunID             *string             `json:"lastRunId"`
	Recovery              *MasteryRecovery    `json:"recovery"`
	AddedAt               string              `json:"addedAt"`
	UpdatedAt             string              `json:"updatedAt"`
	CompletedAt           *string             `json:"completedAt"`
	SkippedAt             *string             `json:"skippedAt"`
	SkipAutoFarmPreflight bool                `json:"skipAutoFarmPreflight,omitempty"`
}

type MasteryCampaign struct {
	Status          string        `json:"status"`
	ActiveItemID    *string       `json:"activeItemId"`
	ActiveStepRunID *string       `json:"activeStepRunId"`
	Settings        QueueSettings `json:"settings"`
	ClientProfileID *string       `json:"clientProfileId"`
	ClientType      *string       `json:"clientType"`
	StartedAt       *string       `json:"startedAt"`
	PausedReason    *string       `json:"pausedReason"`
	UpdatedAt       string        `json:"updatedAt"`
}

type MasteryQueueData struct {
	SchemaVersion int                `json:"schemaVersion"`
	Campaign      MasteryCampaign    `json:"campaign"`
	Items         []MasteryQueueItem `json:"items"`
	UpdatedAt     string             `json:"updatedAt"`
}

type MasteryQueueCounts struct {
	Total     int `json:"total"`
	Queued    int `json:"queued"`
	Training  int `json:"training"`
	Blocked   int `json:"blocked"`
	Completed int `json:"completed"`
}

type MasteryQueueStatus struct {
	Campaign           MasteryCampaign    `json:"campaign"`
	Items              []MasteryQueueItem `json:"items"`
	Counts             MasteryQueueCounts `json:"counts"`
	ActiveItem         *MasteryQueueItem  `json:"activeItem"`
	NextActionableItem *MasteryQueueItem  `json:"nextActionableItem"`
}

type MaterialFarmStage struct {
	Stage        string `json:"stage"`
	Times        int    `json:"times"`
	IsActivity   bool   `json:"isActivity,omitempty"`
	ActivityName string `json:"activityName,omitempty"`
}

type MaterialFarmSyncResult struct {
	OpenStages   []MaterialFarmStage `json:"openStages"`
	ClosedStages []MaterialFarmStage `json:"closedStages"`
	Warnings     []string            `json:"warnings"`
	Ready        bool                `json:"ready"`
}

type MaterialFarmer interface {
	SyncMasterySmartStages(materials []MasteryMaterial, labels []string, clientType string) (MaterialFarmSyncResult, error)
}

type AutoFarmStatus struct {
	Enabled      bool                `json:"enabled"`
	SyncedStages []MaterialFarmStage `json:"syncedStages"`
	ClosedStages []MaterialFarmStage `json:"closedStages"`
	Warnings     []string            `json:"warnings"`
	UpdatedAt    *string             `json:"updatedAt,omitempty"`
}

type MasteryStatusResponse struct {
	MasteryQueueStatus
	Scheduler   SchedulerStatus    `json:"scheduler"`
	AutoFarm    *AutoFarmStatus    `json:"autoFarm,omitempty"`
	SupportSwap *SupportSwapStatus `json:"supportSwap,omitempty"`
}

type StepOutcome struct {
	ResultDetail         string     `json:"resultDetail"`
	Result               *string    `json:"result"`
	SkillMastery         []*float64 `json:"skillMastery"`
	RunID                *string    `json:"runId"`
	LogCheckpointPresent bool       `json:"logCheckpointPresent"`
	ErrorCode            *string    `json:"errorCode"`
	Message              *string    `json:"message"`
}

type ResultDetail struct {
	ResultDetail         string
	Result               *string
	SkillMastery         []*float64
	LogCheckpointPresent bool
}

type TrainingState struct {
	TraineeID, TraineeName string
	TrainerID, TrainerName string
	RemainSecs, SlotState  int
	StationedOperators     map[string]string
	StationedKnown         bool
}

type MaintenanceGuard interface {
	IsUnderMaintenance(ctx context.Context, clientType string) bool
}

type TrainingProbe interface {
	TrainingState(ctx context.Context) (TrainingState, bool)
}

type SchedulerStatus struct {
	Running       bool    `json:"running"`
	TickMS        int64   `json:"tickMs"`
	LastTickAt    *string `json:"lastTickAt"`
	LastTickError *string `json:"lastTickError"`
	TickInFlight  bool    `json:"tickInFlight"`
}
