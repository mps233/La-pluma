package agentapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

var moduleMissionBattleCountPattern = regexp.MustCompile(`完成\s*(\d+)\s*次战斗`)

func inferModuleMissionLoopTimes(missions []training.ModuleMissionState) int {
	times := 1
	for _, ms := range missions {
		if m := moduleMissionBattleCountPattern.FindStringSubmatch(ms.Desc); len(m) == 2 {
			if n, err := strconv.Atoi(m[1]); err == nil && n > times && n <= 20 {
				times = n
			}
		}
	}
	return times
}

func (h *Handler) loadOwnedOperatorNames() map[string]bool {
	owned := map[string]bool{}
	val, err := jsonstore.Read(h.app.Config().Paths.OperBoxPath(), nil)
	if err != nil || val == nil {
		return owned
	}
	doc, err := snapshot.DecodeOperBox(val)
	if err != nil {
		return owned
	}
	for _, op := range doc.AllOpers {
		if op.Own && strings.TrimSpace(op.Name) != "" {
			owned[strings.TrimSpace(op.Name)] = true
		}
	}
	for _, raw := range doc.Data {
		if rec, ok := raw.(map[string]any); ok {
			if rec["own"] == true {
				if name, ok := rec["name"].(string); ok && strings.TrimSpace(name) != "" {
					owned[strings.TrimSpace(name)] = true
				}
			}
		}
	}
	return owned
}

func (h *Handler) moduleMissionCopilots(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	opID := strings.TrimSpace(q.Get("operatorId"))
	modID := strings.TrimSpace(q.Get("moduleId"))
	opName := strings.TrimSpace(q.Get("operatorName"))
	stageID := strings.TrimSpace(q.Get("stageId"))
	stageCode := ""
	modName := ""
	typeLabel := "模组"
	var missions []training.ModuleMissionState

	if opID != "" && h.app.Training != nil {
		if cat, err := h.app.Training.GetModuleOperators(training.ModuleOperatorFilters{Status: "all"}); err == nil {
			for _, op := range cat.Operators {
				if op.ID != opID {
					continue
				}
				if opName == "" {
					opName = op.Name
				}
				for _, m := range op.Modules {
					if modID != "" && m.ID != modID {
						continue
					}
					modID = m.ID
					modName = m.Name
					typeLabel = m.TypeLabel
					missions = m.Missions
					for _, ms := range m.Missions {
						if stageID == "" && strings.TrimSpace(ms.JumpStageID) != "" {
							stageID = strings.TrimSpace(ms.JumpStageID)
						}
						if stageCode == "" && strings.TrimSpace(ms.JumpStageCode) != "" {
							stageCode = strings.TrimSpace(ms.JumpStageCode)
						}
					}
					break
				}
				break
			}
		}
	}
	if opName == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_OPERATOR_REQUIRED", "缺少干员参数", nil))
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()

	prts := h.app.Copilot.PRTS()
	var rawItems []any
	var queryErr error
	if stageID != "" {
		rawItems, queryErr = prts.QueryCopilotsWithDocument(ctx, stageID, opName, 1, 15, "views")
	}
	if len(rawItems) == 0 {
		fallback, err := prts.QueryCopilotsWithDocument(ctx, "", opName+"模组任务", 1, 15, "views")
		if err == nil && len(fallback) > 0 {
			rawItems = fallback
			queryErr = nil
		} else if queryErr == nil {
			queryErr = err
		}
	}
	if len(rawItems) == 0 && queryErr != nil {
		writeError(w, queryErr)
		return
	}

	ownedNames := h.loadOwnedOperatorNames()
	hasBox := len(ownedNames) > 0

	type scored struct {
		entry          map[string]any
		mentionsModule bool
		canRun         bool
		views          float64
	}
	candidates := make([]scored, 0, len(rawItems))
	seen := map[string]struct{}{}
	for _, raw := range rawItems {
		parsed := parseCopilotSearchItem(raw)
		if parsed == nil {
			continue
		}
		id := fmt.Sprint(parsed["id"])
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}

		rec, _ := raw.(map[string]any)
		details := ""
		opers := []string{}
		if text, ok := rec["content"].(string); ok && text != "" {
			var content map[string]any
			if json.Unmarshal([]byte(text), &content) == nil {
				if doc, ok := content["doc"].(map[string]any); ok {
					details, _ = doc["details"].(string)
				}
				if rawOps, ok := content["opers"].([]any); ok {
					for _, ro := range rawOps {
						if om, ok := ro.(map[string]any); ok {
							if n, ok := om["name"].(string); ok && strings.TrimSpace(n) != "" {
								opers = append(opers, strings.TrimSpace(n))
							}
						}
					}
				}
			}
		}
		missing := []string{}
		if hasBox {
			for _, n := range opers {
				if !ownedNames[n] {
					missing = append(missing, n)
				}
			}
		}
		title := stringField(parsed, "title")
		mentions := strings.Contains(title, "模组") || strings.Contains(details, "模组") || (modName != "" && (strings.Contains(title, modName) || strings.Contains(details, modName)))
		var views float64
		if v, ok := parsed["views"].(float64); ok {
			views = v
		} else if v, ok := parsed["views"].(int); ok {
			views = float64(v)
		} else if n, ok := parsed["views"].(json.Number); ok {
			views, _ = n.Float64()
		}
		canRun := !hasBox || len(missing) == 0
		parsed["details"] = details
		parsed["operators"] = opers
		parsed["missingOperators"] = missing
		parsed["canRunWithBox"] = canRun
		parsed["mentionsModule"] = mentions
		candidates = append(candidates, scored{entry: parsed, mentionsModule: mentions, canRun: canRun, views: views})
	}

	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].mentionsModule != candidates[j].mentionsModule {
			return candidates[i].mentionsModule
		}
		if candidates[i].canRun != candidates[j].canRun {
			return candidates[i].canRun
		}
		return candidates[i].views > candidates[j].views
	})

	copilots := make([]map[string]any, 0, min(len(candidates), 10))
	for i := 0; i < len(candidates) && i < 10; i++ {
		copilots = append(copilots, candidates[i].entry)
	}
	var recommended any
	if len(copilots) > 0 {
		recommended = copilots[0]
	}
	if missions == nil {
		missions = []training.ModuleMissionState{}
	}
	httpx.Success(w, http.StatusOK, map[string]any{
		"operatorId":           opID,
		"operatorName":         opName,
		"moduleId":             modID,
		"moduleName":           modName,
		"typeLabel":            typeLabel,
		"stageId":              stageID,
		"stageCode":            stageCode,
		"recommendedLoopTimes": inferModuleMissionLoopTimes(missions),
		"missions":             missions,
		"copilots":             copilots,
		"recommended":          recommended,
	}, "", nil)
}
