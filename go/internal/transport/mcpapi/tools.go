package mcpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/mps233/la-pluma/go/internal/contract"
)

const (
	toolNamePrefix     = "la_pluma_"
	agentAPIPrefix     = "/api/agent"
	idempotencyArgName = "idempotencyKey"
)

var pathParamPattern = regexp.MustCompile(`\{([^{}]+)\}`)

type toolAnnotations struct {
	ReadOnlyHint    bool `json:"readOnlyHint"`
	DestructiveHint bool `json:"destructiveHint"`
	IdempotentHint  bool `json:"idempotentHint"`
	OpenWorldHint   bool `json:"openWorldHint"`
}

type mcpTool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	InputSchema map[string]any  `json:"inputSchema"`
	Annotations toolAnnotations `json:"annotations"`
}

type toolContent struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

type toolCallResult struct {
	Content           []toolContent  `json:"content"`
	StructuredContent map[string]any `json:"structuredContent,omitempty"`
	IsError           bool           `json:"isError,omitempty"`
}

type toolBinding struct {
	op             contract.Operation
	strippedPath   string
	pathParams     []string
	queryKeys      map[string]struct{}
	bodyKeys       map[string]struct{}
	hasIdempotency bool
}

func buildToolCatalog() ([]mcpTool, map[string]toolBinding) {
	ops := contract.Operations()
	tools := make([]mcpTool, 0, len(ops))
	bindings := make(map[string]toolBinding, len(ops))

	for _, op := range ops {
		if !op.Advertised {
			continue
		}
		name := toolNamePrefix + op.ID
		strippedPath := strings.TrimPrefix(op.Path, agentAPIPrefix)
		if strippedPath == "" {
			strippedPath = "/"
		}

		tool := mcpTool{
			Name:        name,
			Description: buildToolDescription(op),
			InputSchema: buildToolInputSchema(op),
			Annotations: toolAnnotations{
				ReadOnlyHint:    op.Safety.ReadOnly,
				DestructiveHint: op.Safety.Destructive || op.Safety.Level == "consequential",
				IdempotentHint:  op.Safety.Idempotent,
				OpenWorldHint:   false,
			},
		}
		tools = append(tools, tool)
		bindings[name] = toolBinding{
			op:             op,
			strippedPath:   strippedPath,
			pathParams:     extractPathParams(strippedPath),
			queryKeys:      schemaPropertyKeys(op.QuerySchema),
			bodyKeys:       schemaPropertyKeys(op.BodySchema),
			hasIdempotency: op.Execution.Idempotency != nil,
		}
	}

	return tools, bindings
}

func buildToolDescription(op contract.Operation) string {
	desc := strings.TrimSpace(op.Description)
	if desc != "" && !strings.HasSuffix(desc, ".") && !strings.HasSuffix(desc, "。") {
		desc += "."
	}
	var hints []string
	if op.Safety.ConfirmationRequired && op.Execution.SupportsDryRun {
		hints = append(hints, "Consequential action: run with dryRun=true first and confirm with the user before live execution.")
	} else if op.Safety.ConfirmationRequired {
		hints = append(hints, "Consequential action: confirm with the user before execution.")
	} else if op.Execution.SupportsDryRun {
		hints = append(hints, "Supports dryRun=true to preview without applying changes.")
	}
	if op.Execution.PreflightAction != "" {
		hints = append(hints, fmt.Sprintf("Run %s%s first to verify prerequisites.", toolNamePrefix, op.Execution.PreflightAction))
	}
	if len(hints) == 0 {
		return desc
	}
	if desc == "" {
		return strings.Join(hints, " ")
	}
	return desc + " " + strings.Join(hints, " ")
}

func buildToolInputSchema(op contract.Operation) map[string]any {
	properties := map[string]any{}
	required := make([]string, 0)
	requiredSeen := map[string]struct{}{}

	mergeSchema := func(src map[string]any) {
		if src == nil {
			return
		}
		if props, ok := src["properties"].(map[string]any); ok {
			for k, v := range props {
				properties[k] = cloneSchemaValue(v)
			}
		}
		for _, req := range extractRequiredFields(src["required"]) {
			if _, exists := requiredSeen[req]; !exists {
				requiredSeen[req] = struct{}{}
				required = append(required, req)
			}
		}
	}

	mergeSchema(op.PathSchema)
	mergeSchema(op.QuerySchema)
	mergeSchema(op.BodySchema)

	if op.Execution.Idempotency != nil {
		if _, exists := properties[idempotencyArgName]; !exists {
			properties[idempotencyArgName] = map[string]any{
				"type":        "string",
				"minLength":   1,
				"maxLength":   128,
				"pattern":     "^[A-Za-z0-9][A-Za-z0-9._~:-]{0,127}$",
				"description": "Optional client-generated Idempotency-Key header value for safe retries of live execution requests.",
			}
		}
	}

	result := map[string]any{
		"type":       "object",
		"properties": properties,
	}
	if len(required) > 0 {
		result["required"] = required
	}
	return result
}

