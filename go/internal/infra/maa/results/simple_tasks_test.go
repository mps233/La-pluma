package results

import (
	"strings"
	"testing"
)

func callbackLine(payload string) string {
	return "[2026-11-28 18:49:10.976][INF][Px1][Tx1] Assistant::append_callback | " + payload
}

func recruitLog() string {
	lines := []string{
		callbackLine(`SubTaskStart {"class":"asst::AutoRecruitTask","details":{},"subtask":"AutoRecruitTask","taskchain":"Recruit","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitConfirm"},"taskchain":"Recruit","taskid":1}`),
		callbackLine(`SubTaskExtraInfo {"details":{"tags":["近卫干员","群攻"]},"taskchain":"Recruit","taskid":1,"what":"RecruitTagsDetected"}`),
		callbackLine(`SubTaskExtraInfo {"details":{"tags":["近卫干员"]},"taskchain":"Recruit","taskid":1,"what":"RecruitTagsRefreshed"}`),
		callbackLine(`SubTaskExtraInfo {"details":{"tags":["群攻"]},"taskchain":"Recruit","taskid":1,"what":"RecruitPreservedTag"}`),
		callbackLine(`SubTaskExtraInfo {"details":{"level":5,"tags":["近卫干员","群攻"]},"taskchain":"Recruit","taskid":1,"what":"RecruitResult"}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitFinish"},"taskchain":"Recruit","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitFinish"},"taskchain":"Recruit","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitNowConfirm"},"taskchain":"Recruit","taskid":1}`),
		callbackLine(`TaskChainCompleted {"taskchain":"Recruit","taskid":1}`),
	}
	return strings.Join(lines, "\n")
}

func TestSummarizeRecruitCallbacks(t *testing.T) {
	summary := SummarizeRecruitCallbacks(recruitLog(), nil)
	if !summary.Observed {
		t.Fatal("expected callbacks to be observed")
	}
	if summary.StartedCount != 1 || summary.CollectedCount != 2 || summary.ExpeditedCount != 1 {
		t.Fatalf("counts = %+v", summary)
	}
	if summary.RefreshCount != 1 || summary.HighestLevel != 5 {
		t.Fatalf("refresh/highest = %+v", summary)
	}
	if len(summary.PreservedTags) != 1 || summary.PreservedTags[0] != "群攻" {
		t.Fatalf("preserved = %+v", summary.PreservedTags)
	}
	if !summary.Completed || summary.Failed {
		t.Fatalf("terminal flags = %+v", summary)
	}
}

func TestSummarizeRecruitCallbacksFiltersConfiguredPreserveTags(t *testing.T) {
	summary := SummarizeRecruitCallbacks(recruitLog(), []string{"支援机械", "群攻"})
	if len(summary.PreservedTags) != 1 || summary.PreservedTags[0] != "群攻" {
		t.Fatalf("preserved = %+v", summary.PreservedTags)
	}
}

func TestSummarizeRecruitCallbacksIgnoresOtherTaskchains(t *testing.T) {
	log := callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitConfirm"},"taskchain":"Mall","taskid":1}`)
	summary := SummarizeRecruitCallbacks(log, nil)
	if summary.Observed {
		t.Fatalf("unexpected observation: %+v", summary)
	}
}

func infrastLog() string {
	lines := []string{
		callbackLine(`SubTaskStart {"class":"asst::InfrastMfgTask","details":{"task":"InfrastMfg"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::InfrastTradeTask","details":{"task":"InfrastTrade"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"InfrastReward"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"InfrastConfirmButton"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"DroneConfirm"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"GetSelfClue"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"GetFriendClue"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"ClueGiveTo1stConfirm"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"EndOfClueExchange"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"InfrastTrainingContinue1"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"InfrastNotification"},"taskchain":"Infrast","taskid":1}`),
	}
	return strings.Join(lines, "\n")
}

func TestSummarizeInfrastCallbacks(t *testing.T) {
	summary := SummarizeInfrastCallbacks(infrastLog())
	if !summary.Observed || !summary.Entered {
		t.Fatalf("observed/entered = %+v", summary)
	}
	if len(summary.ObservedFacilities) != 2 || summary.ObservedFacilities[0] != "Mfg" || summary.ObservedFacilities[1] != "Trade" {
		t.Fatalf("facilities = %+v", summary.ObservedFacilities)
	}
	if !summary.RewardCollected || !summary.RotationApplied || !summary.DroneUsed {
		t.Fatalf("flags = %+v", summary)
	}
	if summary.CluesReceived != 2 || summary.CluesSent != 1 || !summary.ClueExchange {
		t.Fatalf("clues = %+v", summary)
	}
	if !summary.TrainingContinued || summary.TrainingCompleted || summary.TrainingProcessing {
		t.Fatalf("training = %+v", summary)
	}
	if summary.Failed {
		t.Fatalf("unexpected failure: %+v", summary)
	}
}

func mallLog() string {
	lines := []string{
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"VisitNext"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"VisitNextOcr"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"VisitNext"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"VisitNextOcr"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CollectCredit"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CreditShop-Bought","exec_times":1},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CreditShop-Bought","exec_times":2},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CreditShop-Bought"},"taskchain":"Mall","taskid":1}`),
	}
	return strings.Join(lines, "\n")
}

func TestSummarizeMallCallbacks(t *testing.T) {
	summary := SummarizeMallCallbacks(mallLog())
	if !summary.Observed || !summary.Entered {
		t.Fatalf("observed/entered = %+v", summary)
	}
	if summary.VisitedCount != 2 {
		t.Fatalf("visits = %+v", summary)
	}
	if !summary.CreditCollected {
		t.Fatalf("credit not collected: %+v", summary)
	}
	if summary.PurchasedCount != 2 {
		t.Fatalf("purchases = %+v", summary)
	}
	if summary.NoMoney || summary.VisitLimited || summary.NoFriends || summary.Failed {
		t.Fatalf("unexpected flags: %+v", summary)
	}
}

func TestSummarizeMallCallbacksReportsFailureAndLimits(t *testing.T) {
	lines := []string{
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CreditShop-NoMoney"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"VisitLimited"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"NoFriends"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`TaskChainError {"taskchain":"Mall","taskid":1}`),
	}
	summary := SummarizeMallCallbacks(strings.Join(lines, "\n"))
	if !summary.NoMoney || !summary.VisitLimited || !summary.NoFriends || !summary.Failed {
		t.Fatalf("flags = %+v", summary)
	}
}
