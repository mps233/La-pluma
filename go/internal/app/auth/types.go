package auth

import (
	"context"
	"time"
)

type Role string

const (
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

const (
	SessionCookieName = "la_pluma_session"
	CSRFCookieName    = "la_pluma_csrf"
	CSRFHeaderName    = "X-CSRF-Token"
	PATPrefix         = "lp_"
)

type User struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	DisplayName  string `json:"displayName"`
	Role         Role   `json:"role"`
	Disabled     bool   `json:"disabled,omitempty"`
	PasswordHash string `json:"passwordHash"`
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt"`
	LastLoginAt  string `json:"lastLoginAt,omitempty"`
}

type UserSummary struct {
	ID            string `json:"id"`
	Username      string `json:"username"`
	DisplayName   string `json:"displayName"`
	Role          Role   `json:"role"`
	Disabled      bool   `json:"disabled"`
	CreatedAt     string `json:"createdAt"`
	UpdatedAt     string `json:"updatedAt"`
	LastLoginAt   string `json:"lastLoginAt,omitempty"`
	ActiveSession int    `json:"activeSessions,omitempty"`
}

type Principal struct {
	UserID      string
	Username    string
	DisplayName string
	Role        Role
	AuthMethod  string // "session", "pat", "env_token"
	SessionID   string
	CSRFToken   string
}

func (p Principal) IsAdmin() bool {
	return p.Role == RoleAdmin
}

type principalContextKey struct{}

func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, principalContextKey{}, p)
}

func PrincipalFromContext(ctx context.Context) (Principal, bool) {
	if ctx == nil {
		return Principal{}, false
	}
	p, ok := ctx.Value(principalContextKey{}).(Principal)
	return p, ok
}

type SessionInfo struct {
	ID         string `json:"id"`
	UserID     string `json:"userId"`
	Username   string `json:"username"`
	Device     string `json:"device"`
	RemoteAddr string `json:"remoteAddr,omitempty"`
	RememberMe bool   `json:"rememberMe"`
	CreatedAt  string `json:"createdAt"`
	LastUsedAt string `json:"lastUsedAt"`
	ExpiresAt  string `json:"expiresAt"`
	Current    bool   `json:"current"`
}

type SessionIssued struct {
	Token      string      `json:"-"`
	CSRFToken  string      `json:"csrfToken"`
	RememberMe bool        `json:"rememberMe"`
	Session    SessionInfo `json:"session"`
	User       UserSummary `json:"user"`
	ExpiresAt  time.Time   `json:"-"`
}

type PATInfo struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Prefix     string `json:"prefix"`
	CreatedAt  string `json:"createdAt"`
	LastUsedAt string `json:"lastUsedAt,omitempty"`
	ExpiresAt  string `json:"expiresAt,omitempty"`
}

type PATIssued struct {
	Token string  `json:"token"`
	Info  PATInfo `json:"info"`
}

type AuditEvent struct {
	ID         string `json:"id"`
	UserID     string `json:"userId,omitempty"`
	Username   string `json:"username,omitempty"`
	Action     string `json:"action"`
	Device     string `json:"device,omitempty"`
	RemoteAddr string `json:"remoteAddr,omitempty"`
	Success    bool   `json:"success"`
	Detail     string `json:"detail,omitempty"`
	Timestamp  string `json:"timestamp"`
}

type Status struct {
	Initialized      bool         `json:"initialized"`
	Authenticated    bool         `json:"authenticated"`
	User             *UserSummary `json:"user,omitempty"`
	Username         string       `json:"username,omitempty"`
	CurrentSessionID string       `json:"currentSessionId,omitempty"`
	CSRFToken        string       `json:"csrfToken,omitempty"`
}
