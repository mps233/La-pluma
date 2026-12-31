package maaworker

import (
	"encoding/json"

	"github.com/mps233/la-pluma/go/internal/infra/maacore"
)

const (
	MethodPing     = "ping"
	MethodVersion  = "version"
	MethodRunBatch = "run_batch"
	MethodStop     = "stop"
	MethodGetImage = "get_image"
	MethodEvalOCR  = "eval_ocr"
	MethodShutdown = "shutdown"
)

// CoreInitParams configures how the worker opens MaaCore.
type CoreInitParams struct {
	CoreDir         string `json:"coreDir"`
	ResourceDir     string `json:"resourceDir"`
	UserResourceDir string `json:"userResourceDir,omitempty"`
	StateDir        string `json:"stateDir"`
	GPUOCR          string `json:"gpuOcr,omitempty"`
}

// ConnectionParams describes the target device connection for a batch.
type ConnectionParams struct {
	ADBPath             string                     `json:"adbPath"`
	Address             string                     `json:"address"`
	Config              string                     `json:"config,omitempty"`
	TouchMode           string                     `json:"touchMode,omitempty"`
	ClientType          string                     `json:"clientType,omitempty"`
	GPUOCR              string                     `json:"gpuOcr,omitempty"`
	DeploymentWithPause bool                       `json:"deploymentWithPause,omitempty"`
	AdbLiteEnabled      bool                       `json:"adbLiteEnabled,omitempty"`
	ConnectionExtras    map[string]json.RawMessage `json:"connectionExtras,omitempty"`
}

// EvalOCRRequest runs MaaCore's offline OCR compatibility evaluation inside an isolated worker.
type EvalOCRRequest struct {
	Core        CoreInitParams `json:"core"`
	RequestJSON string         `json:"requestJson"`
}

// EvalOCRResponse summarizes an AsstEvalOcr invocation.
type EvalOCRResponse struct {
	OK bool `json:"ok"`
}

// GetImageResponse carries a cached PNG frame from the resident MaaCore session.
type GetImageResponse struct {
	PNG []byte `json:"png"`
}

// RunBatchRequest is sent to the worker to execute a sequence of MaaCore tasks.
type RunBatchRequest struct {
	Core             CoreInitParams     `json:"core"`
	Connection       ConnectionParams   `json:"connection"`
	Tasks            []maacore.TaskSpec `json:"tasks"`
	LoadUserResource bool               `json:"loadUserResource,omitempty"`
	TaskName         string             `json:"taskName,omitempty"`
}

// TaskOutcomeWire mirrors maacore.TaskOutcome for JSON transport.
type TaskOutcomeWire struct {
	TaskID        maacore.TaskID `json:"taskId"`
	TerminalEvent maacore.Event  `json:"terminalEvent"`
	Succeeded     bool           `json:"succeeded"`
	Stopped       bool           `json:"stopped"`
	Failed        bool           `json:"failed"`
}

// RunBatchResponse summarizes a completed batch.
type RunBatchResponse struct {
	Outcomes  []TaskOutcomeWire `json:"outcomes"`
	Stopped   bool              `json:"stopped,omitempty"`
	Failed    bool              `json:"failed,omitempty"`
	Error     string            `json:"error,omitempty"`
	ErrorKind string            `json:"errorKind,omitempty"`
}

// VersionResponse is returned by MethodVersion.
type VersionResponse struct {
	Version     string `json:"version"`
	LibraryPath string `json:"libraryPath,omitempty"`
}

// Request is one JSON-RPC line from supervisor to worker.
type Request struct {
	ID     uint64          `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params,omitempty"`
}

// Message is one JSON-RPC line from worker to supervisor (either a streamed
// event notification with Kind=="event" or a response with Kind=="response").
type Message struct {
	Kind      string          `json:"kind"`
	ID        uint64          `json:"id,omitempty"`
	Result    json.RawMessage `json:"result,omitempty"`
	Error     string          `json:"error,omitempty"`
	ErrorCode string          `json:"errorCode,omitempty"`
	Event     *maacore.Event  `json:"event,omitempty"`
}
