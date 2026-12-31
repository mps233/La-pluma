package training

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"math"
	"net/http"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	trainingQueueFile  = "training-queue.json"
	automationTaskFile = "automation-tasks.json"
)

var (
	battleDataCharPattern = regexp.MustCompile(`^char_[56]\d{2}_`)
	maStagePattern        = regexp.MustCompile(`^[A-Z]{2,3}-[A-Z0-9]-\d+$`)
	threePartStagePattern = regexp.MustCompile(`^([a-z]+)_([a-z])_(\d+)$`)
	twoPartStagePattern   = regexp.MustCompile(`^([a-z]+)_(\d+)$`)
	errBattleDataMissing  = errors.New("无法读取干员数据")
	eliteLMDCosts         = map[int][2]float64{3: {15000, 0}, 4: {30000, 180000}, 5: {40000, 200000}, 6: {50000, 210000}}
	chipPrefixByProf      = map[string]string{"医疗": "PR-A", "重装": "PR-A", "术师": "PR-B", "狙击": "PR-B", "先锋": "PR-C", "辅助": "PR-C", "近卫": "PR-D", "特种": "PR-D"}
)

type resourceStageDef struct {
	key, name string
	days      []int
	hidden    bool
}

var resourceStages = []resourceStageDef{
	{"CE", "龙门币（自动最高关）", []int{0, 2, 4, 6}, true},
	{"CE-6", "龙门币", []int{0, 2, 4, 6}, false},
	{"AP", "采购凭证（自动最高关）", []int{0, 1, 3, 5}, true},
	{"AP-5", "采购凭证", []int{0, 1, 3, 5}, false},
	{"CA", "技巧概要（自动最高关）", []int{0, 2, 3, 5}, true},
	{"CA-5", "技巧概要", []int{0, 2, 3, 5}, false},
	{"LS", "作战记录（自动最高关）", []int{0, 1, 2, 3, 4, 5, 6}, true},
	{"LS-6", "作战记录", []int{0, 1, 2, 3, 4, 5, 6}, false},
	{"PR-A", "重装/医疗芯片", []int{0, 1, 4, 5}, false},
	{"PR-A-1", "重装/医疗芯片", []int{0, 1, 4, 5}, true},
	{"PR-A-2", "重装/医疗芯片组", []int{0, 1, 4, 5}, true},
	{"PR-B", "狙击/术师芯片", []int{1, 2, 5, 6}, false},
	{"PR-B-1", "狙击/术师芯片", []int{1, 2, 5, 6}, true},
	{"PR-B-2", "狙击/术师芯片组", []int{1, 2, 5, 6}, true},
	{"PR-C", "先锋/辅助芯片", []int{0, 3, 4, 6}, false},
	{"PR-C-1", "先锋/辅助芯片", []int{0, 3, 4, 6}, true},
	{"PR-C-2", "先锋/辅助芯片组", []int{0, 3, 4, 6}, true},
	{"PR-D", "近卫/特种芯片", []int{0, 2, 3, 6}, false},
	{"PR-D-1", "近卫/特种芯片", []int{0, 2, 3, 6}, true},
	{"PR-D-2", "近卫/特种芯片组", []int{0, 2, 3, 6}, true},
	{"SK", "碳（自动最高关）", []int{0, 1, 3, 5}, true},
	{"SK-5", "碳", []int{0, 1, 3, 5}, false},
}

var resourceStageIndex = func() map[string]resourceStageDef {
	m := make(map[string]resourceStageDef, len(resourceStages))
	for _, s := range resourceStages {
		m[s.key] = s
	}
	return m
}()

type MaterialFetcher interface {
	FetchOperatorMaterials(ctx context.Context) (FetchMaterialsResponse, error)
}

type Options struct {
	Paths   config.Paths
	Logger  *slog.Logger
	Now     func() time.Time
	Fetcher MaterialFetcher
}

type Service struct {
	paths         config.Paths
	logger        *slog.Logger
	now           func() time.Time
	fetcher       MaterialFetcher
	mu            sync.Mutex
	nameMu        sync.RWMutex
	materialNames map[string]string
	opMatCache    jsonstore.FileCache[map[string]*operatorMaterialData]
	opModCache    jsonstore.FileCache[map[string]*operatorModuleCatalogData]
	allOpsCache   jsonstore.FileCache[[]baseOperator]
	matDBCache    jsonstore.FileCache[*materialDatabase]
	operBoxCache  jsonstore.FileCache[operBoxData]
	depotCache    jsonstore.FileCache[depotData]
}

func NewWithOptions(options Options) *Service {
	s := &Service{
		paths: options.Paths, logger: slog.Default(), fetcher: options.Fetcher,
		now: func() time.Time { return time.Now().UTC() }, materialNames: map[string]string{},
	}
	if options.Logger != nil {
		s.logger = options.Logger
	}
	if options.Now != nil {
		s.now = options.Now
	}
	return s
}

func formatISO(now time.Time) string          { return timefmt.FormatMillis(now) }
func (s *Service) queuePath() string          { return s.paths.UserConfigPath(trainingQueueFile) }
func (s *Service) automationTaskPath() string { return s.paths.UserConfigPath(automationTaskFile) }
func (s *Service) nowISO() string             { return timefmt.FormatMillis(s.now()) }

type queueFile struct {
	Queue       []QueueItem      `json:"queue"`
	Settings    TrainingSettings `json:"settings"`
	LastUpdated string           `json:"lastUpdated"`
}

func (s *Service) loadTrainingQueue() (*queueFile, error) {
	val, err := jsonstore.Read(s.queuePath(), map[string]any{"queue": []any{}, "settings": map[string]any{}, "lastUpdated": s.nowISO()})
	if err != nil {
		return nil, apperrors.WithStatus("AGENT_TRAINING_QUEUE_READ_FAILED", "读取养成队列失败", http.StatusInternalServerError, false, map[string]any{"path": s.queuePath(), "error": err.Error()})
	}
	rec := jsval.Record(val)
	res := &queueFile{Queue: []QueueItem{}, Settings: normalizeTrainingSettings(rec["settings"]), LastUpdated: s.nowISO()}
	for _, raw := range jsval.Array(rec["queue"]) {
		r := jsval.Record(raw)
		if id := normalizeID(r["operatorId"]); id != "" {
			res.Queue = append(res.Queue, QueueItem{
				OperatorID: id, CurrentElite: r["currentElite"], TargetElite: r["targetElite"],
				Priority: r["priority"], Status: r["status"], AddedAt: r["addedAt"],
			})
		}
	}
	if lu, ok := rec["lastUpdated"].(string); ok {
		res.LastUpdated = lu
	}
	return res, nil
}

func (s *Service) saveTrainingQueue(queue *queueFile) error {
	queue.LastUpdated = s.nowISO()
	if err := jsonstore.Write(s.queuePath(), queue, true); err != nil {
		s.logger.Error("保存养成队列失败", "error", err)
		return apperrors.WithStatus("AGENT_TRAINING_QUEUE_SAVE_FAILED", "保存养成队列失败", http.StatusInternalServerError, false, map[string]any{"cause": err.Error()})
	}
	return nil
}

func (s *Service) collectOperators(filters OperatorFilters) ([]TrainingOperator, error) {
	materialsData, operBox := s.loadOperatorMaterials(), s.loadOperBox()
	owned := operBox.ownedOperators()
	ownedMap := make(map[string]operBoxOperator, len(owned))
	for _, op := range owned {
		ownedMap[op.ID] = op
	}
	catalogOwnIDs := map[string]bool{}
	for _, op := range operBox.AllOpers {
		if op.Own {
			catalogOwnIDs[op.ID] = true
		}
	}
	baseOperators, err := s.loadAllOperators()
	if err != nil {
		s.logger.Warn("加载全量干员失败，降级为仅显示已识别干员", "error", err)
		baseOperators = make([]baseOperator, 0, len(owned))
		for _, op := range owned {
			baseOperators = append(baseOperators, baseOperator{
				ID: op.ID, Name: firstNonEmpty(op.Name, op.ID),
				Rarity: derefFloat(op.Rarity), Profession: firstNonEmpty(derefStr(op.Profession), "未知"),
			})
		}
	}
	var extraOperators []baseOperator
	if len(operBox.AllOpers) > 0 {
		known := make(map[string]bool, len(baseOperators))
		for _, op := range baseOperators {
			known[op.ID] = true
		}
		for _, cat := range operBox.AllOpers {
			if cat.ID == "" || known[cat.ID] {
				continue
			}
			prof := "未知"
			if d := materialsData[cat.ID]; d != nil && derefStr(d.Profession) != "" {
				prof = *d.Profession
			}
			extraOperators = append(extraOperators, baseOperator{ID: cat.ID, Name: firstNonEmpty(cat.Name, cat.ID), Rarity: derefFloat(cat.Rarity), Profession: prof})
			known[cat.ID] = true
		}
	}

	filtered := make([]TrainingOperator, 0, len(baseOperators)+len(extraOperators))
	appendBase := func(base baseOperator) {
		ownedOp, isOwnedRow := ownedMap[base.ID]
		data := materialsData[base.ID]
		ownedFlag := isOwnedRow || catalogOwnIDs[base.ID]

		name, rarity := base.Name, base.Rarity
		if isOwnedRow && ownedOp.Name != "" {
			name = ownedOp.Name
		}
		if isOwnedRow && ownedOp.Rarity != nil {
			rarity = *ownedOp.Rarity
		}
		prof := firstNonEmpty(dataProf(data), base.Profession, condStr(isOwnedRow, derefStr(ownedOp.Profession)), "未知")
		var curElite, curLevel, potential float64
		if ownedFlag {
			curLevel, potential = 1, 1
			if isOwnedRow {
				curElite = derefFloat(ownedOp.Elite)
				if ownedOp.Level != nil && *ownedOp.Level != 0 {
					curLevel = *ownedOp.Level
				}
				if ownedOp.Potential != nil && *ownedOp.Potential != 0 {
					potential = *ownedOp.Potential
				}
			}
		}
		op := TrainingOperator{
			ID: base.ID, Name: name, Rarity: rarity, Profession: prof, Position: base.Position,
			CurrentElite: curElite, CurrentLevel: curLevel, TargetElite: 2,
			Owned: ownedFlag, Potential: potential, HasMaterialData: data != nil,
		}
		if data != nil {
			op.Materials = &OperatorMaterialsBundle{Elite1: data.Elite1, Elite2: data.Elite2}
		}
		var reason string
		switch {
		case !op.Owned:
			reason = "unowned"
		case !op.HasMaterialData:
			reason = "missing_material_data"
		case op.CurrentElite >= op.TargetElite:
			reason = "already_elite2"
		}
		if reason == "" {
			op.CanTrain, op.TrainingStatus = true, "trainable"
		} else {
			op.DisabledReason = &reason
			if ownedFlag {
				op.TrainingStatus = reason
			} else {
				op.TrainingStatus = "unowned"
			}
		}
		if (filters.Rarity != nil && *filters.Rarity != 0 && op.Rarity != float64(*filters.Rarity)) ||
			(filters.Profession != "" && op.Profession != filters.Profession) ||
			(filters.Owned != nil && op.Owned != *filters.Owned) ||
			(filters.NeedsElite2 && op.Owned && op.CurrentElite >= 2) ||
			(filters.Status == "trainable" && !op.CanTrain) ||
			(filters.Status == "owned" && !op.Owned) {
			return
		}
		filtered = append(filtered, op)
	}
	for _, base := range baseOperators {
		appendBase(base)
	}
	for _, base := range extraOperators {
		appendBase(base)
	}
	return filtered, nil
}

func (s *Service) GetOperatorList(filters OperatorFilters) ([]TrainingOperator, error) {
	filtered, err := s.collectOperators(filters)
	if err != nil {
		return nil, err
	}
	collator := collate.New(language.Chinese)
	sort.SliceStable(filtered, func(i, j int) bool {
		l, r := filtered[i], filtered[j]
		if l.CanTrain != r.CanTrain {
			return l.CanTrain
		}
		if l.Owned != r.Owned {
			return l.Owned
		}
		if l.Rarity != r.Rarity {
			return l.Rarity > r.Rarity
		}
		if l.CurrentElite != r.CurrentElite {
			return l.CurrentElite < r.CurrentElite
		}
		return collator.CompareString(l.Name, r.Name) < 0
	})
	return filtered, nil
}

