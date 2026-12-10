package agentrun

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	storeVersion         = 1
	defaultRetention     = 24 * time.Hour
	defaultMaxTerminal   = 500
	idempotencyKeyRegexp = `^[A-Za-z0-9][A-Za-z0-9._~:-]{0,127}$`
)

var (
	idempotencyKeyPattern = regexp.MustCompile(idempotencyKeyRegexp)
	allActiveStatuses     = []agentrun.Status{agentrun.StatusAccepted, agentrun.StatusWaiting, agentrun.StatusRunning, agentrun.StatusStopping}
)

type idempotencyEntry struct {
	RunID            string
	InputFingerprint string
}

type Service struct {
	mu          sync.Mutex
	runs        map[string]*agentrun.Record
	idempotency map[string]idempotencyEntry
	sequence    int64
	terminalSeq int64
	filePath    string
	enabled     bool
	required    bool
	persistErr  error
	logger      *slog.Logger
	now         func() time.Time
	retention   time.Duration
	maxTerminal int
}

type Summary struct {
	InterruptedRuns int
}

type storeSnapshot struct {
	Version int                `json:"version"`
	SavedAt string             `json:"savedAt"`
	Runs    []*agentrun.Record `json:"runs"`
}

func New(filePath string, logger *slog.Logger) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	return &Service{
		runs: make(map[string]*agentrun.Record), idempotency: make(map[string]idempotencyEntry),
		filePath: filePath, required: true, logger: logger,
		now: func() time.Time { return time.Now().UTC() }, retention: defaultRetention, maxTerminal: defaultMaxTerminal,
	}
}

func (s *Service) FilePath() string { return s.filePath }
func (s *Service) Ready() bool      { s.mu.Lock(); defer s.mu.Unlock(); return s.enabled }

func (s *Service) Initialize() (Summary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.enabled, s.persistErr = false, nil

	raw, err := jsonstore.Read(s.filePath, map[string]any{"version": storeVersion, "runs": []any{}})
	if err != nil {
		s.persistErr = err
		return Summary{}, apperrors.WithStatus("AGENT_RUN_PERSISTENCE_FAILED", "Agent run 存储读取失败", 503, true, map[string]any{"filePath": s.filePath})
	}
	var snapshot storeSnapshot
	data, err := json.Marshal(raw)
	if err == nil {
		err = json.Unmarshal(data, &snapshot)
	}
	if err != nil {
		s.persistErr = err
		return Summary{}, storeError("Agent run 存储格式无效", map[string]any{"reason": err.Error()})
	}
	records, seq, termSeq, interrupted, err := validateSnapshot(&snapshot, s.now())
	if err != nil {
		s.persistErr = err
		return Summary{}, err
	}
	s.runs = make(map[string]*agentrun.Record, len(records))
	s.idempotency = make(map[string]idempotencyEntry)
	for _, r := range records {
		s.runs[r.Run.RunID] = r
		if r.Run.IdempotencyKey != nil {
			s.idempotency[idempotencyKey(r.Run.OperationID, *r.Run.IdempotencyKey)] = idempotencyEntry{r.Run.RunID, r.Run.InputFingerprint}
		}
	}
	s.sequence, s.terminalSeq = seq, termSeq
	pruned := s.pruneLocked(s.now())
	s.enabled = true
	if err := s.persistLocked(); err != nil {
		s.enabled = false
		return Summary{}, err
	}
	s.logger.Info("agent run store restored", "file", s.filePath, "runs", len(s.runs), "interrupted", interrupted, "pruned", pruned)
	return Summary{InterruptedRuns: interrupted}, nil
}

