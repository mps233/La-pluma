package results

import (
	"strings"
	"testing"
)

func FuzzMaaResultsParsers(f *testing.F) {
	f.Add(`[2026-12-24 10:00:00.000][INF] ` + CallbackMarker + `SubTaskExtraInfo {"what":"StageDrops","details":{"drops":[{"itemId":"30013","itemName":"固源岩组","quantity":2,"addQuantity":2}],"stats":[{"itemId":"30013","itemName":"固源岩组","quantity":2}],"stage":{"stageCode":"1-7","stageId":"main_01-07"}}}`)
	f.Add(`[2026-12-24 10:00:00.000][INF] ` + CallbackMarker + `SubTaskExtraInfo {"what":"SanityBeforeStage","details":{"current_sanity":120,"max_sanity":135}}`)
	f.Add(`[2026-12-24 10:00:00.000][INF] ` + CallbackMarker + `SubTaskExtraInfo {"what":"RoguelikeEvent","taskchain":"Roguelike","details":{"theme":"Sarkaz","name":"不期而遇"}}`)
	f.Add(CallbackMarker + `SubTaskExtraInfo {{{{{`)

	f.Fuzz(func(t *testing.T, input string) {
		if len(input) > 64*1024 {
			return
		}
		_ = ParseMaaCallbackPayloads(input)
		_, _ = LatestSanityState(input)
		_ = SummarizeFightCallbacks(input)
		_, _ = LatestRoguelikeProgress(input)
	})
}

func makeRealisticMaaLog(targetBytes int) string {
	noise := "[2026-12-24 10:01:02.123][TRC][Px1234][Tx5678] MatchTemplate: stage_start.png score=0.9812 rect=[120,450,200,80]\n"
	cbDrop := "[2026-12-24 10:01:05.456][INF][Px1234][Tx5678] " + CallbackMarker + `SubTaskExtraInfo {"what":"StageDrops","details":{"drops":[{"itemId":"30013","itemName":"固源岩组","quantity":2,"addQuantity":2}],"stats":[{"itemId":"30013","itemName":"固源岩组","quantity":2}],"stage":{"stageCode":"1-7","stageId":"main_01-07"}}}` + "\n"
	cbSanity := "[2026-12-24 10:01:06.000][INF][Px1234][Tx5678] " + CallbackMarker + `SubTaskExtraInfo {"what":"SanityBeforeStage","details":{"current_sanity":114,"max_sanity":135}}` + "\n"
	cbRogue := "[2026-12-24 10:01:07.000][INF][Px1234][Tx5678] " + CallbackMarker + `SubTaskExtraInfo {"what":"RoguelikeEvent","taskchain":"Roguelike","details":{"theme":"Sarkaz","name":"不期而遇"}}` + "\n"
	var b strings.Builder
	b.Grow(targetBytes + 1024)
	for i := 0; b.Len() < targetBytes; i++ {
		switch i % 40 {
		case 0:
			b.WriteString(cbDrop)
		case 1:
			b.WriteString(cbSanity)
		case 2:
			b.WriteString(cbRogue)
		default:
			b.WriteString(noise)
		}
	}
	return b.String()
}

func BenchmarkParseMaaCallbackPayloads_1MB(b *testing.B) {
	logData := makeRealisticMaaLog(1024 * 1024)
	b.SetBytes(int64(len(logData)))
	b.ResetTimer()
	for b.Loop() {
		if len(ParseMaaCallbackPayloads(logData)) == 0 {
			b.Fatal("expected callbacks")
		}
	}
}

func BenchmarkLatestSanityState_1MB(b *testing.B) {
	logData := makeRealisticMaaLog(1024 * 1024)
	b.SetBytes(int64(len(logData)))
	b.ResetTimer()
	for b.Loop() {
		if _, ok := LatestSanityState(logData); !ok {
			b.Fatal("expected sanity reading")
		}
	}
}

func BenchmarkSummarizeFightCallbacks_1MB(b *testing.B) {
	logData := makeRealisticMaaLog(1024 * 1024)
	b.SetBytes(int64(len(logData)))
	b.ResetTimer()
	for b.Loop() {
		_ = SummarizeFightCallbacks(logData)
	}
}

func BenchmarkLatestRoguelikeProgress_1MB(b *testing.B) {
	logData := makeRealisticMaaLog(1024 * 1024)
	b.SetBytes(int64(len(logData)))
	b.ResetTimer()
	for b.Loop() {
		if _, ok := LatestRoguelikeProgress(logData); !ok {
			b.Fatal("expected roguelike progress")
		}
	}
}
