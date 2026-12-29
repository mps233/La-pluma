package results

import (
	"strings"
	"testing"
)

func TestLatestRoguelikeProgressParsesBlackFlowAndResetsOnNewSession(t *testing.T) {
	lines := []string{
		`[2026-12-14 00:00:01] Assistant::append_callback | TaskChainStart {"what":"TaskChainStart","taskchain":"Roguelike","details":{"theme":"Sami"}}`,
		`[2026-12-14 00:01:01] Assistant::append_callback | RoguelikeSettlement {"what":"RoguelikeSettlement","taskchain":"Roguelike","details":{"game_pass":false,"floor":3,"step":12,"score":420}}`,
		`[2026-12-14 00:01:05] Assistant::append_callback | TaskChainCompleted {"what":"TaskChainCompleted","taskchain":"Roguelike","details":{}}`,
		`[2026-12-14 00:10:00] Assistant::append_callback | TaskChainStart {"what":"TaskChainStart","taskchain":"Roguelike","details":{"theme":"BlackFlow"}}`,
		`[2026-12-14 00:10:12] Assistant::append_callback | SubTaskStart {"what":"SubTaskStart","taskchain":"Roguelike","details":{"task":"Roguelike@BlackFlow@SelectNode"}}`,
		`[2026-12-14 00:10:15] Assistant::append_callback | BlackFlowMapSummary {"what":"BlackFlowMapSummary","taskchain":"Roguelike","details":{"floor":2,"current_node":"N-2-3"}}`,
		`[2026-12-14 00:10:18] Assistant::append_callback | BlackFlowRoutingDecision {"what":"BlackFlowRoutingDecision","taskchain":"Roguelike","details":{"profile":"baby_animal","floor":2,"node_name":"不期而遇","node_type":"encounter","action_points_before":5,"action_points_after":4}}`,
		`[2026-12-14 00:10:25] Assistant::append_callback | BlackFlowNodeResolution {"what":"BlackFlowNodeResolution","taskchain":"Roguelike","details":{"floor":2,"node":"不期而遇","node_type":"encounter","event_name":"襁褓培育室","progress":"completed"}}`,
		`[2026-12-14 00:10:28] Assistant::append_callback | RoguelikeEventSelected {"what":"RoguelikeEventSelected","taskchain":"Roguelike","details":{"name":"襁褓培育室","option_text":"抱走襁褓猫"}}`,
		`[2026-12-14 00:10:35] Assistant::append_callback | RoguelikeInvestment {"what":"RoguelikeInvestment","taskchain":"Roguelike","details":{"count":6,"total":240,"reached_limit":false}}`,
		`[2026-12-14 00:10:40] Assistant::append_callback | BlackFlowMilestone {"what":"BlackFlowMilestone","taskchain":"Roguelike","details":{"milestone_id":"swaddled_cat","floor":2,"status":"reached"}}`,
		`[2026-12-14 00:11:00] Assistant::append_callback | BlackFlowStrategyResult {"what":"BlackFlowStrategyResult","taskchain":"Roguelike","details":{"profile":"baby_animal","outcome":"goal_reached","termination_reason":"cultivated"}}`,
	}

	got, ok := LatestRoguelikeProgress(strings.Join(lines, "\n"))
	if !ok {
		t.Fatal("expected roguelike progress")
	}
	if got.Status != "running" || got.Theme != "BlackFlow" || got.Floor != 2 {
		t.Fatalf("basic progress = %+v", got)
	}
	if got.CurrentTask != "SelectNode" || got.CurrentNode != "不期而遇" || got.NodeType != "encounter" {
		t.Fatalf("node/task = %+v", got)
	}
	if got.Strategy != "baby_animal" || got.StrategyOutcome != "goal_reached" || got.TerminationReason != "cultivated" {
		t.Fatalf("strategy = %+v", got)
	}
	if got.ActionPoints == nil || *got.ActionPoints != 4 {
		t.Fatalf("actionPoints = %+v", got.ActionPoints)
	}
	if got.InvestmentCount != 6 || got.InvestmentTotal != 240 || got.InvestmentFull {
		t.Fatalf("investment = %+v", got)
	}
	if got.CompletedNodes != 1 || got.RunsCompleted != 0 || got.Settlement != nil {
		t.Fatalf("previous session bled into current session: %+v", got)
	}
	if got.LastEvent != "襁褓培育室" || got.LastOption != "抱走襁褓猫" {
		t.Fatalf("last event = %+v", got)
	}
	if len(got.Milestones) != 1 || got.Milestones[0] != "swaddled_cat:reached" {
		t.Fatalf("milestones = %v", got.Milestones)
	}
}

