package desktophelper

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSeedDataDirCopiesMissingAndNewerFiles(t *testing.T) {
	root := t.TempDir()
	resDir := filepath.Join(root, "Resources")
	seedDir := filepath.Join(resDir, "seed")
	dataDir := filepath.Join(root, "data")
	if err := os.MkdirAll(seedDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(seedDir, "new.json"), []byte(`{"metadata":{"version":"1.0.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(seedDir, "upgraded.json"), []byte(`{"metadata":{"version":"2.0.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "upgraded.json"), []byte(`{"metadata":{"version":"1.0.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(seedDir, "older.json"), []byte(`{"metadata":{"version":"1.0.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "older.json"), []byte(`{"metadata":{"version":"2.0.0"}}`), 0o600); err != nil {
		t.Fatal(err)
	}

	SeedDataDir(resDir, dataDir)

	if _, err := os.Stat(filepath.Join(dataDir, "new.json")); err != nil {
		t.Fatalf("expected new.json to be seeded: %v", err)
	}
	upgraded, err := os.ReadFile(filepath.Join(dataDir, "upgraded.json"))
	if err != nil || string(upgraded) != `{"metadata":{"version":"2.0.0"}}` {
		t.Fatalf("expected upgraded.json to be updated, got %q err=%v", string(upgraded), err)
	}
	older, err := os.ReadFile(filepath.Join(dataDir, "older.json"))
	if err != nil || string(older) != `{"metadata":{"version":"2.0.0"}}` {
		t.Fatalf("expected older.json to keep newer local version, got %q err=%v", string(older), err)
	}
}

func TestSanitizeUpdateAssetNameAndAllowedHost(t *testing.T) {
	if _, err := SanitizeUpdateAssetName("../evil.sh"); err == nil {
		t.Fatal("expected shell script to be rejected")
	}
	got, err := SanitizeUpdateAssetName("La-Pluma-1.3.0-macOS-arm64.zip")
	if err != nil || got != "La-Pluma-1.3.0-macOS-arm64.zip" {
		t.Fatalf("unexpected sanitize result: got=%q err=%v", got, err)
	}
	if !isAllowedUpdateHost("github.com") || !isAllowedUpdateHost("objects.githubusercontent.com") {
		t.Fatal("expected GitHub release hosts to be allowed")
	}
	if isAllowedUpdateHost("evil.example.com") {
		t.Fatal("expected non-GitHub host to be rejected")
	}
}

func TestRotatingFileWriter(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs", "la-pluma.log")
	w, err := NewRotatingFileWriter(path, 16, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()

	for range 3 {
		if _, err := w.Write([]byte("0123456789abcdef\n")); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(path + ".1"); err != nil {
		t.Fatalf("expected rotated backup .1: %v", err)
	}
}

func TestResolveBundledADB(t *testing.T) {
	winRes := t.TempDir()
	winADB := filepath.Join(winRes, "adb", "adb.exe")
	if err := os.MkdirAll(filepath.Dir(winADB), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(winADB, []byte("exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := resolveBundledADBForOS(winRes, "windows"); got != winADB {
		t.Fatalf("windows bundled adb = %q, want %q", got, winADB)
	}

	macRes := t.TempDir()
	macADB := filepath.Join(macRes, "adb", "adb")
	if err := os.MkdirAll(filepath.Dir(macADB), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(macADB, []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := resolveBundledADBForOS(macRes, "darwin"); got != macADB {
		t.Fatalf("darwin bundled adb = %q, want %q", got, macADB)
	}
}

func TestMissingSeedFilesAndZeroByteRepair(t *testing.T) {
	root := t.TempDir()
	resDir := filepath.Join(root, "Resources")
	seedDir := filepath.Join(resDir, "seed")
	dataDir := filepath.Join(root, "data")
	if err := os.MkdirAll(seedDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		t.Fatal(err)
	}

	if missing := MissingSeedFiles(dataDir); len(missing) != len(RequiredSeedFiles) {
		t.Fatalf("expected all %d seed files missing, got %v", len(RequiredSeedFiles), missing)
	}
	for _, name := range RequiredSeedFiles {
		if err := os.WriteFile(filepath.Join(seedDir, name), []byte(`{"ok":true}`), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// Create a 0-byte corrupted file that SeedDataDir must overwrite.
	if err := os.WriteFile(filepath.Join(dataDir, "operator-mastery.json"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	SeedDataDir(resDir, dataDir)
	if missing := MissingSeedFiles(dataDir); len(missing) != 0 {
		t.Fatalf("expected zero missing seed files after SeedDataDir, got %v", missing)
	}
}
