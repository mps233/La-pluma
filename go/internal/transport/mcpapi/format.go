package mcpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/mps233/la-pluma/go/internal/contract"
)

func formatToolCallResult(op contract.Operation, rec *memoryResponseWriter) toolCallResult {
	status := rec.statusCode()
	rawBytes := bytes.TrimSpace(rec.body.Bytes())

	var parsedObj map[string]any
	if len(rawBytes) > 0 && rawBytes[0] == '{' {
		_ = json.Unmarshal(rawBytes, &parsedObj)
	}

	isErr := status >= http.StatusBadRequest
	if parsedObj != nil {
		if succ, ok := parsedObj["success"].(bool); ok && !succ {
			isErr = true
		}
	}

	if isErr {
		return formatToolErrorResult(status, rawBytes, parsedObj)
	}

	if op.ID == "get_screenshot" {
		if res, ok := formatScreenshotToolResult(parsedObj); ok {
			return res
		}
	}

	headerMeta := extractResponseHeaderMeta(rec.Header())
	if parsedObj != nil {
		enriched := attachHeaderMeta(parsedObj, headerMeta)
		encoded, err := json.Marshal(enriched)
		if err != nil {
			encoded = rawBytes
		}
		return toolCallResult{
			Content:           []toolContent{{Type: "text", Text: string(encoded)}},
			StructuredContent: enriched,
		}
	}

	text := string(rawBytes)
	if len(headerMeta) > 0 {
		fallback := map[string]any{"body": text, "meta": headerMeta}
		if encoded, err := json.Marshal(fallback); err == nil {
			return toolCallResult{
				Content:           []toolContent{{Type: "text", Text: string(encoded)}},
				StructuredContent: fallback,
			}
		}
	}
	return toolCallResult{
		Content: []toolContent{{Type: "text", Text: text}},
	}
}

func formatToolErrorResult(status int, rawBytes []byte, parsedObj map[string]any) toolCallResult {
	summary := formatAgentErrorSummary(status, rawBytes)
	if parsedObj != nil {
		return toolCallResult{
			Content:           []toolContent{{Type: "text", Text: summary}},
			StructuredContent: parsedObj,
			IsError:           true,
		}
	}
	structured := map[string]any{
		"success":    false,
		"httpStatus": status,
	}
	if len(rawBytes) > 0 {
		structured["body"] = string(rawBytes)
	}
	return toolCallResult{
		Content:           []toolContent{{Type: "text", Text: summary}},
		StructuredContent: structured,
		IsError:           true,
	}
}

func formatAgentErrorSummary(status int, rawBytes []byte) string {
	var envelope struct {
		Error *struct {
			Code      string         `json:"code"`
			Message   string         `json:"message"`
			Retryable bool           `json:"retryable"`
			Details   map[string]any `json:"details"`
		} `json:"error"`
		Message string `json:"message"`
	}
	if len(rawBytes) > 0 && json.Unmarshal(rawBytes, &envelope) == nil {
		if envelope.Error != nil {
			code := strings.TrimSpace(envelope.Error.Code)
			msg := strings.TrimSpace(envelope.Error.Message)
			var parts []string
			header := fmt.Sprintf("HTTP %d", status)
			if code != "" {
				header += " [" + code + "]"
			}
			if msg != "" {
				header += ": " + msg
			} else if statusText := http.StatusText(status); statusText != "" {
				header += ": " + statusText
			}
			parts = append(parts, header)
			if len(envelope.Error.Details) > 0 {
				if det, err := json.Marshal(envelope.Error.Details); err == nil {
					parts = append(parts, "details="+string(det))
				}
			}
			return strings.Join(parts, " ")
		}
		if msg := strings.TrimSpace(envelope.Message); msg != "" {
			return fmt.Sprintf("HTTP %d: %s", status, msg)
		}
	}
	if text := strings.TrimSpace(string(rawBytes)); text != "" {
		return fmt.Sprintf("HTTP %d: %s", status, text)
	}
	return fmt.Sprintf("HTTP %d: %s", status, http.StatusText(status))
}