func (s *Service) GetOperatorCounts(rarity *int) (OperatorCounts, error) {
	operators, err := s.collectOperators(OperatorFilters{Status: "all", Rarity: rarity})
	if err != nil {
		return OperatorCounts{}, err
	}
	counts := OperatorCounts{All: len(operators)}
	for _, op := range operators {
		if op.CanTrain {
			counts.Trainable++
		}
		if op.Owned {
			counts.Owned++
		}
	}
	return counts, nil
}

func (s *Service) GetTrainingQueue() (TrainingQueueResult, error) {
	queue, err := s.loadTrainingQueue()
	if err != nil {
		return TrainingQueueResult{}, err
	}
	depot, materialsData, operBox, database := s.loadDepot(), s.loadOperatorMaterials(), s.loadOperBox(), s.loadMaterialsDatabase()
	ownedMap := map[string]operBoxOperator{}
	for _, op := range operBox.ownedOperators() {
		ownedMap[op.ID] = op
	}
	changed := false
	remainingDepot := maps.Clone(depot.Items)
	if remainingDepot == nil {
		remainingDepot = map[string]float64{}
	}
	enriched := make([]EnrichedQueueItem, 0, len(queue.Queue))
	for i := range queue.Queue {
		item := &queue.Queue[i]
		data := materialsData[item.OperatorID]
		if data == nil {
			continue
		}
		curElite := 0.0
		if ownedOp, ok := ownedMap[item.OperatorID]; ok {
			curElite = max(derefFloat(ownedOp.Elite), 0)
		} else if v, ok := jsval.FiniteNumber(item.CurrentElite); ok && v > 0 {
			curElite = v
		}
		if v, num := jsval.Numeric(item.CurrentElite); !num || v != curElite {
			item.CurrentElite, changed = curElite, true
		}
		calc := s.calculateOperatorMaterials(data, curElite, numberOr(item.TargetElite, 2), remainingDepot)
		remainingDepot = s.annotateCraftableMaterials(&calc, remainingDepot, database)
		progress := calculateProgress(calc)
		if calc.IsComplete {
			progress = 100
		}
		enriched = append(enriched, EnrichedQueueItem{
			QueueItem:  *item,
			Operator:   QueueOperator{ID: data.ID, Name: data.Name, Rarity: data.Rarity, Profession: data.Profession},
			Materials:  calc.Materials,
			LMD:        calc.LMD,
			IsComplete: calc.IsComplete,
			Progress:   progress,
		})
	}
	if changed {
		_ = s.saveTrainingQueue(queue)
	}
	res := TrainingQueueResult{Queue: enriched, Settings: queue.Settings, LastUpdated: queue.LastUpdated}
	if cfg, cfgErr := s.loadAutomationConfig(); cfgErr == nil && configHasSmartTrainingActive(cfg) {
		mode, _, _ := fightSmartMetadata(cfg)
		res.ActivePlanMode = mode
		res.SmartStagesSynced = true
		res.SmartStageCount = countSmartStages(cfg)
	}
	return res, nil
}

func (s *Service) AddToQueue(operatorID string, options AddToQueueOptions) (QueueItem, error) {
	s.mu.Lock()
	queue, err := s.loadTrainingQueue()
	if err != nil {
		s.mu.Unlock()
		return QueueItem{}, err
	}
	data := s.loadOperatorMaterials()[operatorID]
	if data == nil {
		s.mu.Unlock()
		return QueueItem{}, apperrors.WithStatus("AGENT_TRAINING_OPERATOR_MATERIALS_MISSING", "干员材料数据不存在，暂不支持该干员", http.StatusNotFound, false, map[string]any{"operatorId": operatorID})
	}
	operBox := s.loadOperBox()
	var owned *operBoxOperator
	for i := range operBox.Data {
		if operBox.Data[i].ID == operatorID {
			owned = &operBox.Data[i]
			break
		}
	}
	opName := data.Name
	if owned != nil && owned.Name != "" {
		opName = owned.Name
	}
	for _, item := range queue.Queue {
		if item.OperatorID == operatorID {
			s.mu.Unlock()
			return QueueItem{}, apperrors.WithStatus("AGENT_TRAINING_QUEUE_DUPLICATE", "干员 "+opName+" 已在养成队列中", http.StatusConflict, false, map[string]any{"operatorId": operatorID})
		}
	}
	curElite, tgtElite := any(float64(0)), any(float64(2))
	if options.CurrentElite != nil {
		curElite = options.CurrentElite
	} else if owned != nil && owned.Elite != nil {
		curElite = *owned.Elite
	}
	if options.TargetElite != nil {
		tgtElite = options.TargetElite
	}
	item := QueueItem{OperatorID: operatorID, CurrentElite: curElite, TargetElite: tgtElite, Priority: len(queue.Queue) + 1, Status: "pending", AddedAt: s.nowISO()}
	queue.Queue = append(queue.Queue, item)
	settings := maps.Clone(queue.Settings)
	remaining := len(queue.Queue)
	saveErr := s.saveTrainingQueue(queue)
	s.mu.Unlock()
	if saveErr != nil {
		return QueueItem{}, saveErr
	}
	s.syncQueueToSmartStages(remaining, settings)
	return item, nil
}

func (s *Service) RemoveFromQueue(operatorID string) error {
	s.mu.Lock()
	queue, err := s.loadTrainingQueue()
	if err != nil {
		s.mu.Unlock()
		return err
	}
	idx := slices.IndexFunc(queue.Queue, func(item QueueItem) bool { return item.OperatorID == operatorID })
	if idx == -1 {
		s.mu.Unlock()
		return apperrors.NotFound("AGENT_TRAINING_QUEUE_ITEM_NOT_FOUND", "干员不在养成队列中", map[string]any{"operatorId": operatorID})
	}
	opName := operatorID
	if data := s.loadOperatorMaterials()[operatorID]; data != nil && data.Name != "" {
		opName = data.Name
	}
	queue.Queue = slices.Delete(queue.Queue, idx, idx+1)
	for i := range queue.Queue {
		queue.Queue[i].Priority = i + 1
	}
	settings := maps.Clone(queue.Settings)
	saveErr := s.saveTrainingQueue(queue)
	remaining := len(queue.Queue)
	s.mu.Unlock()
	if saveErr != nil {
		return saveErr
	}
	s.logger.Info("干员已从养成队列移除", "operatorName", opName, "remainingCount", remaining)
	s.syncQueueToSmartStages(remaining, settings)
	return nil
}

func (s *Service) UpdateQueueOrder(operatorIDs []string) error {
	s.mu.Lock()
	queue, err := s.loadTrainingQueue()
	if err != nil {
		s.mu.Unlock()
		return err
	}
	next := make([]QueueItem, 0, len(operatorIDs))
	for i, id := range operatorIDs {
		for _, item := range queue.Queue {
			if item.OperatorID == id {
				item.Priority = i + 1
				next = append(next, item)
				break
			}
		}
	}
	queue.Queue = next
	settings := maps.Clone(queue.Settings)
	remaining := len(queue.Queue)
	saveErr := s.saveTrainingQueue(queue)
	s.mu.Unlock()
	if saveErr != nil {
		return saveErr
	}
	s.syncQueueToSmartStages(remaining, settings)
	return nil
}

func (s *Service) syncQueueToSmartStages(remaining int, settings TrainingSettings) {
	if remaining <= 0 {
		if err := s.clearSmartTrainingStages(); err != nil {
			s.logger.Error("更新刷取计划失败", "error", err)
		}
		return
	}
	materialsData, database := s.loadOperatorMaterials(), s.loadMaterialsDatabase()
	if len(materialsData) == 0 || database == nil || len(database.Materials) == 0 {
		s.logger.Warn("养成数据或 MAA 资源尚未就绪，跳过自动同步智能养成关卡")
		return
	}
	plan, err := s.GenerateTrainingPlan("all", "")
	if err != nil {
		s.logger.Error("更新刷取计划失败", "error", err)
		return
	}
	if _, err := s.ApplyPlanToTasks(plan, settings); err != nil {
		s.logger.Error("更新刷取计划失败", "error", err)
	}
}

func (s *Service) UpdateSettings(overrides map[string]any) (TrainingSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	queue, err := s.loadTrainingQueue()
	if err != nil {
		return nil, err
	}
	merged := maps.Clone(queue.Settings)
	maps.Copy(merged, overrides)
	queue.Settings = normalizeTrainingSettings(merged)
	if err := s.saveTrainingQueue(queue); err != nil {
		return nil, err
	}
	return queue.Settings, nil
}

func (s *Service) FetchOperatorMaterials(ctx context.Context) (FetchMaterialsResponse, error) {
	if s.fetcher != nil {
		return s.fetcher.FetchOperatorMaterials(ctx)
	}
	return FetchMaterialsResponse{}, apperrors.WithStatus("TRAINING_MATERIAL_FETCH_UNSUPPORTED", "材料数据更新器未配置", http.StatusNotImplemented, false, map[string]any{"reason": "fetcher_not_configured"})
}

func (s *Service) TodayOpenStages(clientType string, resourceCollectionOpen bool) TodayOpenStages {
	return getTodayOpenStages(s.now(), clientType, resourceCollectionOpen)
}

func (s *Service) ResourceCollectionOpen(clientType string) bool {
	return s.isResourceCollectionOpen(clientType, s.now())
}

func (s *Service) IsStageOpen(stage, clientType string) (bool, string) {
	_, weekday := gameDay(s.now(), clientType)
	info := isStageOpenToday(stage, weekday, s.isResourceCollectionOpen(clientType, s.now()))
	return info.IsOpen, derefStr(info.Reason)
}

func (s *Service) AllOperatorsDetailed() ([]map[string]any, error) {
	operators, err := s.loadAllOperators()
	if err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(operators))
	for _, op := range operators {
		entry := map[string]any{"id": op.ID, "name": op.Name, "rarity": op.Rarity, "profession": op.Profession, "level": 0, "elite": 0, "potential": 0}
		if op.Position != nil {
			entry["position"] = *op.Position
		}
		out = append(out, entry)
	}
	return out, nil
}

// --- Plan & Task Application ---

func (s *Service) GenerateTrainingPlan(mode, clientType string) (TrainingPlan, error) {
	if mode == "" {
		mode = "current"
	}
	queue, err := s.loadTrainingQueue()
	if err != nil {
		return TrainingPlan{}, err
	}
	if len(queue.Queue) == 0 {
		return TrainingPlan{}, apperrors.Validation("AGENT_TRAINING_QUEUE_EMPTY", "养成队列为空", map[string]any{})
	}
	depot, materialsData, database := s.loadDepot(), s.loadOperatorMaterials(), s.loadMaterialsDatabase()
	resourceCollectionOpen := s.isResourceCollectionOpen(clientType, s.now())
	toProcess := queue.Queue
	if mode == "current" {
		toProcess = queue.Queue[:1]
	}

	materialNeeds, needOrder := map[string]float64{}, []string{}
	remainingDepot := maps.Clone(depot.Items)
	if remainingDepot == nil {
		remainingDepot = map[string]float64{}
	}
	operators := make([]PlanOperator, 0, len(toProcess))
	for _, item := range toProcess {
		data := materialsData[item.OperatorID]
		if data == nil {
			continue
		}
		curElite, tgtElite := numberOr(item.CurrentElite, 0), numberOr(item.TargetElite, 2)
		calc := s.calculateOperatorMaterials(data, curElite, tgtElite, remainingDepot)
		if calc.IsComplete {
			continue
		}
		remaining := make([]CalculatedMaterial, 0, len(calc.Materials))
		for _, m := range calc.Materials {
			if m.Needed > 0 && remainingDepot[m.ID] > 0 {
				remainingDepot[m.ID] = max(remainingDepot[m.ID]-m.Needed, 0)
			}
			if m.StillNeeded > 0 {
				remaining = append(remaining, m)
				if _, ok := materialNeeds[m.ID]; !ok {
					needOrder = append(needOrder, m.ID)
				}
				materialNeeds[m.ID] += m.StillNeeded
			}
		}
		operators = append(operators, PlanOperator{
			ID: data.ID, Name: data.Name, Rarity: data.Rarity, Profession: data.Profession,
			CurrentElite: curElite, TargetElite: tgtElite, Materials: remaining,
		})
	}
	if len(materialNeeds) == 0 {
		empty := []CalculatedMaterial{}
		return TrainingPlan{
			Operators: operators, Materials: &empty, MaterialHierarchy: []MaterialHierarchyNode{},
			Stages: []TrainingStage{}, Warnings: []string{"所有干员的材料已集齐！"},
		}, nil
	}
	return s.buildPlanFromNeeds(operators, materialNeeds, needOrder, remainingDepot, depot, database, mode, clientType, resourceCollectionOpen), nil
}