func validateSnapshot(snap *storeSnapshot, now time.Time) ([]*agentrun.Record, int64, int64, int, error) {
	if snap == nil || snap.Version != storeVersion || snap.Runs == nil {
		var actual any
		if snap != nil {
			actual = snap.Version
		}
		return nil, 0, 0, 0, storeError("Agent run 存储版本或顶层格式无效", map[string]any{"expectedVersion": storeVersion, "actualVersion": actual})
	}
	seenRuns, seenSeq, seenTerm, seenIdem := map[string]bool{}, map[int64]bool{}, map[int64]bool{}, map[string]bool{}
	var seq, termSeq int64
	var interrupted int
	for i, rec := range snap.Runs {
		idx := map[string]any{"index": i}
		if rec == nil || rec.Run == nil {
			return nil, 0, 0, 0, storeError("Agent run 存储记录格式无效", idx)
		}
		run := rec.Run
		if run.RunID == "" || run.OperationID == "" || !run.Status.Valid() {
			return nil, 0, 0, 0, storeError("Agent run 存储记录缺少有效的身份或状态字段", map[string]any{"index": i, "runId": run.RunID})
		}
		if seenRuns[run.RunID] {
			return nil, 0, 0, 0, storeError("Agent run 存储包含重复 runId", map[string]any{"runId": run.RunID})
		}
		seenRuns[run.RunID] = true
		if rec.Sequence <= 0 || seenSeq[rec.Sequence] {
			return nil, 0, 0, 0, storeError("Agent run 存储中的 sequence 无效", idx)
		}
		seenSeq[rec.Sequence] = true
		if rec.Sequence > seq {
			seq = rec.Sequence
		}
		if run.IdempotencyKey != nil {
			if !idempotencyKeyPattern.MatchString(*run.IdempotencyKey) {
				return nil, 0, 0, 0, storeError("Agent run 存储中的幂等键无效", idx)
			}
			if run.InputFingerprint == "" {
				return nil, 0, 0, 0, storeError("Agent run 存储缺少请求指纹", idx)
			}
			key := idempotencyKey(run.OperationID, *run.IdempotencyKey)
			if seenIdem[key] {
				return nil, 0, 0, 0, storeError("Agent run 存储包含重复幂等键", idx)
			}
			seenIdem[key] = true
		}
		created, err := time.Parse(time.RFC3339, run.CreatedAt)
		if err != nil {
			return nil, 0, 0, 0, storeError("Agent run 存储中的 createdAt 无效", idx)
		}
		if _, err := time.Parse(time.RFC3339, run.UpdatedAt); err != nil {
			return nil, 0, 0, 0, storeError("Agent run 存储中的 updatedAt 无效", idx)
		}
		if rec.CreatedAtMS <= 0 {
			rec.CreatedAtMS = created.UnixMilli()
		}
		if run.StartedAt != nil {
			started, err := time.Parse(time.RFC3339, *run.StartedAt)
			if err != nil {
				return nil, 0, 0, 0, storeError("Agent run 存储中的 startedAt 无效", idx)
			}
			if rec.StartedAtMS == nil {
				ms := started.UnixMilli()
				rec.StartedAtMS = &ms
			}
		}
		if rec.TerminalSequence != nil {
			if *rec.TerminalSequence <= 0 || seenTerm[*rec.TerminalSequence] {
				return nil, 0, 0, 0, storeError("Agent run 存储包含无效的 terminalSequence", idx)
			}
			seenTerm[*rec.TerminalSequence] = true
			if *rec.TerminalSequence > termSeq {
				termSeq = *rec.TerminalSequence
			}
		}
		if run.Status.Terminal() {
			if run.FinishedAt == nil {
				return nil, 0, 0, 0, storeError("Agent run 终态记录缺少 finishedAt", idx)
			}
			finished, err := time.Parse(time.RFC3339, *run.FinishedAt)
			if err != nil {
				return nil, 0, 0, 0, storeError("Agent run 终态记录的 finishedAt 无效", idx)
			}
			if rec.FinishedAtMS == nil {
				ms := finished.UnixMilli()
				rec.FinishedAtMS = &ms
			}
			if *rec.FinishedAtMS < 0 {
				return nil, 0, 0, 0, storeError("Agent run 终态记录缺少 finishedAtMs", idx)
			}
			if rec.TerminalSequence == nil {
				return nil, 0, 0, 0, storeError("Agent run 终态记录缺少 terminalSequence", idx)
			}
			if (run.Status == agentrun.StatusFailed || run.Status == agentrun.StatusInterrupted) && run.Error == nil {
				return nil, 0, 0, 0, storeError("Agent run 失败终态缺少错误信息", idx)
			}
			continue
		}
		if run.FinishedAt != nil {
			return nil, 0, 0, 0, storeError("Agent run 活跃记录不能包含 finishedAt", idx)
		}
		if rec.TerminalSequence != nil {
			return nil, 0, 0, 0, storeError("Agent run 活跃记录不能包含 terminalSequence", idx)
		}
		prev, nowStr, nowMS := run.Status, timefmt.FormatMillis(now), now.UnixMilli()
		run.Status, run.UpdatedAt, run.FinishedAt = agentrun.StatusInterrupted, nowStr, &nowStr
		dur := calcDuration(rec, nowMS)
		run.DurationMS = &dur
		run.Error = &agentrun.Failure{
			Code: "AGENT_RUN_INTERRUPTED", Message: "服务重启时该执行尚未结束，已标记为中断且不会自动续跑",
			StatusCode: 503, Details: map[string]any{"reason": "server_restart", "previousState": string(prev)},
		}
		rec.FinishedAtMS = &nowMS
		termSeq++
		ts := termSeq
		rec.TerminalSequence = &ts
		interrupted++
	}
	return snap.Runs, seq, termSeq, interrupted, nil
}

