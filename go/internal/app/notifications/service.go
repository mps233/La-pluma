package notifications

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	defaultTelegramAPIBaseURL = "https://api.telegram.org"
	notificationConfigName    = "notification"
)

type ChannelConfig map[string]any

type Config struct {
	Enabled  bool                     `json:"enabled"`
	Channels map[string]ChannelConfig `json:"channels"`
}

func DefaultConfig() Config {
	return Config{
		Enabled: false,
		Channels: map[string]ChannelConfig{
			"telegram": {"enabled": false, "botToken": "", "chatId": ""},
			"webhook":  {"enabled": false, "url": "", "header": "", "secret": ""},
		},
	}
}

type Channel interface {
	Send(ctx context.Context, message Message) (map[string]any, error)
	Test(ctx context.Context) TestResult
	CanSendImage() bool
}

type ChannelFactory func(config ChannelConfig) Channel

type Options struct {
	Paths              config.Paths
	HTTPClient         *http.Client
	TelegramAPIBaseURL string
	Logger             *slog.Logger
	Now                func() time.Time
	Sleep              func(ctx context.Context, duration time.Duration) error
}

type Service struct {
	mu         sync.RWMutex
	paths      config.Paths
	config     Config
	logger     *slog.Logger
	httpClient *http.Client
	client     *telegramClient
	now        func() time.Time
	sleep      func(ctx context.Context, duration time.Duration) error
	channels   map[string]ChannelFactory
	order      []string
}

func New(options Options) *Service {
	logger, httpClient, baseURL, now, sleep := options.Logger, options.HTTPClient, strings.TrimSpace(options.TelegramAPIBaseURL), options.Now, options.Sleep
	if logger == nil {
		logger = slog.Default()
	}
	if httpClient == nil {
		httpClient = httpclient.New(30 * time.Second)
	}
	if baseURL == "" {
		baseURL = defaultTelegramAPIBaseURL
	}
	if now == nil {
		now = time.Now
	}
	if sleep == nil {
		sleep = contextSleep
	}
	s := &Service{
		paths: options.Paths, config: DefaultConfig(), logger: logger,
		httpClient: httpClient,
		client:     newTelegramClient(httpClient, baseURL), now: now, sleep: sleep,
		channels: make(map[string]ChannelFactory),
	}
	s.RegisterChannel("telegram", func(cfg ChannelConfig) Channel {
		return &telegramChannel{config: cfg, client: s.client, now: s.now, sleep: s.sleep, logger: s.logger}
	})
	s.RegisterChannel("webhook", func(cfg ChannelConfig) Channel {
		return &webhookChannel{config: cfg, http: s.httpClient, now: s.now, sleep: s.sleep}
	})
	return s
}

func contextSleep(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (s *Service) RegisterChannel(name string, factory ChannelFactory) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.channels[name]; !exists {
		s.order = append(s.order, name)
	}
	s.channels[name] = factory
}

func (s *Service) ConfigPath() string {
	return s.paths.UserConfigPath(notificationConfigName + ".json")
}

func (s *Service) Load() (Config, error) {
	path := s.ConfigPath()
	raw, err := jsonstore.Read(path, nil)
	if err != nil {
		return Config{}, apperrors.WithStatus("AGENT_NOTIFICATION_CONFIG_LOAD_FAILED", "通知配置读取失败", http.StatusInternalServerError, true, map[string]any{"path": path, "error": err.Error()})
	}
	if raw == nil {
		s.SetConfig(DefaultConfig())
		return s.GetConfig(), nil
	}
	var cfg Config
	data, err := json.Marshal(raw)
	if err == nil {
		err = json.Unmarshal(data, &cfg)
	}
	if err != nil {
		return Config{}, apperrors.WithStatus("AGENT_NOTIFICATION_CONFIG_LOAD_FAILED", "通知配置读取失败: 文件格式无效", http.StatusInternalServerError, false, map[string]any{"path": path, "error": err.Error()})
	}
	if cfg.Channels == nil {
		cfg.Channels = DefaultConfig().Channels
	}
	s.SetConfig(cfg)
	return s.GetConfig(), nil
}

