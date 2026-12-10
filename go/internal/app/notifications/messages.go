package notifications

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

type Message struct {
	Title   string         `json:"title"`
	Content string         `json:"content"`
	Level   string         `json:"level,omitempty"`
	Data    map[string]any `json:"data,omitempty"`
	Image   string         `json:"image,omitempty"`
}

type SendResult struct {
	Success bool             `json:"success"`
	Message string           `json:"message"`
	Results *[]ChannelResult `json:"results,omitempty"`
	Errors  *[]ChannelError  `json:"errors,omitempty"`
}

type ChannelResult struct {
	Channel string `json:"channel"`
	Success bool   `json:"success"`
}

type ChannelError struct {
	Channel string `json:"channel"`
	Error   string `json:"error"`
}

type TestResult struct {
	Success bool   `json:"success"`
	Message string `json:"message"`
}

type TaskAction struct {
	Task    string `json:"task,omitempty"`
	Status  string `json:"status,omitempty"`
	Message string `json:"message,omitempty"`
}

type TaskReport struct {
	Status   string `json:"status,omitempty"`
	Provider string `json:"provider,omitempty"`
	Message  string `json:"message,omitempty"`
}

type TaskRecruit struct {
	Tags  string `json:"tags,omitempty"`
	Stars any    `json:"stars,omitempty"`
}

type TaskSummary struct {
	Task     string        `json:"task,omitempty"`
	Stage    string        `json:"stage,omitempty"`
	Times    any           `json:"times,omitempty"`
	Duration any           `json:"duration,omitempty"`
	Medicine any           `json:"medicine,omitempty"`
	Stone    any           `json:"stone,omitempty"`
	Drops    string        `json:"drops,omitempty"`
	Recruits []TaskRecruit `json:"recruits,omitempty"`
	Infrast  string        `json:"infrast,omitempty"`
}

type TaskInfo struct {
	TaskName     string
	TotalTasks   int
	SuccessTasks int
	FailedTasks  int
	SkippedTasks int
	Duration     float64
	Errors       []any
	Skipped      []any
	Summaries    []TaskSummary
	Actions      []TaskAction
	Reports      []TaskReport
	Warnings     []any
	Screenshot   *string
}

var levelEmojis = map[string]string{"info": "ℹ️", "success": "✅", "warning": "⚠️", "error": "❌"}

func FormatTelegramMessage(title, content, level string, data map[string]any, now time.Time) string {
	if now.IsZero() {
		now = time.Now()
	}
	emoji, ok := levelEmojis[level]
	if !ok {
		emoji = levelEmojis["info"]
	}
	var b strings.Builder
	b.WriteString(emoji + " *" + title + "*\n\n" + content)
	if data != nil {
		b.WriteString("\n\n📊 *详细信息*")
		keys := make([]string, 0, len(data))
		for k := range data {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			b.WriteString("\n• " + k + ": " + jsval.StringJSON(data[k]))
		}
	}
	b.WriteString("\n\n🕐 " + formatTelegramTime(now))
	return b.String()
}

func itemTask(value any) (string, bool) {
	if s, ok := value.(string); ok {
		return s, true
	}
	if rec := jsval.Record(value); rec != nil {
		task, ok := rec["task"].(string)
		return task, ok
	}
	return "", false
}

