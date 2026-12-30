// Package mcpapi implements a zero-dependency MCP (Model Context Protocol)
// Streamable HTTP handler that exposes La Pluma's Agent API contract as MCP
// Tools and Resources.
package mcpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/mps233/la-pluma/go/internal/contract"
)

const (
	defaultProtocolVersion = "2025-03-26"
	maxRequestBodyBytes    = 4 << 20 // 4 MiB

	jsonRPCVersion = "2.0"

	errCodeParseError     = -32700
	errCodeInvalidRequest = -32600
	errCodeMethodNotFound = -32601
	errCodeInvalidParams  = -32602
	errCodeInternalError  = -32603
)

const serverInstructions = "La Pluma controls Arknights / MAA automation. " +
	"Start by inspecting state via la_pluma_get_status (with slim=true) or the lapluma://status and lapluma://runs/current resources. " +
	"Before calling consequential actions that control the device or consume in-game resources (sanity, medicine, originium, mastery materials), " +
	"always run with dryRun=true (when supported) or the corresponding preflight tool first, present the exact plan and cost to the user, and wait for explicit user confirmation before live execution."

var supportedProtocolVersions = map[string]struct{}{
	"2025-03-26": {},
	"2025-06-18": {},
	"2024-11-05": {},
}

// Handler serves MCP Streamable HTTP (stateless JSON) requests backed by La
// Pluma's Agent API handler.
type Handler struct {
	agentHandler http.Handler
	logger       *slog.Logger
	tools        []mcpTool
	toolByName   map[string]toolBinding
	resources    []mcpResource
	resourcePath map[string]string
}

type mcpResource struct {
	URI         string `json:"uri"`
	Name        string `json:"name"`
	Description string `json:"description"`
	MimeType    string `json:"mimeType"`
}

