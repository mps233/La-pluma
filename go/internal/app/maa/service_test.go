package maa

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/execution"
	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

type testPipeTransport struct {
	stdinW  *io.PipeWriter
	stdoutR *io.PipeReader
	cancel  context.CancelFunc
	doneCh  chan struct{}
}

func (p *testPipeTransport) Stdin() io.Writer  { return p.stdinW }
func (p *testPipeTransport) Stdout() io.Reader { return p.stdoutR }
func (p *testPipeTransport) Kill() error {
	p.cancel()
	_ = p.stdinW.Close()
	_ = p.stdoutR.Close()
	return nil
}
func (p *testPipeTransport) Wait() error {
	<-p.doneCh
	return nil
}

type recordedCall struct {
	Address    string
	ClientType string
	Tasks      []struct {
		Type   string
		Params string
	}
}

type fakeWorkerEnv struct {
	mu          sync.Mutex
	calls       []recordedCall
	delay       time.Duration
	holdForever bool
	extraEvents []struct {
		msg  maacore.MessageID
		body string
	}
	stopSettled atomic.Bool
}

type fakeNativeAPI struct {
	env         *fakeWorkerEnv
	mu          sync.Mutex
	cb          maacore.CallbackFunc
	connected   bool
	running     atomic.Bool
	nextTaskID  int32
	nextAsyncID int32
	lastAddr    string
	clientType  string
	tasks       []struct {
		id     maacore.TaskID
		typ    string
		params string
	}
}

func (f *fakeNativeAPI) SetUserDir(string) bool                               { return true }
func (f *fakeNativeAPI) LoadResource(string) bool                             { return true }
func (f *fakeNativeAPI) SetStaticOption(maacore.StaticOptionKey, string) bool { return true }
func (f *fakeNativeAPI) SetInstanceOption(_ uintptr, k maacore.InstanceOptionKey, v string) bool {
	f.mu.Lock()
	if k == maacore.InstanceOptionClientType {
		f.clientType = v
	}
	f.mu.Unlock()
	return true
}
func (f *fakeNativeAPI) SetTaskParams(uintptr, maacore.TaskID, string) bool { return true }
func (f *fakeNativeAPI) BackToHome(uintptr) bool                            { return true }
func (f *fakeNativeAPI) GetVersion() string                                 { return "v6.23.5" }
func (f *fakeNativeAPI) Close() error                                       { return nil }
func (f *fakeNativeAPI) Destroy(uintptr)                                    {}

func (f *fakeNativeAPI) CreateEx(cb maacore.CallbackFunc) (uintptr, func(), error) {
	f.mu.Lock()
	f.cb = cb
	f.mu.Unlock()
	return 1, func() {}, nil
}

func (f *fakeNativeAPI) AppendTask(_ uintptr, taskType, paramsJSON string) maacore.TaskID {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextTaskID++
	id := maacore.TaskID(f.nextTaskID)
	f.tasks = append(f.tasks, struct {
		id     maacore.TaskID
		typ    string
		params string
	}{id: id, typ: taskType, params: paramsJSON})
	return id
}

func (f *fakeNativeAPI) Start(uintptr) bool {
	if !f.running.CompareAndSwap(false, true) {
		return false
	}
	go func() {
		f.mu.Lock()
		cb := f.cb
		tasks := append([]struct {
			id     maacore.TaskID
			typ    string
			params string
		}{}, f.tasks...)
		f.tasks = nil
		addr := f.lastAddr
		ct := f.clientType
		f.mu.Unlock()

		rec := recordedCall{Address: addr, ClientType: ct}
		for _, tk := range tasks {
			rec.Tasks = append(rec.Tasks, struct {
				Type   string
				Params string
			}{Type: tk.typ, Params: tk.params})
		}
		f.env.mu.Lock()
		f.env.calls = append(f.env.calls, rec)
		delay := f.env.delay
		hold := f.env.holdForever
		extra := append([]struct {
			msg  maacore.MessageID
			body string
		}{}, f.env.extraEvents...)
		f.env.mu.Unlock()

		for _, tk := range tasks {
			b, _ := json.Marshal(map[string]any{"taskid": tk.id, "taskchain": tk.typ})
			cb(maacore.MsgTaskChainStart, string(b))
		}
		if hold {
			return
		}
		if delay > 0 {
			time.Sleep(delay)
		}
		for _, ev := range extra {
			cb(ev.msg, ev.body)
		}
		for _, tk := range tasks {
			b, _ := json.Marshal(map[string]any{"taskid": tk.id, "taskchain": tk.typ})
			cb(maacore.MsgTaskChainCompleted, string(b))
		}
		cb(maacore.MsgAllTasksCompleted, `{}`)
		f.running.Store(false)
	}()
	return true
}