// GenerateMaterialFarmingPlan builds a farming plan (stages, runs, sanity, and
// synthesis tree) for an arbitrary material list such as mastery skill costs.
func (s *Service) GenerateMaterialFarmingPlan(materials []MaterialRequirement, label, clientType string) (TrainingPlan, error) {
	if len(materials) == 0 {
		empty := []CalculatedMaterial{}
		return TrainingPlan{
			Operators: []PlanOperator{}, Materials: &empty, MaterialHierarchy: []MaterialHierarchyNode{},
			Stages: []TrainingStage{}, Warnings: []string{"所有材料已集齐！"},
		}, nil
	}
	depot, database := s.loadDepot(), s.loadMaterialsDatabase()
	resourceCollectionOpen := s.isResourceCollectionOpen(clientType, s.now())
	remainingDepot := maps.Clone(depot.Items)
	if remainingDepot == nil {
		remainingDepot = map[string]float64{}
	}
	aggregated, aggOrder := map[string]float64{}, []string{}
	for _, m := range materials {
		id := strings.TrimSpace(m.ID)
		if id == "" || math.IsNaN(m.Count) || math.IsInf(m.Count, 0) || m.Count <= 0 {
			continue
		}
		if _, ok := aggregated[id]; !ok {
			aggOrder = append(aggOrder, id)
		}
		aggregated[id] += m.Count
	}
	materialNeeds, needOrder := map[string]float64{}, []string{}
	calcMats := make([]CalculatedMaterial, 0, len(aggOrder))
	for _, id := range aggOrder {
		needed := aggregated[id]
		have := remainingDepot[id]
		still := max(needed-have, 0)
		if needed > 0 && have > 0 {
			remainingDepot[id] = max(have-needed, 0)
		}
		if still > 0 {
			needOrder = append(needOrder, id)
			materialNeeds[id] = still
			name := s.getMaterialName(id, nil)
			if mat := database.Materials[id]; mat != nil && mat.Name != "" {
				name = mat.Name
			}
			calcMats = append(calcMats, CalculatedMaterial{ID: id, Name: name, Needed: needed, Have: have, StillNeeded: still})
		}
	}
	if len(materialNeeds) == 0 {
		empty := []CalculatedMaterial{}
		return TrainingPlan{
			Operators: []PlanOperator{}, Materials: &empty, MaterialHierarchy: []MaterialHierarchyNode{},
			Stages: []TrainingStage{}, Warnings: []string{"所有材料已集齐！"},
		}, nil
	}
	operators := []PlanOperator{}
	if strings.TrimSpace(label) != "" {
		operators = append(operators, PlanOperator{ID: "mastery", Name: strings.TrimSpace(label), Materials: calcMats})
	}
	return s.buildPlanFromNeeds(operators, materialNeeds, needOrder, remainingDepot, depot, database, "current", clientType, resourceCollectionOpen), nil
}

func (s *Service) buildPlanFromNeeds(
	operators []PlanOperator,
	materialNeeds map[string]float64,
	needOrder []string,
	remainingDepot map[string]float64,
	depot depotData,
	database *materialDatabase,
	mode, clientType string,
	resourceCollectionOpen bool,
) TrainingPlan {
	treeDepot := maps.Clone(remainingDepot)
	if treeDepot == nil {
		treeDepot = map[string]float64{}
	}
	synthesisTree := make([]MaterialHierarchyNode, 0, len(needOrder))
	for _, id := range needOrder {
		if node, ok := s.buildSynthesisNode(id, materialNeeds[id], treeDepot, depot.Items, database, map[string]bool{}); ok {
			synthesisTree = append(synthesisTree, node)
		}
	}

	farmable, farmableOrder := map[string]float64{}, []string{}
	unknownMissing := false
	preWarnings := []string{}
	for _, id := range needOrder {
		if database.Materials[id] == nil {
			unknownMissing = true
			needed := materialNeeds[id]
			switch id {
			case "mod_unlock_token":
				preWarnings = append(preWarnings, fmt.Sprintf("缺少 %.0f 个模组数据块，请通过每周任务、采购中心或活动获取", math.Ceil(needed)))
			case "mod_update_token_1":
				preWarnings = append(preWarnings, fmt.Sprintf("缺少 %.0f 个数据增补条，请通过保全派驻或活动获取", math.Ceil(needed)))
			case "mod_update_token_2":
				preWarnings = append(preWarnings, fmt.Sprintf("缺少 %.0f 个数据增补仪，请通过保全派驻或活动获取", math.Ceil(needed)))
			}
			continue
		}
		if !s.expandMaterialTreeVisited(id, materialNeeds[id], remainingDepot, database, farmable, &farmableOrder, map[string]bool{}) {
			unknownMissing = true
		}
	}
	if len(farmableOrder) == 0 && !unknownMissing {
		empty := []CalculatedMaterial{}
		return TrainingPlan{
			Operators: []PlanOperator{}, Materials: &empty, MaterialHierarchy: []MaterialHierarchyNode{},
			SynthesisTree: synthesisTree,
			Stages:        []TrainingStage{}, Warnings: []string{"所有干员的材料已集齐！"},
		}
	}
	_, weekday := gameDay(s.now(), clientType)
	activeDrops := s.loadActiveActivityDrops(clientType, s.now())
	hierarchy := make([]MaterialHierarchyNode, 0, len(farmableOrder))
	stages, stageIndex, warnings := make([]TrainingStage, 0, len(farmableOrder)), map[string]int{}, append([]string{}, preWarnings...)

	for _, id := range farmableOrder {
		needed, mat := farmable[id], database.Materials[id]
		if mat == nil {
			switch id {
			case "mod_unlock_token":
				warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个模组数据块，请通过每周任务、采购中心或活动获取", math.Ceil(needed)))
			case "mod_update_token_1":
				warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个数据增补条，请通过保全派驻或活动获取", math.Ceil(needed)))
			case "mod_update_token_2":
				warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个数据增补仪，请通过保全派驻或活动获取", math.Ceil(needed)))
			default:
				warnings = append(warnings, fmt.Sprintf("材料 %s 在数据库中不存在", id))
			}
			continue
		}
		hierarchy = append(hierarchy, MaterialHierarchyNode{
			ID: id, Name: mat.Name, IconID: mat.IconID, Needed: needed, Have: depot.Items[id], StillNeeded: needed, Children: []MaterialHierarchyNode{},
		})
		if needed <= 0 {
			continue
		}
		stage := chipStage(mat.Name)
		isActivityStage := false
		activityName := ""
		if stage == "" {
			stage = skillBookStage(id, mat.Name)
		}
		if stage == "" {
			if actDrop, ok := activeDrops[id]; ok {
				stage = actDrop.Stage
				isActivityStage = true
				activityName = actDrop.ActivityName
			}
		}
		if stage == "" {
			rawStage := derefStr(mat.BestStage)
			if rawStage == "" && len(mat.BestStages) > 0 {
				rawStage = derefStr(mat.BestStages[0].Stage)
			}
			if rawStage == "" {
				switch {
				case id == "32001" || mat.Name == "芯片助剂":
					warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个芯片助剂，请在采购中心使用采购凭证兑换", math.Ceil(needed)))
				case id == "mod_unlock_token" || mat.Name == "模组数据块":
					warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个模组数据块，请通过每周任务、采购中心或活动获取", math.Ceil(needed)))
				case id == "mod_update_token_1" || mat.Name == "数据增补条":
					warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个数据增补条，请通过保全派驻或活动获取", math.Ceil(needed)))
				case id == "mod_update_token_2" || mat.Name == "数据增补仪":
					warnings = append(warnings, fmt.Sprintf("缺少 %.0f 个数据增补仪，请通过保全派驻或活动获取", math.Ceil(needed)))
				case mat.ActivityOnly:
					warnings = append(warnings, fmt.Sprintf("材料 %s 仅在限时活动关掉落（当前无对应开放活动），暂无法加入常驻刷取", mat.Name))
				default:
					warnings = append(warnings, fmt.Sprintf("材料 %s 不可通过常规关卡刷取，请通过活动、商店兑换或加工站获取", mat.Name))
				}
				continue
			}
			stage = convertStageCode(rawStage)
		}
		pos, ok := stageIndex[stage]
		if !ok {
			pos = len(stages)
			stageIndex[stage] = pos
			stages = append(stages, TrainingStage{
				Stage: stage, Materials: []StageMaterialNeed{}, IsOpen: true,
				IsActivity: isActivityStage, ActivityName: activityName,
			})
		}
		entry := &stages[pos]
		entry.Materials = append(entry.Materials, StageMaterialNeed{ID: id, Name: mat.Name, Count: needed})
	}

	totalSanity := 0
	for i := range stages {
		entry := &stages[i]
		runs := estimateStageRuns(entry.Stage, entry.Materials)
		totalTimes := float64(runs)
		sanityCost := runs * stageSanityCost(entry.Stage)
		entry.TotalTimes = &totalTimes
		entry.Sanity = float64(sanityCost)
		totalSanity += sanityCost
	}

	openStages, closedStages := make([]TrainingStage, 0, len(stages)), []TrainingStage{}
	for i := range stages {
		stages[i].IsOpen = isStageOpenToday(stages[i].Stage, weekday, resourceCollectionOpen)
		if stageClosed(stages[i].IsOpen) {
			closedStages = append(closedStages, stages[i])
		} else {
			openStages = append(openStages, stages[i])
		}
	}
	todayOpen := getTodayOpenStages(s.now(), clientType, resourceCollectionOpen)
	var focus *PlanOperator
	if len(operators) > 0 {
		f := operators[0]
		focus = &f
	}
	estimated := int(math.Ceil(float64(totalSanity) / 240 * 60))
	return TrainingPlan{
		Operators: operators, MaterialHierarchy: hierarchy, SynthesisTree: synthesisTree, Stages: stages,
		OpenStages: &openStages, ClosedStages: &closedStages, FocusOperator: focus,
		TotalSanity: totalSanity, EstimatedTime: &estimated, Warnings: warnings, Mode: mode,
		Summary: &PlanSummary{
			BacklogCount: max(len(operators)-1, 0), OpenStageCount: len(openStages), ClosedStageCount: len(closedStages),
			TodayOpenResourceStages: todayOpen.Open, TodayClosedResourceStages: todayOpen.Closed,
		},
	}
}

