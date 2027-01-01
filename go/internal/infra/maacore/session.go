package maacore

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	defaultEventBufferSize = 512
	defaultIdlePollPeriod  = 25 * time.Millisecond
)

// TaskSpec describes a single MaaCore task to append to a session.
type TaskSpec struct {
	Type   string          `json:"type"`
	Params json.RawMessage `json:"params"`
}

// TaskOutcome describes the terminal state of a queued MaaCore task chain.
type TaskOutcome struct {
	TaskID        TaskID
	TerminalEvent Event
	Succeeded     bool
	Stopped       bool
	Failed        bool
}

// Session owns one MaaCore AsstHandle and routes its callbacks safely.
type Session struct {
	api        API
	handle     uintptr
	unregister func()

	mu           sync.Mutex
	closed       bool
	doneCh       chan struct{}
	events       chan Event
	seq          atomic.Uint64
	droppedCount atomic.Uint64

	asyncMu      sync.Mutex
	asyncWaiters map[AsyncID]chan AsyncResult

	// Optional live listener invoked synchronously on the event pump before channel delivery.
	listenerMu sync.RWMutex
	listener   func(Event)

	idlePollPeriod time.Duration
}

func newSession(api API, opts SessionOptions) (*Session, error) {
	bufSize := opts.EventBufferSize
	if bufSize <= 0 {
		bufSize = defaultEventBufferSize
	}
	s := &Session{
		api:            api,
		doneCh:         make(chan struct{}),
		events:         make(chan Event, bufSize),
		asyncWaiters:   make(map[AsyncID]chan AsyncResult),
		idlePollPeriod: defaultIdlePollPeriod,
	}
	handle, unregister, err := api.CreateEx(s.handleCallback)
	if err != nil {
		return nil, err
	}
	s.handle = handle
	s.unregister = unregister

	for key, val := range opts.Options {
		if strings.TrimSpace(val) == "" {
			continue
		}
		_ = api.SetInstanceOption(handle, key, val)
	}
	return s, nil
}

func (s *Session) handleCallback(msg MessageID, detailsJSON string) {
	defer func() {
		// Never allow a Go panic inside a C ABI callback to unwind into C++.
		_ = recover()
	}()

	raw := json.RawMessage(detailsJSON)
	ev := Event{
		MessageID: msg,
		Type:      msg.String(),
		Raw:       raw,
		Sequence:  s.seq.Add(1),
	}
	var env struct {
		What        string          `json:"what"`
		TaskChain   string          `json:"taskchain"`
		TaskID      int32           `json:"taskid"`
		AsyncCallID *int32          `json:"async_call_id"`
		Details     json.RawMessage `json:"details"`
	}
	if len(raw) > 0 && json.Unmarshal(raw, &env) == nil {
		ev.What = env.What
		ev.TaskChain = env.TaskChain
		ev.TaskID = TaskID(env.TaskID)
		ev.Details = env.Details

		if msg == MsgAsyncCallInfo && env.AsyncCallID != nil {
			var retPayload struct {
				Ret *bool `json:"ret"`
			}
			ok := false
			if len(env.Details) > 0 && json.Unmarshal(env.Details, &retPayload) == nil && retPayload.Ret != nil {
				ok = *retPayload.Ret
			}
			s.resolveAsync(AsyncResult{
				ID:      AsyncID(*env.AsyncCallID),
				What:    env.What,
				OK:      ok,
				Details: env.Details,
			})
		}
	}

	s.listenerMu.RLock()
	listener := s.listener
	s.listenerMu.RUnlock()
	if listener != nil {
		listener(ev)
	}

	// Non-blocking send to prevent ever stalling MaaCore's native callback thread.
	select {
	case s.events <- ev:
	default:
		s.droppedCount.Add(1)
	}
}

func (s *Session) resolveAsync(res AsyncResult) {
	s.asyncMu.Lock()
	ch, ok := s.asyncWaiters[res.ID]
	if ok {
		delete(s.asyncWaiters, res.ID)
	}
	s.asyncMu.Unlock()
	if ok {
		select {
		case ch <- res:
		default:
		}
	}
}

// SetEventListener registers an optional synchronous callback observer (e.g. worker event forwarder).
func (s *Session) SetEventListener(fn func(Event)) {
	s.listenerMu.Lock()
	s.listener = fn
	s.listenerMu.Unlock()
}

// Events returns the buffered callback event stream.
func (s *Session) Events() <-chan Event {
	return s.events
}

// Done closes when Session.Close completes.
func (s *Session) Done() <-chan struct{} {
	return s.doneCh
}

// DroppedEvents reports how many events overflowed the buffered channel.
func (s *Session) DroppedEvents() uint64 {
	return s.droppedCount.Load()
}

