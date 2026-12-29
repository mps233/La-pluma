package results

import (
	"encoding/json"
	"io"
	"regexp"
	"strings"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const CallbackMarker = "Assistant::append_callback | "

type CallbackPayload struct {
	What      string         `json:"what,omitempty"`
	Taskchain string         `json:"taskchain,omitempty"`
	Class     string         `json:"class,omitempty"`
	Details   map[string]any `json:"details,omitempty"`
	Callback  string         `json:"callback,omitempty"`
}
type SanityReading struct {
	Current  float64 `json:"current"`
	Max      float64 `json:"max"`
	ReportAt string  `json:"reportAt"`
}
type FightDropItem struct {
	ItemID string  `json:"itemId"`
	Name   string  `json:"name"`
	Count  float64 `json:"count"`
}
type FightCallbackSummary struct {
	Stage              string
	Items              []FightDropItem
	SanityUsed         float64
	Battles            int
	RemainingSanity    float64
	HasRemainingSanity bool
}
type RecruitCallbackSummary struct {
	Observed, NoPermit, NoRefresh, Failed, Completed bool
	StartedCount, CollectedCount, ExpeditedCount     int
	RefreshCount, HighestLevel                       int
	PreservedTags                                    []string
}
type InfrastCallbackSummary struct {
	Observed, RewardCollected, RotationApplied, DroneUsed bool
	ClueExchange, TrainingContinued, TrainingCompleted    bool
	TrainingProcessing, Failed, Entered                   bool
	ObservedFacilities                                    []string
	CluesReceived, CluesSent                              int
}
type MallCallbackSummary struct {
	Observed, CreditCollected, NoMoney, VisitLimited bool
	NoFriends, Failed, Entered                       bool
	VisitedCount, PurchasedCount                     int
}

func parseCallbackLine(line string) (CallbackPayload, bool) {
	mi := strings.Index(line, CallbackMarker)
	if mi < 0 {
		return CallbackPayload{}, false
	}
	cb := line[mi+len(CallbackMarker):]
	ji := strings.IndexByte(cb, '{')
	if ji < 0 {
		return CallbackPayload{}, false
	}
	dec := json.NewDecoder(strings.NewReader(cb[ji:]))
	dec.UseNumber()
	var parsed, extra any
	if dec.Decode(&parsed) != nil || dec.Decode(&extra) != io.EOF {
		return CallbackPayload{}, false
	}
	rec := jsval.Record(parsed)
	if rec == nil {
		return CallbackPayload{}, false
	}
	p := CallbackPayload{Callback: strings.TrimSpace(cb[:ji])}
	p.What, _ = rec["what"].(string)
	p.Taskchain, _ = rec["taskchain"].(string)
	p.Class, _ = rec["class"].(string)
	p.Details, _ = rec["details"].(map[string]any)
	return p, true
}

func forEachLogLine(raw string, fn func(line string) bool) {
	for rem := raw; len(rem) > 0; {
		var line string
		if nl := strings.IndexByte(rem, '\n'); nl >= 0 {
			line, rem = rem[:nl], rem[nl+1:]
		} else {
			line, rem = rem, ""
		}
		if !fn(line) {
			return
		}
	}
}

func forEachLogLineReverse(raw string, fn func(line string) bool) {
	for rem := raw; len(rem) > 0; {
		var line string
		if nl := strings.LastIndexByte(rem, '\n'); nl >= 0 {
			line, rem = rem[nl+1:], rem[:nl]
		} else {
			line, rem = rem, ""
		}
		if !fn(line) {
			return
		}
	}
}

func ParseMaaCallbackPayloads(logOutput any) []CallbackPayload {
	events := make([]CallbackPayload, 0)
	forEachLogLine(jsval.StringOrNullish(logOutput), func(line string) bool {
		if p, ok := parseCallbackLine(line); ok {
			events = append(events, p)
		}
		return true
	})
	return events
}

func lookupNumber(rec map[string]any, key string) (float64, bool) {
	if rec == nil {
		return 0, false
	}
	v, ok := rec[key]
	if !ok {
		return 0, false
	}
	return jsval.FiniteNumberOrNull(v)
}

func LatestSanityState(logOutput any) (SanityReading, bool) {
	var latest SanityReading
	found := false
	forEachLogLineReverse(jsval.StringOrNullish(logOutput), func(line string) bool {
		if !strings.Contains(line, "SanityBeforeStage") {
			return true
		}
		p, ok := parseCallbackLine(line)
		if !ok || p.What != "SanityBeforeStage" {
			return true
		}
		d := jsval.Record(p.Details)
		cur, ok1 := lookupNumber(d, "current_sanity")
		maxVal, ok2 := lookupNumber(d, "max_sanity")
		if ok1 && ok2 && maxVal > 0 {
			latest, found = SanityReading{Current: cur, Max: maxVal, ReportAt: jsval.StringOrNullish(d["report_time"])}, true
			return false
		}
		return true
	})
	return latest, found
}

func SummarizeFightCallbacks(logOutput any) FightCallbackSummary {
	var summary FightCallbackSummary
	items, idx := make([]FightDropItem, 0, 4), map[string]int{}
	var sanityCost, lastFinished, before, after float64
	var haveBefore, haveAfter bool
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
		itemID := jsval.StringOrNullish(coalesce(item, "itemId", "id"))
		name := jsval.StringOrNullish(coalesce(item, "itemName", "name"))
		if name == "" {
			name = itemID
		}
		key := itemID + "\x00" + name
		if pos, exists := idx[key]; exists {
			items[pos].Count += count
			return
		}
		idx[key] = len(items)
		items = append(items, FightDropItem{ItemID: itemID, Name: name, Count: count})
	}
	forEachLogLine(jsval.StringOrNullish(logOutput), func(line string) bool {
		if !strings.Contains(line, CallbackMarker) {
			return true
		}
		if !strings.Contains(line, "StageDrops") && !strings.Contains(line, "FightTimes") && !strings.Contains(line, "SanityBeforeStage") {
			return true
		}
		p, ok := parseCallbackLine(line)
		if !ok {
			return true
		}
		d := jsval.Record(p.Details)
		switch p.What {
		case "StageDrops":
			if code, ok := jsval.Record(d["stage"])["stageCode"].(string); ok && code != "" {
				summary.Stage = code
			}
			list := jsval.Array(d["stats"])
			if len(list) == 0 {
				list = jsval.Array(d["drops"])
			}
			for _, e := range list {
				addItem(e)
			}
		case "FightTimes":
			cost, okCost := lookupNumber(d, "sanity_cost")
			if !okCost || cost <= 0 {
				return true
			}
			series := 1.0
			if s, okSeries := lookupNumber(d, "series"); okSeries && s >= 1 {
				series = s
			}
			perRunCost := cost / series
			fin, okFin := lookupNumber(d, "times_finished")
			if !okFin {
				sanityCost += cost
				lastFinished += series
			} else if fin > lastFinished {
				delta := fin - lastFinished
				lastFinished = fin
				if delta > 0 {
					sanityCost += delta * perRunCost
				}
			}
		case "SanityBeforeStage":
			if cur, ok := lookupNumber(d, "current_sanity"); ok {
				if !haveBefore {
					before, haveBefore = cur, true
				}
				after, haveAfter = cur, true
			}
		}
		return true
	})
	if sanityCost > 0 {
		summary.SanityUsed = sanityCost
	} else if haveBefore && haveAfter && before > after {
		summary.SanityUsed = before - after
	}
	if haveAfter {
		summary.RemainingSanity = after
		summary.HasRemainingSanity = true
	}
	summary.Items, summary.Battles = items, int(lastFinished)
	return summary
}