func calcDuration(rec *agentrun.Record, nowMS int64) int64 {
	startMS := rec.CreatedAtMS
	if rec.StartedAtMS != nil {
		startMS = *rec.StartedAtMS
	}
	if d := nowMS - startMS; d > 0 {
		return d
	}
	return 0
}

func (s *Service) begin(input Request) (agentrun.DTO, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.required && !s.enabled {
		return agentrun.DTO{}, false, agentRunPersistenceError(s.filePath, s.persistErr)
	}
	opID := strings.TrimSpace(input.OperationID)
	if opID == "" {
		return agentrun.DTO{}, false, apperrors.Validation("AGENT_OPERATION_ID_INVALID", "operationId 不能为空", map[string]any{"operationId": input.OperationID})
	}
	var key *string
	if input.IdempotencyKey != nil {
		if !idempotencyKeyPattern.MatchString(*input.IdempotencyKey) {
			return agentrun.DTO{}, false, apperrors.Validation("AGENT_IDEMPOTENCY_KEY_INVALID", "idempotencyKey 格式不合法", map[string]any{"idempotencyKey": *input.IdempotencyKey, "pattern": idempotencyKeyRegexp})
		}
		cp := *input.IdempotencyKey
		key = &cp
	}
	normInput, err := normalizeJSON(input.Input, "input")
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	metaVal := input.Metadata
	if metaVal == nil {
		metaVal = map[string]any{}
	}
	metadata, err := normalizeJSON(metaVal, "metadata")
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	trigger, err := normalizeOptionalJSON(input.Trigger, "trigger")
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	progress, err := normalizeOptionalJSON(input.Progress, "progress")
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	taskResults, err := normalizeTaskResults(input.TaskResults)
	if err != nil {
		return agentrun.DTO{}, false, err
	}
	stable, err := jsonstore.StableJSON(normInput)
	if err != nil {
		return agentrun.DTO{}, false, apperrors.Validation("AGENT_RUN_JSON_INVALID", "input 必须是可序列化的 JSON", map[string]any{"field": "input"})
	}
	sum := sha256.Sum256([]byte(stable))
	fp := hex.EncodeToString(sum[:])

	if key != nil {
		ik := idempotencyKey(opID, *key)
		if existing, ok := s.idempotency[ik]; ok {
			if rec, ok := s.runs[existing.RunID]; ok {
				if existing.InputFingerprint == fp {
					return rec.Run.ToDTO(), true, nil
				}
				return agentrun.DTO{}, false, apperrors.WithStatus("AGENT_IDEMPOTENCY_KEY_REUSED", "同一 operation 的幂等键不能用于不同输入", 409, false, map[string]any{
					"operationId": opID, "idempotencyKey": *key, "runId": existing.RunID,
					"existingFingerprint": existing.InputFingerprint, "inputFingerprint": fp,
				})
			}
			delete(s.idempotency, ik)
		}
	}
	runID, err := newUUID()
	if err != nil {
		return agentrun.DTO{}, false, apperrors.New("AGENT_RUN_CREATE_FAILED", "无法创建 run")
	}
	now := s.now()
	createdAt := timefmt.FormatMillis(now)
	run := &agentrun.Run{
		RunID: runID, OperationID: opID, IdempotencyKey: key, InputFingerprint: fp,
		Input: normInput, Metadata: metadata, Trigger: trigger, Progress: progress, TaskResults: taskResults,
		Status: agentrun.StatusAccepted, CreatedAt: createdAt, UpdatedAt: createdAt,
	}
	s.sequence++
	s.runs[runID] = &agentrun.Record{Run: run, Sequence: s.sequence, CreatedAtMS: now.UnixMilli()}
	if key != nil {
		s.idempotency[idempotencyKey(opID, *key)] = idempotencyEntry{runID, fp}
	}
	s.pruneLocked(now)
	if err := s.persistLocked(); err != nil {
		s.removeLocked(runID)
		return agentrun.DTO{}, false, err
	}
	return run.ToDTO(), false, nil
}

