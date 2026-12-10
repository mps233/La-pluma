package notifications

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const defaultCopilotAPIBaseURL = "https://prts.maa.plus"

type TaskStatus struct {
	IsRunning bool
	TaskName  string
	StartTime *int64
}

type StopResult struct {
	Success bool
	Message string
}

type ScheduleStatus struct {
	IsRunning   bool
	ScheduleID  string
	CurrentTask string
	CurrentStep int
	TotalSteps  int
	StartTime   *int64
}

type TaskRequest struct {
	Command  string
	Args     []string
	TaskName string
	TaskType string
}

type CommandHandler interface {
	TaskStatus(ctx context.Context) TaskStatus
	StopTask(ctx context.Context) StopResult
	ExecuteTask(ctx context.Context, request TaskRequest) error
	CaptureScreenshot(ctx context.Context) (string, error)
	ScheduleStatus(ctx context.Context) ScheduleStatus
	RunFlow(ctx context.Context, flowType string, tasks []map[string]any) error
}

type BotConfig struct {
	Enabled        bool   `json:"enabled"`
	BotToken       string `json:"botToken"`
	ChatID         string `json:"chatId"`
	AllowedUserIDs []any  `json:"allowedUserIds,omitempty"`
	ADBPath        string `json:"adbPath,omitempty"`
	ADBAddress     string `json:"adbAddress,omitempty"`
}

func BotConfigFromChannel(channel ChannelConfig) BotConfig {
	if channel == nil {
		return BotConfig{}
	}
	cfg := BotConfig{Enabled: jsval.Truthy(channel["enabled"])}
	if v := channel["botToken"]; v != nil {
		cfg.BotToken = jsval.StringJSON(v)
	}
	if v := channel["chatId"]; v != nil {
		cfg.ChatID = jsval.StringJSON(v)
	}
	switch ids := channel["allowedUserIds"].(type) {
	case []any:
		cfg.AllowedUserIDs = append([]any(nil), ids...)
	case []string:
		for _, id := range ids {
			cfg.AllowedUserIDs = append(cfg.AllowedUserIDs, id)
		}
	}
	return cfg
}

type BotOptions struct {
	Paths              config.Paths
	Connection         config.Tuning
	Config             BotConfig
	Handler            CommandHandler
	HTTPClient         *http.Client
	TelegramAPIBaseURL string
	CopilotAPIBaseURL  string
	Logger             *slog.Logger
	Sleep              func(ctx context.Context, duration time.Duration) error
	Now                func() time.Time
}

type Bot struct {
	mu           sync.Mutex
	config       BotConfig
	connection   config.Tuning
	handler      CommandHandler
	paths        config.Paths
	logger       *slog.Logger
	sleep        func(ctx context.Context, duration time.Duration) error
	now          func() time.Time
	telegram     *telegramClient
	copilot      string
	http         *http.Client
	polling      bool
	cancel       context.CancelFunc
	done         chan struct{}
	lastUpdateID int64
	inflight     sync.WaitGroup
}

func NewBot(o BotOptions) *Bot {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.Handler == nil {
		o.Handler = noopCommandHandler{}
	}
	if o.HTTPClient == nil {
		o.HTTPClient = httpclient.Default()
	}
	tgBase, cpBase := strings.TrimSpace(o.TelegramAPIBaseURL), strings.TrimSpace(o.CopilotAPIBaseURL)
	if tgBase == "" {
		tgBase = defaultTelegramAPIBaseURL
	}
	if cpBase == "" {
		cpBase = defaultCopilotAPIBaseURL
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Sleep == nil {
		o.Sleep = contextSleep
	}
	cfg := o.Config
	cfg.ADBPath, cfg.ADBAddress = withConnectionDefaults(o.Connection, cfg.ADBPath, cfg.ADBAddress)
	return &Bot{
		config: cfg, connection: o.Connection, handler: o.Handler, paths: o.Paths,
		logger: o.Logger, sleep: o.Sleep, now: o.Now,
		telegram: newTelegramClient(o.HTTPClient, tgBase), copilot: strings.TrimRight(cpBase, "/"), http: o.HTTPClient,
	}
}

func withConnectionDefaults(tuning config.Tuning, adbPath, adbAddress string) (string, string) {
	defaults := config.DefaultTuning()
	if v := strings.TrimSpace(tuning.ADBPath); v != "" {
		defaults.ADBPath = v
	}
	if v := strings.TrimSpace(tuning.ADBAddress); v != "" {
		defaults.ADBAddress = v
	}
	if strings.TrimSpace(adbPath) == "" {
		adbPath = defaults.ADBPath
	}
	if strings.TrimSpace(adbAddress) == "" {
		adbAddress = defaults.ADBAddress
	}
	return adbPath, adbAddress
}

func (b *Bot) Config() BotConfig {
	b.mu.Lock()
	defer b.mu.Unlock()
	cfg := b.config
	cfg.AllowedUserIDs = append([]any(nil), b.config.AllowedUserIDs...)
	return cfg
}

func (b *Bot) Running() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.polling
}

