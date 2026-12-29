package mastery

import (
	"fmt"
	"log/slog"
	"maps"
	"math"
	"net/http"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	queueSchemaVersion        = 1
	masteryTrainingStaleAfter = 36 * time.Hour
)

var (
	defaultQueueSettings = QueueSettings{ProbeIntervalMinutes: 60, OnItemBlocked: "skip", AutoStartGame: true, AutoCloseGame: true, NotifyOnComplete: true, NotifyOnBlocked: true, AutoFarmMaterials: true}
	actionPhases         = map[string]bool{PhaseQueued: true, PhaseTraining: true, PhaseStarting: true, PhaseRunning: true, PhaseVerifying: true}
	executingPhases      = map[string]bool{PhaseStarting: true, PhaseRunning: true, PhaseVerifying: true}
	pendingPhases        = map[string]bool{PhaseQueued: true, PhaseStarting: true, PhaseRunning: true, PhaseTraining: true, PhaseVerifying: true}
	blockedMessages      = map[string]string{
		"ResourceInsufficient": "专精材料不足，且无法从仓库继续合成",
		"FormulaLocked":        "缺少专精材料合成配方",
		"ChipNotCraftable":     "所需芯片无法通过加工站合成",
		"PrerequisiteNotMet":   "干员未精二或技能未达到 7 级",
		"OperatorNotFound":     "在游戏干员列表中未找到目标干员",
		"Unsupported":          "当前 MAA 版本不支持该专精操作",
	}
)

type QueueOptions struct {
	Paths  config.Paths
	Logger *slog.Logger
	Now    func() time.Time
}

type CampaignContext struct{ ClientType, ClientProfileID *string }
type AddItemInput struct {
	OperatorID                             string
	SkillIndex, TargetLevel, DeclaredLevel int
}
type AddItemsResult struct {
	Items []MasteryQueueItem `json:"items"`
	Added int                `json:"added"`
}
type ItemPatch struct {
	TargetLevel *int
	Enabled     *bool
}
type MarkStartingInput struct {
	StepTarget, Attempt int
	RunID               string
}
type TransientReset struct {
	Code, Message, RetryAt string
	Retryable              *bool
}

type QueueService struct {
	paths  config.Paths
	logger *slog.Logger
	now    func() time.Time
	mu     sync.Mutex
	state  *MasteryQueueData
	loaded bool
}

func NewQueueService(o QueueOptions) *QueueService {
	s := &QueueService{paths: o.Paths, logger: slog.Default(), now: func() time.Time { return time.Now().UTC() }}
	if o.Logger != nil {
		s.logger = o.Logger
	}
	if o.Now != nil {
		s.now = o.Now
	}
	return s
}

func (s *QueueService) QueuePath() string {
	return s.paths.UserConfigPath("operator-mastery-queue.json")
}
func (s *QueueService) nowISO() string { return formatISO(s.now()) }

func defaultQueueData(now string) *MasteryQueueData {
	return &MasteryQueueData{
		SchemaVersion: queueSchemaVersion,
		Campaign:      MasteryCampaign{Status: CampaignIdle, Settings: defaultQueueSettings, UpdatedAt: now},
		Items:         []MasteryQueueItem{}, UpdatedAt: now,
	}
}

func normalizeSettings(v any) QueueSettings {
	r := jsval.Record(v)
	st := defaultQueueSettings
	if iv, ok := integerValue(r["probeIntervalMinutes"]); ok && (iv == 120 || iv == 360) {
		st.ProbeIntervalMinutes = iv
	}
	if r["onItemBlocked"] == "pause" {
		st.OnItemBlocked = "pause"
	}
	st.AutoStartGame, st.AutoCloseGame = boolNotFalse(r["autoStartGame"]), boolNotFalse(r["autoCloseGame"])
	st.NotifyOnComplete, st.NotifyOnBlocked = boolNotFalse(r["notifyOnComplete"]), boolNotFalse(r["notifyOnBlocked"])
	st.AutoFarmMaterials = boolNotFalse(r["autoFarmMaterials"])
	return st
}

func (s *QueueService) normalizeItem(raw any) (MasteryQueueItem, bool) {
	r := jsval.Record(raw)
	opID, _ := r["operatorId"].(string)
	skIdx, skOK := integerValue(r["skillIndex"])
	tgtLvl, tgtOK := integerValue(r["targetLevel"])
	if opID == "" || !skOK || skIdx < 1 || skIdx > 3 || !tgtOK || tgtLvl < 1 || tgtLvl > 3 {
		return MasteryQueueItem{}, false
	}
	now := s.nowISO()
	confirmed, _ := integerValue(r["confirmedLevel"])
	declared := confirmed
	if v, ok := integerValue(r["declaredLevel"]); ok {
		declared = v
	}
	opName, hasName := r["operatorName"].(string)
	if !hasName {
		opName = opID
	}
	nameForMaa := nonEmptyStr(jsval.Text(r["nameForMaa"]), opName)
	strOr := func(k, fb string) string {
		if v, ok := r[k].(string); ok {
			return v
		}
		return fb
	}
	item := MasteryQueueItem{
		ID: fmt.Sprintf("%s:%d", opID, skIdx), OperatorID: opID, OperatorName: opName, NameForMaa: nameForMaa,
		Role: optStr(r, "role"), SkillIndex: skIdx, SkillID: optStr(r, "skillId"), SkillName: strOr("skillName", fmt.Sprintf("技能 %d", skIdx)),
		TargetLevel: tgtLvl, DeclaredLevel: min(max(declared, 0), 3), ConfirmedLevel: min(max(confirmed, 0), 3),
		LevelVerified: r["levelVerified"] == true, Phase: strOr("phase", PhaseQueued), Enabled: boolNotFalse(r["enabled"]),
		Order: int(numberOr(r["order"], 0)), VerifyCount: int(numberOr(r["verifyCount"], 0)),
		Attempts: int(numberOr(r["attempts"], 0)), ConsecutiveFailures: int(numberOr(r["consecutiveFailures"], 0)),
		ProbeBackoffIndex: int(numberOr(r["probeBackoffIndex"], 0)),
		LastErrorCode:     optStr(r, "lastErrorCode"), TrainingStartedAt: optStr(r, "trainingStartedAt"),
		NextProbeAt: optStr(r, "nextProbeAt"), ActiveRunID: optStr(r, "activeRunId"), LastRunID: optStr(r, "lastRunId"),
		AddedAt: strOr("addedAt", now), UpdatedAt: strOr("updatedAt", now), CompletedAt: optStr(r, "completedAt"), SkippedAt: optStr(r, "skippedAt"),
		SkipAutoFarmPreflight: r["skipAutoFarmPreflight"] == true,
	}
	if v, ok := integerValue(r["startedLevel"]); ok {
		item.StartedLevel = &v
	}
	if b := jsval.Record(r["blocked"]); b != nil {
		bStr := func(k, fb string) string {
			if v, ok := b[k].(string); ok {
				return v
			}
			return fb
		}
		item.Blocked = &MasteryBlocked{Code: bStr("code", "MASTERY_ITEM_BLOCKED"), Message: bStr("message", "专精目标受阻"), Detail: b["detail"], Retryable: boolNotFalse(b["retryable"]), At: bStr("at", now)}
	}
	if o := jsval.Record(r["lastOutcome"]); o != nil {
		item.LastOutcome = &MasteryItemOutcome{Result: optStr(o, "result"), ResultDetail: optStr(o, "resultDetail"), SkillMastery: flexNumbers(o["skillMastery"]), RunID: optStr(o, "runId"), At: optStr(o, "at"), LogCheckpointPresent: o["logCheckpointPresent"] == true}
	}
	if rec := jsval.Record(r["recovery"]); rec != nil {
		prev, det := PhaseQueued, now
		if v, ok := rec["previousPhase"].(string); ok {
			prev = v
		}
		if v, ok := rec["detectedAt"].(string); ok {
			det = v
		}
		item.Recovery = &MasteryRecovery{PreviousPhase: prev, PreviousRunID: optStr(rec, "previousRunId"), DetectedAt: det}
	}
	return item, true
}

