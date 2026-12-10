// Package contract owns the Agent API operation registry. The manifest and
// OpenAPI 3.1 document are derived from that single registry so advertised
// actions and generated operations cannot drift apart.
package contract

import "maps"

// APIVersion is the Agent API contract version.
const APIVersion = "2026-07-12"

var agentTaskCommands = []string{
	"startup", "closedown", "fight", "infrast", "recruit", "mall", "award",
	"copilot", "ssscopilot", "paradoxcopilot", "roguelike", "reclamation",
	"depot", "operbox", "activity", "run", "list",
}

// AgentTaskCommands returns the ordered task commands accepted by run_task.
func AgentTaskCommands() []string { return append([]string(nil), agentTaskCommands...) }

// Safety describes the side-effect profile of an operation.
type Safety struct {
	Level                   string   `json:"level"`
	RiskLevel               string   `json:"riskLevel"`
	ReadOnly                bool     `json:"readOnly"`
	Idempotent              bool     `json:"idempotent"`
	MutatesDevice           bool     `json:"mutatesDevice"`
	Destructive             bool     `json:"destructive"`
	ConfirmationRequired    bool     `json:"confirmationRequired"`
	ConfirmationRecommended bool     `json:"confirmationRecommended"`
	SideEffects             []string `json:"sideEffects"`
}

type paramSpec struct {
	Supported bool   `json:"supported"`
	Parameter string `json:"parameter,omitempty"`
	Default   *bool  `json:"default,omitempty"`
}

// Execution describes how an operation runs, how it can be polled or stopped,
// and which idempotency guarantees it provides.
type Execution struct {
	Mode                      string         `json:"mode"`
	SupportsDryRun            bool           `json:"supportsDryRun"`
	DryRun                    paramSpec      `json:"dryRun"`
	SupportsWaitForCompletion bool           `json:"supportsWaitForCompletion"`
	WaitForCompletion         paramSpec      `json:"waitForCompletion"`
	PollAction                string         `json:"pollAction,omitempty"`
	StopAction                string         `json:"stopAction,omitempty"`
	PreflightAction           string         `json:"preflightAction,omitempty"`
	ConflictsWith             []string       `json:"conflictsWith,omitempty"`
	ProducesRun               bool           `json:"producesRun,omitempty"`
	RunLookupAction           string         `json:"runLookupAction,omitempty"`
	Idempotency               map[string]any `json:"idempotency,omitempty"`
}

// Operation is one Agent API action contract.
type Operation struct {
	ID           string
	Method       string
	Path         string
	Description  string
	Advertised   bool
	Tags         []string
	Safety       Safety
	Execution    Execution
	ResponseKind string
	BodySchema   map[string]any
	QuerySchema  map[string]any
	PathSchema   map[string]any
}

type schema = map[string]any

const (
	flagIdempotent uint8 = 1 << iota
	flagMutatesDevice
	flagDestructive
)

func readOnly() Safety {
	return Safety{Level: "read-only", RiskLevel: "read-only", ReadOnly: true, Idempotent: true, SideEffects: []string{}}
}

func lowRisk(flags uint8, effects ...string) Safety {
	return Safety{
		Level: "low-risk-write", RiskLevel: "low-risk-write",
		Idempotent: flags&flagIdempotent != 0, MutatesDevice: flags&flagMutatesDevice != 0,
		Destructive: flags&flagDestructive != 0, SideEffects: effects,
	}
}

func consequential(effects ...string) Safety {
	return Safety{
		Level: "consequential", RiskLevel: "consequential",
		MutatesDevice: true, ConfirmationRequired: true, ConfirmationRecommended: true, SideEffects: effects,
	}
}

func normalizeExecution(exec Execution) Execution {
	if exec.Mode == "" {
		exec.Mode = "request-response"
	}
	if exec.SupportsDryRun {
		exec.DryRun = paramSpec{Supported: true, Parameter: "dryRun"}
	}
	if exec.SupportsWaitForCompletion {
		t := true
		exec.WaitForCompletion = paramSpec{Supported: true, Parameter: "waitForCompletion", Default: &t}
	}
	if exec.ProducesRun && exec.RunLookupAction == "" {
		exec.RunLookupAction = "get_run"
	}
	return exec
}

