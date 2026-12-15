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
		Iterations: 2000, // fast in tests
		SessionTTL: 24 * time.Hour,
		Now:        func() time.Time { return *now },
	})
}

func TestSetupLoginValidateAndReload(t *testing.T) {
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	svc := newTestService(t, &now)

	if svc.HasAccount() {
		t.Fatal("expected no account initially")
	}
	st := svc.Status("")
	if st.Initialized || st.Authenticated {
		t.Fatalf("unexpected initial status: %+v", st)
	}

	issued, err := svc.Setup("doctor", "secret123", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", "127.0.0.1:5000")
	if err != nil {
		t.Fatalf("Setup: %v", err)
	}
	if issued.Token == "" || issued.Username != "doctor" {
		t.Fatalf("unexpected issued session: %+v", issued)
	}
	if _, err := svc.Setup("other", "secret123", "", ""); err == nil {
		t.Fatal("expected second Setup to fail")
	}

	info, ok := svc.ValidateSession(issued.Token)
	if !ok || info.Username != "doctor" || info.Device != "macOS · 桌面客户端" {
		t.Fatalf("ValidateSession failed: ok=%v info=%+v", ok, info)
	}

	// Reload from disk to verify persistence across restarts.
	reloaded := NewService(Options{
		Paths:      svc.paths,
		Iterations: 2000,
		SessionTTL: 24 * time.Hour,
		Now:        func() time.Time { return now },
	})
	if !reloaded.HasAccount() {
		t.Fatal("expected persisted account after reload")
	}
	if _, ok := reloaded.ValidateSession(issued.Token); !ok {
		t.Fatal("expected persisted session to validate after reload")
	}

	if _, err := reloaded.Login("doctor", "wrongpass", "", "10.0.0.1:1234"); err == nil {
		t.Fatal("expected wrong password to fail")
	}
	issued2, err := reloaded.Login("doctor", "secret123", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1", "10.0.0.1:1234")
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	sessions, err := reloaded.ListSessions(issued2.Token)
	if err != nil || len(sessions) != 2 {
		t.Fatalf("ListSessions: len=%d err=%v", len(sessions), err)
	}
	if !sessions[0].Current || sessions[0].ID != issued2.Session.ID {
		t.Fatalf("expected current session first: %+v", sessions)
	}

	// Changing password revokes other sessions.
	if _, err := reloaded.UpdateCredentials("secret123", "doctor2", "newpass456", issued2.Token); err != nil {
		t.Fatalf("UpdateCredentials: %v", err)
	}
	if _, ok := reloaded.ValidateSession(issued.Token); ok {
		t.Fatal("expected old session to be revoked on password change")
	}
	if _, ok := reloaded.ValidateSession(issued2.Token); !ok {
		t.Fatal("expected current session to remain valid")
	}

	// Logout revokes current session.
	if err := reloaded.Logout(issued2.Token); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	if _, ok := reloaded.ValidateSession(issued2.Token); ok {
		t.Fatal("expected session invalid after logout")
	}

	// Login with updated username & password succeeds.
	if _, err := reloaded.Login("doctor2", "newpass456", "", "127.0.0.1:1"); err != nil {
		t.Fatalf("Login with new creds: %v", err)
	}
}

func TestSessionExpiryAndRateLimit(t *testing.T) {
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	svc := newTestService(t, &now)
	issued, err := svc.Setup("admin", "pass1234", "", "127.0.0.1:1")
	if err != nil {
		t.Fatalf("Setup: %v", err)
	}

	now = now.Add(25 * time.Hour)
	if _, ok := svc.ValidateSession(issued.Token); ok {
		t.Fatal("expected expired session to be rejected")
	}

	for i := 0; i < maxFailedAttempts; i++ {
		if _, err := svc.Login("admin", "bad", "", "192.168.1.9:9999"); err == nil {
			t.Fatal("expected login failure")
		}
	}
	if _, err := svc.Login("admin", "pass1234", "", "192.168.1.9:9999"); err == nil {
		t.Fatal("expected rate limit after max failures")
	}
	now = now.Add(lockoutDuration + time.Second)
	if _, err := svc.Login("admin", "pass1234", "", "192.168.1.9:9999"); err != nil {
		t.Fatalf("expected login to succeed after lockout: %v", err)
	}
}
