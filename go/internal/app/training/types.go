package training

type TrainingSettings map[string]any

type OperatorFilters struct {
	Rarity      *int   `json:"rarity,omitempty"`
	Profession  string `json:"profession,omitempty"`
	Owned       *bool  `json:"owned,omitempty"`
	NeedsElite2 bool   `json:"needsElite2,omitempty"`
	Status      string `json:"status,omitempty"`
}

type OperatorCounts struct {
	Trainable int `json:"trainable"`
	Owned     int `json:"owned"`
	All       int `json:"all"`
}

type MaterialRequirement struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Count float64 `json:"count"`
}

type EliteMaterials struct {
	LMD       *float64               `json:"lmd,omitempty"`
	Materials *[]MaterialRequirement `json:"materials,omitempty"`
	Chips     *[]MaterialRequirement `json:"chips,omitempty"`
}

type OperatorMaterialsBundle struct {
	Elite1 *EliteMaterials `json:"elite1,omitempty"`
	Elite2 *EliteMaterials `json:"elite2,omitempty"`
}

type TrainingOperator struct {
	ID              string                   `json:"id"`
	Name            string                   `json:"name"`
	Rarity          float64                  `json:"rarity"`
	Profession      string                   `json:"profession"`
	Position        *string                  `json:"position,omitempty"`
	CurrentElite    float64                  `json:"currentElite"`
	CurrentLevel    float64                  `json:"currentLevel"`
	TargetElite     float64                  `json:"targetElite"`
	Owned           bool                     `json:"owned"`
	Potential       float64                  `json:"potential"`
	HasMaterialData bool                     `json:"hasMaterialData"`
	Materials       *OperatorMaterialsBundle `json:"materials"`
	CanTrain        bool                     `json:"canTrain"`
	DisabledReason  *string                  `json:"disabledReason"`
	TrainingStatus  string                   `json:"trainingStatus"`
}

type QueueItem struct {
	OperatorID   string `json:"operatorId"`
	CurrentElite any    `json:"currentElite,omitempty"`
	TargetElite  any    `json:"targetElite,omitempty"`
	Priority     any    `json:"priority,omitempty"`
	Status       any    `json:"status,omitempty"`
	AddedAt      any    `json:"addedAt,omitempty"`
}

type QueueOperator struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Rarity     float64 `json:"rarity"`
	Profession *string `json:"profession,omitempty"`
}

type CalculatedMaterial struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Needed      float64 `json:"needed"`
	Have        float64 `json:"have"`
	StillNeeded float64 `json:"stillNeeded"`
	Craftable   bool    `json:"craftable,omitempty"`
}

type LMDRequirement struct {
	Needed      float64 `json:"needed"`
	Have        float64 `json:"have"`
	StillNeeded float64 `json:"stillNeeded"`
}

type EnrichedQueueItem struct {
	QueueItem
	Operator   QueueOperator        `json:"operator"`
	Materials  []CalculatedMaterial `json:"materials"`
	LMD        LMDRequirement       `json:"lmd"`
	IsComplete bool                 `json:"isComplete"`
	Progress   int                  `json:"progress"`
}

type TrainingQueueResult struct {
	Queue             []EnrichedQueueItem `json:"queue"`
	Settings          TrainingSettings    `json:"settings"`
	LastUpdated       string              `json:"lastUpdated"`
	ActivePlanMode    string              `json:"activePlanMode,omitempty"`
	SmartStagesSynced bool                `json:"smartStagesSynced,omitempty"`
	SmartStageCount   int                 `json:"smartStageCount,omitempty"`
}

type AddToQueueOptions struct {
	CurrentElite any `json:"currentElite,omitempty"`
	TargetElite  any `json:"targetElite,omitempty"`
}

type AddToQueueRequest struct {
	OperatorID   string `json:"operatorId"`
	CurrentElite any    `json:"currentElite,omitempty"`
	TargetElite  any    `json:"targetElite,omitempty"`
}

type UpdateQueueOrderRequest struct {
	OperatorIDs []string `json:"operatorIds"`
}

type GeneratePlanRequest struct {
	Mode       string                `json:"mode,omitempty"`
	ClientType string                `json:"clientType,omitempty"`
	Materials  []MaterialRequirement `json:"materials,omitempty"`
	Label      string                `json:"label,omitempty"`
}

