package main

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/glass"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/mps233/la-pluma/go/internal/app"
	"github.com/mps233/la-pluma/go/internal/app/drops"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/app/skland"
	appversion "github.com/mps233/la-pluma/go/internal/util/version"
)

const sanityRecoverSeconds = 360 // 6 minutes per sanity point

type trayTab int

const (
	trayTabOverview trayTab = iota
	trayTabBase
	trayTabDrops
	trayTabSchedule
)

type trayDropMetric int

const (
	trayDropMetricSanity trayDropMetric = iota
	trayDropMetricBattles
)

type trayPanelUIState struct {
	Tab        trayTab
	DropDays   int // 7 | 14 | 30
	DropMetric trayDropMetric
}

func (st *trayPanelUIState) normalizedDropDays() int {
	switch st.DropDays {
	case 7, 14, 30:
		return st.DropDays
	default:
		return 14
	}
}

type traySanitySnapshot struct {
	Available      bool
	AvatarCharID   string
	Nickname       string
	Level          int
	Current        int
	Max            int
	Full           bool
	High           bool
	ClockLabel     string
	RemainShort    string
	ETAText        string
	DailyCur       int
	DailyMax       int
	WeeklyCur      int
	WeeklyMax      int
	CampaignCur    int
	CampaignMax    int
	LaborCur       int
	LaborMax       int
	RecruitReady   int
	RecruitTotal   int
	TiredCount     int
	ClueCount      int
	ClueSharing    bool
	HireRefresh    int
	TrainingName   string
	TrainerName    string
	TargetSkill    int
	TrainingRemain string
	TrainingDone   bool
}

type trayDailyPoint struct {
	Date    string
	Sanity  float64
	Battles float64
}

type trayStageRank struct {
	Stage   string
	Sanity  float64
	Battles float64
}

type trayDropsSnapshot struct {
	Days        int
	TotalSanity float64
	TotalBattle float64
	TotalMed    float64
	TotalStone  float64
	ActiveDays  int
	StageCount  int
	Daily       []trayDailyPoint
	TopStages   []trayStageRank
}

type trayScheduleEntry struct {
	Label string
	Times []string
}

type trayPanelSnapshot struct {
	Version       string
	Running       bool
	Stopping      bool
	StatusBadge   string
	TaskKind      string // "automation" | "combat" | "training"
	TaskTitle     string
	StepText      string
	StepProgress  float64
	ElapsedText   string
	LastSummary   string
	LastDuration  string
	LastFailed    bool
	LastSuccess   int
	LastSkipped   int
	LastFailCount int
	NextSchedule  string
	Schedules     []trayScheduleEntry
	AutoUpdateOn  bool
	HasUpdate     bool
	LatestVersion string
	Sanity        traySanitySnapshot
	Drops         trayDropsSnapshot
}

type trayPanelActions struct {
	BrandIcon    *ui.Bitmap
	DoctorAvatar *ui.Bitmap
	CanSync      bool
	Syncing      bool
	State        *trayPanelUIState
	OnState      func()
	OnOpenMain   func()
	OnStopTasks  func()
	OnSyncSkland func()
	OnOpenLogs   func()
	OnOpenData   func()
	OnQuit       func()
}

func collectTraySnapshot(a *app.App, now time.Time, dropDays int) trayPanelSnapshot {
	if dropDays != 7 && dropDays != 14 && dropDays != 30 {
		dropDays = 14
	}
	snap := trayPanelSnapshot{
		Version:      appversion.Current(),
		StatusBadge:  "空闲",
		TaskKind:     "automation",
		LastSummary:  "暂无记录",
		NextSchedule: "未启用",
		Drops:        trayDropsSnapshot{Days: dropDays},
	}
	if a == nil {
		return snap
	}

	if a.Skland != nil {
		if skSnap, ok, err := a.Skland.Snapshot(); err == nil && ok {
			snap.Sanity = buildTraySanitySnapshot(skSnap, now)
		}
	}

	var execStatus scheduler.ExecutionStatus
	if a.Scheduler != nil {
		execStatus = a.Scheduler.ExecutionStatusWithResult()
		states := a.Scheduler.ScheduleStatus()
		snap.NextSchedule = formatNextSchedule(states, now)
		snap.Schedules, snap.AutoUpdateOn = buildTrayScheduleEntries(states)
		if summary := decodeExecutionSummary(execStatus.LastResult); summary != nil {
			snap.LastSummary, snap.LastDuration, snap.LastFailed = formatLastExecutionSummary(summary)
			snap.LastSuccess = summary.SuccessCount
			snap.LastSkipped = summary.SkippedCount
			snap.LastFailCount = summary.FailedCount
		}
	}

	taskStatus := a.TaskStatus()
	if execStatus.IsRunning {
		snap.Running = true
		snap.Stopping = execStatus.ShouldStop
		if execStatus.ShouldStop {
			snap.StatusBadge = "停止中"
		} else {
			snap.StatusBadge = "运行中"
		}
		if execStatus.CurrentTask != nil && strings.TrimSpace(*execStatus.CurrentTask) != "" {
			snap.TaskTitle = strings.TrimSpace(*execStatus.CurrentTask)
		} else if strings.TrimSpace(execStatus.Message) != "" {
			snap.TaskTitle = strings.TrimSpace(execStatus.Message)
		} else {
			snap.TaskTitle = "今日流程"
		}
		snap.TaskKind = inferTaskKind(snap.TaskTitle)
		if execStatus.TotalSteps > 0 {
			step := max(execStatus.CurrentStep, 1)
			if step > execStatus.TotalSteps {
				step = execStatus.TotalSteps
			}
			snap.StepText = fmt.Sprintf("%d/%d", step, execStatus.TotalSteps)
			snap.StepProgress = float64(step) / float64(execStatus.TotalSteps)
		}
		if execStatus.StartTime != nil && *execStatus.StartTime > 0 {
			elapsed := now.Sub(time.UnixMilli(*execStatus.StartTime))
			if elapsed > 0 {
				snap.ElapsedText = formatCompactDuration(elapsed)
			}
		}
	} else if taskStatus.IsRunning {
		snap.Running = true
		snap.StatusBadge = "运行中"
		if name := strings.TrimSpace(taskStatus.TaskName); name != "" {
			snap.TaskTitle = humanizeTaskName(name)
			snap.TaskKind = inferTaskKind(name)
		} else {
			snap.TaskTitle = "MAA 任务"
		}
		if cur, ok := a.CurrentRun(); ok && cur.StartedAt != nil && *cur.StartedAt != "" {
			if started, err := time.Parse(time.RFC3339Nano, *cur.StartedAt); err == nil {
				if elapsed := now.Sub(started); elapsed > 0 {
					snap.ElapsedText = formatCompactDuration(elapsed)
				}
			}
		}
	}

	if a.Drops != nil {
		if stats, err := a.Drops.GetDropStatistics(dropDays); err == nil {
			snap.Drops = buildTrayDropsSnapshot(stats, dropDays)
		}
	}

	if a.AppUpdate != nil {
		if up, ok := a.AppUpdate.CachedStatus(); ok && up.HasUpdate && up.LatestVersion != "" {
			snap.HasUpdate = true
			snap.LatestVersion = up.LatestVersion
		}
	}

	return snap
}

func buildTrayScheduleEntries(states []scheduler.ScheduleState) ([]trayScheduleEntry, bool) {
	var out []trayScheduleEntry
	autoUpdate := false
	for _, st := range states {
		if st.ScheduleID == scheduler.AutoUpdateScheduleID {
			if len(st.Times) > 0 {
				autoUpdate = true
			}
			continue
		}
		if len(st.Times) == 0 {
			continue
		}
		times := append([]string(nil), st.Times...)
		sort.Strings(times)
		label := st.ScheduleID
		switch strings.ToLower(strings.TrimSpace(st.ScheduleID)) {
		case "daily", "daily-flow", "automation", "default":
			label = "今日流程"
		}
		out = append(out, trayScheduleEntry{Label: label, Times: times})
	}
	return out, autoUpdate
}

func buildTrayDropsSnapshot(stats drops.DropStatistics, days int) trayDropsSnapshot {
	out := trayDropsSnapshot{
		Days:        days,
		TotalSanity: stats.Total.Sanity,
		TotalBattle: stats.Total.Battles,
		TotalMed:    stats.Total.Medicine,
		TotalStone:  stats.Total.Stone,
		StageCount:  len(stats.Stages),
	}
	for _, d := range stats.DailyTrend {
		if d.Sanity > 0 || d.Battles > 0 {
			out.ActiveDays++
		}
		out.Daily = append(out.Daily, trayDailyPoint{
			Date:    d.Date,
			Sanity:  d.Sanity,
			Battles: d.Battles,
		})
	}
	stages := make([]trayStageRank, 0, len(stats.Stages))
	for name, st := range stats.Stages {
		if st == nil || (st.Sanity <= 0 && st.Battles <= 0) {
			continue
		}
		stages = append(stages, trayStageRank{
			Stage:   name,
			Sanity:  st.Sanity,
			Battles: st.Battles,
		})
	}
	sort.Slice(stages, func(i, j int) bool {
		if stages[i].Sanity != stages[j].Sanity {
			return stages[i].Sanity > stages[j].Sanity
		}
		return stages[i].Battles > stages[j].Battles
	})
	if len(stages) > 4 {
		stages = stages[:4]
	}
	out.TopStages = stages
	return out
}

