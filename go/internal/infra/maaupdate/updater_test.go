package maaupdate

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
	"testing"
)

func buildTestZip(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func buildTestTarGz(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, content := range files {
		hdr := &tar.Header{
			Name: name,
			Mode: 0o644,
			Size: int64(len(content)),
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(content)); err != nil {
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

func TestAssetName(t *testing.T) {
	cases := []struct {
		os, arch, want string
	}{
		{"darwin", "arm64", "MAA-v6.23.5-macos-runtime-universal.zip"},
		{"darwin", "amd64", "MAA-v6.23.5-macos-runtime-universal.zip"},
		{"linux", "amd64", "MAA-v6.23.5-linux-x86_64.tar.gz"},
		{"linux", "arm64", "MAA-v6.23.5-linux-aarch64.tar.gz"},
		{"windows", "amd64", "MAA-v6.23.5-win-x64.zip"},
		{"windows", "arm64", "MAA-v6.23.5-win-arm64.zip"},
	}
	for _, tc := range cases {
		got, err := AssetName("v6.23.5", tc.os, tc.arch)
		if err != nil || got != tc.want {
			t.Fatalf("AssetName(%s/%s) = %q, %v; want %q", tc.os, tc.arch, got, err, tc.want)
		}
	}
}

func TestInstallOrUpdateCoreStableAndBeta(t *testing.T) {
	macZip := buildTestZip(t, map[string]string{
		"libMaaCore.dylib":      "fake-dylib",
		"resource/version.json": `{"last_updated":"2026-12-28 12:00:00"}`,
	})
	betaZip := buildTestZip(t, map[string]string{
		"libMaaCore.dylib":      "fake-beta-dylib",
		"resource/version.json": `{"last_updated":"2026-12-29 12:00:00"}`,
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
						{"name": "MAA-v6.23.5-macos-runtime-universal.zip", "browser_download_url": srv.URL + "/stable.zip", "size": len(macZip)},
					},
				},
			})
		case "/stable.zip":
			_, _ = w.Write(macZip)
		case "/beta.zip":
			_, _ = w.Write(betaZip)
		case "/activity":
			w.Header().Set("ETag", `"etag-1"`)
			_, _ = w.Write([]byte(`{"sideStoryStage":{}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	tmp := t.TempDir()
	coreDir := filepath.Join(tmp, "maa", "core")
	resDir := filepath.Join(tmp, "maa", "resource")
	cacheDir := filepath.Join(tmp, "cache")

	inst := NewInstaller(srv.Client())
	var phases []string
	res, err := inst.InstallOrUpdateCore(context.Background(), CoreUpdateOptions{
		CoreDir:       coreDir,
		ResourceDir:   resDir,
		CacheDir:      cacheDir,
		Channel:       "stable",
		GOOS:          "darwin",
		GOARCH:        "arm64",
		GitHubAPIBase: srv.URL,
		ActivityURL:   srv.URL + "/activity",
		OnProgress:    func(p Progress) { phases = append(phases, p.Phase) },
	})
	if err != nil {
		t.Fatalf("InstallOrUpdateCore(stable): %v", err)
	}
	if res.Version != "v6.23.5" || !res.ResourceUpdated {
		t.Fatalf("unexpected stable result: %+v", res)
	}
	if meta, ok := ReadCoreMeta(coreDir); !ok || meta.Version != "v6.23.5" {
		t.Fatalf("ReadCoreMeta = %+v, %v", meta, ok)
	}
	if _, err := os.Stat(filepath.Join(resDir, "version.json")); err != nil {
		t.Fatalf("resource/version.json missing: %v", err)
	}
	if _, err := os.Stat(filepath.Join(cacheDir, "StageActivityV2.json")); err != nil {
		t.Fatalf("StageActivityV2.json missing: %v", err)
	}
	if len(phases) == 0 {
		t.Fatal("expected progress callbacks")
	}

	betaRes, err := inst.InstallOrUpdateCore(context.Background(), CoreUpdateOptions{
		CoreDir:       coreDir,
		ResourceDir:   resDir,
		Channel:       "beta",
		GOOS:          "darwin",
		GOARCH:        "arm64",
		GitHubAPIBase: srv.URL,
	})
	if err != nil {
		t.Fatalf("InstallOrUpdateCore(beta): %v", err)
	}
	if betaRes.Version != "v6.24.0-beta.1" {
		t.Fatalf("expected beta tag v6.24.0-beta.1, got %+v", betaRes)
	}
}

func TestUpdateResourcesMirrorChyanAndArchiveFallback(t *testing.T) {
	tarBytes := buildTestTarGz(t, map[string]string{
		"MaaResource-main/resource/version.json": `{"last_updated":"2026-12-29 00:00:00"}`,
	})
	mcZip := buildTestZip(t, map[string]string{
		"resource/version.json": `{"last_updated":"2026-12-29 08:00:00"}`,
	})

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/resources/MAA/latest"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"msg":  "ok",
				"data": map[string]any{
					"version_name": "v2026.12.29",
					"url":          srv.URL + "/mc.zip",
					"file_size":    len(mcZip),
				},
			})
		case r.URL.Path == "/mc.zip":
			_, _ = w.Write(mcZip)
		case r.URL.Path == "/archive.tar.gz":
			_, _ = w.Write(tarBytes)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	tmp := t.TempDir()
	resDir := filepath.Join(tmp, "resource")
	cacheDir := filepath.Join(tmp, "cache")
	inst := NewInstaller(srv.Client())

	// Archive fallback (with git CLI disabled).
	archRes, err := inst.UpdateResources(context.Background(), ResourceUpdateOptions{
		ResourceDir:     resDir,
		CacheDir:        cacheDir,
		SourceType:      "git",
		ResourceArchive: srv.URL + "/archive.tar.gz",
		DisableGitCLI:   true,
	})
	if err != nil || archRes.Source != "archive" {
		t.Fatalf("archive update failed: res=%+v err=%v", archRes, err)
	}

	// MirrorChyan update + interval throttle check.
	mcRes, err := inst.UpdateResources(context.Background(), ResourceUpdateOptions{
		ResourceDir:     resDir,
		CacheDir:        cacheDir,
		SourceType:      "mirrorchyan",
		CDK:             "test-cdk-1234",
		CheckInterval:   600,
		Force:           true,
		MirrorChyanBase: srv.URL,
	})
	if err != nil || mcRes.Source != "mirrorchyan" || mcRes.Version != "v2026.12.29" {
		t.Fatalf("mirrorchyan update failed: res=%+v err=%v", mcRes, err)
	}

	skipped, err := inst.UpdateResources(context.Background(), ResourceUpdateOptions{
		ResourceDir:     resDir,
		CacheDir:        cacheDir,
		SourceType:      "mirrorchyan",
		CDK:             "test-cdk-1234",
		CheckInterval:   600,
		Force:           false,
		MirrorChyanBase: srv.URL,
	})
	if err != nil || !skipped.Skipped {
		t.Fatalf("expected throttled skip, got res=%+v err=%v", skipped, err)
	}
}

func TestExtractZipRejectsPathTraversal(t *testing.T) {
	evilZip := buildTestZip(t, map[string]string{
		"../../escape.txt": "nope",
	})
	tmp := t.TempDir()
	zipPath := filepath.Join(tmp, "evil.zip")
	if err := os.WriteFile(zipPath, evilZip, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := extractZip(zipPath, filepath.Join(tmp, "out")); err == nil {
		t.Fatal("expected zip-slip traversal error")
	}
}

func TestRefreshStageActivityETag(t *testing.T) {
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.Header.Get("If-None-Match") == `"v1"` {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", `"v1"`)
		_, _ = w.Write([]byte(`{"sideStoryStage":{"Official":[]}}`))
	}))
	defer srv.Close()

	cacheDir := t.TempDir()
	inst := NewInstaller(srv.Client())
	updated, err := inst.RefreshStageActivity(context.Background(), cacheDir, srv.URL)
	if err != nil || !updated {
		t.Fatalf("first refresh = %v, %v; want true", updated, err)
	}
	updated, err = inst.RefreshStageActivity(context.Background(), cacheDir, srv.URL)
	if err != nil || updated {
		t.Fatalf("second refresh = %v, %v; want false (304)", updated, err)
	}
	if hits != 2 {
		t.Fatalf("expected 2 requests, got %d", hits)
	}
}

func TestValidateURLAndGitBranchHardening(t *testing.T) {
	if err := validateHTTPURL("https://github.com/MaaAssistantArknights/MaaResource.git"); err != nil {
		t.Fatalf("valid https URL rejected: %v", err)
	}
	for _, bad := range []string{"file:///etc/passwd", "ext::sh -c id", "--upload-pack=evil", "ssh://git@example.com/repo"} {
		if err := validateHTTPURL(bad); err == nil {
			t.Fatalf("expected validateHTTPURL(%q) to fail", bad)
		}
	}
	for _, bad := range []string{"", "-main", "--upload-pack=evil", "main branch"} {
		if err := validateGitBranch(bad); err == nil {
			t.Fatalf("expected validateGitBranch(%q) to fail", bad)
		}
	}
	if err := validateGitBranch("main"); err != nil {
		t.Fatalf("valid branch rejected: %v", err)
	}

	// copyDirMerge must reject symlinks that escape dst.
	src := t.TempDir()
	dst := t.TempDir()
	if err := os.Symlink("/etc/passwd", filepath.Join(src, "evil-link")); err != nil {
		t.Fatal(err)
	}
	if err := copyDirMerge(src, dst); err == nil {
		t.Fatal("expected copyDirMerge to reject escaping symlink")
	}
}
