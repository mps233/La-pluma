package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
)

const (
	defaultBaseURL     = "http://127.0.0.1:3000"
	defaultTimeout     = 120 * time.Second
	maxResponseBytes   = 32 << 20 // 32 MiB
	jsonRPCServerError = -32000
)

type bridgeConfig struct {
	URL        string
	Token      string
	Timeout    time.Duration
	HTTPClient *http.Client
}

type jsonRPCEnvelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Error   json.RawMessage `json:"error"`
}

type jsonRPCErrorResponse struct {
	JSONRPC string           `json:"jsonrpc"`
	ID      json.RawMessage  `json:"id"`
	Error   jsonRPCErrorBody `json:"error"`
}

type jsonRPCErrorBody struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func main() {
	cfg, err := parseConfig(os.Args[1:], os.Getenv, os.Stderr)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			os.Exit(0)
		}
		fmt.Fprintf(os.Stderr, "la-pluma-mcp: %v\n", err)
		os.Exit(2)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := runBridge(ctx, os.Stdin, os.Stdout, os.Stderr, cfg); err != nil && !errors.Is(err, context.Canceled) {
		fmt.Fprintf(os.Stderr, "la-pluma-mcp: %v\n", err)
		os.Exit(1)
	}
}

func parseConfig(args []string, getenv func(string) string, stderr io.Writer) (bridgeConfig, error) {
	defaultURL := strings.TrimSpace(getenv("LA_PLUMA_URL"))
	if defaultURL == "" {
		defaultURL = defaultBaseURL
	}
	defaultToken := strings.TrimSpace(getenv("LA_PLUMA_TOKEN"))
	if defaultToken == "" {
		defaultToken = strings.TrimSpace(getenv("LA_PLUMA_PAT"))
	}

	fs := flag.NewFlagSet("la-pluma-mcp", flag.ContinueOnError)
	fs.SetOutput(stderr)
	urlFlag := fs.String("url", defaultURL, "La Pluma server base URL or /api/mcp endpoint (env: LA_PLUMA_URL)")
	tokenFlag := fs.String("token", defaultToken, "La Pluma Bearer token or PAT (env: LA_PLUMA_TOKEN or LA_PLUMA_PAT)")
	timeoutFlag := fs.Duration("timeout", defaultTimeout, "HTTP request timeout per MCP call")

	if err := fs.Parse(args); err != nil {
		return bridgeConfig{}, err
	}

	timeout := *timeoutFlag
	if timeout <= 0 {
		timeout = defaultTimeout
	}

	return bridgeConfig{
		URL:     strings.TrimSpace(*urlFlag),
		Token:   strings.TrimSpace(*tokenFlag),
		Timeout: timeout,
	}, nil
}

func normalizeEndpointURL(raw string) string {
	base := strings.TrimSpace(raw)
	if base == "" {
		base = defaultBaseURL
	}
	base = strings.TrimRight(base, "/")
	if strings.HasSuffix(base, "/api/mcp") {
		return base
	}
	return base + "/api/mcp"
}

func extractRequestID(line []byte) (json.RawMessage, bool) {
	var env struct {
		ID json.RawMessage `json:"id"`
	}
	if err := json.Unmarshal(line, &env); err != nil {
		return nil, false
	}
	trimmed := bytes.TrimSpace(env.ID)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil, false
	}
	return append(json.RawMessage(nil), trimmed...), true
}

func isJSONRPCErrorResponse(body []byte) bool {
	var env jsonRPCEnvelope
	if err := json.Unmarshal(body, &env); err != nil {
		return false
	}
	if env.JSONRPC != "2.0" {
		return false
	}
	errBytes := bytes.TrimSpace(env.Error)
	return len(errBytes) > 0 && !bytes.Equal(errBytes, []byte("null"))
}

func extractServerErrorMessage(body []byte) string {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return ""
	}
	var envelope struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(trimmed, &envelope); err == nil {
		if envelope.Error.Message != "" {
			if envelope.Error.Code != "" {
				return fmt.Sprintf("%s: %s", envelope.Error.Code, envelope.Error.Message)
			}
			return envelope.Error.Message
		}
		if envelope.Message != "" {
			return envelope.Message
		}
	}
	snippet := string(trimmed)
	if len(snippet) > 200 {
		snippet = snippet[:200] + "..."
	}
	return snippet
}

func formatHTTPError(status int, endpoint string, body []byte) string {
	detail := extractServerErrorMessage(body)
	suffix := ""
	if detail != "" {
		suffix = " (" + detail + ")"
	}
	switch status {
	case http.StatusUnauthorized:
		return fmt.Sprintf("La Pluma MCP request failed with HTTP 401 Unauthorized at %s%s. Check LA_PLUMA_TOKEN / LA_PLUMA_PAT or --token.", endpoint, suffix)
	case http.StatusForbidden:
		return fmt.Sprintf("La Pluma MCP request failed with HTTP 403 Forbidden at %s%s. Verify the token's account role/permissions.", endpoint, suffix)
	case http.StatusNotFound:
		return fmt.Sprintf("La Pluma MCP endpoint not found (HTTP 404) at %s%s. Verify LA_PLUMA_URL or --url points to a La Pluma server with MCP enabled.", endpoint, suffix)
	default:
		return fmt.Sprintf("La Pluma MCP request failed with HTTP %d at %s%s.", status, endpoint, suffix)
	}
}

