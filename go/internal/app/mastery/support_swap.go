package mastery

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	DefaultHalfOffSwapOperator      = "艾丽妮"
	DefaultHalfOffSwapBufferMinutes = 10
	MinHalfOffSwapBufferMinutes     = 5
	MaxHalfOffSwapBufferMinutes     = 30

	AscalonCharID      = "char_4132_ascln"
	IreneCharID        = "char_4009_irene"
	controlCenterLabel = "控制中枢"

	SwapStatusIdle      = "idle"
	SwapStatusScheduled = "scheduled"
	SwapStatusSwapping  = "swapping"
	SwapStatusSwapped   = "swapped"
	SwapStatusSkipped   = "skipped"
	SwapStatusTooLate   = "too_late"
	SwapStatusFailed    = "failed"

	trainerSwapPlanFile = "mastery-trainer-swap.json"
)

// knownTrainerEfficiency maps common high-speed training room assistants to
// their mastery speed bonus (%). Unknown stationed trainers fall back to +30%.
var knownTrainerEfficiency = map[string]int{
	"逻各斯":    60,
	"锏":      60,
	"缄默德克萨斯": 60,
	"耀骑士临光":  60,
	"缪尔赛思":   60,
	"焰影苇草":   60,
	"琳琅诗怀雅":  60,
	"赫德雷":    60,
	"仇白":     60,
	"玛恩纳":    60,
	"阿斯卡纶":   50,
	"斥罪":     50,
	"提丰":     50,
	"霍尔海雅":   50,
	"止颂":     50,
	"重岳":     60,
	"艾丽妮":    30,
}

type SupportSwapStatus struct {
	Enabled        bool    `json:"enabled"`
	Status         string  `json:"status"` // idle | scheduled | swapping | swapped | skipped | too_late | failed
	ItemID         string  `json:"itemId,omitempty"`
	OperatorName   string  `json:"operatorName,omitempty"`
	TargetStep     int     `json:"targetStep,omitempty"`
	SwapOperator   string  `json:"swapOperator"`
	BufferMinutes  int     `json:"bufferMinutes"`
	CurrentTrainer string  `json:"currentTrainer,omitempty"`
	AscalonActive  bool    `json:"ascalonActive"`
	PlannedAt      *string `json:"plannedAt,omitempty"`
	ExecutedAt     *string `json:"executedAt,omitempty"`
	Message        string  `json:"message,omitempty"`
}

type HalfOffSwapInput struct {
	Now                      time.Time
	RemainSecs               int
	CurrentTrainerID         string
	CurrentTrainerName       string
	CurrentTrainerEfficiency int
	SwapOperator             string
	SwapOperatorEfficiency   int
	AscalonActive            bool
	HasNextStep              bool
	BufferMinutes            int
}

type HalfOffSwapPlan struct {
	Eligible      bool
	ShouldSwapNow bool
	Status        string
	PlannedAt     *time.Time
	WaitDuration  time.Duration
	CurrentRate   float64
	TailRate      float64
	Message       string
}

