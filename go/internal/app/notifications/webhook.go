package notifications

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"syscall"
	"time"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const webhookMaxAttempts = 3

var webhookRetryBaseDelay = 500 * time.Millisecond

type webhookChannel struct {
	config ChannelConfig
	http   *http.Client
	now    func() time.Time
	sleep  func(context.Context, time.Duration) error
}

func (c *webhookChannel) endpoint() string {
	if c.config == nil || !jsval.Truthy(c.config["url"]) {
		return ""
	}
	return strings.TrimSpace(jsval.StringJSON(c.config["url"]))
}

func (c *webhookChannel) header() string {
	if c.config == nil || !jsval.Truthy(c.config["header"]) {
		return ""
	}
	return strings.TrimSpace(jsval.StringJSON(c.config["header"]))
}

func (c *webhookChannel) secret() string {
	if c.config == nil || !jsval.Truthy(c.config["secret"]) {
		return ""
	}
	return strings.TrimSpace(jsval.StringJSON(c.config["secret"]))
}

func (c *webhookChannel) CanSendImage() bool { return false }

func validateWebhookURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u == nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, apperrors.Validation("AGENT_NOTIFICATION_WEBHOOK_URL_INVALID", "Webhook URL 必须是有效的 http 或 https 地址", map[string]any{"channel": "webhook"})
	}
	return u, nil
}

func signStandardWebhook(secret, webhookID, timestamp string, body []byte) string {
	rawSecret := strings.TrimPrefix(secret, "whsec_")
	key, err := base64.StdEncoding.DecodeString(rawSecret)
	if err != nil || len(key) == 0 {
		key = []byte(rawSecret)
	}
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(webhookID))
	mac.Write([]byte("."))
	mac.Write([]byte(timestamp))
	mac.Write([]byte("."))
	mac.Write(body)
	return "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func signHexHMACSHA256(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func applyWebhookHeaders(dst http.Header, rawHeader string) (hasAuth bool) {
	for _, line := range strings.Split(strings.ReplaceAll(rawHeader, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if name, val, ok := strings.Cut(trimmed, ":"); ok {
			name, val = strings.TrimSpace(name), strings.TrimSpace(val)
			if name == "" || val == "" {
				continue
			}
			dst.Set(name, val)
			if strings.EqualFold(name, "Authorization") {
				hasAuth = true
			}
			continue
		}
		if token := stripBearerPrefix(trimmed); token != "" {
			dst.Set("Authorization", "Bearer "+token)
			hasAuth = true
		}
	}
	return hasAuth
}

func stripBearerPrefix(secret string) string {
	trimmed := strings.TrimSpace(secret)
	if len(trimmed) >= 14 && strings.EqualFold(trimmed[:14], "Authorization:") {
		trimmed = strings.TrimSpace(trimmed[14:])
	}
	if len(trimmed) >= 7 && strings.EqualFold(trimmed[:7], "Bearer ") {
		return strings.TrimSpace(trimmed[7:])
	}
	return trimmed
}