func (f *fakeNativeAPI) Stop(uintptr) bool {
	go func() {
		time.Sleep(15 * time.Millisecond)
		f.mu.Lock()
		cb := f.cb
		lastID := f.nextTaskID
		f.mu.Unlock()
		if cb != nil {
			b, _ := json.Marshal(map[string]any{"taskid": lastID, "taskchain": "Fight"})
			cb(maacore.MsgTaskChainStopped, string(b))
		}
		f.env.stopSettled.Store(true)
		f.running.Store(false)
	}()
	return true
}

func (f *fakeNativeAPI) Running(uintptr) bool { return f.running.Load() }
func (f *fakeNativeAPI) Connected(uintptr) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.connected
}

func (f *fakeNativeAPI) AsyncConnect(_ uintptr, _, addr, _ string, _ bool) maacore.AsyncID {
	f.mu.Lock()
	f.nextAsyncID++
	id := maacore.AsyncID(f.nextAsyncID)
	f.lastAddr = addr
	f.mu.Unlock()
	go func() {
		f.mu.Lock()
		f.connected = true
		cb := f.cb
		f.mu.Unlock()
		b, _ := json.Marshal(map[string]any{
			"what":          "Connect",
			"async_call_id": int32(id),
			"details":       map[string]any{"ret": true},
		})
		cb(maacore.MsgAsyncCallInfo, string(b))
	}()
	return id
}

func newTestServiceWithEnv(t *testing.T) (*Service, *fakeWorkerEnv, string) {
	t.Helper()
	root := t.TempDir()
	dataDir := filepath.Join(root, "data")
	env := &fakeWorkerEnv{}
	worker := maaworker.NewClient(func() (maaworker.Transport, error) {
		inR, inW := io.Pipe()
		outR, outW := io.Pipe()
		ctx, cancel := context.WithCancel(context.Background())
		doneCh := make(chan struct{})
		go func() {
			defer close(doneCh)
			defer outW.Close()
			_ = maaworker.RunServer(ctx, inR, outW, func(cfg maacore.CoreConfig) (*maacore.Core, error) {
				return maacore.OpenWithAPI(&fakeNativeAPI{env: env}, cfg)
			})
		}()
		return &testPipeTransport{stdinW: inW, stdoutR: outR, cancel: cancel, doneCh: doneCh}, nil
	})
	t.Cleanup(func() { _ = worker.Close(context.Background()) })

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.Config{Paths: config.Paths{DataDir: dataDir, CacheDir: filepath.Join(dataDir, "cache")}}
	manager := execution.NewManager(filepath.Join(dataDir, "maa-execution.lock"), "test-host", logger)
	runs := runapp.New(filepath.Join(dataDir, "agent-runs.json"), logger)
	if _, err := runs.Initialize(); err != nil {
		t.Fatal(err)
	}
	return NewService(cfg, logger, worker, manager, runs), env, root
}

func newTestService(t *testing.T) (*Service, string) {
	svc, _, root := newTestServiceWithEnv(t)
	return svc, root
}

