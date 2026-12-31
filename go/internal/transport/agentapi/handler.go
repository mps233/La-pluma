package agentapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/app"
	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/auth"
	appconfig "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/contract"
	"github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	apiVersion           = contract.APIVersion
	screenFrameMaxWidth  = 720
	screenFrameCacheTTL  = 500 * time.Millisecond
	maaCallbackTailBytes = 4 * 1024 * 1024
	maxRequestBodyBytes  = 4 << 20
)

type Handler struct {
	app        *app.App
	logger     *slog.Logger
	handler    http.Handler
	frameMu    sync.Mutex
	frameCache map[string]screenFrameCacheEntry
}

type screenFrameCacheEntry struct {
	data []byte
	at   time.Time
}

func New(application *app.App, logger *slog.Logger) *Handler {
	if logger == nil {
		logger = slog.Default()
	}
	mux := http.NewServeMux()
	h := &Handler{app: application, logger: logger}
	for pattern, fn := range map[string]http.HandlerFunc{
		"GET /status":                                  h.status,
		"GET /runs/current":                            h.currentRun,
		"GET /runs/{runId}":                            h.getRun,
		"POST /runs/{runId}/stop":                      h.stopRun,
		"GET /tasks/status":                            h.taskStatus,
		"POST /actions/start-game":                     h.startGame,
		"POST /actions/run-task":                       h.runTask,
		"POST /actions/fight":                          h.fight,
		"POST /actions/stop":                           h.stopActions,
		"GET /logs/recent":                             h.recentLogs,
		"POST /logs/recent/clear":                      h.requireAdmin(h.clearLogs),
		"GET /logs/maa-callbacks":                      h.maaCallbacks,
		"GET /config/user/{configType}":                h.loadUserConfig,
		"POST /config/user/{configType}":               h.requireAdmin(h.saveUserConfig),
		"DELETE /config/user/{configType}":             h.requireAdmin(h.deleteUserConfig),
		"GET /config/user":                             h.listUserConfigs,
		"GET /config/maa/{profileName}":                h.loadMaaProfile,
		"POST /config/maa/{profileName}":               h.requireAdmin(h.saveMaaProfile),
		"GET /config/cli/resource-source":              h.getCLIResourceSource,
		"POST /config/cli/resource-source":             h.requireAdmin(h.saveCLIResourceSource),
		"GET /config-directory":                        h.requireAdmin(h.configDirectory),
		"GET /drops/today":                             h.dropsToday,
		"GET /drops/recent":                            h.dropsRecent,
		"GET /drops/statistics":                        h.dropsStatistics,
		"GET /training/operators":                      h.trainingOperators,
		"GET /training/operator-counts":                h.trainingCounts,
		"GET /training/queue":                          h.trainingQueue,
		"POST /training/queue":                         h.addTrainingQueue,
		"DELETE /training/queue/{operatorId}":          h.removeTrainingQueue,
		"PUT /training/queue/order":                    h.reorderTrainingQueue,
		"PUT /training/settings":                       h.updateTrainingSettings,
		"POST /training/plan":                          h.trainingPlan,
		"GET /training/modules/operators":              h.moduleOperators,
		"GET /training/modules/queue":                  h.moduleQueue,
		"GET /training/modules/mission-copilots":       h.moduleMissionCopilots,
		"POST /training/modules/queue":                 h.addModuleQueue,
		"PATCH /training/modules/queue/{id}":           h.updateModuleQueueItem,
		"DELETE /training/modules/queue/{id}":          h.removeModuleQueue,
		"PUT /training/modules/queue/order":            h.reorderModuleQueue,
		"PUT /training/modules/settings":               h.updateModuleSettings,
		"POST /actions/apply-training-plan":            h.applyTrainingPlan,
		"POST /actions/fetch-training-materials":       h.fetchTrainingMaterials,
		"GET /operator-mastery/preflight":              h.masteryPreflight,
		"GET /operator-mastery/catalog":                h.masteryCatalog,
		"GET /operator-mastery/operators/{operatorId}": h.masteryOperator,
		"GET /operator-mastery/status":                 h.masteryStatus,
		"POST /operator-mastery/items":                 h.addMasteryItems,
		"PATCH /operator-mastery/items/{id}":           h.updateMasteryItem,
		"DELETE /operator-mastery/items/{id}":          h.removeMasteryItem,
		"PUT /operator-mastery/items/order":            h.reorderMasteryItems,
		"PUT /operator-mastery/settings":               h.updateMasterySettings,
		"POST /operator-mastery/start":                 h.startMastery,
		"POST /operator-mastery/pause":                 h.pauseMastery,
		"POST /operator-mastery/resume":                h.resumeMastery,
		"POST /operator-mastery/stop":                  h.stopMastery,
		"POST /operator-mastery/items/{id}/retry":      h.retryMasteryItem,
		"GET /skland/status":                           h.sklandStatus,
		"GET /skland/snapshot":                         h.sklandSnapshot,
		"POST /skland/login":                           h.sklandLogin,
		"POST /skland/credentials":                     h.saveSklandCredentials,
		"DELETE /skland/credentials":                   h.clearSklandCredentials,
		"DELETE /skland/accounts/{accountId}":          h.removeSklandAccount,
		"POST /skland/sync":                            h.syncSkland,
		"POST /skland/select-account":                  h.selectSklandAccount,
		"POST /skland/select-uid":                      h.selectSklandUID,
		"GET /skland/sign-in":                          h.sklandSignInStatus,
		"PUT /skland/sign-in/config":                   h.saveSklandSignInConfig,
		"POST /skland/sign-in":                         h.runSklandSignIn,
		"GET /maintenance/status":                      h.maintenanceStatus,
		"PUT /maintenance/settings":                    h.requireAdmin(h.updateMaintenanceSettings),
		"GET /version":                                 h.version,
		"GET /app-update":                              h.appUpdate,
		"POST /app-update/install":                     h.requireAdmin(h.appUpdateInstall),
		"GET /app-update/progress":                     h.appUpdateProgress,
		"GET /activity":                                h.activity,
		"GET /activity/preflight":                      h.activityPreflight,
		"GET /activity/copilot-candidates":             h.activityCandidates,
		"GET /copilots/{id}":                           h.getCopilot,
		"GET /copilot-sets/{id}":                       h.getCopilotSet,
		"GET /copilot-sets/{id}/plan":                  h.getCopilotSetPlan,
		"POST /copilot-sets/{id}/reset-progress":       h.resetCopilotProgress,
		"GET /copilot/search":                          h.searchCopilots,
		"GET /schedules/status":                        h.scheduleStatus,
		"GET /schedules/execution":                     h.scheduleExecution,
		"POST /schedules":                              h.setupSchedule,
		"DELETE /schedules/{scheduleId}":               h.stopSchedule,
		"POST /schedules/{scheduleId}/execute":         h.executeSchedule,
		"POST /actions/run-daily-flow":                 h.runDailyFlow,
		"GET /notifications/config":                    h.requireAdmin(h.notificationConfig),
		"POST /notifications/config":                   h.requireAdmin(h.saveNotificationConfig),
		"POST /actions/test-notification-channel":      h.requireAdmin(h.testNotificationChannel),
		"GET /stages/open-today":                       h.openStages,
		"GET /data/operators":                          h.operatorsData,
		"GET /data/operbox":                            h.operboxData,
		"GET /data/depot":                              h.depotData,
		"POST /preview/orientation":                    h.previewOrientation,
		"POST /preview/keyevent":                       h.previewKeyevent,
		"POST /actions/test-connection":                h.testConnection,
		"POST /actions/test-ocr-compatibility":         h.testOCRCompatibility,
		"GET /actions/discover-devices":                h.discoverDevices,
		"POST /actions/open-config-directory":          h.requireAdmin(h.openConfigDirectory),
		"POST /actions/configure-auto-update":          h.requireAdmin(h.configureAutoUpdate),
		"POST /actions/depot-recognition":              h.depotRecognition,
		"POST /actions/operbox-recognition":            h.operboxRecognition,
		"POST /activity/run":                           h.activityRun,
		"GET /copilot-sets/{id}/manual/{runId}":        h.manualCopilotSession,
		"GET /paradox/search":                          h.paradoxSearch,
		"POST /copilot-sets/{id}/execute":              h.executeCopilotSet,
		"POST /copilot-sets/{id}/manual/start":         h.startManualCopilotSet,
		"POST /actions/continue-copilot-set":           h.continueManualCopilotSet,
		"POST /actions/update-core":                    h.requireAdmin(h.updateCore),
		"POST /actions/hot-update-resources":           h.requireAdmin(h.hotUpdateResources),
		"GET /updates/progress":                        h.updateProgress,
		"POST /actions/cancel-update":                  h.requireAdmin(h.cancelUpdate),
		"GET /logs/files":                              h.requireAdmin(h.logFiles),
		"GET /logs/files/{filePath...}":                h.requireAdmin(h.readLogFile),
		"POST /logs/cleanup":                           h.requireAdmin(h.cleanupLogs),
		"GET /device-stats":                            h.deviceStats,
		"GET /clipboard":                               h.getClipboard,
		"POST /clipboard":                              h.setClipboard,
		"GET /custom-tools":                            h.customTools,
		"POST /actions/run-custom-tool":                h.runCustomTool,
		"GET /screen/frame":                            h.screenFrame,
		"POST /screen/screenshot":                      h.screenScreenshot,
		"GET /webrtc/status":                           h.webrtcStatus,
		"POST /webrtc/start":                           h.webrtcStart,
		"POST /webrtc/stop":                            h.webrtcStop,
		"GET /webrtc/devices":                          h.webrtcDevices,
		"GET /webrtc/snapshot":                         h.webrtcSnapshot,
		"GET /manifest":                                h.manifest,
		"GET /openapi.json":                            h.openapi,
	} {
		mux.HandleFunc(pattern, fn)
	}
	h.handler = mux
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	}
	h.handler.ServeHTTP(w, r)
}