func (s *Service) Save(cfg Config) error {
	if cfg.Channels == nil {
		cfg.Channels = s.GetConfig().Channels
	}
	if err := s.Validate(cfg); err != nil {
		return err
	}
	path := s.ConfigPath()
	if err := jsonstore.Write(path, cfg, true); err != nil {
		return apperrors.WithStatus("AGENT_NOTIFICATION_CONFIG_SAVE_FAILED", "通知配置保存失败", http.StatusInternalServerError, true, map[string]any{"path": path, "error": err.Error()})
	}
	s.SetConfig(cfg)
	return nil
}

func invalidConfig(field, reason string) *apperrors.Error {
	return apperrors.Validation("AGENT_NOTIFICATION_CONFIG_INVALID", "通知配置格式无效: "+reason, map[string]any{"field": field})
}

func (s *Service) Validate(cfg Config) error {
	if cfg.Channels == nil {
		return invalidConfig("channels", "channels 必须是对象")
	}
	for name, ch := range cfg.Channels {
		if strings.TrimSpace(name) == "" {
			return invalidConfig("channels", "通知渠道名称不能为空")
		}
		if ch == nil {
			continue
		}
		if v, ok := ch["enabled"]; ok {
			if _, isBool := v.(bool); !isBool {
				return invalidConfig("channels."+name+".enabled", "enabled 必须是布尔值")
			}
		}
		if name == "telegram" {
			if v, ok := ch["botToken"]; ok {
				if _, isStr := v.(string); !isStr {
					return invalidConfig("channels.telegram.botToken", "botToken 必须是字符串")
				}
			}
			if v, ok := ch["chatId"]; ok && !isStringOrNumber(v) {
				return invalidConfig("channels.telegram.chatId", "chatId 必须是字符串或数字")
			}
			if v, ok := ch["allowedUserIds"]; ok && !isIDList(v) {
				return invalidConfig("channels.telegram.allowedUserIds", "allowedUserIds 必须是字符串或数字数组")
			}
		}
		if name == "webhook" {
			if v, ok := ch["url"]; ok {
				rawURL, isStr := v.(string)
				if !isStr {
					return invalidConfig("channels.webhook.url", "url 必须是字符串")
				}
				if strings.TrimSpace(rawURL) != "" {
					if _, err := validateWebhookURL(rawURL); err != nil {
						return invalidConfig("channels.webhook.url", "url 必须是有效的 http 或 https 地址")
					}
				}
			}
			if v, ok := ch["header"]; ok {
				if _, isStr := v.(string); !isStr {
					return invalidConfig("channels.webhook.header", "header 必须是字符串")
				}
			}
			if v, ok := ch["secret"]; ok {
				if _, isStr := v.(string); !isStr {
					return invalidConfig("channels.webhook.secret", "secret 必须是字符串")
				}
			}
		}
	}
	return nil
}

func isStringOrNumber(value any) bool {
	switch value.(type) {
	case string, json.Number, float64, float32, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
		return true
	default:
		return false
	}
}

