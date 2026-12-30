package agentapi

import (
	"net/http"
	"os/exec"
	"runtime"
	"strings"

	configapp "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/app/notifications"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

// --- Config, Drops, Notifications ---

func (h *Handler) loadUserConfig(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.ConfigStore.Load(r.PathValue("configType"))
	respond(w, v, err)
}

func (h *Handler) saveUserConfig(w http.ResponseWriter, r *http.Request) {
	var body any
	if err := decodeRequiredJSON(r, &body, "AGENT_CONFIG_SAVE_FAILED", "配置内容必须是 JSON"); err != nil {
		writeError(w, err)
		return
	}
	respondMsg(w, map[string]any{"saved": true}, "配置已保存", h.app.ConfigStore.Save(r.PathValue("configType"), body))
}

func (h *Handler) deleteUserConfig(w http.ResponseWriter, r *http.Request) {
	respondMsg(w, map[string]any{"deleted": true}, "配置已删除", h.app.ConfigStore.Delete(r.PathValue("configType")))
}

func (h *Handler) listUserConfigs(w http.ResponseWriter, r *http.Request) {
	types, err := h.app.ConfigStore.List()
	respond(w, map[string]any{"types": types}, err)
}

func (h *Handler) loadMaaProfile(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Profiles.Load(r.PathValue("profileName"))
	respond(w, v, err)
}

func (h *Handler) saveMaaProfile(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if err := decodeRequiredJSON(r, &body, "AGENT_CONFIG_SAVE_FAILED", "配置内容必须是 JSON 对象"); err != nil || body == nil {
		if err != nil {
			writeError(w, err)
			return
		}
		writeError(w, apperrors.Validation("AGENT_CONFIG_SAVE_FAILED", "配置内容必须是 JSON 对象", nil))
		return
	}
	for _, candidate := range []string{stringField(body, "adb_path"), stringField(body, "adbPath")} {
		if err := validateADBPathValue(candidate); err != nil {
			writeError(w, err)
			return
		}
	}
	if conn, ok := body["connection"].(map[string]any); ok {
		for _, candidate := range []string{stringField(conn, "adb_path"), stringField(conn, "adbPath")} {
			if err := validateADBPathValue(candidate); err != nil {
				writeError(w, err)
				return
			}
		}
	}
	respondMsg(w, map[string]any{"saved": true}, "配置已保存", h.app.Profiles.Save(r.PathValue("profileName"), body))
}

func (h *Handler) getCLIResourceSource(w http.ResponseWriter, r *http.Request) {
	cliCfg := h.app.CLIConfig
	if cliCfg == nil {
		cliCfg = configapp.NewRuntimeConfig(h.app.Config().Paths.UserConfigDir())
	}
	v, err := cliCfg.GetResourceSource()
	respond(w, v, err)
}

func (h *Handler) saveCLIResourceSource(w http.ResponseWriter, r *http.Request) {
	var body configapp.ResourceSourceUpdate
	if err := decodeRequiredJSON(r, &body, "CLI_RESOURCE_SOURCE_INVALID", "资源来源配置必须是 JSON 对象"); err != nil {
		writeError(w, err)
		return
	}
	cliCfg := h.app.CLIConfig
	if cliCfg == nil {
		cliCfg = configapp.NewRuntimeConfig(h.app.Config().Paths.UserConfigDir())
	}
	v, err := cliCfg.SetResourceSource(body)
	respondMsg(w, v, "资源更新来源已保存", err)
}

func (h *Handler) configDirectory(w http.ResponseWriter, r *http.Request) {
	httpx.Success(w, http.StatusOK, map[string]any{"path": h.app.Config().Paths.DataDir}, "", nil)
}

func (h *Handler) openConfigDirectory(w http.ResponseWriter, r *http.Request) {
	dir := h.app.Config().Paths.DataDir
	command := "xdg-open"
	if runtime.GOOS == "darwin" {
		command = "open"
	} else if runtime.GOOS == "windows" {
		command = "explorer"
	}
	cmd := exec.Command(command, dir)
	if err := cmd.Start(); err != nil {
		writeError(w, apperrors.WithStatus("AGENT_OPEN_CONFIG_DIRECTORY_FAILED", "无法打开配置目录", http.StatusInternalServerError, false, map[string]any{"path": dir, "error": err.Error()}))
		return
	}
	go func() { _ = cmd.Wait() }()
	httpx.Success(w, http.StatusOK, map[string]any{"path": dir}, "配置目录已打开", nil)
}

func (h *Handler) configureAutoUpdate(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	if err := h.app.ConfigStore.Save("auto-update", body); err != nil {
		writeError(w, err)
		return
	}
	res := h.app.Scheduler.SetupAutoUpdate(body, firstNonEmpty(stringField(body, "clientType"), "Official"))
	httpx.Success(w, http.StatusOK, res, res.Message, nil)
}

func dropDays(r *http.Request) int { return parseBoundedInt(r.URL.Query().Get("days"), 7, 1, 365) }

func (h *Handler) dropsToday(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Drops.GetTodayDrops()
	respond(w, v, err)
}

func (h *Handler) dropsRecent(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Drops.GetRecentDrops(dropDays(r))
	respond(w, v, err)
}

func (h *Handler) dropsStatistics(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Drops.GetDropStatistics(dropDays(r))
	respond(w, v, err)
}

func (h *Handler) notificationConfig(w http.ResponseWriter, r *http.Request) {
	httpx.Success(w, http.StatusOK, h.app.Notifications.GetConfig(), "", nil)
}

func (h *Handler) saveNotificationConfig(w http.ResponseWriter, r *http.Request) {
	var cfg notifications.Config
	if err := decodeRequiredJSON(r, &cfg, "AGENT_NOTIFICATION_CONFIG_INVALID", "通知配置格式无效"); err != nil {
		writeError(w, err)
		return
	}
	if err := h.app.Notifications.Validate(cfg); err != nil {
		writeError(w, err)
		return
	}
	if err := h.app.Notifications.Save(cfg); err != nil {
		writeError(w, err)
		return
	}
	h.app.Notifications.SetConfig(cfg)
	if err := h.app.ConfigureTelegramBot(r.Context(), cfg); err != nil {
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
	res, err := h.app.Notifications.TestChannel(r.Context(), body.Channel, body.Config)
	respondMsg(w, map[string]any{"channel": body.Channel, "result": res}, res.Message, err)
}