func (h *Handler) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p, ok := auth.PrincipalFromContext(r.Context()); ok && !p.IsAdmin() {
			writeError(w, apperrors.WithStatus("AGENT_FORBIDDEN", "需要管理员权限", http.StatusForbidden, false, nil))
			return
		}
		next(w, r)
	}
}

func writeError(w http.ResponseWriter, err error) {
	httpx.Failure(w, httpx.StatusFromError(err), httpx.FromError(err))
}

func respond(w http.ResponseWriter, data any, err error) { respondMsg(w, data, "", err) }

func respondMsg(w http.ResponseWriter, data any, msg string, err error) {
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, data, msg, nil)
}

func parseBoundedInt(raw string, fallback, min, max int) int {
	v, err := strconv.Atoi(raw)
	if raw == "" || err != nil {
		return fallback
	}
	return maxInt(min, minInt(max, v))
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func parsePositiveIntPtr(raw string) *int {
	if v, err := strconv.Atoi(raw); raw != "" && err == nil && v > 0 {
		return &v
	}
	return nil
}

func idempotencyKey(r *http.Request) *string {
	if v := strings.TrimSpace(r.Header.Get("Idempotency-Key")); v != "" {
		return &v
	}
	return nil
}

func decodeJSONError(err error, fallbackCode, fallbackMsg string) error {
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		return apperrors.WithStatus("AGENT_REQUEST_BODY_TOO_LARGE", "请求体超出大小限制", http.StatusRequestEntityTooLarge, false, map[string]any{"maxBytes": maxErr.Limit})
	}
	return apperrors.Validation(fallbackCode, fallbackMsg, nil)
}

