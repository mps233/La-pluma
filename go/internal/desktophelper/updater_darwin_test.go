//go:build darwin

package desktophelper

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestResolveAppBundleFromExecutable(t *testing.T) {
	root := t.TempDir()
	appDir := filepath.Join(root, "La Pluma.app")
	exePath := filepath.Join(appDir, "Contents", "MacOS", "La Pluma")
	if err := os.MkdirAll(filepath.Dir(exePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(exePath, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	got, err := resolveAppBundleFromExecutable(exePath)
	if err != nil {
		t.Fatalf("resolveAppBundleFromExecutable failed: %v", err)
	}
	want, _ := filepath.EvalSymlinks(appDir)
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}

	if _, err := resolveAppBundleFromExecutable(filepath.Join(root, "la-pluma")); err == nil {
		t.Fatal("expected error for non-bundle binary")
	}

	if _, err := resolveAppBundleFromExecutable("/private/var/folders/xx/AppTranslocation/ABC/d/La Pluma.app/Contents/MacOS/La Pluma"); err == nil {
		t.Fatal("expected error for translocated app bundle")
	}
}

func TestExtractAppBundleDarwinFromZip(t *testing.T) {
	root := t.TempDir()
	srcApp := filepath.Join(root, "src", "La Pluma.app")
	if err := os.MkdirAll(filepath.Join(srcApp, "Contents", "MacOS"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(srcApp, "Contents", "Info.plist"), []byte("<plist/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(srcApp, "Contents", "MacOS", "La Pluma"), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	zipPath := filepath.Join(root, "La-Pluma-test.zip")
	if out, err := exec.Command("ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", srcApp, zipPath).CombinedOutput(); err != nil {
		t.Fatalf("ditto zip failed: %v: %s", err, out)
	}

	extractDir := filepath.Join(root, "out")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		t.Fatal(err)
	}
	extracted, err := extractAppBundleDarwin(zipPath, extractDir, "La Pluma.app")
	if err != nil {
		t.Fatalf("extractAppBundleDarwin failed: %v", err)
	}
	if filepath.Base(extracted) != "La Pluma.app" {
		t.Fatalf("unexpected bundle name: %q", extracted)
	}
	if _, err := os.Stat(filepath.Join(extracted, "Contents", "Info.plist")); err != nil {
		t.Fatal("expected Info.plist in extracted bundle")
	}
}
