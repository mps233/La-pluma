package notifications

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

func TestWebhookChannelBearerAuthAndPayload(t *testing.T) {
	var gotAuth, gotContentType string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotContentType = r.Header.Get("Content-Type")
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &gotBody)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success":true}`))
	}))
	defer srv.Close()

	fixedNow := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	svc := New(Options{
		Paths:      config.Paths{DataDir: t.TempDir()},
		HTTPClient: srv.Client(),
		Now:        func() time.Time { return fixedNow },
	})
	svc.SetConfig(Config{
		Enabled: true,
		Channels: map[string]ChannelConfig{
			"webhook": {"enabled": true, "url": " " + srv.URL + "\n", "secret": "Bearer crsr_test_token\n"},
		},
	})

	res := svc.Send(context.Background(), Message{
		Title:   "日常任务完成",
		Content: "理智作战完成",
		Level:   "success",
		Data:    map[string]any{"总任务": 3},
	})
	if !res.Success {
		t.Fatalf("Send failed: %+v", res)
	}
	if gotAuth != "Bearer crsr_test_token" {
		t.Fatalf("Authorization = %q, want Bearer crsr_test_token", gotAuth)
	}
	if gotContentType != "application/json" {
		t.Fatalf("Content-Type = %q", gotContentType)
	}
	if gotBody["source"] != "la-pluma" || gotBody["title"] != "日常任务完成" || gotBody["level"] != "success" {
		t.Fatalf("unexpected payload: %#v", gotBody)
	}
	ctxText, _ := gotBody["context"].(string)
	if !strings.Contains(ctxText, "日常任务完成") || !strings.Contains(ctxText, "理智作战完成") {
		t.Fatalf("unexpected context text: %q", ctxText)
	}
}

func TestWebhookChannelStandardWebhookSignature(t *testing.T) {
	rawKey := []byte("super-secret-signing-key-32bytes")
	secret := "whsec_" + base64.StdEncoding.EncodeToString(rawKey)

	var gotID, gotTS, gotSig, gotAuth string
	var gotRaw []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotID = r.Header.Get("webhook-id")
		gotTS = r.Header.Get("webhook-timestamp")
		gotSig = r.Header.Get("webhook-signature")
		gotAuth = r.Header.Get("Authorization")
		gotRaw, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	fixedNow := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	svc := New(Options{
		Paths:      config.Paths{DataDir: t.TempDir()},
		HTTPClient: srv.Client(),
		Now:        func() time.Time { return fixedNow },
	})

	result, err := svc.TestChannel(context.Background(), "webhook", ChannelConfig{
		"enabled": true,
		"url":     srv.URL,
		"secret":  secret,
	})
	if err != nil || !result.Success {
		t.Fatalf("TestChannel = (%+v, %v)", result, err)
	}
	if gotAuth != "" {
		t.Fatalf("expected no Authorization header for whsec_, got %q", gotAuth)
	}
	if !strings.HasPrefix(gotID, "msg_") || gotTS != "1797242400" {
		t.Fatalf("unexpected webhook headers id=%q ts=%q", gotID, gotTS)
	}
	wantSig := signStandardWebhook(secret, gotID, gotTS, gotRaw)
	if gotSig != wantSig || !strings.HasPrefix(gotSig, "v1,") {
		t.Fatalf("signature = %q, want %q", gotSig, wantSig)
	}
}

func TestWebhookValidationAndErrorStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	}))
	defer srv.Close()

	svc := New(Options{Paths: config.Paths{DataDir: t.TempDir()}, HTTPClient: srv.Client()})
	if err := svc.Validate(Config{
		Enabled:  true,
		Channels: map[string]ChannelConfig{"webhook": {"enabled": true, "url": "ftp://example.com/hook", "secret": ""}},
	}); err == nil {
		t.Fatalf("expected validation error for non-http webhook url")
	}

	res, err := svc.TestChannel(context.Background(), "webhook", ChannelConfig{
		"enabled": true,
		"url":     srv.URL,
		"secret":  "",
	})
	if err != nil {
		t.Fatalf("unexpected transport error: %v", err)
	}
	if res.Success || !strings.Contains(res.Message, "401") {
		t.Fatalf("expected 401 failure result, got %+v", res)
	}
}

