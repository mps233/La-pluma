package scheduler

import (
	"path/filepath"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

type monthlyAwardState struct {
	GreenMonth  string `json:"greenMonth,omitempty"`
	YellowMonth string `json:"yellowMonth,omitempty"`
	RedMonth    string `json:"redMonth,omitempty"`
}

func (s *Service) monthlyAwardStatePath() string {
	if strings.TrimSpace(s.paths.DataDir) == "" {
		return ""
	}
	return filepath.Join(s.paths.DataDir, awardMonthlyStateFile)
}

func gameMonthKey(now time.Time, clientType string) string {
	// Arknights monthly certificate store resets on the 1st at 04:00 server time.
	shifted := now.In(gameLocation(clientType)).Add(-4 * time.Hour)
	return shifted.Format("2006-01")
}

// daysUntilGameWeekEnd returns the number of whole/partial days (1..7) until
// the next Monday 04:00 reset in the game server's timezone, matching the
// expiry window of weekly-expiring sanity potions.
func daysUntilGameWeekEnd(now time.Time, clientType string) int {
	loc := gameLocation(clientType)
	local := now.In(loc)
	// Shift back 4 hours so the game day starts at 00:00 and week resets Monday 00:00.
	shifted := local.Add(-4 * time.Hour)
	// time.Weekday: Sunday=0, Monday=1, ..., Saturday=6.
	// Days elapsed since Monday (0..6):
	sinceMon := (int(shifted.Weekday()) + 6) % 7
	daysLeft := 7 - sinceMon
	if daysLeft < 1 {
		daysLeft = 1
	}
	if daysLeft > 7 {
		daysLeft = 7
	}
	return daysLeft
}

func (s *Service) loadMonthlyAwardState() monthlyAwardState {
	path := s.monthlyAwardStatePath()
	if path == "" {
		return monthlyAwardState{}
	}
	st, err := jsonstore.ReadTyped(path, monthlyAwardState{})
	if err != nil {
		return monthlyAwardState{}
	}
	return st
}

func (s *Service) saveMonthlyAwardState(st monthlyAwardState) {
	path := s.monthlyAwardStatePath()
	if path == "" {
		return
	}
	_ = jsonstore.Write(path, st, true)
}

func (s *Service) applyMonthlyAwardSkip(task, params map[string]any, clientType string) (map[string]any, map[string]any, []string) {
	st := s.loadMonthlyAwardState()
	month := gameMonthKey(s.now(), clientType)
	nextParams := copyMap(params)
	var skipped []string

	clearIfDone := func(doneMonth string, keys []string, label string) {
		if doneMonth != month {
			return
		}
		anySet := false
		for _, k := range keys {
			if boolField(nextParams, k) {
				nextParams[k] = false
				anySet = true
			}
		}
		if anySet {
			skipped = append(skipped, label)
		}
	}
	clearIfDone(st.GreenMonth, greenTicketAwardKeys, "绿票商店")
	clearIfDone(st.YellowMonth, yellowTicketAwardKeys, "黄票商店")
	clearIfDone(st.RedMonth, redTicketAwardKeys, "红票商店")

	if len(skipped) == 0 {
		return task, params, nil
	}
	nextTask := copyMap(task)
	nextTask["params"] = nextParams
	return nextTask, nextParams, skipped
}

func (s *Service) recordMonthlyAwardCompletions(logText, clientType string) []string {
	if logText == "" {
		return nil
	}
	month := gameMonthKey(s.now(), clientType)
	st := s.loadMonthlyAwardState()
	changed := false
	var completed []string

	if strings.Contains(logText, "MonthlyGreenTicketCompleted") {
		if st.GreenMonth != month {
			st.GreenMonth = month
			changed = true
		}
		completed = append(completed, "绿票商店")
	}
	if strings.Contains(logText, "MonthlyYellowTicketCompleted") {
		if st.YellowMonth != month {
			st.YellowMonth = month
			changed = true
		}
		completed = append(completed, "黄票商店")
	}
	if strings.Contains(logText, "MonthlyRedTicketCompleted") {
		if st.RedMonth != month {
			st.RedMonth = month
			changed = true
		}
		completed = append(completed, "红票商店")
	}
	if changed {
		s.saveMonthlyAwardState(st)
	}
	return completed
}
