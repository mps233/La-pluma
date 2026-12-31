package agentapi

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/app"
	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	appconfig "github.com/mps233/la-pluma/go/internal/app/config"
	maaapp "github.com/mps233/la-pluma/go/internal/app/maa"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/updates"
	"github.com/mps233/la-pluma/go/internal/contract"
	"github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/adb"
	"github.com/mps233/la-pluma/go/internal/infra/maa/logtail"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

func (h *Handler) status(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	api := map[string]any{"name": "la-pluma-agent-api", "version": apiVersion, "manifest": "/api/agent/manifest", "openapi": "/api/agent/openapi.json"}
	task, schedule := h.app.TaskStatus(), h.app.Scheduler.ExecutionStatus()
	current, hasRun := h.app.CurrentRun()
	taskPayload := taskStatusPayload(h.app, task, schedule, current, hasRun)

	slimParam := r.URL.Query().Get("slim")
	slim := slimParam == "true" || slimParam == "1"

	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	var (
		versionInfo updates.MaaVersionInfo
		versionErr  error
		devices     []adb.Device
		deviceErr   error
		wg          sync.WaitGroup
	)
	wg.Add(1)
	go func() { defer wg.Done(); versionInfo, versionErr = h.app.Updates.GetVersion(ctx) }()
	if !slim {
		wg.Add(1)
		go func() { defer wg.Done(); devices, deviceErr = adb.New(conn.ADBPath).Devices(ctx) }()
	}
	wg.Wait()

	var maaVersion any
	if versionErr == nil {
		maaVersion = versionInfo
	}
	connPayload := map[string]any{"adbPath": conn.ADBPath, "address": conn.Address, "clientType": conn.ClientType}
	maa := map[string]any{"version": maaVersion, "task": taskPayload}
	if slim {
		httpx.Success(w, http.StatusOK, map[string]any{"api": api, "maa": maa, "connection": connPayload}, "", nil)
		return
	}
	connected := false
	deviceList := make([]any, 0, len(devices))
	for _, d := range devices {
		if d.Serial == conn.Address && d.State == "device" {
			connected = true
		}
		deviceList = append(deviceList, map[string]any{"serial": d.Serial, "state": d.State, "model": d.Model})
	}
	recs := make([]string, 0, 2)
	if deviceErr != nil || !connected {
		recs = append(recs, "模拟器未连接，请检查 ADB 路径与地址")
	}
	if versionErr != nil {
		recs = append(recs, "无法读取 MaaCore 版本，请在设置页安装或更新 MaaCore")
	}
	preview := h.app.WebRTC.Status()
	screen := map[string]any{"previewRunning": preview["serverRunning"], "width": preview["width"], "height": preview["height"]}
	if addr, ok := preview["address"]; ok {
		screen["address"] = addr
	}
	httpx.Success(w, http.StatusOK, map[string]any{
		"api": api, "maa": maa, "connection": connPayload,
		"device":          map[string]any{"connected": connected, "adbPath": conn.ADBPath, "address": conn.Address, "devices": deviceList},
		"screen":          screen,
		"schedule":        schedule,
		"recommendations": recs,
	}, "", nil)
}

func (h *Handler) currentRun(w http.ResponseWriter, r *http.Request) {
	task, schedule := h.app.TaskStatus(), h.app.Scheduler.ExecutionStatus()
	current, ok := h.app.CurrentRun()
	var run, lastRun any
	if ok {
		run = current
	}
	if last, hasLast := h.app.LatestTerminalRun(); hasLast {
		lastRun = last
	}
	httpx.Success(w, http.StatusOK, map[string]any{
		"isRunning": task.IsRunning || schedule.IsRunning,
		"taskName":  runStatusTaskName(task, schedule, current, ok),
		"task":      taskStatusPayload(h.app, task, schedule, current, ok),
		"schedule":  schedule, "run": run, "lastRun": lastRun, "lease": h.app.LeaseSnapshot(),
	}, "", nil)
}

func (h *Handler) getRun(w http.ResponseWriter, r *http.Request) {
	runID := r.PathValue("runId")
	run, ok := h.app.Runs.Get(runID)
	if !ok {
		writeError(w, apperrors.NotFound("AGENT_RUN_NOT_FOUND", "未找到 Agent run: "+runID, map[string]any{"runId": runID}))
		return
	}
	httpx.Success(w, http.StatusOK, run, "", nil)
}