func (s *QueueService) normalizeQueueData(raw any) *MasteryQueueData {
	r, now := jsval.Record(raw), s.nowISO()
	cr := jsval.Record(r["campaign"])
	status, cUpd, rUpd := CampaignIdle, now, now
	if v, ok := cr["status"].(string); ok {
		status = v
	}
	if v, ok := cr["updatedAt"].(string); ok {
		cUpd = v
	}
	if v, ok := r["updatedAt"].(string); ok {
		rUpd = v
	}
	items := []MasteryQueueItem{}
	for _, rawItem := range jsval.Array(r["items"]) {
		if it, ok := s.normalizeItem(rawItem); ok {
			items = append(items, it)
		}
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].Order < items[j].Order })
	return &MasteryQueueData{
		SchemaVersion: queueSchemaVersion,
		Campaign: MasteryCampaign{
			Status: status, ActiveItemID: optStr(cr, "activeItemId"), ActiveStepRunID: optStr(cr, "activeStepRunId"),
			Settings: normalizeSettings(cr["settings"]), ClientProfileID: optStr(cr, "clientProfileId"),
			ClientType: optStr(cr, "clientType"), StartedAt: optStr(cr, "startedAt"), PausedReason: optStr(cr, "pausedReason"), UpdatedAt: cUpd,
		},
		Items: items, UpdatedAt: rUpd,
	}
}

func cloneQueueData(data *MasteryQueueData) *MasteryQueueData {
	c := *data
	c.Items = make([]MasteryQueueItem, len(data.Items))
	for i, it := range data.Items {
		c.Items[i] = copyItem(it)
	}
	return &c
}

func (s *QueueService) loadLocked() (*MasteryQueueData, error) {
	if s.loaded {
		return s.state, nil
	}
	path := s.QueuePath()
	raw, err := jsonstore.Read(path, nil)
	if err != nil {
		return nil, apperrors.WithStatus("AGENT_MASTERY_QUEUE_CORRUPT", "专精队列读取失败："+err.Error(), http.StatusServiceUnavailable, false, map[string]any{"path": path})
	}
	if raw == nil {
		s.state = defaultQueueData(s.nowISO())
	} else {
		s.state = s.normalizeQueueData(raw)
	}
	s.loaded = true
	return s.state, nil
}

func (s *QueueService) saveLocked(data *MasteryQueueData) error {
	data.UpdatedAt = s.nowISO()
	data.Campaign.UpdatedAt = data.UpdatedAt
	if err := jsonstore.Write(s.QueuePath(), data, true); err != nil {
		return apperrors.WithStatus("AGENT_MASTERY_QUEUE_WRITE_FAILED", "专精队列写入失败："+err.Error(), http.StatusInternalServerError, true, map[string]any{"path": s.QueuePath()})
	}
	s.state = data
	return nil
}

func (s *QueueService) mutate(fn func(*MasteryQueueData) error) (*MasteryQueueData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	data = cloneQueueData(data)
	if err := fn(data); err != nil {
		return nil, err
	}
	if err := s.saveLocked(data); err != nil {
		return nil, err
	}
	return data, nil
}

func (s *QueueService) mutateItem(id string, fn func(*MasteryQueueData, *MasteryQueueItem) error) (MasteryQueueItem, error) {
	var out MasteryQueueItem
	_, err := s.mutate(func(data *MasteryQueueData) error {
		item := findItem(data, id)
		if item == nil {
			return itemNotFound(id)
		}
		if err := fn(data, item); err != nil {
			return err
		}
		out = copyItem(*item)
		return nil
	})
	return out, err
}

func findItem(data *MasteryQueueData, id string) *MasteryQueueItem {
	for i := range data.Items {
		if data.Items[i].ID == id {
			return &data.Items[i]
		}
	}
	return nil
}

func firstActionable(items []MasteryQueueItem, c *MasteryCampaign) *MasteryQueueItem {
	if c.ActiveItemID != nil {
		for i := range items {
			if items[i].ID == *c.ActiveItemID && actionPhases[items[i].Phase] {
				return &items[i]
			}
		}
	}
	var best *MasteryQueueItem
	for i := range items {
		it := &items[i]
		if it.Enabled && (it.Phase == PhaseQueued || it.Phase == PhaseTraining) && (best == nil || it.Order < best.Order) {
			best = it
		}
	}
	return best
}

func statusFor(data *MasteryQueueData) MasteryQueueStatus {
	counts := MasteryQueueCounts{Total: len(data.Items)}
	for _, it := range data.Items {
		switch it.Phase {
		case PhaseQueued, PhaseStarting, PhaseRunning, PhaseVerifying:
			counts.Queued++
		case PhaseTraining:
			counts.Training++
		case PhaseBlocked:
			counts.Blocked++
		case PhaseCompleted:
			counts.Completed++
		}
	}
	st := MasteryQueueStatus{Campaign: data.Campaign, Items: slices.Clone(data.Items), Counts: counts}
	if data.Campaign.ActiveItemID != nil {
		if a := findItem(data, *data.Campaign.ActiveItemID); a != nil {
			cp := copyItem(*a)
			st.ActiveItem = &cp
		}
	}
	if n := firstActionable(data.Items, &data.Campaign); n != nil {
		cp := copyItem(*n)
		st.NextActionableItem = &cp
	}
	return st
}

func (s *QueueService) resetInterruptedLocked(data *MasteryQueueData) {
	now := s.nowISO()
	for i := range data.Items {
		if data.Items[i].Phase == PhaseInterrupted {
			it := &data.Items[i]
			nextPhase := PhaseQueued
			if it.TrainingStartedAt != nil {
				nextPhase = PhaseTraining
			}
			it.Phase, it.Recovery, it.Blocked, it.NextProbeAt, it.ActiveRunID, it.UpdatedAt = nextPhase, nil, nil, nil, nil, now
		}
	}
}

func (s *QueueService) resetBlockedAndFailedLocked(data *MasteryQueueData) {
	now := s.nowISO()
	for i := range data.Items {
		it := &data.Items[i]
		if !it.Enabled {
			continue
		}
		if it.Phase == PhaseBlocked || it.Phase == PhaseFailed {
			it.Phase, it.Recovery, it.Blocked, it.NextProbeAt, it.ActiveRunID = PhaseQueued, nil, nil, nil, nil
			it.ConsecutiveFailures, it.LastErrorCode, it.StartedLevel, it.TrainingStartedAt, it.UpdatedAt = 0, nil, nil, nil, now
		}
	}
}