func (s *Service) buildSynthesisNode(
	materialID string,
	stillNeeded float64,
	simDepot map[string]float64,
	origDepot map[string]float64,
	database *materialDatabase,
	visiting map[string]bool,
) (MaterialHierarchyNode, bool) {
	if math.IsNaN(stillNeeded) || math.IsInf(stillNeeded, 0) || stillNeeded <= 0 {
		return MaterialHierarchyNode{}, false
	}
	mat := database.Materials[materialID]
	if mat == nil {
		return MaterialHierarchyNode{}, false
	}
	node := MaterialHierarchyNode{
		ID:          materialID,
		Name:        mat.Name,
		IconID:      mat.IconID,
		Needed:      stillNeeded + origDepot[materialID],
		Have:        origDepot[materialID],
		StillNeeded: stillNeeded,
		Children:    []MaterialHierarchyNode{},
	}
	if !shouldStopExpansion(materialID, mat) && !visiting[materialID] {
		if recipe := database.Recipes[materialID]; recipe != nil && len(recipe.Materials) > 0 {
			visiting[materialID] = true
			for _, subID := range recipe.Order {
				mult := recipe.Materials[subID]
				if math.IsNaN(mult) || math.IsInf(mult, 0) || mult <= 0 {
					continue
				}
				subNeed := mult * stillNeeded
				subHave := simDepot[subID]
				subStill := max(subNeed-subHave, 0)
				if subHave > 0 {
					simDepot[subID] = max(subHave-subNeed, 0)
				}
				if subStill > 0 {
					if child, ok := s.buildSynthesisNode(subID, subStill, simDepot, origDepot, database, visiting); ok {
						child.Needed = subNeed
						child.Have = subHave
						child.StillNeeded = subStill
						node.Children = append(node.Children, child)
					}
				} else if subMat := database.Materials[subID]; subMat != nil {
					node.Children = append(node.Children, MaterialHierarchyNode{
						ID:          subID,
						Name:        subMat.Name,
						IconID:      subMat.IconID,
						Needed:      subNeed,
						Have:        subHave,
						StillNeeded: 0,
						Children:    []MaterialHierarchyNode{},
					})
				}
			}
			delete(visiting, materialID)
		}
	}
	return node, true
}

func (s *Service) ApplyPlanToTasks(plan TrainingPlan, settings map[string]any) (ApplyPlanResult, error) {
	return s.ApplyPlanToTasksWithOptions(plan, settings, false)
}

func (s *Service) ApplyPlanToTasksWithOptions(plan TrainingPlan, settings map[string]any, merge bool) (ApplyPlanResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	queue, err := s.loadTrainingQueue()
	if err != nil {
		return ApplyPlanResult{}, err
	}
	merged := maps.Clone(queue.Settings)
	maps.Copy(merged, settings)
	eff := normalizeTrainingSettings(merged)
	applicable := getApplicableStages(plan)
	cfg, err := s.loadAutomationConfig()
	if err != nil {
		return ApplyPlanResult{}, err
	}
	taskFlow := jsval.Array(cfg["taskFlow"])
	var fightTask map[string]any
	for _, raw := range taskFlow {
		if t := jsval.Record(raw); t != nil && t["commandId"] == "fight" {
			fightTask = t
			break
		}
	}
	if fightTask == nil {
		fightTask = map[string]any{
			"id": fmt.Sprintf("fight-%d", s.now().UnixMilli()), "name": "理智作战", "description": "自动刷关卡消耗理智",
			"commandId": "fight", "enabled": true,
			"params": map[string]any{"stage": "1-7", "stages": []any{}, "medicine": truthyOrZero(eff["useMedicine"]), "expiringMedicine": 0, "stone": truthyOrZero(eff["useStone"]), "series": 0},
		}
		taskFlow = append(taskFlow, fightTask)
		cfg["taskFlow"] = taskFlow
	}
	curParams := jsval.Record(fightTask["params"])
	if curParams == nil {
		curParams = map[string]any{}
	}
	var pinned, existingEliteSmart, existingMasterySmart, existingModuleSmart, normal []any
	for _, raw := range jsval.Array(curParams["stages"]) {
		r := jsval.Record(raw)
		switch {
		case r != nil && jsval.Truthy(r["pinned"]):
			pinned = append(pinned, raw)
		case isModuleSmartStage(r):
			existingModuleSmart = append(existingModuleSmart, raw)
		case isMasterySmartStage(r):
			existingMasterySmart = append(existingMasterySmart, raw)
		case isEliteSmartStage(r):
			existingEliteSmart = append(existingEliteSmart, raw)
		default:
			normal = append(normal, raw)
		}
	}
	opNames := make([]string, 0, len(plan.Operators))
	for _, op := range plan.Operators {
		opNames = append(opNames, op.Name)
	}
	var smart []any
	if merge {
		existingSmart := append(append(append([]any{}, existingEliteSmart...), existingMasterySmart...), existingModuleSmart...)
		smart = make([]any, 0, len(existingSmart)+len(applicable))
		byStage := make(map[string]int, len(existingSmart))
		for _, raw := range existingSmart {
			cp := maps.Clone(jsval.Record(raw))
			key := strings.ToUpper(strings.TrimSpace(jsval.Text(cp["stage"])))
			byStage[key] = len(smart)
			smart = append(smart, cp)
		}
		for _, st := range applicable {
			key := strings.ToUpper(strings.TrimSpace(st.Stage))
			addTimes := int(math.Round(stageTimes(st)))
			if idx, ok := byStage[key]; ok {
				ex := smart[idx].(map[string]any)
				if cur, ok := parsePositiveStageTimes(ex["times"]); ok && addTimes > 0 {
					ex["times"] = strconv.Itoa(cur + addTimes)
				}
				existingOps := stringList(ex["trainingOperators"])
				for _, name := range opNames {
					if name != "" && !slices.Contains(existingOps, name) {
						existingOps = append(existingOps, name)
					}
				}
				ex["trainingOperators"] = existingOps
			} else {
				byStage[key] = len(smart)
				smart = append(smart, map[string]any{"stage": st.Stage, "times": jsval.StringOrNullish(stageTimes(st)), "smart": true, "trainingOperators": opNames})
			}
		}
	} else {
		smart = make([]any, 0, len(applicable)+len(existingMasterySmart)+len(existingModuleSmart)+1)
		for _, st := range applicable {
			times := stageTimes(st)
			smart = append(smart, map[string]any{"stage": st.Stage, "times": jsval.StringOrNullish(times), "smart": true, "trainingOperators": opNames})
		}
		fallbackStage := strings.TrimSpace(jsval.Text(eff["fallbackStage"]))
		if fallbackStage != "" {
			fbTimes := eff["fallbackTimes"]
			if !jsval.Truthy(fbTimes) {
				fbTimes = float64(999)
			}
			smart = append(smart, map[string]any{"stage": fallbackStage, "times": jsval.StringOrNullish(fbTimes), "smart": true, "trainingOperators": opNames})
		}
		smart = append(smart, existingMasterySmart...)
		smart = append(smart, existingModuleSmart...)
	}
	newStages := append(append(append([]any{}, pinned...), smart...), normal...)
	nextParams := maps.Clone(curParams)
	nextParams["stages"] = newStages
	if !merge {
		nextParams["medicine"] = truthyOrZero(eff["useMedicine"])
		nextParams["expiringMedicine"] = 0
		nextParams["stone"] = truthyOrZero(eff["useStone"])
		if series, ok := curParams["series"]; !ok || !jsval.Truthy(series) {
			nextParams["series"] = 0
		}
		planMode := strings.TrimSpace(plan.Mode)
		if planMode != "all" {
			planMode = "current"
		}
		nextParams["smartPlanMode"] = planMode
		nextParams["smartDepotTimestamp"] = derefStr(s.loadDepot().Timestamp)
		nextParams["smartProgressRecorded"] = false
	}
	fightTask["params"] = nextParams
	cfg["taskFlow"] = taskFlow
	if err := jsonstore.Write(s.automationTaskPath(), cfg, true); err != nil {
		s.logger.Error("应用任务流程失败", "error", err)
		return ApplyPlanResult{}, apperrors.WithStatus("AGENT_TRAINING_APPLY_FAILED", "应用任务流程失败", http.StatusInternalServerError, false, map[string]any{"path": s.automationTaskPath(), "error": err.Error()})
	}
	fallbackStage := strings.TrimSpace(jsval.Text(eff["fallbackStage"]))
	return ApplyPlanResult{Success: true, StageCount: len(smart), TotalStages: len(newStages), HasFallback: !merge && fallbackStage != ""}, nil
}

// RecordSmartStageProgress decrements the remaining target count of a smart
// training stage immediately after MAA completes battles on that stage.
func (s *Service) RecordSmartStageProgress(stage string, completedRuns int) error {
	stage = strings.TrimSpace(stage)
	if stage == "" || completedRuns <= 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg, err := s.loadAutomationConfig()
	if err != nil {
		return err
	}
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		task := jsval.Record(raw)
		if task == nil || task["commandId"] != "fight" {
			continue
		}
		params := jsval.Record(task["params"])
		if params == nil {
			continue
		}
		origStages := jsval.Array(params["stages"])
		if len(origStages) == 0 {
			continue
		}
		changed := false
		eliteChanged := false
		remainingToDeduct := completedRuns
		nextStages := make([]any, 0, len(origStages))
		for _, stageRaw := range origStages {
			st := jsval.Record(stageRaw)
			if remainingToDeduct <= 0 || st == nil || !jsval.Truthy(st["smart"]) || !strings.EqualFold(strings.TrimSpace(jsval.Text(st["stage"])), stage) {
				nextStages = append(nextStages, stageRaw)
				continue
			}
			curTimes, ok := parsePositiveStageTimes(st["times"])
			if !ok {
				nextStages = append(nextStages, stageRaw)
				continue
			}
			changed = true
			if isEliteSmartStage(st) {
				eliteChanged = true
			}
			deduct := min(curTimes, remainingToDeduct)
			remainingToDeduct -= deduct
			remaining := curTimes - deduct
			if remaining > 0 {
				updated := maps.Clone(st)
				updated["times"] = strconv.Itoa(remaining)
				nextStages = append(nextStages, updated)
				s.logger.Info("已扣减智能养成关卡剩余次数", "stage", stage, "completed", deduct, "remaining", remaining)
			} else {
				s.logger.Info("智能养成关卡已完成目标次数，已自动移除", "stage", stage, "completed", deduct)
			}
		}
		if !changed {
			return nil
		}
		params["stages"] = nextStages
		if eliteChanged {
			params["smartProgressRecorded"] = true
		}
		if err := jsonstore.Write(s.automationTaskPath(), cfg, true); err != nil {
			return apperrors.WithStatus("AGENT_TRAINING_PROGRESS_UPDATE_FAILED", "更新智能关卡剩余次数失败", http.StatusInternalServerError, false, map[string]any{"path": s.automationTaskPath(), "error": err.Error()})
		}
		return nil
	}
	return nil
}

