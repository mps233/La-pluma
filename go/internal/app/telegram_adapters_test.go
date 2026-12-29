package app

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/mps233/la-pluma/go/internal/app/notifications"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
)

type telegramTestTransport struct {
	stdinW  *io.PipeWriter
	stdoutR *io.PipeReader
	cancel  context.CancelFunc
	doneCh  chan struct{}
}

func (p *telegramTestTransport) Stdin() io.Writer  { return p.stdinW }
func (p *telegramTestTransport) Stdout() io.Reader { return p.stdoutR }
func (p *telegramTestTransport) Kill() error {
	p.cancel()
	_ = p.stdinW.Close()
	_ = p.stdoutR.Close()
	return nil
}
func (p *telegramTestTransport) Wait() error { <-p.doneCh; return nil }

type telegramMockAPI struct {
	mu          sync.Mutex
	cb          maacore.CallbackFunc
	connected   bool
	running     atomic.Bool
	nextTaskID  int32
	nextAsyncID int32
	tasks       []maacore.TaskID
}

func (m *telegramMockAPI) SetUserDir(string) bool                               { return true }
func (m *telegramMockAPI) LoadResource(string) bool                             { return true }
func (m *telegramMockAPI) SetStaticOption(maacore.StaticOptionKey, string) bool { return true }
func (m *telegramMockAPI) SetInstanceOption(uintptr, maacore.InstanceOptionKey, string) bool {
	return true
}
func (m *telegramMockAPI) SetTaskParams(uintptr, maacore.TaskID, string) bool { return true }
func (m *telegramMockAPI) BackToHome(uintptr) bool                            { return true }
func (m *telegramMockAPI) GetVersion() string                                 { return "v6.23.5" }
func (m *telegramMockAPI) Close() error                                       { return nil }
func (m *telegramMockAPI) Destroy(uintptr)                                    {}
func (m *telegramMockAPI) CreateEx(cb maacore.CallbackFunc) (uintptr, func(), error) {
	m.mu.Lock()
	m.cb = cb
	m.mu.Unlock()
	return 1, func() {}, nil
}
func (m *telegramMockAPI) AppendTask(uintptr, string, string) maacore.TaskID {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.nextTaskID++
	id := maacore.TaskID(m.nextTaskID)
	m.tasks = append(m.tasks, id)
	return id
}
func (m *telegramMockAPI) Start(uintptr) bool {
	if !m.running.CompareAndSwap(false, true) {
		return false
	}
	go func() {
		m.mu.Lock()
		cb := m.cb
		ids := append([]maacore.TaskID{}, m.tasks...)
		m.tasks = nil
		m.mu.Unlock()
		for _, id := range ids {
			b, _ := json.Marshal(map[string]any{"taskid": id, "taskchain": "Fight"})
			cb(maacore.MsgTaskChainCompleted, string(b))
		}
		cb(maacore.MsgAllTasksCompleted, `{}`)
		m.running.Store(false)
	}()
	return true
}
func (m *telegramMockAPI) Stop(uintptr) bool    { m.running.Store(false); return true }
func (m *telegramMockAPI) Running(uintptr) bool { return m.running.Load() }
func (m *telegramMockAPI) Connected(uintptr) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.connected
}
func (m *telegramMockAPI) AsyncConnect(uintptr, string, string, string, bool) maacore.AsyncID {
	m.mu.Lock()
	m.nextAsyncID++
	id := maacore.AsyncID(m.nextAsyncID)
	m.mu.Unlock()
	go func() {
		m.mu.Lock()
		m.connected = true
		cb := m.cb
		m.mu.Unlock()
		b, _ := json.Marshal(map[string]any{"what": "Connect", "async_call_id": int32(id), "details": map[string]any{"ret": true}})
		cb(maacore.MsgAsyncCallInfo, string(b))
	}()
	return id
}

func newMockTelegramWorker() *maaworker.Client {
	return maaworker.NewClient(func() (maaworker.Transport, error) {
		inR, inW := io.Pipe()
		outR, outW := io.Pipe()
		ctx, cancel := context.WithCancel(context.Background())
		doneCh := make(chan struct{})
		go func() {
			defer close(doneCh)
			defer outW.Close()
			_ = maaworker.RunServer(ctx, inR, outW, func(cfg maacore.CoreConfig) (*maacore.Core, error) {
				return maacore.OpenWithAPI(&telegramMockAPI{}, cfg)
			})
		}()
		return &telegramTestTransport{stdinW: inW, stdoutR: outR, cancel: cancel, doneCh: doneCh}, nil
	})
}

func TestTelegramHandlerExecuteTaskCreatesRun(t *testing.T) {
	root := t.TempDir()
	application, err := New(config.Config{Paths: config.Paths{
		DataDir:  filepath.Join(root, "data"),
		CacheDir: filepath.Join(root, "cache"),
	}}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	application.MAAService.SetWorker(newMockTelegramWorker())
	t.Cleanup(func() { _ = application.Close(context.Background()) })

	if application.Bot == nil || application.Bot.Running() {
		t.Fatalf("disabled Telegram bot should not poll: %#v", application.Bot)
	}

	handler := telegramCommandHandler{app: application}
	err = handler.ExecuteTask(context.Background(), notifications.TaskRequest{
		Command: "fight", Args: []string{"1-7"}, TaskName: "刷关卡 1-7", TaskType: "combat",
	})
	if err != nil {
		t.Fatal(err)
	}
	if runs := application.Runs.List(); len(runs) != 1 {
		t.Fatalf("runs = %#v", runs)
	}
}

func TestTelegramHandlerStopWhenIdle(t *testing.T) {
	root := t.TempDir()
	application, err := New(config.Config{Paths: config.Paths{
		DataDir:  filepath.Join(root, "data"),
		CacheDir: filepath.Join(root, "cache"),
	}}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = application.Close(context.Background()) })

	handler := telegramCommandHandler{app: application}
	result := handler.StopTask(context.Background())
	if result.Success {
		t.Fatalf("idle stop = %+v", result)
	}
}
