package agentapi

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	appconfig "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/app/mastery"
	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

// --- Training & Mastery ---

func (h *Handler) operatorsData(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Training.AllOperatorsDetailed()
	respond(w, v, err)
}

func (h *Handler) trainingOperators(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filters := training.OperatorFilters{
		Profession: q.Get("profession"), NeedsElite2: q.Get("needsElite2") == "true",
		Status: firstNonEmpty(q.Get("status"), "trainable"), Rarity: parsePositiveIntPtr(q.Get("rarity")),
	}
	if raw := q.Get("owned"); raw == "true" || raw == "false" {
		v := raw == "true"
		filters.Owned = &v
	}
	ops, err := h.app.Training.GetOperatorList(filters)
	respond(w, map[string]any{"operators": ops, "count": len(ops)}, err)
}

func (h *Handler) trainingCounts(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Training.GetOperatorCounts(parsePositiveIntPtr(r.URL.Query().Get("rarity")))
	respond(w, v, err)
}

func (h *Handler) trainingQueue(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Training.GetTrainingQueue()
	respond(w, v, err)
}

func (h *Handler) addTrainingQueue(w http.ResponseWriter, r *http.Request) {
	var body training.AddToQueueRequest
	if err := decodeRequiredJSON(r, &body, "AGENT_VALIDATION_OPERATOR_ID_REQUIRED", "缺少 operatorId 参数"); err != nil {
		writeError(w, err)
		return
	}
	if strings.TrimSpace(body.OperatorID) == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_OPERATOR_ID_REQUIRED", "缺少 operatorId 参数", nil))
		return
	}
	item, err := h.app.Training.AddToQueue(body.OperatorID, training.AddToQueueOptions{CurrentElite: body.CurrentElite, TargetElite: body.TargetElite})
	respondMsg(w, item, "已添加到养成队列", err)
}

func (h *Handler) removeTrainingQueue(w http.ResponseWriter, r *http.Request) {
	respondMsg(w, nil, "已从养成队列中移除", h.app.Training.RemoveFromQueue(r.PathValue("operatorId")))
}

func (h *Handler) reorderTrainingQueue(w http.ResponseWriter, r *http.Request) {
	var body training.UpdateQueueOrderRequest
	if err := decodeRequiredJSON(r, &body, "AGENT_VALIDATION_OPERATOR_IDS_REQUIRED", "operatorIds 必须是数组"); err != nil {
		writeError(w, err)
		return
	}
	if body.OperatorIDs == nil {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_OPERATOR_IDS_REQUIRED", "operatorIds 必须是数组", nil))
		return
	}
	respondMsg(w, nil, "队列顺序已更新", h.app.Training.UpdateQueueOrder(body.OperatorIDs))
}

func (h *Handler) updateTrainingSettings(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	settings, err := h.app.Training.UpdateSettings(body)
	respondMsg(w, settings, "设置已更新", err)
}

func (h *Handler) trainingPlan(w http.ResponseWriter, r *http.Request) {
	var body training.GeneratePlanRequest
	if err := decodeOptionalJSON(r, &body); err != nil {
		writeError(w, err)
		return
	}
	if len(body.Materials) > 0 {
		plan, err := h.app.Training.GenerateMaterialFarmingPlan(body.Materials, body.Label, firstNonEmpty(body.ClientType, "Official"))
		respond(w, plan, err)
		return
	}
	plan, err := h.app.Training.GenerateTrainingPlan(firstNonEmpty(body.Mode, "current"), firstNonEmpty(body.ClientType, "Official"))
	respond(w, plan, err)
}

func (h *Handler) applyTrainingPlan(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Plan     *training.TrainingPlan `json:"plan"`
		Settings map[string]any         `json:"settings"`
		Merge    bool                   `json:"merge"`
	}
	if err := decodeRequiredJSON(r, &body, "AGENT_VALIDATION_PLAN_REQUIRED", "缺少 plan 参数"); err != nil {
		writeError(w, err)
		return
	}
	if body.Plan == nil {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_PLAN_REQUIRED", "缺少 plan 参数", nil))
		return
	}
	res, err := h.app.Training.ApplyPlanToTasksWithOptions(*body.Plan, body.Settings, body.Merge)
	respondMsg(w, res, "养成计划已应用到任务流程", err)
}

