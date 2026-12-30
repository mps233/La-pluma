package training

const moduleQueueConfigFile = "module-training-queue"

type ModuleOperatorFilters struct {
	Rarity      *int   `json:"rarity,omitempty"`
	Profession  string `json:"profession,omitempty"`
	Status      string `json:"status,omitempty"`
	ModuleState string `json:"moduleState,omitempty"`
	Search      string `json:"search,omitempty"`
}

type ModuleOperatorCounts struct {
	Upgradable int `json:"upgradable"`
	Owned      int `json:"owned"`
	All        int `json:"all"`
}

type ModuleMissionState struct {
	ID            string `json:"id"`
	Desc          string `json:"desc"`
	JumpStageID   string `json:"jumpStageId,omitempty"`
	JumpStageCode string `json:"jumpStageCode,omitempty"`
	Status        string `json:"status"` // "completed" | "pending"
}

type ModuleLevelCost struct {
	Level     int                   `json:"level"`
	LMD       float64               `json:"lmd"`
	Materials []MaterialRequirement `json:"materials"`
}

type OperatorModuleInfo struct {
	ID                string               `json:"id"`
	Name              string               `json:"name"`
	Icon              string               `json:"icon,omitempty"`
	TypeIcon          string               `json:"typeIcon,omitempty"`
	TypeName1         string               `json:"typeName1,omitempty"`
	TypeName2         string               `json:"typeName2,omitempty"`
	TypeLabel         string               `json:"typeLabel"`
	Order             int                  `json:"order"`
	UnlockEvolvePhase int                  `json:"unlockEvolvePhase"`
	UnlockLevel       int                  `json:"unlockLevel"`
	UnlockFavor       int                  `json:"unlockFavor"`
	HasUnlockMission  bool                 `json:"hasUnlockMission"`
	Missions          []ModuleMissionState `json:"missions"`
	Levels            []ModuleLevelCost    `json:"levels"`
	CurrentLevel      int                  `json:"currentLevel"`
	Locked            bool                 `json:"locked"`
	Equipped          bool                 `json:"equipped"`
	UnlockReady       bool                 `json:"unlockReady"`
	CanUpgrade        bool                 `json:"canUpgrade"`
	LevelKnown        bool                 `json:"levelKnown"`
}

type ModuleOperator struct {
	ID             string               `json:"id"`
	Name           string               `json:"name"`
	Rarity         float64              `json:"rarity"`
	Profession     string               `json:"profession"`
	ProfessionID   string               `json:"professionId,omitempty"`
	Owned          bool                 `json:"owned"`
	CurrentElite   float64              `json:"currentElite"`
	CurrentLevel   float64              `json:"currentLevel"`
	CurrentFavor   float64              `json:"currentFavor"`
	Modules        []OperatorModuleInfo `json:"modules"`
	HasModuleData  bool                 `json:"hasModuleData"`
	UnlockedCount  int                  `json:"unlockedCount"`
	MaxedCount     int                  `json:"maxedCount"`
	TotalModules   int                  `json:"totalModules"`
	CanTrain       bool                 `json:"canTrain"`
	DisabledReason *string              `json:"disabledReason"`
}

type ModuleCatalogResult struct {
	Operators                []ModuleOperator     `json:"operators"`
	Count                    int                  `json:"count"`
	Counts                   ModuleOperatorCounts `json:"counts"`
	HasModuleData            bool                 `json:"hasModuleData"`
	HasSklandEquips          bool                 `json:"hasSklandEquips"`
	MissionProgressSupported bool                 `json:"missionProgressSupported"`
}

type ModuleQueueItem struct {
	ID                string `json:"id"`
	OperatorID        string `json:"operatorId"`
	ModuleID          string `json:"moduleId"`
	CurrentLevel      int    `json:"currentLevel"`
	TargetLevel       int    `json:"targetLevel"`
	Priority          int    `json:"priority"`
	AddedAt           string `json:"addedAt,omitempty"`
	MissionCompleted  bool   `json:"missionCompleted,omitempty"`
	MissionStatus     string `json:"missionStatus,omitempty"` // "pending" | "completed" | "failed" | "skipped"
	MissionLastError  string `json:"missionLastError,omitempty"`
	MissionCopilotURI string `json:"missionCopilotUri,omitempty"`
}

type EnrichedModuleQueueItem struct {
	ModuleQueueItem
	Operator   QueueOperator        `json:"operator"`
	Module     OperatorModuleInfo   `json:"module"`
	Materials  []CalculatedMaterial `json:"materials"`
	LMD        LMDRequirement       `json:"lmd"`
	IsComplete bool                 `json:"isComplete"`
	Progress   int                  `json:"progress"`
}

type ModuleQueueResult struct {
	Queue             []EnrichedModuleQueueItem `json:"queue"`
	Settings          TrainingSettings          `json:"settings"`
	LastUpdated       string                    `json:"lastUpdated"`
	Plan              *TrainingPlan             `json:"plan"`
	SmartStagesSynced bool                      `json:"smartStagesSynced,omitempty"`
	SmartStageCount   int                       `json:"smartStageCount,omitempty"`
}

type AddModuleQueueRequest struct {
	OperatorID  string `json:"operatorId"`
	ModuleID    string `json:"moduleId"`
	TargetLevel int    `json:"targetLevel"`
}

type UpdateModuleQueueItemRequest struct {
	TargetLevel int `json:"targetLevel"`
}

type ReorderModuleQueueRequest struct {
	IDs []string `json:"ids"`
}
