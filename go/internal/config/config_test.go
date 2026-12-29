package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestNormalizeBasePath uses the same fixture as the Vite config test so the
// Go server and the client build cannot disagree about a deployment path.
func TestNormalizeBasePath(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "testdata", "base-path-fixtures.json"))
	if err != nil {
		t.Fatalf("read base-path fixtures: %v", err)
	}
	var fixture struct {
		Cases []struct {
			Input string `json:"input"`
			Want  string `json:"want"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatalf("decode base-path fixtures: %v", err)
	}
	if len(fixture.Cases) == 0 {
		t.Fatal("base-path fixtures are empty")
	}
	for _, testCase := range fixture.Cases {
		if got := NormalizeBasePath(testCase.Input); got != testCase.Want {
			t.Fatalf("NormalizeBasePath(%q) = %q, want %q", testCase.Input, got, testCase.Want)
		}
	}
}

func TestLoadDefaults(t *testing.T) {
	env := map[string]string{}
	cfg, err := Load(func(key string) string { return env[key] }, "darwin", "/Users/test", "/repo")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Host != "0.0.0.0" || cfg.Port != 3000 || cfg.BasePath != "/" {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}
	if cfg.LogBufferSize != 5000 {
		t.Fatalf("unexpected log buffer default: %d", cfg.LogBufferSize)
	}
	if cfg.Paths.DataDir != filepath.Join("/repo", "server", "data") {
		t.Fatalf("unexpected data dir: %s", cfg.Paths.DataDir)
	}
	if cfg.Paths.ClientDist != filepath.Join("/repo", "client", "dist") {
		t.Fatalf("unexpected client dist: %s", cfg.Paths.ClientDist)
	}
}

func TestLoadRejectsHalfTLS(t *testing.T) {
	env := map[string]string{"LA_PLUMA_HTTPS_CERT_PATH": "/tmp/cert.pem"}
	if _, err := Load(func(key string) string { return env[key] }, "darwin", "/Users/test", "/repo"); err == nil {
		t.Fatal("expected an error for cert without key")
	}
}

func TestLoadRejectsInvalidHost(t *testing.T) {
	env := map[string]string{"LA_PLUMA_HOST": "not-an-ip"}
	if _, err := Load(func(key string) string { return env[key] }, "darwin", "/Users/test", "/repo"); err == nil {
		t.Fatal("expected an error for an invalid host")
	}
}

func TestLoadLogBufferSize(t *testing.T) {
	cfg, err := Load(func(key string) string {
		if key == "LA_PLUMA_MAX_REALTIME_LOGS" {
			return "1200"
		}
		return ""
	}, "darwin", "/Users/test", "/repo")
	if err != nil || cfg.LogBufferSize != 1200 {
		t.Fatalf("log buffer = %d, err = %v", cfg.LogBufferSize, err)
	}

	_, err = Load(func(key string) string {
		if key == "LA_PLUMA_MAX_REALTIME_LOGS" {
			return "10"
		}
		return ""
	}, "darwin", "/Users/test", "/repo")
	if err == nil {
		t.Fatal("expected an error for an out-of-range log buffer")
	}
}

func TestPathsDataFiles(t *testing.T) {
	paths := Paths{DataDir: "/data", CacheDir: "/data/cache"}
	if got := paths.OperBoxPath(); got != filepath.Join("/data", "operbox.json") {
		t.Fatalf("OperBoxPath = %s", got)
	}
	if got := paths.DepotPath(); got != filepath.Join("/data", "depot.json") {
		t.Fatalf("DepotPath = %s", got)
	}
	if got := paths.UserConfigDir(); got != filepath.Join("/data", "user-configs") {
		t.Fatalf("UserConfigDir = %s", got)
	}
	if got := paths.UserConfigPath("notification.json"); got != filepath.Join("/data", "user-configs", "notification.json") {
		t.Fatalf("UserConfigPath = %s", got)
	}
	if got := paths.MaaCoreDir(); got != filepath.Join("/data", "maa", "core") {
		t.Fatalf("MaaCoreDir = %s", got)
	}
	if got := paths.MaaResourceDir(); got != filepath.Join("/data", "maa", "resource") {
		t.Fatalf("MaaResourceDir = %s", got)
	}
	if got := paths.MaaUserResourceDir(); got != filepath.Join("/data", "maa", "user-resource") {
		t.Fatalf("MaaUserResourceDir = %s", got)
	}
	if got := paths.MaaStateDir(); got != filepath.Join("/data", "maa", "state") {
		t.Fatalf("MaaStateDir = %s", got)
	}
	if got := paths.MaaLogPath(); got != filepath.Join("/data", "maa", "state", "debug", "asst.log") {
		t.Fatalf("MaaLogPath = %s", got)
	}
	if got := paths.StageActivityPath(); got != filepath.Join("/data", "cache", "StageActivityV2.json") {
		t.Fatalf("StageActivityPath = %s", got)
	}
}

func TestResolveUnifiedPathsAcrossOS(t *testing.T) {
	env := map[string]string{"LA_PLUMA_DATA_DIR": "/shared/data"}
	resolve := func(key string) string { return env[key] }

	for _, osName := range []string{"darwin", "windows", "linux"} {
		p := ResolvePaths(resolve, osName, "/home/test", "/repo")
		if p.MaaCoreDir() != filepath.Join("/shared/data", "maa", "core") {
			t.Fatalf("%s MaaCoreDir = %s", osName, p.MaaCoreDir())
		}
		if p.MaaResourceDir() != filepath.Join("/shared/data", "maa", "resource") {
			t.Fatalf("%s MaaResourceDir = %s", osName, p.MaaResourceDir())
		}
		if p.MaaStateDir() != filepath.Join("/shared/data", "maa", "state") {
			t.Fatalf("%s MaaStateDir = %s", osName, p.MaaStateDir())
		}
	}
}

func TestLoadEnvOverrides(t *testing.T) {
	env := map[string]string{
		"LA_PLUMA_HOST":        "127.0.0.1",
		"PORT":                 "0",
		"LA_PLUMA_DATA_DIR":    "/tmp/la-pluma-data",
		"LA_PLUMA_CLIENT_DIST": "/tmp/la-pluma-client",
		"LA_PLUMA_TOKEN":       "secret",
	}
	cfg, err := Load(func(key string) string { return env[key] }, "linux", "/home/test", "/repo")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Host != "127.0.0.1" || cfg.Port != 0 || cfg.Token != "secret" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
	if cfg.Paths.DataDir != "/tmp/la-pluma-data" || cfg.Paths.ClientDist != "/tmp/la-pluma-client" {
		t.Fatalf("unexpected paths: %+v", cfg.Paths)
	}
}

func TestLoadTaskTimeoutTuning(t *testing.T) {
	def := DefaultTuning()
	if got := def.ResolveTaskTimeout(false); got != DefaultTaskTimeout {
		t.Fatalf("default task timeout = %v, want %v", got, DefaultTaskTimeout)
	}
	if got := def.ResolveTaskTimeout(true); got != 0 {
		t.Fatalf("default long task timeout = %v, want 0", got)
	}

	var zero Tuning
	if got := zero.ResolveTaskTimeout(false); got != DefaultTaskTimeout {
		t.Fatalf("zero tuning task timeout = %v, want %v", got, DefaultTaskTimeout)
	}
	if got := zero.ResolveTaskTimeout(true); got != 0 {
		t.Fatalf("zero tuning long task timeout = %v, want 0", got)
	}

	disabled := LoadTuning(func(k string) string {
		if k == "LA_PLUMA_TASK_TIMEOUT_SECONDS" {
			return "0"
		}
		return ""
	})
	if got := disabled.ResolveTaskTimeout(false); got != 0 {
		t.Fatalf("disabled task timeout = %v, want 0", got)
	}

	custom := LoadTuning(func(k string) string {
		switch k {
		case "LA_PLUMA_TASK_TIMEOUT_SECONDS":
			return "900"
		case "LA_PLUMA_LONG_TASK_TIMEOUT_SECONDS":
			return "7200"
		default:
			return ""
		}
	})
	if got := custom.ResolveTaskTimeout(false); got != 15*time.Minute {
		t.Fatalf("custom task timeout = %v, want 15m", got)
	}
	if got := custom.ResolveTaskTimeout(true); got != 2*time.Hour {
		t.Fatalf("custom long task timeout = %v, want 2h", got)
	}
}