// ComputeHalfOffSwapPlan computes when to switch the training room trainer to
// Irene (or another halving assistant) so they work >= 5h + buffer before the
// current mastery finishes, halving the next mastery step's training duration.
func ComputeHalfOffSwapPlan(in HalfOffSwapInput) HalfOffSwapPlan {
	swapOp := strings.TrimSpace(in.SwapOperator)
	if swapOp == "" {
		swapOp = DefaultHalfOffSwapOperator
	}
	buffer := in.BufferMinutes
	if buffer < MinHalfOffSwapBufferMinutes {
		buffer = MinHalfOffSwapBufferMinutes
	}
	if buffer > MaxHalfOffSwapBufferMinutes {
		buffer = MaxHalfOffSwapBufferMinutes
	}

	baseBonus := 5.0 // Lv.3 training room intrinsic +5%
	if in.AscalonActive {
		baseBonus += 5.0 // Ascalon in Control Center +5%
	}
	currentRate := 100.0 + float64(max(in.CurrentTrainerEfficiency, 0)) + baseBonus
	tailRate := 100.0 + float64(max(in.SwapOperatorEfficiency, 0)) + baseBonus

	if !in.HasNextStep {
		return HalfOffSwapPlan{
			Status:      SwapStatusSkipped,
			CurrentRate: currentRate,
			TailRate:    tailRate,
			Message:     "当前已是该干员的最后一段专精，无需触发减半换人",
		}
	}
	if isSameTrainer(in.CurrentTrainerID, in.CurrentTrainerName, swapOp) {
		return HalfOffSwapPlan{
			Status:      SwapStatusSwapped,
			CurrentRate: currentRate,
			TailRate:    tailRate,
			Message:     swapOp + " 已在训练室协助位，无需重复换人",
		}
	}
	if in.RemainSecs <= 0 {
		return HalfOffSwapPlan{
			Status:      SwapStatusTooLate,
			CurrentRate: currentRate,
			TailRate:    tailRate,
			Message:     "当前专精即将完成，无法满足 5 小时减半条件",
		}
	}

	remainingAtTailSecs := float64(in.RemainSecs) * (currentRate / tailRate)
	if remainingAtTailSecs < 301*60 {
		return HalfOffSwapPlan{
			Status:      SwapStatusTooLate,
			CurrentRate: currentRate,
			TailRate:    tailRate,
			Message:     fmt.Sprintf("剩余训练时长换入%s后不足 5 小时，已跳过本段换人", swapOp),
		}
	}

	targetTailSecs := float64((300 + buffer) * 60)
	thresholdAtCurrentSecs := targetTailSecs * (tailRate / currentRate)
	waitSecs := float64(in.RemainSecs) - thresholdAtCurrentSecs
	if waitSecs <= 60 {
		now := in.Now
		return HalfOffSwapPlan{
			Eligible:      true,
			ShouldSwapNow: true,
			Status:        SwapStatusSwapping,
			PlannedAt:     &now,
			WaitDuration:  0,
			CurrentRate:   currentRate,
			TailRate:      tailRate,
			Message:       fmt.Sprintf("已到达减半换人窗口，准备换入%s协助专精", swapOp),
		}
	}

	waitDur := time.Duration(waitSecs) * time.Second
	plannedAt := in.Now.Add(waitDur)
	return HalfOffSwapPlan{
		Eligible:     true,
		Status:       SwapStatusScheduled,
		PlannedAt:    &plannedAt,
		WaitDuration: waitDur,
		CurrentRate:  currentRate,
		TailRate:     tailRate,
		Message:      fmt.Sprintf("预计 %s 换入%s（预留 5 小时 + %d 分钟缓冲）", plannedAt.In(time.Local).Format("15:04"), swapOp, buffer),
	}
}

func isSameTrainer(trainerID, trainerName, swapOperator string) bool {
	swapOperator = strings.TrimSpace(swapOperator)
	if swapOperator == "" {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(trainerName), swapOperator) {
		return true
	}
	if swapOperator == DefaultHalfOffSwapOperator && strings.TrimSpace(trainerID) == IreneCharID {
		return true
	}
	return false
}

func isAscalonInControlCenter(st TrainingState) bool {
	if !st.StationedKnown || len(st.StationedOperators) == 0 {
		return false
	}
	return strings.TrimSpace(st.StationedOperators[AscalonCharID]) == controlCenterLabel
}

func estimateTrainerEfficiency(trainerID, trainerName string) int {
	name := strings.TrimSpace(trainerName)
	if name == "" && strings.TrimSpace(trainerID) == "" {
		return 0
	}
	if eff, ok := knownTrainerEfficiency[name]; ok {
		return eff
	}
	return 30
}

func estimateSwapOperatorEfficiency(swapOperator, traineeProfessionID string) int {
	if strings.TrimSpace(swapOperator) == DefaultHalfOffSwapOperator {
		prof := strings.ToUpper(strings.TrimSpace(traineeProfessionID))
		if prof == "WARRIOR" || prof == "SNIPER" {
			return 30
		}
		return 0
	}
	if eff, ok := knownTrainerEfficiency[strings.TrimSpace(swapOperator)]; ok {
		return eff
	}
	return 30
}