// SyncMasterySmartStages reconciles auto-managed mastery material farming
// stages (tagged smartSource="mastery") in automation-tasks.json without
// touching pinned, elite smart, or normal stages.
func (s *Service) SyncMasterySmartStages(materials []MaterialRequirement, labels []string, clientType string) (MasteryFarmSyncResult, error) {
	result := MasteryFarmSyncResult{
		OpenStages:   []MasteryFarmStage{},
		ClosedStages: []MasteryFarmStage{},
		Warnings:     []string{},
		Ready:        true,
	}
	var applicable []TrainingStage
	if len(materials) > 0 {
		plan, err := s.GenerateMaterialFarmingPlan(materials, strings.Join(labels, " / "), clientType)
		if err != nil {
			return result, err
		}
		applicable = getApplicableStages(plan)
		for _, st := range applicable {
			result.OpenStages = append(result.OpenStages, MasteryFarmStage{
				Stage: st.Stage, Times: int(math.Round(stageTimes(st))),
				IsActivity: st.IsActivity, ActivityName: st.ActivityName,
			})
		}
		if plan.ClosedStages != nil {
			for _, st := range *plan.ClosedStages {
				result.ClosedStages = append(result.ClosedStages, MasteryFarmStage{
					Stage: st.Stage, Times: int(math.Round(stageTimes(st))),
					IsActivity: st.IsActivity, ActivityName: st.ActivityName,
				})
			}
		}
		for _, w := range plan.Warnings {
			if w != "" && w != "所有材料已集齐！" && w != "所有干员的材料已集齐！" {
				result.Warnings = append(result.Warnings, w)
			}
		}
		result.Ready = len(plan.MaterialHierarchy) == 0 && len(plan.Stages) == 0
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	cfg, err := s.loadAutomationConfig()
	if err != nil {
		return result, err
	}
	taskFlow := jsval.Array(cfg["taskFlow"])
	var fightTask map[string]any
	for _, raw := range taskFlow {
		if t := jsval.Record(raw); t != nil && t["commandId"] == "fight" {
			fightTask = t
			break
		}
	}
	if fightTask == nil {
		if len(applicable) == 0 {
			return result, nil
		}
		fightTask = map[string]any{
			"id": fmt.Sprintf("fight-%d", s.now().UnixMilli()), "name": "理智作战", "description": "自动刷关卡消耗理智",
			"commandId": "fight", "enabled": true,
			"params": map[string]any{"stage": "1-7", "stages": []any{}, "medicine": float64(0), "expiringMedicine": 0, "stone": float64(0), "series": 0},
		}
		taskFlow = append(taskFlow, fightTask)
		cfg["taskFlow"] = taskFlow
	}
	curParams := jsval.Record(fightTask["params"])
	if curParams == nil {
		curParams = map[string]any{}
	}
	var pinned, eliteSmart, existingMasterySmart, moduleSmart, normal []any
	for _, raw := range jsval.Array(curParams["stages"]) {
		r := jsval.Record(raw)
		switch {
		case r != nil && jsval.Truthy(r["pinned"]):
			pinned = append(pinned, raw)
		case isModuleSmartStage(r):
			moduleSmart = append(moduleSmart, raw)
		case isMasterySmartStage(r):
			existingMasterySmart = append(existingMasterySmart, raw)
		case isEliteSmartStage(r):
			eliteSmart = append(eliteSmart, raw)
		default:
			normal = append(normal, raw)
		}
	}
	if len(applicable) == 0 && len(existingMasterySmart) == 0 {
		return result, nil
	}
	masteryOps := make([]string, 0, len(labels))
	for _, label := range labels {
		if trimmed := strings.TrimSpace(label); trimmed != "" && !slices.Contains(masteryOps, trimmed) {
			masteryOps = append(masteryOps, trimmed)
		}
	}
	masterySmart := make([]any, 0, len(applicable))
	for _, st := range applicable {
		times := stageTimes(st)
		entry := map[string]any{
			"stage":             st.Stage,
			"times":             jsval.StringOrNullish(times),
			"smart":             true,
			"smartSource":       "mastery",
			"trainingOperators": masteryOps,
		}
		masterySmart = append(masterySmart, entry)
	}
	newStages := make([]any, 0, len(pinned)+len(eliteSmart)+len(masterySmart)+len(moduleSmart)+len(normal))
	newStages = append(newStages, pinned...)
	newStages = append(newStages, eliteSmart...)
	newStages = append(newStages, masterySmart...)
	newStages = append(newStages, moduleSmart...)
	newStages = append(newStages, normal...)
	nextParams := maps.Clone(curParams)
	nextParams["stages"] = newStages
	fightTask["params"] = nextParams
	cfg["taskFlow"] = taskFlow
	if err := jsonstore.Write(s.automationTaskPath(), cfg, true); err != nil {
		return result, apperrors.WithStatus("AGENT_TRAINING_MASTERY_SYNC_FAILED", "同步专精自动刷取关卡失败", http.StatusInternalServerError, false, map[string]any{"path": s.automationTaskPath(), "error": err.Error()})
	}
	return result, nil
}

func (s *Service) UpdateSmartTrainingStages() error {
	eliteErr := s.updateEliteSmartTrainingStages()
	if modErr := s.RefreshModuleSmartStages(); modErr != nil && eliteErr == nil {
		return modErr
	}
	return eliteErr
}

func (s *Service) updateEliteSmartTrainingStages() error {
	cfg, err := s.loadAutomationConfig()
	if err != nil {
		return err
	}
	if !configHasSmartTrainingActive(cfg) {
		return nil
	}
	planMode, prevDepotTS, progressRecorded := fightSmartMetadata(cfg)
	depot := s.loadDepot()
	curDepotTS := derefStr(depot.Timestamp)
	if progressRecorded && prevDepotTS != "" && curDepotTS == prevDepotTS {
		// Battle counts were already decremented in real time and depot.json
		// has not been refreshed yet; preserve the decremented counts instead
		// of overwriting them with stale depot data.
		return nil
	}
	materialsData, operBox, database := s.loadOperatorMaterials(), s.loadOperBox(), s.loadMaterialsDatabase()
	ownedMap := make(map[string]operBoxOperator, len(operBox.ownedOperators()))
	for _, op := range operBox.ownedOperators() {
		ownedMap[op.ID] = op
	}

	s.mu.Lock()
	queue, err := s.loadTrainingQueue()
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if len(queue.Queue) == 0 {
		s.mu.Unlock()
		return s.clearSmartTrainingStages()
	}
	if len(materialsData) == 0 || database == nil || len(database.Materials) == 0 {
		itemIndexCount := 0
		if database != nil {
			itemIndexCount = len(database.Materials)
		}
		s.mu.Unlock()
		s.logger.Warn("养成数据或 MAA 资源尚未就绪，跳过智能养成关卡刷新以保留现有配置",
			"materialsDataCount", len(materialsData),
			"itemIndexCount", itemIndexCount,
		)
		return nil
	}
	autoSwitch, ok := queue.Settings["autoSwitch"].(bool)
	if !ok {
		autoSwitch = true
	}

	// 1. Always sync currentElite from operbox and remove operators that have
	// already reached targetElite in-game (their materials are already spent).
	queueChanged := false
	nextQueue := make([]QueueItem, 0, len(queue.Queue))
	for _, item := range queue.Queue {
		curElite := numberOr(item.CurrentElite, 0)
		if ownedOp, ok := ownedMap[item.OperatorID]; ok {
			curElite = max(derefFloat(ownedOp.Elite), 0)
		}
		if v, num := jsval.Numeric(item.CurrentElite); !num || v != curElite {
			item.CurrentElite = curElite
			queueChanged = true
		}
		tgtElite := numberOr(item.TargetElite, 2)
		if curElite >= tgtElite {
			queueChanged = true
			s.logger.Info("干员已达到目标精英阶段，已自动移出养成队列", "operatorId", item.OperatorID, "currentElite", curElite, "targetElite", tgtElite)
			continue
		}
		nextQueue = append(nextQueue, item)
	}

	// 2. When autoSwitch is enabled, prune operators whose materials are truly
	// 100% satisfied (including recipe synthesis, never treating closed-today
	// chip stages or missing chip catalysts as complete).
	if autoSwitch && len(nextQueue) > 0 {
		switch planMode {
		case "current":
			// Pop leading completed operators against a shared remainingDepot
			// snapshot so unspent materials for a popped operator are NOT
			// double-counted for the next operator in the same pass.
			remainingDepot := maps.Clone(depot.Items)
			if remainingDepot == nil {
				remainingDepot = map[string]float64{}
			}
			for len(nextQueue) > 0 {
				head := nextQueue[0]
				data := materialsData[head.OperatorID]
				if data == nil {
					break
				}
				satisfied, consumedDepot := s.checkOperatorMaterialsSatisfied(data, numberOr(head.CurrentElite, 0), numberOr(head.TargetElite, 2), remainingDepot, database)
				if !satisfied {
					break
				}
				remainingDepot = consumedDepot
				nextQueue = nextQueue[1:]
				queueChanged = true
				s.logger.Info("干员养成材料已集齐，已自动完成并切换下一位", "operatorId", head.OperatorID, "operatorName", data.Name)
			}
		case "all":
			// In "all" mode, only prune if EVERY remaining operator can be
			// satisfied simultaneously from shared depot inventory.
			remainingDepot := maps.Clone(depot.Items)
			if remainingDepot == nil {
				remainingDepot = map[string]float64{}
			}
			allSatisfied := true
			for _, item := range nextQueue {
				data := materialsData[item.OperatorID]
				if data == nil {
					allSatisfied = false
					break
				}
				satisfied, consumedDepot := s.checkOperatorMaterialsSatisfied(data, numberOr(item.CurrentElite, 0), numberOr(item.TargetElite, 2), remainingDepot, database)
				if !satisfied {
					allSatisfied = false
					break
				}
				remainingDepot = consumedDepot
			}
			if allSatisfied {
				nextQueue = []QueueItem{}
				queueChanged = true
				s.logger.Info("队列中所有干员材料均已集齐，已清空养成队列")
			}
		}
	}

	if queueChanged {
		for i := range nextQueue {
			nextQueue[i].Priority = i + 1
		}
		queue.Queue = nextQueue
		if saveErr := s.saveTrainingQueue(queue); saveErr != nil {
			s.mu.Unlock()
			return saveErr
		}
	}
	remainingCount := len(queue.Queue)
	s.mu.Unlock()

	if remainingCount == 0 {
		return s.clearSmartTrainingStages()
	}

	plan, err := s.GenerateTrainingPlan(planMode, "")
	if err != nil {
		return err
	}
	if len(getApplicableStages(plan)) > 0 || len(plan.Stages) > 0 || len(plan.MaterialHierarchy) > 0 {
		// ApplyPlanToTasks preserves smartPlanMode/smartDepotTimestamp even when
		// only closed-today stages remain (0 open stages), so tomorrow's sync
		// automatically restores those stages once they open.
		_, err := s.ApplyPlanToTasks(plan, map[string]any{})
		return err
	}
	return s.clearSmartTrainingStages()
}

func (s *Service) loadAutomationConfig() (map[string]any, error) {
	val, err := jsonstore.Read(s.automationTaskPath(), nil)
	if err != nil {
		return nil, apperrors.WithStatus("AGENT_TRAINING_TASKS_READ_FAILED", "读取任务流程配置失败", http.StatusInternalServerError, false, map[string]any{"path": s.automationTaskPath(), "error": err.Error()})
	}
	cfg := maps.Clone(jsval.Record(val))
	if cfg == nil {
		cfg = map[string]any{}
	}
	taskFlow := []any{}
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		if jsval.Record(raw) != nil {
			taskFlow = append(taskFlow, raw)
		}
	}
	cfg["taskFlow"] = taskFlow
	if jsval.Record(cfg["schedule"]) == nil {
		cfg["schedule"] = map[string]any{"enabled": false, "times": []any{}}
	}
	return cfg, nil
}

func (s *Service) clearSmartTrainingStages() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg, err := s.loadAutomationConfig()
	if err != nil {
		return err
	}
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		task := jsval.Record(raw)
		if task == nil || task["commandId"] != "fight" {
			continue
		}
		params := jsval.Record(task["params"])
		if params == nil || !jsval.Truthy(params["stages"]) {
			continue
		}
		remaining := []any{}
		for _, stageRaw := range jsval.Array(params["stages"]) {
			if st := jsval.Record(stageRaw); isEliteSmartStage(st) {
				continue
			}
			remaining = append(remaining, stageRaw)
		}
		params["stages"] = remaining
		delete(params, "smartPlanMode")
		delete(params, "smartDepotTimestamp")
		delete(params, "smartProgressRecorded")
		if err := jsonstore.Write(s.automationTaskPath(), cfg, true); err != nil {
			return apperrors.WithStatus("AGENT_TRAINING_CLEAR_STAGES_FAILED", "清除智能关卡失败", http.StatusInternalServerError, false, map[string]any{"path": s.automationTaskPath(), "error": err.Error()})
		}
		return nil
	}
	return nil
}

func isMasterySmartStage(r map[string]any) bool {
	return r != nil && jsval.Truthy(r["smart"]) && strings.EqualFold(strings.TrimSpace(jsval.Text(r["smartSource"])), "mastery")
}

func isModuleSmartStage(r map[string]any) bool {
	return r != nil && jsval.Truthy(r["smart"]) && strings.EqualFold(strings.TrimSpace(jsval.Text(r["smartSource"])), "module")
}

func isEliteSmartStage(r map[string]any) bool {
	return r != nil && jsval.Truthy(r["smart"]) && !isMasterySmartStage(r) && !isModuleSmartStage(r)
}

func countSmartStages(cfg map[string]any) int {
	n := 0
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		if task := jsval.Record(raw); task != nil && task["commandId"] == "fight" {
			for _, stRaw := range jsval.Array(jsval.Record(task["params"])["stages"]) {
				if st := jsval.Record(stRaw); isEliteSmartStage(st) {
					n++
				}
			}
		}
	}
	return n
}