func (s *QueueService) autoStartCampaignLocked(data *MasteryQueueData) bool {
	switch data.Campaign.Status {
	case CampaignIdle, CampaignCompleted, CampaignInterrupted:
	case CampaignBlocked:
		if data.Campaign.Settings.OnItemBlocked != "skip" {
			return false
		}
	default:
		return false
	}
	s.resetInterruptedLocked(data)
	a := firstActionable(data.Items, &data.Campaign)
	if a == nil {
		return false
	}
	data.Campaign.Status = CampaignRunning
	data.Campaign.ActiveItemID = &a.ID
	data.Campaign.ActiveStepRunID = nil
	data.Campaign.PausedReason = nil
	if data.Campaign.StartedAt == nil {
		now := s.nowISO()
		data.Campaign.StartedAt = &now
	}
	return true
}

func (s *QueueService) Status() (MasteryQueueStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	return statusFor(data), nil
}

func (s *QueueService) GetItem(id string) (*MasteryQueueItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	if it := findItem(data, id); it != nil {
		cp := copyItem(*it)
		return &cp, nil
	}
	return nil, nil
}

func (s *QueueService) Settings() (QueueSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return QueueSettings{}, err
	}
	return data.Campaign.Settings, nil
}

func (s *QueueService) AddItems(inputs []AddItemInput, dataService *DataService, ctx CampaignContext) (AddItemsResult, error) {
	if len(inputs) == 0 {
		return AddItemsResult{}, apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "至少需要一个专精目标", http.StatusBadRequest, false, nil)
	}
	if len(inputs) > 30 {
		return AddItemsResult{}, apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "一次最多添加 30 个专精目标", http.StatusBadRequest, false, nil)
	}
	if dataService == nil {
		return AddItemsResult{}, apperrors.WithStatus("AGENT_MASTERY_DATA_UNAVAILABLE", "专精数据服务不可用", http.StatusServiceUnavailable, true, nil)
	}
	var created []MasteryQueueItem
	_, err := s.mutate(func(data *MasteryQueueData) error {
		existing := make(map[string]bool, len(data.Items))
		nextOrder := 1
		for _, it := range data.Items {
			existing[it.ID] = true
			nextOrder = max(nextOrder, it.Order+1)
		}
		pending := make([]MasteryQueueItem, 0, len(inputs))
		detailCache := make(map[string]MasteryOperatorDetail, len(inputs))
		for _, in := range inputs {
			opID := strings.TrimSpace(in.OperatorID)
			if opID == "" || in.SkillIndex < 1 || in.SkillIndex > 3 {
				return apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "干员或技能槽无效", http.StatusBadRequest, false, map[string]any{"operatorId": opID, "skillIndex": in.SkillIndex})
			}
			if in.TargetLevel < 1 || in.TargetLevel > 3 {
				return apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "目标专精等级必须是 M1-M3", http.StatusBadRequest, false, map[string]any{"targetLevel": in.TargetLevel})
			}
			if in.DeclaredLevel < 0 || in.DeclaredLevel > 2 || in.TargetLevel <= in.DeclaredLevel {
				return apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "目标等级必须高于当前专精等级", http.StatusBadRequest, false, map[string]any{"declaredLevel": in.DeclaredLevel, "targetLevel": in.TargetLevel})
			}
			id := fmt.Sprintf("%s:%d", opID, in.SkillIndex)
			if existing[id] {
				return apperrors.WithStatus("AGENT_MASTERY_DUPLICATE", "该干员技能已经在专精队列中", http.StatusConflict, false, map[string]any{"id": id})
			}
			ck := fmt.Sprintf("%s:%d", opID, in.DeclaredLevel)
			detail, ok := detailCache[ck]
			if !ok {
				var derr error
				if detail, derr = dataService.GetOperatorDetail(opID, OperatorDetailOptions{ClientType: derefString(ctx.ClientType), DeclaredLevel: in.DeclaredLevel}); derr != nil {
					return derr
				}
				detailCache[ck] = detail
			}
			if !detail.Owned || !detail.OwnedStateKnown || detail.CurrentElite < 2 {
				return apperrors.WithStatus("AGENT_MASTERY_OPERATOR_NOT_ELIGIBLE", "该干员未拥有、状态未识别或尚未精二", 422, false, map[string]any{"operatorId": opID, "owned": detail.Owned, "ownedStateKnown": detail.OwnedStateKnown, "currentElite": detail.CurrentElite})
			}
			skIdx := slices.IndexFunc(detail.Skills, func(sk MasterySkillDetail) bool { return sk.Index == float64(in.SkillIndex) })
			if skIdx < 0 {
				return apperrors.WithStatus("AGENT_MASTERY_SKILL_NOT_FOUND", "该干员没有对应的技能槽", http.StatusNotFound, false, map[string]any{"operatorId": opID, "skillIndex": in.SkillIndex})
			}
			skill := detail.Skills[skIdx]
			if !slices.ContainsFunc(skill.Mastery, func(l MasteryLevel) bool { return l.Level == float64(in.TargetLevel) }) {
				return apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "该技能没有对应的专精等级数据", http.StatusBadRequest, false, map[string]any{"operatorId": opID, "skillIndex": in.SkillIndex, "targetLevel": in.TargetLevel})
			}
			now, skID := s.nowISO(), skill.SkillID
			pending = append(pending, MasteryQueueItem{
				ID: id, OperatorID: opID, OperatorName: detail.Name, NameForMaa: nonEmptyStr(detail.NameForMaa, detail.Name, opID),
				Role: detail.Role, SkillIndex: in.SkillIndex, SkillID: &skID, SkillName: skill.Name,
				TargetLevel: in.TargetLevel, DeclaredLevel: in.DeclaredLevel, ConfirmedLevel: in.DeclaredLevel,
				Phase: PhaseQueued, Enabled: true, Order: nextOrder, AddedAt: now, UpdatedAt: now,
			})
			nextOrder++
			existing[id] = true
		}
		data.Items = append(data.Items, pending...)
		created = make([]MasteryQueueItem, len(pending))
		for i, it := range pending {
			created[i] = copyItem(it)
		}
		applyCampaignContext(&data.Campaign, ctx)
		s.autoStartCampaignLocked(data)
		return nil
	})
	if err != nil {
		return AddItemsResult{}, err
	}
	return AddItemsResult{Items: created, Added: len(created)}, nil
}