func decodeJSONObject(w http.ResponseWriter, r *http.Request) (map[string]any, bool) {
	body, err := parseOptionalJSONObject(r)
	if err != nil {
		writeError(w, err)
		return nil, false
	}
	return body, true
}

func parseOptionalJSONObject(r *http.Request) (map[string]any, error) {
	if r == nil || r.Body == nil {
		return map[string]any{}, nil
	}
	dec := json.NewDecoder(r.Body)
	var raw any
	err := dec.Decode(&raw)
	if errors.Is(err, io.EOF) {
		return map[string]any{}, nil
	}
	if err != nil {
		return nil, decodeJSONError(err, "AGENT_REQUEST_BODY_INVALID", "请求体必须是合法 JSON")
	}
	body, ok := raw.(map[string]any)
	if !ok {
		return nil, apperrors.Validation("AGENT_REQUEST_BODY_INVALID", "请求体必须是 JSON 对象", nil)
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err != nil {
			return nil, decodeJSONError(err, "AGENT_REQUEST_BODY_INVALID", "请求体必须是合法 JSON")
		}
		return nil, apperrors.Validation("AGENT_REQUEST_BODY_INVALID", "请求体必须是单个 JSON 对象", nil)
	}
	return body, nil
}

func decodeOptionalJSON(r *http.Request, target any) error {
	if r == nil || r.Body == nil {
		return nil
	}
	dec := json.NewDecoder(r.Body)
	err := dec.Decode(target)
	if errors.Is(err, io.EOF) {
		return nil
	}
	if err != nil {
		return decodeJSONError(err, "AGENT_REQUEST_BODY_INVALID", "请求体必须是合法 JSON")
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err != nil {
			return decodeJSONError(err, "AGENT_REQUEST_BODY_INVALID", "请求体必须是合法 JSON")
		}
		return apperrors.Validation("AGENT_REQUEST_BODY_INVALID", "请求体必须是单个 JSON 对象", nil)
	}
	return nil
}