func resolveTrayAvatarCharID(p *skland.Profile) string {
	if p == nil {
		return ""
	}
	if strings.HasPrefix(p.SecretaryCharID, "char_") {
		return p.SecretaryCharID
	}
	if strings.HasPrefix(p.AvatarID, "char_") {
		return p.AvatarID
	}
	if p.AvatarType == "ASSISTANT" && p.AvatarID != "" {
		return p.AvatarID
	}
	return ""
}

func inferTaskKind(raw string) string {
	st := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case strings.Contains(st, "copilot") || strings.Contains(st, "作业") || strings.Contains(st, "战斗"):
		return "combat"
	case strings.Contains(st, "train") || strings.Contains(st, "operbox") || strings.Contains(st, "depot") || strings.Contains(st, "养成") || strings.Contains(st, "专精"):
		return "training"
	default:
		return "automation"
	}
}

func buildTraySanitySnapshot(sk skland.Snapshot, now time.Time) traySanitySnapshot {
	out := traySanitySnapshot{
		Nickname: strings.TrimSpace(sk.Nickname),
	}
	if sk.Profile != nil {
		out.Level = sk.Profile.Level
		out.AvatarCharID = resolveTrayAvatarCharID(sk.Profile)
	}
	if sk.Sanity != nil && sk.Sanity.Max > 0 {
		out.Available = true
		cur, maxVal, remain := computeLiveSanity(*sk.Sanity, now)
		out.Current = cur
		out.Max = maxVal
		out.Full = cur >= maxVal || remain <= 0
		out.High = !out.Full && float64(cur)/float64(maxVal) >= 0.85
		if out.Full {
			out.ClockLabel = "已满"
			out.ETAText = "理智已回满"
		} else {
			etaAt := now.Add(remain)
			dayPrefix := ""
			if etaAt.In(now.Location()).Day() != now.Day() {
				dayPrefix = "明日 "
			}
			out.ClockLabel = dayPrefix + etaAt.In(now.Location()).Format("15:04")
			out.RemainShort = formatShortEta(remain)
			out.ETAText = fmt.Sprintf("约 %s 回满 · %s", formatChineseRemain(remain), out.ClockLabel)
		}
	}

	if sk.Routine != nil {
		out.DailyCur = sk.Routine.DailyCurrent
		out.DailyMax = sk.Routine.DailyTotal
		out.WeeklyCur = sk.Routine.WeeklyCurrent
		out.WeeklyMax = sk.Routine.WeeklyTotal
	}
	if sk.Campaign != nil {
		out.CampaignCur = sk.Campaign.Current
		out.CampaignMax = sk.Campaign.Total
	}
	if sk.Building != nil {
		out.LaborCur = sk.Building.LaborCurrent
		out.LaborMax = sk.Building.LaborMax
		out.RecruitReady = sk.Building.RecruitReady
		out.RecruitTotal = sk.Building.RecruitTotal
		out.TiredCount = sk.Building.TiredCount
		out.ClueCount = sk.Building.ClueBoardCount
		out.ClueSharing = sk.Building.ClueSharing
		out.HireRefresh = sk.Building.HireRefreshCount
	}
	if sk.Training != nil && sk.Training.TraineeName != "" {
		out.TrainingName = sk.Training.TraineeName
		out.TrainerName = sk.Training.TrainerName
		out.TargetSkill = sk.Training.TargetSkill
		if sk.Training.RemainSecs > 0 {
			remain := time.Duration(sk.Training.RemainSecs) * time.Second
			if sk.FetchedAt != "" {
				if fetched, err := time.Parse(time.RFC3339Nano, sk.FetchedAt); err == nil {
					remain -= now.Sub(fetched)
				}
			}
			if remain > 0 {
				out.TrainingRemain = formatShortEta(remain)
			} else {
				out.TrainingDone = true
			}
		} else {
			out.TrainingDone = true
		}
	}

	return out
}

func computeLiveSanity(san skland.Sanity, now time.Time) (current, maxVal int, remain time.Duration) {
	maxVal = san.Max
	if maxVal <= 0 {
		return san.Current, 0, 0
	}
	if san.Current >= maxVal {
		return san.Current, maxVal, 0
	}
	if san.CompleteRecoveryTime > 0 {
		completeAt := time.Unix(san.CompleteRecoveryTime, 0)
		if !completeAt.After(now) {
			return maxVal, maxVal, 0
		}
		rem := completeAt.Sub(now)
		missing := int(math.Ceil(rem.Seconds() / float64(sanityRecoverSeconds)))
		cur := max(maxVal-missing, san.Current)
		if cur > maxVal {
			cur = maxVal
		}
		return cur, maxVal, rem
	}
	cur := san.Current
	if san.ReportAt != "" {
		if reported, err := time.Parse(time.RFC3339Nano, san.ReportAt); err == nil && now.After(reported) {
			gained := int(now.Sub(reported).Seconds()) / sanityRecoverSeconds
			cur = min(cur+gained, maxVal)
		}
	}
	if cur >= maxVal {
		return maxVal, maxVal, 0
	}
	return cur, maxVal, time.Duration(maxVal-cur) * sanityRecoverSeconds * time.Second
}

func formatNextSchedule(states []scheduler.ScheduleState, now time.Time) string {
	var nextTime time.Time
	found := false
	for _, st := range states {
		if st.ScheduleID == scheduler.AutoUpdateScheduleID {
			continue
		}
		for _, clock := range st.Times {
			h, m, ok := scheduler.ParseClock(clock)
			if !ok {
				continue
			}
			cand := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
			if !cand.After(now) {
				cand = cand.AddDate(0, 0, 1)
			}
			if !found || cand.Before(nextTime) {
				nextTime = cand
				found = true
			}
		}
	}
	if !found {
		return "未启用"
	}
	prefix := "今日 "
	if nextTime.Day() != now.Day() || nextTime.Month() != now.Month() || nextTime.Year() != now.Year() {
		prefix = "明日 "
	}
	return prefix + nextTime.Format("15:04")
}

func decodeExecutionSummary(raw any) *scheduler.ExecutionSummary {
	if raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case *scheduler.ExecutionSummary:
		return v
	case scheduler.ExecutionSummary:
		return &v
	case map[string]any:
		sum := &scheduler.ExecutionSummary{}
		if n, ok := toInt(v["successCount"]); ok {
			sum.SuccessCount = n
		}
		if n, ok := toInt(v["failedCount"]); ok {
			sum.FailedCount = n
		}
		if n, ok := toInt(v["skippedCount"]); ok {
			sum.SkippedCount = n
		}
		if n, ok := toInt(v["durationMs"]); ok {
			sum.DurationMS = int64(n)
		}
		if sum.SuccessCount == 0 && sum.FailedCount == 0 && sum.SkippedCount == 0 && sum.DurationMS == 0 {
			return nil
		}
		return sum
	default:
		return nil
	}
}

func toInt(v any) (int, bool) {
	switch n := v.(type) {
	case int:
		return n, true
	case int64:
		return int(n), true
	case float64:
		return int(n), true
	default:
		return 0, false
	}
}

func formatLastExecutionSummary(sum *scheduler.ExecutionSummary) (summaryText, durationText string, failed bool) {
	if sum == nil {
		return "暂无记录", "", false
	}
	failed = sum.FailedCount > 0
	var parts []string
	if sum.FailedCount > 0 {
		parts = append(parts, fmt.Sprintf("失败 %d", sum.FailedCount))
	}
	if sum.SuccessCount > 0 {
		parts = append(parts, fmt.Sprintf("成功 %d", sum.SuccessCount))
	}
	if sum.SkippedCount > 0 {
		parts = append(parts, fmt.Sprintf("跳过 %d", sum.SkippedCount))
	}
	if len(parts) == 0 {
		summaryText = "执行完成"
	} else {
		summaryText = strings.Join(parts, " · ")
	}
	if sum.DurationMS > 0 {
		durationText = formatShortEta(time.Duration(sum.DurationMS) * time.Millisecond)
	}
	return summaryText, durationText, failed
}

func humanizeTaskName(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "startup":
		return "启动游戏"
	case "closedown":
		return "关闭游戏"
	case "fight":
		return "理智作战"
	case "infrast":
		return "基建换班"
	case "recruit":
		return "自动公招"
	case "mall":
		return "信用收支"
	case "award":
		return "领取奖励"
	case "roguelike":
		return "集成战略"
	case "copilot":
		return "作业执行"
	case "depot":
		return "仓库识别"
	case "operbox":
		return "干员识别"
	default:
		return raw
	}
}

func formatCompactDuration(d time.Duration) string {
	total := int(d.Seconds())
	if total < 0 {
		total = 0
	}
	h := total / 3600
	m := (total % 3600) / 60
	sec := total % 60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, sec)
	}
	return fmt.Sprintf("%02d:%02d", m, sec)
}

func formatShortEta(d time.Duration) string {
	if d <= 0 {
		return "0m"
	}
	totalSecs := int(math.Ceil(d.Seconds()))
	if totalSecs < 60 {
		return fmt.Sprintf("%ds", max(totalSecs, 1))
	}
	mins := int(math.Ceil(d.Minutes()))
	h := mins / 60
	m := mins % 60
	if h > 0 && m > 0 {
		return fmt.Sprintf("%dh%dm", h, m)
	}
	if h > 0 {
		return fmt.Sprintf("%dh", h)
	}
	return fmt.Sprintf("%dm", m)
}