func TestWebhookChannelHeaderAndHMACSecretTogether(t *testing.T) {
	var gotAuth, gotCustom, gotSig, gotHubSig string
	var gotRaw []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotCustom = r.Header.Get("X-Custom-Source")
		gotSig = r.Header.Get("X-Webhook-Signature")
		gotHubSig = r.Header.Get("X-Hub-Signature-256")
		gotRaw, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	svc := New(Options{Paths: config.Paths{DataDir: t.TempDir()}, HTTPClient: srv.Client()})
	res, err := svc.TestChannel(context.Background(), "webhook", ChannelConfig{
		"enabled": true,
		"url":     srv.URL,
		"header":  "Authorization: Bearer crsr_header_token\nX-Custom-Source: la-pluma",
		"secret":  "my_signing_secret",
	})
	if err != nil || !res.Success {
		t.Fatalf("TestChannel = (%+v, %v)", res, err)
	}
	if gotAuth != "Bearer crsr_header_token" || gotCustom != "la-pluma" {
		t.Fatalf("headers auth=%q custom=%q", gotAuth, gotCustom)
	}
	wantSig := signHexHMACSHA256("my_signing_secret", gotRaw)
	if gotSig != wantSig || gotHubSig != wantSig {
		t.Fatalf("signatures got=(%q, %q), want %q", gotSig, gotHubSig, wantSig)
	}
}

func TestWebhookChannelRetriesTransientEOF(t *testing.T) {
	attempts := 0
	var gotIDs []string
	var gotBody []byte
	var retryCloseHeader string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		if attempts < 3 {
			if hj, ok := w.(http.Hijacker); ok {
				conn, _, err := hj.Hijack()
				if err == nil {
					_ = conn.Close()
					return
				}
			}
		}
		gotIDs = append(gotIDs, r.Header.Get("webhook-id"))
		retryCloseHeader = r.Header.Get("Connection")
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	var sleeps []time.Duration
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("retry-signing-key-32-bytes-long!"))
	svc := New(Options{
		Paths:      config.Paths{DataDir: t.TempDir()},
		HTTPClient: srv.Client(),
		Now:        func() time.Time { return time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC) },
		Sleep: func(_ context.Context, d time.Duration) error {
			sleeps = append(sleeps, d)
			return nil
		},
	})
	svc.SetConfig(Config{
		Enabled: true,
		Channels: map[string]ChannelConfig{
			"webhook": {"enabled": true, "url": srv.URL, "secret": secret},
		},
	})

	res := svc.Send(context.Background(), Message{Title: "日常任务完成", Content: "测试重试", Level: "info"})
	if !res.Success {
		t.Fatalf("expected retry to succeed, got %+v", res)
	}
	if attempts != 3 {
		t.Fatalf("attempts = %d, want 3", attempts)
	}
	if len(sleeps) != 2 {
		t.Fatalf("sleeps = %v, want 2 backoff waits", sleeps)
	}
	if len(gotIDs) != 1 || !strings.HasPrefix(gotIDs[0], "msg_") {
		t.Fatalf("gotIDs = %v", gotIDs)
	}
	if !strings.Contains(string(gotBody), `"title":"日常任务完成"`) {
		t.Fatalf("body = %s", string(gotBody))
	}
	if !strings.EqualFold(retryCloseHeader, "close") {
		t.Fatalf("expected Connection: close on retry, got %q", retryCloseHeader)
	}
}

func TestWebhookChannelDoesNotRetry4xxStatus(t *testing.T) {
	attempts := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		http.Error(w, "bad request", http.StatusBadRequest)
	}))
	defer srv.Close()

	svc := New(Options{
		Paths:      config.Paths{DataDir: t.TempDir()},
		HTTPClient: srv.Client(),
		Sleep:      func(context.Context, time.Duration) error { return nil },
	})
	res, err := svc.TestChannel(context.Background(), "webhook", ChannelConfig{
		"enabled": true,
		"url":     srv.URL,
	})
	if err != nil || res.Success {
		t.Fatalf("TestChannel = (%+v, %v), want failure", res, err)
	}
	if attempts != 1 {
		t.Fatalf("attempts = %d, want 1", attempts)
	}
}
