package agentapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	stddraw "image/draw"
	"image/png"
	"net/http"
	"strconv"
	"strings"
	"time"

	xdraw "golang.org/x/image/draw"

	appconfig "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/app/mastery"
	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/app/updates"
	webrtcapp "github.com/mps233/la-pluma/go/internal/app/webrtc"
	"github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/adb"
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
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.OperatorID) == "" {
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
	if json.NewDecoder(r.Body).Decode(&body) != nil || body.OperatorIDs == nil {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_OPERATOR_IDS_REQUIRED", "operatorIds 必须是数组", nil))
		return
	}
	respondMsg(w, nil, "队列顺序已更新", h.app.Training.UpdateQueueOrder(body.OperatorIDs))
}

func (h *Handler) updateTrainingSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := h.app.Training.UpdateSettings(decodeBody(r))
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
	if json.NewDecoder(r.Body).Decode(&body) != nil || body.Plan == nil {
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
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.OperatorID) == "" || strings.TrimSpace(body.ModuleID) == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_MODULE_REQUIRED", "缺少 operatorId 或 moduleId 参数", nil))
		return
	}
	v, err := h.app.Training.AddToModuleQueue(body)
	respondMsg(w, v, "已添加到模组队列", err)
}

func (h *Handler) updateModuleQueueItem(w http.ResponseWriter, r *http.Request) {
	var body training.UpdateModuleQueueItemRequest
	if json.NewDecoder(r.Body).Decode(&body) != nil {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_MODULE_TARGET", "目标等级参数无效", nil))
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
	if json.NewDecoder(r.Body).Decode(&body) != nil || body.IDs == nil {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_MODULE_IDS_REQUIRED", "ids 必须是数组", nil))
		return
	}
	v, err := h.app.Training.ReorderModuleQueue(body.IDs)
	respondMsg(w, v, "模组队列顺序已更新", err)
}

func (h *Handler) updateModuleSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := h.app.Training.UpdateModuleSettings(decodeBody(r))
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

func (h *Handler) masteryContext(body map[string]any) (mastery.CampaignContext, error) {
	conn, err := h.resolveRequestConnection(body)
	if err != nil {
		return mastery.CampaignContext{}, err
	}
	ct, pid := conn.ClientType, firstNonEmpty(stringField(body, "profileId"), appconfig.DefaultProfileName)
	return mastery.CampaignContext{ClientType: &ct, ClientProfileID: &pid}, nil
}

func (h *Handler) addMasteryItems(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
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
	mctx, err := h.masteryContext(body)
	if err != nil {
		writeError(w, err)
		return
	}
	res, err := h.app.Mastery.AddItems(inputs, mctx)
	respondMsg(w, res, "已加入专精队列", err)
}

func (h *Handler) updateMasteryItem(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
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
	array, _ := decodeBody(r)["order"].([]any)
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
	v, err := h.app.Mastery.UpdateSettings(decodeBody(r))
	respondMsg(w, v, "专精设置已更新", err)
}

func (h *Handler) startMastery(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	if dryRun, _ := body["dryRun"].(bool); dryRun {
		httpx.Success(w, http.StatusOK, map[string]any{"action": "start-operator-mastery-campaign", "sideEffects": []string{"consume_mastery_materials", "start_training_room_training"}}, "仅预演，未执行任何操作", nil)
		return
	}
	mctx, err := h.masteryContext(body)
	if err != nil {
		writeError(w, err)
		return
	}
	st, err := h.app.Mastery.StartCampaign(r.Context(), mctx)
	respondMsg(w, st, "专精队列已开始自动执行", err)
}

func (h *Handler) pauseMastery(w http.ResponseWriter, r *http.Request) {
	var reason *string
	if v, ok := decodeBody(r)["reason"].(string); ok {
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

// --- Screen, WebRTC, Connection, Tools, Recognition, Updates ---

func (h *Handler) screenFrame(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	frame, err := h.cachedScreenFrame(conn.ADBPath+"\x00"+conn.Address, func() ([]byte, error) {
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		if h.app.MAAService != nil {
			if cached, cacheErr := h.app.MAAService.CachedFrame(ctx); cacheErr == nil && len(cached) > 0 {
				return cached, nil
			}
		}
		return h.app.WebRTC.ScreenshotWithConnection(ctx, conn.ADBPath, conn.Address)
	})
	if err != nil {
		writeError(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(frame)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(frame)
}

func (h *Handler) cachedScreenFrame(key string, capture func() ([]byte, error)) ([]byte, error) {
	h.frameMu.Lock()
	entry, ok := h.frameCache[key]
	h.frameMu.Unlock()
	if ok && time.Since(entry.at) < screenFrameCacheTTL {
		return entry.data, nil
	}
	data, err := capture()
	if err != nil {
		return nil, err
	}
	data = downscalePNG(data, screenFrameMaxWidth)
	h.frameMu.Lock()
	if h.frameCache == nil {
		h.frameCache = map[string]screenFrameCacheEntry{}
	}
	h.frameCache[key] = screenFrameCacheEntry{data: data, at: time.Now()}
	h.frameMu.Unlock()
	return data, nil
}

func downscalePNG(data []byte, maxWidth int) []byte {
	src, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return data
	}
	b := src.Bounds()
	if b.Dx() <= maxWidth || maxWidth <= 0 {
		return data
	}
	height := maxInt(1, b.Dy()*maxWidth/b.Dx())
	dst := image.NewRGBA(image.Rect(0, 0, maxWidth, height))
	xdraw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, b, stddraw.Src, nil)
	var buf bytes.Buffer
	if png.Encode(&buf, dst) != nil {
		return data
	}
	return buf.Bytes()
}

func (h *Handler) screenScreenshot(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, decodeBody(r))
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	img, err := h.app.WebRTC.ScreenshotWithConnection(ctx, conn.ADBPath, conn.Address)
	if err != nil {
		writeError(w, err)
		return
	}
	var width, height int
	if cfg, _, err := image.DecodeConfig(bytes.NewReader(img)); err == nil {
		width, height = cfg.Width, cfg.Height
	}
	now := time.Now().UTC().Format(time.RFC3339)
	httpx.Success(w, http.StatusOK, map[string]any{
		"image": base64.StdEncoding.EncodeToString(img), "mediaType": "image/png",
		"width": width, "height": height, "timestamp": now, "capturedAt": now,
	}, "", nil)
}

func (h *Handler) getClipboard(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	text, err := h.app.WebRTC.GetClipboard(ctx)
	respond(w, map[string]any{"text": text}, err)
}

func (h *Handler) setClipboard(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	text, ok := body["text"].(string)
	if !ok {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_CLIPBOARD_TEXT_REQUIRED", "请提供剪贴板文本", nil))
		return
	}
	paste := true
	if v, ok := body["paste"].(bool); ok {
		paste = v
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	respond(w, map[string]any{"set": true, "paste": paste}, h.app.WebRTC.SetClipboard(ctx, text, paste))
}

func (h *Handler) previewOrientation(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	ori := strings.ToLower(strings.TrimSpace(stringField(body, "orientation")))
	if ori != "portrait" && ori != "landscape" && ori != "auto" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_ORIENTATION_INVALID", "orientation 必须是 portrait、landscape 或 auto", nil))
		return
	}
	conn, err := h.resolveRequestConnection(body)
	if err != nil {
		writeError(w, err)
		return
	}
	adbPath, addr := firstNonEmpty(stringField(body, "adbPath"), conn.ADBPath), firstNonEmpty(stringField(body, "address"), conn.Address)
	var cmds [][]string
	if ori == "auto" {
		cmds = [][]string{{"settings", "put", "system", "accelerometer_rotation", "1"}}
	} else {
		rot := "0"
		if ori == "landscape" {
			rot = "1"
		}
		cmds = [][]string{
			{"settings", "put", "system", "accelerometer_rotation", "0"},
			{"settings", "put", "system", "user_rotation", rot},
			{"cmd", "window", "set-user-rotation", "lock", rot},
		}
	}
	resp := map[string]any{"action": "preview-orientation", "orientation": ori, "adbPath": adbPath, "address": addr, "commands": cmds}
	if dryRun, _ := body["dryRun"].(bool); dryRun {
		httpx.Success(w, http.StatusOK, resp, "Dry run only", nil)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	client := adb.New(adbPath)
	results := make([]map[string]any, 0, len(cmds))
	for _, cmd := range cmds {
		out, err := client.Shell(ctx, addr, cmd...)
		res := map[string]any{"args": cmd, "ok": err == nil, "stdout": out}
		if err != nil {
			res["error"] = err.Error()
			if !(len(cmd) >= 2 && cmd[0] == "cmd" && cmd[1] == "window") {
				writeError(w, apperrors.WithStatus("AGENT_ORIENTATION_FAILED", "设置屏幕方向失败", http.StatusBadGateway, true, res))
				return
			}
		}
		results = append(results, res)
	}
	resp["results"] = results
	httpx.Success(w, http.StatusOK, resp, "屏幕方向已设置", nil)
}

func (h *Handler) previewKeyevent(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	kc := intField(body, "keycode")
	if !webrtcapp.IsAllowedNavigationKeycode(kc) {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_KEYEVENT_INVALID", "keycode 必须是 3（主页）、4（返回）或 187（多任务）", map[string]any{"keycode": kc}))
		return
	}
	conn, err := h.resolveRequestConnection(body)
	if err != nil {
		writeError(w, err)
		return
	}
	adbPath, addr := firstNonEmpty(stringField(body, "adbPath"), conn.ADBPath), firstNonEmpty(stringField(body, "address"), conn.Address)
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	via, err := h.app.WebRTC.SendKeyEventWithConnection(ctx, kc, adbPath, addr)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"keycode": kc, "via": via}, "按键已发送", nil)
}

func (h *Handler) webrtcStatus(w http.ResponseWriter, r *http.Request) {
	httpx.Success(w, http.StatusOK, h.app.WebRTC.Status(), "", nil)
}

func (h *Handler) webrtcStart(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ProfileID     string `json:"profileId"`
		DeviceID      string `json:"deviceId"`
		Address       string `json:"address"`
		ADBPath       string `json:"adbPath"`
		ServerPath    string `json:"serverPath"`
		ServerVersion string `json:"serverVersion"`
		MaxSize       int    `json:"maxSize"`
		MaxFPS        int    `json:"maxFps"`
		BitRate       int    `json:"bitRate"`
	}
	if err := decodeOptionalJSON(r, &body); err != nil {
		writeError(w, err)
		return
	}
	conn, err := h.resolveRequestConnection(map[string]any{"profileId": body.ProfileID, "adbPath": body.ADBPath, "address": body.Address})
	if err != nil {
		writeError(w, err)
		return
	}
	req := webrtcapp.StartRequest{
		ADBPath: firstNonEmpty(body.ADBPath, conn.ADBPath), Address: firstNonEmpty(body.Address, conn.Address),
		DeviceID: body.DeviceID, ServerPath: body.ServerPath, ServerVersion: body.ServerVersion,
		MaxSize: body.MaxSize, MaxFPS: body.MaxFPS, BitRate: body.BitRate,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	run, replayed, err := h.executeTrackedOperation(ctx, "webrtc_start",
		map[string]any{"profileId": body.ProfileID, "adbPath": req.ADBPath, "address": req.Address, "deviceId": req.DeviceID},
		map[string]any{"taskName": "启动实时预览", "taskType": "preview"}, idempotencyKey(r),
		func(actionCtx context.Context) (any, error) { return h.app.WebRTC.Start(actionCtx, req) })
	if err != nil {
		if run.State == agentrun.StatusFailed || run.State == agentrun.StatusInterrupted {
			sendRunFailureResponse(w, run)
			return
		}
		writeError(w, err)
		return
	}
	status := structMap(run.Result)
	deviceID, _ := status["deviceId"].(string)
	status["protocol"] = map[string]any{
		"websocket":           "/webrtc-signaling/connect_client?token=",
		"connectMessage":      map[string]any{"message_type": "connect", "device_id": deviceID},
		"requestOfferPayload": map[string]any{"type": "request-offer", "ip_preference": "ipv4"},
		"candidatePolicy":     "relay preferred / ipv4",
	}
	sendRunResponseMessage(w, run, replayed, false, status, "WebRTC 预览已启动")
}

func (h *Handler) webrtcStop(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if err := h.app.WebRTC.Stop(ctx); err != nil {
		writeError(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, h.app.WebRTC.Status(), "WebRTC 预览已停止", nil)
}

func (h *Handler) webrtcDevices(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	devices, err := h.app.WebRTC.DevicesWithConnection(ctx, conn.ADBPath)
	respond(w, map[string]any{"devices": devices}, err)
}

func (h *Handler) webrtcSnapshot(w http.ResponseWriter, r *http.Request) {
	deviceID := r.URL.Query().Get("deviceId")
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	snap, err := h.app.WebRTC.SnapshotWithConnection(ctx, deviceID, conn.ADBPath, conn.Address)
	if err != nil {
		writeError(w, apperrors.WithStatus("WEBRTC_SNAPSHOT_UNAVAILABLE", "无法读取设备快照，请确认设备已连接", http.StatusNotFound, true, map[string]any{"deviceId": deviceID}))
		return
	}
	httpx.Success(w, http.StatusOK, snap, "", nil)
}

func (h *Handler) testConnection(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	conn, err := h.resolveRequestConnection(body)
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	res, err := h.app.Connection.Test(ctx, firstNonEmpty(stringField(body, "adbPath"), conn.ADBPath), firstNonEmpty(stringField(body, "address"), conn.Address))
	respondMsg(w, res, res.Message, err)
}

func (h *Handler) discoverDevices(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	res, err := h.app.Connection.Discover(ctx, firstNonEmpty(r.URL.Query().Get("adbPath"), conn.ADBPath))
	respondMsg(w, res, res.Message, err)
}

func (h *Handler) customTools(w http.ResponseWriter, r *http.Request) {
	tools, err := h.app.CustomTools.ListTools()
	respond(w, map[string]any{"tools": tools}, err)
}

func (h *Handler) runCustomTool(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	toolID, params := stringField(body, "toolId"), body["params"]
	if strings.TrimSpace(toolID) == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_TOOL_ID_REQUIRED", "缺少 toolId", nil))
		return
	}
	if dryRun, _ := body["dryRun"].(bool); dryRun {
		plan, err := h.app.CustomTools.Plan(toolID, params)
		respondMsg(w, plan, "Dry run only", err)
		return
	}
	wait := true
	if v, ok := body["waitForCompletion"].(bool); ok {
		wait = v
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	run, err := h.app.CustomTools.Run(ctx, toolID, params, wait)
	if err != nil {
		writeError(w, err)
		return
	}
	sendRunResponse(w, run, false, !wait, nil)
}

func (h *Handler) runRecognition(w http.ResponseWriter, r *http.Request, opID, actionName, sideEffect, taskName, errCode, errMsg string, fn func(context.Context) (any, error)) {
	if dryRun, _ := decodeBody(r)["dryRun"].(bool); dryRun {
		httpx.Success(w, http.StatusOK, map[string]any{"plan": map[string]any{"action": actionName, "sideEffects": []string{"parse_maa_logs", sideEffect}}}, "Dry run only", map[string]any{"dryRun": true})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()
	run, replayed, err := h.executeTrackedOperation(ctx, opID, map[string]any{"action": actionName}, map[string]any{"taskName": taskName, "taskType": "statistics"}, idempotencyKey(r), func(ctx context.Context) (any, error) {
		data, err := fn(ctx)
		if err != nil {
			if _, ok := apperrors.As(err); ok {
				return nil, err
			}
			return nil, apperrors.WithStatus(errCode, errMsg, http.StatusInternalServerError, false, map[string]any{"error": err.Error()})
		}
		return structMap(data), nil
	})
	if err != nil {
		writeError(w, err)
		return
	}
	sendRunResponse(w, run, replayed, false, structMap(run.Result))
}

func (h *Handler) depotRecognition(w http.ResponseWriter, r *http.Request) {
	h.runRecognition(w, r, "depot_recognition", "depot-recognition", "update_local_depot_cache", "仓库识别", "AGENT_DEPOT_RECOGNITION_FAILED", "仓库识别失败",
		func(ctx context.Context) (any, error) {
			res, err := h.app.Recognition.RecognizeDepot(ctx)
			if err == nil {
				if h.app.Training != nil {
					_ = h.app.Training.UpdateSmartTrainingStages()
				}
				if h.app.Mastery != nil {
					h.app.Mastery.SyncFromSkland(ctx)
				}
			}
			return res.Data, err
		})
}

func (h *Handler) operboxRecognition(w http.ResponseWriter, r *http.Request) {
	h.runRecognition(w, r, "operbox_recognition", "operbox-recognition", "update_local_operbox_cache", "干员识别", "AGENT_OPERBOX_RECOGNITION_FAILED", "干员识别失败",
		func(ctx context.Context) (any, error) {
			res, err := h.app.Recognition.RecognizeOperBox(ctx)
			return res.Data, err
		})
}

func (h *Handler) runUpdateAction(w http.ResponseWriter, r *http.Request, opID, taskName, doneMsg string, dryTimeout time.Duration, input map[string]any, dryRun bool, fn func(context.Context, bool) (updates.ActionOutcome, error)) {
	if dryRun {
		ctx, cancel := context.WithTimeout(r.Context(), dryTimeout)
		defer cancel()
		out, err := fn(ctx, true)
		if err != nil {
			writeError(w, err)
			return
		}
		httpx.Success(w, http.StatusOK, out.Data, out.Message, map[string]any{"dryRun": true})
		return
	}
	h.runTrackedHTTP(w, r, opID, 2*time.Hour, input, map[string]any{"taskName": taskName, "taskType": "maintenance"}, doneMsg, func(ctx context.Context) (any, error) {
		out, err := fn(ctx, false)
		if err != nil {
			return nil, err
		}
		return structMap(out.Data), nil
	})
}

func (h *Handler) updateCore(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	version, dryRun := firstNonEmpty(stringField(body, "version"), "current"), false
	dryRun, _ = body["dryRun"].(bool)
	h.runUpdateAction(w, r, "update_core", "更新 MaaCore 与资源", "更新 MaaCore 与资源完成", 30*time.Minute,
		map[string]any{"version": version}, dryRun, func(ctx context.Context, dry bool) (updates.ActionOutcome, error) {
			return h.app.Updates.UpdateCoreAction(ctx, version, dry)
		})
}

func (h *Handler) hotUpdateResources(w http.ResponseWriter, r *http.Request) {
	dryRun, _ := decodeBody(r)["dryRun"].(bool)
	h.runUpdateAction(w, r, "hot_update_resources", "同步 MAA 资源", "资源更新完成", 15*time.Minute,
		map[string]any{"action": "hot-update"}, dryRun, h.app.Updates.HotUpdateResourcesAction)
}

func (h *Handler) updateProgress(w http.ResponseWriter, _ *http.Request) {
	httpx.Success(w, http.StatusOK, h.app.Updates.GetUpdateProgress(), "", nil)
}

func (h *Handler) cancelUpdate(w http.ResponseWriter, _ *http.Request) {
	canceled := h.app.Updates.CancelUpdate()
	msg := "当前没有进行中的更新"
	if canceled {
		msg = "已发送取消更新请求"
	}
	httpx.Success(w, http.StatusOK, map[string]any{"canceled": canceled}, msg, nil)
}