func formatChineseRemain(d time.Duration) string {
	mins := int(math.Ceil(d.Minutes()))
	if mins <= 0 {
		secs := max(int(d.Seconds()), 1)
		return fmt.Sprintf("%d 秒", secs)
	}
	h := mins / 60
	m := mins % 60
	if h > 0 && m > 0 {
		return fmt.Sprintf("%d 小时 %d 分", h, m)
	}
	if h > 0 {
		return fmt.Sprintf("%d 小时", h)
	}
	return fmt.Sprintf("%d 分钟", m)
}

func formatMetricCount(v float64) string {
	if v >= 10000 {
		return fmt.Sprintf("%.1fK", v/1000)
	}
	n := int(math.Round(v))
	if n >= 1000 {
		return fmt.Sprintf("%d,%03d", n/1000, n%1000)
	}
	return fmt.Sprintf("%d", n)
}

func formatShortDate(iso string) string {
	if t, err := time.Parse("2006-01-02", iso); err == nil {
		return fmt.Sprintf("%d/%d", int(t.Month()), t.Day())
	}
	return iso
}

func formatTrayTooltip(snap trayPanelSnapshot) string {
	parts := []string{"La Pluma"}
	if snap.Running {
		if snap.StepText != "" {
			parts = append(parts, fmt.Sprintf("%s %s", snap.StatusBadge, snap.StepText))
		} else {
			parts = append(parts, snap.StatusBadge)
		}
	}
	if snap.Sanity.Available {
		parts = append(parts, fmt.Sprintf("理智 %d/%d", snap.Sanity.Current, snap.Sanity.Max))
	}
	return strings.Join(parts, " · ")
}

func (r *desktopRuntime) loadBrandImage() *ui.Bitmap {
	if r.brandIcon != nil {
		return r.brandIcon
	}
	resources, _ := mygo.App.Path(mygo.PathResources)
	candidates := []string{
		filepath.Join(resources, "icon.png"),
		filepath.Join("resources", "icon.png"),
		filepath.Join("..", "client", "public", "pwa-graphite-192x192.png"),
	}
	for _, p := range candidates {
		data, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		if src, err := ui.DecodeBitmap(data); err == nil {
			r.brandIcon = src
			return src
		}
	}
	return nil
}

func (r *desktopRuntime) loadDoctorAvatar(charID string) *ui.Bitmap {
	charID = strings.TrimSpace(charID)
	if charID == "" || r.app == nil || r.app.Assets == nil {
		return nil
	}
	if r.doctorAvatarID == charID {
		return r.doctorAvatar
	}
	r.doctorAvatarID = charID
	r.doctorAvatar = nil
	file, ok, err := r.app.Assets.AvatarFile(charID)
	if err != nil || !ok || file == "" {
		return nil
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return nil
	}
	if src, err := ui.DecodeBitmap(data); err == nil {
		r.doctorAvatar = src
		return src
	}
	return nil
}

func (r *desktopRuntime) togglePanel() {
	if r.panel != nil {
		r.panel.Close()
		return
	}
	r.panel = mygo.NewFlyout(mygo.FlyoutOptions{
		Tray:         r.tray,
		Placement:    mygo.PlacementBottom,
		Gap:          6,
		Width:        388,
		MinWidth:     388,
		MaxWidth:     388,
		Height:       360,
		MaxHeight:    560,
		FitContent:   true,
		Focusable:    true,
		Shadow:       true,
		Vibrancy:     mygo.VibrancyGlass,
		CornerRadius: 16,
		Content:      ui.View(r.panelView),
	})
	r.panel.OnClosed(func() { r.panel = nil })
}

func (r *desktopRuntime) closePanel() {
	if r.panel != nil {
		r.panel.Close()
	}
}

func (r *desktopRuntime) panelView() {
	c := ui.Current()
	tick := ui.NewSignal(0)
	var cancel func()
	var schedule func()
	schedule = func() {
		cancel = c.After(time.Second, func() {
			tick.Set(tick.Peek() + 1)
			schedule()
		})
	}
	schedule()
	ui.OnCleanup(func() {
		if cancel != nil {
			cancel()
		}
	})

	bump := func() { tick.Set(tick.Peek() + 1) }

	ui.Dynamic(func() {
		_ = tick.Get()
		snap := collectTraySnapshot(r.app, time.Now(), r.panelState.normalizedDropDays())
		renderTrayPanel(snap, trayPanelActions{
			BrandIcon:    r.loadBrandImage(),
			DoctorAvatar: r.loadDoctorAvatar(snap.Sanity.AvatarCharID),
			CanSync:      r.app != nil && r.app.Skland != nil,
			Syncing:      r.panelSyncing.Load(),
			State:        &r.panelState,
			OnState:      bump,
			OnOpenMain: func() {
				r.showWindow()
				r.closePanel()
			},
			OnStopTasks: func() {
				go func() {
					ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
					defer cancel()
					r.stopAllTasks(ctx)
					c.Post(bump)
				}()
			},
			OnSyncSkland: func() {
				if r.app == nil || r.app.Skland == nil {
					return
				}
				if r.panelSyncing.CompareAndSwap(false, true) {
					bump()
					go func() {
						defer func() {
							r.panelSyncing.Store(false)
							c.Post(bump)
						}()
						ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
						defer cancel()
						_, _ = r.app.Skland.Sync(ctx)
					}()
				}
			},
			OnOpenLogs: func() {
				_ = openAppPath(mygo.PathLogs)
				r.closePanel()
			},
			OnOpenData: func() {
				_ = openAppPath(mygo.PathUserData)
				r.closePanel()
			},
			OnQuit: func() {
				r.closePanel()
				r.close(slog.Default())
				mygo.App.Quit()
			},
		})
	})
}

func taskKindSVG(kind string) *ui.SVG {
	switch kind {
	case "combat":
		return trayIconCombat
	case "training":
		return trayIconTraining
	default:
		return trayIconAutomation
	}
}

type trayPalette struct {
	dark       bool
	text       s.Color
	muted      s.Color
	dim        s.Color
	cardBg     s.Color
	cardBorder s.Color
	pillBg     s.Color
	activeTab  s.Color
	trackBg    s.Color
	divider    s.Color
	accent     s.Color
	sanityBlue s.Color
	purple     s.Color
	success    s.Color
	warning    s.Color
	danger     s.Color
}

func makeTrayPalette(theme *ui.Theme) trayPalette {
	if theme != nil && theme.Dark {
		return trayPalette{
			dark:       true,
			text:       theme.Text,
			muted:      theme.TextMuted,
			dim:        s.RGBA(255, 255, 255, 0.36),
			cardBg:     s.RGBA(255, 255, 255, 0.05),
			cardBorder: s.RGBA(255, 255, 255, 0.10),
			pillBg:     s.RGBA(255, 255, 255, 0.08),
			activeTab:  s.RGBA(255, 255, 255, 0.12),
			trackBg:    s.RGBA(255, 255, 255, 0.11),
			divider:    s.RGBA(255, 255, 255, 0.085),
			accent:     s.RGBA(56, 168, 255, 1),
			sanityBlue: s.RGBA(56, 168, 255, 1),
			purple:     s.RGBA(168, 132, 255, 1),
			success:    s.RGBA(52, 211, 108, 1),
			warning:    s.RGBA(255, 179, 36, 1),
			danger:     s.RGBA(255, 86, 76, 1),
		}
	}
	textCol := s.RGB(20, 24, 31)
	mutedCol := s.RGBA(20, 24, 31, 0.56)
	if theme != nil {
		textCol = theme.Text
		mutedCol = theme.TextMuted
	}
	return trayPalette{
		dark:       false,
		text:       textCol,
		muted:      mutedCol,
		dim:        s.RGBA(0, 0, 0, 0.38),
		cardBg:     s.RGBA(0, 0, 0, 0.035),
		cardBorder: s.RGBA(0, 0, 0, 0.085),
		pillBg:     s.RGBA(0, 0, 0, 0.055),
		activeTab:  s.RGBA(255, 255, 255, 0.85),
		trackBg:    s.RGBA(0, 0, 0, 0.09),
		divider:    s.RGBA(0, 0, 0, 0.075),
		accent:     s.RGBA(0, 122, 255, 1),
		sanityBlue: s.RGBA(14, 136, 255, 1),
		purple:     s.RGBA(126, 87, 232, 1),
		success:    s.RGBA(34, 184, 72, 1),
		warning:    s.RGBA(232, 136, 0, 1),
		danger:     s.RGBA(232, 54, 46, 1),
	}
}

type kpiCell struct {
	Icon     *ui.SVG
	Label    string
	Value    string
	Sub      string
	ValColor s.Color
	SubColor s.Color
	IconCol  s.Color
}