func isIDList(value any) bool {
	switch typed := value.(type) {
	case []string, []int, []int64, []float64:
		return true
	case []any:
		for _, item := range typed {
			if !isStringOrNumber(item) {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func (s *Service) SetConfig(cfg Config) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.config.Enabled = cfg.Enabled
	if cfg.Channels != nil {
		s.config.Channels = cloneConfig(cfg).Channels
	}
}

func (s *Service) GetConfig() Config {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return cloneConfig(s.config)
}

func cloneConfig(cfg Config) Config {
	if data, err := json.Marshal(cfg); err == nil {
		var cloned Config
		if json.Unmarshal(data, &cloned) == nil {
			if cloned.Channels == nil {
				cloned.Channels = make(map[string]ChannelConfig)
			}
			return cloned
		}
	}
	cloned := Config{Enabled: cfg.Enabled, Channels: make(map[string]ChannelConfig, len(cfg.Channels))}
	for k, ch := range cfg.Channels {
		if ch == nil {
			cloned.Channels[k] = nil
			continue
		}
		cp := make(ChannelConfig, len(ch))
		for ck, cv := range ch {
			cp[ck] = cv
		}
		cloned.Channels[k] = cp
	}
	return cloned
}

func (s *Service) Send(ctx context.Context, message Message) SendResult {
	cfg := s.GetConfig()
	if !cfg.Enabled {
		s.logger.Info("通知功能未启用")
		return SendResult{Success: true, Message: "通知功能未启用"}
	}
	results, failures := make([]ChannelResult, 0), make([]ChannelError, 0)
	for _, name := range s.channelNames() {
		chCfg := cfg.Channels[name]
		factory, ok := s.channelFactory(name)
		if !ok || chCfg == nil || !jsval.Truthy(chCfg["enabled"]) {
			continue
		}
		if _, err := factory(chCfg).Send(ctx, message); err != nil {
			failures = append(failures, ChannelError{Channel: name, Error: errMessage(err)})
			s.logger.Error("发送通知失败", "channel", name, "error", errMessage(err))
			continue
		}
		results = append(results, ChannelResult{Channel: name, Success: true})
		s.logger.Info("通知已发送", "channel", name)
	}
	msgText := fmt.Sprintf("通知已发送到 %d 个渠道", len(results))
	if len(failures) > 0 {
		names := make([]string, len(failures))
		for i, f := range failures {
			names[i] = f.Channel
		}
		msgText = "部分渠道发送失败: " + strings.Join(names, ", ")
	}
	return SendResult{Success: len(failures) == 0, Message: msgText, Results: &results, Errors: &failures}
}

func (s *Service) SendToChannel(ctx context.Context, name string, message Message) (map[string]any, error) {
	factory, ok := s.channelFactory(name)
	if !ok {
		return nil, apperrors.Validation("AGENT_NOTIFICATION_CHANNEL_UNKNOWN", "未知的通知渠道: "+name, map[string]any{"channel": name})
	}
	chCfg := s.GetConfig().Channels[name]
	if chCfg == nil || !jsval.Truthy(chCfg["enabled"]) {
		return nil, apperrors.Validation("AGENT_NOTIFICATION_CHANNEL_DISABLED", "通知渠道 "+name+" 未启用", map[string]any{"channel": name})
	}
	return factory(chCfg).Send(ctx, message)
}

func (s *Service) TestChannel(ctx context.Context, name string, override ChannelConfig) (TestResult, error) {
	if name == "" {
		return TestResult{}, apperrors.Validation("AGENT_VALIDATION_CHANNEL_REQUIRED", "缺少通知渠道", map[string]any{})
	}
	factory, ok := s.channelFactory(name)
	if !ok {
		return TestResult{}, apperrors.Validation("AGENT_NOTIFICATION_CHANNEL_UNKNOWN", "未知的通知渠道: "+name, map[string]any{"channel": name})
	}
	chCfg := override
	if chCfg == nil {
		chCfg = s.GetConfig().Channels[name]
	}
	if chCfg == nil {
		return TestResult{}, apperrors.Validation("AGENT_NOTIFICATION_CHANNEL_NOT_CONFIGURED", "通知渠道 "+name+" 未配置", map[string]any{"channel": name})
	}
	return factory(chCfg).Test(ctx), nil
}

func (s *Service) SendTaskCompletion(ctx context.Context, info TaskInfo) SendResult {
	return s.Send(ctx, BuildTaskCompletionMessage(info))
}

func (s *Service) ShouldCaptureScreenshot() bool {
	cfg := s.GetConfig()
	if !cfg.Enabled {
		return false
	}
	for _, name := range s.channelNames() {
		chCfg := cfg.Channels[name]
		if factory, ok := s.channelFactory(name); ok && chCfg != nil && jsval.Truthy(chCfg["enabled"]) && factory(chCfg).CanSendImage() {
			return true
		}
	}
	return false
}

func (s *Service) channelNames() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]string(nil), s.order...)
}

func (s *Service) channelFactory(name string) (ChannelFactory, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	f, ok := s.channels[name]
	return f, ok
}

// --- Telegram HTTP client & channel ---

type telegramClient struct {
	http    *http.Client
	baseURL string
}

type multipartFile struct {
	field, filename, contentType string
	data                         []byte
}