func (b *Bot) Init(ctx context.Context, cfg BotConfig) error {
	if cfg.BotToken == "" || cfg.ChatID == "" {
		b.logger.Debug("配置不完整，跳过初始化")
		return nil
	}
	b.mu.Lock()
	if cfg.AllowedUserIDs == nil {
		cfg.AllowedUserIDs = append([]any(nil), b.config.AllowedUserIDs...)
	}
	if cfg.ADBPath == "" {
		cfg.ADBPath = b.config.ADBPath
	}
	if cfg.ADBAddress == "" {
		cfg.ADBAddress = b.config.ADBAddress
	}
	cfg.ADBPath, cfg.ADBAddress = withConnectionDefaults(b.connection, cfg.ADBPath, cfg.ADBAddress)
	b.config = cfg
	b.mu.Unlock()
	if !cfg.Enabled {
		return nil
	}
	return b.Start(ctx)
}

func (b *Bot) Start(ctx context.Context) error {
	b.mu.Lock()
	if b.polling || !b.config.Enabled || b.config.BotToken == "" || b.config.ChatID == "" {
		b.mu.Unlock()
		return nil
	}
	pollCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	b.polling, b.cancel, b.done = true, cancel, done
	b.mu.Unlock()
	go func() { defer close(done); b.pollLoop(pollCtx) }()
	return nil
}