func renderKPIGrid(pal trayPalette, cells []kpiCell) {
	ui.Row().Style(
		s.Align(s.Stretch),
		s.Radius(12),
		s.Background(pal.cardBg),
		s.BorderWidth(1),
		s.BorderColor(pal.cardBorder),
		s.Overflow(s.Clip),
	).Children(func() {
		for i, cell := range cells {
			if i > 0 {
				ui.Box().Style(s.Width(1), s.Background(pal.divider))
			}
			valCol := cell.ValColor
			if valCol.A == 0 {
				valCol = pal.text
			}
			subCol := cell.SubColor
			if subCol.A == 0 {
				subCol = pal.muted
			}
			icCol := cell.IconCol
			if icCol.A == 0 {
				icCol = pal.muted
			}
			ui.Column().Style(s.Grow(1), s.Padding(10, 10, 9, 10), s.Gap(4)).Children(func() {
				ui.Row().Style(s.Align(s.Center), s.Gap(4)).Children(func() {
					if cell.Icon != nil {
						ui.Icon(cell.Icon).Style(s.Size(12, 12), s.TextColor(icCol))
					}
					ui.Text(cell.Label).Style(s.FontSize(10.5), s.FontWeight(s.Medium), s.TextColor(pal.muted), s.NoWrap(true))
				})
				ui.Text(cell.Value).Style(s.FontSize(16.5), s.FontWeight(s.Bold), s.TextColor(valCol), s.NoWrap(true))
				if cell.Sub != "" {
					ui.Text(cell.Sub).Style(s.FontSize(10), s.TextColor(subCol), s.MaxLines(1), s.Ellipsis("…"))
				}
			})
		}
	})
}

func renderTrayPanel(snap trayPanelSnapshot, act trayPanelActions) {
	c := ui.Current()
	theme := c.Theme()
	pal := makeTrayPalette(theme)
	state := act.State
	if state == nil {
		state = &trayPanelUIState{Tab: trayTabOverview, DropDays: 14}
	}
	notifyState := func() {
		if act.OnState != nil {
			act.OnState()
		}
	}

	vibrant := c.Vibrancy().Get()
	if vibrant {
		c.Root().Style(s.Background(s.Transparent))
	}

	root := ui.Column().Style(s.Width(388))
	if !vibrant {
		root.Style(s.Radius(14)).Material(glass.Glass{Tint: s.RGBA(theme.Surface.R, theme.Surface.G, theme.Surface.B, 0.86)})
	}

	root.Children(func() {
		// 1. Magpie-Style Top Toolbar
		ui.Row().Style(s.Align(s.Center), s.Padding(12, 14, 8, 14), s.Gap(8)).Children(func() {
			if act.BrandIcon != nil {
				ui.Image(act.BrandIcon).Style(s.Size(20, 20), s.Radius(5), s.Overflow(s.Clip))
			} else {
				ui.Icon(trayIconDashboard).Style(s.Size(18, 18), s.TextColor(pal.text))
			}
			ui.Text("La Pluma").Style(s.FontSize(13.5), s.FontWeight(s.Semibold), s.TextColor(pal.text))

			dotCol := pal.success
			if snap.Stopping {
				dotCol = pal.warning
			} else if snap.Running {
				dotCol = pal.accent
			}
			ui.Box().Style(s.Size(6, 6), s.Radius(999), s.Background(dotCol))
			if snap.Running {
				statusLabel := snap.StatusBadge
				if snap.StepText != "" {
					statusLabel += " " + snap.StepText
				}
				ui.Text(statusLabel).Style(s.FontSize(11), s.FontWeight(s.Medium), s.TextColor(dotCol))
			}

			ui.Spacer()

			// Toolbar icon 1: Refresh Skland
			if act.CanSync {
				ui.Box().Style(
					s.Size(26, 26), s.Radius(7), s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
					s.Hover(s.Background(pal.pillBg)),
				).OnClick(func() {
					if !act.Syncing && act.OnSyncSkland != nil {
						act.OnSyncSkland()
					}
				}).Children(func() {
					icCol := pal.muted
					if act.Syncing {
						icCol = pal.accent
					}
					ic := ui.Icon(trayIconRefresh).Style(s.Size(14, 14), s.TextColor(icCol))
					if act.Syncing {
						spin := ui.Loop(900*time.Millisecond, ui.Linear)
						ic.Style(s.Rotate(func() float32 { return spin.Get() * 360 }))
					}
				})
			}

			// Toolbar icon 2: Open Main Window (↗)
			ui.Box().Style(
				s.Size(26, 26), s.Radius(7), s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
				s.Hover(s.Background(pal.pillBg)),
			).OnClick(func() {
				if act.OnOpenMain != nil {
					act.OnOpenMain()
				}
			}).Children(func() {
				ui.Icon(trayIconOpenExternal).Style(s.Size(14, 14), s.TextColor(pal.muted))
			})

			// Toolbar icon 3: Stop task (when running) OR Open Logs
			if snap.Running {
				ui.Box().Style(
					s.Size(26, 26), s.Radius(7), s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
					s.Background(s.RGBA(pal.danger.R, pal.danger.G, pal.danger.B, 0.14)),
					s.Hover(s.Background(s.RGBA(pal.danger.R, pal.danger.G, pal.danger.B, 0.24))),
				).OnClick(func() {
					if !snap.Stopping && act.OnStopTasks != nil {
						act.OnStopTasks()
					}
				}).Children(func() {
					ui.Icon(trayIconStop).Style(s.Size(11, 11), s.TextColor(pal.danger))
				})
			} else {
				ui.Box().Style(
					s.Size(26, 26), s.Radius(7), s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
					s.Hover(s.Background(pal.pillBg)),
				).OnClick(func() {
					if act.OnOpenLogs != nil {
						act.OnOpenLogs()
					}
				}).Children(func() {
					ui.Icon(trayIconLogs).Style(s.Size(14, 14), s.TextColor(pal.muted))
				})
			}
		})

		// 2. Magpie-Style 4-Tab Segmented Navigation Row
		tabs := []struct {
			id    trayTab
			icon  *ui.SVG
			label string
		}{
			{trayTabOverview, trayIconDashboard, "概览"},
			{trayTabBase, trayIconDrone, "基建"},
			{trayTabDrops, trayIconChart, "掉落"},
			{trayTabSchedule, trayIconClock, "定时"},
		}
		ui.Row().Style(s.Padding(0, 14, 10, 14), s.Gap(4)).Children(func() {
			for _, tb := range tabs {
				tb := tb
				active := state.Tab == tb.id
				fg := pal.muted
				tabStyle := s.Of(
					s.Grow(1), s.Height(28), s.Gap(5), s.Align(s.Center), s.Justify(s.Center),
					s.Radius(8), s.Cursor(s.CursorPointer),
				)
				if active {
					fg = pal.text
					tabStyle = s.Of(tabStyle, s.Background(pal.activeTab), s.BorderWidth(1), s.BorderColor(pal.cardBorder))
				} else {
					tabStyle = s.Of(tabStyle, s.Hover(s.Background(pal.cardBg)))
				}
				ui.Row().Style(tabStyle).OnClick(func() {
					if state.Tab != tb.id {
						state.Tab = tb.id
						notifyState()
					}
				}).Children(func() {
					ui.Icon(tb.icon).Style(s.Size(12, 12), s.TextColor(fg))
					ui.Text(tb.label).Style(s.FontSize(11.5), s.FontWeight(s.Medium), s.TextColor(fg))
				})
			}
		})

		// 3. Tab Body
		ui.Column().Style(s.Padding(0, 14, 12, 14), s.Gap(10)).Children(func() {
			switch state.Tab {
			case trayTabBase:
				renderTrayBaseTab(pal, snap)
			case trayTabDrops:
				renderTrayDropsTab(pal, snap, state, act, notifyState)
			case trayTabSchedule:
				renderTrayScheduleTab(pal, snap, act)
			default:
				renderTrayOverviewTab(pal, snap, act)
			}

			if snap.HasUpdate {
				ui.Row().Style(
					s.Align(s.Center), s.Gap(7), s.Padding(7, 11), s.Radius(10),
					s.Background(s.RGBA(pal.accent.R, pal.accent.G, pal.accent.B, 0.12)),
					s.BorderWidth(1), s.BorderColor(s.RGBA(pal.accent.R, pal.accent.G, pal.accent.B, 0.24)),
					s.Cursor(s.CursorPointer),
				).OnClick(func() {
					if act.OnOpenMain != nil {
						act.OnOpenMain()
					}
				}).Children(func() {
					ui.Icon(trayIconDownload).Style(s.Size(13, 13), s.TextColor(pal.accent))
					ui.Text(fmt.Sprintf("发现新版本 v%s", snap.LatestVersion)).Style(s.FontSize(11.5), s.FontWeight(s.Semibold), s.TextColor(pal.accent))
					ui.Spacer()
					ui.Icon(trayIconChevronRight).Style(s.Size(12, 12), s.TextColor(pal.accent))
				})
			}
		})

		// 4. Whisper-Clean Magpie Footer
		ui.Box().Style(s.Height(1), s.Background(pal.divider))
		ui.Row().Style(s.Align(s.Center), s.Padding(7, 14, 8, 14), s.Gap(10)).Children(func() {
			ui.Text(fmt.Sprintf("v%s", snap.Version)).Style(s.FontSize(10.5), s.TextColor(pal.dim))

			ui.Row().Style(
				s.Align(s.Center), s.Gap(4), s.Padding(2, 6), s.Radius(5), s.Cursor(s.CursorPointer),
				s.Hover(s.Background(pal.pillBg)),
			).OnClick(func() {
				if act.OnOpenData != nil {
					act.OnOpenData()
				}
			}).Children(func() {
				ui.Icon(trayIconFolder).Style(s.Size(11, 11), s.TextColor(pal.muted))
				ui.Text("数据目录").Style(s.FontSize(11), s.TextColor(pal.muted))
			})

			ui.Spacer()

			ui.Row().Style(
				s.Align(s.Center), s.Gap(4), s.Padding(2, 6), s.Radius(5), s.Cursor(s.CursorPointer),
				s.TextColor(pal.muted),
				s.Hover(s.Background(s.RGBA(pal.danger.R, pal.danger.G, pal.danger.B, 0.14)), s.TextColor(pal.danger)),
			).OnClick(func() {
				if act.OnQuit != nil {
					act.OnQuit()
				}
			}).Children(func() {
				ui.Text("退出").Style(s.FontSize(11.5), s.FontWeight(s.Medium))
			})
		})
	})
}

