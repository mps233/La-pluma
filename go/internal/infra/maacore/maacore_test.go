package maacore

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fakeAPI struct {
	mu          sync.Mutex
	userDir     string
	resources   []string
	staticOpts  map[StaticOptionKey]string
	instOpts    map[InstanceOptionKey]string
	version     string
	connected   bool
	running     atomic.Bool
	nextTaskID  int32
	nextAsyncID int32
	cb          CallbackFunc
	tasks       []struct {
		id     TaskID
		typ    string
		params string
	}
	onStart   func(f *fakeAPI)
	onConnect func(f *fakeAPI, id AsyncID, adb, addr, cfg string)
	onStop    func(f *fakeAPI)
	closed    bool
	destroyed bool
}

func newFakeAPI() *fakeAPI {
	return &fakeAPI{
		version:    "v6.23.5",
		staticOpts: map[StaticOptionKey]string{},
		instOpts:   map[InstanceOptionKey]string{},
	}
}

func (f *fakeAPI) SetUserDir(path string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.userDir = path
	return true
}

func (f *fakeAPI) LoadResource(path string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.resources = append(f.resources, path)
	return true
}

func (f *fakeAPI) SetStaticOption(key StaticOptionKey, value string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.staticOpts[key] = value
	return true
}

func (f *fakeAPI) CreateEx(cb CallbackFunc) (uintptr, func(), error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.cb = cb
	return 0x1001, func() {}, nil
}

func (f *fakeAPI) Destroy(handle uintptr) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.destroyed = true
}

func (f *fakeAPI) SetInstanceOption(handle uintptr, key InstanceOptionKey, value string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.instOpts[key] = value
	return true
}

func (f *fakeAPI) AppendTask(handle uintptr, taskType, paramsJSON string) TaskID {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextTaskID++
	id := TaskID(f.nextTaskID)
	f.tasks = append(f.tasks, struct {
		id     TaskID
		typ    string
		params string
	}{id: id, typ: taskType, params: paramsJSON})
	return id
}

func (f *fakeAPI) SetTaskParams(handle uintptr, id TaskID, paramsJSON string) bool { return true }

func (f *fakeAPI) Start(handle uintptr) bool {
	if !f.running.CompareAndSwap(false, true) {
		return false
	}
	if f.onStart != nil {
		go f.onStart(f)
	}
	return true
}

func (f *fakeAPI) Stop(handle uintptr) bool {
	if f.onStop != nil {
		go f.onStop(f)
		return true
	}
	f.running.Store(false)
	return true
}

func (f *fakeAPI) Running(handle uintptr) bool {
	return f.running.Load()
}

func (f *fakeAPI) Connected(handle uintptr) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.connected
}

func (f *fakeAPI) BackToHome(handle uintptr) bool { return true }

func (f *fakeAPI) AsyncConnect(handle uintptr, adbPath, address, config string, block bool) AsyncID {
	f.mu.Lock()
	f.nextAsyncID++
	id := AsyncID(f.nextAsyncID)
	onConnect := f.onConnect
	f.mu.Unlock()
	if onConnect != nil {
		go onConnect(f, id, adbPath, address, config)
	}
	return id
}

func (f *fakeAPI) GetVersion() string { return f.version }
func (f *fakeAPI) Close() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.closed = true
	return nil
}

