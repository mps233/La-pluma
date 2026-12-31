package agentapi

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/maintenance"
	"github.com/mps233/la-pluma/go/internal/app/scheduler"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
)

type maintenanceStatusResponse struct {
	maintenance.Status
	DeferredSchedules []scheduler.DeferredSchedule `json:"deferredSchedules"`
}

func (h *Handler) maintenanceStatus(w http.ResponseWriter, r *http.Request) {
	clientType := strings.TrimSpace(r.URL.Query().Get("clientType"))
	if clientType == "" {
		if conn, err := h.resolveRequestConnection(r, nil); err == nil && conn.ClientType != "" {
			clientType = conn.ClientType
		} else {
			clientType = "Official"
		}
	}
	refresh := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("refresh")), "true") || r.URL.Query().Get("refresh") == "1"
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	st := h.app.Maintenance.Status(ctx, clientType, refresh)
	deferred := []scheduler.DeferredSchedule{}
	if h.app.Scheduler != nil {
		deferred = h.app.Scheduler.DeferredSchedules()
	}
	httpx.Success(w, http.StatusOK, maintenanceStatusResponse{
		Status:            st,
		DeferredSchedules: deferred,
	}, "", nil)
}

func (h *Handler) updateMaintenanceSettings(w http.ResponseWriter, r *http.Request) {
	var body maintenance.Settings
	if err := decodeRequiredJSON(r, &body, "AGENT_MAINTENANCE_SETTINGS_INVALID", "维护避让配置格式无效"); err != nil {
		writeError(w, err)
		return
	}
	saved, err := h.app.Maintenance.UpdateSettings(body)
	respondMsg(w, saved, "维护避让配置已保存", err)
}