func renderTrayOverviewTab(pal trayPalette, snap trayPanelSnapshot, act trayPanelActions) {
	if snap.Sanity.Available {
		ratio := float32(0)
		if snap.Sanity.Max > 0 {
			ratio = float32(snap.Sanity.Current) / float32(snap.Sanity.Max)
			if ratio > 1 {
				ratio = 1
			}
			if ratio < 0 {
				ratio = 0
			}
		}
		toneColor := pal.sanityBlue
		if snap.Sanity.Full {
			toneColor = pal.success
		} else if snap.Sanity.High {
			toneColor = pal.warning
		}

		fillRatio := float32(0)
		if ratio > 0 {
			if ratio >= 1 {
				fillRatio = 0.56
			} else {
				fillRatio = 0.20 + ratio*0.32
			}
		}
		backTopA, backBotA := float32(0.09), float32(0.03)
		frontTopA, frontBotA := float32(0.14), float32(0.22)
		if !pal.dark {
			backTopA, backBotA = 0.06, 0.02
			frontTopA, frontBotA = 0.09, 0.15
		}

		ui.Box().Style(
			s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Overflow(s.Clip),
		).Children(func() {
			if fillRatio > 0 {
				ui.Box().Style(s.Position(s.Absolute), s.Top(0), s.Right(0), s.Bottom(0), s.Left(0)).Draw(func(p *ui.Painter, r ui.Rect) {
					if r.W <= 0 || r.H <= 0 {
						return
					}
					baseY := r.Y + r.H*(1-fillRatio)
					amp := float32(5.0)

					var back ui.Path
					back.MoveTo(r.X, baseY+2)
					back.CubeTo(r.X+r.W*0.30, baseY-amp*1.2, r.X+r.W*0.70, baseY+amp*1.1, r.X+r.W, baseY-1)
					back.LineTo(r.X+r.W, r.Y+r.H)
					back.LineTo(r.X, r.Y+r.H)
					back.Close()
					p.FillPathGradient(&back, ui.LinearGradient{
						From:  s.RGBA(toneColor.R, toneColor.G, toneColor.B, backTopA),
						To:    s.RGBA(toneColor.R, toneColor.G, toneColor.B, backBotA),
						Angle: 180,
					})

					var front ui.Path
					front.MoveTo(r.X, baseY-1)
					front.CubeTo(r.X+r.W*0.34, baseY+amp*1.1, r.X+r.W*0.66, baseY-amp*1.2, r.X+r.W, baseY+2)
					front.LineTo(r.X+r.W, r.Y+r.H)
					front.LineTo(r.X, r.Y+r.H)
					front.Close()
					p.FillPathGradient(&front, ui.LinearGradient{
						From:  s.RGBA(toneColor.R, toneColor.G, toneColor.B, frontTopA),
						To:    s.RGBA(toneColor.R, toneColor.G, toneColor.B, frontBotA),
						Angle: 180,
					})
				})
			}

			ui.Column().Style(s.Padding(11, 13, 11, 13), s.Gap(7)).Children(func() {
				ui.Row().Style(s.Align(s.Center), s.Gap(7)).Children(func() {
					if act.DoctorAvatar != nil {
						ui.Image(act.DoctorAvatar).Fit(ui.Cover).Style(
							s.Size(24, 24), s.Radius(999), s.Overflow(s.Clip),
							s.BorderWidth(1), s.BorderColor(s.RGBA(255, 255, 255, 0.18)),
						)
					} else {
						ui.Box().Style(
							s.Size(24, 24), s.Radius(999),
							s.Background(s.RGBA(toneColor.R, toneColor.G, toneColor.B, 0.16)),
							s.Align(s.Center), s.Justify(s.Center),
						).Children(func() {
							ui.Icon(trayIconDashboard).Style(s.Size(12, 12), s.TextColor(toneColor))
						})
					}
					docName := snap.Sanity.Nickname
					if docName == "" {
						docName = "博士"
					}
					ui.Text(docName).Style(s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(pal.text), s.MaxLines(1), s.Ellipsis("…"))
					if snap.Sanity.Level > 0 {
						ui.Text(fmt.Sprintf("Lv.%d", snap.Sanity.Level)).Style(s.FontSize(10.5), s.TextColor(pal.muted))
					}
					ui.Spacer()
					etaCol := pal.muted
					etaIcon := trayIconClock
					if snap.Sanity.Full {
						etaCol = pal.success
						etaIcon = trayIconCheck
					}
					ui.Row().Style(s.Align(s.Center), s.Gap(4)).Children(func() {
						ui.Icon(etaIcon).Style(s.Size(12, 12), s.TextColor(etaCol))
						ui.Text(snap.Sanity.ClockLabel).Style(s.FontSize(11.5), s.FontWeight(s.Semibold), s.TextColor(etaCol), s.NoWrap(true))
					})
				})

				ui.Row().Style(s.Align(s.Center), s.Gap(9)).Children(func() {
					ui.Icon(trayIconSanity).Style(s.Size(30, 30), s.TextColor(toneColor))
					ui.Row().Style(s.Align(s.End), s.Gap(3)).Children(func() {
						ui.Text(fmt.Sprintf("%d", snap.Sanity.Current)).Style(s.FontSize(30), s.FontWeight(s.Bold), s.TextColor(pal.text))
						ui.Text(fmt.Sprintf("/%d", snap.Sanity.Max)).Style(s.FontSize(13), s.FontWeight(s.Medium), s.TextColor(pal.muted), s.Padding(0, 0, 4, 0))
					})
					ui.Spacer()
					if !snap.Sanity.Full && snap.Sanity.RemainShort != "" {
						ui.Text(fmt.Sprintf("剩 %s", snap.Sanity.RemainShort)).Style(s.FontSize(11), s.FontWeight(s.Medium), s.TextColor(pal.muted), s.NoWrap(true))
					}
				})
			})
		})

		dailyDone := snap.Sanity.DailyMax > 0 && snap.Sanity.DailyCur >= snap.Sanity.DailyMax
		weeklyDone := snap.Sanity.WeeklyMax > 0 && snap.Sanity.WeeklyCur >= snap.Sanity.WeeklyMax
		campDone := snap.Sanity.CampaignMax > 0 && snap.Sanity.CampaignCur >= snap.Sanity.CampaignMax

		dailyVal, dailySub := "—", "未同步"
		if snap.Sanity.DailyMax > 0 {
			dailyVal = fmt.Sprintf("%d/%d", snap.Sanity.DailyCur, snap.Sanity.DailyMax)
			if dailyDone {
				dailySub = "已完成"
			} else {
				dailySub = fmt.Sprintf("剩 %d", snap.Sanity.DailyMax-snap.Sanity.DailyCur)
			}
		}
		weeklyVal, weeklySub := "—", "未同步"
		if snap.Sanity.WeeklyMax > 0 {
			weeklyVal = fmt.Sprintf("%d", snap.Sanity.WeeklyCur)
			if weeklyDone {
				weeklySub = "已完成"
			} else {
				weeklySub = fmt.Sprintf("/ %d", snap.Sanity.WeeklyMax)
			}
		}
		campVal, campSub := "—", "未同步"
		if snap.Sanity.CampaignMax > 0 {
			campVal = fmt.Sprintf("%d", snap.Sanity.CampaignCur)
			if campDone {
				campSub = "本周已满"
			} else {
				campSub = fmt.Sprintf("/ %d", snap.Sanity.CampaignMax)
			}
		}
		droneVal, droneSub := "—", "基建"
		droneCol, droneSubCol := pal.text, pal.muted
		if snap.Sanity.LaborMax > 0 {
			droneVal = fmt.Sprintf("%d", snap.Sanity.LaborCur)
			if snap.Sanity.TiredCount > 0 {
				droneCol = pal.warning
				droneSub = fmt.Sprintf("疲劳 %d", snap.Sanity.TiredCount)
				droneSubCol = pal.warning
			} else if snap.Sanity.RecruitReady > 0 {
				droneCol = pal.accent
				droneSub = fmt.Sprintf("公招 %d", snap.Sanity.RecruitReady)
				droneSubCol = pal.accent
			} else {
				droneSub = fmt.Sprintf("/ %d", snap.Sanity.LaborMax)
			}
		}

		iconTone := func(done bool) s.Color {
			if done {
				return pal.text
			}
			return pal.muted
		}
		renderKPIGrid(pal, []kpiCell{
			{Icon: trayIconDaily, Label: "日常", Value: dailyVal, Sub: dailySub, IconCol: iconTone(dailyDone), ValColor: iconTone(dailyDone)},
			{Icon: trayIconWeekly, Label: "周常", Value: weeklyVal, Sub: weeklySub, IconCol: iconTone(weeklyDone), ValColor: iconTone(weeklyDone)},
			{Icon: trayIconCampaign, Label: "剿灭", Value: campVal, Sub: campSub, IconCol: iconTone(campDone), ValColor: iconTone(campDone)},
			{Icon: trayIconDrone, Label: "无人机", Value: droneVal, Sub: droneSub, IconCol: droneCol, ValColor: droneCol, SubColor: droneSubCol},
		})
	}

	ui.Column().Style(
		s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Padding(10, 12), s.Gap(7),
	).Children(func() {
		if snap.Running {
			wellCol := pal.accent
			if snap.Stopping {
				wellCol = pal.warning
			}
			ui.Row().Style(s.Align(s.Center), s.Gap(9)).Children(func() {
				ui.Box().Style(
					s.Size(28, 28), s.Radius(999),
					s.Background(s.RGBA(wellCol.R, wellCol.G, wellCol.B, 0.16)),
					s.Align(s.Center), s.Justify(s.Center),
				).Children(func() {
					ui.Icon(taskKindSVG(snap.TaskKind)).Style(s.Size(14, 14), s.TextColor(wellCol))
				})
				ui.Column().Style(s.Grow(1), s.Gap(5)).Children(func() {
					ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
						ui.Text(snap.TaskTitle).Style(s.FontSize(12.5), s.FontWeight(s.Semibold), s.TextColor(pal.text), s.MaxLines(1), s.Ellipsis("…"))
						if snap.StepText != "" {
							ui.Box().Style(s.Padding(1, 6), s.Radius(999), s.Background(s.RGBA(wellCol.R, wellCol.G, wellCol.B, 0.16))).Children(func() {
								ui.Text(snap.StepText).Style(s.FontSize(10), s.FontWeight(s.Semibold), s.TextColor(wellCol))
							})
						}
						ui.Spacer()
						if snap.ElapsedText != "" {
							ui.Row().Style(s.Align(s.Center), s.Gap(3)).Children(func() {
								ui.Icon(trayIconClock).Style(s.Size(11, 11), s.TextColor(pal.muted))
								ui.Text(snap.ElapsedText).Style(s.FontSize(11), s.FontWeight(s.Semibold), s.TextColor(pal.muted), s.NoWrap(true))
							})
						}
					})
					if snap.StepProgress > 0 {
						pct := float32(min(snap.StepProgress, 1.0)) * 100
						ui.Box().Style(s.Height(4), s.Radius(999), s.Background(pal.trackBg), s.Overflow(s.Clip)).Children(func() {
							ui.Box().Style(s.Height(4), s.Width(s.Percent(pct)), s.Radius(999), s.Background(wellCol))
						})
					}
				})
			})
		} else {
			lastIcon := trayIconCheckCircle
			lastTint := pal.success
			if snap.LastFailed {
				lastIcon = trayIconAlertCircle
				lastTint = pal.danger
			} else if snap.LastSummary == "暂无记录" {
				lastTint = pal.muted
			}
			ui.Row().Style(s.Align(s.Center), s.Gap(8)).Children(func() {
				ui.Box().Style(
					s.Size(22, 22), s.Radius(999),
					s.Background(s.RGBA(lastTint.R, lastTint.G, lastTint.B, 0.14)),
					s.Align(s.Center), s.Justify(s.Center),
				).Children(func() {
					ui.Icon(lastIcon).Style(s.Size(12, 12), s.TextColor(lastTint))
				})
				ui.Text("最近执行").Style(s.FontSize(11.5), s.TextColor(pal.muted), s.NoWrap(true))
				ui.Spacer()
				ui.Row().Style(s.Align(s.Center), s.Gap(5)).Children(func() {
					ui.Text(snap.LastSummary).Style(s.FontSize(11.5), s.FontWeight(s.Medium), s.TextColor(pal.text), s.MaxLines(1), s.Ellipsis("…"))
					if snap.LastDuration != "" {
						ui.Text(snap.LastDuration).Style(s.FontSize(10.5), s.TextColor(pal.muted), s.NoWrap(true))
					}
				})
			})
			ui.Box().Style(s.Height(1), s.Background(pal.divider))
			schedTint := pal.accent
			if snap.NextSchedule == "未启用" {
				schedTint = pal.muted
			}
			ui.Row().Style(s.Align(s.Center), s.Gap(8)).Children(func() {
				ui.Box().Style(
					s.Size(22, 22), s.Radius(999),
					s.Background(s.RGBA(schedTint.R, schedTint.G, schedTint.B, 0.14)),
					s.Align(s.Center), s.Justify(s.Center),
				).Children(func() {
					ui.Icon(trayIconClock).Style(s.Size(12, 12), s.TextColor(schedTint))
				})
				ui.Text("下次定时").Style(s.FontSize(11.5), s.TextColor(pal.muted), s.NoWrap(true))
				ui.Spacer()
				ui.Text(snap.NextSchedule).Style(s.FontSize(11.5), s.FontWeight(s.Medium), s.TextColor(pal.text), s.NoWrap(true))
			})
		}
	})
}

