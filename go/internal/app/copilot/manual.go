package copilot

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"sort"
	"sync"
	"time"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	ManualStateRunning   = "running"
	ManualStateWaiting   = "waiting"
	ManualStateSucceeded = "succeeded"
	ManualStateStopped   = "stopped"
)

type ManualSession struct {
	RunID               string         `json:"runId"`
	SetID               string         `json:"setId"`
	Name                string         `json:"name"`
	Raid                string         `json:"raid"`
	SelectedItemIndexes []int          `json:"selectedItemIndexes"`
	Options             map[string]any `json:"options"`
}

type ManualStepResult struct {
	RunID               string `json:"runId"`
	State               string `json:"state"`
	SetID               string `json:"setId"`
	Name                string `json:"name"`
	WaitingForNext      bool   `json:"waitingForNext"`
	Finished            bool   `json:"finished"`
	Stopped             bool   `json:"stopped"`
	NextItemIndex       *int   `json:"nextItemIndex"`
	SelectedItemIndexes []int  `json:"selectedItemIndexes,omitempty"`
	TaskResults         []any  `json:"taskResults"`
	Message             string `json:"message"`
}

type ManualStepRequest struct {
	RunID, SetID, Raid string
	SelectedIndexes    []int
	Options            map[string]any
	Plan               *Plan
	ItemIndex          int
}

type StepExecutor func(ctx context.Context, request ManualStepRequest) ([]any, error)

type ManualOptions struct {
	Now      func() time.Time
	NewRunID func() string
}

type ManualStartRequest struct {
	SetID, Raid, RunID string
	SelectedIndexes    []any
	Options            map[string]any
}

type manualSessionState struct {
	session     ManualSession
	state       string
	taskResults []any
}

type ManualManager struct {
	build    PlanBuilder
	execute  StepExecutor
	now      func() time.Time
	newRun   func() string
	mu       sync.Mutex
	sessions map[string]*manualSessionState
}

func NewManualManagerWithOptions(build PlanBuilder, execute StepExecutor, o ManualOptions) *ManualManager {
	now := o.Now
	if now == nil {
		now = time.Now
	}
	newRun := o.NewRunID
	if newRun == nil {
		newRun = func() string {
			var b [8]byte
			_, _ = rand.Read(b[:])
			return fmt.Sprintf("copilot-manual-%d-%s", now().UnixMilli(), hex.EncodeToString(b[:]))
		}
	}
	return &ManualManager{build: build, execute: execute, now: now, newRun: newRun, sessions: map[string]*manualSessionState{}}
}

func (m *ManualManager) StartManualSet(ctx context.Context, req ManualStartRequest) (*ManualStepResult, error) {
	if m.execute == nil {
		return nil, apperrors.WithStatus("COPILOT_MANUAL_UNSUPPORTED", "手动作业集执行器未配置", http.StatusNotImplemented, false, map[string]any{})
	}
	raid := req.Raid
	if raid == "" {
		raid = "normal"
	}
	plan, err := m.build(ctx, req.SetID, raid)
	if err != nil {
		return nil, err
	}
	selected := normalizeSelectedIndexes(req.SelectedIndexes)
	pending := pendingItemIndexes(plan, selected)
	if len(pending) == 0 {
		return &ManualStepResult{State: ManualStateSucceeded, SetID: req.SetID, Name: plan.Name, Finished: true, TaskResults: []any{}, Message: "作业集没有待执行条目"}, nil
	}
	runID := req.RunID
	if runID == "" {
		runID = m.newRun()
	}
	session := &manualSessionState{
		session: ManualSession{RunID: runID, SetID: req.SetID, Name: plan.Name, Raid: raid, SelectedItemIndexes: selected, Options: copyRecord(req.Options)},
		state:   ManualStateRunning, taskResults: []any{},
	}
	m.mu.Lock()
	if _, exists := m.sessions[runID]; exists {
		m.mu.Unlock()
		return nil, apperrors.WithStatus("COPILOT_MANUAL_RUN_CONFLICT", "手动作业集 Run 已存在", http.StatusConflict, false, map[string]any{"runId": runID})
	}
	m.sessions[runID] = session
	m.mu.Unlock()
	if err := m.executeStep(ctx, runID, plan, pending[0], session); err != nil {
		m.deleteSession(runID)
		return nil, err
	}
	return m.advance(ctx, runID)
}

func (m *ManualManager) ContinueManualSet(ctx context.Context, runID string, options map[string]any) (*ManualStepResult, error) {
	if m.execute == nil {
		return nil, apperrors.WithStatus("COPILOT_MANUAL_UNSUPPORTED", "手动作业集执行器未配置", http.StatusNotImplemented, false, map[string]any{})
	}
	m.mu.Lock()
	session := m.sessions[runID]
	if session == nil {
		m.mu.Unlock()
		return nil, manualSessionNotFoundError()
	}
	if session.state != ManualStateWaiting && session.state != ManualStateRunning {
		st := session.state
		delete(m.sessions, runID)
		m.mu.Unlock()
		return nil, apperrors.WithStatus("COPILOT_MANUAL_RUN_NOT_CONTINUABLE", fmt.Sprintf("手动作业集 Run 当前状态为 %s，不能继续", st), http.StatusConflict, false, map[string]any{"runId": runID, "state": st})
	}
	if len(options) > 0 {
		merged := copyRecord(session.session.Options)
		maps.Copy(merged, options)
		session.session.Options = merged
	}
	session.state = ManualStateRunning
	selected, setID, raid := slices.Clone(session.session.SelectedItemIndexes), session.session.SetID, session.session.Raid
	m.mu.Unlock()

	plan, err := m.build(ctx, setID, raid)
	if err != nil {
		m.deleteSession(runID)
		return nil, err
	}
	pending := pendingItemIndexes(plan, selected)
	if len(pending) == 0 {
		return m.finish(runID)
	}
	if err := m.executeStep(ctx, runID, plan, pending[0], session); err != nil {
		m.deleteSession(runID)
		return nil, err
	}
	return m.advance(ctx, runID)
}