func decodeRequiredJSON(r *http.Request, target any, code, msg string) error {
	if r == nil || r.Body == nil {
		return apperrors.Validation(code, msg, nil)
	}
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(target); err != nil {
		return decodeJSONError(err, code, msg)
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err != nil {
			return decodeJSONError(err, code, msg)
		}
		return apperrors.Validation(code, msg, nil)
	}
	return nil
}

func parseWaitForCompletion(body map[string]any, defaultValue bool) (bool, error) {
	value, exists := body["waitForCompletion"]
	if !exists || value == nil {
		return defaultValue, nil
	}
	flag, ok := value.(bool)
	if !ok {
		return false, apperrors.Validation("AGENT_VALIDATION_WAIT_FOR_COMPLETION_INVALID", "waitForCompletion 必须是布尔值", map[string]any{"receivedType": fmt.Sprintf("%T", value)})
	}
	return flag, nil
}

var allowedADBBinaryNames = map[string]struct{}{
	"adb":        {},
	"hd-adb":     {},
	"nox_adb":    {},
	"adb_server": {},
}

func validateADBPathValue(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	if strings.ContainsAny(trimmed, "\x00\r\n\t;|&$`<>'\"") {
		return apperrors.Validation("AGENT_VALIDATION_ADB_PATH_INVALID", "ADB 路径包含非法字符", map[string]any{"adbPath": trimmed})
	}
	normalized := strings.ReplaceAll(trimmed, "\\", "/")
	for _, seg := range strings.Split(normalized, "/") {
		if seg == ".." {
			return apperrors.Validation("AGENT_VALIDATION_ADB_PATH_INVALID", "ADB 路径不能包含上级目录引用", map[string]any{"adbPath": trimmed})
		}
	}
	base := strings.ToLower(path.Base(normalized))
	base = strings.TrimSuffix(base, ".exe")
	if _, ok := allowedADBBinaryNames[base]; !ok {
		return apperrors.Validation("AGENT_VALIDATION_ADB_PATH_INVALID", "ADB 路径必须指向合法的 adb 可执行文件", map[string]any{"adbPath": trimmed})
	}
	return nil
}

func (h *Handler) resolveRequestConnectionFor(r *http.Request, body map[string]any) (appconfig.ResolvedConnection, error) {
	input := map[string]any{}
	for k, v := range r.URL.Query() {
		if len(v) > 0 {
			input[k] = v[0]
		}
	}
	for k, v := range body {
		input[k] = v
	}
	return h.resolveRequestConnection(r, input)
}

func (h *Handler) resolveRequestConnection(r *http.Request, body map[string]any) (appconfig.ResolvedConnection, error) {
	profileID := firstNonEmpty(stringField(body, "profileId"), appconfig.DefaultProfileName)
	if _, err := appconfig.ValidateProfileName(profileID); err != nil {
		return appconfig.ResolvedConnection{}, apperrors.Validation("AGENT_VALIDATION_PROFILE_ID_INVALID", "连接配置名称不合法", map[string]any{"profileId": profileID})
	}
	profile, err := h.app.Profiles.Load(profileID)
	if err != nil {
		return appconfig.ResolvedConnection{}, err
	}
	savedADBPath := firstNonEmpty(stringField(profile, "adb_path"), stringField(profile, "adbPath"))
	requestedADBPath := firstNonEmpty(stringField(body, "adbPath"), stringField(body, "adb_path"))
	if requestedADBPath != "" && (savedADBPath == "" || filepath.Clean(requestedADBPath) != filepath.Clean(savedADBPath)) {
		if r != nil {
			if p, ok := auth.PrincipalFromContext(r.Context()); ok && !p.IsAdmin() {
				return appconfig.ResolvedConnection{}, apperrors.WithStatus("AGENT_FORBIDDEN", "需要管理员权限才能覆盖 ADB 路径", http.StatusForbidden, false, nil)
			}
		}
		if err := validateADBPathValue(requestedADBPath); err != nil {
			return appconfig.ResolvedConnection{}, err
		}
	}
	overrides := map[string]any{}
	for _, key := range []string{"adbPath", "adb_path", "address", "clientType"} {
		if v, ok := body[key]; ok {
			overrides[key] = v
		}
	}
	return appconfig.ResolveConnection(profile, overrides)
}