func renderTrayBaseTab(pal trayPalette, snap trayPanelSnapshot) {
	if !snap.Sanity.Available {
		ui.Column().Style(
			s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder),
			s.Padding(24, 14), s.Align(s.Center), s.Gap(6),
		).Children(func() {
			ui.Icon(trayIconDrone).Style(s.Size(22, 22), s.TextColor(pal.muted))
			ui.Text("未绑定森空岛账号").Style(s.FontSize(12), s.TextColor(pal.muted))
		})
		return
	}

	droneVal, droneSub := "—", "无数据"
	if snap.Sanity.LaborMax > 0 {
		droneVal = fmt.Sprintf("%d", snap.Sanity.LaborCur)
		droneSub = fmt.Sprintf("/ %d", snap.Sanity.LaborMax)
	}
	recruitVal := fmt.Sprintf("%d", snap.Sanity.RecruitReady)
	recruitSub := fmt.Sprintf("共 %d 槽", max(snap.Sanity.RecruitTotal, 4))
	recruitCol := pal.text
	if snap.Sanity.RecruitReady > 0 {
		recruitCol = pal.accent
	}
	trainVal, trainSub, trainCol := "空闲", "训练室", pal.muted
	if snap.Sanity.TrainingName != "" {
		if snap.Sanity.TrainingDone {
			trainVal = "已完成"
			trainCol = pal.success
		} else {
			trainVal = snap.Sanity.TrainingRemain
			trainCol = pal.purple
		}
		trainSub = snap.Sanity.TrainingName
	}
	tiredVal, tiredSub, tiredCol := fmt.Sprintf("%d", snap.Sanity.TiredCount), "状态良好", pal.success
	if snap.Sanity.TiredCount > 0 {
		tiredSub = "待换班"
		tiredCol = pal.warning
	}

	renderKPIGrid(pal, []kpiCell{
		{Icon: trayIconDrone, Label: "无人机", Value: droneVal, Sub: droneSub, IconCol: pal.accent},
		{Icon: trayIconRecruit, Label: "公招", Value: recruitVal, Sub: recruitSub, IconCol: recruitCol, ValColor: recruitCol},
		{Icon: trayIconTraining, Label: "专精", Value: trainVal, Sub: trainSub, IconCol: trainCol, ValColor: trainCol},
		{Icon: trayIconTired, Label: "疲劳", Value: tiredVal, Sub: tiredSub, IconCol: tiredCol, ValColor: tiredCol, SubColor: tiredCol},
	})

	renderProgressRow := func(dotCol s.Color, icon *ui.SVG, title, right, sub string, ratio float32) {
		ui.Column().Style(s.Gap(5)).Children(func() {
			ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
				ui.Box().Style(s.Size(7, 7), s.Radius(2), s.Background(dotCol))
				ui.Icon(icon).Style(s.Size(13, 13), s.TextColor(pal.muted))
				ui.Text(title).Style(s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(pal.text))
				ui.Spacer()
				ui.Text(right).Style(s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(pal.text), s.NoWrap(true))
			})
			pct := max(min(ratio, 1), 0) * 100
			ui.Box().Style(s.Height(4), s.Radius(999), s.Background(pal.trackBg), s.Overflow(s.Clip)).Children(func() {
				if pct > 0 {
					ui.Box().Style(s.Height(4), s.Width(s.Percent(pct)), s.Radius(999), s.Background(dotCol))
				}
			})
			if sub != "" {
				ui.Text(sub).Style(s.FontSize(10.5), s.TextColor(pal.muted), s.MaxLines(1), s.Ellipsis("…"))
			}
		})
	}

	ui.Column().Style(
		s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Padding(11, 12), s.Gap(11),
	).Children(func() {
		if snap.Sanity.LaborMax > 0 {
			r := float32(snap.Sanity.LaborCur) / float32(snap.Sanity.LaborMax)
			col := pal.accent
			if r >= 0.95 {
				col = pal.warning
			}
			renderProgressRow(col, trayIconDrone, "无人机充能",
				fmt.Sprintf("%d / %d", snap.Sanity.LaborCur, snap.Sanity.LaborMax),
				fmt.Sprintf("已充能 %d%%", min(int(math.Round(float64(r)*100)), 100)), r)
		}

		recruitTotal := max(snap.Sanity.RecruitTotal, 4)
		rRec := float32(snap.Sanity.RecruitReady) / float32(recruitTotal)
		renderProgressRow(pal.success, trayIconRecruit, "公开招募",
			fmt.Sprintf("就绪 %d / %d", snap.Sanity.RecruitReady, recruitTotal),
			fmt.Sprintf("可刷新次数 %d", snap.Sanity.HireRefresh), rRec)

		clueRatio := float32(snap.Sanity.ClueCount) / 7.0
		clueSub := "会客室收集线索中"
		if snap.Sanity.ClueSharing {
			clueSub = "线索交流进行中"
		}
		renderProgressRow(pal.warning, trayIconClue, "会客室线索",
			fmt.Sprintf("%d / 7", snap.Sanity.ClueCount), clueSub, clueRatio)

		if snap.Sanity.TrainingName != "" {
			trSub := "正在专精训练"
			if snap.Sanity.TrainerName != "" {
				trSub = fmt.Sprintf("协助干员 %s", snap.Sanity.TrainerName)
			}
			trRight := snap.Sanity.TrainingRemain
			trRatio := float32(0.65)
			if snap.Sanity.TrainingDone {
				trRight = "已完成"
				trRatio = 1
			}
			renderProgressRow(pal.purple, trayIconTraining, "训练室 · "+snap.Sanity.TrainingName, trRight, trSub, trRatio)
		}
	})
}