func (b *Bot) Stop(ctx context.Context) error {
	b.mu.Lock()
	cancel, done := b.cancel, b.done
	b.cancel, b.done, b.polling = nil, nil, false
	b.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	handlerDone := make(chan struct{})
	go func() { b.inflight.Wait(); close(handlerDone) }()
	select {
	case <-handlerDone:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (b *Bot) pollLoop(ctx context.Context) {
	b.setupBotCommands(ctx)
	for ctx.Err() == nil {
		updates, err := b.getUpdates(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			if !strings.Contains(errMessage(err), "Conflict: terminated by other getUpdates") {
				b.logger.Error("轮询错误", "error", errMessage(err))
			}
			if b.sleep(ctx, 5*time.Second) != nil {
				return
			}
			continue
		}
		for _, u := range updates {
			if ctx.Err() != nil {
				return
			}
			cur := u
			b.inflight.Add(1)
			go func() { defer b.inflight.Done(); b.handleUpdate(ctx, cur) }()
			b.mu.Lock()
			b.lastUpdateID = cur.UpdateID + 1
			b.mu.Unlock()
		}
		if b.sleep(ctx, 2*time.Second) != nil {
			return
		}
	}
}

type TelegramUpdate struct {
	UpdateID int64                  `json:"update_id"`
	Message  *TelegramUpdateMessage `json:"message"`
}
type TelegramUpdateMessage struct {
	Text string        `json:"text"`
	Chat TelegramChat  `json:"chat"`
	From *TelegramUser `json:"from"`
}
type TelegramChat struct {
	ID any `json:"id"`
}
type TelegramUser struct {
	ID    any  `json:"id"`
	IsBot bool `json:"is_bot"`
}

func (b *Bot) getUpdates(ctx context.Context) ([]TelegramUpdate, error) {
	cfg := b.Config()
	if cfg.BotToken == "" {
		return nil, errors.New("Telegram token 未配置")
	}
	b.mu.Lock()
	offset := b.lastUpdateID
	b.mu.Unlock()
	resp, err := b.telegram.call(ctx, cfg.BotToken, "getUpdates", map[string]any{"offset": offset, "timeout": 30, "allowed_updates": []string{"message"}})
	if err != nil {
		return nil, err
	}
	if !telegramOK(resp) {
		if desc := telegramDescription(resp); desc != "" {
			return nil, errors.New(desc)
		}
		return nil, errors.New("Failed to get updates")
	}
	raw := resp["result"]
	if raw == nil {
		return nil, nil
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return nil, fmt.Errorf("Telegram updates 格式无效: %w", err)
	}
	var updates []TelegramUpdate
	if err := json.Unmarshal(data, &updates); err != nil {
		return nil, fmt.Errorf("Telegram updates 格式无效: %w", err)
	}
	return updates, nil
}

var (
	commandKeywords = map[string]string{
		"截图": "screenshot", "截屏": "screenshot", "screenshot": "screenshot",
		"帮助": "help", "命令": "help", "help": "help",
		"状态": "status", "status": "status",
		"停止": "stop", "停止任务": "stop", "stop": "stop",
		"启动游戏": "startup", "开启游戏": "startup", "打开游戏": "startup",
		"关闭游戏": "closedown", "肉鸽": "roguelike",
		"运行": "run", "运行流程": "run", "执行流程": "run", "日常": "run",
	}
	prefixKeywords = map[string]string{
		"刷": "fight", "刷关卡": "fight", "fight": "fight",
		"肉鸽": "roguelike", "刷肉鸽": "roguelike", "roguelike": "roguelike",
		"启动": "startup", "启动游戏": "startup", "开启": "startup", "打开": "startup",
		"开启游戏": "startup", "打开游戏": "startup", "startup": "startup",
		"关闭": "closedown", "关闭游戏": "closedown", "closedown": "closedown",
		"运行": "run", "运行流程": "run", "执行流程": "run", "run": "run", "flow": "run",
	}
	flowNames = map[string]string{"automation": "日常流程", "combat": "作战流程", "roguelike": "肉鸽流程"}
)

func (b *Bot) handleUpdate(ctx context.Context, update TelegramUpdate) {
	msg := update.Message
	if msg == nil || msg.Text == "" || msg.From == nil || msg.From.IsBot {
		return
	}
	chatID, userID, cfg := jsval.String(msg.Chat.ID), jsval.String(msg.From.ID), b.Config()
	authorized := false
	if len(cfg.AllowedUserIDs) > 0 {
		for _, id := range cfg.AllowedUserIDs {
			if jsval.String(id) == userID {
				authorized = true
				break
			}
		}
	} else {
		authorized = chatID == cfg.ChatID || userID == cfg.ChatID
	}
	if !authorized {
		b.logger.Warn("拒绝未授权的请求", "chatId", chatID, "userId", userID, "configuredId", cfg.ChatID)
		return
	}
	text := strings.TrimSpace(msg.Text)
	if isCopilotURI(text) {
		b.handleCommand(ctx, chatID, "copilot", []string{text})
		return
	}
	if cmd, ok := commandKeywords[text]; ok {
		b.handleCommand(ctx, chatID, cmd, nil)
		return
	}
	words := strings.Split(text, " ")
	if cmd, ok := prefixKeywords[words[0]]; ok && len(words) > 1 {
		b.handleCommand(ctx, chatID, cmd, words[1:])
		return
	}
	if !strings.HasPrefix(text, "/") {
		return
	}
	b.handleCommand(ctx, chatID, strings.TrimPrefix(words[0], "/"), words[1:])
}

func (b *Bot) sendMessage(ctx context.Context, chatID, text string) map[string]any {
	token := b.Config().BotToken
	if token == "" {
		return nil
	}
	resp, err := b.telegram.call(ctx, token, "sendMessage", map[string]any{"chat_id": chatID, "text": text, "parse_mode": "Markdown"})
	if err != nil {
		b.logger.Error("发送消息错误", "error", errMessage(err))
		return nil
	}
	return resp
}

func (b *Bot) editMessage(ctx context.Context, chatID string, messageID int64, text string) map[string]any {
	token := b.Config().BotToken
	if token == "" {
		return nil
	}
	resp, err := b.telegram.call(ctx, token, "editMessageText", map[string]any{"chat_id": chatID, "message_id": messageID, "text": text, "parse_mode": "Markdown"})
	if err != nil {
		b.logger.Error("编辑消息错误", "error", errMessage(err))
		return nil
	}
	return resp
}

func (b *Bot) sendPhoto(ctx context.Context, chatID, caption, imageBase64 string) error {
	token := b.Config().BotToken
	if token == "" {
		return errors.New("Telegram token 未配置")
	}
	img, err := decodeImageBase64(imageBase64)
	if err != nil {
		return err
	}
	resp, err := b.telegram.callMultipart(ctx, token, "sendPhoto", [][2]string{{"chat_id", chatID}, {"caption", caption}},
		multipartFile{field: "photo", filename: "screenshot.png", contentType: "image/png", data: img})
	if err != nil {
		return err
	}
	if !telegramOK(resp) {
		if d := telegramDescription(resp); d != "" {
			return errors.New(d)
		}
		return errors.New("发送图片失败")
	}
	return nil
}

func (b *Bot) setupBotCommands(ctx context.Context) {
	token := b.Config().BotToken
	if token == "" {
		return
	}
	_, _ = b.telegram.call(ctx, token, "deleteMyCommands", map[string]any{})
	_, _ = b.telegram.call(ctx, token, "setMyCommands", map[string]any{"commands": botCommands})
}

func (b *Bot) handleCommand(ctx context.Context, chatID, command string, args []string) {
	switch command {
	case "startup", "fight", "copilot", "roguelike":
		if st := b.handler.TaskStatus(ctx); st.IsRunning {
			res := b.handler.StopTask(ctx)
			wait := time.Second
			if res.Success {
				b.sendMessage(ctx, chatID, "⏹️ 已强制停止当前任务: "+st.TaskName+"\n\n✅ 开始执行新任务...")
				wait = 2 * time.Second
			} else {
				b.sendMessage(ctx, chatID, "⚠️ "+res.Message+"\n\n继续执行新任务...")
			}
			if b.sleep(ctx, wait) != nil {
				return
			}
		}
	}
	arg0 := func(fallback string) string {
		if len(args) > 0 && args[0] != "" {
			return args[0]
		}
		return fallback
	}
	runCmd := func(req TaskRequest, errPrefix, okMsg string) string {
		if err := b.handler.ExecuteTask(ctx, req); err != nil {
			return "❌ 执行失败: " + errPrefix + ": " + errMessage(err)
		}
		return okMsg
	}
	defaultCT := strings.TrimSpace(b.connection.MAAClientType)
	if defaultCT == "" {
		defaultCT = "Official"
	}

	var reply string
	switch command {
	case "start", "help":
		reply = helpMessage()
	case "status":
		reply = b.getStatus(ctx)
	case "startup":
		ct := arg0(defaultCT)
		reply = runCmd(TaskRequest{"startup", []string{ct}, "启动游戏", "startup"}, "启动失败",
			"✅ 已开始启动游戏\n📱 客户端："+ct+"\n\n游戏启动需要约 15-30 秒\n请稍后再执行其他任务")
	case "closedown":
		ct := arg0(defaultCT)
		reply = runCmd(TaskRequest{"closedown", []string{ct}, "关闭游戏", "closedown"}, "关闭失败", "✅ 已关闭游戏\n📱 客户端："+ct)
	case "screenshot":
		b.executeScreenshot(ctx, chatID)
		return
	case "setcommands":
		b.setupBotCommands(ctx)
		reply = "✅ 命令菜单已更新\n\n请重新打开聊天窗口查看新菜单"
	case "fight":
		if len(args) == 0 {
			reply = "❌ 请指定关卡，例如：/fight 1-7"
		} else {
			reply = runCmd(TaskRequest{"fight", []string{args[0]}, "刷关卡 " + args[0], "combat"}, "执行失败",
				"✅ 已开始执行理智作战\n📍 关卡："+args[0]+"\n\n任务完成后会自动发送通知")
		}
	case "roguelike":
		theme := arg0("Sami")
		reply = runCmd(TaskRequest{"roguelike", []string{theme}, "肉鸽 " + theme, "roguelike"}, "执行失败",
			"✅ 已开始执行肉鸽任务\n🎯 主题："+theme+"\n\n任务完成后会自动发送通知")
	case "copilot":
		if len(args) == 0 {
			reply = "❌ 请指定作业 URI，例如：/copilot prts://12345"
		} else if text, err := b.executeCopilot(ctx, args[0]); err != nil {
			reply = "❌ 执行失败: " + errMessage(err)
		} else {
			reply = text
		}
	case "schedule":
		reply = "❌ 暂不支持通过 Bot 执行定时任务\n\n请使用以下命令：\n/fight <关卡> - 执行理智作战\n/roguelike [主题] - 执行肉鸽任务"
	case "stop":
		res := b.handler.StopTask(ctx)
		if res.Success {
			reply = "⏹️ 已发送停止信号\n\n当前任务将在完成当前步骤后停止"
		} else {
			msg := res.Message
			if msg == "" {
				msg = "当前没有正在运行的任务"
			}
			reply = "ℹ️ " + msg
		}
	case "run", "flow":
		text, err := b.executeTaskFlow(ctx, arg0("automation"))
		if err != nil {
			reply = "❌ 执行失败: " + errMessage(err)
		} else if text == nil {
			return
		} else {
			reply = *text
		}
	default:
		reply = "❌ 未知命令: " + command + "\n\n使用 /help 查看可用命令"
	}
	b.sendMessage(ctx, chatID, reply)
}

func (b *Bot) executeScreenshot(ctx context.Context, chatID string) {
	b.sendMessage(ctx, chatID, "📸 正在截图...")
	img, err := b.handler.CaptureScreenshot(ctx)
	if err != nil {
		b.sendMessage(ctx, chatID, "❌ 截图失败: "+errMessage(err)+"\n\n请检查 ADB 连接是否正常")
		return
	}
	if img == "" {
		b.sendMessage(ctx, chatID, "❌ 截图失败：未获取到图片数据")
		return
	}
	if err := b.sendPhoto(ctx, chatID, "📸 当前屏幕截图", img); err != nil {
		b.sendMessage(ctx, chatID, "❌ 截图失败: "+errMessage(err)+"\n\n请检查 ADB 连接是否正常")
	}
}

func (b *Bot) executeCopilot(ctx context.Context, uri string) (string, error) {
	displayName := "对应关卡"
	if info := b.getStageInfoFromCopilot(ctx, uri); info != nil && info.DisplayName != "" {
		displayName = info.DisplayName
	}
	chatID := b.Config().ChatID
	b.sendMessage(ctx, chatID, "✅ 准备执行抄作业\n📋 作业 URI："+uri+"\n📍 关卡："+displayName+"\n\n⚠️ 请在 15 秒内手动进入关卡界面\n\n倒计时开始...")
	b.inflight.Add(1)
	go func() {
		defer b.inflight.Done()
		for rem := 15; rem > 0; rem-- {
			if b.sleep(ctx, time.Second) != nil {
				return
			}
			if rem == 10 || rem == 5 || rem == 3 || rem == 1 {
				b.sendMessage(ctx, chatID, fmt.Sprintf("⏰ %d 秒...", rem))
			}
		}
		b.sendMessage(ctx, chatID, "🚀 开始执行作业！")
		if err := b.handler.ExecuteTask(ctx, TaskRequest{"copilot", []string{uri, "--formation"}, "抄作业 " + uri, "copilot"}); err != nil {
			b.sendMessage(ctx, chatID, "❌ 作业执行失败: "+errMessage(err))
		}
	}()
	return "✅ 倒计时已开始\n\n任务完成后会自动发送通知", nil
}

func (b *Bot) executeTaskFlow(ctx context.Context, flowType string) (*string, error) {
	flowName, valid := flowNames[flowType]
	if !valid {
		t := "❌ 无效的流程类型: " + flowType + "\n\n支持的流程类型：\n• automation - 日常流程\n• combat - 作战流程\n• roguelike - 肉鸽流程"
		return &t, nil
	}
	content, err := os.ReadFile(b.paths.UserConfigPath(flowType + "-tasks.json"))
	if err != nil {
		return nil, err
	}
	var payload struct {
		TaskFlow []map[string]any `json:"taskFlow"`
	}
	if err := json.Unmarshal(content, &payload); err != nil {
		return nil, err
	}
	if len(payload.TaskFlow) == 0 {
		t := "❌ " + flowName + "未配置任何任务\n\n请先在 WebUI 中配置任务流程"
		return &t, nil
	}
	enabled := 0
	for _, t := range payload.TaskFlow {
		if jsval.Truthy(t["enabled"]) {
			enabled++
		}
	}
	chatID := b.Config().ChatID
	msgID := messageIDFromResponse(b.sendMessage(ctx, chatID, fmt.Sprintf("✅ 已开始执行%s\n\n📊 准备执行 %d 个任务...", flowName, enabled)))
	if msgID != 0 {
		b.inflight.Add(1)
		go func() { defer b.inflight.Done(); b.watchFlow(ctx, chatID, msgID, flowName) }()
	}
	b.inflight.Add(1)
	go func() {
		defer b.inflight.Done()
		if err := b.handler.RunFlow(ctx, flowType, payload.TaskFlow); err != nil && msgID != 0 {
			b.editMessage(ctx, chatID, msgID, "❌ "+flowName+"执行失败\n\n错误: "+errMessage(err))
		}
	}()
	return nil, nil
}

func (b *Bot) watchFlow(ctx context.Context, chatID string, msgID int64, flowName string) {
	for b.sleep(ctx, 3*time.Second) == nil {
		st := b.handler.ScheduleStatus(ctx)
		if !st.IsRunning {
			b.editMessage(ctx, chatID, msgID, "✅ "+flowName+"执行完成\n\n任务已全部完成\n详细结果请查看通知消息")
			return
		}
		dur := durationSeconds(b.now(), st.StartTime)
		timeText := fmt.Sprintf("%d秒", dur%60)
		if dur >= 60 {
			timeText = fmt.Sprintf("%d分%d秒", dur/60, dur%60)
		}
		cur := st.CurrentTask
		if cur == "" {
			cur = "准备中..."
		}
		b.editMessage(ctx, chatID, msgID, fmt.Sprintf("🔄 正在执行%s\n\n📍 当前任务: %s\n📊 进度: %d/%d\n⏱️ 运行时间: %s\n\n请稍候...", flowName, cur, st.CurrentStep+1, st.TotalSteps, timeText))
	}
}

func (b *Bot) getStatus(ctx context.Context) string {
	sched, task := b.handler.ScheduleStatus(ctx), b.handler.TaskStatus(ctx)
	var sb strings.Builder
	sb.WriteString("📊 系统状态\n\n✅ Bot 运行中\n")
	switch {
	case sched.IsRunning:
		sid, cur := sched.ScheduleID, sched.CurrentTask
		if sid == "" {
			sid = "未知"
		}
		if cur == "" {
			cur = "未知"
		}
		fmt.Fprintf(&sb, "🎮 正在执行任务流程\n📝 流程: %s\n📍 当前任务: %s\n📊 进度: %d/%d\n⏱️ 运行时间: %d 秒\n", sid, cur, sched.CurrentStep+1, sched.TotalSteps, durationSeconds(b.now(), sched.StartTime))
	case task.IsRunning:
		name := task.TaskName
		if name == "" {
			name = "未知"
		}
		fmt.Fprintf(&sb, "🎮 正在执行任务\n📝 当前任务: %s\n⏱️ 运行时间: %d 秒\n", name, durationSeconds(b.now(), task.StartTime))
	default:
		sb.WriteString("⏰ 等待命令...\n")
	}
	sb.WriteString("\n使用 /help 查看可用命令")
	return sb.String()
}

func durationSeconds(now time.Time, start *int64) int64 {
	if start == nil {
		return 0
	}
	return int64(math.Floor(float64(now.UnixMilli()-*start) / 1000))
}

func messageIDFromResponse(resp map[string]any) int64 {
	res, _ := resp["result"].(map[string]any)
	if res == nil {
		return 0
	}
	switch v := res["message_id"].(type) {
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return n
		}
		if f, err := v.Float64(); err == nil {
			return int64(f)
		}
	case float64:
		return int64(v)
	case int:
		return int64(v)
	case int64:
		return v
	case string:
		n, _ := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		return n
	}
	return 0
}

type CopilotStageInfo struct {
	StageName   string
	DisplayName string
}

var (
	copilotURIPattern   = regexp.MustCompile(`(?i)^(?:maa|prts)://`)
	copilotCodePatterns = []*regexp.Regexp{regexp.MustCompile(`(?i)^s([0-9]+)$`), regexp.MustCompile(`^([0-9]+)s$`), regexp.MustCompile(`^([0-9]+)$`)}
	stageTitlePatterns  = []*regexp.Regexp{
		regexp.MustCompile(`^([A-Z]{1,3}-[A-Z]{1,3}-[0-9]+)`), regexp.MustCompile(`^([0-9]+-[0-9]+)`),
		regexp.MustCompile(`^([A-Z]{1,3}-[0-9]+)`), regexp.MustCompile(`[【\[]([A-Z]{1,3}-[A-Z]{1,3}-[0-9]+)[】\]]`),
		regexp.MustCompile(`[【\[]([0-9]+-[0-9]+)[】\]]`), regexp.MustCompile(`([A-Z]{1,3}-[A-Z]{1,3}-[0-9]+)`),
		regexp.MustCompile(`([0-9]+-[0-9]+)`),
	}
	stageNameMap = map[string]string{
		"act40side_ex08": "OR-EX-8", "act40side_ex07": "OR-EX-7", "act40side_ex06": "OR-EX-6", "act40side_ex05": "OR-EX-5",
		"act40side_ex04": "OR-EX-4", "act40side_ex03": "OR-EX-3", "act40side_ex02": "OR-EX-2", "act40side_ex01": "OR-EX-1",
	}
	botCommands = []map[string]string{
		{"command": "help", "description": "显示帮助信息"},
		{"command": "status", "description": "查看当前任务状态"},
		{"command": "screenshot", "description": "截取当前屏幕"},
		{"command": "startup", "description": "启动游戏 (例: /startup Official)"},
		{"command": "closedown", "description": "关闭游戏"},
		{"command": "fight", "description": "执行理智作战 (例: /fight 1-7)"},
		{"command": "roguelike", "description": "执行肉鸽任务 (例: /roguelike Sami)"},
		{"command": "run", "description": "运行任务流程 (例: /run automation)"},
		{"command": "stop", "description": "停止当前任务"},
	}
)

func isCopilotURI(v string) bool { return copilotURIPattern.MatchString(strings.TrimSpace(v)) }

func extractCopilotCode(v string) string {
	raw := copilotURIPattern.ReplaceAllString(strings.TrimSpace(v), "")
	for _, p := range copilotCodePatterns {
		if m := p.FindStringSubmatch(raw); m != nil {
			return m[1]
		}
	}
	return raw
}

func matchStageTitle(title string) string {
	for _, p := range stageTitlePatterns {
		if m := p.FindStringSubmatch(title); m != nil {
			return m[1]
		}
	}
	return ""
}

func (b *Bot) getStageInfoFromCopilot(ctx context.Context, uri string) *CopilotStageInfo {
	trimmed := strings.TrimSpace(uri)
	if isCopilotURI(trimmed) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, b.copilot+"/copilot/get/"+extractCopilotCode(trimmed), nil)
		if err != nil {
			return nil
		}
		resp, err := b.http.Do(req)
		if err != nil {
			return nil
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil
		}
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			return nil
		}
		var payload struct {
			Data *struct {
				Content string `json:"content"`
			} `json:"data"`
		}
		if json.Unmarshal(body, &payload) != nil || payload.Data == nil || payload.Data.Content == "" {
			return nil
		}
		var content struct {
			Doc *struct {
				Title string `json:"title"`
			} `json:"doc"`
			StageName string `json:"stage_name"`
		}
		if json.Unmarshal([]byte(payload.Data.Content), &content) != nil {
			return nil
		}
		title := ""
		if content.Doc != nil {
			title = content.Doc.Title
		}
		display := matchStageTitle(title)
		if display == "" && content.StageName != "" {
			display = stageNameMap[content.StageName]
		}
		return &CopilotStageInfo{StageName: content.StageName, DisplayName: display}
	}
	if strings.HasSuffix(trimmed, ".json") {
		raw, err := os.ReadFile(trimmed)
		if err != nil {
			return nil
		}
		var p struct {
			StageName string `json:"stage_name"`
		}
		if json.Unmarshal(raw, &p) == nil {
			return &CopilotStageInfo{StageName: p.StageName}
		}
	}
	return nil
}