func (h *Handler) executeTrackedOperation(ctx context.Context, operationID string, input, metadata any, idem *string, action func(context.Context) (any, error)) (agentrun.DTO, bool, error) {
	scope, replayed, err := h.app.Runs.Open(runapp.Request{OperationID: operationID, IdempotencyKey: idem, Input: input, Metadata: metadata})
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	if replayed {
		run, _ := scope.Run()
		return run, true, nil
	}
	run, err := scope.Execute(ctx, action)
	return run, false, err
}

func (h *Handler) executeTrackedOperationBackground(operationID string, input, metadata any, idem *string, action func(context.Context) (any, error)) (agentrun.DTO, bool, error) {
	scope, replayed, err := h.app.Runs.Open(runapp.Request{OperationID: operationID, IdempotencyKey: idem, Input: input, Metadata: metadata})
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	run, _ := scope.Run()
	if replayed {
		return run, true, nil
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Hour)
		defer cancel()
		if _, err := scope.Execute(ctx, action); err != nil {
			h.logger.Warn("background agent run failed", "runId", scope.RunID(), "operationId", operationID, "error", err)
		}
	}()
	return run, false, nil
}

func (h *Handler) runTrackedHTTP(w http.ResponseWriter, r *http.Request, opID string, timeout time.Duration, input, metadata any, successMsg string, action func(context.Context) (any, error)) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	run, replayed, err := h.executeTrackedOperation(ctx, opID, input, metadata, idempotencyKey(r), action)
	if err != nil {
		if run.State == agentrun.StatusFailed || run.State == agentrun.StatusInterrupted {
			sendRunFailureResponse(w, run)
			return
		}
		writeError(w, err)
		return
	}
	sendTrackedRunResponse(w, run, replayed, successMsg)
}

type fightStage struct {
	Stage string
	Times string
}

func normalizeFightStages(body map[string]any) []fightStage {
	raw, ok := body["stages"].([]any)
	if !ok {
		raw = []any{map[string]any{"stage": body["stage"], "times": body["times"]}}
	}
	stages := make([]fightStage, 0, len(raw))
	for _, item := range raw {
		switch typed := item.(type) {
		case string:
			if stage := strings.TrimSpace(typed); stage != "" {
				stages = append(stages, fightStage{Stage: stage})
			}
		case map[string]any:
			stage := strings.TrimSpace(stringField(typed, "stage"))
			if stage == "" {
				continue
			}
			times := ""
			if v, ok := typed["times"]; ok && v != nil {
				times = jsval.StringJSON(v)
			}
			stages = append(stages, fightStage{Stage: stage, Times: times})
		}
	}
	return stages
}

var (
	activityStageAliasPattern = regexp.MustCompile(`(?i)^hd-(\d+)$`)
	fightDropIDPattern        = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	copilotTitleStagePattern  = regexp.MustCompile(`^([A-Z]{2,4}-\d+[A-Z]?)`)
	agentTaskCommandList      = contract.AgentTaskCommands()
	agentTaskCommandSet       = stringSet(agentTaskCommandList)
	agentQueryCommandSet      = stringSet([]string{"activity", "list"})
)

func (h *Handler) replaceActivityStage(stage, clientType string) string {
	match := activityStageAliasPattern.FindStringSubmatch(strings.TrimSpace(stage))
	if len(match) != 2 {
		return stage
	}
	info, err := h.app.Activity.GetStageActivityInfo(context.Background(), clientType, time.Now())
	if err != nil || info == nil || strings.TrimSpace(info.Code) == "" {
		return stage
	}
	return strings.TrimSpace(info.Code) + "-" + match[1]
}