func (s *QueueService) UpdateItem(id string, patch ItemPatch) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		if executingPhases[item.Phase] {
			return apperrors.WithStatus("AGENT_MASTERY_STATE_INVALID", "当前目标正在执行，暂时不能修改", http.StatusConflict, true, map[string]any{"id": id, "phase": item.Phase})
		}
		if patch.TargetLevel != nil {
			tl := *patch.TargetLevel
			if tl < 1 || tl > 3 {
				return apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "目标专精等级必须是 M1-M3", http.StatusBadRequest, false, map[string]any{"id": id, "targetLevel": tl})
			}
			if tl <= item.ConfirmedLevel {
				return apperrors.WithStatus("AGENT_MASTERY_TARGET_INVALID", "目标等级必须高于已确认等级", http.StatusBadRequest, false, map[string]any{"id": id, "confirmedLevel": item.ConfirmedLevel, "targetLevel": tl})
			}
			item.TargetLevel = tl
			if item.Phase == PhaseCompleted {
				item.Phase, item.CompletedAt, item.SkippedAt = PhaseQueued, nil, nil
			}
		}
		if patch.Enabled != nil {
			item.Enabled = *patch.Enabled
		}
		item.UpdatedAt = s.nowISO()
		return nil
	})
}

func (s *QueueService) RemoveItem(id string) error {
	_, err := s.mutate(func(data *MasteryQueueData) error {
		item := findItem(data, id)
		if item == nil {
			return itemNotFound(id)
		}
		if executingPhases[item.Phase] {
			return apperrors.WithStatus("AGENT_MASTERY_STATE_INVALID", "当前目标正在执行，请先暂停或停止队列", http.StatusConflict, true, map[string]any{"id": id, "phase": item.Phase})
		}
		data.Items = slices.DeleteFunc(data.Items, func(it MasteryQueueItem) bool { return it.ID == id })
		if data.Campaign.ActiveItemID != nil && *data.Campaign.ActiveItemID == id {
			data.Campaign.ActiveItemID, data.Campaign.ActiveStepRunID = nil, nil
		}
		return nil
	})
	return err
}

func (s *QueueService) Reorder(order []string) ([]MasteryQueueItem, error) {
	data, err := s.mutate(func(data *MasteryQueueData) error {
		known, seen := make(map[string]bool, len(data.Items)), make(map[string]bool, len(order))
		for _, it := range data.Items {
			known[it.ID] = true
		}
		if len(order) != len(data.Items) {
			return apperrors.WithStatus("AGENT_MASTERY_ORDER_INVALID", "排序列表必须包含队列中的全部目标且不能重复", http.StatusBadRequest, false, nil)
		}
		orderMap := make(map[string]int, len(order))
		for i, id := range order {
			if seen[id] {
				return apperrors.WithStatus("AGENT_MASTERY_ORDER_INVALID", "排序列表必须包含队列中的全部目标且不能重复", http.StatusBadRequest, false, nil)
			}
			if !known[id] {
				return apperrors.WithStatus("AGENT_MASTERY_ORDER_INVALID", "排序列表包含未知目标："+id, http.StatusBadRequest, false, map[string]any{"id": id})
			}
			seen[id], orderMap[id] = true, i+1
		}
		if data.Campaign.ActiveItemID != nil {
			if a := findItem(data, *data.Campaign.ActiveItemID); a != nil && (executingPhases[a.Phase] || a.Phase == PhaseTraining) {
				return apperrors.WithStatus("AGENT_MASTERY_STATE_INVALID", "活动目标运行中不能调整顺序", http.StatusConflict, false, map[string]any{"activeId": a.ID})
			}
		}
		now := s.nowISO()
		for i := range data.Items {
			data.Items[i].Order, data.Items[i].UpdatedAt = orderMap[data.Items[i].ID], now
		}
		sort.SliceStable(data.Items, func(i, j int) bool { return data.Items[i].Order < data.Items[j].Order })
		return nil
	})
	if err != nil {
		return nil, err
	}
	return slices.Clone(data.Items), nil
}

func (s *QueueService) UpdateSettings(patch map[string]any) (QueueSettings, error) {
	data, err := s.mutate(func(data *MasteryQueueData) error {
		cur := data.Campaign.Settings
		merged := map[string]any{
			"probeIntervalMinutes": cur.ProbeIntervalMinutes, "onItemBlocked": cur.OnItemBlocked,
			"autoStartGame": cur.AutoStartGame, "autoCloseGame": cur.AutoCloseGame,
			"notifyOnComplete": cur.NotifyOnComplete, "notifyOnBlocked": cur.NotifyOnBlocked,
			"autoFarmMaterials": cur.AutoFarmMaterials,
		}
		maps.Copy(merged, patch)
		data.Campaign.Settings = normalizeSettings(merged)
		return nil
	})
	if err != nil {
		return QueueSettings{}, err
	}
	return data.Campaign.Settings, nil
}

func (s *QueueService) StartCampaign(ctx CampaignContext) (MasteryQueueStatus, error) {
	var actionable MasteryQueueItem
	data, err := s.mutate(func(data *MasteryQueueData) error {
		s.resetInterruptedLocked(data)
		a := firstActionable(data.Items, &data.Campaign)
		if a == nil {
			s.resetBlockedAndFailedLocked(data)
			a = firstActionable(data.Items, &data.Campaign)
		}
		if a == nil {
			return apperrors.WithStatus("AGENT_MASTERY_QUEUE_EMPTY", "没有可执行的专精目标", http.StatusConflict, false, nil)
		}
		data.Campaign.Status, data.Campaign.ActiveItemID, data.Campaign.ActiveStepRunID, data.Campaign.PausedReason = CampaignRunning, &a.ID, nil, nil
		if data.Campaign.StartedAt == nil {
			now := s.nowISO()
			data.Campaign.StartedAt = &now
		}
		applyCampaignContext(&data.Campaign, ctx)
		actionable = copyItem(*a)
		return nil
	})
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	st := statusFor(data)
	a1, a2 := copyItem(actionable), copyItem(actionable)
	st.ActiveItem, st.NextActionableItem = &a1, &a2
	return st, nil
}

func (s *QueueService) PauseCampaign(reason *string) (MasteryQueueStatus, error) {
	data, err := s.mutate(func(data *MasteryQueueData) error {
		if data.Campaign.Status == CampaignRunning {
			data.Campaign.Status = CampaignPaused
			msg := nonEmptyStr(derefString(reason), "用户暂停")
			data.Campaign.PausedReason = &msg
		}
		return nil
	})
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	return statusFor(data), nil
}

func (s *QueueService) ResumeCampaign() (MasteryQueueStatus, error) {
	data, err := s.mutate(func(data *MasteryQueueData) error {
		switch data.Campaign.Status {
		case CampaignPaused, CampaignBlocked, CampaignInterrupted, CampaignIdle:
			wasBlocked := data.Campaign.Status == CampaignBlocked
			s.resetInterruptedLocked(data)
			if wasBlocked {
				s.resetBlockedAndFailedLocked(data)
			}
			a := firstActionable(data.Items, &data.Campaign)
			if a == nil {
				s.resetBlockedAndFailedLocked(data)
				a = firstActionable(data.Items, &data.Campaign)
			}
			if a == nil {
				return apperrors.WithStatus("AGENT_MASTERY_QUEUE_EMPTY", "没有可执行的专精目标", http.StatusConflict, false, nil)
			}
			data.Campaign.Status, data.Campaign.ActiveItemID, data.Campaign.ActiveStepRunID, data.Campaign.PausedReason = CampaignRunning, &a.ID, nil, nil
			if data.Campaign.StartedAt == nil {
				now := s.nowISO()
				data.Campaign.StartedAt = &now
			}
		}
		return nil
	})
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	return statusFor(data), nil
}