func runExec(mode string, dryRun, wait, liveOnly, conflict bool, preflight string) Execution {
	idem := schema{
		"supported": true, "required": false, "header": "Idempotency-Key", "scope": "local-instance",
		"namespace": "operationId", "survivesRestart": true, "restartBehavior": "active-runs-become-interrupted",
		"retentionSeconds": 24 * 60 * 60, "retentionMode": "up-to", "maxTerminalRuns": 500,
	}
	if liveOnly {
		idem["appliesWhen"] = schema{"dryRun": false}
	}
	e := Execution{
		Mode: mode, SupportsDryRun: dryRun, SupportsWaitForCompletion: wait,
		PollAction: "get_current_run", StopAction: "stop_task", PreflightAction: preflight,
		ProducesRun: true, Idempotency: idem,
	}
	if conflict {
		e.ConflictsWith = []string{"maa-execution"}
	}
	return e
}

func maintenanceExec() Execution { return runExec("", true, false, false, false, "") }
func masteryExec() Execution {
	return Execution{Mode: "sync-or-background", PollAction: "get_mastery_status", StopAction: "stop_mastery_campaign", ConflictsWith: []string{"maa-execution"}}
}

func obj(props schema, req ...string) schema {
	s := schema{"type": "object", "properties": props}
	if len(req) > 0 {
		s["required"] = req
	}
	return s
}

func objAdd(props schema, additional bool, req ...string) schema {
	s := obj(props, req...)
	s["additionalProperties"] = additional
	return s
}

func defProp(typ string, def any, desc ...string) schema {
	s := schema{"type": typ, "default": def}
	if len(desc) > 0 {
		s["description"] = desc[0]
	}
	return s
}

func numRange(min, max int, def ...int) schema {
	s := schema{"type": "number", "minimum": min, "maximum": max}
	if len(def) > 0 {
		s["default"] = def[0]
	}
	return s
}

func str() schema                          { return schema{"type": "string"} }
func strDesc(d string) schema              { return schema{"type": "string", "description": d} }
func strFmt(f string) schema               { return schema{"type": "string", "format": f} }
func strEnum(v ...string) schema           { return schema{"type": "string", "enum": v} }
func boolProp() schema                     { return schema{"type": "boolean"} }
func boolDef(def bool, d ...string) schema { return defProp("boolean", def, d...) }
func deviceIDProp(d ...string) schema      { return defProp("string", "mumu-la-pluma", d...) }
func freeObj() schema                      { return schema{"type": "object", "additionalProperties": true} }
func arr(items schema) schema              { return schema{"type": "array", "items": items} }
func dryRunBody() schema                   { return obj(schema{"dryRun": boolDef(false)}) }
func idPath() schema                       { return obj(schema{"id": str()}, "id") }
func runIDProp() schema {
	return schema{"type": "string", "format": "uuid", "description": "Server-generated id for one Agent API execution."}
}
func runIDPath() schema { return obj(schema{"runId": runIDProp()}, "runId") }
func intOrStr(def int, d string) schema {
	return schema{"type": []string{"integer", "string"}, "default": def, "description": d}
}

func profileIDProp() schema {
	return schema{"type": "string", "minLength": 1, "maxLength": 64, "pattern": "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", "default": "default", "description": "Saved connection profile id. Explicit connection fields override values loaded from this profile."}
}

func idempotencyKeyProp() schema {
	return schema{"type": "string", "minLength": 1, "maxLength": 128, "pattern": "^[A-Za-z0-9][A-Za-z0-9._~:-]{0,127}$", "description": "Client-generated key that identifies one logical execution request."}
}

func connObj(extra schema, req ...string) schema {
	props := schema{"profileId": profileIDProp(), "adbPath": str(), "address": str()}
	maps.Copy(props, extra)
	return obj(props, req...)
}

func clientObj(extra schema) schema {
	props := schema{"profileId": profileIDProp(), "clientType": str()}
	maps.Copy(props, extra)
	return obj(props)
}
