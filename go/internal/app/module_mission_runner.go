package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/copilot"
	maaapp "github.com/mps233/la-pluma/go/internal/app/maa"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

type moduleMissionRunner struct {
	paths    config.Paths
	logger   *slog.Logger
	training *training.Service
	copilot  *copilot.Service
	maa      *maaapp.Service
}

func (r moduleMissionRunner) RunPendingModuleMissions(ctx context.Context, defaults scheduler.ConnectionDefaults) ([]scheduler.ModuleMissionRunOutcome, bool) {
	if r.training == nil || r.copilot == nil || r.maa == nil {
		return nil, false
	}
	pending, enabled := r.training.PendingModuleMissions()
	if !enabled || len(pending) == 0 {
		return nil, false
	}
	ownedNames := r.loadOwnedOperatorNames()
	hasBox := len(ownedNames) > 0
	clientType := strings.TrimSpace(defaults.ClientType)
	if clientType == "" {
		clientType = scheduler.DefaultClientType
	}

	outcomes := make([]scheduler.ModuleMissionRunOutcome, 0, len(pending))
	for _, item := range pending {
		if ctx.Err() != nil {
			return outcomes, true
		}
		outcome, stopped := r.runSingleModuleMission(ctx, item, ownedNames, hasBox, clientType, defaults.Address)
		outcomes = append(outcomes, outcome)
		if stopped {
			return outcomes, true
		}
	}
	return outcomes, false
}

func (r moduleMissionRunner) runSingleModuleMission(
	ctx context.Context,
	item training.EnrichedModuleQueueItem,
	ownedNames map[string]bool,
	hasBox bool,
	clientType, address string,
) (scheduler.ModuleMissionRunOutcome, bool) {
	opName := strings.TrimSpace(item.Operator.Name)
	taskName := fmt.Sprintf("模组解锁任务 (%s·%s模组)", opName, item.Module.TypeLabel)

	stageID, stageCode := "", ""
	for _, ms := range item.Module.Missions {
		if stageID == "" && strings.TrimSpace(ms.JumpStageID) != "" {
			stageID = strings.TrimSpace(ms.JumpStageID)
		}
		if stageCode == "" && strings.TrimSpace(ms.JumpStageCode) != "" {
			stageCode = strings.TrimSpace(ms.JumpStageCode)
		}
	}
	if stageCode == "" && stageID == "" {
		stageID = "main_01-07"
		stageCode = "1-7"
	}
	loopTimes := training.InferModuleMissionLoopTimes(item.Module.Missions)

	cand, findErr := r.findBestCopilot(ctx, stageID, opName, item.Module.Name, ownedNames, hasBox)
	if findErr != nil {
		if errors.Is(findErr, context.Canceled) {
			return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: stageCode, Times: loopTimes, Status: "skipped", Message: "已终止"}, true
		}
		msg := findErr.Error()
		_ = r.training.RecordModuleMissionOutcome(item.ID, false, "", msg)
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: stageCode, Times: loopTimes, Status: "skipped", Message: msg}, false
	}

	if stageCode == "" {
		stageCode = cand.stageCode
	}
	navTasks, nav, navErr := training.PrepareModuleMissionNavigationTasksWithDataDir(stageCode, r.paths.MaaResourceDir(), r.paths.MaaUserResourceDir(), r.paths.DataDir, clientType)
	if navErr != nil {
		msg := navErr.Error()
		_ = r.training.RecordModuleMissionOutcome(item.ID, false, cand.uri, msg)
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: stageCode, Times: loopTimes, Status: "failed", Message: msg, Error: msg}, false
	}

	localFiles, prepErr := r.prepareRepeatFiles(ctx, item.ID, cand.id, loopTimes)
	if prepErr != nil {
		msg := prepErr.Error()
		_ = r.training.RecordModuleMissionOutcome(item.ID, false, cand.uri, msg)
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: nav.StageCode, Times: loopTimes, Status: "failed", Message: msg, Error: msg}, false
	}

	// Run navigation as its own MaaCore batch first. MaaCore keeps executing subsequent
	// TaskChains in the same batch even after an earlier Custom navigation TaskChainError,
	// which previously caused Copilot to spin for ~20 minutes on the wrong screen.
	navCfg := training.BuildModuleMissionNavigationTaskConfig(navTasks, nav.StageCode, taskName, clientType, address)
	navCtx, cancelNav := context.WithTimeout(ctx, 4*time.Minute)
	navDTO, _, navRunErr := r.maa.RunTaskWithOptions(navCtx, navCfg, true, nil, maaapp.RunTaskOptions{
		Address:      address,
		UserResource: true,
	})
	cancelNav()
	if ctx.Err() != nil || navDTO.State == domainrun.StatusStopped || navDTO.State == domainrun.StatusStopping {
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: nav.StageCode, Times: loopTimes, Status: "skipped", Message: "任务已被用户终止"}, true
	}
	if navRunErr != nil || navDTO.State == domainrun.StatusFailed || navDTO.State == domainrun.StatusInterrupted {
		msg := classifyModuleMissionFailure(nav.StageCode, nav.ZoneName, navRunErr, navDTO)
		_ = r.training.RecordModuleMissionOutcome(item.ID, false, cand.uri, msg)
		r.recoverHomeAfterFailure(ctx, clientType, address)
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: nav.StageCode, Times: loopTimes, Status: "failed", Message: msg, Error: msg}, false
	}

	taskConfig := training.BuildModuleMissionCopilotOnlyTaskConfig(localFiles, nav.StageCode, taskName, clientType, address)
	dto, _, runErr := r.maa.RunTaskWithOptions(ctx, taskConfig, true, nil, maaapp.RunTaskOptions{
		Address:      address,
		UserResource: true,
	})
	if ctx.Err() != nil || dto.State == domainrun.StatusStopped || dto.State == domainrun.StatusStopping {
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: nav.StageCode, Times: loopTimes, Status: "skipped", Message: "任务已被用户终止"}, true
	}
	if runErr != nil || dto.State == domainrun.StatusFailed || dto.State == domainrun.StatusInterrupted {
		msg := classifyModuleMissionFailure(nav.StageCode, nav.ZoneName, runErr, dto)
		_ = r.training.RecordModuleMissionOutcome(item.ID, false, cand.uri, msg)
		r.recoverHomeAfterFailure(ctx, clientType, address)
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: nav.StageCode, Times: loopTimes, Status: "failed", Message: msg, Error: msg}, false
	}

	_ = r.training.RecordModuleMissionOutcome(item.ID, true, cand.uri, "")
	return scheduler.ModuleMissionRunOutcome{
		TaskName: taskName,
		Stage:    nav.StageCode,
		Times:    loopTimes,
		Status:   "success",
		Message:  fmt.Sprintf("已自动导航至 %s 完成 %d 次（%s）", nav.StageCode, loopTimes, cand.uri),
	}, false
}