func (s *QueueService) MarkStopping() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil || data.Campaign.Status != CampaignRunning {
		return err
	}
	data = cloneQueueData(data)
	data.Campaign.Status = CampaignStopping
	return s.saveLocked(data)
}

func (s *QueueService) StopCampaign() (MasteryQueueStatus, error) {
	data, err := s.mutate(func(data *MasteryQueueData) error {
		var active *MasteryQueueItem
		if data.Campaign.ActiveItemID != nil {
			active = findItem(data, *data.Campaign.ActiveItemID)
		}
		data.Campaign.Status, data.Campaign.ActiveItemID, data.Campaign.ActiveStepRunID, data.Campaign.PausedReason = CampaignIdle, nil, nil, nil
		if active != nil && executingPhases[active.Phase] {
			now := s.nowISO()
			active.Recovery = &MasteryRecovery{PreviousPhase: active.Phase, PreviousRunID: active.ActiveRunID, DetectedAt: now}
			active.Phase, active.ActiveRunID, active.UpdatedAt = PhaseInterrupted, nil, now
		}
		return nil
	})
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	return statusFor(data), nil
}

func (s *QueueService) MarkItemStarting(id string, in MarkStartingInput) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(data *MasteryQueueData, item *MasteryQueueItem) error {
		rid := in.RunID
		item.Phase, item.ActiveRunID, item.LastRunID, item.Attempts, item.UpdatedAt = PhaseStarting, &rid, &rid, in.Attempt, s.nowISO()
		data.Campaign.ActiveItemID, data.Campaign.ActiveStepRunID = &item.ID, &rid
		return nil
	})
}

func (s *QueueService) MarkItemStepRunning(id, runID string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(data *MasteryQueueData, item *MasteryQueueItem) error {
		if item.Phase == PhaseStarting {
			item.Phase = PhaseRunning
		}
		rid := runID
		item.ActiveRunID, item.UpdatedAt, data.Campaign.ActiveStepRunID = &rid, s.nowISO(), &rid
		return nil
	})
}

func (s *QueueService) ApplyStepOutcome(id string, outcome StepOutcome, settings QueueSettings) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(data *MasteryQueueData, item *MasteryQueueItem) error {
		now, detail := s.nowISO(), outcome.ResultDetail
		stepTarget := item.ConfirmedLevel + 1
		if item.StartedLevel != nil {
			stepTarget = *item.StartedLevel
		}
		reported := 0
		if sm := outcome.SkillMastery; item.SkillIndex-1 >= 0 && item.SkillIndex-1 < len(sm) {
			if p := sm[item.SkillIndex-1]; p != nil && *p == math.Trunc(*p) {
				reported = int(*p)
			}
		}
		lo := &MasteryItemOutcome{Result: outcome.Result, SkillMastery: outcome.SkillMastery, RunID: outcome.RunID, At: &now, LogCheckpointPresent: outcome.LogCheckpointPresent}
		if detail != "" {
			lo.ResultDetail = &detail
		}
		item.LastOutcome, item.ActiveRunID, item.SkipAutoFarmPreflight, data.Campaign.ActiveStepRunID = lo, nil, false, nil
		probeAfter := func(d time.Duration) *string {
			t := formatISO(s.now().Add(d))
			return &t
		}
		probeDur := time.Duration(settings.ProbeIntervalMinutes) * time.Minute

		switch detail {
		case "AlreadySatisfied":
			sat := stepTarget
			if reported > 0 {
				sat = max(stepTarget, reported)
			}
			item.ConfirmedLevel = max(item.ConfirmedLevel, sat)
			item.LevelVerified, item.VerifyCount, item.LastErrorCode, item.Blocked = true, item.VerifyCount+1, nil, nil
			if item.ConfirmedLevel >= item.TargetLevel {
				item.Phase, item.CompletedAt, item.NextProbeAt = PhaseCompleted, &now, nil
			} else {
				item.Phase, item.StartedLevel, item.NextProbeAt = PhaseQueued, nil, nil
			}
		case "Completed", "PrerequisiteTraining":
			started := stepTarget
			if reported > 0 {
				started = reported
			}
			item.StartedLevel = &started
			item.ConfirmedLevel = max(0, min(item.ConfirmedLevel, started-1))
			item.LevelVerified = item.ConfirmedLevel > 0
			item.Phase, item.TrainingStartedAt, item.NextProbeAt = PhaseTraining, &now, probeAfter(probeDur)
			item.LastErrorCode, item.Blocked, item.ConsecutiveFailures = nil, nil, 0
		case "TrainingRoomBusy":
			if item.TrainingStartedAt != nil {
				if t, ok := parseTimestamp(*item.TrainingStartedAt); ok && s.now().Sub(t) > masteryTrainingStaleAfter {
					item.Phase, item.NextProbeAt = PhaseFailed, nil
					item.Blocked = &MasteryBlocked{Code: "AGENT_MASTERY_TRAINING_STALE", Message: "训练时间超过预期，请复核游戏内训练状态", Retryable: true, At: now}
					item.LastErrorCode = &item.Blocked.Code
					break
				}
				item.Phase, item.NextProbeAt, item.Blocked, item.LastErrorCode, item.ConsecutiveFailures = PhaseTraining, probeAfter(probeDur), nil, nil, 0
			} else {
				item.ConsecutiveFailures++
				item.Blocked = &MasteryBlocked{Code: "AGENT_MASTERY_TRAINING_ROOM_BUSY", Message: "训练室被其他训练占用，稍后自动重试", Retryable: true, At: now}
				if item.ConsecutiveFailures >= 3 {
					item.Phase, item.NextProbeAt, item.Blocked.Message = PhaseBlocked, nil, "训练室持续被其他训练占用"
				} else {
					item.Phase, item.NextProbeAt = PhaseQueued, probeAfter(30*time.Minute)
				}
			}
		case "ResourceInsufficient", "FormulaLocked", "ChipNotCraftable", "PrerequisiteNotMet", "Unsupported", "OperatorNotFound":
			code := "AGENT_MASTERY_" + upperSnake(detail)
			msg := blockedMessages[detail]
			if msg == "" {
				msg = "专精步骤受阻"
			}
			item.Phase, item.LastErrorCode, item.NextProbeAt = PhaseBlocked, &code, nil
			item.Blocked = &MasteryBlocked{Code: code, Message: msg, Retryable: detail != "Unsupported", At: now}
		case "RecognitionFailed", "Interrupt", "Unknown", "":
			item.ConsecutiveFailures++
			code := "AGENT_MASTERY_UNKNOWN_RESULT"
			if detail != "" {
				code = "AGENT_MASTERY_" + upperSnake(detail)
			}
			item.LastErrorCode = &code
			if item.ConsecutiveFailures >= 2 {
				msg := nonEmptyStr(derefString(outcome.Message), "专精结果无法确认，需要人工复核")
				item.Phase, item.NextProbeAt = PhaseFailed, nil
				item.Blocked = &MasteryBlocked{Code: code, Message: msg, Retryable: true, At: now}
				if settings.OnItemBlocked == "pause" || firstActionable(data.Items, &data.Campaign) == nil {
					data.Campaign.Status, data.Campaign.PausedReason = CampaignBlocked, &msg
				}
			} else {
				item.Phase = PhaseQueued
				if item.TrainingStartedAt != nil {
					item.Phase = PhaseTraining
				}
				item.NextProbeAt = probeAfter(5 * time.Minute)
			}
		default:
			item.Phase, item.NextProbeAt = PhaseTraining, probeAfter(probeDur)
		}
		item.UpdatedAt = now
		return nil
	})
}

