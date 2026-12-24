package results

import (
	"fmt"
	"strings"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

type RoguelikeSettlement struct {
	GamePass   *bool `json:"gamePass,omitempty"`
	Floor      int   `json:"floor,omitempty"`
	Step       int   `json:"step,omitempty"`
	Combat     int   `json:"combat,omitempty"`
	Recruit    int   `json:"recruit,omitempty"`
	Collection int   `json:"collection,omitempty"`
	Boss       int   `json:"boss,omitempty"`
	Emergency  int   `json:"emergency,omitempty"`
	Difficulty *int  `json:"difficulty,omitempty"`
	Score      int   `json:"score,omitempty"`
	Exp        int   `json:"exp,omitempty"`
	Skill      int   `json:"skill,omitempty"`
}

type RoguelikeProgress struct {
	Taskchain         string               `json:"taskchain,omitempty"`
	Status            string               `json:"status"`
	Theme             string               `json:"theme,omitempty"`
	Floor             int                  `json:"floor,omitempty"`
	Step              int                  `json:"step,omitempty"`
	CurrentTask       string               `json:"currentTask,omitempty"`
	CurrentNode       string               `json:"currentNode,omitempty"`
	NodeType          string               `json:"nodeType,omitempty"`
	LastEvent         string               `json:"lastEvent,omitempty"`
	LastOption        string               `json:"lastOption,omitempty"`
	Strategy          string               `json:"strategy,omitempty"`
	StrategyOutcome   string               `json:"strategyOutcome,omitempty"`
	TerminationReason string               `json:"terminationReason,omitempty"`
	ActionPoints      *int                 `json:"actionPoints,omitempty"`
	InvestmentCount   int                  `json:"investmentCount,omitempty"`
	InvestmentTotal   int                  `json:"investmentTotal,omitempty"`
	InvestmentFull    bool                 `json:"investmentFull,omitempty"`
	CompletedNodes    int                  `json:"completedNodes,omitempty"`
	Milestones        []string             `json:"milestones,omitempty"`
	RecentEvents      []string             `json:"recentEvents,omitempty"`
	Settlement        *RoguelikeSettlement `json:"settlement,omitempty"`
	RunsCompleted     int                  `json:"runsCompleted,omitempty"`
}

func isRoguelikeChain(chain string) bool {
	switch chain {
	case "Roguelike", "Reclamation", "ReclamationAlgorithm":
		return true
	default:
		return false
	}
}

func isRoguelikeCallback(p CallbackPayload) bool {
	if isRoguelikeChain(p.Taskchain) {
		return true
	}
	return strings.HasPrefix(p.What, "Roguelike") || strings.HasPrefix(p.What, "BlackFlow")
}

func lookupInt(rec map[string]any, keys ...string) (int, bool) {
	for _, key := range keys {
		if n, ok := lookupNumber(rec, key); ok {
			return int(n), true
		}
	}
	return 0, false
}

func lookupString(rec map[string]any, keys ...string) string {
	if rec == nil {
		return ""
	}
	for _, key := range keys {
		if v, ok := rec[key]; ok {
			if s := strings.TrimSpace(jsval.StringOrNullish(v)); s != "" {
				return s
			}
		}
	}
	return ""
}

func lookupBool(rec map[string]any, keys ...string) (bool, bool) {
	if rec == nil {
		return false, false
	}
	for _, key := range keys {
		if v, ok := rec[key]; ok {
			if b, isBool := v.(bool); isBool {
				return b, true
			}
		}
	}
	return false, false
}

func stripRoguelikeTaskPrefix(task string) string {
	task = strings.TrimSpace(task)
	if idx := strings.LastIndex(task, "@"); idx >= 0 && idx+1 < len(task) {
		return strings.TrimSpace(task[idx+1:])
	}
	return task
}

func appendRecentEvent(events []string, entry string) []string {
	entry = strings.TrimSpace(entry)
	if entry == "" {
		return events
	}
	if len(events) > 0 && events[len(events)-1] == entry {
		return events
	}
	events = append(events, entry)
	if len(events) > 4 {
		events = events[len(events)-4:]
	}
	return events
}

func upsertMilestone(milestones []string, id, status string) []string {
	id = strings.TrimSpace(id)
	if id == "" {
		return milestones
	}
	label := id
	if status = strings.TrimSpace(status); status != "" {
		label = fmt.Sprintf("%s:%s", id, status)
	}
	prefix := id + ":"
	for i, existing := range milestones {
		if existing == id || strings.HasPrefix(existing, prefix) {
			milestones[i] = label
			return milestones
		}
	}
	milestones = append(milestones, label)
	if len(milestones) > 6 {
		milestones = milestones[len(milestones)-6:]
	}
	return milestones
}

func LatestRoguelikeProgress(logOutput any) (RoguelikeProgress, bool) {
	var progress RoguelikeProgress
	observed := false

	forEachLogLine(jsval.StringOrNullish(logOutput), func(line string) bool {
		if !strings.Contains(line, CallbackMarker) {
			return true
		}
		if !strings.Contains(line, "Roguelike") && !strings.Contains(line, "Reclamation") && !strings.Contains(line, "BlackFlow") {
			return true
		}
		p, ok := parseCallbackLine(line)
		if !ok || !isRoguelikeCallback(p) {
			return true
		}
		d := jsval.Record(p.Details)

		if p.What == "TaskChainStart" && isRoguelikeChain(p.Taskchain) {
			progress = RoguelikeProgress{
				Taskchain: p.Taskchain,
				Status:    "running",
				Theme:     lookupString(d, "theme"),
			}
			observed = true
			return true
		}

		if !observed {
			progress = RoguelikeProgress{
				Taskchain: p.Taskchain,
				Status:    "running",
			}
			observed = true
		} else if progress.Taskchain == "" && isRoguelikeChain(p.Taskchain) {
			progress.Taskchain = p.Taskchain
		}

		if theme := lookupString(d, "theme"); theme != "" {
			progress.Theme = theme
		}
		applyRoguelikeEvent(&progress, p, d)
		return true
	})

	if !observed {
		return RoguelikeProgress{}, false
	}
	return progress, true
}

func applyRoguelikeEvent(progress *RoguelikeProgress, p CallbackPayload, d map[string]any) {
	switch p.What {
	case "TaskChainCompleted":
		if isRoguelikeChain(p.Taskchain) {
			progress.Status = "completed"
		}
	case "TaskChainError":
		if isRoguelikeChain(p.Taskchain) {
			progress.Status = "failed"
		}
	case "TaskChainStopped":
		if isRoguelikeChain(p.Taskchain) {
			progress.Status = "stopped"
		}
	case "SubTaskStart":
		if task := stripRoguelikeTaskPrefix(lookupString(d, "task", "subtask")); task != "" {
			progress.CurrentTask = task
		}
	case "RoguelikeEvent", "RoguelikeEventSelected":
		name := lookupString(d, "name", "event_name")
		opt := lookupString(d, "option_text", "choose_option", "option")
		if name != "" {
			progress.LastEvent = name
		}
		if opt != "" {
			progress.LastOption = opt
		}
		summary := name
		if summary != "" && opt != "" {
			summary = summary + " · " + opt
		} else if summary == "" {
			summary = opt
		}
		progress.RecentEvents = appendRecentEvent(progress.RecentEvents, summary)
	case "RoguelikeInvestment":
		if count, ok := lookupInt(d, "count", "deposit", "investments_count"); ok {
			progress.InvestmentCount = count
		}
		if total, ok := lookupInt(d, "total", "balance"); ok {
			progress.InvestmentTotal = total
		}
		if full, ok := lookupBool(d, "reached_limit", "full"); ok {
			progress.InvestmentFull = full
		}
	case "RoguelikeSettlement":
		s := &RoguelikeSettlement{}
		if gp, ok := lookupBool(d, "game_pass"); ok {
			s.GamePass = &gp
		}
		if v, ok := lookupInt(d, "floor"); ok {
			s.Floor = v
			if v > 0 {
				progress.Floor = v
			}
		}
		if v, ok := lookupInt(d, "step"); ok {
			s.Step = v
			if v > 0 {
				progress.Step = v
			}
		}
		if v, ok := lookupInt(d, "combat"); ok {
			s.Combat = v
		}
		if v, ok := lookupInt(d, "recruit"); ok {
			s.Recruit = v
		}
		if v, ok := lookupInt(d, "collection"); ok {
			s.Collection = v
		}
		if v, ok := lookupInt(d, "boss"); ok {
			s.Boss = v
		}
		if v, ok := lookupInt(d, "emergency"); ok {
			s.Emergency = v
		}
		if v, ok := lookupInt(d, "difficulty"); ok {
			s.Difficulty = &v
		}
		if v, ok := lookupInt(d, "score"); ok {
			s.Score = v
		}
		if v, ok := lookupInt(d, "exp"); ok {
			s.Exp = v
		}
		if v, ok := lookupInt(d, "skill"); ok {
			s.Skill = v
		}
		progress.Settlement = s
		progress.RunsCompleted++
	case "BlackFlowMapSummary":
		if progress.Theme == "" {
			progress.Theme = "BlackFlow"
		}
		if floor, ok := lookupInt(d, "floor"); ok && floor > 0 {
			progress.Floor = floor
		}
		if node := lookupString(d, "current_node", "updated_node"); node != "" {
			progress.CurrentNode = node
		}
	case "BlackFlowRoutingDecision":
		if progress.Theme == "" {
			progress.Theme = "BlackFlow"
		}
		if profile := lookupString(d, "profile"); profile != "" {
			progress.Strategy = profile
		}
		if floor, ok := lookupInt(d, "floor"); ok && floor > 0 {
			progress.Floor = floor
		}
		if node := lookupString(d, "node_name", "target", "landing"); node != "" {
			progress.CurrentNode = node
		}
		if nt := lookupString(d, "node_type"); nt != "" {
			progress.NodeType = nt
		}
		if ap, ok := lookupInt(d, "action_points_after", "action_points_before"); ok {
			progress.ActionPoints = &ap
		}
	case "BlackFlowNodeResolution":
		if progress.Theme == "" {
			progress.Theme = "BlackFlow"
		}
		if floor, ok := lookupInt(d, "floor"); ok && floor > 0 {
			progress.Floor = floor
		}
		if node := lookupString(d, "node", "node_name"); node != "" {
			progress.CurrentNode = node
		}
		if nt := lookupString(d, "node_type"); nt != "" {
			progress.NodeType = nt
		}
		if ev := lookupString(d, "event_name"); ev != "" {
			progress.LastEvent = ev
			progress.RecentEvents = appendRecentEvent(progress.RecentEvents, ev)
		}
		if lookupString(d, "progress") == "completed" {
			progress.CompletedNodes++
		}
	case "BlackFlowMilestone":
		if progress.Theme == "" {
			progress.Theme = "BlackFlow"
		}
		if floor, ok := lookupInt(d, "floor"); ok && floor > 0 {
			progress.Floor = floor
		}
		progress.Milestones = upsertMilestone(progress.Milestones, lookupString(d, "milestone_id"), lookupString(d, "status", "progress"))
	case "BlackFlowStrategyResult":
		if progress.Theme == "" {
			progress.Theme = "BlackFlow"
		}
		if profile := lookupString(d, "profile"); profile != "" {
			progress.Strategy = profile
		}
		if outcome := lookupString(d, "outcome"); outcome != "" {
			progress.StrategyOutcome = outcome
		}
		if reason := lookupString(d, "termination_reason"); reason != "" {
			progress.TerminationReason = reason
		}
	}
}