func (h *Handler) fetchTrainingMaterials(w http.ResponseWriter, r *http.Request) {
	res, err := h.app.Training.FetchOperatorMaterials(r.Context())
	respondMsg(w, res, "养成材料数据已更新", err)
}

func (h *Handler) moduleOperators(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filters := training.ModuleOperatorFilters{
		Profession:  q.Get("profession"),
		Status:      firstNonEmpty(q.Get("status"), "upgradable"),
		ModuleState: firstNonEmpty(q.Get("moduleState"), "all"),
		Search:      q.Get("search"),
		Rarity:      parsePositiveIntPtr(q.Get("rarity")),
	}
	v, err := h.app.Training.GetModuleOperators(filters)
	respond(w, v, err)
}

func (h *Handler) moduleQueue(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Training.GetModuleQueue()
	respond(w, v, err)
}

func (h *Handler) addModuleQueue(w http.ResponseWriter, r *http.Request) {
	var body training.AddModuleQueueRequest
	if err := decodeRequiredJSON(r, &body, "AGENT_VALIDATION_MODULE_REQUIRED", "缺少 operatorId 或 moduleId 参数"); err != nil {
		writeError(w, err)
		return
	}
	if strings.TrimSpace(body.OperatorID) == "" || strings.TrimSpace(body.ModuleID) == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_MODULE_REQUIRED", "缺少 operatorId 或 moduleId 参数", nil))
		return
	}
	v, err := h.app.Training.AddToModuleQueue(body)
	respondMsg(w, v, "已添加到模组队列", err)
}

func (h *Handler) updateModuleQueueItem(w http.ResponseWriter, r *http.Request) {
	var body training.UpdateModuleQueueItemRequest
	if err := decodeRequiredJSON(r, &body, "AGENT_VALIDATION_MODULE_TARGET", "目标等级参数无效"); err != nil {
		writeError(w, err)
		return
	}
	v, err := h.app.Training.UpdateModuleQueueTarget(r.PathValue("id"), body.TargetLevel)
	respondMsg(w, v, "模组目标已更新", err)
}

func (h *Handler) removeModuleQueue(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Training.RemoveFromModuleQueue(r.PathValue("id"))
	respondMsg(w, v, "已从模组队列中移除", err)
}

func (h *Handler) reorderModuleQueue(w http.ResponseWriter, r *http.Request) {
	var body training.ReorderModuleQueueRequest
	if err := decodeRequiredJSON(r, &body, "AGENT_VALIDATION_MODULE_IDS_REQUIRED", "ids 必须是数组"); err != nil {
		writeError(w, err)
		return
	}
	if body.IDs == nil {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_MODULE_IDS_REQUIRED", "ids 必须是数组", nil))
		return
	}
	v, err := h.app.Training.ReorderModuleQueue(body.IDs)
	respondMsg(w, v, "模组队列顺序已更新", err)
}

func (h *Handler) updateModuleSettings(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	settings, err := h.app.Training.UpdateModuleSettings(body)
	respondMsg(w, settings, "设置已更新", err)
}

func (h *Handler) masteryPreflight(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	v, err := h.app.Mastery.Preflight(ctx, conn.ClientType)
	respond(w, v, err)
}

func (h *Handler) masteryCatalog(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	status := q.Get("status")
	if status != "eligible" && status != "owned" {
		status = "all"
	}
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	v, err := h.app.Mastery.Catalog(mastery.CatalogOptions{
		ClientType: conn.ClientType, Search: q.Get("search"), Rarity: parsePositiveIntPtr(q.Get("rarity")),
		Status: mastery.MasteryCandidateStatus(status), Limit: parseBoundedInt(q.Get("limit"), 500, 1, 1000),
	})
	respond(w, v, err)
}

func (h *Handler) masteryOperator(w http.ResponseWriter, r *http.Request) {
	declaredLevel, _ := strconv.Atoi(r.URL.Query().Get("declaredLevel"))
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	v, err := h.app.Mastery.OperatorDetail(r.PathValue("operatorId"), mastery.OperatorDetailOptions{ClientType: conn.ClientType, DeclaredLevel: declaredLevel})
	respond(w, v, err)
}