// New creates a new stateless MCP Streamable HTTP handler wrapping agentHandler.
func New(agentHandler http.Handler, logger *slog.Logger) *Handler {
	if logger == nil {
		logger = slog.Default()
	}
	tools, toolByName := buildToolCatalog()
	resources := []mcpResource{
		{
			URI:         "lapluma://manifest",
			Name:        "La Pluma Agent API Manifest",
			Description: "AI-readable manifest of all advertised La Pluma Agent API operations, schemas, safety profiles, and auth schemes.",
			MimeType:    "application/json",
		},
		{
			URI:         "lapluma://status",
			Name:        "La Pluma Status (Slim)",
			Description: "Compact summary of La Pluma API version, MAA version, and current task status without ADB/WebRTC probes.",
			MimeType:    "application/json",
		},
		{
			URI:         "lapluma://runs/current",
			Name:        "La Pluma Current Run",
			Description: "Current MAA task status, schedule execution state, and active or most recent Agent API run for polling.",
			MimeType:    "application/json",
		},
	}
	resourcePath := map[string]string{
		"lapluma://manifest":     "/manifest",
		"lapluma://status":       "/status?slim=true",
		"lapluma://runs/current": "/runs/current",
	}
	return &Handler{
		agentHandler: agentHandler,
		logger:       logger,
		tools:        tools,
		toolByName:   toolByName,
		resources:    resources,
		resourcePath: resourcePath,
	}
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type initializeParams struct {
	ProtocolVersion string `json:"protocolVersion"`
}

type readResourceParams struct {
	URI string `json:"uri"`
}

// ServeHTTP implements http.Handler for MCP Streamable HTTP stateless JSON.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	protoVersion := responseProtocolVersion(r)
	w.Header().Set("MCP-Protocol-Version", protoVersion)

	switch r.Method {
	case http.MethodPost:
		h.handlePost(w, r)
	case http.MethodDelete:
		w.WriteHeader(http.StatusNoContent)
	case http.MethodGet:
		w.Header().Set("Allow", "POST, DELETE")
		w.WriteHeader(http.StatusMethodNotAllowed)
	default:
		w.Header().Set("Allow", "POST, DELETE")
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func responseProtocolVersion(r *http.Request) string {
	if r != nil {
		if v := strings.TrimSpace(r.Header.Get("MCP-Protocol-Version")); v != "" {
			if _, ok := supportedProtocolVersions[v]; ok {
				return v
			}
		}
	}
	return defaultProtocolVersion
}

func (h *Handler) handlePost(w http.ResponseWriter, r *http.Request) {
	if r.Body == nil {
		writeRPCError(w, http.StatusBadRequest, nil, errCodeParseError, "Parse error: empty request body")
		return
	}
	limited := http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	rawBody, err := io.ReadAll(limited)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeRPCError(w, http.StatusRequestEntityTooLarge, nil, errCodeInvalidRequest, "Invalid Request: request body exceeds 4 MiB limit")
			return
		}
		writeRPCError(w, http.StatusBadRequest, nil, errCodeParseError, "Parse error: failed to read request body")
		return
	}

	trimmed := bytes.TrimSpace(rawBody)
	if len(trimmed) == 0 {
		writeRPCError(w, http.StatusBadRequest, nil, errCodeParseError, "Parse error: empty JSON body")
		return
	}

	if !isSingleValidJSONValue(trimmed) {
		writeRPCError(w, http.StatusBadRequest, nil, errCodeParseError, "Parse error: malformed JSON")
		return
	}

	if trimmed[0] == '[' {
		writeRPCError(w, http.StatusBadRequest, nil, errCodeInvalidRequest, "Invalid Request: JSON-RPC batch arrays are not supported")
		return
	}
	if trimmed[0] != '{' {
		writeRPCError(w, http.StatusBadRequest, nil, errCodeInvalidRequest, "Invalid Request: expected a JSON-RPC request object")
		return
	}

	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &envelope); err != nil {
		writeRPCError(w, http.StatusBadRequest, nil, errCodeParseError, "Parse error: malformed JSON object")
		return
	}

	rawID, hasID := envelope["id"]
	isNotification := !hasID
	var echoID json.RawMessage
	if hasID {
		validID, normalizedID := validateRequestID(rawID)
		if !validID {
			writeRPCError(w, http.StatusBadRequest, nil, errCodeInvalidRequest, "Invalid Request: id must be a string or number")
			return
		}
		echoID = normalizedID
	}

	var version string
	if rawVer, ok := envelope["jsonrpc"]; !ok || json.Unmarshal(rawVer, &version) != nil || version != jsonRPCVersion {
		writeRPCError(w, http.StatusBadRequest, echoID, errCodeInvalidRequest, "Invalid Request: jsonrpc must be \"2.0\"")
		return
	}

	var method string
	if rawMethod, ok := envelope["method"]; !ok || json.Unmarshal(rawMethod, &method) != nil || strings.TrimSpace(method) == "" {
		writeRPCError(w, http.StatusBadRequest, echoID, errCodeInvalidRequest, "Invalid Request: method must be a non-empty string")
		return
	}

	rawParams := envelope["params"]
	if len(bytes.TrimSpace(rawParams)) > 0 {
		pt := bytes.TrimSpace(rawParams)
		if !bytes.Equal(pt, []byte("null")) && pt[0] != '{' {
			if isNotification {
				writeRPCError(w, http.StatusBadRequest, nil, errCodeInvalidParams, "Invalid params: params must be a JSON object")
				return
			}
			writeRPCError(w, http.StatusOK, echoID, errCodeInvalidParams, "Invalid params: params must be a JSON object")
			return
		}
	}

	// JSON-RPC notifications have no id and receive 202 Accepted with an empty body.
	if isNotification {
		w.WriteHeader(http.StatusAccepted)
		return
	}

	result, rpcErr := h.dispatch(r, method, rawParams)
	if rpcErr != nil {
		writeRPCError(w, http.StatusOK, echoID, rpcErr.Code, rpcErr.Message)
		return
	}
	writeRPCResult(w, echoID, result)
}

func (h *Handler) dispatch(r *http.Request, method string, rawParams json.RawMessage) (any, *rpcError) {
	switch method {
	case "initialize":
		return h.handleInitialize(rawParams)
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return h.handleToolsList(), nil
	case "tools/call":
		return h.handleToolsCall(r, rawParams)
	case "resources/list":
		return h.handleResourcesList(), nil
	case "resources/read":
		return h.handleResourcesRead(r, rawParams)
	default:
		return nil, &rpcError{Code: errCodeMethodNotFound, Message: fmt.Sprintf("Method not found: %s", method)}
	}
}

func (h *Handler) handleInitialize(rawParams json.RawMessage) (any, *rpcError) {
	var params initializeParams
	if len(bytes.TrimSpace(rawParams)) > 0 && !bytes.Equal(bytes.TrimSpace(rawParams), []byte("null")) {
		if err := json.Unmarshal(rawParams, &params); err != nil {
			return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params for initialize"}
		}
	}
	negotiated := defaultProtocolVersion
	if v := strings.TrimSpace(params.ProtocolVersion); v != "" {
		if _, ok := supportedProtocolVersions[v]; ok {
			negotiated = v
		}
	}
	return map[string]any{
		"protocolVersion": negotiated,
		"capabilities": map[string]any{
			"tools": map[string]any{
				"listChanged": false,
			},
			"resources": map[string]any{
				"subscribe":   false,
				"listChanged": false,
			},
		},
		"serverInfo": map[string]any{
			"name":    "la-pluma",
			"version": contract.APIVersion,
		},
		"instructions": serverInstructions,
	}, nil
}

