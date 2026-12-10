package agentrun

import (
	"context"
	"encoding/json"
	"errors"
	"sort"

	"github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

type parentRunKey struct{}
type scopeKey struct{}

func WithParentRun(ctx context.Context, runID string) context.Context {
	if runID == "" {
		return ctx
	}
	return context.WithValue(ctx, parentRunKey{}, runID)
}

func ParentRunID(ctx context.Context) string {
	v, _ := ctx.Value(parentRunKey{}).(string)
	return v
}

func ScopeFrom(ctx context.Context) (*Scope, bool) {
	sc, ok := ctx.Value(scopeKey{}).(*Scope)
	return sc, ok
}

var ErrActionStopped = errors.New("agent action stopped")

type Request struct {
	OperationID    string
	IdempotencyKey *string
	Input          any
	Metadata       any
	Trigger        any
	Progress       any
	TaskResults    []any
}

type Scope struct {
	service *Service
	initial agentrun.DTO
}

func (s *Service) Open(request Request) (*Scope, bool, error) {
	dto, replayed, err := s.begin(request)
	if err != nil {
		return nil, false, err
	}
	return &Scope{service: s, initial: dto}, replayed, nil
}

func (s *Service) Scope(runID string) (*Scope, bool) {
	dto, ok := s.Get(runID)
	if !ok {
		return nil, false
	}
	return &Scope{service: s, initial: dto}, true
}

func (sc *Scope) RunID() string { return sc.initial.RunID }

func (sc *Scope) Run() (agentrun.DTO, bool) {
	if run, ok := sc.service.Get(sc.RunID()); ok {
		return run, true
	}
	return sc.initial, sc.initial.RunID != ""
}

func (sc *Scope) Progress(progress any, taskResults []any) (agentrun.DTO, error) {
	return sc.service.updateProgress(sc.RunID(), progress, taskResults)
}

func (sc *Scope) Start() (agentrun.DTO, error) {
	run, err := sc.service.startForExecution(sc.RunID())
	if err == nil {
		return run, nil
	}
	if cur, ok := sc.service.Get(sc.RunID()); ok && (cur.State.Terminal() || cur.State == agentrun.StatusStopping) {
		return cur, err
	}
	failed, _ := sc.service.fail(sc.RunID(), err)
	if failed.RunID == "" {
		if cur, ok := sc.service.Get(sc.RunID()); ok {
			return cur, err
		}
	}
	return failed, err
}

func (sc *Scope) Execute(ctx context.Context, action func(context.Context) (any, error)) (agentrun.DTO, error) {
	run, err := sc.Start()
	if err != nil {
		return run, err
	}
	result, actionErr := action(context.WithValue(WithParentRun(ctx, sc.RunID()), scopeKey{}, sc))
	cur, ok := sc.service.Get(sc.RunID())
	if !ok {
		cur = run
	}
	if cur.State.Terminal() {
		if cur.State == agentrun.StatusStopped {
			return cur, nil
		}
		return cur, failureError(cur)
	}
	if actionErr != nil {
		if isActionStopError(actionErr) || cur.State == agentrun.StatusStopping {
			return sc.service.stop(sc.RunID(), map[string]any{"message": actionErr.Error()})
		}
		failed, failErr := sc.service.fail(sc.RunID(), actionErr)
		if failErr != nil {
			return agentrun.DTO{}, failErr
		}
		return failed, actionErr
	}
	if cur.State == agentrun.StatusStopping {
		return sc.service.stop(sc.RunID(), result)
	}
	return sc.service.complete(sc.RunID(), result)
}

type Outcome struct {
	Result   any
	Stopped  bool
	Finished bool
}

func (sc *Scope) Settle(outcome Outcome, actionErr error) error {
	if cur, ok := sc.service.Get(sc.RunID()); ok && cur.State.Terminal() {
		if cur.State == agentrun.StatusStopped {
			return nil
		}
		return failureError(cur)
	}
	if actionErr != nil {
		if isActionStopError(actionErr) {
			_, err := sc.service.stop(sc.RunID(), map[string]any{"message": actionErr.Error()})
			return err
		}
		if _, err := sc.service.fail(sc.RunID(), actionErr); err != nil {
			return err
		}
		return actionErr
	}
	switch {
	case outcome.Result == nil:
		_, err := sc.service.complete(sc.RunID(), nil)
		return err
	case outcome.Stopped:
		_, err := sc.service.stop(sc.RunID(), outcome.Result)
		return err
	case outcome.Finished:
		_, err := sc.service.complete(sc.RunID(), outcome.Result)
		return err
	default:
		if _, err := sc.service.markWaiting(sc.RunID()); err != nil {
			return err
		}
		_, err := sc.service.setAcceptedResult(sc.RunID(), outcome.Result)
		return err
	}
}

type StopRequest struct {
	CancelResult        any
	StopResult          any
	StopProcess         func(context.Context) error
	AbortOnProcessError bool
	Force               bool
}

type StopOutcome struct {
	Run             agentrun.DTO
	AlreadyTerminal bool
	Canceled        bool
	NotStoppable    bool
}

func (sc *Scope) Stop(ctx context.Context, req StopRequest) (StopOutcome, error) {
	run, ok := sc.service.Get(sc.RunID())
	if !ok {
		return StopOutcome{}, notFoundError(sc.RunID())
	}
	if run.State.Terminal() {
		return StopOutcome{Run: run, AlreadyTerminal: true}, nil
	}
	if run.State == agentrun.StatusAccepted && !req.Force {
		stopped, err := sc.service.stop(sc.RunID(), req.CancelResult)
		if err != nil {
			return StopOutcome{}, err
		}
		if _, err := sc.service.releaseIdempotency(sc.RunID()); err != nil {
			return StopOutcome{Run: stopped}, err
		}
		return StopOutcome{Run: stopped, Canceled: true}, nil
	}
	stopping, err := sc.service.markStopping(sc.RunID())
	if err != nil {
		cur, _ := sc.service.Get(sc.RunID())
		return StopOutcome{Run: cur, NotStoppable: true}, nil
	}
	if req.StopProcess != nil {
		if err := req.StopProcess(ctx); err != nil {
			if req.AbortOnProcessError {
				return StopOutcome{Run: stopping}, err
			}
			sc.service.logger.Warn("agent run stop callback failed", "runId", sc.RunID(), "error", err)
		}
	}
	stopped, err := sc.service.stop(sc.RunID(), req.StopResult)
	if err != nil {
		return StopOutcome{}, err
	}
	return StopOutcome{Run: stopped}, nil
}

func (sc *Scope) Interrupt(reason string) (agentrun.DTO, error) {
	return sc.service.interrupt(sc.RunID(), reason)
}

func isActionStopError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, ErrActionStopped) || errors.Is(err, context.Canceled) {
		return true
	}
	if appErr, ok := apperrors.As(err); ok {
		stopped, _ := appErr.Details["stopped"].(bool)
		return appErr.Code == "COPILOT_PLAN_STOPPED" || stopped
	}
	return false
}