func TestLatestRoguelikeProgressParsesSettlementAndIgnoresNonRoguelikeLogs(t *testing.T) {
	if _, ok := LatestRoguelikeProgress(`Assistant::append_callback | SanityBeforeStage {"what":"SanityBeforeStage","details":{"current_sanity":50,"max_sanity":135}}`); ok {
		t.Fatal("expected no roguelike progress for sanity callback")
	}

	log := strings.Join([]string{
		`Assistant::append_callback | TaskChainStart {"what":"TaskChainStart","taskchain":"Roguelike","details":{"theme":"Sarkaz"}}`,
		`Assistant::append_callback | RoguelikeSettlement {"what":"RoguelikeSettlement","taskchain":"Roguelike","details":{"game_pass":true,"floor":5,"step":29,"combat":11,"recruit":7,"collection":18,"difficulty":12,"score":1850,"exp":600}}`,
		`Assistant::append_callback | TaskChainCompleted {"what":"TaskChainCompleted","taskchain":"Roguelike","details":{}}`,
	}, "\n")
	got, ok := LatestRoguelikeProgress(log)
	if !ok {
		t.Fatal("expected roguelike settlement progress")
	}
	if got.Status != "completed" || got.Theme != "Sarkaz" || got.RunsCompleted != 1 || got.Settlement == nil {
		t.Fatalf("settlement progress = %+v", got)
	}
	if got.Settlement.GamePass == nil || !*got.Settlement.GamePass || got.Settlement.Score != 1850 || got.Settlement.Combat != 11 || got.Settlement.Collection != 18 {
		t.Fatalf("settlement details = %+v", got.Settlement)
	}
	if got.Settlement.Difficulty == nil || *got.Settlement.Difficulty != 12 {
		t.Fatalf("difficulty = %+v", got.Settlement.Difficulty)
	}
}

func TestLatestRoguelikeProgressMarksTaskChainStopped(t *testing.T) {
	log := strings.Join([]string{
		`Assistant::append_callback | TaskChainStart {"what":"TaskChainStart","taskchain":"Roguelike","details":{"theme":"Phantom"}}`,
		`Assistant::append_callback | TaskChainStopped {"what":"TaskChainStopped","taskchain":"Roguelike","details":{}}`,
	}, "\n")
	got, ok := LatestRoguelikeProgress(log)
	if !ok {
		t.Fatal("expected roguelike progress")
	}
	if got.Status != "stopped" || got.Theme != "Phantom" {
		t.Fatalf("stopped progress = %+v", got)
	}
}