func stringSet(values []string) map[string]struct{} {
	res := make(map[string]struct{}, len(values))
	for _, v := range values {
		res[v] = struct{}{}
	}
	return res
}

func normalizeTaskArgs(value any) ([]string, error) {
	if value == nil {
		return nil, nil
	}
	array, ok := value.([]any)
	if !ok {
		return nil, apperrors.Validation("AGENT_VALIDATION_ARGS_INVALID", "args 必须是数组", map[string]any{"receivedType": fmt.Sprintf("%T", value)})
	}
	args := make([]string, len(array))
	for i, item := range array {
		args[i] = jsval.StringJSON(item)
	}
	return args, nil
}

func normalizeFightDrops(value any) (map[string]any, error) {
	if value == nil || value == "" {
		return nil, nil
	}
	invalid := func() error {
		return apperrors.Validation("AGENT_VALIDATION_DROPS_INVALID", "掉落目标格式应为物品 ID=数量，多个目标用逗号分隔", nil)
	}
	result := map[string]any{}
	add := func(id string, raw any) error {
		count, valid := jsval.FiniteNumber(raw)
		if !fightDropIDPattern.MatchString(id) || !valid || count <= 0 {
			return invalid()
		}
		result[id] = count
		return nil
	}
	switch typed := value.(type) {
	case map[string]any:
		for k, v := range typed {
			if err := add(k, v); err != nil {
				return nil, err
			}
		}
	case string:
		for _, entry := range strings.Split(typed, ",") {
			if entry = strings.TrimSpace(entry); entry == "" {
				continue
			}
			parts := strings.SplitN(entry, "=", 2)
			if len(parts) != 2 {
				return nil, invalid()
			}
			if err := add(strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1])); err != nil {
				return nil, err
			}
		}
	default:
		return nil, invalid()
	}
	if len(result) == 0 {
		return nil, nil
	}
	return result, nil
}

func buildDynamicFightTask(body map[string]any, stages []fightStage, connection appconfig.ResolvedConnection) (map[string]any, error) {
	common := map[string]any{}
	for _, m := range [][2]string{
		{"medicine", "medicine"}, {"medicineExpireDays", "medicine_expire_days"},
		{"expiringMedicine", "expiring_medicine"}, {"stone", "stone"}, {"series", "series"},
	} {
		if raw := body[m[0]]; raw != nil && raw != "" {
			if n, ok := jsval.FiniteNumber(raw); ok {
				common[m[1]] = n
			}
		}
	}
	drops, err := normalizeFightDrops(body["drops"])
	if err != nil {
		return nil, err
	}
	if drops != nil {
		common["drops"] = drops
	}
	for _, m := range [][2]string{{"server", "server"}, {"penguinId", "penguin_id"}, {"yituliuId", "yituliu_id"}} {
		if v := strings.TrimSpace(stringField(body, m[0])); v != "" {
			common[m[1]] = v
		}
	}
	for _, m := range [][2]string{{"DrGrandet", "DrGrandet"}, {"reportToPenguin", "report_to_penguin"}, {"reportToYituliu", "report_to_yituliu"}} {
		if v, ok := body[m[0]].(bool); ok {
			common[m[1]] = v
		}
	}
	tasks := make([]any, 0, len(stages))
	for _, stage := range stages {
		params := map[string]any{"stage": stage.Stage}
		for k, v := range common {
			params[k] = v
		}
		if stage.Times != "" {
			if n, ok := jsval.FiniteNumber(stage.Times); ok {
				params["times"] = n
			}
		}
		tasks = append(tasks, map[string]any{"name": "Agent: 理智作战 (" + stage.Stage + ")", "type": "Fight", "params": params})
	}
	task := map[string]any{"name": "Agent: 理智作战", "type": "Fight", "tasks": tasks}
	if connection.ClientType != "" {
		task["client_type"] = connection.ClientType
	}
	return task, nil
}

