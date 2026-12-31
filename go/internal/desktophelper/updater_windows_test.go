package desktophelper

import (
	"archive/zip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIsWindowsPEFile(t *testing.T) {
	dir := t.TempDir()
	valid := filepath.Join(dir, "setup.exe")
	payload := make([]byte, 128)
	payload[0], payload[1] = 'M', 'Z'
	if err := os.WriteFile(valid, payload, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := isWindowsPEFile(valid); err != nil {
		t.Fatalf("expected valid PE header, got %v", err)
	}

	invalid := filepath.Join(dir, "bad.exe")
	if err := os.WriteFile(invalid, []byte("not-a-pe-executable-file-at-all-0123456789012345678901234567890123456789"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := isWindowsPEFile(invalid); err == nil {
		t.Fatal("expected error for non-PE file")
	}
}

func TestExtractWindowsZipArchiveFindsNestedRootAndRejectsTraversal(t *testing.T) {
	dir := t.TempDir()
	goodZip := filepath.Join(dir, "good.zip")
	writeTestZip(t, goodZip, map[string]string{
		"La-Pluma-1.3.9-Windows-amd64/La Pluma.exe":     "MZfake",
		"La-Pluma-1.3.9-Windows-amd64/seed/stages.json": "{}",
	})
	extractDir := filepath.Join(dir, "out")
	root, err := extractWindowsZipArchive(goodZip, extractDir)
	if err != nil {
		t.Fatalf("extractWindowsZipArchive failed: %v", err)
	}
	if filepath.Base(root) != "La-Pluma-1.3.9-Windows-amd64" {
		t.Fatalf("unexpected staged root: %s", root)
	}
	if _, err := os.Stat(filepath.Join(root, "La Pluma.exe")); err != nil {
		t.Fatalf("expected La Pluma.exe in staged root: %v", err)
	}

	badZip := filepath.Join(dir, "bad.zip")
	writeTestZip(t, badZip, map[string]string{
		"../escape.exe": "evil",
	})
	if _, err := extractWindowsZipArchive(badZip, filepath.Join(dir, "out-bad")); err == nil {
		t.Fatal("expected zip-slip path traversal to be rejected")
	}
}

func TestBuildWindowsSelfUpdateScriptEscapesAndSupportsSilentNSIS(t *testing.T) {
	script := buildWindowsSelfUpdateScript(windowsSelfUpdatePlan{
		WaitPID:       1234,
		HelperPID:     1234,
		Mode:          "nsis",
		TargetExe:     `C:\Users\O'Connor\AppData\Local\Programs\La Pluma\La Pluma.exe`,
		TargetDir:     `C:\Users\O'Connor\AppData\Local\Programs\La Pluma`,
		InstallerPath: `C:\Temp\La-Pluma-1.3.9-Windows-amd64-Setup.exe`,
		WorkDir:       `C:\Temp\la-pluma-update-1`,
		LogFile:       `C:\Logs\self-update.log`,
	})
	if !strings.Contains(script, `'C:\Users\O''Connor\AppData\Local\Programs\La Pluma\La Pluma.exe'`) {
		t.Fatalf("expected single quotes to be escaped in script:\n%s", script)
	}
	if !strings.Contains(script, `"/S /D=" + $targetDir`) {
		t.Fatalf("expected silent NSIS /S /D= invocation in script")
	}
	if !strings.Contains(script, "Get-Process -Name 'adb'") {
		t.Fatalf("expected bundled adb cleanup before replace")
	}
	if !strings.Contains(script, `Start-Process -FilePath $launchExe -WorkingDirectory $launchDir`) {
		t.Fatalf("expected automatic relaunch after install")
	}
}

func writeTestZip(t *testing.T, dst string, files map[string]string) {
	t.Helper()
	f, err := os.Create(dst)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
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
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}