func renderTrayDropsTab(pal trayPalette, snap trayPanelSnapshot, state *trayPanelUIState, act trayPanelActions, notifyState func()) {
	days := state.normalizedDropDays()

	ui.Row().Style(s.Align(s.Center), s.Gap(4)).Children(func() {
		ui.Row().Style(s.Padding(2, 2), s.Radius(8), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Gap(2)).Children(func() {
			for _, d := range []int{7, 14, 30} {
				d := d
				active := days == d
				fg := pal.muted
				pillStyle := s.Of(s.Padding(4, 9), s.Radius(6), s.Cursor(s.CursorPointer))
				if active {
					fg = pal.text
					pillStyle = s.Of(pillStyle, s.Background(pal.activeTab))
				} else {
					pillStyle = s.Of(pillStyle, s.Hover(s.Background(pal.pillBg)))
				}
				ui.Box().Style(pillStyle).OnClick(func() {
					if state.DropDays != d {
						state.DropDays = d
						notifyState()
					}
				}).Children(func() {
					ui.Text(fmt.Sprintf("%d 天", d)).Style(s.FontSize(11), s.FontWeight(s.Medium), s.TextColor(fg))
				})
			}
		})
		ui.Spacer()
		ui.Row().Style(
			s.Align(s.Center), s.Gap(3), s.Padding(3, 6), s.Radius(6), s.Cursor(s.CursorPointer),
			s.Hover(s.Background(pal.pillBg)),
		).OnClick(func() {
			if act.OnOpenMain != nil {
				act.OnOpenMain()
			}
		}).Children(func() {
			ui.Text("打开数据").Style(s.FontSize(11), s.TextColor(pal.muted))
			ui.Icon(trayIconChevronRight).Style(s.Size(11, 11), s.TextColor(pal.muted))
		})
	})

	avgSanity := 0.0
	if snap.Drops.ActiveDays > 0 {
		avgSanity = snap.Drops.TotalSanity / float64(snap.Drops.ActiveDays)
	}
	renderKPIGrid(pal, []kpiCell{
		{Icon: trayIconSanity, Label: "消耗理智", Value: formatMetricCount(snap.Drops.TotalSanity), Sub: fmt.Sprintf("近 %d 天", days), IconCol: pal.accent},
		{Icon: trayIconCombat, Label: "作战次数", Value: formatMetricCount(snap.Drops.TotalBattle), Sub: fmt.Sprintf("%d 个关卡", snap.Drops.StageCount), IconCol: pal.purple},
		{Icon: trayIconDaily, Label: "理智药/石", Value: fmt.Sprintf("%.0f / %.0f", snap.Drops.TotalMed, snap.Drops.TotalStone), Sub: "药剂 / 源石", IconCol: pal.success, ValColor: pal.success},
		{Icon: trayIconChart, Label: "日均理智", Value: formatMetricCount(avgSanity), Sub: fmt.Sprintf("活跃 %d 天", snap.Drops.ActiveDays), IconCol: pal.warning},
	})

	ui.Column().Style(
		s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Padding(10, 12, 11, 12), s.Gap(10),
	).Children(func() {
		ui.Row().Style(s.Align(s.Center)).Children(func() {
			ui.Row().Style(s.Padding(2, 2), s.Radius(7), s.Background(pal.pillBg), s.Gap(2)).Children(func() {
				for _, m := range []struct {
					id    trayDropMetric
					label string
				}{
					{trayDropMetricSanity, "理智"},
					{trayDropMetricBattles, "次数"},
				} {
					m := m
					active := state.DropMetric == m.id
					fg := pal.muted
					mStyle := s.Of(s.Padding(3, 9), s.Radius(5), s.Cursor(s.CursorPointer))
					if active {
						fg = pal.text
						mStyle = s.Of(mStyle, s.Background(pal.activeTab))
					}
					ui.Box().Style(mStyle).OnClick(func() {
						if state.DropMetric != m.id {
							state.DropMetric = m.id
							notifyState()
						}
					}).Children(func() {
						ui.Text(m.label).Style(s.FontSize(10.5), s.FontWeight(s.Medium), s.TextColor(fg))
					})
				}
			})
			ui.Spacer()
			ui.Text(fmt.Sprintf("每日趋势 (%d 天)", days)).Style(s.FontSize(10.5), s.TextColor(pal.dim))
		})

		renderDropsBarChart(pal, snap.Drops.Daily, state.DropMetric)

		if len(snap.Drops.TopStages) > 0 {
			ui.Box().Style(s.Height(1), s.Background(pal.divider))
			stageColors := []s.Color{pal.purple, pal.warning, pal.accent, pal.success}
			maxVal := 0.0
			for _, st := range snap.Drops.TopStages {
				v := st.Sanity
				if state.DropMetric == trayDropMetricBattles {
					v = st.Battles
				}
				if v > maxVal {
					maxVal = v
				}
			}
			ui.Column().Style(s.Gap(8)).Children(func() {
				for i, st := range snap.Drops.TopStages {
					col := stageColors[i%len(stageColors)]
					val := st.Sanity
					valText := fmt.Sprintf("%s 理智", formatMetricCount(st.Sanity))
					subText := fmt.Sprintf("%.0f 次作战", st.Battles)
					if state.DropMetric == trayDropMetricBattles {
						val = st.Battles
						valText = fmt.Sprintf("%.0f 次", st.Battles)
						subText = fmt.Sprintf("%s 理智", formatMetricCount(st.Sanity))
					}
					ratio := float32(0)
					if maxVal > 0 {
						ratio = float32(val / maxVal)
					}
					ui.Column().Style(s.Gap(4)).Children(func() {
						ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
							ui.Box().Style(s.Size(7, 7), s.Radius(2), s.Background(col))
							ui.Icon(trayIconCombat).Style(s.Size(12, 12), s.TextColor(pal.muted))
							ui.Text(st.Stage).Style(s.FontSize(11.5), s.FontWeight(s.Semibold), s.TextColor(pal.text))
							ui.Text(subText).Style(s.FontSize(10), s.TextColor(pal.muted))
							ui.Spacer()
							ui.Text(valText).Style(s.FontSize(11.5), s.FontWeight(s.Semibold), s.TextColor(pal.text), s.NoWrap(true))
						})
						ui.Box().Style(s.Height(4), s.Radius(999), s.Background(pal.trackBg), s.Overflow(s.Clip)).Children(func() {
							if ratio > 0 {
								ui.Box().Style(s.Height(4), s.Width(s.Percent(max(ratio*100, 3))), s.Radius(999), s.Background(col))
							}
						})
					})
				}
			})
		} else {
			ui.Text("该时间段暂无作战掉落记录").Style(s.FontSize(11), s.TextColor(pal.muted))
		}
	})
}

func renderDropsBarChart(pal trayPalette, daily []trayDailyPoint, metric trayDropMetric) {
	maxVal := 0.0
	for _, d := range daily {
		v := d.Sanity
		if metric == trayDropMetricBattles {
			v = d.Battles
		}
		if v > maxVal {
			maxVal = v
		}
	}
	if maxVal <= 0 {
		maxVal = 100
	}
	step := math.Pow(10, math.Floor(math.Log10(maxVal)))
	ceilMax := math.Ceil(maxVal/step) * step
	if ceilMax < 4 {
		ceilMax = 4
	}

	barColor := pal.purple
	if metric == trayDropMetricBattles {
		barColor = pal.accent
	}

	ui.Row().Style(s.Gap(6), s.Height(92)).Children(func() {
		ui.Column().Style(s.Width(30), s.Height(76), s.Justify(s.SpaceBetween), s.Align(s.End)).Children(func() {
			ui.Text(formatMetricCount(ceilMax)).Style(s.FontSize(9.5), s.TextColor(pal.dim), s.NoWrap(true))
			ui.Text(formatMetricCount(ceilMax/2)).Style(s.FontSize(9.5), s.TextColor(pal.dim), s.NoWrap(true))
			ui.Text("0").Style(s.FontSize(9.5), s.TextColor(pal.dim), s.NoWrap(true))
		})

		ui.Column().Style(s.Grow(1), s.Gap(4)).Children(func() {
			ui.Box().Style(s.Height(76)).Draw(func(p *ui.Painter, r ui.Rect) {
				if r.W <= 0 || r.H <= 0 {
					return
				}
				for _, frac := range []float32{0.05, 0.50, 0.96} {
					y := r.Y + r.H*frac
					p.Line(r.X, y, r.X+r.W, y, 1, pal.divider)
				}
				n := len(daily)
				if n == 0 {
					return
				}
				slotW := r.W / float32(n)
				barW := min(max(slotW*0.64, 3), 14)
				baseY := r.Y + r.H*0.96
				usableH := r.H * 0.90
				for i, d := range daily {
					v := d.Sanity
					if metric == trayDropMetricBattles {
						v = d.Battles
					}
					if v <= 0 {
						continue
					}
					h := float32(v/ceilMax) * usableH
					if h < 3 {
						h = 3
					}
					x := r.X + float32(i)*slotW + (slotW-barW)/2
					col := barColor
					if i == n-1 {
						col = pal.accent
						if metric == trayDropMetricBattles {
							col = pal.success
						}
					}
					p.FillRadii(ui.Rect{X: x, Y: baseY - h, W: barW, H: h}, [4]float32{3, 3, 0, 0}, col)
				}
			})

			ui.Row().Style(s.Justify(s.SpaceBetween)).Children(func() {
				if len(daily) > 0 {
					ui.Text(formatShortDate(daily[0].Date)).Style(s.FontSize(9.5), s.TextColor(pal.dim), s.NoWrap(true))
					if len(daily) >= 3 {
						ui.Text(formatShortDate(daily[len(daily)/2].Date)).Style(s.FontSize(9.5), s.TextColor(pal.dim), s.NoWrap(true))
					}
					if len(daily) >= 2 {
						ui.Text(formatShortDate(daily[len(daily)-1].Date)).Style(s.FontSize(9.5), s.TextColor(pal.dim), s.NoWrap(true))
					}
				}
			})
		})
	})
}

