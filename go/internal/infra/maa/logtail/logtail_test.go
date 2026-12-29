package logtail

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCheckpointAndIncrementalReads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "asst.log")
	if err := os.WriteFile(path, []byte("seed-line\n"), 0o600); err != nil {
		t.Fatalf("write seed: %v", err)
	}
	cp := Checkpoint(path)
	if cp == "" {
		t.Fatal("expected non-empty checkpoint")
	}

	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatalf("open append: %v", err)
	}
	if _, err := f.WriteString("0123456789abcdef"); err != nil {
		f.Close()
		t.Fatalf("append: %v", err)
	}
	f.Close()

	head, err := ReadHeadSince(path, cp, 6)
	if err != nil {
		t.Fatalf("ReadHeadSince: %v", err)
	}
	if head != "012345" {
		t.Fatalf("ReadHeadSince = %q, want %q", head, "012345")
	}

	tail, err := ReadTailSince(path, cp, 6)
	if err != nil {
		t.Fatalf("ReadTailSince: %v", err)
	}
	if tail != "abcdef" {
		t.Fatalf("ReadTailSince = %q, want %q", tail, "abcdef")
	}

	// Plain numeric checkpoints (used by legacy callers/tests) remain supported.
	tailPlain, err := ReadTailSince(path, "10", 6)
	if err != nil {
		t.Fatalf("ReadTailSince plain: %v", err)
	}
	if tailPlain != "abcdef" {
		t.Fatalf("ReadTailSince plain = %q, want %q", tailPlain, "abcdef")
	}
}

func TestReadTailCapsAtMaxBytes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "asst.log")
	if err := os.WriteFile(path, []byte("hello world"), 0o600); err != nil {
		t.Fatalf("write: %v", err)
	}
	got, err := ReadTail(path, 5)
	if err != nil {
		t.Fatalf("ReadTail: %v", err)
	}
	if string(got) != "world" {
		t.Fatalf("ReadTail = %q, want %q", string(got), "world")
	}
}

func TestReadHeadSinceHandlesInvalidOrTruncatedCheckpoint(t *testing.T) {
	path := filepath.Join(t.TempDir(), "asst.log")
	if err := os.WriteFile(path, []byte("short"), 0o600); err != nil {
		t.Fatalf("write: %v", err)
	}
	got, err := ReadHeadSince(path, path+"|100", 1024)
	if err != nil {
		t.Fatalf("ReadHeadSince truncated: %v", err)
	}
	if got != "" {
		t.Fatalf("expected empty string on truncated file, got %q", got)
	}
	gotInvalid, err := ReadHeadSince(path, "bad", 1024)
	if err != nil || gotInvalid != "" {
		t.Fatalf("expected empty result on invalid checkpoint, got %q, %v", gotInvalid, err)
	}
}

func TestReadMatchingLinesSinceStreamsPastHeadLimit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "asst.log")
	if err := os.WriteFile(path, []byte("old-callback Assistant::append_callback | ignored\n"), 0o600); err != nil {
		t.Fatalf("write seed: %v", err)
	}
	cp := Checkpoint(path)

	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatalf("open append: %v", err)
	}
	_, _ = f.WriteString("[TRC] Assistant::append_callback | first\n")
	noise := "[TRC] verbose match_templ noise line 0123456789abcdef0123456789abcdef\n"
	for range 2000 {
		_, _ = f.WriteString(noise)
	}
	_, _ = f.WriteString("[INF] Assistant::append_callback | tail-facility\n")
	f.Close()

	matched, err := ReadMatchingLinesSince(path, cp, "Assistant::append_callback | ", 1024*1024, 4096)
	if err != nil {
		t.Fatalf("ReadMatchingLinesSince: %v", err)
	}
	want := "[TRC] Assistant::append_callback | first\n[INF] Assistant::append_callback | tail-facility\n"
	if matched != want {
		t.Fatalf("matched = %q, want %q", matched, want)
	}
}