func formatTransportError(endpoint string, err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return fmt.Sprintf("La Pluma MCP request timed out contacting %s (%v). Retry or increase --timeout.", endpoint, err)
	}
	return fmt.Sprintf("Failed to reach La Pluma MCP server at %s (%v). Check that La Pluma is running and LA_PLUMA_URL / --url is correct.", endpoint, err)
}

func writeJSONRPCError(stdout io.Writer, id json.RawMessage, message string) error {
	payload, err := json.Marshal(jsonRPCErrorResponse{
		JSONRPC: "2.0",
		ID:      id,
		Error: jsonRPCErrorBody{
			Code:    jsonRPCServerError,
			Message: message,
		},
	})
	if err != nil {
		return err
	}
	payload = append(payload, '\n')
	_, err = stdout.Write(payload)
	return err
}

func writeCompactedJSONLine(stdout io.Writer, raw []byte) error {
	var buf bytes.Buffer
	buf.Grow(len(raw) + 1)
	if err := json.Compact(&buf, raw); err != nil {
		return err
	}
	buf.WriteByte('\n')
	_, err := stdout.Write(buf.Bytes())
	return err
}

func runBridge(ctx context.Context, stdin io.Reader, stdout, stderr io.Writer, cfg bridgeConfig) error {
	if stderr == nil {
		stderr = io.Discard
	}
	endpoint := normalizeEndpointURL(cfg.URL)
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	client := cfg.HTTPClient
	if client == nil {
		client = httpclient.New(timeout)
	}

	reader := bufio.NewReader(stdin)
	var sessionID string

	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		rawLine, readErr := reader.ReadBytes('\n')
		line := bytes.TrimSpace(rawLine)
		if len(line) > 0 {
			if err := forwardMessage(ctx, client, endpoint, cfg.Token, &sessionID, line, stdout, stderr); err != nil {
				return err
			}
		}

		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				return nil
			}
			return readErr
		}
	}
}

func forwardMessage(
	ctx context.Context,
	client *http.Client,
	endpoint string,
	token string,
	sessionID *string,
	line []byte,
	stdout io.Writer,
	stderr io.Writer,
) error {
	reqID, hasID := extractRequestID(line)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(line))
	if err != nil {
		msg := formatTransportError(endpoint, err)
		fmt.Fprintf(stderr, "la-pluma-mcp: %s\n", msg)
		if hasID {
			return writeJSONRPCError(stdout, reqID, msg)
		}
		return nil
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if sessionID != nil && *sessionID != "" {
		req.Header.Set("Mcp-Session-Id", *sessionID)
	}

	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		msg := formatTransportError(endpoint, err)
		fmt.Fprintf(stderr, "la-pluma-mcp: %s\n", msg)
		if hasID {
			return writeJSONRPCError(stdout, reqID, msg)
		}
		return nil
	}
	defer resp.Body.Close()

	if sid := strings.TrimSpace(resp.Header.Get("Mcp-Session-Id")); sid != "" && sessionID != nil {
		*sessionID = sid
	}

	body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if readErr != nil {
		msg := fmt.Sprintf("Failed to read response from La Pluma MCP server at %s: %v", endpoint, readErr)
		fmt.Fprintf(stderr, "la-pluma-mcp: %s\n", msg)
		if hasID {
			return writeJSONRPCError(stdout, reqID, msg)
		}
		return nil
	}

	if resp.StatusCode == http.StatusAccepted || resp.StatusCode == http.StatusNoContent {
		return nil
	}

	trimmed := bytes.TrimSpace(body)
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		if len(trimmed) == 0 {
			return nil
		}
		if json.Valid(trimmed) {
			return writeCompactedJSONLine(stdout, trimmed)
		}
		msg := fmt.Sprintf("La Pluma MCP server at %s returned non-JSON response (HTTP %d).", endpoint, resp.StatusCode)
		fmt.Fprintf(stderr, "la-pluma-mcp: %s\n", msg)
		if hasID {
			return writeJSONRPCError(stdout, reqID, msg)
		}
		return nil
	}

	if len(trimmed) > 0 && isJSONRPCErrorResponse(trimmed) {
		return writeCompactedJSONLine(stdout, trimmed)
	}

	msg := formatHTTPError(resp.StatusCode, endpoint, trimmed)
	fmt.Fprintf(stderr, "la-pluma-mcp: %s\n", msg)
	if hasID {
		return writeJSONRPCError(stdout, reqID, msg)
	}
	return nil
}
