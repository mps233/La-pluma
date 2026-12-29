package logs

import (
	"path/filepath"
	"testing"
)

func TestPersistentLogsSurviveRestartAndFilterDebug(t *testing.T) {
	path := filepath.Join(t.TempDir(), "realtime-logs.json")
	svc := NewPersistent(50, path)

	svc.AppendLine("stdout", "Assistant::append_callback | TaskChainStart {\"taskchain\":\"Infrast\"}")
	svc.AppendLine("debug", "Assistant::append_callback | SubTaskStart {\"subtask\":\"Click\"}")
	svc.AppendLine("warn", "Assistant::append_callback | TaskChainStopped {\"taskchain\":\"Infrast\"}")
	svc.AppendLine("error", "Assistant::append_callback | TaskChainError {\"taskchain\":\"Fight\"}")

	if got := svc.Recent(10); len(got) != 4 {
		t.Fatalf("in-memory Recent() len = %d, want 4", len(got))
	}
	if err := svc.Close(); err != nil {
		t.Fatalf("Close(): %v", err)
	}

	reopened := NewPersistent(50, path)
	defer reopened.Close()
	restored := reopened.Recent(10)
	if len(restored) != 3 {
		t.Fatalf("restored len = %d (want 3 non-DEBUG entries): %+v", len(restored), restored)
	}
	if restored[0].Level != LevelInfo || restored[1].Level != LevelWarn || restored[2].Level != LevelError {
		t.Fatalf("restored levels = %v/%v/%v", restored[0].Level, restored[1].Level, restored[2].Level)
	}

	// Subsequent appends keep strictly increasing sequences past restored max.
	prevMax := restored[len(restored)-1].Sequence
	reopened.AppendLine("stdout", "after-restart")
	after := reopened.RecentAfter(10, prevMax)
	if len(after) != 1 || after[0].Sequence <= prevMax || after[0].Message != "after-restart" {
		t.Fatalf("RecentAfter after restart = %+v (prevMax=%d)", after, prevMax)
	}

	// Clear persists empty state so logs stay cleared across restarts.
	reopened.Clear()
	reopened2 := NewPersistent(50, path)
	defer reopened2.Close()
	if got := reopened2.Recent(10); len(got) != 0 {
		t.Fatalf("expected 0 entries after Clear+restart, got %+v", got)
	}
}