func (h *Handler) masteryStatus(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Mastery.Status()
	respond(w, v, err)
}

func (h *Handler) masteryContext(r *http.Request, body map[string]any) (mastery.CampaignContext, error) {
	conn, err := h.resolveRequestConnection(r, body)
	if err != nil {
		return mastery.CampaignContext{}, err
	}
	ct, pid := conn.ClientType, firstNonEmpty(stringField(body, "profileId"), appconfig.DefaultProfileName)
	return mastery.CampaignContext{ClientType: &ct, ClientProfileID: &pid}, nil
}

func (h *Handler) addMasteryItems(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	array, ok := body["items"].([]any)
	if !ok {
		writeError(w, apperrors.Validation("AGENT_MASTERY_TARGET_INVALID", "items 必须是数组", nil))
		return
	}
	inputs := make([]mastery.AddItemInput, 0, len(array))
	for _, item := range array {
		rec, _ := item.(map[string]any)
		inputs = append(inputs, mastery.AddItemInput{
			OperatorID: stringField(rec, "operatorId"), SkillIndex: intField(rec, "skillIndex"),
			TargetLevel: intField(rec, "targetLevel"), DeclaredLevel: intField(rec, "declaredLevel"),
		})
	}
	mctx, err := h.masteryContext(r, body)
	if err != nil {
		writeError(w, err)
		return
	}
	res, err := h.app.Mastery.AddItems(inputs, mctx)
	respondMsg(w, res, "已加入专精队列", err)
}

func (h *Handler) updateMasteryItem(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	patch := mastery.ItemPatch{}
	if v, ok := body["targetLevel"].(float64); ok {
		t := int(v)
		patch.TargetLevel = &t
	}
	if v, ok := body["enabled"].(bool); ok {
		patch.Enabled = &v
	}
	item, err := h.app.Mastery.UpdateItem(r.PathValue("id"), patch)
	respondMsg(w, item, "专精目标已更新", err)
}

func (h *Handler) removeMasteryItem(w http.ResponseWriter, r *http.Request) {
	respondMsg(w, nil, "已从专精队列移除", h.app.Mastery.RemoveItem(r.PathValue("id")))
}

func (h *Handler) reorderMasteryItems(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	array, _ := body["order"].([]any)
	order := make([]string, 0, len(array))
	for _, item := range array {
		if s, ok := item.(string); ok {
			order = append(order, s)
		}
	}
	items, err := h.app.Mastery.Reorder(order)
	respondMsg(w, map[string]any{"items": items}, "队列顺序已更新", err)
}

func (h *Handler) updateMasterySettings(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	v, err := h.app.Mastery.UpdateSettings(body)
	respondMsg(w, v, "专精设置已更新", err)
}

func (h *Handler) startMastery(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	if dryRun, _ := body["dryRun"].(bool); dryRun {
		httpx.Success(w, http.StatusOK, map[string]any{"action": "start-operator-mastery-campaign", "sideEffects": []string{"consume_mastery_materials", "start_training_room_training"}}, "仅预演，未执行任何操作", nil)
		return
	}
	mctx, err := h.masteryContext(r, body)
	if err != nil {
		writeError(w, err)
		return
	}
	st, err := h.app.Mastery.StartCampaign(r.Context(), mctx)
	respondMsg(w, st, "专精队列已开始自动执行", err)
}

func (h *Handler) pauseMastery(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	var reason *string
	if v, ok := body["reason"].(string); ok {
		reason = &v
	}
	st, err := h.app.Mastery.PauseCampaign(reason)
	respondMsg(w, st, "专精队列已暂停", err)
}

func (h *Handler) resumeMastery(w http.ResponseWriter, r *http.Request) {
	st, err := h.app.Mastery.ResumeCampaign()
	respondMsg(w, st, "专精队列已继续", err)
}

func (h *Handler) stopMastery(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	st, err := h.app.Mastery.StopCampaign(ctx)
	respondMsg(w, st, "专精队列已停止", err)
}

func (h *Handler) retryMasteryItem(w http.ResponseWriter, r *http.Request) {
	item, err := h.app.Mastery.RetryItem(r.PathValue("id"))
	respondMsg(w, item, "已重试专精目标", err)
}