type PlanOperator struct {
	ID           string               `json:"id"`
	Name         string               `json:"name"`
	Rarity       float64              `json:"rarity"`
	Profession   *string              `json:"profession,omitempty"`
	CurrentElite float64              `json:"currentElite"`
	TargetElite  float64              `json:"targetElite"`
	Materials    []CalculatedMaterial `json:"materials"`
}

type MaterialHierarchyNode struct {
	ID          string                  `json:"id"`
	Name        string                  `json:"name"`
	IconID      string                  `json:"iconId"`
	Needed      float64                 `json:"needed"`
	Have        float64                 `json:"have"`
	StillNeeded float64                 `json:"stillNeeded"`
	Children    []MaterialHierarchyNode `json:"children"`
}

type StageMaterialNeed struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Count float64 `json:"count"`
}

type StageOpenInfo struct {
	IsOpen    bool    `json:"isOpen"`
	Reason    *string `json:"reason"`
	StageName string  `json:"stageName,omitempty"`
}

type ResourceStageStatus struct {
	Stage  string `json:"stage"`
	Name   string `json:"name"`
	IsOpen bool   `json:"isOpen"`
}

type TodayOpenStages struct {
	Weekday    int                   `json:"weekday"`
	Date       string                `json:"date"`
	ClientType string                `json:"clientType"`
	Open       []ResourceStageStatus `json:"open"`
	Closed     []ResourceStageStatus `json:"closed"`
}

type TrainingStage struct {
	Stage        string              `json:"stage"`
	Materials    []StageMaterialNeed `json:"materials"`
	TotalTimes   *float64            `json:"totalTimes,omitempty"`
	Times        *float64            `json:"times,omitempty"`
	Sanity       float64             `json:"sanity"`
	IsOpen       any                 `json:"isOpen"`
	IsActivity   bool                `json:"isActivity,omitempty"`
	ActivityName string              `json:"activityName,omitempty"`
}

type PlanSummary struct {
	BacklogCount              int                   `json:"backlogCount"`
	OpenStageCount            int                   `json:"openStageCount"`
	ClosedStageCount          int                   `json:"closedStageCount"`
	TodayOpenResourceStages   []ResourceStageStatus `json:"todayOpenResourceStages"`
	TodayClosedResourceStages []ResourceStageStatus `json:"todayClosedResourceStages"`
}

type TrainingPlan struct {
	Operators         []PlanOperator          `json:"operators"`
	Materials         *[]CalculatedMaterial   `json:"materials,omitempty"`
	MaterialHierarchy []MaterialHierarchyNode `json:"materialHierarchy"`
	SynthesisTree     []MaterialHierarchyNode `json:"synthesisTree,omitempty"`
	Stages            []TrainingStage         `json:"stages"`
	OpenStages        *[]TrainingStage        `json:"openStages,omitempty"`
	ClosedStages      *[]TrainingStage        `json:"closedStages,omitempty"`
	FocusOperator     *PlanOperator           `json:"focusOperator,omitempty"`
	TotalSanity       int                     `json:"totalSanity"`
	EstimatedTime     *int                    `json:"estimatedTime,omitempty"`
	Warnings          []string                `json:"warnings"`
	Mode              string                  `json:"mode,omitempty"`
	Summary           *PlanSummary            `json:"summary,omitempty"`
}

type ApplyPlanResult struct {
	Success     bool `json:"success"`
	StageCount  int  `json:"stageCount"`
	TotalStages int  `json:"totalStages"`
	HasFallback bool `json:"hasFallback"`
}

type MasteryFarmStage struct {
	Stage        string `json:"stage"`
	Times        int    `json:"times"`
	IsActivity   bool   `json:"isActivity,omitempty"`
	ActivityName string `json:"activityName,omitempty"`
}

type MasteryFarmSyncResult struct {
	OpenStages   []MasteryFarmStage `json:"openStages"`
	ClosedStages []MasteryFarmStage `json:"closedStages"`
	Warnings     []string           `json:"warnings"`
	Ready        bool               `json:"ready"`
}

type FetchMaterialScriptResult struct {
	Script string `json:"script"`
	OK     bool   `json:"ok"`
	Stdout string `json:"stdout"`
	Stderr string `json:"stderr"`
}

type FetchMaterialsResponse struct {
	Success bool                        `json:"success"`
	Scripts []FetchMaterialScriptResult `json:"scripts"`
}
