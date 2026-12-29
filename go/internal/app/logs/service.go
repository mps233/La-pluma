package logs

import (
	"encoding/json"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

type Level string

const (
	LevelDebug Level = "DEBUG"
	LevelInfo  Level = "INFO"
	LevelWarn  Level = "WARN"
	LevelError Level = "ERROR"

	maxPersistedEntries  = 1000
	defaultFlushDebounce = 1500 * time.Millisecond
)

type Entry struct {
	Time        string `json:"time"`
	Level       Level  `json:"level"`
	Message     string `json:"message"`
	Service     string `json:"service,omitempty"`
	RunID       string `json:"runId,omitempty"`
	OperationID string `json:"operationId,omitempty"`
	Sequence    int64  `json:"sequence"`
}

type Service struct {
	mu          sync.Mutex
	persistMu   sync.Mutex
	max         int
	persistPath string
	entries     []Entry
	next        int64
	dirty       bool
	closed      bool
	flushTimer  *time.Timer
}

func New(max int) *Service {
	return NewPersistent(max, "")
}

func NewPersistent(max int, persistPath string) *Service {
	if max <= 0 {
		max = 5000
	}
	s := &Service{
		max:         max,
		persistPath: strings.TrimSpace(persistPath),
	}
	s.loadPersisted()
	return s
}

func (s *Service) loadPersisted() {
	if s.persistPath == "" {
		return
	}
	raw, err := os.ReadFile(s.persistPath)
	if err != nil || len(raw) == 0 {
		return
	}
	var loaded []Entry
	if err := json.Unmarshal(raw, &loaded); err != nil || len(loaded) == 0 {
		return
	}
	if len(loaded) > s.max {
		loaded = loaded[len(loaded)-s.max:]
	}
	var maxSeq int64
	for i := range loaded {
		if loaded[i].Sequence > maxSeq {
			maxSeq = loaded[i].Sequence
		}
	}
	for i := range loaded {
		if loaded[i].Sequence <= 0 {
			maxSeq++
			loaded[i].Sequence = maxSeq
		}
	}
	s.entries = loaded
	s.next = maxSeq
}

func (s *Service) schedulePersistLocked() {
	if s.persistPath == "" || s.closed {
		return
	}
	s.dirty = true
	if s.flushTimer != nil {
		return
	}
	s.flushTimer = time.AfterFunc(defaultFlushDebounce, func() {
		_ = s.Flush()
	})
}

func (s *Service) snapshotForPersistLocked() []Entry {
	limit := min(s.max, maxPersistedEntries)
	out := make([]Entry, 0, min(len(s.entries), limit))
	// Persist non-DEBUG entries so restart restores rich milestone logs without click noise.
	for _, entry := range s.entries {
		if entry.Level == LevelDebug {
			continue
		}
		out = append(out, entry)
	}
	if len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out
}

func (s *Service) Flush() error {
	if s.persistPath == "" {
		return nil
	}
	s.mu.Lock()
	if s.flushTimer != nil {
		s.flushTimer.Stop()
		s.flushTimer = nil
	}
	if !s.dirty {
		s.mu.Unlock()
		return nil
	}
	s.dirty = false
	snap := s.snapshotForPersistLocked()
	path := s.persistPath
	s.mu.Unlock()

	s.persistMu.Lock()
	defer s.persistMu.Unlock()
	return jsonstore.Write(path, snap, false)
}

func (s *Service) Close() error {
	s.mu.Lock()
	s.closed = true
	if s.flushTimer != nil {
		s.flushTimer.Stop()
		s.flushTimer = nil
	}
	shouldWrite := s.persistPath != "" && s.dirty
	s.dirty = false
	var snap []Entry
	if shouldWrite {
		snap = s.snapshotForPersistLocked()
	}
	path := s.persistPath
	s.mu.Unlock()
	if !shouldWrite {
		return nil
	}
	s.persistMu.Lock()
	defer s.persistMu.Unlock()
	return jsonstore.Write(path, snap, false)
}

func (s *Service) Append(level Level, service, message string) {
	s.AppendWithRun(level, service, message, "", "")
}

func (s *Service) AppendWithRun(level Level, service, message, runID, operationID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.next++
	if len(s.entries) >= s.max {
		copy(s.entries, s.entries[1:])
		s.entries[len(s.entries)-1] = Entry{}
		s.entries = s.entries[:len(s.entries)-1]
	}
	s.entries = append(s.entries, Entry{
		Time:        time.Now().UTC().Format(time.RFC3339),
		Level:       level,
		Message:     message,
		Service:     service,
		RunID:       runID,
		OperationID: operationID,
		Sequence:    s.next,
	})
	if level != LevelDebug {
		s.schedulePersistLocked()
	}
}

func (s *Service) AppendLine(stream, line string) {
	s.AppendLineWithRun(stream, line, "", "")
}

func (s *Service) AppendLineWithRun(stream, line, runID, operationID string) {
	level := LevelInfo
	switch strings.ToLower(strings.TrimSpace(stream)) {
	case "error":
		level = LevelError
	case "stderr", "warn", "warning":
		level = LevelWarn
	case "debug", "trace":
		level = LevelDebug
	}
	s.AppendWithRun(level, "MAA", line, runID, operationID)
}

func (s *Service) RecentAfter(lines int, afterSequence int64) []Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	filtered := make([]Entry, 0, len(s.entries))
	for _, entry := range s.entries {
		if entry.Sequence > afterSequence {
			filtered = append(filtered, entry)
		}
	}
	if lines <= 0 || lines > len(filtered) {
		lines = len(filtered)
	}
	start := len(filtered) - lines
	out := make([]Entry, lines)
	copy(out, filtered[start:])
	return out
}

func (s *Service) Recent(lines int) []Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	if lines <= 0 || lines > len(s.entries) {
		lines = len(s.entries)
	}
	start := len(s.entries) - lines
	out := make([]Entry, lines)
	copy(out, s.entries[start:])
	return out
}

func (s *Service) Clear() {
	s.mu.Lock()
	s.entries = nil
	s.dirty = false
	if s.flushTimer != nil {
		s.flushTimer.Stop()
		s.flushTimer = nil
	}
	path := s.persistPath
	s.mu.Unlock()
	if path != "" {
		s.persistMu.Lock()
		_ = jsonstore.Write(path, []Entry{}, false)
		s.persistMu.Unlock()
	}
}