func coalesce(m map[string]any, keys ...string) any {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			return v
		}
	}
	return nil
}

func chainEvents(logOutput any, chain string) ([]CallbackPayload, map[string]int, []string) {
	var events []CallbackPayload
	counts := map[string]int{}
	var names []string
	forEachLogLine(jsval.StringOrNullish(logOutput), func(line string) bool {
		if !strings.Contains(line, CallbackMarker) || !strings.Contains(line, chain) {
			return true
		}
		p, ok := parseCallbackLine(line)
		if !ok || p.Taskchain != chain {
			return true
		}
		events = append(events, p)
		if p.Callback == "SubTaskStart" {
			if name := strings.TrimSpace(jsval.StringOrNullish(jsval.Record(p.Details)["task"])); name != "" {
				counts[name]++
				names = append(names, name)
			}
		}
		return true
	})
	return events, counts, names
}

func uniqueStrings(vals []string) []string {
	seen, out := make(map[string]struct{}, len(vals)), make([]string, 0, len(vals))
	for _, v := range vals {
		if v != "" {
			if _, ok := seen[v]; !ok {
				seen[v] = struct{}{}
				out = append(out, v)
			}
		}
	}
	return out
}

func SummarizeRecruitCallbacks(logOutput any, preserveTags []string) RecruitCallbackSummary {
	events, counts, _ := chainEvents(logOutput, "Recruit")
	s := RecruitCallbackSummary{
		Observed: len(events) > 0, StartedCount: counts["RecruitConfirm"], CollectedCount: counts["RecruitFinish"],
		ExpeditedCount: counts["RecruitNowConfirm"], NoPermit: counts["RecruitNoPermit"] > 0, NoRefresh: counts["RecruitNoRefresh"] > 0,
	}
	if !s.Observed {
		return s
	}
	var detected []string
	for _, e := range events {
		switch {
		case e.Callback == "TaskChainError":
			s.Failed = true
		case e.Callback == "TaskChainCompleted":
			s.Completed = true
		case e.Callback == "SubTaskExtraInfo" && e.What == "RecruitTagsRefreshed":
			s.RefreshCount++
		case e.Callback == "SubTaskExtraInfo" && e.What == "RecruitResult":
			if lvl, ok := lookupNumber(jsval.Record(e.Details), "level"); ok && int(lvl) > s.HighestLevel {
				s.HighestLevel = int(lvl)
			}
		case e.Callback == "SubTaskExtraInfo" && e.What == "RecruitPreservedTag":
			for _, v := range jsval.Array(jsval.Record(e.Details)["tags"]) {
				if t, ok := v.(string); ok && t != "" {
					detected = append(detected, t)
				}
			}
		}
	}
	detected = uniqueStrings(detected)
	if cfg := uniqueStrings(preserveTags); len(cfg) > 0 {
		detSet := map[string]bool{}
		for _, d := range detected {
			detSet[d] = true
		}
		var matched []string
		for _, tag := range cfg {
			if detSet[tag] {
				matched = append(matched, tag)
			}
		}
		if len(matched) > 0 {
			s.PreservedTags = matched
			return s
		}
	}
	s.PreservedTags = detected
	return s
}