func formatScreenshotToolResult(parsedObj map[string]any) (toolCallResult, bool) {
	if parsedObj == nil {
		return toolCallResult{}, false
	}
	dataObj, ok := parsedObj["data"].(map[string]any)
	if !ok {
		return toolCallResult{}, false
	}
	img, ok := dataObj["image"].(string)
	if !ok || strings.TrimSpace(img) == "" {
		return toolCallResult{}, false
	}

	mimeType := "image/png"
	if mt, ok := dataObj["mediaType"].(string); ok && strings.TrimSpace(mt) != "" {
		mimeType = strings.TrimSpace(mt)
	}

	tidyData := make(map[string]any, len(dataObj))
	for k, v := range dataObj {
		if k == "image" {
			continue
		}
		tidyData[k] = v
	}
	tidyData["mediaType"] = mimeType
	tidyData["imageOmitted"] = true

	tidyStructured := make(map[string]any, len(parsedObj))
	for k, v := range parsedObj {
		if k == "data" {
			tidyStructured["data"] = tidyData
			continue
		}
		tidyStructured[k] = v
	}

	summary := buildScreenshotSummary(tidyData, mimeType)
	return toolCallResult{
		Content: []toolContent{
			{Type: "image", Data: img, MimeType: mimeType},
			{Type: "text", Text: summary},
		},
		StructuredContent: tidyStructured,
	}, true
}

func buildScreenshotSummary(data map[string]any, mimeType string) string {
	var dims string
	w, wOK := toInt(data["width"])
	h, hOK := toInt(data["height"])
	if wOK && hOK && w > 0 && h > 0 {
		dims = fmt.Sprintf("%dx%d", w, h)
	}
	capturedAt, _ := data["capturedAt"].(string)
	if capturedAt == "" {
		capturedAt, _ = data["timestamp"].(string)
	}
	var details []string
	if dims != "" {
		details = append(details, dims)
	}
	details = append(details, mimeType)
	if capturedAt != "" {
		details = append(details, "capturedAt="+capturedAt)
	}
	return fmt.Sprintf("Captured emulator screenshot (%s).", strings.Join(details, ", "))
}

func toInt(v any) (int, bool) {
	switch typed := v.(type) {
	case int:
		return typed, true
	case int64:
		return int(typed), true
	case float64:
		return int(typed), true
	case json.Number:
		n, err := typed.Int64()
		if err != nil {
			return 0, false
		}
		return int(n), true
	default:
		return 0, false
	}
}

func extractResponseHeaderMeta(h http.Header) map[string]any {
	meta := map[string]any{}
	if runID := strings.TrimSpace(h.Get("X-La-Pluma-Run-Id")); runID != "" {
		meta["runId"] = runID
	}
	if location := strings.TrimSpace(h.Get("Location")); location != "" {
		meta["location"] = location
	}
	if replayed := strings.TrimSpace(h.Get("Idempotency-Replayed")); replayed != "" {
		if b, err := strconv.ParseBool(replayed); err == nil {
			meta["idempotencyReplayed"] = b
		} else {
			meta["idempotencyReplayed"] = replayed
		}
	}
	return meta
}

func attachHeaderMeta(parsed map[string]any, headerMeta map[string]any) map[string]any {
	if len(headerMeta) == 0 {
		return parsed
	}
	out := make(map[string]any, len(parsed)+1)
	for k, v := range parsed {
		out[k] = v
	}
	mergedMeta := map[string]any{}
	if existing, ok := parsed["meta"].(map[string]any); ok {
		for k, v := range existing {
			mergedMeta[k] = v
		}
	}
	for k, v := range headerMeta {
		mergedMeta[k] = v
	}
	out["meta"] = mergedMeta
	return out
}