// SetOption updates an instance option on the active handle.
func (s *Session) SetOption(key InstanceOptionKey, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return ErrSessionClosed
	}
	if !s.api.SetInstanceOption(s.handle, key, value) {
		return fmt.Errorf("maacore: AsstSetInstanceOption(%d) rejected: %w", key, ErrRejected)
	}
	return nil
}

// Connect invokes AsstAsyncConnect and waits for its AsyncCallInfo completion.
func (s *Session) Connect(ctx context.Context, cfg ConnectConfig) (AsyncResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if strings.TrimSpace(cfg.Address) == "" {
		return AsyncResult{}, fmt.Errorf("%w: connect address is required", ErrInvalidInput)
	}
	s.mu.Lock()
	if s.closed || s.handle == 0 {
		s.mu.Unlock()
		return AsyncResult{}, ErrSessionClosed
	}
	handle := s.handle
	s.mu.Unlock()

	waitCh := make(chan AsyncResult, 1)
	s.asyncMu.Lock()
	id := s.api.AsyncConnect(handle, cfg.ADBPath, cfg.Address, cfg.Config, false)
	if id == 0 {
		s.asyncMu.Unlock()
		return AsyncResult{}, fmt.Errorf("maacore: AsstAsyncConnect returned 0: %w", ErrRejected)
	}
	s.asyncWaiters[id] = waitCh
	s.asyncMu.Unlock()

	select {
	case res := <-waitCh:
		if !res.OK {
			return res, fmt.Errorf("maacore: connect failed (%s, address=%s): %w", res.What, cfg.Address, ErrRejected)
		}
		return res, nil
	case <-s.doneCh:
		return AsyncResult{}, ErrSessionClosed
	case <-ctx.Done():
		s.asyncMu.Lock()
		delete(s.asyncWaiters, id)
		s.asyncMu.Unlock()
		return AsyncResult{}, ctx.Err()
	}
}

// Connected reports whether MaaCore currently holds an active device connection.
func (s *Session) Connected() (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return false, ErrSessionClosed
	}
	return s.api.Connected(s.handle), nil
}

// Running reports whether MaaCore's internal task thread is actively executing.
func (s *Session) Running() (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return false, ErrSessionClosed
	}
	return s.api.Running(s.handle), nil
}

// GetImage returns the latest cached PNG frame held by MaaCore's controller.
func (s *Session) GetImage() ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return nil, ErrSessionClosed
	}
	imgAPI, ok := s.api.(ImageAPI)
	if !ok {
		return nil, ErrRejected
	}
	pngBytes, ok := imgAPI.GetImage(s.handle)
	if !ok || len(pngBytes) == 0 {
		return nil, ErrRejected
	}
	return pngBytes, nil
}

// ReleaseScreencap releases any held platform screen capture stream (e.g. macOS MacSCK)
// without tearing down the controller connection. Returns false when unsupported.
func (s *Session) ReleaseScreencap() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return false
	}
	relAPI, ok := s.api.(ScreencapReleaseAPI)
	if !ok {
		return false
	}
	return relAPI.ReleaseScreencap(s.handle)
}

// AppendTask queues one task and returns its native TaskID.
func (s *Session) AppendTask(taskType string, params json.RawMessage) (TaskID, error) {
	trimmed := strings.TrimSpace(taskType)
	if trimmed == "" {
		return 0, fmt.Errorf("%w: task type is empty", ErrInvalidInput)
	}
	payload := strings.TrimSpace(string(params))
	if payload == "" {
		payload = "{}"
	}
	if !json.Valid([]byte(payload)) || payload[0] != '{' {
		return 0, fmt.Errorf("%w: task params must be a valid JSON object", ErrInvalidInput)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return 0, ErrSessionClosed
	}
	id := s.api.AppendTask(s.handle, trimmed, payload)
	if id == 0 {
		return 0, fmt.Errorf("maacore: AsstAppendTask(%s) returned 0: %w", trimmed, ErrRejected)
	}
	return id, nil
}

// SetTaskParams updates params of a queued task.
func (s *Session) SetTaskParams(id TaskID, params json.RawMessage) error {
	payload := strings.TrimSpace(string(params))
	if payload == "" {
		payload = "{}"
	}
	if !json.Valid([]byte(payload)) || payload[0] != '{' {
		return fmt.Errorf("%w: task params must be a valid JSON object", ErrInvalidInput)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return ErrSessionClosed
	}
	if !s.api.SetTaskParams(s.handle, id, payload) {
		return fmt.Errorf("maacore: AsstSetTaskParams(%d) rejected: %w", id, ErrRejected)
	}
	return nil
}

// Start starts MaaCore's task execution loop.
func (s *Session) Start() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return ErrSessionClosed
	}
	if !s.api.Start(s.handle) {
		return fmt.Errorf("maacore: AsstStart rejected: %w", ErrBusy)
	}
	return nil
}