func (c *webhookChannel) Send(ctx context.Context, msg Message) (map[string]any, error) {
	rawURL := c.endpoint()
	if rawURL == "" {
		return nil, apperrors.Validation("AGENT_NOTIFICATION_WEBHOOK_INCOMPLETE", "Webhook URL 未配置", map[string]any{"channel": "webhook"})
	}
	if _, err := validateWebhookURL(rawURL); err != nil {
		return nil, err
	}

	now := c.now()
	level := strings.TrimSpace(msg.Level)
	if level == "" {
		level = "info"
	}
	payload := map[string]any{
		"source":    "la-pluma",
		"event":     "notification",
		"title":     msg.Title,
		"content":   msg.Content,
		"level":     level,
		"context":   FormatTelegramMessage(msg.Title, msg.Content, level, msg.Data, now),
		"timestamp": now.UTC().Format(time.RFC3339),
	}
	if len(msg.Data) > 0 {
		payload["data"] = msg.Data
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", "Webhook 请求序列化失败", http.StatusInternalServerError, false, map[string]any{"channel": "webhook"})
	}

	headers := make(http.Header)
	headers.Set("Content-Type", "application/json")
	headers.Set("User-Agent", "La-Pluma-Webhook/1.0")

	hasAuth := false
	if rawHeader := c.header(); rawHeader != "" {
		hasAuth = applyWebhookHeaders(headers, rawHeader)
	}

	if secret := c.secret(); secret != "" {
		if strings.HasPrefix(secret, "whsec_") {
			webhookID := fmt.Sprintf("msg_%d", now.UnixNano())
			timestamp := strconv.FormatInt(now.Unix(), 10)
			headers.Set("webhook-id", webhookID)
			headers.Set("webhook-timestamp", timestamp)
			headers.Set("webhook-signature", signStandardWebhook(secret, webhookID, timestamp, bodyBytes))
		} else if hasAuth {
			sig := signHexHMACSHA256(secret, bodyBytes)
			headers.Set("X-Webhook-Signature", sig)
			headers.Set("X-Hub-Signature-256", sig)
		} else if token := stripBearerPrefix(secret); token != "" {
			headers.Set("Authorization", "Bearer "+token)
		}
	}

	sleepFn := c.sleep
	if sleepFn == nil {
		sleepFn = contextSleep
	}

	var resp *http.Response
	var sendErr error
	for attempt := 1; attempt <= webhookMaxAttempts; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, rawURL, bytes.NewReader(bodyBytes))
		if err != nil {
			return nil, apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", "Webhook 请求创建失败: "+safeTransportError(err), http.StatusBadGateway, true, map[string]any{"channel": "webhook"})
		}
		req.Header = headers.Clone()
		if attempt > 1 {
			// Force a fresh connection on retry so a stale pooled keep-alive socket does not fail again.
			req.Close = true
		}

		resp, sendErr = c.http.Do(req)
		if sendErr == nil {
			break
		}
		if attempt == webhookMaxAttempts || ctx.Err() != nil || !isTransientWebhookTransportError(sendErr) {
			return nil, apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", "Webhook 发送失败: "+safeTransportError(sendErr), http.StatusBadGateway, true, map[string]any{"channel": "webhook"})
		}
		if err := sleepFn(ctx, time.Duration(attempt)*webhookRetryBaseDelay); err != nil {
			return nil, apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", "Webhook 发送失败: "+safeTransportError(sendErr), http.StatusBadGateway, true, map[string]any{"channel": "webhook"})
		}
	}
	defer resp.Body.Close()

	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		detail := strings.TrimSpace(string(respBody))
		if len(detail) > 200 {
			detail = detail[:200]
		}
		errText := fmt.Sprintf("Webhook 返回状态码 %d", resp.StatusCode)
		if detail != "" {
			errText += ": " + detail
		}
		return nil, apperrors.WithStatus("AGENT_NOTIFICATION_SEND_FAILED", errText, http.StatusBadGateway, true, map[string]any{"channel": "webhook", "statusCode": resp.StatusCode})
	}

	var parsed map[string]any
	if err := json.Unmarshal(respBody, &parsed); err != nil || parsed == nil {
		parsed = map[string]any{"ok": true, "statusCode": resp.StatusCode}
	}
	return parsed, nil
}

func (c *webhookChannel) Test(ctx context.Context) TestResult {
	if _, err := c.Send(ctx, Message{Title: "测试通知", Content: "La Pluma Webhook 通知测试成功！", Level: "info"}); err != nil {
		return TestResult{Success: false, Message: errMessage(err)}
	}
	return TestResult{Success: true, Message: "Webhook 测试消息已发送"}
}

func isTransientWebhookTransportError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) ||
		errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.EPIPE) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	msg := strings.ToLower(safeTransportError(err))
	return strings.Contains(msg, "eof") ||
		strings.Contains(msg, "connection reset") ||
		strings.Contains(msg, "broken pipe")
}
