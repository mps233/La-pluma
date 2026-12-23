package agentapi

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/appupdate"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

func (h *Handler) appUpdate(w http.ResponseWriter, r *http.Request) {
	if h.app == nil || h.app.AppUpdate == nil {
		writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_UNAVAILABLE", "应用更新检查服务未启用", http.StatusServiceUnavailable, true, nil))
		return
	}
	force := r.URL.Query().Get("force") == "1" || strings.EqualFold(r.URL.Query().Get("force"), "true")
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	status := h.app.AppUpdate.Check(ctx, force)
	httpx.Success(w, http.StatusOK, status, "", nil)
}

func (h *Handler) appUpdateInstall(w http.ResponseWriter, r *http.Request) {
	if h.app == nil || h.app.AppUpdate == nil {
		writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_UNAVAILABLE", "应用更新检查服务未启用", http.StatusServiceUnavailable, true, nil))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	status, progress, err := h.app.AppUpdate.StartRemoteInstall(ctx)
	if err != nil {
		switch {
		case errors.Is(err, appupdate.ErrRemoteInstallUnsupported):
			writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_UNSUPPORTED", err.Error(), http.StatusNotImplemented, false, nil))
		case errors.Is(err, appupdate.ErrUpdateInProgress):
			writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_IN_PROGRESS", err.Error(), http.StatusConflict, true, map[string]any{"progress": progress}))
		case errors.Is(err, appupdate.ErrNoUpdateAvailable):
			writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_CURRENT", err.Error(), http.StatusConflict, false, map[string]any{"status": status}))
		default:
			writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_FAILED", err.Error(), http.StatusBadGateway, true, nil))
		}
		return
	}
	httpx.Success(w, http.StatusAccepted, map[string]any{
		"started":       true,
		"targetVersion": status.LatestVersion,
		"assetName":     status.InstallAssetName,
		"progress":      progress,
	}, "已开始在服务端下载并安装更新", nil)
}

func (h *Handler) appUpdateProgress(w http.ResponseWriter, r *http.Request) {
	if h.app == nil || h.app.AppUpdate == nil {
		writeError(w, apperrors.WithStatus("AGENT_APP_UPDATE_UNAVAILABLE", "应用更新检查服务未启用", http.StatusServiceUnavailable, true, nil))
		return
	}
	httpx.Success(w, http.StatusOK, h.app.AppUpdate.Progress(), "", nil)
}
