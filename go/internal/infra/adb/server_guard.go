package adb

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

const (
	DefaultADBServerAddress = "127.0.0.1:5037"
	DefaultGuardTimeout     = 2 * time.Second

	ADBServerRunning    = "running"
	ADBServerAbsent     = "absent"
	ADBServerTimeout    = "timeout"
	ADBServerRedirected = "redirected"
	ADBServerError      = "error"
)

var (
	adbVersionProtocolPattern = regexp.MustCompile(`(?i)Android Debug Bridge version\s+\d+\.\d+\.(\d+)`)
	adbVersionDetailPattern   = regexp.MustCompile(`(?m)^Version\s+([^\r\n]+)`)
	hex4Pattern               = regexp.MustCompile(`^[0-9a-fA-F]{4}$`)
)

// ServerProbeResult describes the loopback ADB host daemon status observed via
// a non-destructive TCP `host:version` handshake. It never starts or kills ADB.
type ServerProbeResult struct {
	Address         string `json:"address"`
	Status          string `json:"status"` // running | absent | timeout | redirected | error
	ProtocolVersion int    `json:"protocolVersion,omitempty"`
	Phase           string `json:"phase,omitempty"` // connect | response
	Error           string `json:"error,omitempty"`
}

// LocalVersionInfo describes the local `adb version` CLI inspection result.
type LocalVersionInfo struct {
	ProtocolVersion int    `json:"protocolVersion,omitempty"`
	Version         string `json:"version,omitempty"`
	Raw             string `json:"raw,omitempty"`
}

// SharedADBGuardResult summarizes whether invoking the selected ADB binary can
// safely coexist with an existing shared loopback ADB server without triggering
// an implicit `kill-server` due to protocol version mismatch.
type SharedADBGuardResult struct {
	Safe           bool   `json:"safe"`
	ServerAddress  string `json:"serverAddress"`
	ServerStatus   string `json:"serverStatus"` // running | absent | timeout | redirected | error
	ServerProtocol int    `json:"serverProtocol,omitempty"`
	ClientProtocol int    `json:"clientProtocol,omitempty"`
	ClientVersion  string `json:"clientVersion,omitempty"`
	Mismatch       bool   `json:"mismatch,omitempty"`
	Summary        string `json:"summary"`
	Remediation    string `json:"remediation,omitempty"`
}

// CheckServerEnvironment verifies that environment variables do not redirect
// ADB away from the default loopback server, where we cannot safely guard it.
func CheckServerEnvironment(getenv func(string) string) error {
	if getenv == nil {
		env := config.ADBServerEnv()
		getenv = func(k string) string { return env[k] }
	}
	expected := map[string]string{
		"ADB_SERVER_SOCKET":          "tcp:" + DefaultADBServerAddress,
		"ANDROID_ADB_SERVER_ADDRESS": "127.0.0.1",
		"ANDROID_ADB_SERVER_PORT":    "5037",
		"ADB_SERVER_PORT":            "5037",
	}
	for key, want := range expected {
		if val := strings.TrimSpace(getenv(key)); val != "" && val != want {
			return fmt.Errorf("%s 重定向了共享 ADB 服务（%s），无法安全校验", key, val)
		}
	}
	return nil
}

// ProbeServer performs a read-only ADB host protocol handshake (`000chost:version`)
// within a monotonic deadline. Only ECONNREFUSED proves the server is absent;
// timeouts leave the listener unproven so callers never blindly kill or replace it.
func ProbeServer(ctx context.Context, address string, timeout time.Duration) ServerProbeResult {
	if strings.TrimSpace(address) == "" {
		address = DefaultADBServerAddress
	}
	if timeout <= 0 {
		timeout = DefaultGuardTimeout
	}
	if ctx == nil {
		ctx = context.Background()
	}

	deadline := time.Now().Add(timeout)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		deadline = ctxDeadline
	}

	dialCtx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()

	var dialer net.Dialer
	conn, err := dialer.DialContext(dialCtx, "tcp", address)
	if err != nil {
		if isConnRefused(err) {
			return ServerProbeResult{Address: address, Status: ADBServerAbsent, Phase: "connect"}
		}
		if isTimeoutErr(err) || errors.Is(dialCtx.Err(), context.DeadlineExceeded) {
			return ServerProbeResult{
				Address: address,
				Status:  ADBServerTimeout,
				Phase:   "connect",
				Error:   "连接共享 ADB 服务超时",
			}
		}
		return ServerProbeResult{
			Address: address,
			Status:  ADBServerError,
			Phase:   "connect",
			Error:   err.Error(),
		}
	}
	defer func() { _ = conn.Close() }()

	if err := conn.SetDeadline(deadline); err != nil {
		return ServerProbeResult{Address: address, Status: ADBServerError, Phase: "response", Error: err.Error()}
	}
	if _, err := conn.Write([]byte("000chost:version")); err != nil {
		status := ADBServerError
		if isTimeoutErr(err) {
			status = ADBServerTimeout
		}
		return ServerProbeResult{Address: address, Status: status, Phase: "response", Error: err.Error()}
	}

	header := make([]byte, 4)
	if _, err := io.ReadFull(conn, header); err != nil {
		status := ADBServerError
		if isTimeoutErr(err) {
			status = ADBServerTimeout
		}
		return ServerProbeResult{Address: address, Status: status, Phase: "response", Error: err.Error()}
	}
	if string(header) != "OKAY" {
		return ServerProbeResult{
			Address: address,
			Status:  ADBServerError,
			Phase:   "response",
			Error:   fmt.Sprintf("共享 ADB 服务返回了无效响应头 %q", string(header)),
		}
	}

	lengthBuf := make([]byte, 4)
	if _, err := io.ReadFull(conn, lengthBuf); err != nil {
		status := ADBServerError
		if isTimeoutErr(err) {
			status = ADBServerTimeout
		}
		return ServerProbeResult{Address: address, Status: status, Phase: "response", Error: err.Error()}
	}
	if string(lengthBuf) != "0004" {
		return ServerProbeResult{
			Address: address,
			Status:  ADBServerError,
			Phase:   "response",
			Error:   fmt.Sprintf("共享 ADB 服务返回了非预期的版本长度 %q", string(lengthBuf)),
		}
	}

	verBuf := make([]byte, 4)
	if _, err := io.ReadFull(conn, verBuf); err != nil {
		status := ADBServerError
		if isTimeoutErr(err) {
			status = ADBServerTimeout
		}
		return ServerProbeResult{Address: address, Status: status, Phase: "response", Error: err.Error()}
	}
	if !hex4Pattern.Match(verBuf) {
		return ServerProbeResult{
			Address: address,
			Status:  ADBServerError,
			Phase:   "response",
			Error:   fmt.Sprintf("共享 ADB 服务返回了非法协议版本 %q", string(verBuf)),
		}
	}
	proto, err := strconv.ParseInt(string(verBuf), 16, 32)
	if err != nil {
		return ServerProbeResult{Address: address, Status: ADBServerError, Phase: "response", Error: err.Error()}
	}
	return ServerProbeResult{
		Address:         address,
		Status:          ADBServerRunning,
		ProtocolVersion: int(proto),
	}
}

