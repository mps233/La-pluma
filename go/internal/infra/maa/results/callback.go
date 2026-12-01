// Package results ports the MaaCore callback and task-result parsers used by
// the Node scheduler. Parsers are pure: they never start MAA or touch a
// device, and they tolerate the incomplete lines produced by incremental log
// checkpoints.
package results

import (
	"bytes"
	"encoding/json"
	"io"
	"strings"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	// CallbackMarker prefixes structured MaaCore callback lines.
	CallbackMarker = "Assistant::append_callback | "
)

type CallbackPayload struct {
	What      string         `json:"what,omitempty"`
	Taskchain string         `json:"taskchain,omitempty"`
	Class     string         `json:"class,omitempty"`
	Details   map[string]any `json:"details,omitempty"`
	Callback  string         `json:"callback,omitempty"`
}

// ParseMaaCallbackPayloads parses every structured callback line in a log
// window. Incomplete final lines are ignored.
func ParseMaaCallbackPayloads(logOutput any) []CallbackPayload {
	events := make([]CallbackPayload, 0)
	for _, line := range strings.Split(jsval.StringOrNullish(logOutput), "\n") {
		markerIndex := strings.Index(line, CallbackMarker)
		if markerIndex == -1 {
			continue
		}

		callback := line[markerIndex+len(CallbackMarker):]
		jsonIndex := strings.Index(callback, "{")
		if jsonIndex == -1 {
			continue
		}

		var parsed any
		if err := decodeCallbackJSON([]byte(callback[jsonIndex:]), &parsed); err != nil {
			continue
		}
		record := jsval.Record(parsed)
		if record == nil {
			continue
		}

		payload := CallbackPayload{Callback: strings.TrimSpace(callback[:jsonIndex])}
		if value, ok := record["what"].(string); ok {
			payload.What = value
		}
		if value, ok := record["taskchain"].(string); ok {
			payload.Taskchain = value
		}
		if value, ok := record["class"].(string); ok {
			payload.Class = value
		}
		if value, ok := record["details"].(map[string]any); ok {
			payload.Details = value
		}
		events = append(events, payload)
	}
	return events
}

func decodeCallbackJSON(data []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return io.ErrUnexpectedEOF
		}
		return err
	}
	return nil
}

// SanityReading is the newest current/max sanity MaaCore reported.
type SanityReading struct {
	Current  float64 `json:"current"`
	Max      float64 `json:"max"`
	ReportAt string  `json:"reportAt"`
}

// LatestSanityState returns the newest SanityBeforeStage reading in a log window, in log order.
// Only fight callbacks report it; a log with no fight in the window has none.
func LatestSanityState(logOutput any) (SanityReading, bool) {
	var latest SanityReading
	found := false
	for _, payload := range ParseMaaCallbackPayloads(logOutput) {
		if payload.What != "SanityBeforeStage" {
			continue
		}
		details := jsval.Record(payload.Details)
		current, okCurrent := lookupNumber(details, "current_sanity")
		max, okMax := lookupNumber(details, "max_sanity")
		if !okCurrent || !okMax || max <= 0 {
			continue
		}
		latest = SanityReading{
			Current:  current,
			Max:      max,
			ReportAt: jsval.StringOrNullish(details["report_time"]),
		}
		found = true
	}
	return latest, found
}

// LatestSanityState returns the newest SanityBeforeStage reading in a log window, in log order.

// FightDropItem is one aggregated drop inside a fight window.
type FightDropItem struct {
	ItemID string  `json:"itemId"`
	Name   string  `json:"name"`
	Count  float64 `json:"count"`
}

// FightCallbackSummary collapses MaaCore fight callbacks from one window.
// StageDrops.stats[].addQuantity is the per-battle delta while quantity is the
// cumulative owned count, so stats wins over drops when both are present.
type FightCallbackSummary struct {
	Stage      string
	Items      []FightDropItem
	SanityUsed float64
	Battles    int
}

// SummarizeFightCallbacks mirrors the Node summarizeFightCallbacks: it reads
// the stage, the drop deltas and the sanity MaaCore reported for this window.
func SummarizeFightCallbacks(logOutput any) FightCallbackSummary {
	var summary FightCallbackSummary
	items := make([]FightDropItem, 0, 4)
	index := make(map[string]int)
	sanityCost := float64(0)
	// FightTimes.times_finished restarts at 0 only when a new Fight chain
	// starts; its final value is the battle count for the whole chain.
	lastFinished := float64(0)
	sanityBefore, sanityAfter := float64(0), float64(0)
	haveBefore, haveAfter := false, false

	addItem := func(raw any) {
		item := jsval.Record(raw)
		if item == nil {
			return
		}
		count, ok := lookupNumber(item, "addQuantity")
		if !ok {
			count, ok = lookupNumber(item, "quantity")
		}
		if !ok || count <= 0 {
			return
		}
		itemID := jsval.StringOrNullish(coalesceField(item, "itemId", "id"))
		name := jsval.StringOrNullish(coalesceField(item, "itemName", "name"))
		if name == "" {
			name = itemID
		}
		key := itemID + "\x00" + name
		if position, exists := index[key]; exists {
			items[position].Count += count
			return
		}
		index[key] = len(items)
		items = append(items, FightDropItem{ItemID: itemID, Name: name, Count: count})
	}

	for _, payload := range ParseMaaCallbackPayloads(logOutput) {
		details := jsval.Record(payload.Details)
		switch payload.What {
		case "StageDrops":
			stageDetails := jsval.Record(details["stage"])
			if code, ok := stageDetails["stageCode"].(string); ok && code != "" {
				summary.Stage = code
			}
			stats := jsval.Array(details["stats"])
			if len(stats) > 0 {
				for _, entry := range stats {
					addItem(entry)
				}
			} else {
				for _, entry := range jsval.Array(details["drops"]) {
					addItem(entry)
				}
			}
		case "FightTimes":
			// MaaCore reports the plugin before every battle and repeats the
			// final report. times_finished is the battle count finished so far
			// (it jumps by the series size on 连战), and sanity_cost is the cost
			// of that whole series, so only an increase adds cost.
			cost, okCost := lookupNumber(details, "sanity_cost")
			if !okCost || cost <= 0 {
				continue
			}
			finished, okFinished := lookupNumber(details, "times_finished")
			if !okFinished {
				sanityCost += cost
				lastFinished++
				continue
			}
			if finished <= lastFinished {
				continue
			}
			lastFinished = finished
			if finished > 0 {
				sanityCost += cost
			}
		case "SanityBeforeStage":
			if current, ok := lookupNumber(details, "current_sanity"); ok {
				if !haveBefore {
					sanityBefore = current
					haveBefore = true
				}
				sanityAfter = current
				haveAfter = true
			}
		}
	}

	switch {
	case sanityCost > 0:
		summary.SanityUsed = sanityCost
	case haveBefore && haveAfter && sanityBefore > sanityAfter:
		summary.SanityUsed = sanityBefore - sanityAfter
	}
	summary.Items = items
	summary.Battles = int(lastFinished)
	return summary
}

// coalesceField returns the first present, non-empty string field.
func coalesceField(record map[string]any, keys ...string) any {
	for _, key := range keys {
		if value, exists := record[key]; exists && value != nil {
			return value
		}
	}
	return nil
}
