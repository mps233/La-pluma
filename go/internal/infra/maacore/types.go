package maacore

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// MessageID corresponds to MaaCore's AsstMsg enum.
type MessageID int32

const (
	MsgInternalError     MessageID = 0
	MsgInitFailed        MessageID = 1
	MsgConnectionInfo    MessageID = 2
	MsgAllTasksCompleted MessageID = 3
	MsgAsyncCallInfo     MessageID = 4
	MsgDestroyed         MessageID = 5

	MsgTaskChainError     MessageID = 10000
	MsgTaskChainStart     MessageID = 10001
	MsgTaskChainCompleted MessageID = 10002
	MsgTaskChainExtraInfo MessageID = 10003
	MsgTaskChainStopped   MessageID = 10004

	MsgSubTaskError     MessageID = 20000
	MsgSubTaskStart     MessageID = 20001
	MsgSubTaskCompleted MessageID = 20002
	MsgSubTaskExtraInfo MessageID = 20003
	MsgSubTaskStopped   MessageID = 20004

	MsgReportRequest MessageID = 30000
)

func (m MessageID) String() string {
	switch m {
	case MsgInternalError:
		return "InternalError"
	case MsgInitFailed:
		return "InitFailed"
	case MsgConnectionInfo:
		return "ConnectionInfo"
	case MsgAllTasksCompleted:
		return "AllTasksCompleted"
	case MsgAsyncCallInfo:
		return "AsyncCallInfo"
	case MsgDestroyed:
		return "Destroyed"
	case MsgTaskChainError:
		return "TaskChainError"
	case MsgTaskChainStart:
		return "TaskChainStart"
	case MsgTaskChainCompleted:
		return "TaskChainCompleted"
	case MsgTaskChainExtraInfo:
		return "TaskChainExtraInfo"
	case MsgTaskChainStopped:
		return "TaskChainStopped"
	case MsgSubTaskError:
		return "SubTaskError"
	case MsgSubTaskStart:
		return "SubTaskStart"
	case MsgSubTaskCompleted:
		return "SubTaskCompleted"
	case MsgSubTaskExtraInfo:
		return "SubTaskExtraInfo"
	case MsgSubTaskStopped:
		return "SubTaskStopped"
	case MsgReportRequest:
		return "ReportRequest"
	default:
		return fmt.Sprintf("Unknown(%d)", int32(m))
	}
}

func (m MessageID) IsTaskChainTerminal() bool {
	switch m {
	case MsgTaskChainCompleted, MsgTaskChainError, MsgTaskChainStopped:
		return true
	default:
		return false
	}
}

// StaticOptionKey corresponds to MaaCore's AsstStaticOptionKey enum.
type StaticOptionKey int32

const (
	StaticOptionInvalid StaticOptionKey = 0
	StaticOptionCpuOCR  StaticOptionKey = 1
	StaticOptionGpuOCR  StaticOptionKey = 2
)

// InstanceOptionKey corresponds to MaaCore's InstanceOptionKey enum.
type InstanceOptionKey int32

const (
	InstanceOptionTouchMode           InstanceOptionKey = 2
	InstanceOptionDeploymentWithPause InstanceOptionKey = 3
	InstanceOptionAdbLiteEnabled      InstanceOptionKey = 4
	InstanceOptionKillAdbOnExit       InstanceOptionKey = 5
	InstanceOptionClientType          InstanceOptionKey = 6
)

type TaskID int32
type AsyncID int32

// Event is a single callback delivered by MaaCore.
type Event struct {
	MessageID MessageID       `json:"messageId"`
	Type      string          `json:"type"`
	What      string          `json:"what,omitempty"`
	TaskChain string          `json:"taskchain,omitempty"`
	TaskID    TaskID          `json:"taskid,omitempty"`
	Details   json.RawMessage `json:"details,omitempty"`
	Raw       json.RawMessage `json:"raw,omitempty"`
	Sequence  uint64          `json:"sequence"`
}

// AsyncResult is the resolved outcome of an AsstAsync* call.
type AsyncResult struct {
	ID      AsyncID
	What    string
	OK      bool
	Details json.RawMessage
}

// CoreConfig configures opening a MaaCore shared library.
type CoreConfig struct {
	LibraryPath     string
	UserDir         string
	ResourceDir     string
	UserResourceDir string
	StaticOptions   map[StaticOptionKey]string
}

// SessionOptions configures a new MaaCore session handle.
type SessionOptions struct {
	Options         map[InstanceOptionKey]string
	EventBufferSize int
}

// ConnectConfig configures AsstAsyncConnect.
type ConnectConfig struct {
	ADBPath string
	Address string
	Config  string
}

var (
	ErrCoreNotFound        = errors.New("maacore: shared library not found")
	ErrCoreClosed          = errors.New("maacore: core is closed")
	ErrSessionClosed       = errors.New("maacore: session is closed")
	ErrBusy                = errors.New("maacore: session is busy")
	ErrRejected            = errors.New("maacore: native call rejected")
	ErrUnsupportedPlatform = errors.New("maacore: unsupported platform")
	ErrUnsupportedSymbol   = errors.New("maacore: native symbol not available in this MaaCore version")
	ErrInvalidInput        = errors.New("maacore: invalid input")
)

// LibraryFileName returns the platform-native MaaCore dynamic library filename.
func LibraryFileName(goos string) string {
	switch goos {
	case "darwin":
		return "libMaaCore.dylib"
	case "windows":
		return "MaaCore.dll"
	case "linux":
		return "libMaaCore.so"
	default:
		return "libMaaCore.so"
	}
}

// FindLibrary searches coreDir (and common nested bin/lib/Frameworks subdirectories)
// for the platform-native MaaCore dynamic library.
func FindLibrary(coreDir string) (string, error) {
	return FindLibraryForOS(coreDir, runtime.GOOS)
}

// FindLibraryForOS locates the MaaCore dynamic library for the given GOOS.
func FindLibraryForOS(coreDir, goos string) (string, error) {
	root := strings.TrimSpace(coreDir)
	if root == "" {
		return "", ErrCoreNotFound
	}
	// Direct file path.
	if info, err := os.Stat(root); err == nil && !info.IsDir() {
		return root, nil
	}
	name := LibraryFileName(goos)
	candidates := []string{
		filepath.Join(root, name),
		filepath.Join(root, "lib", name),
		filepath.Join(root, "bin", name),
		filepath.Join(root, "Frameworks", name),
		filepath.Join(root, "MAA.app", "Contents", "Frameworks", name),
		filepath.Join(root, "Contents", "Frameworks", name),
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	// Shallow walk up to 3 levels in case an archive extracted a versioned top-level dir.
	var found string
	rootDepth := strings.Count(filepath.Clean(root), string(os.PathSeparator))
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			depth := strings.Count(filepath.Clean(p), string(os.PathSeparator)) - rootDepth
			if depth > 3 {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.EqualFold(d.Name(), name) {
			found = p
			return filepath.SkipAll
		}
		return nil
	})
	if found != "" {
		return found, nil
	}
	return "", fmt.Errorf("%w: %s not found under %s", ErrCoreNotFound, name, root)
}