func stringList(v any) []string {
	arr := jsval.Array(v)
	out := make([]string, 0, len(arr))
	for _, raw := range arr {
		if s := strings.TrimSpace(jsval.Text(raw)); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func configHasSmartStages(cfg map[string]any) bool {
	return countSmartStages(cfg) > 0
}

func configHasSmartTrainingActive(cfg map[string]any) bool {
	if configHasSmartStages(cfg) {
		return true
	}
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		if task := jsval.Record(raw); task != nil && task["commandId"] == "fight" {
			params := jsval.Record(task["params"])
			if params != nil && strings.TrimSpace(jsval.Text(params["smartPlanMode"])) != "" {
				return true
			}
		}
	}
	return false
}

// --- Material Calculation & Expansion ---

type materialCalculation struct {
	Materials  []CalculatedMaterial
	LMD        LMDRequirement
	IsComplete bool
}

func (s *Service) calculateOperatorMaterials(data *operatorMaterialData, curElite, tgtElite float64, depot map[string]float64) materialCalculation {
	res := materialCalculation{Materials: []CalculatedMaterial{}}
	bundle := &OperatorMaterialsBundle{Elite1: data.Elite1, Elite2: data.Elite2}
	orderedIDs, needed := []string{}, map[string]float64{}
	addList := func(list *[]MaterialRequirement) {
		if list == nil {
			return
		}
		for _, m := range *list {
			if _, ok := needed[m.ID]; !ok {
				orderedIDs = append(orderedIDs, m.ID)
			}
			needed[m.ID] += m.Count
		}
	}
	lmdCost := func(phase *EliteMaterials, idx int) float64 {
		if phase != nil && phase.LMD != nil && *phase.LMD > 0 {
			return *phase.LMD
		}
		if data.Rarity == float64(int(data.Rarity)) {
			return eliteLMDCosts[int(data.Rarity)][idx]
		}
		return 0
	}
	if curElite < 1 && tgtElite >= 1 && data.Elite1 != nil {
		res.LMD.Needed += lmdCost(data.Elite1, 0)
		addList(data.Elite1.Materials)
	}
	if curElite < 2 && tgtElite >= 2 && data.Elite2 != nil {
		res.LMD.Needed += lmdCost(data.Elite2, 1)
		addList(data.Elite2.Materials)
		addList(data.Elite2.Chips)
	}
	for _, id := range orderedIDs {
		count, have := needed[id], depot[id]
		res.Materials = append(res.Materials, CalculatedMaterial{
			ID: id, Name: s.getMaterialName(id, bundle), Needed: count, Have: have, StillNeeded: max(count-have, 0),
		})
	}
	res.LMD.Have = depot["4001"]
	res.LMD.StillNeeded = max(res.LMD.Needed-res.LMD.Have, 0)
	res.IsComplete = res.LMD.StillNeeded == 0 && !slices.ContainsFunc(res.Materials, func(m CalculatedMaterial) bool { return m.StillNeeded != 0 })
	return res
}

func (s *Service) getMaterialName(id string, bundle *OperatorMaterialsBundle) string {
	for _, list := range []*[]MaterialRequirement{eliteMats(bundle, 1), eliteMats(bundle, 2), eliteChips(bundle)} {
		if list != nil {
			for _, m := range *list {
				if m.ID == id {
					return m.Name
				}
			}
		}
	}
	s.nameMu.RLock()
	name, ok := s.materialNames[id]
	s.nameMu.RUnlock()
	if ok {
		return name
	}
	return "材料_" + id
}

func eliteMats(b *OperatorMaterialsBundle, phase int) *[]MaterialRequirement {
	if b == nil {
		return nil
	}
	if phase == 1 && b.Elite1 != nil {
		return b.Elite1.Materials
	}
	if phase == 2 && b.Elite2 != nil {
		return b.Elite2.Materials
	}
	return nil
}

func eliteChips(b *OperatorMaterialsBundle) *[]MaterialRequirement {
	if b != nil && b.Elite2 != nil {
		return b.Elite2.Chips
	}
	return nil
}

func calculateProgress(calc materialCalculation) int {
	total, still := calc.LMD.Needed/1000, calc.LMD.StillNeeded/1000
	for _, m := range calc.Materials {
		total += m.Needed
		still += m.StillNeeded
	}
	if total == 0 {
		return 100
	}
	return int(math.Round(min(max((total-still)/total*100, 0), 100)))
}

func (s *Service) annotateCraftableMaterials(calc *materialCalculation, depot map[string]float64, database *materialDatabase) map[string]float64 {
	simDepot := maps.Clone(depot)
	if simDepot == nil {
		simDepot = map[string]float64{}
	}
	if calc == nil {
		return simDepot
	}
	if calc.LMD.Needed > 0 && simDepot["4001"] > 0 {
		simDepot["4001"] = max(simDepot["4001"]-calc.LMD.Needed, 0)
	}
	for _, m := range calc.Materials {
		if m.Needed > 0 && simDepot[m.ID] > 0 {
			simDepot[m.ID] = max(simDepot[m.ID]-m.Needed, 0)
		}
	}
	if database == nil || len(database.Materials) == 0 {
		return simDepot
	}
	allSatisfied := true
	var uncraftable []CalculatedMaterial
	for i := range calc.Materials {
		m := &calc.Materials[i]
		if m.StillNeeded <= 0 {
			continue
		}
		trial := maps.Clone(simDepot)
		farmable, order := map[string]float64{}, []string{}
		if s.expandMaterialTreeVisited(m.ID, m.StillNeeded, trial, database, farmable, &order, map[string]bool{}) && len(order) == 0 {
			m.Craftable = true
			simDepot = trial
		} else {
			allSatisfied = false
			uncraftable = append(uncraftable, *m)
		}
	}
	// Reserve partial lower-tier stock needed by uncraftable materials so later
	// operators in the queue cannot falsely claim the same shared sub-materials.
	for _, m := range uncraftable {
		farmable, order := map[string]float64{}, []string{}
		s.expandMaterialTreeVisited(m.ID, m.StillNeeded, simDepot, database, farmable, &order, map[string]bool{})
	}
	if allSatisfied && calc.LMD.StillNeeded == 0 {
		calc.IsComplete = true
	}
	return simDepot
}

// checkOperatorMaterialsSatisfied reports whether an operator's elite materials
// are 100% satisfied (directly or via recipe synthesis) against depot, returning
// the post-consumption depot copy when satisfied.
func (s *Service) checkOperatorMaterialsSatisfied(data *operatorMaterialData, curElite, tgtElite float64, depot map[string]float64, database *materialDatabase) (bool, map[string]float64) {
	if curElite >= tgtElite {
		return true, depot
	}
	calc := s.calculateOperatorMaterials(data, curElite, tgtElite, depot)
	simDepot := maps.Clone(depot)
	if simDepot == nil {
		simDepot = map[string]float64{}
	}
	hasMissing := false
	for _, m := range calc.Materials {
		if m.Needed > 0 && simDepot[m.ID] > 0 {
			simDepot[m.ID] = max(simDepot[m.ID]-m.Needed, 0)
		}
		if m.StillNeeded > 0 {
			hasMissing = true
		}
	}
	if !hasMissing {
		return true, simDepot
	}
	if database == nil || len(database.Materials) == 0 {
		return false, depot
	}
	farmable, order := map[string]float64{}, []string{}
	for _, m := range calc.Materials {
		if m.StillNeeded <= 0 {
			continue
		}
		if !s.expandMaterialTreeVisited(m.ID, m.StillNeeded, simDepot, database, farmable, &order, map[string]bool{}) {
			return false, depot
		}
	}
	if len(order) > 0 {
		return false, depot
	}
	return true, simDepot
}

func (s *Service) expandMaterialTree(materialID string, needed float64, depot map[string]float64, database *materialDatabase, farmable map[string]float64, order *[]string) {
	s.expandMaterialTreeVisited(materialID, needed, depot, database, farmable, order, map[string]bool{})
}

func (s *Service) expandMaterialTreeVisited(materialID string, needed float64, depot map[string]float64, database *materialDatabase, farmable map[string]float64, order *[]string, visiting map[string]bool) bool {
	if math.IsNaN(needed) || math.IsInf(needed, 0) || needed <= 0 {
		return true
	}
	mat := database.Materials[materialID]
	if mat == nil {
		s.logger.Debug("材料不存在", "materialId", materialID)
		return false
	}
	have := depot[materialID]
	still := max(needed-have, 0)
	if have > 0 && needed > 0 {
		depot[materialID] = max(have-needed, 0)
	}
	if still == 0 {
		return true
	}
	if !shouldStopExpansion(materialID, mat) && !visiting[materialID] {
		if recipe := database.Recipes[materialID]; recipe != nil && len(recipe.Materials) > 0 {
			visiting[materialID] = true
			allKnown := true
			expandedAny := false
			for _, subID := range recipe.Order {
				mult := recipe.Materials[subID]
				if math.IsNaN(mult) || math.IsInf(mult, 0) || mult <= 0 {
					continue
				}
				expandedAny = true
				if !s.expandMaterialTreeVisited(subID, mult*still, depot, database, farmable, order, visiting) {
					allKnown = false
				}
			}
			delete(visiting, materialID)
			if expandedAny {
				return allKnown
			}
		}
	}
	if _, exists := farmable[materialID]; !exists {
		*order = append(*order, materialID)
	}
	farmable[materialID] += still
	return true
}

// --- Data Loaders ---

type operatorMaterialData struct {
	ID, Name   string
	Rarity     float64
	Profession *string
	Elite1     *EliteMaterials
	Elite2     *EliteMaterials
}

type baseOperator struct {
	ID, Name, Profession string
	Rarity               float64
	Position             *string
}

type operBoxOperator struct {
	ID, Name                               string
	Rarity, Elite, Level, Potential, Favor *float64
	Profession                             *string
	DefaultEquipID                         string
	Equips                                 []operBoxEquip
	Own                                    bool
}

type operBoxCatalogOperator struct {
	ID, Name string
	Rarity   *float64
	Own      bool
}

type operBoxData struct {
	Data, Operators       []operBoxOperator
	HasData, HasOperators bool
	AllOpers              []operBoxCatalogOperator
}

func (o operBoxData) ownedOperators() []operBoxOperator {
	if o.HasData {
		return o.Data
	}
	if o.HasOperators {
		return o.Operators
	}
	return nil
}

type depotData struct {
	Items     map[string]float64
	Timestamp *string
}

type materialStageCandidate struct{ Stage *string }

type materialInfo struct {
	ID, Name, IconID  string
	BestStage         *string
	BestStages        []materialStageCandidate
	DerivedFromStages bool
	ActivityOnly      bool
}

type activeActivityDrop struct {
	Stage        string
	ActivityName string
}

type materialRecipe struct {
	Materials map[string]float64
	Order     []string
}

type materialDatabase struct {
	Materials map[string]*materialInfo
	Recipes   map[string]*materialRecipe
}

func (s *Service) loadOperatorMaterials() map[string]*operatorMaterialData {
	path := filepath.Join(s.paths.DataDir, "operator-materials.json")
	data, err := s.opMatCache.Get(path, []string{path}, func() (map[string]*operatorMaterialData, error) {
		val, err := jsonstore.Read(path, map[string]any{})
		if err != nil {
			return nil, err
		}
		opsRaw := jsval.Record(jsval.Record(val)["operators"])
		out := make(map[string]*operatorMaterialData, len(opsRaw))
		for id, raw := range opsRaw {
			e := jsval.Record(raw)
			if e == nil {
				continue
			}
			d := &operatorMaterialData{ID: id, Name: jsval.Text(e["name"]), Elite1: parseElite(e["elite1"]), Elite2: parseElite(e["elite2"])}
			d.Rarity, _ = jsval.FiniteNumber(e["rarity"])
			if p, ok := e["profession"].(string); ok {
				d.Profession = &p
			}
			out[id] = d
		}
		return out, nil
	})
	if err != nil {
		s.logger.Error("加载干员材料数据失败", "error", err)
		return map[string]*operatorMaterialData{}
	}
	return data
}

func parseElite(val any) *EliteMaterials {
	r := jsval.Record(val)
	if r == nil {
		return nil
	}
	e := &EliteMaterials{Materials: parseMatReqs(r["materials"]), Chips: parseMatReqs(r["chips"])}
	if lmd, ok := jsval.FiniteNumber(r["lmd"]); ok {
		e.LMD = &lmd
	}
	return e
}

func parseMatReqs(val any) *[]MaterialRequirement {
	arr := jsval.Array(val)
	if arr == nil {
		return nil
	}
	out := make([]MaterialRequirement, 0, len(arr))
	for _, raw := range arr {
		r := jsval.Record(raw)
		if id := normalizeID(r["id"]); id != "" {
			count, _ := jsval.FiniteNumber(r["count"])
			out = append(out, MaterialRequirement{ID: id, Name: jsval.Text(r["name"]), Count: count})
		}
	}
	return &out
}

func (s *Service) loadOperBox() operBoxData {
	empty := operBoxData{Operators: []operBoxOperator{}, AllOpers: []operBoxCatalogOperator{}}
	path := s.paths.OperBoxPath()
	res, err := s.operBoxCache.Get(path, []string{path}, func() (operBoxData, error) {
		val, err := jsonstore.Read(path, map[string]any{"operators": []any{}})
		if err != nil {
			return operBoxData{}, err
		}
		doc, err := snapshot.DecodeOperBox(val)
		if err != nil {
			return operBoxData{}, err
		}
		out := operBoxData{AllOpers: []operBoxCatalogOperator{}}
		if doc.Data != nil {
			out.HasData, out.Data = true, parseOperBoxOps(doc.Data)
		}
		if doc.Operators != nil {
			out.HasOperators, out.Operators = true, parseOperBoxOps(doc.Operators)
		}
		for _, e := range doc.AllOpers {
			if e.ID != "" {
				r := e.Rarity
				out.AllOpers = append(out.AllOpers, operBoxCatalogOperator{ID: e.ID, Name: e.Name, Rarity: &r, Own: e.Own})
			}
		}
		return out, nil
	})
	if err != nil {
		s.logger.Error("加载 OperBox 数据失败", "error", err)
		return empty
	}
	return res
}

func parseOperBoxOps(arr []any) []operBoxOperator {
	out := make([]operBoxOperator, 0, len(arr))
	for _, raw := range arr {
		e := jsval.Record(raw)
		id := normalizeID(e["id"])
		if id == "" {
			continue
		}
		op := operBoxOperator{
			ID: id, Name: jsval.Text(e["name"]), Own: e["own"] == true,
			Rarity: optFloat(e["rarity"]), Elite: optFloat(e["elite"]), Level: optFloat(e["level"]), Potential: optFloat(e["potential"]),
			Favor:          optFloat(e["favor"]),
			DefaultEquipID: strings.TrimSpace(jsval.Text(e["defaultEquipId"])),
		}
		if p, ok := e["profession"].(string); ok {
			op.Profession = &p
		}
		for _, eqRaw := range jsval.Array(e["equips"]) {
			eq := jsval.Record(eqRaw)
			if eq == nil {
				continue
			}
			eqID := strings.TrimSpace(jsval.Text(eq["id"]))
			if eqID == "" {
				continue
			}
			lvl, _ := jsval.FiniteNumber(eq["level"])
			op.Equips = append(op.Equips, operBoxEquip{
				ID:       eqID,
				Name:     jsval.Text(eq["name"]),
				TypeIcon: jsval.Text(eq["typeIcon"]),
				Level:    int(lvl),
				Locked:   jsval.Truthy(eq["locked"]),
			})
		}
		out = append(out, op)
	}
	return out
}

func (s *Service) loadDepot() depotData {
	empty := depotData{Items: map[string]float64{}}
	path := s.paths.DepotPath()
	res, err := s.depotCache.Get(path, []string{path}, func() (depotData, error) {
		val, err := jsonstore.Read(path, map[string]any{"items": []any{}, "timestamp": nil})
		if err != nil {
			return depotData{}, err
		}
		doc, err := snapshot.DecodeDepot(val)
		if err != nil {
			return depotData{}, err
		}
		out := depotData{Items: make(map[string]float64, len(doc.Items))}
		for _, item := range doc.Items {
			if item.ID != "" {
				out.Items[item.ID] = jsval.FiniteNumberOrZero(item.Count)
			}
		}
		if doc.Timestamp != "" {
			out.Timestamp = &doc.Timestamp
		}
		return out, nil
	})
	if err != nil {
		s.logger.Error("加载仓库数据失败", "error", err)
		return empty
	}
	return res
}

func (s *Service) loadAllOperators() ([]baseOperator, error) {
	path := filepath.Join(s.paths.MaaResourceDir(), "battle_data.json")
	return s.allOpsCache.Get(path, []string{path}, func() ([]baseOperator, error) {
		val, err := jsonstore.Read(path, map[string]any{})
		if err != nil {
			return nil, err
		}
		chars := jsval.Record(jsval.Record(val)["chars"])
		if chars == nil {
			return nil, errBattleDataMissing
		}
		ops := make([]baseOperator, 0, len(chars))
		for id, raw := range chars {
			if !strings.HasPrefix(id, "char_") || battleDataCharPattern.MatchString(id) {
				continue
			}
			e := jsval.Record(raw)
			op := baseOperator{ID: id, Name: firstNonEmpty(jsval.Text(e["name"]), id), Rarity: numberOr(e["rarity"], 0), Profession: "未知"}
			if p, ok := e["profession"].(string); ok {
				op.Profession = p
			}
			if pos, ok := e["position"].(string); ok {
				op.Position = &pos
			}
			ops = append(ops, op)
		}
		collator := collate.New(language.Chinese)
		sort.SliceStable(ops, func(i, j int) bool {
			if ops[i].Rarity != ops[j].Rarity {
				return ops[i].Rarity > ops[j].Rarity
			}
			return collator.CompareString(ops[i].Name, ops[j].Name) < 0
		})
		return ops, nil
	})
}

func (s *Service) loadMaterialsDatabase() *materialDatabase {
	dir := s.paths.MaaResourceDir()
	idxPath := filepath.Join(dir, "item_index.json")
	tblPath := filepath.Join(dir, "gamedata", "excel", "item_table.json")
	stagesPath := filepath.Join(dir, "stages.json")
	db, err := s.matDBCache.Get(dir, []string{idxPath, tblPath, stagesPath}, func() (*materialDatabase, error) {
		idxVal, err1 := jsonstore.Read(idxPath, map[string]any{})
		tblVal, err2 := jsonstore.Read(tblPath, map[string]any{})
		if err1 != nil || err2 != nil {
			return nil, firstErr(err1, err2)
		}
		itemIndex := jsval.Record(idxVal)
		tableItems := jsval.Record(jsval.Record(tblVal)["items"])
		db := &materialDatabase{Materials: make(map[string]*materialInfo, len(itemIndex)), Recipes: map[string]*materialRecipe{}}
		names := make(map[string]string, len(itemIndex))
		for id, raw := range itemIndex {
			item, tItem := jsval.Record(raw), jsval.Record(tableItems[id])
			info := &materialInfo{ID: id, Name: firstNonEmpty(jsval.Text(item["name"]), jsval.Text(tItem["name"]), "物品_"+id), IconID: firstNonEmpty(jsval.Text(tItem["iconId"]), id)}
			if bs, ok := item["bestStage"].(string); ok {
				info.BestStage = &bs
			}
			if arr := jsval.Array(item["bestStages"]); arr != nil {
				info.BestStages = make([]materialStageCandidate, 0, len(arr))
				for _, cr := range arr {
					if c := jsval.Record(cr); c != nil {
						var st *string
						if s, ok := c["stage"].(string); ok {
							st = &s
						}
						info.BestStages = append(info.BestStages, materialStageCandidate{Stage: st})
					}
				}
			}
			db.Materials[id], names[id] = info, info.Name
			if formula := jsval.Record(item["formula"]); len(formula) > 0 {
				recipe := &materialRecipe{Materials: make(map[string]float64, len(formula)), Order: make([]string, 0, len(formula))}
				for subID, cnt := range formula {
					recipe.Materials[subID], _ = jsval.FiniteNumber(cnt)
					recipe.Order = append(recipe.Order, subID)
				}
				sort.Strings(recipe.Order)
				db.Recipes[id] = recipe
			}
		}
		if stagesVal, err := jsonstore.Read(stagesPath, nil); err == nil && stagesVal != nil {
			enrichMaterialsFromStages(db, jsval.Array(stagesVal))
		}
		s.nameMu.Lock()
		s.materialNames = names
		s.nameMu.Unlock()
		return db, nil
	})
	if err != nil {
		s.logger.Error("加载 MaaResource 材料数据库失败", "error", err)
		return &materialDatabase{Materials: map[string]*materialInfo{}, Recipes: map[string]*materialRecipe{}}
	}
	return db
}

// enrichMaterialsFromStages derives permanent main/weekly NORMAL_DROP stages
// from MaaResource's stages.json for materials that lack explicit bestStage
// metadata, while marking activity-only items so closed event stages are never
// injected into regular farming plans.
func enrichMaterialsFromStages(db *materialDatabase, stages []any) {
	if db == nil || len(stages) == 0 {
		return
	}
	type candidate struct {
		code   string
		apCost float64
		order  int
	}
	permanent := map[string][]candidate{}
	activityDrop := map[string]bool{}
	for idx, raw := range stages {
		st := jsval.Record(raw)
		if st == nil {
			continue
		}
		stageID := strings.TrimSpace(jsval.Text(st["stageId"]))
		code := strings.TrimSpace(jsval.Text(st["code"]))
		if code == "" || strings.Contains(code, "补给") || strings.HasPrefix(stageID, "tough_") || strings.HasPrefix(stageID, "randomMaterial_") || strings.HasSuffix(stageID, "#f#") {
			continue
		}
		apCost, _ := jsval.FiniteNumber(st["apCost"])
		isMain := strings.HasPrefix(stageID, "main_") || strings.HasPrefix(stageID, "sub_")
		isWeekly := strings.HasPrefix(stageID, "wk_") || strings.HasPrefix(stageID, "pro_")
		for _, dropRaw := range jsval.Array(st["dropInfos"]) {
			drop := jsval.Record(dropRaw)
			if drop == nil {
				continue
			}
			dropType := strings.TrimSpace(jsval.Text(drop["dropType"]))
			if dropType != "NORMAL_DROP" && dropType != "REGULAR_DROP" {
				continue
			}
			itemID := normalizeID(drop["itemId"])
			if itemID == "" {
				continue
			}
			if isMain || isWeekly {
				permanent[itemID] = append(permanent[itemID], candidate{code: code, apCost: apCost, order: idx})
			} else if !strings.HasSuffix(stageID, "_perm") {
				activityDrop[itemID] = true
			}
		}
	}
	for id, info := range db.Materials {
		if derefStr(info.BestStage) != "" || len(info.BestStages) > 0 {
			continue
		}
		cands := permanent[id]
		if len(cands) == 0 {
			if activityDrop[id] {
				info.ActivityOnly = true
			}
			continue
		}
		best := cands[0]
		if id == "30012" {
			// Classic 1-7 (6 AP) is strictly optimal for Orirock Cube.
			for _, c := range cands {
				if c.code == "1-7" || (c.apCost > 0 && (best.apCost == 0 || c.apCost < best.apCost)) {
					best = c
					if c.code == "1-7" {
						break
					}
				}
			}
		} else {
			// Later permanent main chapters have strictly higher T3/T2 drop rates;
			// among late chapters prefer standard 18-21 AP stages over 24 AP.
			best = cands[len(cands)-1]
			for i := len(cands) - 1; i >= 0; i-- {
				c := cands[i]
				if c.apCost > 0 && c.apCost <= 21 {
					best = c
					break
				}
			}
		}
		code := best.code
		info.BestStage = &code
		info.DerivedFromStages = true
	}
}

func (s *Service) loadActiveActivityDrops(clientType string, now time.Time) map[string]activeActivityDrop {
	out := map[string]activeActivityDrop{}
	val, err := jsonstore.Read(s.paths.StageActivityPath(), map[string]any{})
	if err != nil {
		return out
	}
	root := jsval.Record(val)
	key := "Official"
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "txwy":
		key = "txwy"
	case "yostaren":
		key = "YostarEN"
	case "yostarjp":
		key = "YostarJP"
	case "yostarkr":
		key = "YostarKR"
	}
	clientVal := root[key]
	if !jsval.Truthy(clientVal) {
		clientVal = root["Official"]
	}
	sideStories := jsval.Record(jsval.Record(clientVal)["sideStoryStage"])
	nowMs := now.UnixMilli()
	keys := make([]string, 0, len(sideStories))
	for k := range sideStories {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		entry := jsval.Record(sideStories[k])
		if entry == nil {
			continue
		}
		act := jsval.Record(entry["Activity"])
		if act == nil {
			continue
		}
		start, okStart := parseStageActivityTime(act["UtcStartTime"], act["TimeZone"])
		end, okEnd := parseStageActivityTime(act["UtcExpireTime"], act["TimeZone"])
		if !okStart || !okEnd || nowMs < start || nowMs >= end {
			continue
		}
		actName := firstNonEmpty(strings.TrimSpace(jsval.Text(act["StageName"])), strings.TrimSpace(jsval.Text(act["Tip"])))
		for _, stRaw := range jsval.Array(entry["Stages"]) {
			st := jsval.Record(stRaw)
			if st == nil {
				continue
			}
			dropID := strings.TrimSpace(jsval.Text(st["Drop"]))
			stageCode := strings.TrimSpace(jsval.Text(st["Value"]))
			if stageCode == "" || !isNumericID(dropID) {
				continue
			}
			out[dropID] = activeActivityDrop{Stage: stageCode, ActivityName: actName}
		}
	}
	return out
}

