package updates

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maaupdate"
)

func testZipArchive(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func testTarGzArchive(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(body))}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestUpdateCoreAndHotUpdateResourcesPureGo(t *testing.T) {
	stableZip := testZipArchive(t, map[string]string{
		"libMaaCore.dylib":      "dylib-v6.23.5",
		"resource/version.json": `{"last_updated":"2026-12-28 12:00:00"}`,
	})
	betaZip := testZipArchive(t, map[string]string{
		"libMaaCore.dylib":      "dylib-v6.24.0-beta.1",
		"resource/version.json": `{"last_updated":"2026-12-29 06:00:00"}`,
	})
	resTar := testTarGzArchive(t, map[string]string{
		"MaaResource-main/resource/version.json": `{"last_updated":"2026-12-29 12:00:00"}`,
	})

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"tag_name":   "v6.24.0-beta.1",
					"prerelease": true,
					"assets": []map[string]any{
						{"name": "MAA-v6.24.0-beta.1-macos-runtime-universal.zip", "browser_download_url": srv.URL + "/beta.zip", "size": len(betaZip)},
					},
				},
				{
					"tag_name":   "v6.23.5",
					"prerelease": false,
					"assets": []map[string]any{
						{"name": "MAA-v6.23.5-macos-runtime-universal.zip", "browser_download_url": srv.URL + "/stable.zip", "size": len(stableZip)},
					},
				},
			})
		case "/stable.zip":
			_, _ = w.Write(stableZip)
		case "/beta.zip":
			_, _ = w.Write(betaZip)
		case "/resource.tar.gz":
			_, _ = w.Write(resTar)
		case "/activity":
			_, _ = w.Write([]byte(`{"sideStoryStage":{}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dataDir := t.TempDir()
	var coreRestarts, resCallbacks atomic.Int32
	svc := NewWithOptions(Options{
		Paths:              config.Paths{DataDir: dataDir, CacheDir: filepath.Join(dataDir, "cache")},
		Installer:          maaupdate.NewInstaller(srv.Client()),
		Now:                func() time.Time { return time.Date(2026, 12, 29, 15, 0, 0, 0, time.UTC) },
		GOOS:               "darwin",
		GOARCH:             "arm64",
		GitHubAPIBase:      srv.URL,
		ResourceArchive:    srv.URL + "/resource.tar.gz",
		ActivityURL:        srv.URL + "/activity",
		DisableGitCLI:      true,
		OnCoreUpdated:      func(context.Context) { coreRestarts.Add(1) },
		OnResourcesUpdated: func() { resCallbacks.Add(1) },
	})

	// Dry run returns plan without mutating disk.
	dry, err := svc.UpdateCoreAction(context.Background(), "beta", true)
	if err != nil || !dry.DryRun {
		t.Fatalf("dry run = %+v, %v", dry, err)
	}

	// Real stable update also syncs latest MaaResource on top of the Core release snapshot.
	res, err := svc.UpdateCore(context.Background(), "stable")
	if err != nil {
		t.Fatalf("UpdateCore(stable): %v", err)
	}
	if res.Runtime.Core != "v6.23.5" || res.Channel == nil || *res.Channel != "Stable" {
		t.Fatalf("unexpected UpdateCore result: %+v", res)
	}
	if ri, ok := res.Runtime.Resource.(MaaResourceInfo); !ok || ri.LastUpdated == nil || *ri.LastUpdated != "2026-12-29 12:00:00" {
		t.Fatalf("expected UpdateCore to sync latest resource, got %+v", res.Runtime.Resource)
	}
	if coreRestarts.Load() != 1 || resCallbacks.Load() != 1 {
		t.Fatalf("expected callbacks called once, got core=%d res=%d", coreRestarts.Load(), resCallbacks.Load())
	}

	// Switch to beta channel.
	betaRes, err := svc.UpdateCore(context.Background(), "beta")
	if err != nil {
		t.Fatalf("UpdateCore(beta): %v", err)
	}
	if betaRes.Runtime.Core != "v6.24.0-beta.1" || betaRes.Channel == nil || *betaRes.Channel != "Beta" {
		t.Fatalf("unexpected beta result: %+v", betaRes)
	}

	// Hot update resources via archive fallback.
	hot, err := svc.HotUpdateResources(context.Background())
	if err != nil {
		t.Fatalf("HotUpdateResources: %v", err)
	}
	if hot.Resource.Status != ResourceStatusCurrent || hot.Resource.LastUpdated == nil || *hot.Resource.LastUpdated != "2026-12-29 12:00:00" {
		t.Fatalf("unexpected resource info: %+v", hot.Resource)
	}

	// GetVersion reflects installed Core & Resource.
	ver, err := svc.GetVersion(context.Background())
	if err != nil || ver.Core != "v6.24.0-beta.1" || ver.Resource == nil {
		t.Fatalf("GetVersion = %+v, %v", ver, err)
	}
}

func TestBuildResourceInfoStaleAndUnknown(t *testing.T) {
	now := time.Date(2026, 12, 29, 0, 0, 0, 0, time.UTC)
	stale := BuildResourceInfo(map[string]any{"last_updated": "2026-12-01 00:00:00"}, &now, now)
	if stale.Status != ResourceStatusStale || stale.AgeDays == nil || *stale.AgeDays != 28 {
		t.Fatalf("stale = %+v", stale)
	}
	unknown := BuildResourceInfo(map[string]any{}, nil, now)
	if unknown.Status != ResourceStatusUnknown {
		t.Fatalf("unknown = %+v", unknown)
	}
}

func TestUpdateCoreRejectsOverlapAndSupportsCancel(t *testing.T) {
	blockCh := make(chan struct{})
	startedCh := make(chan struct{}, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case startedCh <- struct{}{}:
		default:
		}
		select {
		case <-blockCh:
		case <-r.Context().Done():
			return
		}
		http.Error(w, "blocked", http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	dataDir := t.TempDir()
	svc := NewWithOptions(Options{
		Paths:         config.Paths{DataDir: dataDir, CacheDir: filepath.Join(dataDir, "cache")},
		Installer:     maaupdate.NewInstaller(srv.Client()),
		GOOS:          "darwin",
		GOARCH:        "arm64",
		GitHubAPIBase: srv.URL,
	})

	errCh := make(chan error, 1)
	go func() {
		_, err := svc.UpdateCore(context.Background(), "stable")
		errCh <- err
	}()

	<-startedCh
	if !svc.GetUpdateProgress().Active {
		t.Fatalf("expected active update progress while UpdateCore is running")
	}

	// Overlapping UpdateCore and HotUpdateResources must be rejected cleanly with 409.
	if _, err := svc.UpdateCore(context.Background(), "stable"); err == nil || !strings.Contains(err.Error(), "已有更新任务正在进行") {
		t.Fatalf("expected busy error on overlapping UpdateCore, got %v", err)
	}
	if _, err := svc.HotUpdateResources(context.Background()); err == nil || !strings.Contains(err.Error(), "已有更新任务正在进行") {
		t.Fatalf("expected busy error on overlapping HotUpdateResources, got %v", err)
	}

	// CancelUpdate aborts the in-flight UpdateCore and clears active state.
	if !svc.CancelUpdate() {
		t.Fatalf("expected CancelUpdate() to return true")
	}
	err := <-errCh
	if err == nil || !strings.Contains(err.Error(), "已取消") {
		t.Fatalf("expected canceled error, got %v", err)
	}
	if svc.GetUpdateProgress().Active {
		t.Fatalf("expected progress Active=false after cancel")
	}
	close(blockCh)
}

func TestEnsureBundledCoreInstallsOfflineArchive(t *testing.T) {
	resRoot := t.TempDir()
	bundleDir := filepath.Join(resRoot, "maa")
	if err := os.MkdirAll(bundleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	zipData := testZipArchive(t, map[string]string{
		"MaaCore.dll":           "fake-win-dll",
		"resource/version.json": `{"last_updated":"2026-12-30 10:00:00"}`,
	})
	if err := os.WriteFile(filepath.Join(bundleDir, "maa-bundle.zip"), zipData, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bundleDir, "maa-bundle.json"), []byte(`{"version":"v6.23.5","channel":"Stable","asset":"MAA-v6.23.5-win-x64.zip"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	dataDir := t.TempDir()
	coreReloaded, resReloaded := false, false
	svc := NewWithOptions(Options{
		Paths:              config.Paths{DataDir: dataDir, CacheDir: filepath.Join(dataDir, "cache")},
		GOOS:               "windows",
		GOARCH:             "amd64",
		OnCoreUpdated:      func(context.Context) { coreReloaded = true },
		OnResourcesUpdated: func() { resReloaded = true },
	})

	installed, err := svc.EnsureBundledCore(context.Background(), resRoot)
	if err != nil {
		t.Fatalf("EnsureBundledCore failed: %v", err)
	}
	if !installed || !coreReloaded || !resReloaded {
		t.Fatalf("expected installed=true coreReloaded=true resReloaded=true, got %v/%v/%v", installed, coreReloaded, resReloaded)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "maa", "core", "MaaCore.dll")); err != nil {
		t.Fatalf("expected MaaCore.dll installed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "maa", "resource", "version.json")); err != nil {
		t.Fatalf("expected resource/version.json installed: %v", err)
	}
	ver, err := svc.GetVersion(context.Background())
	if err != nil || ver.Core != "v6.23.5" {
		t.Fatalf("GetVersion = %+v, err=%v; want v6.23.5", ver, err)
	}

	// Second call is a fast no-op once installed.
	installedAgain, err := svc.EnsureBundledCore(context.Background(), resRoot)
	if err != nil || installedAgain {
		t.Fatalf("second EnsureBundledCore = (%v, %v), want (false, nil)", installedAgain, err)
	}
}
