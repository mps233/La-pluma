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