func (m *ManualManager) StopManualSetRun(runID string) (*ManualStepResult, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	session := m.sessions[runID]
	if session == nil {
		return nil, false
	}
	delete(m.sessions, runID)
	res := m.makeResult(session, false, false, true, nil, "手动作业集已停止")
	res.State = ManualStateStopped
	return res, true
}

func (m *ManualManager) ManualSession(runID string) (*ManualSession, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sessions[runID]
	if s == nil {
		return nil, false
	}
	cp := s.session
	cp.SelectedItemIndexes, cp.Options = slices.Clone(s.session.SelectedItemIndexes), copyRecord(s.session.Options)
	return &cp, true
}

func (m *ManualManager) executeStep(ctx context.Context, runID string, plan *Plan, itemIndex int, session *manualSessionState) error {
	m.mu.Lock()
	opts, setID, raid := copyRecord(session.session.Options), session.session.SetID, session.session.Raid
	m.mu.Unlock()
	results, err := m.execute(ctx, ManualStepRequest{RunID: runID, SetID: setID, Raid: raid, SelectedIndexes: []int{itemIndex}, Options: opts, Plan: plan, ItemIndex: itemIndex})
	if err != nil {
		return err
	}
	if len(results) > 0 {
		m.mu.Lock()
		if live := m.sessions[runID]; live != nil {
			live.taskResults = append(live.taskResults, results...)
		}
		m.mu.Unlock()
	}
	return nil
}

func (m *ManualManager) advance(ctx context.Context, runID string) (*ManualStepResult, error) {
	m.mu.Lock()
	session := m.sessions[runID]
	if session == nil {
		m.mu.Unlock()
		return nil, manualSessionNotFoundError()
	}
	selected, setID, raid := slices.Clone(session.session.SelectedItemIndexes), session.session.SetID, session.session.Raid
	m.mu.Unlock()

	plan, err := m.build(ctx, setID, raid)
	if err != nil {
		m.deleteSession(runID)
		return nil, err
	}
	pending := pendingItemIndexes(plan, selected)
	if len(pending) == 0 {
		return m.finish(runID)
	}
	next := pending[0]
	m.mu.Lock()
	defer m.mu.Unlock()
	live := m.sessions[runID]
	if live == nil {
		return nil, manualSessionNotFoundError()
	}
	live.state = ManualStateWaiting
	return m.makeResult(live, true, false, false, &next, "等待开始下一关"), nil
}

func (m *ManualManager) finish(runID string) (*ManualStepResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	session := m.sessions[runID]
	if session == nil {
		return nil, manualSessionNotFoundError()
	}
	delete(m.sessions, runID)
	res := m.makeResult(session, false, true, false, nil, "手动作业集执行完成")
	res.State = ManualStateSucceeded
	return res, nil
}

func (m *ManualManager) makeResult(s *manualSessionState, waiting, finished, stopped bool, next *int, msg string) *ManualStepResult {
	return &ManualStepResult{
		RunID: s.session.RunID, State: s.state, SetID: s.session.SetID, Name: s.session.Name,
		WaitingForNext: waiting, Finished: finished, Stopped: stopped, NextItemIndex: next,
		SelectedItemIndexes: slices.Clone(s.session.SelectedItemIndexes), TaskResults: slices.Clone(s.taskResults), Message: msg,
	}
}

func (m *ManualManager) deleteSession(runID string) {
	m.mu.Lock()
	delete(m.sessions, runID)
	m.mu.Unlock()
}

func normalizeSelectedIndexes(vals []any) []int {
	var out []int
	for _, raw := range vals {
		if idx, ok := jsval.Integer(raw); ok && !slices.Contains(out, idx) {
			out = append(out, idx)
		}
	}
	return out
}

func pendingItemIndexes(plan *Plan, selected []int) []int {
	var out []int
	for _, e := range plan.Entries {
		if (e.Completed != nil && *e.Completed) || (len(selected) > 0 && !slices.Contains(selected, e.ItemIndex)) {
			continue
		}
		if !slices.Contains(out, e.ItemIndex) {
			out = append(out, e.ItemIndex)
		}
	}
	sort.Ints(out)
	return out
}

func manualSessionNotFoundError() *apperrors.Error {
	return apperrors.WithStatus("COPILOT_MANUAL_SESSION_NOT_FOUND", "手动作业集会话不存在或已结束", http.StatusNotFound, false, map[string]any{})
}