func (s *Service) markWaiting(runID string) (agentrun.DTO, error) {
	return s.transition(runID, agentrun.StatusWaiting, []agentrun.Status{agentrun.StatusRunning}, nil)
}

func (s *Service) startForExecution(runID string) (agentrun.DTO, error) {
	return s.transition(runID, agentrun.StatusRunning, []agentrun.Status{agentrun.StatusAccepted, agentrun.StatusWaiting, agentrun.StatusRunning}, nil)
}

func (s *Service) markStopping(runID string) (agentrun.DTO, error) {
	return s.transition(runID, agentrun.StatusStopping, []agentrun.Status{agentrun.StatusAccepted, agentrun.StatusWaiting, agentrun.StatusRunning}, nil)
}

func (s *Service) setAcceptedResult(runID string, result any) (agentrun.DTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, err := s.requireRecordLocked(runID)
	if err != nil || rec.Run.Status.Terminal() {
		if err != nil {
			return agentrun.DTO{}, err
		}
		return rec.Run.ToDTO(), nil
	}
	norm, err := normalizeJSON(result, "result")
	if err != nil {
		return agentrun.DTO{}, err
	}
	rec.Run.Result, rec.Run.UpdatedAt = norm, timefmt.FormatMillis(s.now())
	if err := s.persistLocked(); err != nil {
		return agentrun.DTO{}, err
	}
	return rec.Run.ToDTO(), nil
}

func (s *Service) complete(runID string, result any) (agentrun.DTO, error) {
	norm, err := normalizeJSON(result, "result")
	if err != nil {
		return agentrun.DTO{}, err
	}
	return s.transition(runID, agentrun.StatusSucceeded, []agentrun.Status{agentrun.StatusAccepted, agentrun.StatusWaiting, agentrun.StatusRunning}, func(r *agentrun.Run) {
		r.Result, r.Error = norm, nil
	})
}

func (s *Service) fail(runID string, cause any) (agentrun.DTO, error) {
	f := NormalizeFailure(cause)
	return s.transition(runID, agentrun.StatusFailed, allActiveStatuses, func(r *agentrun.Run) { r.Result, r.Error = nil, f })
}

func (s *Service) interrupt(runID, reason string) (agentrun.DTO, error) {
	if reason == "" {
		reason = "server_shutdown"
	}
	return s.transition(runID, agentrun.StatusInterrupted, allActiveStatuses, func(r *agentrun.Run) {
		r.Result = nil
		r.Error = &agentrun.Failure{
			Code: "AGENT_RUN_INTERRUPTED", Message: "服务关闭时该执行尚未结束，将在下次启动时继续",
			StatusCode: 503, Details: map[string]any{"reason": reason}, Retryable: true,
		}
	})
}

func (s *Service) stop(runID string, result any) (agentrun.DTO, error) {
	norm, err := normalizeJSON(result, "result")
	if err != nil {
		return agentrun.DTO{}, err
	}
	return s.transition(runID, agentrun.StatusStopped, allActiveStatuses, func(r *agentrun.Run) { r.Result, r.Error = norm, nil })
}

func (s *Service) updateProgress(runID string, progress any, taskResults []any) (agentrun.DTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, err := s.requireRecordLocked(runID)
	if err != nil || rec.Run.Status.Terminal() {
		if err != nil {
			return agentrun.DTO{}, err
		}
		return rec.Run.ToDTO(), nil
	}
	norm, err := normalizeOptionalJSON(progress, "progress")
	if err != nil {
		return agentrun.DTO{}, err
	}
	rec.Run.Progress = norm
	if taskResults != nil {
		nr, err := normalizeTaskResults(taskResults)
		if err != nil {
			return agentrun.DTO{}, err
		}
		rec.Run.TaskResults = nr
	}
	rec.Run.UpdatedAt = timefmt.FormatMillis(s.now())
	if err := s.persistLocked(); err != nil {
		return agentrun.DTO{}, err
	}
	return rec.Run.ToDTO(), nil
}

func (s *Service) releaseIdempotency(runID string) (agentrun.DTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, err := s.requireRecordLocked(runID)
	if err != nil || rec.Run.IdempotencyKey == nil {
		if err != nil {
			return agentrun.DTO{}, err
		}
		return rec.Run.ToDTO(), nil
	}
	key := idempotencyKey(rec.Run.OperationID, *rec.Run.IdempotencyKey)
	if entry, ok := s.idempotency[key]; ok && entry.RunID == runID {
		delete(s.idempotency, key)
	}
	if err := s.persistLocked(); err != nil {
		return agentrun.DTO{}, err
	}
	return rec.Run.ToDTO(), nil
}