func isNumericID(s string) bool {
	if len(s) < 4 {
		return false
	}
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func shouldStopExpansion(materialID string, mat *materialInfo) bool {
	if mat == nil {
		return true
	}
	if strings.Contains(mat.Name, "芯片组") {
		return true
	}
	if skillBookStage(materialID, mat.Name) != "" {
		return true
	}
	// Stop at directly farmable permanent main-story materials (e.g. 30012 Orirock Cube
	// and T3 blue materials 30023..30063) instead of over-expanding down to T1 scraps.
	// Keep expanding 30013 (Orirock Cluster) so it resolves to 1-7 (30012).
	if mat.DerivedFromStages && materialID != "30013" {
		return true
	}
	return false
}

func skillBookStage(materialID, name string) string {
	switch materialID {
	case "3301", "3302", "3303":
		return "CA-5"
	}
	if strings.HasPrefix(name, "技巧概要") {
		return "CA-5"
	}
	return ""
}

func (s *Service) isResourceCollectionOpen(clientType string, now time.Time) bool {
	val, err := jsonstore.Read(s.paths.StageActivityPath(), map[string]any{})
	if err != nil {
		return false
	}
	root := jsval.Record(val)
	key := "Official"
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "txwy":
		key = "txwy"
	case "yostaren":
		key = "YostarEN"
	case "yostarjp":
		key = "YostarJP"
	case "yostarkr":
		key = "YostarKR"
	}
	clientVal := root[key]
	if !jsval.Truthy(clientVal) {
		clientVal = root["Official"]
	}
	res := jsval.Record(jsval.Record(clientVal)["resourceCollection"])
	if res == nil || res["IsResourceCollection"] != true {
		return false
	}
	start, ok := parseStageActivityTime(res["UtcStartTime"], res["TimeZone"])
	if !ok || start > now.UnixMilli() {
		return false
	}
	if end, ok := parseStageActivityTime(res["UtcExpireTime"], res["TimeZone"]); ok && end <= now.UnixMilli() {
		return false
	}
	return true
}