type moduleMissionCopilotPick struct {
	id             string
	uri            string
	stageCode      string
	mentionsModule bool
	canRun         bool
	views          float64
}

func (r moduleMissionRunner) findBestCopilot(ctx context.Context, stageID, opName, modName string, ownedNames map[string]bool, hasBox bool) (moduleMissionCopilotPick, error) {
	prts := r.copilot.PRTS()
	var rawItems []any
	var queryErr error
	if stageID != "" {
		rawItems, queryErr = prts.QueryCopilotsWithDocument(ctx, stageID, opName, 1, 15, "views")
	}
	if len(rawItems) == 0 {
		fb, err := prts.QueryCopilotsWithDocument(ctx, "", opName+"模组任务", 1, 15, "views")
		if err == nil && len(fb) > 0 {
			rawItems = fb
			queryErr = nil
		} else if queryErr == nil {
			queryErr = err
		}
	}
	if len(rawItems) == 0 {
		if queryErr != nil {
			return moduleMissionCopilotPick{}, fmt.Errorf("搜索模组作业失败: %w", queryErr)
		}
		return moduleMissionCopilotPick{}, fmt.Errorf("未找到 %s 对应关卡的可用作业", opName)
	}

	picks := make([]moduleMissionCopilotPick, 0, len(rawItems))
	for _, raw := range rawItems {
		rec := jsval.Record(raw)
		if rec == nil {
			continue
		}
		id := strings.TrimSpace(jsval.String(rec["id"]))
		if id == "" || id == "0" {
			continue
		}
		title, details, stageName := "", "", ""
		opers := []string{}
		if text, ok := rec["content"].(string); ok && text != "" {
			var content map[string]any
			if json.Unmarshal([]byte(text), &content) == nil {
				stageName, _ = content["stage_name"].(string)
				if doc, ok := content["doc"].(map[string]any); ok {
					title, _ = doc["title"].(string)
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
		canRun := true
		if hasBox {
			for _, n := range opers {
				if !ownedNames[n] {
					canRun = false
					break
				}
			}
		}
		views, _ := jsval.FiniteNumber(rec["views"])
		mentions := strings.Contains(title, "模组") || strings.Contains(details, "模组") ||
			(modName != "" && (strings.Contains(title, modName) || strings.Contains(details, modName)))
		picks = append(picks, moduleMissionCopilotPick{
			id:             id,
			uri:            "prts://" + id,
			stageCode:      strings.TrimSpace(stageName),
			mentionsModule: mentions,
			canRun:         canRun,
			views:          views,
		})
	}
	if len(picks) == 0 {
		return moduleMissionCopilotPick{}, fmt.Errorf("未找到 %s 对应关卡的可用作业", opName)
	}
	sort.SliceStable(picks, func(i, j int) bool {
		if picks[i].canRun != picks[j].canRun {
			return picks[i].canRun
		}
		if picks[i].mentionsModule != picks[j].mentionsModule {
			return picks[i].mentionsModule
		}
		return picks[i].views > picks[j].views
	})
	if hasBox && !picks[0].canRun {
		return moduleMissionCopilotPick{}, fmt.Errorf("暂未找到当前干员 Box 可直接运行的 %s 模组作业", opName)
	}
	return picks[0], nil
}

func (r moduleMissionRunner) prepareRepeatFiles(ctx context.Context, queueItemID, copilotID string, loopTimes int) ([]string, error) {
	data, err := r.copilot.PRTS().GetCopilot(ctx, copilotID)
	if err != nil {
		return nil, fmt.Errorf("下载模组作业失败: %w", err)
	}
	content := copilot.NormalizeCopilotContentForMAA(copilot.ParseCopilotContent(data))
	safeDir := strings.NewReplacer(":", "_", "/", "_", "\\", "_").Replace(queueItemID)
	planDir := filepath.Join(r.paths.MaaCopilotPlansDir(), "module-mission-"+safeDir)
	if err := jsonstore.EnsureDir(planDir); err != nil {
		return nil, fmt.Errorf("创建模组作业目录失败: %w", err)
	}
	count := max(loopTimes, 1)
	files := make([]string, 0, count)
	for i := 1; i <= count; i++ {
		fn := filepath.Join(planDir, fmt.Sprintf("%s-normal-%d.json", copilotID, i))
		if err := jsonstore.Write(fn, content, true); err != nil {
			return nil, fmt.Errorf("写入模组作业文件失败: %w", err)
		}
		files = append(files, fn)
	}
	return files, nil
}

func (r moduleMissionRunner) loadOwnedOperatorNames() map[string]bool {
	owned := map[string]bool{}
	val, err := jsonstore.Read(r.paths.OperBoxPath(), nil)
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
		if rec, ok := raw.(map[string]any); ok && rec["own"] == true {
			if name, ok := rec["name"].(string); ok && strings.TrimSpace(name) != "" {
				owned[strings.TrimSpace(name)] = true
			}
		}
	}
	return owned
}

func (r moduleMissionRunner) recoverHomeAfterFailure(ctx context.Context, clientType, address string) {
	if ctx.Err() != nil || r.maa == nil {
		return
	}
	recoverCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	recoverCfg := training.BuildModuleMissionRecoverHomeTaskConfig(clientType, address)
	if _, _, err := r.maa.RunTaskWithOptions(recoverCtx, recoverCfg, true, nil, maaapp.RunTaskOptions{
		Address:      address,
		UserResource: true,
	}); err != nil && r.logger != nil {
		r.logger.Warn("module mission post-failure home recovery failed", "error", err)
	}
}

// classifyModuleMissionFailure inspects MaaCore callback output captured in runErr/dto
// and turns generic MAA_COMMAND_FAILED errors into actionable Chinese failure diagnostics.
func classifyModuleMissionFailure(stageCode, zoneName string, runErr error, dto domainrun.DTO) string {
	stage := strings.TrimSpace(stageCode)
	zone := strings.TrimSpace(zoneName)
	stdout := extractModuleMissionStdout(runErr, dto)

	if stdout != "" {
		if strings.Contains(stdout, "FightMissionFailed") {
			if stage != "" {
				return fmt.Sprintf("关卡 %s 作业战斗失败（可能干员练度/技能不满足作业要求）", stage)
			}
			return "模组作业战斗失败（可能干员练度/技能不满足作业要求）"
		}

		failedSteps := extractFailedSubTaskSteps(stdout)
		for i := len(failedSteps) - 1; i >= 0; i-- {
			step := failedSteps[i]
			switch {
			case step == "BattleStartAll" || step == "BattleStartPre":
				if stage != "" {
					return fmt.Sprintf("关卡 %s 无法开始行动（可能理智不足，模组任务不会自动嗑药；或未满足编队/入场条件）", stage)
				}
				return "无法开始行动（可能理智不足，模组任务不会自动嗑药；或未满足编队/入场条件）"
			case step == "LaPlumaModuleSideStoryZone":
				if zone != "" && stage != "" {
					return fmt.Sprintf("未能进入活动分区「%s」（关卡 %s，请确认对应别传及分区已解锁）", zone, stage)
				}
				if stage != "" {
					return fmt.Sprintf("未能进入关卡 %s 所属活动分区", stage)
				}
				return "未能进入活动关卡分区"
			case strings.HasPrefix(step, "LaPlumaModuleSideStory"):
				if stage != "" {
					return fmt.Sprintf("未能在终端「乐章收录」中找到或进入关卡 %s 所属活动", stage)
				}
				return "未能在终端「乐章收录」中找到或进入对应活动"
			case strings.Contains(step, "ChapterSwipeToTheRight") || strings.Contains(step, "FullStageNavigation") || step == "ClickStageName" || step == "ClickedCorrectStage":
				if zone != "" && stage != "" {
					return fmt.Sprintf("未能定位关卡 %s（分区「%s」，请确认关卡已解锁）", stage, zone)
				}
				if stage != "" {
					return fmt.Sprintf("未能定位关卡 %s（请确认关卡及对应章节已解锁）", stage)
				}
				return "未能定位目标关卡（请确认关卡已解锁）"
			case strings.HasPrefix(step, "Episode"):
				if stage != "" {
					return fmt.Sprintf("未能进入主线章节（关卡 %s）", stage)
				}
				return "未能进入主线章节"
			case strings.HasPrefix(step, "StartUp"):
				return "启动游戏或连接模拟器失败"
			}
		}
		if len(failedSteps) > 0 {
			lastStep := failedSteps[len(failedSteps)-1]
			if stage != "" {
				return fmt.Sprintf("关卡 %s 自动执行失败（步骤：%s）", stage, lastStep)
			}
			return fmt.Sprintf("自动执行失败（步骤：%s）", lastStep)
		}
	}

	if appErr, ok := apperrors.As(runErr); ok {
		msg := strings.TrimSpace(appErr.Message)
		if msg != "" && msg != "MaaCore 任务执行失败" {
			return msg
		}
	}
	if dto.Error != nil {
		msg := strings.TrimSpace(dto.Error.Message)
		if msg != "" && msg != "MaaCore 任务执行失败" {
			return msg
		}
	}
	if runErr != nil {
		msg := strings.TrimSpace(runErr.Error())
		if msg != "" && !strings.HasPrefix(msg, "MAA_COMMAND_FAILED:") {
			return msg
		}
	}
	if stage != "" {
		return fmt.Sprintf("关卡 %s 自动导航或作业执行失败", stage)
	}
	return "自动导航或作业执行失败"
}

func extractModuleMissionStdout(runErr error, dto domainrun.DTO) string {
	if appErr, ok := apperrors.As(runErr); ok && appErr.Details != nil {
		if s, ok := appErr.Details["stdout"].(string); ok && strings.TrimSpace(s) != "" {
			return s
		}
	}
	if dto.Error != nil && dto.Error.Details != nil {
		if s, ok := dto.Error.Details["stdout"].(string); ok && strings.TrimSpace(s) != "" {
			return s
		}
	}
	if res := jsval.Record(dto.Result); res != nil {
		if s, ok := res["stdout"].(string); ok && strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

func extractFailedSubTaskSteps(stdout string) []string {
	steps := []string{}
	for _, line := range strings.Split(stdout, "\n") {
		if !strings.Contains(line, "SubTaskError ") {
			continue
		}
		idx := strings.Index(line, "{")
		if idx < 0 {
			continue
		}
		var payload struct {
			First   []string `json:"first"`
			SubTask string   `json:"subtask"`
		}
		if json.Unmarshal([]byte(line[idx:]), &payload) != nil {
			continue
		}
		step := ""
		if len(payload.First) > 0 {
			step = strings.TrimSpace(payload.First[0])
		}
		if step == "" {
			step = strings.TrimSpace(payload.SubTask)
		}
		// NotUsePrts emits a benign SubTaskError whenever PRTS is already unchecked before Copilot starts.
		if step == "" || step == "NotUsePrts" {
			continue
		}
		steps = append(steps, step)
	}
	return steps
}
