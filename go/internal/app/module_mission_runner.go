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

	"github.com/mps233/la-pluma/go/internal/app/copilot"
	maaapp "github.com/mps233/la-pluma/go/internal/app/maa"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/training"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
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
	navTasks, nav, navErr := training.PrepareModuleMissionNavigationTasks(stageCode, r.paths.MaaResourceDir(), r.paths.MaaUserResourceDir(), clientType)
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

	taskConfig := training.BuildModuleMissionCopilotTaskConfig(navTasks, localFiles, nav.StageCode, taskName, clientType, address)
	dto, _, runErr := r.maa.RunTaskWithOptions(ctx, taskConfig, true, nil, maaapp.RunTaskOptions{
		Address:      address,
		UserResource: true,
	})
	if ctx.Err() != nil || dto.State == domainrun.StatusStopped || dto.State == domainrun.StatusStopping {
		return scheduler.ModuleMissionRunOutcome{TaskName: taskName, Stage: nav.StageCode, Times: loopTimes, Status: "skipped", Message: "任务已被用户终止"}, true
	}
	if runErr != nil || dto.State == domainrun.StatusFailed || dto.State == domainrun.StatusInterrupted {
		msg := "自动导航或作业执行失败"
		if runErr != nil && strings.TrimSpace(runErr.Error()) != "" {
			msg = strings.TrimSpace(runErr.Error())
		} else if dto.Error != nil && strings.TrimSpace(dto.Error.Message) != "" {
			msg = strings.TrimSpace(dto.Error.Message)
		}
		_ = r.training.RecordModuleMissionOutcome(item.ID, false, cand.uri, msg)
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