func TestCoreOpenVersionAndSessionConnect(t *testing.T) {
	api := newFakeAPI()
	api.onConnect = func(f *fakeAPI, id AsyncID, adb, addr, cfg string) {
		time.Sleep(10 * time.Millisecond)
		f.mu.Lock()
		f.connected = true
		cb := f.cb
		f.mu.Unlock()
		payload, _ := json.Marshal(map[string]any{
			"what":          "Connect",
			"async_call_id": int32(id),
			"details":       map[string]any{"ret": true, "uuid": "dev-1"},
		})
		cb(MsgAsyncCallInfo, string(payload))
	}

	tmp := t.TempDir()
	resDir := filepath.Join(tmp, "resource")
	if err := os.MkdirAll(filepath.Join(resDir, "tasks"), 0o755); err != nil {
		t.Fatal(err)
	}
	core, err := OpenWithAPI(api, CoreConfig{
		UserDir:     filepath.Join(tmp, "state"),
		ResourceDir: resDir,
		StaticOptions: map[StaticOptionKey]string{
			StaticOptionCpuOCR: "true",
		},
	})
	if err != nil {
		t.Fatalf("OpenWithAPI: %v", err)
	}
	defer core.Close()

	ver, err := core.Version()
	if err != nil || ver != "v6.23.5" {
		t.Fatalf("Version() = %q, %v; want v6.23.5", ver, err)
	}
	if len(api.resources) != 1 || api.resources[0] != tmp {
		t.Fatalf("expected normalized resource root %q, got %v", tmp, api.resources)
	}

	sess, err := core.NewSession(SessionOptions{
		Options: map[InstanceOptionKey]string{InstanceOptionTouchMode: "maatouch"},
	})
	if err != nil {
		t.Fatalf("NewSession: %v", err)
	}
	defer sess.Close()

	res, err := sess.Connect(context.Background(), ConnectConfig{
		ADBPath: "/usr/bin/adb",
		Address: "127.0.0.1:16384",
		Config:  "General",
	})
	if err != nil || !res.OK {
		t.Fatalf("Connect failed: res=%+v err=%v", res, err)
	}
	connected, err := sess.Connected()
	if err != nil || !connected {
		t.Fatalf("Connected() = %v, %v; want true", connected, err)
	}
}

func TestRunBatchEnforcesDoubleBarrier(t *testing.T) {
	api := newFakeAPI()
	var idleReleased atomic.Bool
	api.onStart = func(f *fakeAPI) {
		f.mu.Lock()
		cb := f.cb
		tasks := append([]struct {
			id     TaskID
			typ    string
			params string
		}{}, f.tasks...)
		f.mu.Unlock()

		for _, tk := range tasks {
			startPayload, _ := json.Marshal(map[string]any{"taskid": tk.id, "taskchain": tk.typ})
			cb(MsgTaskChainStart, string(startPayload))
			donePayload, _ := json.Marshal(map[string]any{"taskid": tk.id, "taskchain": tk.typ})
			cb(MsgTaskChainCompleted, string(donePayload))
		}
		cb(MsgAllTasksCompleted, `{}`)
		// Simulate MaaCore worker thread staying Running=true briefly AFTER AllTasksCompleted.
		time.Sleep(60 * time.Millisecond)
		idleReleased.Store(true)
		f.running.Store(false)
	}

	core, err := OpenWithAPI(api, CoreConfig{})
	if err != nil {
		t.Fatal(err)
	}
	defer core.Close()

	sess, err := core.NewSession(SessionOptions{})
	if err != nil {
		t.Fatal(err)
	}
	sess.idlePollPeriod = 5 * time.Millisecond
	defer sess.Close()

	var seen []MessageID
	outcomes, err := sess.RunBatch(context.Background(), []TaskSpec{
		{Type: "StartUp", Params: json.RawMessage(`{"client_type":"Official"}`)},
		{Type: "Award", Params: json.RawMessage(`{}`)},
	}, func(ev Event) {
		seen = append(seen, ev.MessageID)
	})
	if err != nil {
		t.Fatalf("RunBatch error: %v", err)
	}
	if !idleReleased.Load() {
		t.Fatalf("RunBatch returned BEFORE AsstRunning() became false (idle barrier violated)")
	}
	if len(outcomes) != 2 || !outcomes[0].Succeeded || !outcomes[1].Succeeded {
		t.Fatalf("unexpected outcomes: %+v", outcomes)
	}
	if len(seen) < 4 {
		t.Fatalf("expected >=4 events, got %d", len(seen))
	}
}