func BuildTaskCompletionMessage(info TaskInfo) Message {
	taskName := info.TaskName
	if taskName == "" {
		taskName = "自动化任务"
	}
	hasFailure, hasSkip, failedReports := info.FailedTasks > 0, info.SkippedTasks > 0, 0
	represented := make(map[string]bool, len(info.Actions))
	for _, a := range info.Actions {
		if a.Status == "failed" {
			hasFailure = true
		}
		if a.Status == "skipped" {
			hasSkip = true
		}
		if a.Task != "" {
			represented[a.Task] = true
		}
	}
	for _, r := range info.Reports {
		if r.Status == "failed" {
			hasFailure = true
			failedReports++
		}
	}

	level, title := "success", "任务完成"
	switch {
	case hasFailure && hasSkip:
		level, title = "warning", "任务完成（部分失败/跳过）"
	case hasFailure:
		level, title = "warning", "任务完成（部分失败）"
	case hasSkip:
		level, title = "info", "任务完成（部分跳过）"
	}

	var b strings.Builder
	b.WriteString("*" + taskName + "* 执行完成")

	if len(info.Actions) > 0 {
		icons := map[string]string{"success": "✅", "skipped": "⏭️", "failed": "❌"}
		b.WriteString("\n\n🔎 *执行结果*")
		for _, a := range info.Actions {
			icon := icons[a.Status]
			if icon == "" {
				icon = "•"
			}
			label := ""
			if a.Task != "" {
				label = a.Task + ": "
			}
			msg := a.Message
			if msg == "" {
				msg = "状态未知"
			}
			b.WriteString("\n" + icon + " " + label + msg)
		}
	}
	if len(info.Reports) > 0 {
		labels := map[string]string{"penguin": "企鹅物流", "yituliu": "一图流"}
		b.WriteString("\n\n📡 *掉落汇报*")
		for _, r := range info.Reports {
			icon := "❌"
			if r.Status == "success" {
				icon = "✅"
			}
			provider := labels[r.Provider]
			if provider == "" {
				provider = r.Provider
			}
			if provider == "" {
				provider = "未知平台"
			}
			msg := r.Message
			if msg == "" {
				msg = "状态未知"
			}
			b.WriteString("\n" + icon + " " + provider + ": " + msg)
		}
	}
	if len(info.Warnings) > 0 {
		b.WriteString("\n\n⚠️ *执行提示*")
		for _, w := range info.Warnings {
			b.WriteString("\n• " + jsval.StringJSON(w))
		}
	}
	if len(info.Summaries) > 0 {
		b.WriteString("\n\n📋 *任务总结*")
		for _, s := range info.Summaries {
			b.WriteString("\n\n*" + s.Task + "*")
			if s.Stage != "" {
				b.WriteString("\n• 关卡: " + s.Stage)
				if jsval.Truthy(s.Times) {
					b.WriteString("\n• 次数: " + jsval.StringJSON(s.Times))
				}
				if jsval.Truthy(s.Duration) {
					b.WriteString("\n• 耗时: " + jsval.StringJSON(s.Duration))
				}
				if jsval.Truthy(s.Medicine) && jsval.StringJSON(s.Medicine) != "0" {
					b.WriteString("\n• 理智药: " + jsval.StringJSON(s.Medicine))
				}
				if jsval.Truthy(s.Stone) && jsval.StringJSON(s.Stone) != "0" {
					b.WriteString("\n• 源石: " + jsval.StringJSON(s.Stone))
				}
				if s.Drops != "" {
					b.WriteString("\n• 掉落: " + s.Drops)
				}
			}
			if s.Recruits != nil {
				b.WriteString("\n• 公招结果:")
				for _, r := range s.Recruits {
					b.WriteString("\n  - [" + r.Tags + "] → " + jsval.StringJSON(r.Stars) + "⭐")
				}
			}
			if s.Infrast != "" {
				b.WriteString("\n• " + s.Infrast)
			}
		}
	}

	unrepresented := func(items []any) []any {
		out := make([]any, 0, len(items))
		for _, item := range items {
			if task, ok := itemTask(item); !ok || task == "" || !represented[task] {
				out = append(out, item)
			}
		}
		return out
	}
	if skipped := unrepresented(info.Skipped); len(skipped) > 0 {
		b.WriteString("\n\n⏭️ *跳过任务*")
		for _, item := range skipped {
			if text, ok := item.(string); ok {
				b.WriteString("\n• " + text)
			} else if rec := jsval.Record(item); rec != nil {
				line := "\n• "
				if jsval.Truthy(rec["task"]) {
					line += jsval.StringJSON(rec["task"])
				}
				if jsval.Truthy(rec["reason"]) {
					line += " - " + jsval.StringJSON(rec["reason"])
				}
				b.WriteString(line)
			}
		}
	}
	if errs := unrepresented(info.Errors); len(errs) > 0 {
		b.WriteString("\n\n❌ *失败任务*")
		for _, item := range errs {
			if rec := jsval.Record(item); rec != nil && jsval.Truthy(rec["task"]) {
				line := "\n• " + jsval.StringJSON(rec["task"])
				if jsval.Truthy(rec["error"]) {
					line += " - " + jsval.StringJSON(rec["error"])
				}
				b.WriteString(line)
				continue
			}
			b.WriteString("\n• " + jsval.StringJSON(item))
		}
	}

	data := map[string]any{"总任务数": info.TotalTasks, "成功": info.SuccessTasks, "耗时": fmt.Sprintf("%d 秒", int64(math.Floor(info.Duration/1000)))}
	if info.SkippedTasks > 0 {
		data["跳过"] = info.SkippedTasks
	}
	if info.FailedTasks > 0 {
		data["失败"] = info.FailedTasks
	}
	if failedReports > 0 {
		data["汇报失败"] = failedReports
	}
	msg := Message{Title: title, Content: b.String(), Level: level, Data: data}
	if info.Screenshot != nil {
		msg.Image = *info.Screenshot
	}
	return msg
}