// LocalVersion runs `<adbPath> version`, which inspects the local CLI binary
// without contacting or restarting the shared ADB daemon.
func (c *Client) LocalVersion(ctx context.Context) (LocalVersionInfo, error) {
	out, err := c.run(ctx, "version")
	if err != nil {
		return LocalVersionInfo{}, err
	}
	raw := strings.TrimSpace(string(out))
	info := LocalVersionInfo{Raw: raw}
	if m := adbVersionProtocolPattern.FindStringSubmatch(raw); len(m) == 2 {
		if proto, parseErr := strconv.Atoi(m[1]); parseErr == nil {
			info.ProtocolVersion = proto
		}
	}
	if m := adbVersionDetailPattern.FindStringSubmatch(raw); len(m) == 2 {
		info.Version = strings.TrimSpace(m[1])
	}
	return info, nil
}

// GuardSharedServer evaluates whether `adbPath` can safely talk to the shared
// loopback ADB server without causing an implicit server kill.
func GuardSharedServer(ctx context.Context, adbPath string) SharedADBGuardResult {
	return guardSharedServerWith(ctx, adbPath, DefaultADBServerAddress, DefaultGuardTimeout, nil)
}

func guardSharedServerWith(ctx context.Context, adbPath, serverAddr string, timeout time.Duration, getenv func(string) string) SharedADBGuardResult {
	res := SharedADBGuardResult{
		Safe:          true,
		ServerAddress: serverAddr,
	}
	if err := CheckServerEnvironment(getenv); err != nil {
		res.Safe = false
		res.ServerStatus = ADBServerRedirected
		res.Summary = err.Error()
		res.Remediation = "请检查并清理自定义 ADB_SERVER_* 环境变量，或确认目标 ADB 服务与所选 ADB 程序版本一致"
		return res
	}

	probe := ProbeServer(ctx, serverAddr, timeout)
	res.ServerStatus = probe.Status
	res.ServerProtocol = probe.ProtocolVersion

	localClient := &Client{Path: adbPath, Timeout: timeout}
	if info, err := localClient.LocalVersion(ctx); err == nil {
		res.ClientProtocol = info.ProtocolVersion
		res.ClientVersion = info.Version
	}

	switch probe.Status {
	case ADBServerRunning:
		if res.ClientProtocol > 0 && res.ServerProtocol > 0 && res.ClientProtocol != res.ServerProtocol {
			res.Safe = false
			res.Mismatch = true
			res.Summary = fmt.Sprintf("共享 ADB 服务协议版本（v%d）与当前所选 ADB（v%d）不一致，已阻止隐式重启服务", res.ServerProtocol, res.ClientProtocol)
			res.Remediation = "请改用与当前运行中的模拟器/工具相同版本的 ADB 路径（可在「查找设备」中选择模拟器内置 ADB），避免误杀其他正在运行的 ADB 连接"
			return res
		}
		res.Safe = true
		res.Summary = fmt.Sprintf("共享 ADB 服务运行正常（协议 v%d）", res.ServerProtocol)
		return res
	case ADBServerAbsent:
		res.Safe = true
		res.Summary = "当前无运行中的共享 ADB 服务，可安全由所选 ADB 启动"
		return res
	case ADBServerTimeout:
		res.Safe = false
		res.Summary = "共享 ADB 服务握手超时，未确认其状态（已跳过强制重启）"
		res.Remediation = "请检查系统防火墙、本机 5037 端口或模拟器状态；不要随意强杀其他工具共享的 ADB 进程"
		return res
	default:
		res.Safe = false
		res.Summary = "无法安全探测共享 ADB 服务：" + probe.Error
		res.Remediation = "请确认 127.0.0.1:5037 未被非 ADB 程序占用，并检查本机网络访问权限"
		return res
	}
}

func isConnRefused(err error) bool {
	if errors.Is(err, syscall.ECONNREFUSED) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "connection refused") || strings.Contains(msg, "actively refused")
}

func isTimeoutErr(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}
