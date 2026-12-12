package agentapi

import (
	"context"
	"net/http"
	"time"
)

func (h *Handler) sklandStatus(w http.ResponseWriter, r *http.Request) {
	v, err := h.app.Skland.Status()
	respond(w, v, err)
}

func (h *Handler) sklandSnapshot(w http.ResponseWriter, r *http.Request) {
	snap, avail, err := h.app.Skland.Snapshot()
	respond(w, map[string]any{"available": avail, "snapshot": snap}, err)
}

func (h *Handler) sklandLogin(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	st, err := h.app.Skland.Login(ctx, stringField(body, "account"), stringField(body, "password"), stringField(body, "uid"))
	respondMsg(w, st, "森空岛登录成功", err)
}

func (h *Handler) saveSklandCredentials(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	st, err := h.app.Skland.SaveCredentials(ctx, stringField(body, "cred"), stringField(body, "token"), stringField(body, "uid"))
	respondMsg(w, st, "森空岛凭证已保存", err)
}

func (h *Handler) clearSklandCredentials(w http.ResponseWriter, r *http.Request) {
	respondMsg(w, nil, "森空岛凭证已清除", h.app.Skland.ClearCredentials())
}

func (h *Handler) syncSkland(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := h.app.Skland.Sync(ctx)
	respondMsg(w, st, "森空岛数据已同步", err)
}

func (h *Handler) selectSklandUID(w http.ResponseWriter, r *http.Request) {
	body := decodeBody(r)
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := h.app.Skland.SwitchBinding(ctx, stringField(body, "uid"))
	respondMsg(w, st, "已切换森空岛角色并同步数据", err)
}