func extractRequiredFields(raw any) []string {
	switch typed := raw.(type) {
	case []string:
		return typed
	case []any:
		out := make([]string, 0, len(typed))
		for _, item := range typed {
			if s, ok := item.(string); ok && s != "" {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func schemaPropertyKeys(s map[string]any) map[string]struct{} {
	if s == nil {
		return nil
	}
	props, ok := s["properties"].(map[string]any)
	if !ok || len(props) == 0 {
		return nil
	}
	keys := make(map[string]struct{}, len(props))
	for k := range props {
		keys[k] = struct{}{}
	}
	return keys
}

func extractPathParams(p string) []string {
	matches := pathParamPattern.FindAllStringSubmatch(p, -1)
	if len(matches) == 0 {
		return nil
	}
	out := make([]string, 0, len(matches))
	seen := make(map[string]struct{}, len(matches))
	for _, m := range matches {
		if len(m) == 2 {
			if _, ok := seen[m[1]]; !ok {
				seen[m[1]] = struct{}{}
				out = append(out, m[1])
			}
		}
	}
	return out
}

func cloneSchemaValue(v any) any {
	switch typed := v.(type) {
	case map[string]any:
		cp := make(map[string]any, len(typed))
		for k, val := range typed {
			cp[k] = cloneSchemaValue(val)
		}
		return cp
	case []any:
		cp := make([]any, len(typed))
		for i, val := range typed {
			cp[i] = cloneSchemaValue(val)
		}
		return cp
	case []string:
		return append([]string(nil), typed...)
	case []int:
		return append([]int(nil), typed...)
	default:
		return v
	}
}

func (h *Handler) handleToolsList() map[string]any {
	out := make([]mcpTool, len(h.tools))
	copy(out, h.tools)
	return map[string]any{"tools": out}
}

func (h *Handler) handleToolsCall(r *http.Request, rawParams json.RawMessage) (any, *rpcError) {
	if len(bytes.TrimSpace(rawParams)) == 0 || bytes.Equal(bytes.TrimSpace(rawParams), []byte("null")) {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: tool name is required"}
	}

	var rawMap map[string]json.RawMessage
	if err := json.Unmarshal(rawParams, &rawMap); err != nil {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: expected object"}
	}

	var toolName string
	if rawName, ok := rawMap["name"]; !ok || json.Unmarshal(rawName, &toolName) != nil || strings.TrimSpace(toolName) == "" {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: name must be a non-empty string"}
	}

	binding, ok := h.toolByName[toolName]
	if !ok {
		return nil, &rpcError{Code: errCodeInvalidParams, Message: fmt.Sprintf("Unknown tool: %s", toolName)}
	}

	args := map[string]any{}
	if rawArgs, hasArgs := rawMap["arguments"]; hasArgs {
		trimmedArgs := bytes.TrimSpace(rawArgs)
		if len(trimmedArgs) > 0 && !bytes.Equal(trimmedArgs, []byte("null")) {
			if trimmedArgs[0] != '{' {
				return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: arguments must be a JSON object"}
			}
			dec := json.NewDecoder(bytes.NewReader(trimmedArgs))
			dec.UseNumber()
			if err := dec.Decode(&args); err != nil {
				return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: malformed arguments object"}
			}
		}
	}

	if h.agentHandler == nil {
		return nil, &rpcError{Code: errCodeInternalError, Message: "Agent API handler is not configured"}
	}

	internalReq, rpcErr := buildInternalToolRequest(r, binding, args)
	if rpcErr != nil {
		return nil, rpcErr
	}

	rec := newMemoryResponseWriter()
	h.agentHandler.ServeHTTP(rec, internalReq)

	return formatToolCallResult(binding.op, rec), nil
}

func buildInternalToolRequest(r *http.Request, binding toolBinding, args map[string]any) (*http.Request, *rpcError) {
	consumed := make(map[string]struct{}, len(binding.pathParams)+len(binding.queryKeys)+1)

	resolvedPath := binding.strippedPath
	for _, param := range binding.pathParams {
		rawVal, exists := args[param]
		if !exists || rawVal == nil {
			return nil, &rpcError{Code: errCodeInvalidParams, Message: fmt.Sprintf("Invalid params: missing required path parameter %q", param)}
		}
		strVal, ok := rawVal.(string)
		if !ok || strings.TrimSpace(strVal) == "" {
			return nil, &rpcError{Code: errCodeInvalidParams, Message: fmt.Sprintf("Invalid params: path parameter %q must be a non-empty string", param)}
		}
		if strVal == "." || strVal == ".." || strings.ContainsAny(strVal, "/\\\x00") {
			return nil, &rpcError{Code: errCodeInvalidParams, Message: fmt.Sprintf("Invalid params: path parameter %q contains forbidden path characters", param)}
		}
		resolvedPath = strings.ReplaceAll(resolvedPath, "{"+param+"}", url.PathEscape(strVal))
		consumed[param] = struct{}{}
	}

	idemKey := ""
	if binding.hasIdempotency {
		if rawIdem, exists := args[idempotencyArgName]; exists && rawIdem != nil {
			strIdem, ok := rawIdem.(string)
			if !ok {
				return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: idempotencyKey must be a string"}
			}
			idemKey = strings.TrimSpace(strIdem)
			if len(idemKey) > 128 {
				return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: idempotencyKey exceeds maximum length of 128"}
			}
		}
		consumed[idempotencyArgName] = struct{}{}
	}

	query := url.Values{}
	for key := range binding.queryKeys {
		rawVal, exists := args[key]
		if !exists || rawVal == nil {
			continue
		}
		appendQueryValue(query, key, rawVal)
		consumed[key] = struct{}{}
	}

	isWriteMethod := binding.op.Method == http.MethodPost ||
		binding.op.Method == http.MethodPut ||
		binding.op.Method == http.MethodPatch ||
		binding.op.Method == http.MethodDelete

	var bodyReader io.Reader
	hasJSONBody := false
	if isWriteMethod || binding.op.BodySchema != nil {
		bodyMap := make(map[string]any)
		for key, val := range args {
			if _, used := consumed[key]; used {
				continue
			}
			if isWriteMethod {
				bodyMap[key] = val
			} else if _, inBody := binding.bodyKeys[key]; inBody {
				bodyMap[key] = val
			}
		}
		if len(bodyMap) > 0 || binding.op.BodySchema != nil {
			encoded, err := json.Marshal(bodyMap)
			if err != nil {
				return nil, &rpcError{Code: errCodeInvalidParams, Message: "Invalid params: failed to encode request body"}
			}
			bodyReader = bytes.NewReader(encoded)
			hasJSONBody = true
		}
	}

	targetURL := resolvedPath
	if encodedQuery := query.Encode(); encodedQuery != "" {
		targetURL += "?" + encodedQuery
	}

	if bodyReader == nil {
		bodyReader = http.NoBody
	}
	internalReq, err := http.NewRequestWithContext(r.Context(), binding.op.Method, targetURL, bodyReader)
	if err != nil {
		return nil, &rpcError{Code: errCodeInternalError, Message: "Failed to build internal tool request"}
	}
	if hasJSONBody {
		internalReq.Header.Set("Content-Type", "application/json")
	}
	if idemKey != "" {
		internalReq.Header.Set("Idempotency-Key", idemKey)
	}
	if reqID := strings.TrimSpace(r.Header.Get("X-Request-Id")); reqID != "" {
		internalReq.Header.Set("X-Request-Id", reqID)
	}
	return internalReq, nil
}

func appendQueryValue(q url.Values, key string, value any) {
	switch typed := value.(type) {
	case string:
		q.Add(key, typed)
	case bool:
		q.Add(key, strconv.FormatBool(typed))
	case json.Number:
		q.Add(key, typed.String())
	case float64:
		q.Add(key, strconv.FormatFloat(typed, 'f', -1, 64))
	case []any:
		for _, item := range typed {
			if item != nil {
				appendQueryValue(q, key, item)
			}
		}
	default:
		q.Add(key, fmt.Sprint(typed))
	}
}