func renderTrayScheduleTab(pal trayPalette, snap trayPanelSnapshot, act trayPanelActions) {
	ui.Column().Style(
		s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Padding(11, 12), s.Gap(8),
	).Children(func() {
		ui.Row().Style(s.Align(s.Center), s.Gap(8)).Children(func() {
			wellCol := pal.success
			icon := trayIconCheckCircle
			title := "最近执行"
			if snap.Running {
				wellCol = pal.accent
				if snap.Stopping {
					wellCol = pal.warning
				}
				icon = taskKindSVG(snap.TaskKind)
				title = snap.TaskTitle
			} else if snap.LastFailed {
				wellCol = pal.danger
				icon = trayIconAlertCircle
			} else if snap.LastSummary == "暂无记录" {
				wellCol = pal.muted
			}
			ui.Box().Style(
				s.Size(24, 24), s.Radius(999),
				s.Background(s.RGBA(wellCol.R, wellCol.G, wellCol.B, 0.15)),
				s.Align(s.Center), s.Justify(s.Center),
			).Children(func() {
				ui.Icon(icon).Style(s.Size(13, 13), s.TextColor(wellCol))
			})
			ui.Text(title).Style(s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(pal.text))
			ui.Spacer()
			if snap.Running {
				if snap.ElapsedText != "" {
					ui.Text(snap.ElapsedText).Style(s.FontSize(11), s.FontWeight(s.Semibold), s.TextColor(pal.muted))
				}
			} else if snap.LastDuration != "" {
				ui.Text(snap.LastDuration).Style(s.FontSize(11), s.TextColor(pal.muted))
			}
		})

		if snap.Running {
			if snap.StepProgress > 0 {
				pct := float32(min(snap.StepProgress, 1.0)) * 100
				ui.Box().Style(s.Height(5), s.Radius(999), s.Background(pal.trackBg), s.Overflow(s.Clip)).Children(func() {
					ui.Box().Style(s.Height(5), s.Width(s.Percent(pct)), s.Radius(999), s.Background(pal.accent))
				})
			}
			ui.Row().Style(s.Align(s.Center)).Children(func() {
				stepInfo := "任务执行中"
				if snap.StepText != "" {
					stepInfo = "当前进度 " + snap.StepText
				}
				ui.Text(stepInfo).Style(s.FontSize(11), s.TextColor(pal.muted))
				ui.Spacer()
				ui.Row().Style(
					s.Align(s.Center), s.Gap(4), s.Padding(4, 10), s.Radius(999),
					s.Background(s.RGBA(pal.danger.R, pal.danger.G, pal.danger.B, 0.16)),
					s.BorderWidth(1), s.BorderColor(s.RGBA(pal.danger.R, pal.danger.G, pal.danger.B, 0.30)),
					s.Hover(s.Background(s.RGBA(pal.danger.R, pal.danger.G, pal.danger.B, 0.24))),
					s.Cursor(s.CursorPointer),
				).OnClick(func() {
					if !snap.Stopping && act.OnStopTasks != nil {
						act.OnStopTasks()
					}
				}).Children(func() {
					ui.Icon(trayIconStop).Style(s.Size(10, 10), s.TextColor(pal.danger))
					lbl := "终止"
					if snap.Stopping {
						lbl = "停止中"
					}
					ui.Text(lbl).Style(s.FontSize(11), s.FontWeight(s.Semibold), s.TextColor(pal.danger))
				})
			})
		} else {
			ui.Text(snap.LastSummary).Style(s.FontSize(11.5), s.TextColor(pal.muted))
		}
	})

	ui.Column().Style(
		s.Radius(12), s.Background(pal.cardBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder), s.Padding(11, 12), s.Gap(8),
	).Children(func() {
		ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
			ui.Icon(trayIconClock).Style(s.Size(13, 13), s.TextColor(pal.accent))
			ui.Text("定时计划").Style(s.FontSize(12), s.FontWeight(s.Semibold), s.TextColor(pal.text))
			ui.Spacer()
			ui.Text("下次 "+snap.NextSchedule).Style(s.FontSize(11), s.FontWeight(s.Medium), s.TextColor(pal.accent))
		})
		ui.Box().Style(s.Height(1), s.Background(pal.divider))
		if len(snap.Schedules) == 0 {
			ui.Text("暂未启用定时任务，可在主窗口配置定时触发").Style(s.FontSize(11), s.TextColor(pal.muted))
		} else {
			for _, sc := range snap.Schedules {
				ui.Row().Style(s.Align(s.Center), s.Gap(6)).Children(func() {
					ui.Icon(trayIconAutomation).Style(s.Size(12, 12), s.TextColor(pal.muted))
					ui.Text(sc.Label).Style(s.FontSize(11.5), s.FontWeight(s.Medium), s.TextColor(pal.text))
					ui.Spacer()
					ui.Row().Style(s.Gap(4)).Children(func() {
						for _, tm := range sc.Times {
							ui.Box().Style(s.Padding(2, 7), s.Radius(6), s.Background(pal.pillBg), s.BorderWidth(1), s.BorderColor(pal.cardBorder)).Children(func() {
								ui.Text(tm).Style(s.FontSize(10.5), s.FontWeight(s.Semibold), s.TextColor(pal.text))
							})
						}
					})
				})
			}
		}
	})
}

// buildTrayIconPNG renders a crisp 44x44 (@2x Retina 22pt) supersampled monochrome
// quill/feather template icon representing La Pluma for the macOS menu bar.
func buildTrayIconPNG() []byte {
	const size = 44
	const ss = 4
	img := image.NewNRGBA(image.Rect(0, 0, size, size))

	baseR, baseG, baseB := uint8(0), uint8(0), uint8(0)
	if runtime.GOOS != "darwin" {
		baseR, baseG, baseB = 79, 124, 255
	}

	insideQuill := func(nx, ny float64) bool {
		ax, ay := nx-0.14, ny-0.86
		const invLen = 1.0 / (0.72 * math.Sqrt2)
		u := (ax - ay) * 0.70710678 * invLen
		v := -(ax + ay) * 0.70710678 * invLen
		if u < -0.02 || u > 1.02 {
			return false
		}
		if u >= 0.0 && u <= 0.28 && math.Abs(v) < 0.036 {
			return true
		}
		if u >= 0.0 && u <= 0.16 {
			w := 0.055 * math.Sin(math.Pi*u/0.16)
			if math.Abs(v) < w {
				return true
			}
		}
		if u >= 0.22 && u <= 1.0 {
			t := (u - 0.22) / 0.78
			upper := 0.24 * math.Pow(math.Sin(math.Pi*math.Pow(t, 0.72)), 0.85)
			lower := 0.17 * math.Pow(math.Sin(math.Pi*math.Pow(t, 0.80)), 0.92)
			if v <= upper && v >= -lower {
				for _, notchU := range []float64{0.46, 0.64, 0.80} {
					du := u - notchU
					if v < -0.02 && math.Abs(du+v*0.55) < 0.022 {
						return false
					}
				}
				if u >= 0.30 && u <= 0.86 && math.Abs(v) < 0.017 {
					return false
				}
				return true
			}
		}
		return false
	}

	for y := range size {
		for x := range size {
			hits := 0
			for sy := range ss {
				for sx := range ss {
					nx := (float64(x) + (float64(sx)+0.5)/float64(ss)) / float64(size)
					ny := (float64(y) + (float64(sy)+0.5)/float64(ss)) / float64(size)
					if insideQuill(nx, ny) {
						hits++
					}
				}
			}
			if hits > 0 {
				alpha := uint8(math.Round(float64(hits) * 255.0 / float64(ss*ss)))
				img.SetNRGBA(x, y, color.NRGBA{R: baseR, G: baseG, B: baseB, A: alpha})
			}
		}
	}

	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}
