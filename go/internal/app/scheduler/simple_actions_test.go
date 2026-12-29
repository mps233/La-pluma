package scheduler

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

type fakeTaskCallbacks struct{ text string }

func (f fakeTaskCallbacks) Checkpoint(context.Context) string { return "checkpoint" }

func (f fakeTaskCallbacks) Log(context.Context, string) string { return f.text }

func callbackLine(payload string) string {
	return "[2026-11-28 18:49:10.976][INF][Px1][Tx1] Assistant::append_callback | " + payload
}

func TestSimpleActionsCarryRecruitCallbackDetail(t *testing.T) {
	callbacks := fakeTaskCallbacks{text: strings.Join([]string{
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitConfirm"},"taskchain":"Recruit","taskid":1}`),
		callbackLine(`SubTaskExtraInfo {"details":{"level":5},"taskchain":"Recruit","taskid":1,"what":"RecruitResult"}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"RecruitFinish"},"taskchain":"Recruit","taskid":1}`),
		callbackLine(`TaskChainCompleted {"taskchain":"Recruit","taskid":1}`),
	}, "\n")}
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{TaskCallbacks: callbacks})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "recruit-1", "name": "自动公招", "enabled": true, "commandId": "recruit",
			"params": map[string]any{"preserve_tags": "群攻"},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "recruit", TaskFlow: flow})
	if !result.Success || result.Summary == nil {
		t.Fatalf("result = %+v", result)
	}
	if len(result.Summary.Actions) != 1 {
		t.Fatalf("actions = %+v", result.Summary.Actions)
	}
	action := result.Summary.Actions[0]
	if action.Action != "recruit" || action.Status != "success" {
		t.Fatalf("action = %+v", action)
	}
	if action.StartedCount != 1 || action.CollectedCount != 1 || action.HighestLevel != 5 {
		t.Fatalf("recruit detail = %+v", action)
	}
	if !strings.Contains(action.Message, "开始 1 次招募") || !strings.Contains(action.Message, "最高 5 星组合") {
		t.Fatalf("message = %q", action.Message)
	}
	if len(result.Summary.Summaries) != 1 || result.Summary.Summaries[0].RecruitCount == nil || *result.Summary.Summaries[0].RecruitCount != 1 || len(result.Summary.Summaries[0].Recruits) != 1 {
		t.Fatalf("expected backfilled recruit summary, got %+v", result.Summary.Summaries)
	}
}

func TestSimpleActionsCarryInfrastCallbackDetail(t *testing.T) {
	callbacks := fakeTaskCallbacks{text: strings.Join([]string{
		callbackLine(`SubTaskStart {"class":"asst::InfrastMfgTask","details":{"task":"InfrastMfg"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"InfrastReward"},"taskchain":"Infrast","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"DroneConfirm"},"taskchain":"Infrast","taskid":1}`),
	}, "\n")}
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{TaskCallbacks: callbacks})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "infrast-1", "name": "基建换班", "enabled": true, "commandId": "infrast",
			"params": map[string]any{"facility": []any{"Mfg", "Trade"}},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "infrast", TaskFlow: flow})
	if !result.Success || len(result.Summary.Actions) != 1 {
		t.Fatalf("result = %+v", result)
	}
	action := result.Summary.Actions[0]
	if action.ConfiguredFacilities == nil || len(*action.ConfiguredFacilities) != 2 {
		t.Fatalf("configured facilities = %+v", action.ConfiguredFacilities)
	}
	if len(action.ObservedFacilities) != 1 || action.ObservedFacilities[0] != "Mfg" {
		t.Fatalf("observed facilities = %+v", action.ObservedFacilities)
	}
	if !action.RewardCollected || !action.DroneUsed {
		t.Fatalf("flags = %+v", action)
	}
	if !strings.Contains(action.Message, "已收取产物") {
		t.Fatalf("message = %q", action.Message)
	}
	if len(result.Summary.Summaries) != 1 || result.Summary.Summaries[0].Infrast != "Mfg" {
		t.Fatalf("expected backfilled infrast summary, got %+v", result.Summary.Summaries)
	}
}

func TestSimpleActionsCarryMallCallbackDetail(t *testing.T) {
	callbacks := fakeTaskCallbacks{text: strings.Join([]string{
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"VisitNext"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CollectCredit"},"taskchain":"Mall","taskid":1}`),
		callbackLine(`SubTaskStart {"class":"asst::ProcessTask","details":{"task":"CreditShop-Bought"},"taskchain":"Mall","taskid":1}`),
	}, "\n")}
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{TaskCallbacks: callbacks})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "mall-1", "name": "信用收支", "enabled": true, "commandId": "mall",
			"params": map[string]any{"visit_friends": true, "shopping": true},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "mall", TaskFlow: flow})
	if !result.Success || len(result.Summary.Actions) != 1 {
		t.Fatalf("result = %+v", result)
	}
	action := result.Summary.Actions[0]
	if action.VisitedCount != 1 || !action.CreditCollected || action.PurchasedCount != 1 {
		t.Fatalf("mall detail = %+v", action)
	}
	if !strings.Contains(action.Message, "访问 1 位好友") || !strings.Contains(action.Message, "购买 1 件商品") {
		t.Fatalf("message = %q", action.Message)
	}
}

func TestSkippedInfrastActionKeepsEmptyConfiguredFacilities(t *testing.T) {
	executor := &fakeExecutor{}
	service := newTestService(executor, Options{})
	defer service.Close()

	flow := []any{
		map[string]any{
			"id": "infrast-1", "name": "基建换班", "enabled": true, "commandId": "infrast",
			"params": map[string]any{"facility": []any{}},
		},
	}
	result := service.StartDailyFlow(context.Background(), DailyFlowRequest{ScheduleID: "infrast-skip", TaskFlow: flow})
	if !result.Success || len(result.Summary.Actions) != 1 {
		t.Fatalf("result = %+v", result)
	}
	action := result.Summary.Actions[0]
	if action.Status != "skipped" {
		t.Fatalf("status = %q", action.Status)
	}
	if action.ConfiguredFacilities == nil || len(*action.ConfiguredFacilities) != 0 {
		t.Fatalf("configured facilities = %+v", action.ConfiguredFacilities)
	}
	raw, err := json.Marshal(action)
	if err != nil {
		t.Fatal(err)
	}
	decoded := map[string]any{}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	if facilities, ok := decoded["configuredFacilities"].([]any); !ok || len(facilities) != 0 {
		t.Fatalf("configuredFacilities JSON = %#v", decoded["configuredFacilities"])
	}
}