func (s *QueueService) MarkCampaignBlocked(reason string) error {
	_, err := s.mutate(func(data *MasteryQueueData) error {
		data.Campaign.Status, data.Campaign.PausedReason = CampaignBlocked, &reason
		return nil
	})
	return err
}

func (s *QueueService) ResetItemAfterTransientError(id string, in TransientReset) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(data *MasteryQueueData, item *MasteryQueueItem) error {
		now, code, retryable := s.nowISO(), in.Code, in.Retryable == nil || *in.Retryable
		item.ActiveRunID, item.LastErrorCode, item.NextProbeAt, item.UpdatedAt = nil, &code, &in.RetryAt, now
		item.ConsecutiveFailures++
		item.Phase = PhaseQueued
		if item.TrainingStartedAt != nil {
			item.Phase = PhaseTraining
		}
		item.Blocked = &MasteryBlocked{Code: code, Message: in.Message, Retryable: retryable, At: now}
		data.Campaign.ActiveStepRunID = nil
		return nil
	})
}

func (s *QueueService) ScheduleProbe(id string, next time.Time) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		iso := formatISO(next)
		item.NextProbeAt, item.UpdatedAt = &iso, s.nowISO()
		if item.Phase == PhaseTraining || (item.Phase == PhaseQueued && item.Blocked != nil && item.Blocked.Code == "AGENT_MASTERY_TRAINING_ROOM_BUSY") {
			item.Blocked = nil
		}
		return nil
	})
}

// SyncFromSkillMastery monotonically reconciles queued/training/blocked items
// with live skill mastery levels (e.g. from Skland), completing items that have
// already reached TargetLevel in-game without launching MAA.
func (s *QueueService) SyncFromSkillMastery(levels map[string]map[string]int) ([]MasteryQueueItem, int, error) {
	if len(levels) == 0 {
		return nil, 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return nil, 0, err
	}
	next := cloneQueueData(data)
	now := s.nowISO()
	var completed []MasteryQueueItem
	updatedCount := 0
	for i := range next.Items {
		it := &next.Items[i]
		if executingPhases[it.Phase] || it.Phase == PhaseCompleted || it.Phase == PhaseSkipped {
			continue
		}
		if it.SkillID == nil || *it.SkillID == "" {
			continue
		}
		opSkills := levels[it.OperatorID]
		if len(opSkills) == 0 {
			continue
		}
		live, ok := opSkills[*it.SkillID]
		if !ok {
			continue
		}
		live = min(max(live, 0), 3)
		if live <= it.ConfirmedLevel {
			continue
		}
		it.ConfirmedLevel = live
		it.LevelVerified = true
		it.UpdatedAt = now
		updatedCount++
		if it.ConfirmedLevel >= it.TargetLevel {
			it.Phase = PhaseCompleted
			it.CompletedAt = &now
			it.NextProbeAt = nil
			it.Blocked = nil
			it.LastErrorCode = nil
			it.StartedLevel = nil
			it.TrainingStartedAt = nil
			it.ConsecutiveFailures = 0
			completed = append(completed, copyItem(*it))
		} else if it.Phase == PhaseTraining && it.StartedLevel != nil && it.ConfirmedLevel >= *it.StartedLevel {
			// The current training step finished in-game; advance straight to queuing the next step.
			it.Phase = PhaseQueued
			it.StartedLevel = nil
			it.TrainingStartedAt = nil
			it.NextProbeAt = nil
			it.Blocked = nil
			it.ConsecutiveFailures = 0
		}
	}
	if updatedCount == 0 {
		return nil, 0, nil
	}
	if err := s.saveLocked(next); err != nil {
		return nil, 0, err
	}
	return completed, updatedCount, nil
}

// RecoverTrainingRoomBusy unblocks items that were blocked strictly due to a
// busy training room and resumes a blocked campaign when actionable work exists.
func (s *QueueService) RecoverTrainingRoomBusy() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return 0, err
	}
	next := cloneQueueData(data)
	now := s.nowISO()
	recovered := 0
	for i := range next.Items {
		it := &next.Items[i]
		if !it.Enabled || it.Phase != PhaseBlocked || it.Blocked == nil || it.Blocked.Code != "AGENT_MASTERY_TRAINING_ROOM_BUSY" {
			continue
		}
		it.Phase = PhaseQueued
		it.Blocked = nil
		it.LastErrorCode = nil
		it.NextProbeAt = nil
		it.ConsecutiveFailures = 0
		it.UpdatedAt = now
		recovered++
	}
	if recovered == 0 {
		return 0, nil
	}
	if next.Campaign.Status == CampaignBlocked {
		if a := firstActionable(next.Items, &next.Campaign); a != nil {
			next.Campaign.Status = CampaignRunning
			next.Campaign.ActiveItemID = &a.ID
			next.Campaign.ActiveStepRunID = nil
			next.Campaign.PausedReason = nil
		}
	}
	if err := s.saveLocked(next); err != nil {
		return 0, err
	}
	return recovered, nil
}

// ParkForAutoFarm parks a queued item when depot materials for the next mastery
// step are insufficient and auto-farming has queued the farming stages.
func (s *QueueService) ParkForAutoFarm(id, depotTimestamp, message string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		now := s.nowISO()
		code := "AGENT_MASTERY_RESOURCE_INSUFFICIENT"
		item.Phase = PhaseBlocked
		item.NextProbeAt = nil
		item.LastErrorCode = &code
		item.Blocked = &MasteryBlocked{
			Code:      code,
			Message:   nonEmptyStr(message, "专精材料不足，已自动加入每日作战刷取，集齐后将自动继续"),
			Detail:    map[string]any{"source": "auto_farm", "depotTimestamp": depotTimestamp},
			Retryable: true,
			At:        now,
		}
		item.UpdatedAt = now
		return nil
	})
}

// AnnotateResourceBlocked attaches depot timestamp metadata to an item that was
// blocked by MAA due to insufficient materials so auto-recovery only triggers
// after a fresher depot snapshot arrives (preventing retry loops).
func (s *QueueService) AnnotateResourceBlocked(id, depotTimestamp, message string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		if item.Blocked == nil || item.Blocked.Code != "AGENT_MASTERY_RESOURCE_INSUFFICIENT" {
			return nil
		}
		item.Blocked.Detail = map[string]any{"source": "maa", "depotTimestamp": depotTimestamp}
		if strings.TrimSpace(message) != "" {
			item.Blocked.Message = message
		}
		item.UpdatedAt = s.nowISO()
		return nil
	})
}