func newTelegramClient(client *http.Client, baseURL string) *telegramClient {
	if client == nil {
		client = httpclient.New(30 * time.Second)
	}
	return &telegramClient{http: client, baseURL: strings.TrimRight(baseURL, "/")}
}

func (c *telegramClient) methodURL(token, method string) string {
	return c.baseURL + "/bot" + token + "/" + method
}

func (c *telegramClient) call(ctx context.Context, token, method string, payload any) (map[string]any, error) {
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("Telegram 请求序列化失败: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.methodURL(token, method), bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("Telegram 请求创建失败: %s", safeTransportError(err))
	}
	req.Header.Set("Content-Type", "application/json")
	return c.do(req)
}

func (c *telegramClient) callMultipart(ctx context.Context, token, method string, fields [][2]string, file multipartFile) (map[string]any, error) {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	for _, f := range fields {
		if err := w.WriteField(f[0], f[1]); err != nil {
			return nil, fmt.Errorf("Telegram 表单构建失败: %w", err)
		}
	}
	hdr := make(textproto.MIMEHeader)
	hdr.Set("Content-Disposition", `form-data; name="`+file.field+`"; filename="`+file.filename+`"`)
	hdr.Set("Content-Type", file.contentType)
	part, err := w.CreatePart(hdr)
	if err == nil {
		_, err = part.Write(file.data)
	}
	if err == nil {
		err = w.Close()
	}
	if err != nil {
		return nil, fmt.Errorf("Telegram 表单构建失败: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.methodURL(token, method), &body)
	if err != nil {
		return nil, fmt.Errorf("Telegram 请求创建失败: %s", safeTransportError(err))
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	return c.do(req)
}

func (c *telegramClient) do(req *http.Request) (map[string]any, error) {
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("Telegram 请求失败: %s", safeTransportError(err))
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("Telegram 响应读取失败: %s", safeTransportError(err))
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var raw map[string]any
	if err := dec.Decode(&raw); err != nil {
		return nil, fmt.Errorf("Telegram 响应格式无效: %s", err)
	}
	if raw == nil {
		raw = map[string]any{}
	}
	return raw, nil
}

func safeTransportError(err error) string {
	var urlErr *url.Error
	if errors.As(err, &urlErr) && urlErr.Err != nil {
		return urlErr.Err.Error()
	}
	return err.Error()
}

func telegramOK(resp map[string]any) bool            { ok, _ := resp["ok"].(bool); return ok }
func telegramDescription(resp map[string]any) string { s, _ := resp["description"].(string); return s }

func sendFailure(err error) error {
	var appErr *apperrors.Error
	if errors.As(err, &appErr) {
		return appErr
	}
	return apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", errMessage(err), http.StatusBadGateway, true, map[string]any{"channel": "telegram"})
}

func telegramAPIError(method string, resp map[string]any) error {
	desc := telegramDescription(resp)
	if desc == "" {
		desc = "未知错误"
	}
	prefix := "Telegram 发送失败: "
	if method == "sendPhoto" {
		prefix = "Telegram 发送图片失败: "
	}
	return apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", prefix+desc, http.StatusBadGateway, true, map[string]any{"channel": "telegram"})
}

type telegramChannel struct {
	config ChannelConfig
	client *telegramClient
	now    func() time.Time
	sleep  func(context.Context, time.Duration) error
	logger *slog.Logger
}

func (c *telegramChannel) botToken() string {
	if c.config == nil || !jsval.Truthy(c.config["botToken"]) {
		return ""
	}
	return jsval.StringJSON(c.config["botToken"])
}

func (c *telegramChannel) chatID() any {
	if c.config == nil {
		return nil
	}
	return c.config["chatId"]
}

func (c *telegramChannel) CanSendImage() bool { return c.botToken() != "" && jsval.Truthy(c.chatID()) }

func (c *telegramChannel) Send(ctx context.Context, msg Message) (map[string]any, error) {
	token, chatID := c.botToken(), c.chatID()
	if token == "" || !jsval.Truthy(chatID) {
		return nil, apperrors.Validation("AGENT_NOTIFICATION_TELEGRAM_INCOMPLETE", "Telegram 配置不完整", map[string]any{"channel": "telegram"})
	}
	if msg.Image != "" {
		return c.sendPhoto(ctx, msg, token, chatID)
	}
	text := FormatTelegramMessage(msg.Title, msg.Content, msg.Level, msg.Data, c.now())
	resp, err := c.client.call(ctx, token, "sendMessage", map[string]any{"chat_id": chatID, "text": text, "parse_mode": "Markdown"})
	if err != nil {
		return nil, sendFailure(err)
	}
	if !telegramOK(resp) {
		return nil, telegramAPIError("sendMessage", resp)
	}
	return resp, nil
}

func (c *telegramChannel) sendPhoto(ctx context.Context, msg Message, token string, chatID any) (map[string]any, error) {
	caption := FormatTelegramMessage(msg.Title, msg.Content, msg.Level, msg.Data, c.now())
	textOnly := msg
	textOnly.Image = ""
	img, err := decodeImageBase64(msg.Image)
	if err != nil {
		c.logger.Warn("图片 base64 无效，改为发送纯文本消息", "error", errMessage(err))
		return c.Send(ctx, textOnly)
	}
	if float64(len(img))/1024/1024 > 10 {
		c.logger.Warn("图片超过 10MB，尝试不发送图片")
		return c.Send(ctx, textOnly)
	}
	fields := [][2]string{{"chat_id", jsval.StringJSON(chatID)}, {"caption", caption}, {"parse_mode", "Markdown"}}
	file := multipartFile{field: "photo", filename: "screenshot.png", contentType: "image/png", data: img}
	var lastErr error
	for attempt := 1; attempt <= 3; attempt++ {
		attemptCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		resp, reqErr := c.client.callMultipart(attemptCtx, token, "sendPhoto", fields, file)
		cancel()
		if reqErr == nil && !telegramOK(resp) {
			reqErr = telegramAPIError("sendPhoto", resp)
		}
		if reqErr == nil {
			return resp, nil
		}
		lastErr = reqErr
		c.logger.Error("发送 Telegram 图片失败", "attempt", attempt, "error", errMessage(reqErr))
		if attempt < 3 {
			if err := c.sleep(ctx, time.Duration(attempt)*2*time.Second); err != nil {
				return nil, sendFailure(err)
			}
		}
	}
	c.logger.Warn("发送图片失败，改为发送纯文本消息")
	resp, fallbackErr := c.Send(ctx, textOnly)
	if fallbackErr != nil {
		return nil, apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", "发送图片和文本消息都失败: "+errMessage(lastErr), http.StatusBadGateway, true, map[string]any{"channel": "telegram"})
	}
	return resp, nil
}

func (c *telegramChannel) Test(ctx context.Context) TestResult {
	if _, err := c.Send(ctx, Message{Title: "测试通知", Content: "La Pluma 通知系统测试成功！", Level: "info"}); err != nil {
		return TestResult{Success: false, Message: errMessage(err)}
	}
	return TestResult{Success: true, Message: "测试消息已发送"}
}

func decodeImageBase64(encoded string) ([]byte, error) {
	v := strings.TrimSpace(encoded)
	if i := strings.IndexByte(v, ','); i >= 0 && strings.Contains(strings.ToLower(v[:i]), "base64") {
		v = v[i+1:]
	}
	v = strings.Map(func(r rune) rune {
		if r == ' ' || r == '\n' || r == '\r' || r == '\t' {
			return -1
		}
		return r
	}, v)
	if v == "" {
		return nil, errors.New("图片数据为空")
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if data, err := enc.DecodeString(v); err == nil {
			return data, nil
		}
	}
	return nil, errors.New("图片 base64 数据无效")
}

func errMessage(err error) string {
	if err == nil {
		return ""
	}
	var appErr *apperrors.Error
	if errors.As(err, &appErr) && appErr.Message != "" {
		return appErr.Message
	}
	return err.Error()
}

var shanghaiZone = time.FixedZone("Asia/Shanghai", 8*60*60)

func formatTelegramTime(now time.Time) string {
	return now.In(shanghaiZone).Format("2006/1/2 15:04:05")
}