func (h *Handler) stopRun(w http.ResponseWriter, r *http.Request) {
	runID := r.PathValue("runId")
	scope, ok := h.app.Runs.Scope(runID)
	if !ok {
		writeError(w, apperrors.NotFound("AGENT_RUN_NOT_FOUND", "未找到 Agent run: "+runID, map[string]any{"runId": runID}))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	outcome, err := scope.Stop(ctx, runapp.StopRequest{
		CancelResult: map[string]any{"canceled": true},
		StopResult:   map[string]any{"stopped": true},
		StopProcess:  func(stopCtx context.Context) error { return h.app.MAAService.Stop(stopCtx) },
	})
	if err != nil {
		writeError(w, err)
		return
	}
	switch {
	case outcome.AlreadyTerminal:
		httpx.Success(w, http.StatusOK, map[string]any{"stopped": false, "alreadyTerminal": true, "run": outcome.Run}, "任务已经结束", nil)
	case outcome.Canceled:
		httpx.Success(w, http.StatusOK, map[string]any{"stopped": true, "acceptedRunCanceled": true, "run": outcome.Run}, "已取消尚未开始的执行", nil)
	case outcome.NotStoppable:
		httpx.Success(w, http.StatusOK, map[string]any{"stopped": false, "run": outcome.Run}, "任务未在运行", nil)
	default:
		httpx.Success(w, http.StatusOK, map[string]any{"stopped": true, "run": outcome.Run}, "任务已停止", nil)
	}
}

func (h *Handler) taskStatus(w http.ResponseWriter, r *http.Request) {
	task, schedule := h.app.TaskStatus(), h.app.Scheduler.ExecutionStatus()
	current, ok := h.app.CurrentRun()
	payload := taskStatusPayload(h.app, task, schedule, current, ok)
	if reading, ok, err := h.app.MAAService.LatestSanity(r.Context()); err == nil && ok {
		payload["sanity"] = map[string]any{"current": reading.Current, "max": reading.Max, "reportAt": reading.ReportAt}
	}
	if progress, ok, err := h.app.MAAService.LatestRoguelikeProgress(r.Context()); err == nil && ok {
		taskType, _ := payload["taskType"].(string)
		isRoguelikeRunning := (task.IsRunning || schedule.IsRunning) && maaapp.IsLongTask(taskType, "")
		if !isRoguelikeRunning && progress.Status == "running" {
			progress.Status = terminalRoguelikeProgressStatus(h.app)
		}
		payload["roguelikeProgress"] = progress
	}
	httpx.Success(w, http.StatusOK, payload, "", nil)
}

func terminalRoguelikeProgressStatus(application *app.App) string {
	last, ok := application.LatestTerminalRun()
	if !ok {
		return "completed"
	}
	meta, _ := last.Metadata.(map[string]any)
	taskType, _ := meta["taskType"].(string)
	if !maaapp.IsLongTask(taskType, "") {
		return "completed"
	}
	switch last.State {
	case agentrun.StatusFailed, agentrun.StatusInterrupted:
		return "failed"
	case agentrun.StatusStopped:
		return "stopped"
	default:
		return "completed"
	}
}

func runStatusTaskName(task app.TaskStatus, schedule scheduler.ExecutionStatus, run agentrun.DTO, hasRun bool) string {
	if schedule.IsRunning && schedule.CurrentTask != nil && *schedule.CurrentTask != "" {
		return *schedule.CurrentTask
	}
	if task.TaskName != "" {
		return task.TaskName
	}
	if hasRun {
		if rec, ok := run.Metadata.(map[string]any); ok {
			if name, ok := rec["taskName"].(string); ok && name != "" {
				return name
			}
		}
	}
	return ""
}

func taskStatusPayload(application *app.App, task app.TaskStatus, schedule scheduler.ExecutionStatus, run agentrun.DTO, hasRun bool) map[string]any {
	var startTime int64
	if schedule.StartTime != nil {
		startTime = *schedule.StartTime
	} else if hasRun && run.StartedAt != nil {
		if parsed, err := time.Parse(time.RFC3339, *run.StartedAt); err == nil {
			startTime = parsed.UnixMilli()
		}
	}
	currentStage, currentMode, currentStep, totalSteps := "", "", schedule.CurrentStep, schedule.TotalSteps
	if schedule.CurrentTask != nil {
		currentStage = *schedule.CurrentTask
	}
	taskType := ""
	if hasRun {
		if progress, ok := run.Progress.(map[string]any); ok {
			if currentStage == "" {
				currentStage, _ = progress["currentStage"].(string)
			}
			currentMode, _ = progress["currentMode"].(string)
			if currentStep <= 0 {
				if _, exists := progress["currentStep"]; exists {
					currentStep = intField(progress, "currentStep")
				}
			}
			if totalSteps <= 0 {
				if _, exists := progress["totalSteps"]; exists {
					totalSteps = intField(progress, "totalSteps")
				}
			}
		}
		if rec, ok := run.Metadata.(map[string]any); ok {
			taskType, _ = rec["taskType"].(string)
		}
	}
	stopRequested := schedule.ShouldStop || task.StopRequested || (hasRun && run.State == agentrun.StatusStopping)
	data := map[string]any{
		"isRunning": task.IsRunning || schedule.IsRunning, "taskName": runStatusTaskName(task, schedule, run, hasRun),
		"taskType": taskType, "startTime": startTime, "currentStage": currentStage, "currentMode": currentMode,
		"currentStep": currentStep, "totalSteps": totalSteps, "stopRequested": stopRequested,
		"pid": task.PID, "logs": application.Logs.Recent(50),
	}
	if hasRun {
		data["runId"], data["operationId"] = run.RunID, run.OperationID
	}
	if schedule.ScheduleID != nil {
		data["scheduleId"] = *schedule.ScheduleID
	}
	return data
}

func (h *Handler) manifest(w http.ResponseWriter, r *http.Request) {
	httpx.Success(w, http.StatusOK, contract.Manifest(), "", nil)
}

func (h *Handler) openapi(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(contract.OpenAPI())
}

func (h *Handler) parseWaitAndConnection(w http.ResponseWriter, r *http.Request, body map[string]any) (bool, appconfig.ResolvedConnection, bool) {
	wait, err := parseWaitForCompletion(body, true)
	if err != nil {
		writeError(w, err)
		return false, appconfig.ResolvedConnection{}, false
	}
	conn, err := h.resolveRequestConnection(r, body)
	if err != nil {
		writeError(w, err)
		return false, appconfig.ResolvedConnection{}, false
	}
	return wait, conn, true
}

func (h *Handler) startGame(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	wait, conn, ok := h.parseWaitAndConnection(w, r, body)
	if !ok {
		return
	}
	accountName := stringField(body, "accountName")
	startEnabled := true
	if v, ok := body["startGameEnabled"].(bool); ok {
		startEnabled = v
	}
	run, replayed, err := h.app.MAAService.StartGameWithOptions(context.Background(), maaapp.StartGameOptions{
		ClientType: conn.ClientType, Address: conn.Address, AccountName: accountName,
		StartGameEnabled: startEnabled, Wait: wait, IdempotencyKey: idempotencyKey(r),
	})
	if err != nil {
		writeError(w, err)
		return
	}
	sendRunResponse(w, run, replayed, !wait, map[string]any{
		"action": "start-game", "clientType": conn.ClientType, "address": conn.Address,
		"accountName": accountName, "startGameEnabled": startEnabled,
	})
}

func (h *Handler) runTask(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	wait, conn, ok := h.parseWaitAndConnection(w, r, body)
	if !ok {
		return
	}
	if taskConfig := body["taskConfig"]; taskConfig != nil {
		if text, ok := taskConfig.(string); ok {
			var parsed any
			if json.Unmarshal([]byte(text), &parsed) == nil {
				taskConfig = parsed
			}
		}
		if rec, ok := taskConfig.(map[string]any); ok {
			if _, exists := rec["client_type"]; !exists {
				rec["client_type"] = conn.ClientType
			}
		}
		run, replayed, err := h.app.MAAService.RunTaskWithOptions(context.Background(), taskConfig, wait, idempotencyKey(r), maaapp.RunTaskOptions{Address: conn.Address})
		if err != nil {
			writeError(w, err)
			return
		}
		sendRunResponse(w, run, replayed, !wait, nil)
		return
	}
	command := strings.TrimSpace(stringField(body, "command"))
	if _, allowed := agentTaskCommandSet[command]; !allowed {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_COMMAND_NOT_ALLOWED", "不允许的 command: "+command, map[string]any{"command": command, "allowed": agentTaskCommandList}))
		return
	}
	args, err := normalizeTaskArgs(body["args"])
	if err != nil {
		writeError(w, err)
		return
	}
	runCtx := context.Background()
	if _, query := agentQueryCommandSet[command]; query {
		wait = true
		runCtx = r.Context()
	}
	taskName := firstNonEmpty(stringField(body, "taskName"), "Agent: "+command)
	taskType := firstNonEmpty(stringField(body, "taskType"), "agent")
	run, replayed, err := h.app.MAAService.Run(runCtx, maaapp.RunRequest{
		OperationID: "run_task", Command: command, Args: args, TaskName: taskName, TaskType: taskType,
		Wait: wait, Input: body, Metadata: map[string]any{"taskName": taskName, "taskType": taskType}, IdempotencyKey: idempotencyKey(r),
	})
	if err != nil {
		writeError(w, err)
		return
	}
	sendRunResponse(w, run, replayed, !wait, nil)
}

func (h *Handler) fight(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	wait, conn, ok := h.parseWaitAndConnection(w, r, body)
	if !ok {
		return
	}
	stages := normalizeFightStages(body)
	for i := range stages {
		stages[i].Stage = h.replaceActivityStage(stages[i].Stage, conn.ClientType)
	}
	if len(stages) == 0 {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_MISSING_STAGES", "至少需要一个有效关卡", map[string]any{"fightOptions": body}))
		return
	}
	taskConfig, err := buildDynamicFightTask(body, stages, conn)
	if err != nil {
		writeError(w, err)
		return
	}
	plan := buildFightPlan(body, stages, taskConfig, conn)
	if dryRun, _ := body["dryRun"].(bool); dryRun {
		httpx.Success(w, http.StatusOK, map[string]any{"plan": plan}, "Dry run only", map[string]any{"dryRun": true})
		return
	}
	effectiveWait := wait || len(stages) > 1
	run, replayed, err := h.app.MAAService.RunTaskWithOptions(context.Background(), taskConfig, effectiveWait, idempotencyKey(r), maaapp.RunTaskOptions{OperationID: "fight", Address: conn.Address})
	if err != nil {
		writeError(w, err)
		return
	}
	sendRunResponse(w, run, replayed, !effectiveWait, map[string]any{"plan": plan})
}

func (h *Handler) stopActions(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	requestedRunID := strings.TrimSpace(stringField(body, "runId"))
	stopOpID := ""
	if requestedRunID != "" {
		requested, ok := h.app.Runs.Get(requestedRunID)
		if !ok {
			writeError(w, apperrors.WithStatus("AGENT_RUN_NOT_FOUND", "未找到 Agent run: "+requestedRunID, http.StatusNotFound, false, map[string]any{"runId": requestedRunID}))
			return
		}
		if requested.State.Terminal() {
			if requested.OperationID == "webrtc_start" {
				if running, _ := h.app.WebRTC.Status()["serverRunning"].(bool); running && h.app.WebRTC.Stop(ctx) == nil {
					httpx.Success(w, http.StatusOK, map[string]any{"stopped": true, "webrtcStopped": true, "run": requested}, "实时预览已停止", nil)
					return
				}
			}
			httpx.Success(w, http.StatusOK, map[string]any{"stopped": false, "alreadyTerminal": true, "run": requested}, "任务已经结束", nil)
			return
		}
		if requested.State == agentrun.StatusWaiting {
			if stopped, ok := h.app.Copilot.Manual().StopManualSetRun(requestedRunID); ok {
				scope, exists := h.app.Runs.Scope(requestedRunID)
				if !exists {
					writeError(w, apperrors.WithStatus("AGENT_RUN_NOT_FOUND", "未找到 Agent run: "+requestedRunID, http.StatusNotFound, false, map[string]any{"runId": requestedRunID}))
					return
				}
				outcome, err := scope.Stop(ctx, runapp.StopRequest{StopResult: stopped})
				respondMsg(w, map[string]any{"stopped": true, "run": outcome.Run}, "手动作业集已停止", err)
				return
			}
		}
		stopOpID = requested.OperationID
		if requested.State == agentrun.StatusAccepted {
			writeError(w, apperrors.WithStatus("AGENT_RUN_NOT_STARTED", "目标 run 尚未获得执行权，未发送终止命令", http.StatusConflict, true, map[string]any{"requestedRunId": requestedRunID, "state": requested.State}))
			return
		}
		if current, hasCurrent := h.app.Runs.Current(); !hasCurrent || current.RunID != requestedRunID {
			details := map[string]any{"requestedRunId": requestedRunID}
			if hasCurrent {
				details["currentRunId"] = current.RunID
			}
			writeError(w, apperrors.WithStatus("AGENT_RUN_NOT_CURRENT", "目标 run 不是当前执行，未发送终止命令", http.StatusConflict, false, details))
			return
		}
	}
	if stopOpID == "" {
		if current, ok := h.app.Runs.Current(); ok {
			stopOpID = current.OperationID
		}
	}
	outcome := h.app.MAAService.StopCurrent(ctx)
	scheduleStopped := h.app.Scheduler.Stop(ctx)
	webrtcStopped := stopOpID == "webrtc_start" && h.app.WebRTC.Stop(ctx) == nil
	stopRequested := outcome.Success || scheduleStopped || webrtcStopped

	var run any
	if requestedRunID != "" {
		if r, ok := h.app.Runs.Get(requestedRunID); ok {
			run = r
		}
	} else if current, ok := h.app.Runs.Current(); ok {
		run = current
	}
	msg := "当前没有可终止的任务"
	if stopRequested {
		msg = "已发送终止请求"
	}
	httpx.Success(w, http.StatusOK, map[string]any{
		"task":            map[string]any{"success": outcome.Success, "message": outcome.Message},
		"scheduleStopped": scheduleStopped, "webrtcStopped": webrtcStopped, "stopRequested": stopRequested, "run": run,
	}, msg, nil)
}

func (h *Handler) version(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	info, err := h.app.Updates.GetVersion(ctx)
	if err != nil {
		writeError(w, apperrors.WithStatus("AGENT_MAA_VERSION_UNAVAILABLE", "无法读取 MAA 版本", http.StatusServiceUnavailable, true, nil))
		return
	}
	httpx.Success(w, http.StatusOK, info, "", nil)
}

func (h *Handler) deviceStats(w http.ResponseWriter, r *http.Request) {
	conn, err := h.resolveRequestConnectionFor(r, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	stats, err := h.app.WebRTC.DeviceStatsWithConnection(ctx, conn.ADBPath, conn.Address)
	if err != nil {
		httpx.Success(w, http.StatusOK, nil, "", nil)
		return
	}
	httpx.Success(w, http.StatusOK, stats, "", nil)
}

// --- Logs ---

func (h *Handler) recentLogs(w http.ResponseWriter, r *http.Request) {
	lines := parseBoundedInt(r.URL.Query().Get("lines"), 80, 1, 500)
	after, _ := strconv.ParseInt(r.URL.Query().Get("afterSequence"), 10, 64)
	httpx.Success(w, http.StatusOK, h.app.Logs.RecentAfter(lines, after), "", nil)
}

func (h *Handler) clearLogs(w http.ResponseWriter, r *http.Request) {
	h.app.Logs.Clear()
	httpx.Success(w, http.StatusOK, map[string]any{"cleared": true}, "日志已清空", nil)
}

func (h *Handler) maaCallbacks(w http.ResponseWriter, r *http.Request) {
	lines := parseBoundedInt(r.URL.Query().Get("lines"), 2000, 1, 5000)
	logPath := h.app.Config().Paths.MaaLogPath()
	data, err := logtail.ReadTail(logPath, maaCallbackTailBytes)
	if err != nil {
		recent := h.app.MAAService.RecentCallbacks(lines)
		if len(recent) == 0 {
			writeError(w, apperrors.WithStatus("AGENT_MAA_LOG_UNAVAILABLE", "无法读取 MAA 日志", http.StatusNotFound, true, map[string]any{"logPath": logPath}))
			return
		}
		payload := map[string]any{"content": strings.Join(recent, "\n"), "logPath": logPath, "totalLines": len(recent), "returnedLines": len(recent)}
		if reading, ok, err := h.app.MAAService.LatestSanity(r.Context()); err == nil && ok {
			payload["sanity"] = reading
		}
		httpx.Success(w, http.StatusOK, payload, "", nil)
		return
	}
	all := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
	if len(all) > 1 && !strings.Contains(all[0], "Assistant::append_callback") {
		all = all[1:]
	}
	if len(all) > lines {
		all = all[len(all)-lines:]
	}
	payload := map[string]any{"content": strings.Join(all, "\n"), "logPath": logPath, "totalLines": len(all), "returnedLines": len(all)}
	if reading, ok, err := h.app.MAAService.LatestSanity(r.Context()); err == nil && ok {
		payload["sanity"] = reading
	}
	httpx.Success(w, http.StatusOK, payload, "", nil)
}

type logEntry struct {
	name    string
	path    string
	size    int64
	modTime time.Time
}

func walkLogFiles(dir string) ([]logEntry, int64) {
	var files []logEntry
	var total int64
	_ = filepath.Walk(dir, func(path string, info os.FileInfo, err error) error {
		if err == nil && info != nil && info.Mode().IsRegular() && strings.HasSuffix(info.Name(), ".log") {
			files = append(files, logEntry{info.Name(), path, info.Size(), info.ModTime()})
			total += info.Size()
		}
		return nil
	})
	return files, total
}

func isPathWithinDir(target, dir string) bool {
	rel, err := filepath.Rel(filepath.Clean(dir), filepath.Clean(target))
	if err != nil {
		return false
	}
	return rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator)) && !filepath.IsAbs(rel)
}

