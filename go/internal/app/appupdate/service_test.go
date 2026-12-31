package appupdate

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestServiceCheckDetectsUpdateAndCaches(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(w).Encode(githubRelease{
			TagName:     "v1.2.0",
			Name:        "La Pluma v1.2.0",
			HTMLURL:     "https://github.com/mps233/La-pluma/releases/tag/v1.2.0",
			Body:        "- 新增侧栏更新检查\n- 修复若干体验问题",
			PublishedAt: "2026-12-22T00:00:00Z",
			Assets: []githubAsset{
				{Name: "LaPluma-iOS-1.2.0.ipa", Size: 100, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.2.0/LaPluma-iOS-1.2.0.ipa"},
				{Name: "La-Pluma-1.2.0-macOS-arm64.zip", Size: 200, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.2.0/La-Pluma-1.2.0-macOS-arm64.zip"},
				{Name: "La-Pluma-1.2.0-macOS-arm64.dmg", Size: 300, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.2.0/La-Pluma-1.2.0-macOS-arm64.dmg"},
				{Name: "SHA256SUMS.txt", Size: 50, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.2.0/SHA256SUMS.txt"},
			},
		})
	}))
	defer srv.Close()

	now := time.Date(2026, 12, 22, 2, 0, 0, 0, time.UTC)
	svc := New(Options{
		CurrentVersion: func() string { return "1.1.2" },
		Endpoint:       srv.URL,
		HTTPClient:     srv.Client(),
		CacheTTL:       30 * time.Minute,
		Now:            func() time.Time { return now },
		GOOS:           "darwin",
		GOARCH:         "arm64",
	})

	status := svc.Check(context.Background(), false)
	if !status.HasUpdate {
		t.Fatalf("expected HasUpdate=true, got %+v", status)
	}
	if status.LatestVersion != "1.2.0" || status.CurrentVersion != "1.1.2" {
		t.Fatalf("unexpected versions: %+v", status)
	}
	if status.AssetName != "La-Pluma-1.2.0-macOS-arm64.dmg" || !status.CanAutoInstall {
		t.Fatalf("expected macOS arm64 dmg asset, got %+v", status)
	}
	if status.InstallAssetName != "La-Pluma-1.2.0-macOS-arm64.zip" || status.InstallAssetSize != 200 {
		t.Fatalf("expected macOS arm64 zip auto-install asset, got %+v", status)
	}
	if status.ChecksumsURL == "" {
		t.Fatalf("expected ChecksumsURL to be populated")
	}

	// Cached call should not hit HTTP server again.
	now = now.Add(5 * time.Minute)
	_ = svc.Check(context.Background(), false)
	if hits.Load() != 1 {
		t.Fatalf("expected 1 cached request, got %d", hits.Load())
	}

	// Forced check should bypass cache.
	_ = svc.Check(context.Background(), true)
	if hits.Load() != 2 {
		t.Fatalf("expected 2 requests after force=true, got %d", hits.Load())
	}
}

func TestServiceCheckHandlesRateLimitGracefully(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	defer srv.Close()

	svc := New(Options{
		CurrentVersion: func() string { return "1.1.2" },
		Endpoint:       srv.URL,
		HTTPClient:     srv.Client(),
	})
	status := svc.Check(context.Background(), false)
	if status.CurrentVersion != "1.1.2" || status.HasUpdate || status.CheckError == "" {
		t.Fatalf("unexpected rate-limit fallback status: %+v", status)
	}
}

type fakeSelfUpdater struct {
	canInstall  bool
	active      bool
	startedURL  string
	startedName string
}

func (f *fakeSelfUpdater) CanInstall() bool { return f.canInstall }
func (f *fakeSelfUpdater) StartInstall(url, name, _ string) error {
	f.active = true
	f.startedURL = url
	f.startedName = name
	return nil
}
func (f *fakeSelfUpdater) Progress() InstallProgress {
	if f.active {
		return InstallProgress{Active: true, Phase: "downloading", Percent: 10}
	}
	return InstallProgress{Phase: "idle"}
}

func TestServiceRemoteInstallUsesZipAsset(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(githubRelease{
			TagName: "v1.2.0",
			Assets: []githubAsset{
				{Name: "La-Pluma-1.2.0-macOS-arm64.zip", Size: 200, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.2.0/La-Pluma-1.2.0-macOS-arm64.zip"},
				{Name: "La-Pluma-1.2.0-macOS-arm64.dmg", Size: 300, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.2.0/La-Pluma-1.2.0-macOS-arm64.dmg"},
			},
		})
	}))
	defer srv.Close()

	svc := New(Options{
		CurrentVersion: func() string { return "1.1.5" },
		Endpoint:       srv.URL,
		HTTPClient:     srv.Client(),
		GOOS:           "darwin",
		GOARCH:         "arm64",
	})
	if st := svc.Check(context.Background(), false); st.CanRemoteInstall {
		t.Fatal("expected CanRemoteInstall=false without registered updater")
	}

	updater := &fakeSelfUpdater{canInstall: true}
	svc.SetSelfUpdater(updater)
	if st := svc.Check(context.Background(), false); !st.CanRemoteInstall {
		t.Fatal("expected CanRemoteInstall=true with registered updater")
	}
	_, prog, err := svc.StartRemoteInstall(context.Background())
	if err != nil {
		t.Fatalf("StartRemoteInstall failed: %v", err)
	}
	if !prog.Active || updater.startedName != "La-Pluma-1.2.0-macOS-arm64.zip" {
		t.Fatalf("unexpected remote install state: prog=%+v updater=%+v", prog, updater)
	}
}

func TestServiceCheckEnablesWindowsAutoInstallAndChecksums(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(githubRelease{
			TagName: "v1.3.9",
			Assets: []githubAsset{
				{Name: "La-Pluma-1.3.9-Windows-amd64-Setup.exe", Size: 28000000, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.3.9/La-Pluma-1.3.9-Windows-amd64-Setup.exe"},
				{Name: "La-Pluma-1.3.9-Windows-amd64.zip", Size: 49000000, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.3.9/La-Pluma-1.3.9-Windows-amd64.zip"},
				{Name: "SHA256SUMS.txt", Size: 100, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.3.9/SHA256SUMS.txt"},
				{Name: "SHA256SUMS-Windows.txt", Size: 120, BrowserDownloadURL: "https://github.com/mps233/La-pluma/releases/download/v1.3.9/SHA256SUMS-Windows.txt"},
			},
		})
	}))
	defer srv.Close()

	svc := New(Options{
		CurrentVersion: func() string { return "1.3.8" },
		Endpoint:       srv.URL,
		HTTPClient:     srv.Client(),
		GOOS:           "windows",
		GOARCH:         "amd64",
	})
	status := svc.Check(context.Background(), false)
	if !status.HasUpdate || !status.CanAutoInstall {
		t.Fatalf("expected Windows HasUpdate & CanAutoInstall, got %+v", status)
	}
	if status.InstallAssetName != "La-Pluma-1.3.9-Windows-amd64-Setup.exe" {
		t.Fatalf("expected Windows Setup.exe auto-install asset, got %q", status.InstallAssetName)
	}
	if status.ChecksumsURL != "https://github.com/mps233/La-pluma/releases/download/v1.3.9/SHA256SUMS-Windows.txt" {
		t.Fatalf("expected SHA256SUMS-Windows.txt, got %q", status.ChecksumsURL)
	}
}
