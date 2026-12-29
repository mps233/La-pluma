package results

import (
	"strconv"
	"strings"
	"testing"
)

const fightWindow = `[2026-11-30 08:20:50.597][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo {"class":"asst::StageDropsTaskPlugin","details":{"drops":[{"dropType":"EXP_LMB_DROP","itemId":"4001","itemName":"龙门币","quantity":252},{"dropType":"NORMAL_DROP","itemId":"31053","itemName":"化合切削液","quantity":1}],"stage":{"stageCode":"OS-9","stageId":"act46side_09_rep"},"stars":3,"stats":[{"addQuantity":1,"itemId":"31053","itemName":"化合切削液","quantity":5},{"addQuantity":21,"itemId":"act46side_token_detector","itemName":"雪地用多功能探测器","quantity":168},{"addQuantity":252,"itemId":"4001","itemName":"龙门币","quantity":2016}]},"subtask":"StageDropsTask","taskchain":"Fight","taskid":1,"uuid":"11111111","what":"StageDrops"}
[2026-11-30 08:20:57.000][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo {"class":"asst::FightTimesTaskPlugin","details":{"sanity_cost":21,"series":1,"times_finished":1},"subtask":"FightTimesTask","taskchain":"Fight","taskid":1,"uuid":"11111111","what":"FightTimes"}
[2026-11-30 08:23:21.184][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo {"class":"asst::StageDropsTaskPlugin","details":{"stage":{"stageCode":"OS-9"},"stats":[{"addQuantity":1,"itemId":"31053","itemName":"化合切削液","quantity":6}]},"subtask":"StageDropsTask","taskchain":"Fight","what":"StageDrops"}`

func TestSummarizeFightCallbacksUsesStatDeltas(t *testing.T) {
	summary := SummarizeFightCallbacks(fightWindow)
	if summary.Stage != "OS-9" {
		t.Fatalf("stage = %q", summary.Stage)
	}
	if summary.SanityUsed != 21 {
		t.Fatalf("sanity = %v", summary.SanityUsed)
	}
	// addQuantity is the per-battle delta; the cumulative quantity must not leak in.
	counts := map[string]float64{}
	for _, item := range summary.Items {
		counts[item.ItemID] += item.Count
	}
	if counts["31053"] != 2 || counts["4001"] != 252 || counts["act46side_token_detector"] != 21 {
		t.Fatalf("items = %#v", summary.Items)
	}
}

func TestSummarizeFightCallbacksFallsBackToSanityReadings(t *testing.T) {
	log := strings.Join([]string{
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"current_sanity":30,"max_sanity":210},"what":"SanityBeforeStage","taskchain":"Fight"}`,
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"current_sanity":9,"max_sanity":210},"what":"SanityBeforeStage","taskchain":"Fight"}`,
	}, "\n")
	summary := SummarizeFightCallbacks(log)
	if summary.SanityUsed != 21 {
		t.Fatalf("sanity = %v", summary.SanityUsed)
	}
	if len(summary.Items) != 0 {
		t.Fatalf("items = %#v", summary.Items)
	}
}

// A real chain reports FightTimes before every battle and repeats the final
// one, so summing sanity_cost blindly over-counts the last battle.
func TestSummarizeFightCallbacksDoesNotDoubleCountRepeatedReports(t *testing.T) {
	var lines []string
	for finished := 0; finished <= 10; finished++ {
		lines = append(lines, `Assistant::append_callback | SubTaskExtraInfo {"details":{"sanity_cost":21,"series":1,"times_finished":`+
			strconv.Itoa(finished)+`},"what":"FightTimes","taskchain":"Fight"}`)
	}
	// MaaCore repeats the terminal report after the chain ends.
	lines = append(lines, lines[len(lines)-1], lines[len(lines)-1])

	summary := SummarizeFightCallbacks(strings.Join(lines, "\n"))
	if summary.SanityUsed != 210 {
		t.Fatalf("sanity = %v, want 210", summary.SanityUsed)
	}
	if summary.Battles != 10 {
		t.Fatalf("battles = %d, want 10", summary.Battles)
	}
}

func TestSummarizeFightCallbacksAccountsForMultiRunSeriesDelta(t *testing.T) {
	// Real MAA series=0 log: runs 2x PR-B-2 (36 sanity/run = 72 total), then
	// resets series to 1 on the post-battle check where times_finished jumps 0 -> 2.
	log := strings.Join([]string{
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"current_sanity":105,"max_sanity":210},"what":"SanityBeforeStage","taskchain":"Fight"}`,
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"sanity_cost":360,"series":10,"times_finished":0},"what":"FightTimes","taskchain":"Fight"}`,
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"sanity_cost":72,"series":2,"times_finished":0},"what":"FightTimes","taskchain":"Fight"}`,
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"current_sanity":33,"max_sanity":210},"what":"SanityBeforeStage","taskchain":"Fight"}`,
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"sanity_cost":36,"series":1,"times_finished":2},"what":"FightTimes","taskchain":"Fight"}`,
		`Assistant::append_callback | SubTaskExtraInfo {"details":{"sanity_cost":36,"series":1,"times_finished":2},"what":"FightTimes","taskchain":"Fight"}`,
	}, "\n")

	summary := SummarizeFightCallbacks(log)
	if summary.Battles != 2 {
		t.Fatalf("battles = %d, want 2", summary.Battles)
	}
	if summary.SanityUsed != 72 {
		t.Fatalf("sanity = %v, want 72", summary.SanityUsed)
	}
	if !summary.HasRemainingSanity || summary.RemainingSanity != 33 {
		t.Fatalf("remaining sanity = (%v, %v), want (33, true)", summary.RemainingSanity, summary.HasRemainingSanity)
	}
}