type noopCommandHandler struct{}

func (noopCommandHandler) TaskStatus(context.Context) TaskStatus { return TaskStatus{} }
func (noopCommandHandler) StopTask(context.Context) StopResult   { return StopResult{} }
func (noopCommandHandler) ExecuteTask(context.Context, TaskRequest) error {
	return errors.New("任务执行未配置")
}
func (noopCommandHandler) CaptureScreenshot(context.Context) (string, error) {
	return "", errors.New("截图功能未配置")
}
func (noopCommandHandler) ScheduleStatus(context.Context) ScheduleStatus           { return ScheduleStatus{} }
func (noopCommandHandler) RunFlow(context.Context, string, []map[string]any) error { return nil }

func helpMessage() string {
	return `🤖 La Pluma Bot 命令列表

📋 基础命令：
/help 或 帮助 - 显示此帮助信息
/status 或 状态 - 查看当前任务状态
/screenshot 或 截图 - 截取当前屏幕

🎮 游戏控制：
/startup 客户端 或 启动/开启/打开 客户端 - 启动游戏
  客户端：Official, Bilibili（默认 Official）
  例如：打开 Official 或 /startup Official

/closedown 客户端 或 关闭 客户端 - 关闭游戏
  例如：关闭 Official 或 /closedown Official

⚔️ 任务命令：
/fight 关卡 或 刷 关卡 - 执行理智作战
  例如：刷 1-7 或 /fight 1-7

/copilot URI - 执行抄作业（自动导航）
  例如：/copilot prts://12345
  或直接发送：prts://12345
  ✨ 会自动导航到关卡界面

/roguelike 主题 或 肉鸽 主题 - 执行肉鸽任务
  主题：Sami, Sarkaz, Mizuki, Phantom
  例如：肉鸽 Sami 或 /roguelike Sami

⏹️ 控制命令：
/stop 或 停止 - 停止当前任务

🔄 任务流程：
/run 流程类型 或 运行 流程类型 - 运行任务流程
  流程类型：automation（日常）, combat（作战）, roguelike（肉鸽）
  例如：运行 automation 或 /run automation
  不指定类型默认运行日常流程

💡 提示：
- 所有命令都支持中文关键词，更方便输入
- 执行任务前需要先"启动"游戏
- 任务完成后建议"关闭"游戏
- 可以直接发送 prts://12345 快速抄作业
- 可以直接发送"截图"快速截图
- 任务执行完成后会自动发送通知

📝 中文命令示例：
• 截图
• 状态
• 打开 Official
• 刷 1-7
• 肉鸽 Sami
• 运行 automation（或直接发送"日常"）
• 停止
• 关闭`
}