func TestRunBatchStopWaitsForIdleBarrier(t *testing.T) {
	api := newFakeAPI()
	var stopSettled atomic.Bool
	api.onStart = func(f *fakeAPI) {
		f.mu.Lock()
		cb := f.cb
		id := f.tasks[0].id
		f.mu.Unlock()
		payload, _ := json.Marshal(map[string]any{"taskid": id, "taskchain": "Fight"})
		cb(MsgTaskChainStart, string(payload))
	}
	api.onStop = func(f *fakeAPI) {
		time.Sleep(40 * time.Millisecond)
		f.mu.Lock()
		cb := f.cb
		id := f.tasks[0].id
		f.mu.Unlock()
		payload, _ := json.Marshal(map[string]any{"taskid": id, "taskchain": "Fight"})
		cb(MsgTaskChainStopped, string(payload))
		stopSettled.Store(true)
		f.running.Store(false)
	}

	core, err := OpenWithAPI(api, CoreConfig{})
	if err != nil {
		t.Fatal(err)
	}
	defer core.Close()
	sess, err := core.NewSession(SessionOptions{})
	if err != nil {
		t.Fatal(err)
	}
	sess.idlePollPeriod = 5 * time.Millisecond
	defer sess.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()

	_, err = sess.RunBatch(ctx, []TaskSpec{{Type: "Fight", Params: json.RawMessage(`{"stage":"1-7"}`)}}, nil)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded, got %v", err)
	}
	if !stopSettled.Load() {
		t.Fatalf("RunBatch returned before Stop settled AsstRunning()==false")
	}
}

func TestFindLibraryForOS(t *testing.T) {
	tmp := t.TempDir()
	macLib := filepath.Join(tmp, "Contents", "Frameworks", "libMaaCore.dylib")
	if err := os.MkdirAll(filepath.Dir(macLib), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(macLib, []byte("dylib"), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := FindLibraryForOS(tmp, "darwin")
	if err != nil || got != macLib {
		t.Fatalf("FindLibraryForOS(darwin) = %q, %v; want %q", got, err, macLib)
	}
	if _, err := FindLibraryForOS(tmp, "windows"); !errors.Is(err, ErrCoreNotFound) {
		t.Fatalf("expected ErrCoreNotFound for windows, got %v", err)
	}
}

type imageFakeAPI struct {
	*fakeAPI
	png []byte
	ok  bool
}

func (f *imageFakeAPI) GetImage(uintptr) ([]byte, bool) {
	return f.png, f.ok
}

func TestSessionGetImage(t *testing.T) {
	t.Run("supported", func(t *testing.T) {
		pngBytes := []byte("\x89PNG\r\n\x1a\nfake-frame")
		api := &imageFakeAPI{fakeAPI: &fakeAPI{}, png: pngBytes, ok: true}
		core, err := OpenWithAPI(api, CoreConfig{})
		if err != nil {
			t.Fatal(err)
		}
		defer core.Close()

		sess, err := core.NewSession(SessionOptions{})
		if err != nil {
			t.Fatal(err)
		}
		got, err := sess.GetImage()
		if err != nil {
			t.Fatalf("GetImage() unexpected error: %v", err)
		}
		if string(got) != string(pngBytes) {
			t.Fatalf("GetImage() = %q, want %q", got, pngBytes)
		}

		api.ok = false
		if _, err := sess.GetImage(); err == nil {
			t.Fatalf("expected error when GetImage returns false")
		}

		sess.Close()
		if _, err := sess.GetImage(); !errors.Is(err, ErrSessionClosed) {
			t.Fatalf("expected ErrSessionClosed after Close, got %v", err)
		}
	})

	t.Run("unsupported", func(t *testing.T) {
		core, err := OpenWithAPI(&fakeAPI{}, CoreConfig{})
		if err != nil {
			t.Fatal(err)
		}
		defer core.Close()

		sess, err := core.NewSession(SessionOptions{})
		if err != nil {
			t.Fatal(err)
		}
		defer sess.Close()
		if _, err := sess.GetImage(); err == nil {
			t.Fatalf("expected error when native API does not implement ImageAPI")
		}
	})
}