func (s *Service) Get(runID string) (agentrun.DTO, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if rec, ok := s.runs[runID]; ok {
		return rec.Run.ToDTO(), true
	}
	return agentrun.DTO{}, false
}

func (s *Service) Current() (agentrun.DTO, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var latest *agentrun.Record
	for _, rec := range s.runs {
		if rec.Run.Status.Active() && (latest == nil || rec.Sequence > latest.Sequence) {
			latest = rec
		}
	}
	if latest == nil {
		return agentrun.DTO{}, false
	}
	return latest.Run.ToDTO(), true
}

func (s *Service) List() []agentrun.DTO {
	s.mu.Lock()
	defer s.mu.Unlock()
	recs := s.sortedRecordsLocked()
	out := make([]agentrun.DTO, len(recs))
	for i, r := range recs {
		out[i] = r.Run.ToDTO()
	}
	return out
}

func (s *Service) Flush() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.enabled {
		return s.persistErr
	}
	return s.persistLocked()
}

func (s *Service) sortedRecordsLocked() []*agentrun.Record {
	recs := make([]*agentrun.Record, 0, len(s.runs))
	for _, r := range s.runs {
		recs = append(recs, r)
	}
	sort.Slice(recs, func(i, j int) bool { return recs[i].Sequence < recs[j].Sequence })
	return recs
}

func (s *Service) transition(runID string, target agentrun.Status, allowed []agentrun.Status, update func(*agentrun.Run)) (agentrun.DTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, err := s.requireRecordLocked(runID)
	if err != nil {
		return agentrun.DTO{}, err
	}
	if rec.Run.Status == target {
		return rec.Run.ToDTO(), nil
	}
	ok := false
	for _, c := range allowed {
		if rec.Run.Status == c {
			ok = true
			break
		}
	}
	if !ok {
		return agentrun.DTO{}, transitionError(rec, target, allowed)
	}
	now := s.now()
	nowStr, nowMS := timefmt.FormatMillis(now), now.UnixMilli()
	rec.Run.Status, rec.Run.UpdatedAt = target, nowStr
	if update != nil {
		update(rec.Run)
	}
	if target == agentrun.StatusRunning && rec.Run.StartedAt == nil {
		rec.Run.StartedAt = &nowStr
		rec.StartedAtMS = &nowMS
	}
	if target.Terminal() {
		rec.Run.FinishedAt = &nowStr
		dur := calcDuration(rec, nowMS)
		rec.Run.DurationMS, rec.FinishedAtMS = &dur, &nowMS
		s.terminalSeq++
		ts := s.terminalSeq
		rec.TerminalSequence = &ts
		s.pruneLocked(now)
	}
	if err := s.persistLocked(); err != nil {
		return agentrun.DTO{}, err
	}
	return rec.Run.ToDTO(), nil
}

func (s *Service) requireRecordLocked(runID string) (*agentrun.Record, error) {
	if s.pruneLocked(s.now()) > 0 {
		_ = s.persistLocked()
	}
	rec, ok := s.runs[runID]
	if !ok {
		return nil, notFoundError(runID)
	}
	return rec, nil
}

func (s *Service) pruneLocked(now time.Time) int {
	cutoff, removed := now.Add(-s.retention).UnixMilli(), 0
	var terminal []*agentrun.Record
	for id, rec := range s.runs {
		if !rec.Run.Status.Terminal() {
			continue
		}
		if rec.FinishedAtMS != nil && *rec.FinishedAtMS <= cutoff {
			s.removeLocked(id)
			removed++
			continue
		}
		terminal = append(terminal, rec)
	}
	if len(terminal) <= s.maxTerminal {
		return removed
	}
	sort.Slice(terminal, func(i, j int) bool {
		var l, r int64
		if terminal[i].TerminalSequence != nil {
			l = *terminal[i].TerminalSequence
		}
		if terminal[j].TerminalSequence != nil {
			r = *terminal[j].TerminalSequence
		}
		return l < r
	})
	for _, rec := range terminal[:len(terminal)-s.maxTerminal] {
		s.removeLocked(rec.Run.RunID)
		removed++
	}
	return removed
}

func (s *Service) removeLocked(runID string) {
	rec, ok := s.runs[runID]
	if !ok {
		return
	}
	delete(s.runs, runID)
	if rec.Run.IdempotencyKey != nil {
		key := idempotencyKey(rec.Run.OperationID, *rec.Run.IdempotencyKey)
		if entry, ok := s.idempotency[key]; ok && entry.RunID == runID {
			delete(s.idempotency, key)
		}
	}
}