func buildFightPlan(body map[string]any, stages []fightStage, taskConfig map[string]any, connection appconfig.ResolvedConnection) map[string]any {
	semanticStages := make([]any, len(stages))
	for i, s := range stages {
		semanticStages[i] = map[string]any{"stage": s.Stage, "times": s.Times}
	}
	semantic := map[string]any{
		"stages": semanticStages, "medicine": body["medicine"], "stone": body["stone"],
		"series": body["series"], "drops": body["drops"], "clientType": connection.ClientType, "server": body["server"],
	}
	for _, k := range []string{"medicineExpireDays", "expiringMedicine"} {
		if v, ok := body[k]; ok {
			semantic[k] = v
		}
	}
	return map[string]any{"command": "run", "taskConfig": taskConfig, "semantic": semantic}
}

func structMap(value any) map[string]any {
	if record, ok := value.(map[string]any); ok {
		return record
	}
	data, err := json.Marshal(value)
	if err != nil {
		return map[string]any{}
	}
	var record map[string]any
	if json.Unmarshal(data, &record) != nil {
		return map[string]any{}
	}
	return record
}

func sendRunResponse(w http.ResponseWriter, run agentrun.DTO, replayed, accepted bool, extra map[string]any) {
	msg := "操作成功"
	if accepted {
		msg = "任务已接受"
	}
	sendRunResponseMessage(w, run, replayed, accepted, extra, msg)
}

func sendRunResponseMessage(w http.ResponseWriter, run agentrun.DTO, replayed, accepted bool, extra map[string]any, message string) {
	w.Header().Set("X-La-Pluma-Run-Id", run.RunID)
	w.Header().Set("Idempotency-Replayed", strconv.FormatBool(replayed))
	data := map[string]any{"runId": run.RunID, "state": run.State, "pollUrl": run.Links.Self, "stopUrl": run.Links.Stop, "run": run}
	for k, v := range extra {
		data[k] = v
	}
	status := http.StatusOK
	if accepted {
		status = http.StatusAccepted
		if run.Links.Self != "" {
			w.Header().Set("Location", run.Links.Self)
		}
	}
	httpx.Success(w, status, data, message, map[string]any{"runId": run.RunID, "idempotentReplay": replayed})
}

func sendTrackedRunResponse(w http.ResponseWriter, run agentrun.DTO, replayed bool, message string) {
	if run.State == agentrun.StatusFailed || run.State == agentrun.StatusInterrupted {
		sendRunFailureResponse(w, run)
		return
	}
	if run.State == agentrun.StatusStopped {
		message = "任务已终止"
	}
	sendRunResponseMessage(w, run, replayed, false, structMap(run.Result), message)
}

func sendRunFailureResponse(w http.ResponseWriter, run agentrun.DTO) {
	code, message, status, retryable := "AGENT_RUN_FAILED", "Agent run 执行失败", http.StatusInternalServerError, false
	details := map[string]any{}
	if run.Error != nil {
		code = firstNonEmpty(run.Error.Code, code)
		message = firstNonEmpty(run.Error.Message, message)
		if run.Error.StatusCode > 0 {
			status = run.Error.StatusCode
		}
		retryable = run.Error.Retryable
		for k, v := range run.Error.Details {
			details[k] = v
		}
	}
	details["runId"], details["run"] = run.RunID, run
	w.Header().Set("X-La-Pluma-Run-Id", run.RunID)
	httpx.Failure(w, status, &httpx.APIError{Code: code, Message: message, Retryable: retryable, Details: details})
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func stringField(record map[string]any, key string) string { return jsval.Text(record[key]) }

func mapField(value any) map[string]any {
	if record := jsval.Record(value); record != nil {
		return record
	}
	return map[string]any{}
}

func injectConnectionOptions(options map[string]any, connection appconfig.ResolvedConnection) {
	if _, ok := options["clientType"]; !ok {
		if _, ok := options["client_type"]; !ok && connection.ClientType != "" {
			options["clientType"] = connection.ClientType
		}
	}
	if _, ok := options["address"]; !ok && connection.Address != "" {
		options["address"] = connection.Address
	}
}

func intSlice(value any) []int {
	array := jsval.Array(value)
	out := make([]int, 0, len(array))
	for _, item := range array {
		if n, ok := jsval.Numeric(item); ok {
			out = append(out, int(n))
		}
	}
	return out
}

func intField(record map[string]any, key string) int {
	if n, ok := jsval.Numeric(record[key]); ok {
		return int(n)
	}
	return 0
}
