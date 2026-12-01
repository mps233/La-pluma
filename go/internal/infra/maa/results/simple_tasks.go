package results

import (
	"regexp"
	"strings"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

// This file summarizes the MaaCore callbacks one simple task (recruit,
// infrast, mall) produced. maa-cli only prints a coarse completion line for
// these tasks, so the per-run counts and flags come from the callbacks that
// MaaCore writes into asst.log.

func callbacksForTaskchain(logOutput any, taskchain string) []CallbackPayload {
	all := ParseMaaCallbackPayloads(logOutput)
	events := make([]CallbackPayload, 0, len(all))
	for _, payload := range all {
		if payload.Taskchain == taskchain {
			events = append(events, payload)
		}
	}
	return events
}

func callbackTaskName(payload CallbackPayload) string {
	details := jsval.Record(payload.Details)
	if details == nil {
		return ""
	}
	return strings.TrimSpace(jsval.StringOrNullish(details["task"]))
}

func callbackStringList(payload CallbackPayload, key string) []string {
	details := jsval.Record(payload.Details)
	if details == nil {
		return nil
	}
	values := jsval.Array(details[key])
	result := make([]string, 0, len(values))
	for _, value := range values {
		if text, ok := value.(string); ok && text != "" {
			result = append(result, text)
		}
	}
	return result
}

func uniqueStrings(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	return result
}

func countStartedTask(events []CallbackPayload, name string) int {
	count := 0
	for _, event := range events {
		if event.Callback != "SubTaskStart" {
			continue
		}
		if callbackTaskName(event) == name {
			count++
		}
	}
	return count
}

func startedTaskNames(events []CallbackPayload) []string {
	names := make([]string, 0, len(events))
	for _, event := range events {
		if event.Callback != "SubTaskStart" {
			continue
		}
		if name := callbackTaskName(event); name != "" {
			names = append(names, name)
		}
	}
	return names
}

func containsName(names []string, target string) bool {
	for _, name := range names {
		if name == target {
			return true
		}
	}
	return false
}

// RecruitCallbackSummary is what the Recruit taskchain reported.
type RecruitCallbackSummary struct {
	Observed       bool
	StartedCount   int
	CollectedCount int
	ExpeditedCount int
	RefreshCount   int
	HighestLevel   int
	PreservedTags  []string
	NoPermit       bool
	NoRefresh      bool
	Failed         bool
	Completed      bool
}

// SummarizeRecruitCallbacks folds the Recruit taskchain callbacks into the
// counts the client renders. preserveTags is the task's configured
// preserve_tags list; detected preserved tags win when the list is empty.
func SummarizeRecruitCallbacks(logOutput any, preserveTags []string) RecruitCallbackSummary {
	events := callbacksForTaskchain(logOutput, "Recruit")
	summary := RecruitCallbackSummary{Observed: len(events) > 0}
	if !summary.Observed {
		return summary
	}
	names := startedTaskNames(events)
	summary.StartedCount = countStartedTask(events, "RecruitConfirm")
	summary.CollectedCount = countStartedTask(events, "RecruitFinish")
	summary.ExpeditedCount = countStartedTask(events, "RecruitNowConfirm")
	summary.NoPermit = containsName(names, "RecruitNoPermit")
	summary.NoRefresh = containsName(names, "RecruitNoRefresh")

	preservedDetected := make([]string, 0, 4)
	for _, event := range events {
		switch event.Callback {
		case "TaskChainError":
			summary.Failed = true
			continue
		case "TaskChainCompleted":
			summary.Completed = true
			continue
		}
		if event.Callback != "SubTaskExtraInfo" {
			continue
		}
		switch event.What {
		case "RecruitTagsRefreshed":
			summary.RefreshCount++
		case "RecruitResult":
			details := jsval.Record(event.Details)
			if level, ok := lookupNumber(details, "level"); ok && int(level) > summary.HighestLevel {
				summary.HighestLevel = int(level)
			}
		case "RecruitPreservedTag":
			preservedDetected = append(preservedDetected, callbackStringList(event, "tags")...)
		}
	}
	preservedDetected = uniqueStrings(preservedDetected)
	configured := uniqueStrings(preserveTags)
	if len(configured) > 0 {
		matched := make([]string, 0, len(configured))
		for _, tag := range configured {
			for _, detected := range preservedDetected {
				if tag == detected {
					matched = append(matched, tag)
					break
				}
			}
		}
		if len(matched) > 0 {
			summary.PreservedTags = matched
			return summary
		}
	}
	summary.PreservedTags = preservedDetected
	return summary
}

// InfrastCallbackSummary is what the Infrast taskchain reported.
type InfrastCallbackSummary struct {
	Observed           bool
	ObservedFacilities []string
	RewardCollected    bool
	RotationApplied    bool
	DroneUsed          bool
	CluesReceived      int
	CluesSent          int
	ClueExchange       bool
	TrainingContinued  bool
	TrainingCompleted  bool
	TrainingProcessing bool
	Failed             bool
	Entered            bool
}

var facilityTaskClasses = []struct {
	className string
	key       string
}{
	{"InfrastMfgTask", "Mfg"},
	{"InfrastTradeTask", "Trade"},
	{"InfrastPowerTask", "Power"},
	{"InfrastControlTask", "Control"},
	{"InfrastReceptionTask", "Reception"},
	{"InfrastOfficeTask", "Office"},
	{"InfrastRecycleTask", "Recycle"},
	{"InfrastDormTask", "Dorm"},
	{"InfrastProcessingTask", "Processing"},
	{"InfrastTrainingTask", "Training"},
	{"InfrastAssistantChangeTask", "AssistantChange"},
}

var (
	clueSentPattern         = regexp.MustCompile(`^ClueGiveTo\d+(?:st|nd|rd|th)Confirm$`)
	trainingContinuePattern = regexp.MustCompile(`^InfrastTrainingContinue\d+$`)
)

func facilityKeyForClass(className string) string {
	for _, entry := range facilityTaskClasses {
		if strings.Contains(className, entry.className) {
			return entry.key
		}
	}
	return ""
}

func summarizeInfrastFacilities(events []CallbackPayload) []string {
	facilities := make([]string, 0, 4)
	for _, event := range events {
		if event.Callback != "SubTaskStart" {
			continue
		}
		if key := facilityKeyForClass(event.Class); key != "" {
			facilities = append(facilities, key)
		}
	}
	return uniqueStrings(facilities)
}

// SummarizeInfrastCallbacks folds the Infrast taskchain callbacks into the
// operations the client renders.
func SummarizeInfrastCallbacks(logOutput any) InfrastCallbackSummary {
	events := callbacksForTaskchain(logOutput, "Infrast")
	summary := InfrastCallbackSummary{Observed: len(events) > 0}
	if !summary.Observed {
		return summary
	}
	names := startedTaskNames(events)
	summary.ObservedFacilities = summarizeInfrastFacilities(events)
	summary.RewardCollected = containsName(names, "InfrastReward")
	summary.RotationApplied = containsName(names, "InfrastRotationClick") ||
		containsName(names, "InfrastConfirmButton") ||
		containsName(names, "InfrastDormConfirmButton")
	summary.DroneUsed = containsName(names, "DroneConfirm")
	for _, name := range names {
		switch name {
		case "GetSelfClue", "GetFriendClue", "InfrastReceptionMessageBoard-Received":
			summary.CluesReceived++
		case "InfrastClueQuickInsertConfirm", "UnlockClues", "EndOfClueExchange":
			summary.ClueExchange = true
		case "InfrastTrainingCompleted":
			summary.TrainingCompleted = true
		case "InfrastTrainingProcessing":
			summary.TrainingProcessing = true
		}
		if clueSentPattern.MatchString(name) {
			summary.CluesSent++
		}
		if trainingContinuePattern.MatchString(name) {
			summary.TrainingContinued = true
		}
	}
	for _, event := range events {
		if event.Callback == "TaskChainError" {
			summary.Failed = true
			break
		}
	}
	summary.Entered = len(summary.ObservedFacilities) > 0 ||
		containsName(names, "InfrastEnteredFlag") ||
		containsName(names, "InfrastNotification")
	return summary
}

// MallCallbackSummary is what the Mall taskchain reported.
type MallCallbackSummary struct {
	Observed        bool
	VisitedCount    int
	CreditCollected bool
	PurchasedCount  int
	NoMoney         bool
	VisitLimited    bool
	NoFriends       bool
	Failed          bool
	Entered         bool
}

var visitTaskNames = map[string]struct{}{
	"VisitNext":    {},
	"VisitNextOcr": {},
}

func countMallVisits(events []CallbackPayload) int {
	count := 0
	previousTask := ""
	for _, event := range events {
		if event.Callback != "SubTaskStart" {
			continue
		}
		task := callbackTaskName(event)
		if task == "" {
			continue
		}
		if _, isVisit := visitTaskNames[task]; !isVisit {
			previousTask = ""
			continue
		}
		if task == "VisitNextOcr" && previousTask == "VisitNext" {
			previousTask = task
			continue
		}
		count++
		previousTask = task
	}
	return count
}

// SummarizeMallCallbacks folds the Mall taskchain callbacks into the counts
// the client renders.
func SummarizeMallCallbacks(logOutput any) MallCallbackSummary {
	events := callbacksForTaskchain(logOutput, "Mall")
	summary := MallCallbackSummary{Observed: len(events) > 0}
	if !summary.Observed {
		return summary
	}
	names := startedTaskNames(events)
	summary.VisitedCount = countMallVisits(events)
	summary.CreditCollected = containsName(names, "CollectCredit")
	summary.NoMoney = containsName(names, "CreditShop-NoMoney")
	summary.VisitLimited = containsName(names, "VisitLimited")
	summary.NoFriends = containsName(names, "NoFriends")
	for _, event := range events {
		switch event.Callback {
		case "TaskChainError":
			summary.Failed = true
		case "SubTaskStart":
			if callbackTaskName(event) != "CreditShop-Bought" {
				continue
			}
			details := jsval.Record(event.Details)
			if times, ok := lookupNumber(details, "exec_times"); ok && int(times) != 1 {
				continue
			}
			summary.PurchasedCount++
		}
	}
	summary.Entered = summary.VisitedCount > 0 || summary.CreditCollected ||
		containsName(names, "FriendsList") || containsName(names, "StartToVisit") ||
		containsName(names, "Mall") || containsName(names, "CreditStoreOcr") ||
		containsName(names, "CreditShop-BuyIt") || containsName(names, "CreditShop-Bought")
	return summary
}