func hasHalvingSuccessor(item MasteryQueueItem, items []MasteryQueueItem) bool {
	currentStep := item.ConfirmedLevel + 1
	if item.StartedLevel != nil && *item.StartedLevel > currentStep {
		currentStep = *item.StartedLevel
	}
	if currentStep < item.TargetLevel {
		return true
	}
	for _, other := range items {
		if other.ID == item.ID || !other.Enabled {
			continue
		}
		if other.OperatorID != item.OperatorID {
			continue
		}
		if other.Phase == PhaseQueued && other.ConfirmedLevel < other.TargetLevel {
			return true
		}
	}
	return false
}

func BuildTrainerSwapPlanJSON(swapOperator string) map[string]any {
	return map[string]any{
		"title": "La Pluma 专精减半换人",
		"plans": []any{
			map[string]any{
				"name": "更换训练室协助干员",
				"rooms": map[string]any{
					"training": []any{
						map[string]any{
							"operatorsA": []string{swapOperator},
						},
					},
				},
			},
		},
	}
}

func BuildTrainerSwapTaskConfig(planPath, swapOperator, clientType string, o TaskBuildOptions) (map[string]any, error) {
	ct, err := normalizeClientType(clientType)
	if err != nil {
		return nil, err
	}
	tasks := make([]any, 0, 4)
	if o.CloseDown {
		tasks = append(tasks, map[string]any{"name": "关闭游戏", "type": "CloseDown", "params": map[string]any{"client_type": ct}})
	}
	tasks = append(tasks, map[string]any{"name": "启动游戏", "type": "StartUp", "params": map[string]any{"client_type": ct, "start_game_enabled": o.StartGameEnabled}})
	tasks = append(tasks, map[string]any{
		"name": fmt.Sprintf("训练室换入协助干员 %s", swapOperator),
		"type": "Infrast",
		"params": map[string]any{
			"enable":            true,
			"mode":              10000,
			"facility":          []string{"Training"},
			"threshold":         0,
			"filename":          planPath,
			"plan_index":        0,
			"continue_training": false,
		},
	})
	if o.CloseDownAfter {
		tasks = append(tasks, map[string]any{"name": "关闭游戏", "type": "CloseDown", "params": map[string]any{"client_type": ct}})
	}
	return map[string]any{"client_type": ct, "tasks": tasks}, nil
}

// ExecuteTrainerSwap writes a single-room MAA custom Infrast plan for the
// Training Room assistant slot and runs it through the shared MAA executor.
func (s *RunService) ExecuteTrainerSwap(ctx context.Context, paths config.Paths, swapOperator, clientType string, opts StepOptions) error {
	swapOperator = strings.TrimSpace(swapOperator)
	if swapOperator == "" {
		swapOperator = DefaultHalfOffSwapOperator
	}
	if s.executor == nil {
		return apperrors.WithStatus("AGENT_MASTERY_EXECUTION_UNAVAILABLE", "专精执行器未配置", http.StatusServiceUnavailable, true, nil)
	}
	planPath := paths.UserConfigPath(trainerSwapPlanFile)
	if err := jsonstore.Write(planPath, BuildTrainerSwapPlanJSON(swapOperator), true); err != nil {
		return apperrors.WithStatus("AGENT_MASTERY_SWAP_PLAN_FAILED", "写入训练室换人排班文件失败："+err.Error(), http.StatusInternalServerError, false, nil)
	}
	closeDown := false
	if opts.StartGameEnabled && s.gameState != nil {
		if running, err := s.gameState.GameRunning(ctx, clientType, nonEmptyStr(opts.ProfileID, "default")); err == nil {
			closeDown = running
		}
	}
	tc, err := BuildTrainerSwapTaskConfig(planPath, swapOperator, clientType, TaskBuildOptions{
		StartGameEnabled: opts.StartGameEnabled,
		CloseDown:        closeDown,
		CloseDownAfter:   opts.CloseDownAfter,
	})
	if err != nil {
		return err
	}
	stepCtx, cancel := ctx, func() {}
	if s.stepTimeout > 0 {
		stepCtx, cancel = context.WithTimeout(ctx, s.stepTimeout)
	}
	defer cancel()
	_, runErr := s.executor.RunTask(stepCtx, tc, true)
	if runErr != nil {
		if errors.Is(stepCtx.Err(), context.DeadlineExceeded) {
			return apperrors.WithStatus("AGENT_MASTERY_SWAP_TIMEOUT", "训练室协助干员换人超时", http.StatusGatewayTimeout, true, nil)
		}
		return runErr
	}
	return nil
}