func (h *Handler) handleResourcesList() map[string]any {
	out := make([]mcpResource, len(h.resources))
	copy(out, h.resources)
	return map[string]any{"resources": out}
}

func (h *Handler) handleResourcesRead(r *http.Request, rawParams json.RawMessage) (any, *rpcError) {
	if len(bytes.TrimSpace(rawParams)) == 0 || bytes.Equal(bytes.TrimSpace(rawParams), []byte("null")) {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: uri is required"}
	}
	var params readResourceParams
	if err := json.Unmarshal(rawParams, &params); err != nil {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: expected object with uri"}
	}
	uri := strings.TrimSpace(params.URI)
	targetPath, ok := h.resourcePath[uri]
	if !ok {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: fmt.Sprintf("Unknown resource URI: %s", uri)}
	}
	if h.agentHandler == nil {
		return nil, &rpcError{Code: errCodeInternalError, Message: "Agent API handler is not configured"}
	}

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, targetPath, http.NoBody)
	if err != nil {
		return nil, &rpcError{Code: errCodeInternalError, Message: "Failed to build internal resource request"}
	}
	if reqID := strings.TrimSpace(r.Header.Get("X-Request-Id")); reqID != "" {
		req.Header.Set("X-Request-Id", reqID)
	}

	rec := newMemoryResponseWriter()
	h.agentHandler.ServeHTTP(rec, req)

	status := rec.statusCode()
	bodyText := strings.TrimSpace(rec.body.String())
	if status >= http.StatusBadRequest {
		return nil, &rpcError{
			Code:    errCodeInternalError,
			Message: formatAgentErrorSummary(status, rec.body.Bytes()),
		}
	}

	return map[string]any{
		"contents": []map[string]any{
			{
				"uri":      uri,
				"mimeType": "application/json",
				"text":     bodyText,
			},
		},
	}, nil
}

func isSingleValidJSONValue(data []byte) bool {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	var first any
	if err := dec.Decode(&first); err != nil {
		return false
	}
	var trailing any
	return errors.Is(dec.Decode(&trailing), io.EOF)
}

func validateRequestID(raw json.RawMessage) (bool, json.RawMessage) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return false, nil
	}
	switch trimmed[0] {
	case '"':
		var s string
		if json.Unmarshal(trimmed, &s) != nil {
			return false, nil
		}
		return true, append(json.RawMessage(nil), trimmed...)
	case '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9':
		var n json.Number
		dec := json.NewDecoder(bytes.NewReader(trimmed))
		dec.UseNumber()
		if err := dec.Decode(&n); err != nil {
			return false, nil
		}
		return true, append(json.RawMessage(nil), trimmed...)
	default:
		return false, nil
	}
}

func writeRPCResult(w http.ResponseWriter, id json.RawMessage, result any) {
	writeRPCJSON(w, http.StatusOK, rpcResponse{
		JSONRPC: jsonRPCVersion,
		ID:      id,
		Result:  result,
	})
}

func writeRPCError(w http.ResponseWriter, status int, id json.RawMessage, code int, message string) {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	writeRPCJSON(w, status, rpcResponse{
		JSONRPC: jsonRPCVersion,
		ID:      id,
		Error:   &rpcError{Code: code, Message: message},
	})
}

func writeRPCJSON(w http.ResponseWriter, status int, payload rpcResponse) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

// memoryResponseWriter is a lightweight in-process http.ResponseWriter used to
// dispatch internal Agent API requests without importing net/http/httptest.
type memoryResponseWriter struct {
	header http.Header
	body   bytes.Buffer
	status int
}

func newMemoryResponseWriter() *memoryResponseWriter {
	return &memoryResponseWriter{header: make(http.Header)}
}

func (m *memoryResponseWriter) Header() http.Header {
	if m.header == nil {
		m.header = make(http.Header)
	}
	return m.header
}

func (m *memoryResponseWriter) WriteHeader(status int) {
	if m.status == 0 {
		m.status = status
	}
}

func (m *memoryResponseWriter) Write(p []byte) (int, error) {
	if m.status == 0 {
		m.status = http.StatusOK
	}
	return m.body.Write(p)
}

func (m *memoryResponseWriter) statusCode() int {
	if m.status == 0 {
		return http.StatusOK
	}
	return m.status
}