// Stop requests MaaCore to stop the running task queue. Callers MUST wait for
// WaitIdle before starting another task batch.
func (s *Session) Stop() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return ErrSessionClosed
	}
	if !s.api.Stop(s.handle) {
		return fmt.Errorf("maacore: AsstStop rejected: %w", ErrRejected)
	}
	return nil
}

// BackToHome asks MaaCore to return the game to the home screen.
func (s *Session) BackToHome() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.handle == 0 {
		return ErrSessionClosed
	}
	if !s.api.BackToHome(s.handle) {
		return fmt.Errorf("maacore: AsstBackToHome rejected: %w", ErrRejected)
	}
	return nil
}

// WaitIdle enforces the idle barrier: blocks until AsstRunning() == false.
func (s *Session) WaitIdle(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	running, err := s.Running()
	if err != nil {
		return err
	}
	if !running {
		return nil
	}
	poll := s.idlePollPeriod
	if poll <= 0 {
		poll = defaultIdlePollPeriod
	}
	ticker := time.NewTicker(poll)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-s.doneCh:
			return ErrSessionClosed
		case <-ticker.C:
			running, err := s.Running()
			if err != nil {
				return err
			}
			if !running {
				return nil
			}
		}
	}
}

// RunBatch appends all tasks, starts execution, and waits for BOTH:
// 1. Terminal TaskChain events for every appended task (or AllTasksCompleted / Stop), AND
// 2. Idle barrier (AsstRunning() == false) so no subsequent batch can race the previous one.
func (s *Session) RunBatch(ctx context.Context, tasks []TaskSpec, onEvent func(Event)) ([]TaskOutcome, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if len(tasks) == 0 {
		return nil, fmt.Errorf("%w: empty task batch", ErrInvalidInput)
	}
	// Ensure session is completely idle before appending a new batch.
	if err := s.WaitIdle(ctx); err != nil {
		return nil, err
	}

	var (
		watchMu       sync.Mutex
		tracked       = make(map[TaskID]*TaskOutcome, len(tasks))
		orderedIDs    = make([]TaskID, 0, len(tasks))
		remaining     = len(tasks)
		allDoneCh     = make(chan struct{})
		allDoneClosed bool
	)
	signalAllDone := func() {
		if !allDoneClosed {
			allDoneClosed = true
			close(allDoneCh)
		}
	}

	prevListener := s.swapEventListener(func(ev Event) {
		if onEvent != nil {
			onEvent(ev)
		}
		watchMu.Lock()
		defer watchMu.Unlock()
		if ev.MessageID.IsTaskChainTerminal() && ev.TaskID != 0 {
			if out, ok := tracked[ev.TaskID]; ok && out.TerminalEvent.MessageID == 0 {
				out.TerminalEvent = ev
				out.Succeeded = ev.MessageID == MsgTaskChainCompleted
				out.Stopped = ev.MessageID == MsgTaskChainStopped
				out.Failed = ev.MessageID == MsgTaskChainError
				remaining--
				if remaining <= 0 {
					signalAllDone()
				}
			}
		}
		if ev.MessageID == MsgAllTasksCompleted {
			signalAllDone()
		}
	})
	defer s.SetEventListener(prevListener)

	for _, spec := range tasks {
		id, err := s.AppendTask(spec.Type, spec.Params)
		if err != nil {
			if len(orderedIDs) > 0 {
				_ = s.Stop()
			}
			return nil, err
		}
		watchMu.Lock()
		tracked[id] = &TaskOutcome{TaskID: id}
		orderedIDs = append(orderedIDs, id)
		watchMu.Unlock()
	}

	if err := s.Start(); err != nil {
		return nil, err
	}

	var runErr error
	select {
	case <-allDoneCh:
	case <-s.doneCh:
		runErr = ErrSessionClosed
	case <-ctx.Done():
		runErr = ctx.Err()
		_ = s.Stop()
	}

	// Enforce idle barrier before returning so callers never overlap two runs.
	idleCtx := ctx
	if runErr != nil {
		var cancel context.CancelFunc
		idleCtx, cancel = context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
	}
	if idleErr := s.WaitIdle(idleCtx); idleErr != nil && runErr == nil {
		runErr = idleErr
	}

	watchMu.Lock()
	outcomes := make([]TaskOutcome, 0, len(orderedIDs))
	for _, id := range orderedIDs {
		outcomes = append(outcomes, *tracked[id])
	}
	watchMu.Unlock()
	return outcomes, runErr
}

func (s *Session) swapEventListener(next func(Event)) func(Event) {
	s.listenerMu.Lock()
	prev := s.listener
	s.listener = next
	s.listenerMu.Unlock()
	return prev
}

// Close destroys the native MaaCore handle and unregisters its callback route.
func (s *Session) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	handle := s.handle
	s.handle = 0
	unregister := s.unregister
	s.unregister = nil
	s.mu.Unlock()

	if handle != 0 {
		s.api.Destroy(handle)
	}
	if unregister != nil {
		unregister()
	}
	close(s.doneCh)
	return nil
}