func TestLatestRoguelikeProgressHandlesRealMaaCoreV6BlackFlowCallbacks(t *testing.T) {
	lines := []string{
		`[2026-12-29 16:37:24.520][INF] Assistant::append_callback | SubTaskExtraInfo {"class":"asst::blackflow::BlackFlowLifecycleTaskPlugin","details":{"profile":"burn_with_investment"},"subtask":"BlackFlowLifecycleTask","taskchain":"Roguelike","taskid":0,"uuid":"","what":"BlackFlowStrategyStarted"}`,
		`[2026-12-29 16:37:51.542][INF] Assistant::append_callback | TaskChainStart {"taskchain":"Roguelike","taskid":2,"uuid":"11111111"}`,
		`[2026-12-29 16:39:36.876][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"floor":1,"milestone_id":"burn_floor1_shop","progress":0,"status":"available"},"taskchain":"Roguelike","what":"BlackFlowMilestoneChanged"}`,
		`[2026-12-29 16:39:36.876][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"current_node":281475010265092,"floor":1},"taskchain":"Roguelike","what":"BlackFlowMapSummary"}`,
		`[2026-12-29 16:39:50.251][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"action_points_after":4,"floor":1,"landing":281474976710660,"node_name":"作战","node_type":"battle_normal","profile":"burn_with_investment","target":281474976710660},"taskchain":"Roguelike","what":"BlackFlowRoutingDecision"}`,
		`[2026-12-29 16:40:04.683][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"name":"急不可耐","size":70},"taskchain":"Roguelike","what":"StageInfo"}`,
		`[2026-12-29 16:46:49.472][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"current_node":562949953421318,"floor":2},"taskchain":"Roguelike","what":"BlackFlowMapSummary"}`,
		`[2026-12-29 16:46:49.472][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"action_points_after":4,"floor":2,"landing":562949953421320,"node_name":"险路尽头","node_type":"final","profile":"burn_with_investment","target":562949953421320},"taskchain":"Roguelike","what":"BlackFlowRoutingDecision"}`,
		`[2026-12-29 16:46:52.836][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"choose_option":1,"default_choose":1,"name":"险路尽头"},"taskchain":"Roguelike","what":"RoguelikeEvent"}`,
		`[2026-12-29 16:46:57.022][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"choose_option":1,"name":"险路尽头","option_text":"说服同伴"},"taskchain":"Roguelike","what":"RoguelikeEventSelected"}`,
		`[2026-12-29 16:47:04.368][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"event_name":"险路尽头","floor":2,"node":562949953421320,"node_type":"final","progress":"completed"},"taskchain":"Roguelike","what":"BlackFlowNodeResolution"}`,
		`[2026-12-29 16:47:08.867][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"outcome":"burn_completed","profile":"burn_with_investment","termination_reason":"third_floor_reached"},"taskchain":"Roguelike","what":"BlackFlowStrategyResult"}`,
		`[2026-12-29 16:47:27.973][INF] Assistant::append_callback | SubTaskExtraInfo {"details":{"boss":0,"collection":3,"combat":2,"difficulty":0,"emergency":0,"exp":"+125","floor":2,"game_pass":false,"recruit":1,"score":125,"skill":"+0","step":8},"taskchain":"Roguelike","what":"RoguelikeSettlement"}`,
		`[2026-12-29 16:47:36.177][INF] Assistant::append_callback | TaskChainCompleted {"taskchain":"Roguelike","taskid":2,"uuid":"11111111"}`,
	}

	// Verify StrategyStarted is preserved right after TaskChainStart (before routing arrives).
	early, ok := LatestRoguelikeProgress(strings.Join(lines[:2], "\n"))
	if !ok || early.Theme != "BlackFlow" || early.Strategy != "burn_with_investment" {
		t.Fatalf("early progress should retain BlackFlowStrategyStarted: %+v ok=%v", early, ok)
	}

	// Verify StageInfo promotes combat stage name over generic "作战" and ignores numeric node IDs.
	combat, ok := LatestRoguelikeProgress(strings.Join(lines[:6], "\n"))
	if !ok || combat.CurrentNode != "急不可耐" || combat.CurrentTask != "急不可耐" {
		t.Fatalf("combat StageInfo should display stage name, got %+v", combat)
	}
	if len(combat.Milestones) != 1 || combat.Milestones[0] != "burn_floor1_shop:available" {
		t.Fatalf("BlackFlowMilestoneChanged not captured: %+v", combat.Milestones)
	}

	// Verify numeric node ID in BlackFlowNodeResolution does not overwrite "险路尽头".
	final, ok := LatestRoguelikeProgress(strings.Join(lines, "\n"))
	if !ok {
		t.Fatal("expected final progress")
	}
	if final.Theme != "BlackFlow" || final.Strategy != "burn_with_investment" || final.CurrentNode != "险路尽头" {
		t.Fatalf("unexpected final theme/strategy/node: %+v", final)
	}
	if final.LastEvent != "险路尽头" || final.LastOption != "说服同伴" {
		t.Fatalf("unexpected event/option: %+v", final)
	}
	if final.Status != "completed" || final.StrategyOutcome != "burn_completed" || final.Settlement == nil || final.Settlement.Exp != 125 || final.Settlement.Score != 125 {
		t.Fatalf("unexpected final settlement/status: %+v", final)
	}
}