func (h *Handler) logFiles(w http.ResponseWriter, r *http.Request) {
	entries, _ := walkLogFiles(h.app.Config().Paths.MaaLogDir())
	files := make([]map[string]any, 0, len(entries))
	for _, f := range entries {
		files = append(files, map[string]any{"name": f.name, "path": f.path, "size": f.size, "modified": f.modTime.UTC().Format(time.RFC3339)})
	}
	sort.Slice(files, func(i, j int) bool { return files[i]["modified"].(string) > files[j]["modified"].(string) })
	httpx.Success(w, http.StatusOK, files, "", nil)
}

func (h *Handler) readLogFile(w http.ResponseWriter, r *http.Request) {
	dir := filepath.Clean(h.app.Config().Paths.MaaLogDir())
	rawPath := r.PathValue("filePath")
	if strings.TrimSpace(rawPath) == "" {
		writeError(w, apperrors.Validation("AGENT_LOG_PATH_INVALID", "日志路径不合法", nil))
		return
	}
	target := rawPath
	if !filepath.IsAbs(target) {
		target = filepath.Join(dir, target)
	}
	target = filepath.Clean(target)
	if !isPathWithinDir(target, dir) {
		writeError(w, apperrors.Validation("AGENT_LOG_PATH_INVALID", "日志路径不合法", nil))
		return
	}
	realDir, err := filepath.EvalSymlinks(dir)
	if err != nil {
		writeError(w, apperrors.NotFound("AGENT_MAA_LOG_UNAVAILABLE", "日志文件不存在", nil))
		return
	}
	realTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		if os.IsNotExist(err) {
			writeError(w, apperrors.NotFound("AGENT_MAA_LOG_UNAVAILABLE", "日志文件不存在", nil))
			return
		}
		writeError(w, apperrors.Validation("AGENT_LOG_PATH_INVALID", "日志路径不合法", nil))
		return
	}
	if !isPathWithinDir(realTarget, realDir) {
		writeError(w, apperrors.Validation("AGENT_LOG_PATH_INVALID", "日志路径不合法", nil))
		return
	}
	info, err := os.Stat(realTarget)
	if err != nil || !info.Mode().IsRegular() {
		writeError(w, apperrors.NotFound("AGENT_MAA_LOG_UNAVAILABLE", "日志文件不存在", nil))
		return
	}
	data, err := logtail.ReadTail(realTarget, maaCallbackTailBytes)
	if err != nil {
		writeError(w, apperrors.NotFound("AGENT_MAA_LOG_UNAVAILABLE", "日志文件不存在", nil))
		return
	}
	lines := parseBoundedInt(r.URL.Query().Get("lines"), 1000, 1, 5000)
	all := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
	total := len(all)
	if total > lines {
		all = all[total-lines:]
	}
	httpx.Success(w, http.StatusOK, map[string]any{"path": target, "content": strings.Join(all, "\n"), "totalLines": total, "returnedLines": len(all)}, "", nil)
}

func (h *Handler) cleanupLogs(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	maxMB := intField(body, "maxSizeMB")
	if maxMB <= 0 {
		maxMB = 10
	}
	files, total := walkLogFiles(h.app.Config().Paths.MaaLogDir())
	sort.Slice(files, func(i, j int) bool { return files[i].modTime.Before(files[j].modTime) })
	limit, removed, freed := int64(maxMB)*1024*1024, 0, int64(0)
	for _, f := range files {
		if total <= limit {
			break
		}
		if os.Remove(f.path) == nil {
			removed++
			freed += f.size
			total -= f.size
		}
	}
	httpx.Success(w, http.StatusOK, map[string]any{"removed": removed, "freedBytes": freed, "remainingBytes": total}, "日志清理完成", nil)
}
