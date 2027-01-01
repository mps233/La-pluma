package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo"
	"github.com/mps233/la-pluma/go/internal/app"
	"github.com/mps233/la-pluma/go/internal/app/mastery"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/desktophelper"
)

func TestRotatingFileWriterKeepsLogBounded(t *testing.T) {
	path := filepath.Join(t.TempDir(), "la-pluma.log")
	writer, err := desktophelper.NewRotatingFileWriter(path, 8, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Close()

	if _, err := writer.Write([]byte("first-run\n")); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write([]byte("second-run\n")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path + ".1"); err != nil {
		t.Fatalf("expected rotated file: %v", err)
	}
	current, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(current) != "second-run\n" {
		t.Fatalf("current log = %q", current)
	}
}

func TestStopAllTasksIsSafeWhenIdle(t *testing.T) {
	root := t.TempDir()
	cfg := config.Config{Paths: config.Paths{
		DataDir:  filepath.Join(root, "data"),
		CacheDir: filepath.Join(root, "cache"),
	}}
	application, err := app.New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = application.Close(context.Background()) })

	runtime := &desktopRuntime{app: application}
	runtime.stopAllTasks(context.Background())

	if status := application.Scheduler.ExecutionStatus(); status.IsRunning {
		t.Fatalf("scheduler still running: %+v", status)
	}
	status, err := application.Mastery.Status()
	if err != nil {
		t.Fatal(err)
	}
	if status.Campaign.Status == mastery.CampaignRunning {
		t.Fatalf("mastery campaign still running: %+v", status)
	}
}

func TestCreateWindowSafelyRecoversWebViewPanic(t *testing.T) {
	win, err := createWindowSafely(func() *mygo.Window {
		panic("mygo: cannot create window: WebView2 Runtime is not installed")
	})
	if win != nil {
		t.Fatalf("expected nil window on panic, got %v", win)
	}
	if err == nil || !strings.Contains(err.Error(), "WebView2 Runtime") {
		t.Fatalf("expected recovered WebView2 error, got %v", err)
	}
}

func TestFormatStartupErrorIncludesStageCauseAndLogsDir(t *testing.T) {
	msg := formatStartupError("listen", errors.New("port 32123: bind: address already in use"), `C:\Users\Admin\AppData\Roaming\La Pluma\logs`)
	if !strings.Contains(msg, "listen") || !strings.Contains(msg, "32123") || !strings.Contains(msg, `La Pluma\logs`) {
		t.Fatalf("unexpected startup error message: %q", msg)
	}
}

func TestResolveWindowThemeSource(t *testing.T) {
	cases := []struct {
		mode string
		want mygo.ThemeSource
	}{
		{"light", mygo.ThemeLight},
		{" DARK ", mygo.ThemeDark},
		{"system", mygo.ThemeSystem},
		{"", mygo.ThemeSystem},
		{"unknown", mygo.ThemeSystem},
	}
	for _, tc := range cases {
		if got := resolveWindowThemeSource(tc.mode); got != tc.want {
			t.Errorf("resolveWindowThemeSource(%q) = %q, want %q", tc.mode, got, tc.want)
		}
	}
}