func failureError(run agentrun.DTO) error {
	if run.Error != nil {
		return apperrors.WithStatus(run.Error.Code, run.Error.Message, run.Error.StatusCode, run.Error.Retryable, run.Error.Details)
	}
	return apperrors.New("AGENT_RUN_FAILED", "Agent run 执行失败")
}

// --- Startup resume candidates ---

type ResumeCandidate struct {
	RunID       string
	OperationID string
	Input       any
	Metadata    any
	Trigger     any
	Progress    any
	TaskResults []any
	Error       *agentrun.Failure
	Sequence    int64
	CreatedAt   string
}

func (s *Service) ResumeCandidates() []ResumeCandidate {
	s.mu.Lock()
	defer s.mu.Unlock()
	candidates := make([]ResumeCandidate, 0)
	for _, rec := range s.runs {
		r := rec.Run
		if r.Status != agentrun.StatusInterrupted || r.Error == nil || r.Error.Code != "AGENT_RUN_INTERRUPTED" {
			continue
		}
		if reason, _ := r.Error.Details["reason"].(string); reason != "server_restart" && reason != "server_shutdown" {
			continue
		}
		if _, ok := r.Error.Details["resumedBy"]; ok {
			continue
		}
		if _, ok := r.Error.Details["resumeSkipped"]; ok {
			continue
		}
		var taskResults []any
		if r.TaskResults != nil {
			taskResults = make([]any, len(r.TaskResults))
			for i, item := range r.TaskResults {
				taskResults[i] = cloneJSON(item)
			}
		}
		candidates = append(candidates, ResumeCandidate{
			RunID: r.RunID, OperationID: r.OperationID, Input: cloneJSON(r.Input), Metadata: cloneJSON(r.Metadata),
			Trigger: cloneJSON(r.Trigger), Progress: cloneJSON(r.Progress), TaskResults: taskResults,
			Error: r.Error, Sequence: rec.Sequence, CreatedAt: r.CreatedAt,
		})
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].Sequence < candidates[j].Sequence })
	return candidates
}

func (s *Service) MarkResumed(runID, resumedBy string) error {
	return s.markResumeDetail(runID, "resumedBy", resumedBy)
}
func (s *Service) MarkResumeSkipped(runID, reason string) error {
	return s.markResumeDetail(runID, "resumeSkipped", reason)
}

func (s *Service) markResumeDetail(runID, key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, ok := s.runs[runID]
	if !ok || rec.Run.Status != agentrun.StatusInterrupted || rec.Run.Error == nil {
		return nil
	}
	if rec.Run.Error.Details == nil {
		rec.Run.Error.Details = map[string]any{}
	}
	rec.Run.Error.Details[key] = value
	rec.Run.UpdatedAt = timefmt.FormatMillis(s.now())
	return s.persistLocked()
}

func cloneJSON(value any) any {
	if value == nil {
		return nil
	}
	data, err := json.Marshal(value)
	if err != nil {
		return value
	}
	var out any
	if json.Unmarshal(data, &out) != nil {
		return value
	}
	return out
}
