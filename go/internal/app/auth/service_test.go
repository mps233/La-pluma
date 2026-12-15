package auth

import (
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

func newTestService(t *testing.T, now *time.Time) *Service {
	t.Helper()
	paths := config.Paths{DataDir: t.TempDir()}
	return NewService(Options{
		Paths:      paths,
		Iterations: 2000,
		SessionTTL: 30 * 24 * time.Hour,
		Now:        func() time.Time { return *now },
	})
}

func TestMultiUserRBACPATAndAudit(t *testing.T) {
	now := time.Date(2026, 12, 15, 14, 0, 0, 0, time.UTC)
	svc := newTestService(t, &now)

	adminSess, err := svc.Setup("admin", "罗德岛管理员", "secret123", true, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", "127.0.0.1:5000")
	if err != nil {
		t.Fatalf("Setup: %v", err)
	}
	if adminSess.User.Role != RoleAdmin || adminSess.CSRFToken == "" {
		t.Fatalf("unexpected admin setup: %+v", adminSess)
	}
	adminPrincipal, ok := svc.AuthenticateSession(adminSess.Token)
	if !ok || !adminPrincipal.IsAdmin() || adminPrincipal.CSRFToken != adminSess.CSRFToken {
		t.Fatalf("AuthenticateSession failed: ok=%v p=%+v", ok, adminPrincipal)
	}

	// Admin creates a member user.
	member, err := svc.CreateUser(adminPrincipal, "amiya", "阿米娅", "member123", RoleMember, "ua", "127.0.0.1:1")
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	if member.Role != RoleMember || member.DisplayName != "阿米娅" {
		t.Fatalf("unexpected member: %+v", member)
	}

	// Member logs in with short session (rememberMe=false).
	memberSess, err := svc.Login("amiya", "member123", false, "Mozilla/5.0 (iPhone) Safari/604.1", "10.0.0.2:1234")
	if err != nil {
		t.Fatalf("member Login: %v", err)
	}
	memberPrincipal, ok := svc.AuthenticateSession(memberSess.Token)
	if !ok || memberPrincipal.IsAdmin() {
		t.Fatalf("expected non-admin member principal: %+v", memberPrincipal)
	}

	// Member cannot create users.
	if _, err := svc.CreateUser(memberPrincipal, "hacker", "", "pass123", RoleAdmin, "", ""); err == nil {
		t.Fatal("expected member CreateUser to be forbidden")
	}

	// Member creates a Personal Access Token (PAT) and authenticates with it.
	pat, err := svc.CreatePAT(member.ID, "iOS 快捷指令", 30, "", "10.0.0.2:1")
	if err != nil {
		t.Fatalf("CreatePAT: %v", err)
	}
	patPrincipal, ok := svc.AuthenticatePAT(pat.Token)
	if !ok || patPrincipal.UserID != member.ID || patPrincipal.AuthMethod != "pat" {
		t.Fatalf("AuthenticatePAT failed: ok=%v p=%+v", ok, patPrincipal)
	}

	// Cannot disable or demote last active admin.
	demote := RoleMember
	if _, err := svc.UpdateUser(adminPrincipal, adminSess.User.ID, UpdateUserInput{Role: &demote}, "", ""); err == nil {
		t.Fatal("expected demoting last admin to fail")
	}
	disable := true
	if _, err := svc.UpdateUser(adminPrincipal, member.ID, UpdateUserInput{Disabled: &disable}, "", ""); err != nil {
		t.Fatalf("disable member: %v", err)
	}
	// Disabled user's session & PAT are immediately rejected.
	if _, ok := svc.AuthenticateSession(memberSess.Token); ok {
		t.Fatal("expected disabled member session rejected")
	}
	if _, ok := svc.AuthenticatePAT(pat.Token); ok {
		t.Fatal("expected disabled member PAT rejected")
	}

	// Audit log visibility: admin sees all events, member only sees own.
	adminLogs, err := svc.ListAuditLogs(adminPrincipal, 50)
	if err != nil || len(adminLogs) < 4 {
		t.Fatalf("admin audit logs: len=%d err=%v", len(adminLogs), err)
	}

	// CLI password reset re-enables and resets password.
	if err := svc.ResetPasswordByUsername("amiya", "recovered999"); err != nil {
		t.Fatalf("ResetPasswordByUsername: %v", err)
	}
	if _, err := svc.Login("amiya", "recovered999", true, "", "127.0.0.1:2"); err != nil {
		t.Fatalf("login after CLI reset: %v", err)
	}

	// Short session expires after 24h while rememberMe session stays valid.
	shortSess, err := svc.Login("amiya", "recovered999", false, "", "127.0.0.1:3")
	if err != nil {
		t.Fatalf("short login: %v", err)
	}
	now = now.Add(25 * time.Hour)
	if _, ok := svc.AuthenticateSession(shortSess.Token); ok {
		t.Fatal("expected 24h non-remember session expired")
	}
	if _, ok := svc.AuthenticateSession(adminSess.Token); !ok {
		t.Fatal("expected 30d remember session still valid")
	}
}
