package agentapi

import (
	"context"
	"net/http"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	"github.com/mps233/la-pluma/go/internal/app/skland"
)

func sklandUserID(r *http.Request) string {
	if p, ok := auth.PrincipalFromContext(r.Context()); ok {
		return p.UserID
	}
	return ""
}

func (h *Handler) sklandStatus(w http.ResponseWriter, r *http.Request) {
	uid := sklandUserID(r)
	v, err := h.app.Skland.StatusForUser(uid)
	if err == nil && v.Configured {
		h.app.Skland.TriggerRefreshIfStaleForUser(uid)
	}
	respond(w, v, err)
}

func (h *Handler) sklandSnapshot(w http.ResponseWriter, r *http.Request) {
	snap, avail, err := h.app.Skland.SnapshotForUser(sklandUserID(r))
	respond(w, map[string]any{"available": avail, "snapshot": snap}, err)
}

func (h *Handler) sklandLogin(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	st, err := h.app.Skland.LoginAccountForUser(ctx, sklandUserID(r), stringField(body, "account"), stringField(body, "password"), stringField(body, "uid"), stringField(body, "accountId"))
	respondMsg(w, st, "森空岛登录成功", err)
}

func (h *Handler) saveSklandCredentials(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	st, err := h.app.Skland.SaveAccountCredentialsForUser(ctx, sklandUserID(r), stringField(body, "cred"), stringField(body, "token"), stringField(body, "uid"), stringField(body, "accountId"))
	respondMsg(w, st, "森空岛凭证已保存", err)
}

func (h *Handler) clearSklandCredentials(w http.ResponseWriter, r *http.Request) {
	respondMsg(w, nil, "森空岛凭证已清除", h.app.Skland.ClearCredentialsForUser(sklandUserID(r)))
}

func (h *Handler) removeSklandAccount(w http.ResponseWriter, r *http.Request) {
	st, err := h.app.Skland.RemoveAccountForUser(sklandUserID(r), r.PathValue("accountId"))
	respondMsg(w, st, "已解绑该森空岛账号", err)
}

func (h *Handler) selectSklandAccount(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := h.app.Skland.SwitchAccountForUser(ctx, sklandUserID(r), stringField(body, "accountId"))
	respondMsg(w, st, "已切换森空岛账号", err)
}

func (h *Handler) syncSkland(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := h.app.Skland.SyncForUser(ctx, sklandUserID(r))
	respondMsg(w, st, "森空岛数据已同步", err)
}

func (h *Handler) selectSklandUID(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeJSONObject(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := h.app.Skland.SwitchBindingForUser(ctx, sklandUserID(r), stringField(body, "uid"))
	respondMsg(w, st, "已切换森空岛角色并同步数据", err)
}

func (h *Handler) sklandSignInStatus(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Skland.SignInStatusForUser(sklandUserID(r))
	respond(w, v, err)
}

func (h *Handler) saveSklandSignInConfig(w http.ResponseWriter, r *http.Request) {
	var cfg skland.SignInConfig
	if err := decodeRequiredJSON(r, &cfg, "AGENT_SKLAND_SIGNIN_CONFIG_INVALID", "森空岛签到配置格式无效"); err != nil {
		writeError(w, err)
		return
	}
	v, err := h.app.Skland.UpdateSignInConfigForUser(sklandUserID(r), cfg)
	respondMsg(w, v, "森空岛签到配置已保存", err)
}

func (h *Handler) runSklandSignIn(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	v, err := h.app.Skland.SignInForUser(ctx, sklandUserID(r))
	respondMsg(w, v, "森空岛签到已完成", err)
}