// RecoverResourceInsufficient unblocks items that were waiting on materials once
// shouldRecover confirms depot materials are satisfied, and resumes a blocked
// campaign automatically.
func (s *QueueService) RecoverResourceInsufficient(shouldRecover func(MasteryQueueItem) bool) (int, error) {
	if shouldRecover == nil {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return 0, err
	}
	next := cloneQueueData(data)
	now := s.nowISO()
	recovered := 0
	for i := range next.Items {
		it := &next.Items[i]
		if !it.Enabled || it.Phase != PhaseBlocked || it.Blocked == nil || it.Blocked.Code != "AGENT_MASTERY_RESOURCE_INSUFFICIENT" {
			continue
		}
		if !shouldRecover(*it) {
			continue
		}
		it.Phase = PhaseQueued
		it.Blocked = nil
		it.LastErrorCode = nil
		it.NextProbeAt = nil
		it.ConsecutiveFailures = 0
		it.SkipAutoFarmPreflight = false
		it.UpdatedAt = now
		recovered++
	}
	if recovered == 0 {
		return 0, nil
	}
	if next.Campaign.Status == CampaignBlocked {
		if a := firstActionable(next.Items, &next.Campaign); a != nil {
			next.Campaign.Status = CampaignRunning
			next.Campaign.ActiveItemID = &a.ID
			next.Campaign.ActiveStepRunID = nil
			next.Campaign.PausedReason = nil
		}
	}
	if err := s.saveLocked(next); err != nil {
		return 0, err
	}
	return recovered, nil
}

func formatBaseStationedMessage(facility string) string {
	if fac := strings.TrimSpace(facility); fac != "" {
		return "目标干员正在基建（" + fac + "）值班，MAA 训练室选人会被设施标签遮挡；换班离开基建后将自动恢复"
	}
	return "目标干员正在基建值班，MAA 训练室选人会被设施标签遮挡；换班离开基建后将自动恢复"
}

// ParkForBaseStationed parks a queued item when Skland reports the target
// operator is currently stationed in a base facility (other than the training
// room trainee slot), where MAA's training-room picker OCR is obscured by the
// facility banner. The item auto-recovers once the operator leaves the base.
func (s *QueueService) ParkForBaseStationed(id, facility string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		now := s.nowISO()
		code := "AGENT_MASTERY_BASE_STATIONED"
		item.Phase = PhaseBlocked
		item.NextProbeAt = nil
		item.LastErrorCode = &code
		item.Blocked = &MasteryBlocked{
			Code:      code,
			Message:   formatBaseStationedMessage(facility),
			Detail:    map[string]any{"source": "skland_building", "wasStationed": true, "facility": strings.TrimSpace(facility)},
			Retryable: true,
			At:        now,
		}
		item.UpdatedAt = now
		return nil
	})
}

// AnnotateBaseStationed marks an OperatorNotFound/RecognitionFailed item with
// the base facility observed via Skland so it can automatically recover once
// the operator rotates out of the base.
func (s *QueueService) AnnotateBaseStationed(id, facility string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		if item.Blocked == nil {
			return nil
		}
		if item.Blocked.Code != "AGENT_MASTERY_OPERATOR_NOT_FOUND" && item.Blocked.Code != "AGENT_MASTERY_RECOGNITION_FAILED" {
			return nil
		}
		detail := jsval.Record(item.Blocked.Detail)
		if detail == nil {
			detail = map[string]any{}
		}
		detail["source"] = "skland_building"
		detail["wasStationed"] = true
		if fac := strings.TrimSpace(facility); fac != "" {
			detail["facility"] = fac
		}
		item.Blocked.Detail = detail
		item.Blocked.Message = formatBaseStationedMessage(facility)
		item.UpdatedAt = s.nowISO()
		return nil
	})
}

// RecoverBaseStationed reconciles base-stationed mastery items against fresh
// Skland building state:
//   - Items parked with AGENT_MASTERY_BASE_STATIONED auto-recover once the
//     operator leaves the base.
//   - Items blocked/failed with AGENT_MASTERY_OPERATOR_NOT_FOUND or
//     AGENT_MASTERY_RECOGNITION_FAILED have wasStationed stamped if Skland
//     currently sees them in a base room, and auto-recover once they leave
//     (preventing infinite retry loops for operators that fail while idle).
func (s *QueueService) RecoverBaseStationed(isStationed func(operatorID string) (facility string, stationed bool)) (int, error) {
	if isStationed == nil {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return 0, err
	}
	next := cloneQueueData(data)
	now := s.nowISO()
	recovered := 0
	dirty := false
	for i := range next.Items {
		it := &next.Items[i]
		if !it.Enabled || it.Blocked == nil {
			continue
		}
		code := it.Blocked.Code
		isParked := it.Phase == PhaseBlocked && code == "AGENT_MASTERY_BASE_STATIONED"
		isNotFound := (it.Phase == PhaseBlocked && code == "AGENT_MASTERY_OPERATOR_NOT_FOUND") ||
			(it.Phase == PhaseFailed && code == "AGENT_MASTERY_RECOGNITION_FAILED")
		if !isParked && !isNotFound {
			continue
		}
		facility, stationed := isStationed(it.OperatorID)
		if isParked {
			if stationed {
				detail := jsval.Record(it.Blocked.Detail)
				if fac := strings.TrimSpace(facility); fac != "" && (detail == nil || strings.TrimSpace(jsval.Text(detail["facility"])) != fac) {
					if detail == nil {
						detail = map[string]any{}
					}
					detail["source"] = "skland_building"
					detail["wasStationed"] = true
					detail["facility"] = fac
					it.Blocked.Detail = detail
					it.Blocked.Message = formatBaseStationedMessage(fac)
					it.UpdatedAt = now
					dirty = true
				}
				continue
			}
			it.Phase = PhaseQueued
			it.Blocked = nil
			it.LastErrorCode = nil
			it.NextProbeAt = nil
			it.ConsecutiveFailures = 0
			it.SkipAutoFarmPreflight = false
			it.UpdatedAt = now
			recovered++
			dirty = true
			continue
		}
		// OperatorNotFound / RecognitionFailed: stamp when observed in base,
		// auto-recover only after leaving base.
		detail := jsval.Record(it.Blocked.Detail)
		wasStationed := detail != nil && detail["wasStationed"] == true
		if stationed {
			fac := strings.TrimSpace(facility)
			if !wasStationed || (fac != "" && strings.TrimSpace(jsval.Text(detail["facility"])) != fac) {
				if detail == nil {
					detail = map[string]any{}
				}
				detail["source"] = "skland_building"
				detail["wasStationed"] = true
				if fac != "" {
					detail["facility"] = fac
				}
				it.Blocked.Detail = detail
				it.Blocked.Message = formatBaseStationedMessage(fac)
				it.UpdatedAt = now
				dirty = true
			}
			continue
		}
		if wasStationed {
			it.Phase = PhaseQueued
			it.Blocked = nil
			it.LastErrorCode = nil
			it.NextProbeAt = nil
			it.ConsecutiveFailures = 0
			it.SkipAutoFarmPreflight = false
			it.UpdatedAt = now
			recovered++
			dirty = true
		}
	}
	if !dirty {
		return 0, nil
	}
	if recovered > 0 && next.Campaign.Status == CampaignBlocked {
		if a := firstActionable(next.Items, &next.Campaign); a != nil {
			next.Campaign.Status = CampaignRunning
			next.Campaign.ActiveItemID = &a.ID
			next.Campaign.ActiveStepRunID = nil
			next.Campaign.PausedReason = nil
		}
	}
	if err := s.saveLocked(next); err != nil {
		return 0, err
	}
	return recovered, nil
}