var (
	facilityTaskClasses = [][2]string{
		{"InfrastMfgTask", "Mfg"}, {"InfrastTradeTask", "Trade"}, {"InfrastPowerTask", "Power"},
		{"InfrastControlTask", "Control"}, {"InfrastReceptionTask", "Reception"}, {"InfrastOfficeTask", "Office"},
		{"InfrastRecycleTask", "Recycle"}, {"InfrastDormTask", "Dorm"}, {"InfrastProcessingTask", "Processing"},
		{"InfrastTrainingTask", "Training"}, {"InfrastAssistantChangeTask", "AssistantChange"},
	}
	clueSentPattern         = regexp.MustCompile(`^ClueGiveTo\d+(?:st|nd|rd|th)Confirm$`)
	trainingContinuePattern = regexp.MustCompile(`^InfrastTrainingContinue\d+$`)
)

func SummarizeInfrastCallbacks(logOutput any) InfrastCallbackSummary {
	events, counts, names := chainEvents(logOutput, "Infrast")
	s := InfrastCallbackSummary{Observed: len(events) > 0}
	if !s.Observed {
		return s
	}
	var facs []string
	for _, e := range events {
		if e.Callback == "TaskChainError" {
			s.Failed = true
		} else if e.Callback == "SubTaskStart" {
			for _, f := range facilityTaskClasses {
				if strings.Contains(e.Class, f[0]) {
					facs = append(facs, f[1])
					break
				}
			}
		}
	}
	s.ObservedFacilities = uniqueStrings(facs)
	s.RewardCollected = counts["InfrastReward"] > 0
	s.RotationApplied = counts["InfrastRotationClick"]+counts["InfrastConfirmButton"]+counts["InfrastDormConfirmButton"] > 0
	s.DroneUsed = counts["DroneConfirm"] > 0
	s.CluesReceived = counts["GetSelfClue"] + counts["GetFriendClue"] + counts["InfrastReceptionMessageBoard-Received"]
	s.ClueExchange = counts["InfrastClueQuickInsertConfirm"]+counts["UnlockClues"]+counts["EndOfClueExchange"] > 0
	s.TrainingCompleted = counts["InfrastTrainingCompleted"] > 0
	s.TrainingProcessing = counts["InfrastTrainingProcessing"] > 0
	for _, name := range names {
		if clueSentPattern.MatchString(name) {
			s.CluesSent++
		}
		if trainingContinuePattern.MatchString(name) {
			s.TrainingContinued = true
		}
	}
	s.Entered = len(s.ObservedFacilities) > 0 || counts["InfrastEnteredFlag"]+counts["InfrastNotification"] > 0
	return s
}

func SummarizeMallCallbacks(logOutput any) MallCallbackSummary {
	events, counts, _ := chainEvents(logOutput, "Mall")
	s := MallCallbackSummary{
		Observed: len(events) > 0, CreditCollected: counts["CollectCredit"] > 0,
		NoMoney: counts["CreditShop-NoMoney"] > 0, VisitLimited: counts["VisitLimited"] > 0, NoFriends: counts["NoFriends"] > 0,
	}
	if !s.Observed {
		return s
	}
	prev := ""
	for _, e := range events {
		switch e.Callback {
		case "TaskChainError":
			s.Failed = true
		case "SubTaskStart":
			task := strings.TrimSpace(jsval.StringOrNullish(jsval.Record(e.Details)["task"]))
			if task == "VisitNext" || task == "VisitNextOcr" {
				if !(task == "VisitNextOcr" && prev == "VisitNext") {
					s.VisitedCount++
				}
				prev = task
			} else if task != "" {
				prev = ""
			}
			if task == "CreditShop-Bought" {
				if times, ok := lookupNumber(jsval.Record(e.Details), "exec_times"); !ok || int(times) == 1 {
					s.PurchasedCount++
				}
			}
		}
	}
	s.Entered = s.VisitedCount > 0 || s.CreditCollected ||
		counts["FriendsList"]+counts["StartToVisit"]+counts["Mall"]+counts["CreditStoreOcr"]+counts["CreditShop-BuyIt"]+counts["CreditShop-Bought"] > 0
	return s
}
