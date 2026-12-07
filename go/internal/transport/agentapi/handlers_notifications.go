package agentapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/mps233/la-pluma/go/internal/app/notifications"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

func (h *Handler) notificationConfig(w http.ResponseWriter, r *http.Request) {
	httpx.Success(w, http.StatusOK, h.app.Notifications.GetConfig(), "", nil)
}

func (h *Handler) saveNotificationConfig(w http.ResponseWriter, r *http.Request) {
	var config notifications.Config
	if err := json.NewDecoder(r.Body).Decode(&config); err != nil {
		writeError(w, apperrors.Validation("AGENT_NOTIFICATION_CONFIG_INVALID", "通知配置格式无效", nil))
		return
	}
	if err := h.app.Notifications.Validate(config); err != nil {
		writeError(w, err)
		return
	}
	if err := h.app.Notifications.Save(config); err != nil {
		writeError(w, err)
		return
	}
	h.app.Notifications.SetConfig(config)
	if err := h.app.ConfigureTelegramBot(r.Context(), config); err != nil {
		h.logger.Warn("Telegram Bot 重载失败", "error", err)
	}
	httpx.Success(w, http.StatusOK, nil, "通知配置已保存", nil)
}

func (h *Handler) testNotificationChannel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Channel string                      `json:"channel"`
		Config  notifications.ChannelConfig `json:"config"`
	}
	if err := decodeOptionalJSON(r, &body); err != nil {
		writeError(w, err)
		return
	}
	if strings.TrimSpace(body.Channel) == "" {
		writeError(w, apperrors.Validation("AGENT_VALIDATION_CHANNEL_REQUIRED", "缺少通知渠道", nil))
		return
	}
	result, err := h.app.Notifications.TestChannel(r.Context(), body.Channel, body.Config)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.Success(w, http.StatusOK, map[string]any{"channel": body.Channel, "result": result}, result.Message, nil)
}