func parseStageActivityTime(val, tz any) (int64, bool) {
	text, ok := val.(string)
	if !ok {
		return 0, false
	}
	t, err := time.Parse("2006/01/02 15:04:05", text)
	if err != nil {
		return 0, false
	}
	offset := 8.0
	if n, ok := jsval.FiniteNumber(tz); ok {
		offset = n
	}
	return t.UTC().UnixMilli() - int64(offset*float64(time.Hour/time.Millisecond)), true
}

// --- Schedule & Helpers ---

func chipStage(name string) string {
	for prof, prefix := range chipPrefixByProf {
		if strings.HasPrefix(name, prof) {
			switch strings.TrimPrefix(name, prof) {
			case "芯片":
				return prefix + "-1"
			case "芯片组", "双芯片":
				return prefix + "-2"
			}
		}
	}
	return ""
}

func isChipStage(stage string) bool {
	switch strings.ToUpper(strings.TrimSpace(stage)) {
	case "PR-A-1", "PR-A-2", "PR-B-1", "PR-B-2", "PR-C-1", "PR-C-2", "PR-D-1", "PR-D-2":
		return true
	default:
		return false
	}
}

func stageSanityCost(stage string) int {
	switch strings.ToUpper(strings.TrimSpace(stage)) {
	case "PR-A-2", "PR-B-2", "PR-C-2", "PR-D-2":
		return 36
	default:
		return 18
	}
}

// estimateStageRuns estimates expected runs for a stage. Chip stages drop one
// of two profession chips per run (50%/50%), so needing both chips in the same
// stage shares runs: expected runs = ceil(max(need_i) / 0.5) rather than
// summing ceil(need_i / 0.5) for each chip independently.
func estimateStageRuns(stage string, materials []StageMaterialNeed) int {
	if isChipStage(stage) {
		maxNeed := 0.0
		for _, m := range materials {
			if m.Count > maxNeed {
				maxNeed = m.Count
			}
		}
		if maxNeed <= 0 {
			return 0
		}
		return int(math.Ceil(maxNeed / 0.5))
	}
	total := 0
	for _, m := range materials {
		if m.Count > 0 {
			total += int(math.Ceil(m.Count / 0.5))
		}
	}
	return total
}

func parsePositiveStageTimes(v any) (int, bool) {
	if n, ok := jsval.FiniteNumber(v); ok && n > 0 {
		return int(math.Round(n)), true
	}
	if s := strings.TrimSpace(jsval.Text(v)); s != "" {
		if n, err := strconv.Atoi(s); err == nil && n > 0 {
			return n, true
		}
	}
	return 0, false
}

func fightSmartMetadata(cfg map[string]any) (planMode, depotTimestamp string, progressRecorded bool) {
	planMode = "current"
	for _, raw := range jsval.Array(cfg["taskFlow"]) {
		task := jsval.Record(raw)
		if task == nil || task["commandId"] != "fight" {
			continue
		}
		params := jsval.Record(task["params"])
		if params == nil {
			continue
		}
		if strings.TrimSpace(jsval.Text(params["smartPlanMode"])) == "all" {
			planMode = "all"
		}
		depotTimestamp = strings.TrimSpace(jsval.Text(params["smartDepotTimestamp"]))
		progressRecorded = jsval.Truthy(params["smartProgressRecorded"])
		return planMode, depotTimestamp, progressRecorded
	}
	return planMode, depotTimestamp, progressRecorded
}

func convertStageCode(stageCode any) string {
	if !jsval.Truthy(stageCode) {
		return ""
	}
	code := jsval.StringOrNullish(stageCode)
	if maStagePattern.MatchString(code) {
		return code
	}
	lower := strings.ToLower(code)
	if m := threePartStagePattern.FindStringSubmatch(lower); m != nil {
		prefix := strings.ToUpper(m[1])
		if prefix == "PRO" {
			prefix = "PR"
		}
		return fmt.Sprintf("%s-%s-%s", prefix, strings.ToUpper(m[2]), m[3])
	}
	if m := twoPartStagePattern.FindStringSubmatch(lower); m != nil {
		return fmt.Sprintf("%s-%s", strings.ToUpper(m[1]), m[2])
	}
	return code
}

func gameDay(now time.Time, clientType string) (string, int) {
	offset := 8
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "yostaren":
		offset = -7
	case "yostarjp", "yostarkr":
		offset = 9
	}
	shifted := now.UTC().Add(time.Duration(offset-4) * time.Hour)
	return shifted.Format(timefmt.DateLayout), int(shifted.Weekday())
}

func getTodayOpenStages(now time.Time, clientType string, allOpen bool) TodayOpenStages {
	date, weekday := gameDay(now, clientType)
	res := TodayOpenStages{Weekday: weekday, Date: date, ClientType: firstNonEmpty(clientType, "Official"), Open: []ResourceStageStatus{}, Closed: []ResourceStageStatus{}}
	for _, s := range resourceStages {
		if s.hidden {
			continue
		}
		st := ResourceStageStatus{Stage: s.key, Name: s.name, IsOpen: allOpen || slices.Contains(s.days, weekday)}
		if st.IsOpen {
			res.Open = append(res.Open, st)
		} else {
			res.Closed = append(res.Closed, st)
		}
	}
	return res
}

func isStageOpenToday(stage string, weekday int, allOpen bool) StageOpenInfo {
	info, ok := resourceStageIndex[strings.ToUpper(stage)]
	if !ok {
		return StageOpenInfo{IsOpen: true}
	}
	open := allOpen || slices.Contains(info.days, weekday)
	res := StageOpenInfo{IsOpen: open, StageName: info.name}
	if !open {
		reason := info.name + "今日未开放"
		res.Reason = &reason
	}
	return res
}

func getApplicableStages(plan TrainingPlan) []TrainingStage {
	candidates := plan.Stages
	if plan.OpenStages != nil && len(*plan.OpenStages) > 0 {
		candidates = *plan.OpenStages
	} else {
		filtered := make([]TrainingStage, 0, len(plan.Stages))
		for _, st := range plan.Stages {
			if !stageClosed(st.IsOpen) {
				filtered = append(filtered, st)
			}
		}
		candidates = filtered
	}
	out := make([]TrainingStage, 0, len(candidates))
	for _, st := range candidates {
		if st.Stage != "" && stageTimes(st) > 0 {
			out = append(out, st)
		}
	}
	return out
}

func normalizeTrainingSettings(value any) TrainingSettings {
	norm := TrainingSettings{}
	if ts, ok := value.(TrainingSettings); ok {
		maps.Copy(norm, ts)
	} else if r := jsval.Record(value); r != nil {
		maps.Copy(norm, r)
	}
	if notify, ok := norm["notify"].(bool); ok {
		if _, hasBool := norm["notifyOnComplete"].(bool); !hasBool {
			norm["notifyOnComplete"] = notify
		}
	}
	delete(norm, "notify")
	res := TrainingSettings{"autoSwitch": true, "notifyOnComplete": true, "useMedicine": float64(0), "useStone": float64(0)}
	maps.Copy(res, norm)
	return res
}

func stageClosed(v any) bool {
	switch info := v.(type) {
	case bool:
		return !info
	case StageOpenInfo:
		return !info.IsOpen
	case *StageOpenInfo:
		return info != nil && !info.IsOpen
	case map[string]any:
		if b, ok := info["isOpen"].(bool); ok {
			return !b
		}
	}
	return false
}
func stageTimes(s TrainingStage) float64 {
	if s.TotalTimes != nil {
		return *s.TotalTimes
	}
	return derefFloat(s.Times)
}
func normalizeID(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if v == nil {
		return ""
	}
	return jsval.StringOrNullish(v)
}
func numberOr(v any, fb float64) float64 {
	if n, ok := jsval.FiniteNumber(v); ok {
		return n
	}
	return fb
}
func optFloat(v any) *float64 {
	if n, ok := jsval.FiniteNumber(v); ok {
		return &n
	}
	return nil
}
func truthyOrZero(v any) any {
	if jsval.Truthy(v) {
		return v
	}
	return float64(0)
}
func derefFloat(p *float64) float64 {
	if p != nil {
		return *p
	}
	return 0
}
func derefStr(p *string) string {
	if p != nil {
		return *p
	}
	return ""
}
func dataProf(d *operatorMaterialData) string {
	if d != nil {
		return derefStr(d.Profession)
	}
	return ""
}
func condStr(cond bool, s string) string {
	if cond {
		return s
	}
	return ""
}
func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}
func firstErr(errs ...error) error {
	for _, e := range errs {
		if e != nil {
			return e
		}
	}
	return nil
}