func TestStartGameRecordsRun(t *testing.T) {
	service, env, root := newTestServiceWithEnv(t)
	run, replayed, err := service.StartGame(context.Background(), true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if replayed || run.State != domainrun.StatusSucceeded {
		t.Fatalf("unexpected run: %+v replayed=%v", run, replayed)
	}
	env.mu.Lock()
	defer env.mu.Unlock()
	if len(env.calls) != 1 || len(env.calls[0].Tasks) != 1 || env.calls[0].Tasks[0].Type != "StartUp" {
		t.Fatalf("unexpected calls: %+v", env.calls)
	}
	if _, err := os.Stat(filepath.Join(root, "data", "maa-execution.lock")); !os.IsNotExist(err) {
		t.Fatalf("lease should be released: %v", err)
	}
}

func TestStartGameDisabledPassesParamsDirectly(t *testing.T) {
	service, env, _ := newTestServiceWithEnv(t)
	run, replayed, err := service.StartGameWithOptions(context.Background(), StartGameOptions{
		ClientType:       "Bilibili",
		Address:          "10.0.0.2:5555",
		AccountName:      "alt",
		StartGameEnabled: false,
		Wait:             true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if replayed || run.State != domainrun.StatusSucceeded {
		t.Fatalf("unexpected run: %+v replayed=%v", run, replayed)
	}
	env.mu.Lock()
	defer env.mu.Unlock()
	if len(env.calls) != 1 || env.calls[0].Address != "10.0.0.2:5555" {
		t.Fatalf("unexpected calls: %+v", env.calls)
	}
	params := env.calls[0].Tasks[0].Params
	for _, want := range []string{`"start_game_enabled":false`, `"account_name":"alt"`, `"client_type":"Bilibili"`} {
		if !strings.Contains(params, want) {
			t.Fatalf("params missing %s: %s", want, params)
		}
	}
}

func TestRunTaskWithOptionsUsesAddressAndNoTempFiles(t *testing.T) {
	service, env, root := newTestServiceWithEnv(t)
	run, _, err := service.RunTaskWithOptions(context.Background(), map[string]any{
		"name": "测试任务", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil, RunTaskOptions{Address: "192.168.1.9:5555"})
	if err != nil {
		t.Fatal(err)
	}
	if run.State != domainrun.StatusSucceeded {
		t.Fatalf("state = %s", run.State)
	}
	env.mu.Lock()
	defer env.mu.Unlock()
	if len(env.calls) != 1 || env.calls[0].Address != "192.168.1.9:5555" {
		t.Fatalf("unexpected calls: %+v", env.calls)
	}
	if _, err := os.Stat(filepath.Join(root, "data", "tasks", "_lapluma")); !os.IsNotExist(err) {
		t.Fatalf("should not create legacy _lapluma temp task directory")
	}
}

func TestRunTaskAndStartGameRespectConnectionResolverAddress(t *testing.T) {
	service, env, _ := newTestServiceWithEnv(t)
	service.SetConnectionResolver(func() maaworker.ConnectionParams {
		return maaworker.ConnectionParams{
			ADBPath:    "/opt/homebrew/bin/adb",
			Address:    "127.0.0.1:16385",
			ClientType: "Official",
		}
	})

	if got := service.DefaultAddress(); got != "127.0.0.1:16385" {
		t.Fatalf("DefaultAddress() = %q, want 127.0.0.1:16385", got)
	}

	// Mastery-style RunTaskWithOptions without explicit address must use resolver's profile address.
	run, _, err := service.RunTaskWithOptions(context.Background(), map[string]any{
		"client_type": "Official",
		"tasks": []any{
			map[string]any{"name": "启动游戏", "type": "StartUp", "params": map[string]any{"start_game_enabled": true}},
			map[string]any{"name": "专精", "type": "OperProgress", "params": map[string]any{"plans": []any{}}},
		},
	}, true, nil, RunTaskOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if run.State != domainrun.StatusSucceeded {
		t.Fatalf("RunTaskWithOptions state = %s", run.State)
	}

	// StartGameWithOptions without explicit address must also use resolver's profile address.
	run2, _, err := service.StartGameWithOptions(context.Background(), StartGameOptions{
		ClientType:       "Official",
		StartGameEnabled: true,
		Wait:             true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if run2.State != domainrun.StatusSucceeded {
		t.Fatalf("StartGameWithOptions state = %s", run2.State)
	}

	// Explicit address override must still win over resolver.
	_, _, err = service.RunTaskWithOptions(context.Background(), map[string]any{
		"name": "显式地址", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil, RunTaskOptions{Address: "10.0.0.9:5555"})
	if err != nil {
		t.Fatal(err)
	}

	env.mu.Lock()
	defer env.mu.Unlock()
	if len(env.calls) != 3 {
		t.Fatalf("expected 3 calls, got %d: %+v", len(env.calls), env.calls)
	}
	if env.calls[0].Address != "127.0.0.1:16385" {
		t.Fatalf("RunTaskWithOptions used address %q, want 127.0.0.1:16385", env.calls[0].Address)
	}
	if env.calls[1].Address != "127.0.0.1:16385" {
		t.Fatalf("StartGameWithOptions used address %q, want 127.0.0.1:16385", env.calls[1].Address)
	}
	if env.calls[2].Address != "10.0.0.9:5555" {
		t.Fatalf("explicit override used address %q, want 10.0.0.9:5555", env.calls[2].Address)
	}
}

func TestTaskIdentitySkipsStartUpPreludeForCompositeTasks(t *testing.T) {
	name, typ := taskIdentity(map[string]any{
		"name": "未许之地 EX全关卡",
		"tasks": []any{
			map[string]any{"name": "startup", "type": "StartUp"},
			map[string]any{"name": "copilot_set_39266_0", "type": "Copilot"},
		},
	})
	if name != "未许之地 EX全关卡" || typ != "Copilot" {
		t.Fatalf("taskIdentity = (%q, %q), want (%q, %q)", name, typ, "未许之地 EX全关卡", "Copilot")
	}
	name, typ = taskIdentity(map[string]any{
		"tasks": []any{
			map[string]any{"name": "启动游戏", "type": "StartUp"},
		},
	})
	if name != "启动游戏" || typ != "StartUp" {
		t.Fatalf("single startup taskIdentity = (%q, %q)", name, typ)
	}
}

func TestRunUnderParentAttachesToOuterRun(t *testing.T) {
	service, _, _ := newTestServiceWithEnv(t)
	scope, _, err := service.runs.Open(runapp.Request{
		OperationID: "run_daily_flow",
		Input:       map[string]any{"scheduleId": "default"},
	})
	if err != nil {
		t.Fatal(err)
	}
	outer, _ := scope.Run()
	if _, err := scope.Start(); err != nil {
		t.Fatal(err)
	}
	ctx := runapp.WithParentRun(context.Background(), outer.RunID)
	run, replayed, err := service.Run(ctx, RunRequest{
		OperationID: "run_task",
		Command:     "fight",
		Args:        []string{"CE-6"},
		TaskName:    "作战",
		TaskType:    "fight",
		Wait:        true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if replayed || run.RunID != outer.RunID {
		t.Fatalf("parent run = %+v replayed=%v", run, replayed)
	}
	if runs := service.runs.List(); len(runs) != 1 {
		t.Fatalf("nested runs = %d", len(runs))
	}
	current, ok := service.runs.Get(outer.RunID)
	if !ok || current.State != domainrun.StatusRunning {
		t.Fatalf("outer run state = %+v", current)
	}
	if len(current.TaskResults) != 1 {
		t.Fatalf("task results = %#v", current.TaskResults)
	}
	result, _ := current.TaskResults[0].(map[string]any)
	if result["command"] != "fight" || result["state"] != "succeeded" {
		t.Fatalf("task result = %#v", result)
	}
	returned, _ := run.Result.(map[string]any)
	if _, ok := returned["stdout"]; !ok {
		t.Fatalf("nested run result missing stdout: %#v", run.Result)
	}
	if current.Result != nil {
		t.Fatalf("parent run result was polluted: %#v", current.Result)
	}
}

func TestLiveSanityCapturedFromNativeCallback(t *testing.T) {
	service, env, _ := newTestServiceWithEnv(t)
	env.extraEvents = []struct {
		msg  maacore.MessageID
		body string
	}{{
		msg:  maacore.MsgSubTaskExtraInfo,
		body: `{"class":"asst::FightTimesTaskPlugin","details":{"current_sanity":88,"max_sanity":135,"report_time":"2026-12-29 18:00:00"},"subtask":"FightTimesTask","taskchain":"Fight","what":"SanityBeforeStage"}`,
	}}
	if _, _, err := service.RunTask(context.Background(), map[string]any{
		"name": "作战", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil); err != nil {
		t.Fatal(err)
	}
	reading, ok, err := service.LatestSanity(context.Background())
	if err != nil || !ok || reading.Current != 88 || reading.Max != 135 {
		t.Fatalf("LatestSanity() = %+v, %v, %v", reading, ok, err)
	}
}

func TestRunTaskValidation(t *testing.T) {
	service, _ := newTestService(t)
	if _, _, err := service.RunTask(context.Background(), "not-a-map", true, nil); err == nil {
		t.Fatal("expected validation error")
	}
}

func TestStopTransitionsCurrentRun(t *testing.T) {
	service, env, _ := newTestServiceWithEnv(t)
	env.holdForever = true

	run, _, err := service.StartGame(context.Background(), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		current, ok := service.runs.Get(run.RunID)
		if ok && current.State == domainrun.StatusRunning {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("run did not start: %+v", current)
		}
		time.Sleep(15 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := service.Stop(ctx); err != nil {
		t.Fatal(err)
	}
	stopped, ok := service.runs.Get(run.RunID)
	if !ok || !stopped.State.Terminal() {
		t.Fatalf("run not terminal after stop: %+v", stopped)
	}
}

func TestRunTimeoutMarksRunFailedAndWaitsForIdle(t *testing.T) {
	service, env, root := newTestServiceWithEnv(t)
	service.cfg.Tuning.TaskTimeout = 150 * time.Millisecond
	service.cfg.Tuning.TaskTimeoutSet = true
	env.holdForever = true

	run, _, err := service.RunTask(context.Background(), map[string]any{
		"name": "作战", "type": "Fight", "params": map[string]any{"stage": "1-7"},
	}, true, nil)
	if err == nil {
		t.Fatal("expected timeout error")
	}
	appErr, ok := apperrors.As(err)
	if !ok || appErr.Code != "MAA_TASK_TIMEOUT" {
		t.Fatalf("expected MAA_TASK_TIMEOUT, got %v", err)
	}
	if !env.stopSettled.Load() {
		t.Fatal("RunTask returned before worker stop settled")
	}
	if run.State != domainrun.StatusFailed {
		t.Fatalf("run state = %s, want failed", run.State)
	}
	if _, err := os.Stat(filepath.Join(root, "data", "maa-execution.lock")); !os.IsNotExist(err) {
		t.Fatalf("lease should be released after timeout: %v", err)
	}
}

func TestRunLongTaskNotTruncatedByDefaultTaskTimeout(t *testing.T) {
	service, env, _ := newTestServiceWithEnv(t)
	service.cfg.Tuning.TaskTimeout = 100 * time.Millisecond
	service.cfg.Tuning.TaskTimeoutSet = true
	service.cfg.Tuning.LongTaskTimeout = 0
	service.cfg.Tuning.LongTaskTimeoutSet = true
	env.delay = 200 * time.Millisecond

	for _, taskType := range []string{"Roguelike", "Reclamation"} {
		run, _, err := service.RunTask(context.Background(), map[string]any{
			"name": taskType, "type": taskType, "params": map[string]any{"theme": "Phantom"},
		}, true, nil)
		if err != nil {
			t.Fatalf("%s unexpectedly failed: %v", taskType, err)
		}
		if run.State != domainrun.StatusSucceeded {
			t.Fatalf("%s state = %s, want succeeded", taskType, run.State)
		}
	}
}

func TestNativeEventStreamStratification(t *testing.T) {
	cases := []struct {
		name string
		ev   maacore.Event
		line string
		want string
	}{
		{
			name: "screencap cost heartbeat is debug",
			ev:   maacore.Event{MessageID: maacore.MsgConnectionInfo, What: "ScreencapCost"},
			want: "debug",
		},
		{
			name: "emulator fps heartbeat is debug",
			ev:   maacore.Event{MessageID: maacore.MsgConnectionInfo, What: "EmulatorFPS"},
			want: "debug",
		},
		{
			name: "other connection info stays stdout",
			ev:   maacore.Event{MessageID: maacore.MsgConnectionInfo, What: "Connected"},
			want: "stdout",
		},
		{
			name: "task chain stopped is warn",
			ev:   maacore.Event{MessageID: maacore.MsgTaskChainStopped},
			want: "warn",
		},
		{
			name: "task chain error is error",
			ev:   maacore.Event{MessageID: maacore.MsgTaskChainError},
			want: "error",
		},
		{
			name: "recruit special tag is warn",
			ev:   maacore.Event{MessageID: maacore.MsgSubTaskExtraInfo, What: "RecruitSpecialTag"},
			want: "warn",
		},
	}
	for _, tc := range cases {
		if got := nativeEventStream(tc.ev, tc.line); got != tc.want {
			t.Errorf("%s: nativeEventStream() = %q, want %q", tc.name, got, tc.want)
		}
	}
}
