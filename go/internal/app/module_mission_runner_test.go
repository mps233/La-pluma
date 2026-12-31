package app

import (
	"strings"
	"testing"

	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

func TestClassifyModuleMissionFailure(t *testing.T) {
	t.Run("BattleStartAll after benign NotUsePrts reports sanity or start failure", func(t *testing.T) {
		stdout := strings.Join([]string{
			`[MAA_CALLBACK] SubTaskError {"class":"asst::ProcessTask","first":["NotUsePrts"],"subtask":"ProcessTask","taskchain":"Copilot"}`,
			`[MAA_CALLBACK] SubTaskError {"class":"asst::ProcessTask","first":["BattleStartAll"],"subtask":"ProcessTask","taskchain":"Copilot"}`,
			`[MAA_CALLBACK] TaskChainError {"taskchain":"Copilot"}`,
		}, "\n")
		err := apperrors.WithStatus("MAA_COMMAND_FAILED", "MaaCore 任务执行失败", 500, true, map[string]any{"stdout": stdout})
		got := classifyModuleMissionFailure("7-15", "", err, domainrun.DTO{State: domainrun.StatusFailed})
		if !strings.Contains(got, "7-15") || !strings.Contains(got, "理智不足") {
			t.Fatalf("unexpected message: %q", got)
		}
	})

	t.Run("ChapterSwipeToTheRightAndPlot reports stage navigation failure with zone", func(t *testing.T) {
		stdout := `[MAA_CALLBACK] SubTaskError {"class":"asst::ProcessTask","first":["Copilot@ChapterSwipeToTheRightAndPlot"],"subtask":"ProcessTask","taskchain":"Copilot"}`
		err := apperrors.WithStatus("MAA_COMMAND_FAILED", "MaaCore 任务执行失败", 500, true, map[string]any{"stdout": stdout})
		got := classifyModuleMissionFailure("MB-EX-3", "狱中生活", err, domainrun.DTO{State: domainrun.StatusFailed})
		if !strings.Contains(got, "MB-EX-3") || !strings.Contains(got, "狱中生活") || !strings.Contains(got, "未能定位关卡") {
			t.Fatalf("unexpected message: %q", got)
		}
	})

	t.Run("SideStoryZone failure reports zone entry failure", func(t *testing.T) {
		stdout := `[MAA_CALLBACK] SubTaskError {"class":"asst::ProcessTask","first":["LaPlumaModuleSideStoryZone"],"subtask":"ProcessTask","taskchain":"Custom"}`
		err := apperrors.WithStatus("MAA_COMMAND_FAILED", "MaaCore 任务执行失败", 500, true, map[string]any{"stdout": stdout})
		got := classifyModuleMissionFailure("MB-EX-3", "狱中生活", err, domainrun.DTO{State: domainrun.StatusFailed})
		if !strings.Contains(got, "狱中生活") || !strings.Contains(got, "未能进入活动分区") {
			t.Fatalf("unexpected message: %q", got)
		}
	})

	t.Run("FightMissionFailed reports combat failure", func(t *testing.T) {
		stdout := `[MAA_CALLBACK] SubTaskStart {"class":"asst::ProcessTask","details":{"task":"Copilot@FightMissionFailed"}}`
		err := apperrors.WithStatus("MAA_COMMAND_FAILED", "MaaCore 任务执行失败", 500, true, map[string]any{"stdout": stdout})
		got := classifyModuleMissionFailure("4-7", "", err, domainrun.DTO{State: domainrun.StatusFailed})
		if !strings.Contains(got, "4-7") || !strings.Contains(got, "战斗失败") {
			t.Fatalf("unexpected message: %q", got)
		}
	})

	t.Run("Generic MAA_COMMAND_FAILED without stdout produces clean fallback", func(t *testing.T) {
		err := apperrors.WithStatus("MAA_COMMAND_FAILED", "MaaCore 任务执行失败", 500, true, nil)
		got := classifyModuleMissionFailure("MB-EX-3", "", err, domainrun.DTO{State: domainrun.StatusFailed})
		if strings.Contains(got, "MAA_COMMAND_FAILED") || !strings.Contains(got, "MB-EX-3") {
			t.Fatalf("unexpected fallback message: %q", got)
		}
	})
}