func (s *QueueService) MarkTrainingInterrupted(id, reason string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(_ *MasteryQueueData, item *MasteryQueueItem) error {
		now := s.nowISO()
		item.Phase, item.NextProbeAt, item.UpdatedAt = PhaseFailed, nil, now
		item.Blocked = &MasteryBlocked{Code: "AGENT_MASTERY_TRAINING_INTERRUPTED", Message: reason, Retryable: true, At: now}
		item.LastErrorCode = &item.Blocked.Code
		return nil
	})
}

func (s *QueueService) AdvanceCampaign() (MasteryQueueStatus, error) {
	var nextCopy *MasteryQueueItem
	data, err := s.mutate(func(data *MasteryQueueData) error {
		next := firstActionable(data.Items, &data.Campaign)
		data.Campaign.ActiveStepRunID = nil
		if next != nil {
			data.Campaign.ActiveItemID = &next.ID
			cp := copyItem(*next)
			nextCopy = &cp
			return nil
		}
		data.Campaign.ActiveItemID = nil
		hasBlocked := slices.ContainsFunc(data.Items, func(it MasteryQueueItem) bool {
			return it.Phase == PhaseBlocked || it.Phase == PhaseFailed || it.Phase == PhaseInterrupted
		})
		hasPending := slices.ContainsFunc(data.Items, func(it MasteryQueueItem) bool { return it.Enabled && pendingPhases[it.Phase] })
		if !hasPending {
			if hasBlocked {
				reason := "所有剩余专精目标都需要人工处理"
				data.Campaign.Status, data.Campaign.PausedReason = CampaignBlocked, &reason
			} else {
				data.Campaign.Status = CampaignCompleted
			}
		}
		return nil
	})
	if err != nil {
		return MasteryQueueStatus{}, err
	}
	st := statusFor(data)
	if nextCopy != nil {
		st.NextActionableItem = nextCopy
	}
	return st, nil
}

func (s *QueueService) RetryItem(id string) (MasteryQueueItem, error) {
	return s.mutateItem(id, func(data *MasteryQueueData, item *MasteryQueueItem) error {
		if executingPhases[item.Phase] {
			return apperrors.WithStatus("AGENT_MASTERY_STATE_INVALID", "当前目标正在执行，不能重试", http.StatusConflict, true, map[string]any{"id": id, "phase": item.Phase})
		}
		item.Phase, item.Blocked, item.NextProbeAt, item.ConsecutiveFailures = PhaseQueued, nil, nil, 0
		item.LastErrorCode, item.StartedLevel, item.TrainingStartedAt, item.SkipAutoFarmPreflight, item.UpdatedAt = nil, nil, nil, true, s.nowISO()
		if data.Campaign.ActiveItemID == nil {
			data.Campaign.ActiveItemID = &item.ID
		}
		s.autoStartCampaignLocked(data)
		return nil
	})
}

func (s *QueueService) RecoverOnStartup() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.loadLocked()
	if err != nil {
		return err
	}
	data = cloneQueueData(data)
	changed := false
	now := s.nowISO()
	for i := range data.Items {
		it := &data.Items[i]
		if executingPhases[it.Phase] || it.Phase == PhaseInterrupted {
			nextPhase := PhaseQueued
			if it.TrainingStartedAt != nil {
				nextPhase = PhaseTraining
			}
			it.Phase, it.ActiveRunID, it.Recovery, it.NextProbeAt, it.UpdatedAt, changed = nextPhase, nil, nil, nil, now, true
		}
	}
	switch data.Campaign.Status {
	case CampaignBlocked:
		if data.Campaign.Settings.OnItemBlocked == "skip" {
			if a := firstActionable(data.Items, &data.Campaign); a != nil {
				data.Campaign.Status = CampaignRunning
				data.Campaign.ActiveItemID = &a.ID
				data.Campaign.ActiveStepRunID = nil
				data.Campaign.PausedReason = nil
				if data.Campaign.StartedAt == nil {
					data.Campaign.StartedAt = &now
				}
				changed = true
			}
		}
		if data.Campaign.ActiveStepRunID != nil {
			data.Campaign.ActiveStepRunID = nil
			changed = true
		}
	case CampaignRunning, CampaignStopping, CampaignInterrupted, CampaignIdle, CampaignCompleted:
		a := firstActionable(data.Items, &data.Campaign)
		if a != nil {
			if data.Campaign.Status != CampaignRunning || data.Campaign.ActiveStepRunID != nil || data.Campaign.PausedReason != nil || data.Campaign.ActiveItemID == nil || *data.Campaign.ActiveItemID != a.ID {
				data.Campaign.Status = CampaignRunning
				data.Campaign.ActiveItemID = &a.ID
				data.Campaign.ActiveStepRunID = nil
				data.Campaign.PausedReason = nil
				if data.Campaign.StartedAt == nil {
					data.Campaign.StartedAt = &now
				}
				changed = true
			}
		} else if data.Campaign.Status == CampaignRunning || data.Campaign.Status == CampaignStopping || data.Campaign.Status == CampaignInterrupted {
			data.Campaign.Status = CampaignIdle
			data.Campaign.ActiveItemID = nil
			data.Campaign.ActiveStepRunID = nil
			data.Campaign.PausedReason = nil
			changed = true
		}
	default:
		if data.Campaign.ActiveStepRunID != nil {
			data.Campaign.ActiveStepRunID = nil
			changed = true
		}
	}
	if changed {
		return s.saveLocked(data)
	}
	return nil
}

func applyCampaignContext(c *MasteryCampaign, ctx CampaignContext) {
	if ctx.ClientType != nil && *ctx.ClientType != "" {
		v := *ctx.ClientType
		c.ClientType = &v
	}
	if ctx.ClientProfileID != nil && *ctx.ClientProfileID != "" {
		v := *ctx.ClientProfileID
		c.ClientProfileID = &v
	}
}

func copyItem(it MasteryQueueItem) MasteryQueueItem {
	if it.LastOutcome != nil {
		o := *it.LastOutcome
		o.SkillMastery = slices.Clone(it.LastOutcome.SkillMastery)
		it.LastOutcome = &o
	}
	if it.Blocked != nil {
		b := *it.Blocked
		it.Blocked = &b
	}
	if it.Recovery != nil {
		r := *it.Recovery
		it.Recovery = &r
	}
	return it
}

func itemNotFound(id string) error {
	return apperrors.WithStatus("AGENT_MASTERY_ITEM_NOT_FOUND", "未找到专精目标："+id, http.StatusNotFound, false, map[string]any{"id": id})
}

func upperSnake(v string) string {
	var b strings.Builder
	for i := range len(v) {
		if i > 0 && v[i] >= 'A' && v[i] <= 'Z' && v[i-1] >= 'a' && v[i-1] <= 'z' {
			b.WriteByte('_')
		}
		b.WriteByte(v[i])
	}
	return strings.ToUpper(b.String())
}