func (s *Service) persistLocked() error {
	snap := storeSnapshot{Version: storeVersion, SavedAt: timefmt.FormatMillis(s.now()), Runs: s.sortedRecordsLocked()}
	if err := jsonstore.Write(s.filePath, snap, false); err != nil {
		s.persistErr = err
		return agentRunPersistenceError(s.filePath, err)
	}
	s.persistErr = nil
	return nil
}

func NormalizeFailure(cause any) *agentrun.Failure {
	if cause == nil {
		cause = map[string]any{"message": "Agent run 执行失败"}
	}
	if err, ok := cause.(error); ok {
		if appErr, ok := apperrors.As(err); ok {
			return &agentrun.Failure{Code: appErr.Code, Message: appErr.Message, StatusCode: appErr.StatusCode, Details: appErr.Details, Retryable: appErr.Retryable}
		}
	}
	norm, err := normalizeJSON(cause, "error")
	if err != nil {
		norm = map[string]any{"message": "Agent run 执行失败"}
	}
	if text, ok := norm.(string); ok {
		return &agentrun.Failure{Code: "AGENT_RUN_FAILED", Message: text, StatusCode: 500, Details: map[string]any{}}
	}
	rec, _ := norm.(map[string]any)
	f := &agentrun.Failure{Code: "AGENT_RUN_FAILED", Message: "Agent run 执行失败", StatusCode: 500, Details: map[string]any{}}
	if v, ok := rec["code"].(string); ok && v != "" {
		f.Code = v
	}
	if v, ok := rec["message"].(string); ok && v != "" {
		f.Message = v
	}
	if v, ok := jsval.Numeric(rec["statusCode"]); ok && int(v) >= 400 && int(v) <= 599 {
		f.StatusCode = int(v)
	}
	if v, ok := rec["details"].(map[string]any); ok {
		f.Details = v
	}
	if v, ok := rec["retryable"].(bool); ok {
		f.Retryable = v
	}
	return f
}

func normalizeJSON(value any, field string) (any, error) {
	norm, err := jsonstore.Normalize(value)
	if err != nil {
		return nil, apperrors.Validation("AGENT_RUN_JSON_INVALID", field+" 必须是可序列化的 JSON", map[string]any{"field": field})
	}
	return norm, nil
}

func normalizeOptionalJSON(value any, field string) (any, error) {
	if value == nil {
		return nil, nil
	}
	return normalizeJSON(value, field)
}

func normalizeTaskResults(results []any) ([]any, error) {
	if results == nil {
		return []any{}, nil
	}
	norm, err := jsonstore.Normalize(results)
	arr, ok := norm.([]any)
	if err != nil || !ok {
		return nil, apperrors.Validation("AGENT_RUN_TASK_RESULTS_INVALID", "taskResults 必须是数组", map[string]any{"field": "taskResults"})
	}
	return arr, nil
}

func idempotencyKey(opID, key string) string { return opID + "\x00" + key }

func notFoundError(runID string) *apperrors.Error {
	return apperrors.NotFound("AGENT_RUN_NOT_FOUND", "未找到 Agent run: "+runID, map[string]any{"runId": runID})
}

func transitionError(rec *agentrun.Record, target agentrun.Status, allowed []agentrun.Status) *apperrors.Error {
	strs := make([]string, len(allowed))
	for i, s := range allowed {
		strs[i] = string(s)
	}
	return apperrors.WithStatus("AGENT_RUN_STATE_CONFLICT", fmt.Sprintf("无法将 run 从 %s 更新为 %s", rec.Run.Status, target), 409, false, map[string]any{
		"runId": rec.Run.RunID, "status": rec.Run.Status, "targetStatus": target, "allowedStatuses": strs,
	})
}

func storeError(msg string, details map[string]any) *apperrors.Error {
	return apperrors.WithStatus("AGENT_RUN_STORE_INVALID", msg, 503, false, details)
}

func agentRunPersistenceError(filePath string, cause error) *apperrors.Error {
	msg := "Agent run 持久化失败"
	if cause != nil {
		msg += ": " + cause.Error()
	}
	return apperrors.WithStatus("AGENT_RUN_PERSISTENCE_FAILED", msg, 503, true, map[string]any{"filePath": filePath})
}

func newUUID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6], b[8] = (b[6]&0x0f)|0x40, (b[8]&0x3f)|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}
