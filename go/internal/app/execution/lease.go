package execution

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const leaseVersion = 1

type Owner struct {
	Version   int     `json:"version"`
	Token     string  `json:"token"`
	PID       int     `json:"pid"`
	Host      string  `json:"host"`
	Source    string  `json:"source"`
	TaskName  *string `json:"taskName"`
	Command   *string `json:"command"`
	RunID     *string `json:"runId"`
	StartedAt string  `json:"startedAt"`
}

type Request struct {
	Source   string
	TaskName *string
	Command  *string
	RunID    *string
}

type Lease struct {
	Owner    Owner
	lockPath string
	manager  *Manager
	released bool
	mu       sync.Mutex
}

type Snapshot struct {
	State    string `json:"state"`
	LockPath string `json:"lockPath"`
	Owner    *Owner `json:"owner"`
}

type Manager struct {
	mu              sync.Mutex
	lockPath        string
	host            string
	logger          *slog.Logger
	admissionClosed bool
	admissionReason string
	active          *Lease
	now             func() time.Time
}

func NewManager(lockPath, host string, logger *slog.Logger) *Manager {
	if host == "" {
		host = "unknown-host"
	}
	if logger == nil {
		logger = slog.Default()
	}
	return &Manager{lockPath: lockPath, host: host, logger: logger, now: func() time.Time { return time.Now().UTC() }}
}

func (m *Manager) Acquire(ctx context.Context, req Request) (*Lease, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.admissionClosed {
		return nil, apperrors.WithStatus("MAA_EXECUTION_SHUTTING_DOWN", "服务正在关闭，不再接受新的 MAA 执行", 503, true, map[string]any{"reason": m.admissionReason})
	}
	if m.active != nil && !m.active.released {
		return nil, busyError(&m.active.Owner)
	}
	if err := jsonstore.EnsureDir(filepath.Dir(m.lockPath)); err != nil {
		return nil, apperrors.WithStatus("MAA_EXECUTION_LOCK_FAILED", "无法创建 MAA 执行锁目录", 500, true, map[string]any{"error": err.Error()})
	}
	token, err := newToken()
	if err != nil {
		return nil, apperrors.WithStatus("MAA_EXECUTION_LOCK_FAILED", "无法创建 MAA 执行锁", 500, true, nil)
	}
	source := req.Source
	if source == "" {
		source = "maa-command"
	}
	owner := Owner{
		Version: leaseVersion, Token: token, PID: os.Getpid(), Host: m.host, Source: source,
		TaskName: req.TaskName, Command: req.Command, RunID: req.RunID, StartedAt: m.now().UTC().Format(time.RFC3339Nano),
	}
	for range 3 {
		current, state := m.readLocked()
		switch state {
		case lockMissing:
			if err := m.publishLocked(owner); err != nil {
				if os.IsExist(err) {
					continue
				}
				return nil, apperrors.WithStatus("MAA_EXECUTION_LOCK_FAILED", "无法发布 MAA 执行锁", 500, true, map[string]any{"error": err.Error()})
			}
			lease := &Lease{Owner: owner, lockPath: m.lockPath, manager: m}
			m.active = lease
			return lease, nil
		case lockInvalid, lockUnreadable:
			return nil, busyError(nil)
		case lockPresent:
			if current.Host != m.host || processAlive(current.PID) {
				return nil, busyError(current)
			}
			if cur, st := m.readLocked(); st == lockPresent && cur.Token == current.Token {
				if err := os.Remove(m.lockPath); err != nil {
					m.logger.Warn("remove stale MAA lease", "error", err)
				}
			}
		}
	}
	return nil, busyError(nil)
}

func (l *Lease) Release() error {
	if l == nil || l.manager == nil {
		return nil
	}
	l.mu.Lock()
	if l.released {
		l.mu.Unlock()
		return nil
	}
	l.released = true
	l.mu.Unlock()
	m := l.manager
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.active == l {
		m.active = nil
	}
	if cur, st := m.readLocked(); st == lockPresent && cur.Token == l.Owner.Token {
		if err := os.Remove(m.lockPath); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

func (m *Manager) CloseAdmission(reason string) {
	m.mu.Lock()
	m.admissionClosed, m.admissionReason = true, reason
	m.mu.Unlock()
}

func (m *Manager) Status() Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	owner, state := m.readLocked()
	s := Snapshot{LockPath: m.lockPath}
	switch state {
	case lockMissing:
		s.State = "free"
	case lockInvalid, lockUnreadable:
		s.State = "unknown"
	case lockPresent:
		if owner.Host != m.host || processAlive(owner.PID) {
			s.State = "held"
		} else {
			s.State = "stale"
		}
		s.Owner = owner
	}
	return s
}

func (m *Manager) WithLease(ctx context.Context, req Request, fn func(*Lease) error) error {
	lease, err := m.Acquire(ctx, req)
	if err != nil {
		return err
	}
	defer lease.Release()
	return fn(lease)
}

type lockState int

const (
	lockMissing lockState = iota
	lockPresent
	lockInvalid
	lockUnreadable
)

func (m *Manager) readLocked() (*Owner, lockState) {
	data, err := os.ReadFile(m.lockPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, lockMissing
		}
		return nil, lockUnreadable
	}
	var owner Owner
	if err := json.Unmarshal(data, &owner); err != nil || owner.PID <= 0 ||
		(owner.Version != 0 && owner.Version != leaseVersion) ||
		(owner.Version == leaseVersion && (owner.Token == "" || owner.Host == "" || owner.StartedAt == "")) {
		return nil, lockInvalid
	}
	return &owner, lockPresent
}

func (m *Manager) publishLocked(owner Owner) error {
	data, err := json.Marshal(owner)
	if err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(m.lockPath), ".maa-lease-*.tmp")
	if err != nil {
		return err
	}
	tempName := temp.Name()
	defer os.Remove(tempName)
	if err = temp.Chmod(0o600); err == nil {
		_, err = temp.Write(data)
	}
	if err == nil {
		err = temp.Sync()
	}
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Link(tempName, m.lockPath)
}

func busyError(owner *Owner) *apperrors.Error {
	msg, details := "MAA 正在被其他任务使用", map[string]any{"owner": nil}
	if owner != nil {
		if owner.TaskName != nil && *owner.TaskName != "" {
			msg = "MAA 正在执行：" + *owner.TaskName
		}
		details["owner"] = owner
	}
	return apperrors.WithStatus("MAA_EXECUTION_BUSY", msg, 409, true, details)
}

func newToken() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
