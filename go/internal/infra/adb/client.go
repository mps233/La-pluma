package adb

import (
	"bytes"
	"context"
	"encoding/json"
	stderrors "errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/mps233/la-pluma/go/internal/infra/process"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

const (
	CodeADBNotFound      = "ADB_NOT_FOUND"
	CodeADBCommandFailed = "ADB_COMMAND_FAILED"
	CodeADBTimeout       = "ADB_TIMEOUT"
	DefaultTimeout       = 15 * time.Second
	commandWaitDelay     = 2 * time.Second
	markerLoad           = "@@LA_PLUMA_LOAD@@"
	markerMem            = "@@LA_PLUMA_MEM@@"
	markerDisk           = "@@LA_PLUMA_DISK@@"
	markerTemp           = "@@LA_PLUMA_TEMP@@"
	markerTop            = "@@LA_PLUMA_TOP@@"
)

var (
	pngSignature = []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}
	topCPU       = regexp.MustCompile(`(\d+)%cpu`)
	topIdle      = regexp.MustCompile(`(\d+)%idle`)
	memLine      = regexp.MustCompile(`^(\w+):\s+(\d+)`)
	tempLine     = regexp.MustCompile(`temperature:\s*(\d+)`)
)

type Client struct {
	Path    string
	Timeout time.Duration
}

type Device struct {
	Serial, State, Product, Model, Device, TransportID, Raw string
}

type DeviceStats struct {
	Load1M      *float64 `json:"load1m"`
	Load5M      *float64 `json:"load5m"`
	Load15M     *float64 `json:"load15m"`
	CPUPct      *int     `json:"cpuPct"`
	MemTotalKB  int      `json:"memTotalKb"`
	MemUsedKB   int      `json:"memUsedKb"`
	MemFreeKB   int      `json:"memFreeKb"`
	MemTotal    string   `json:"memTotal"`
	MemUsed     string   `json:"memUsed"`
	MemFree     string   `json:"memFree"`
	MemPct      *int     `json:"memPct"`
	SwapTotalKB int      `json:"swapTotalKb"`
	SwapUsedKB  int      `json:"swapUsedKb"`
	DiskTotal   string   `json:"diskTotal"`
	DiskUsed    string   `json:"diskUsed"`
	DiskFree    string   `json:"diskFree"`
	DiskPct     *int     `json:"diskPct"`
	Temp        *int     `json:"temp"`
}

func New(path string) *Client { return &Client{Path: path, Timeout: DefaultTimeout} }

func (c *Client) Devices(ctx context.Context) ([]Device, error) {
	out, err := c.run(ctx, "devices", "-l")
	if err != nil {
		return nil, err
	}
	return parseDevices(string(out)), nil
}

func (c *Client) Connect(ctx context.Context, address string) (string, error) {
	if err := validateToken("address", "ADB 地址", address); err != nil {
		return "", err
	}
	out, err := c.run(ctx, "connect", address)
	return strings.TrimSpace(string(out)), err
}

func (c *Client) Disconnect(ctx context.Context, address string) error {
	if err := validateToken("address", "ADB 地址", address); err != nil {
		return err
	}
	_, err := c.run(ctx, "disconnect", address)
	return err
}

func (c *Client) ExecOut(ctx context.Context, serial string, args ...string) ([]byte, error) {
	if err := validateToken("serial", "ADB 设备标识", serial); err != nil {
		return nil, err
	}
	return c.run(ctx, append([]string{"-s", serial}, args...)...)
}

func (c *Client) Shell(ctx context.Context, serial string, args ...string) (string, error) {
	if err := validateToken("serial", "ADB 设备标识", serial); err != nil {
		return "", err
	}
	out, err := c.run(ctx, append([]string{"-s", serial, "shell"}, args...)...)
	return strings.TrimSpace(string(out)), err
}

func (c *Client) Screenshot(ctx context.Context, serial string) ([]byte, error) {
	data, err := c.ExecOut(ctx, serial, "exec-out", "screencap", "-p")
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, apperrors.WithStatus(CodeADBCommandFailed, "ADB 截图返回了空数据", http.StatusBadGateway, true, map[string]any{"serial": serial, "reason": "empty_output"})
	}
	if !bytes.HasPrefix(data, pngSignature) {
		return nil, apperrors.WithStatus(CodeADBCommandFailed, "ADB 截图返回了无效的 PNG 数据", http.StatusBadGateway, true, map[string]any{"serial": serial, "reason": "invalid_png_signature", "outputLength": len(data)})
	}
	return data, nil
}

func (c *Client) Input(ctx context.Context, serial string, args ...string) (string, error) {
	return c.Shell(ctx, serial, append([]string{"input"}, args...)...)
}

func (c *Client) Forward(ctx context.Context, serial, local, remote string) error {
	for _, check := range [][3]string{{"serial", "ADB 设备标识", serial}, {"local", "ADB 本地端口", local}, {"remote", "ADB 远程端口", remote}} {
		if err := validateToken(check[0], check[1], check[2]); err != nil {
			return err
		}
	}
	_, err := c.run(ctx, "-s", serial, "forward", local, remote)
	return err
}

func (c *Client) Push(ctx context.Context, serial, local, remote string) error {
	if err := validateToken("serial", "ADB 设备标识", serial); err != nil {
		return err
	}
	if err := validatePath(local); err != nil {
		return err
	}
	if err := validateToken("remote", "ADB 远程路径", remote); err != nil {
		return err
	}
	_, err := c.run(ctx, "-s", serial, "push", local, remote)
	return err
}

func (c *Client) Reverse(ctx context.Context, serial, remote, local string) error {
	for _, check := range [][3]string{{"serial", "ADB 设备标识", serial}, {"remote", "ADB 远程套接字", remote}, {"local", "ADB 本地端口", local}} {
		if err := validateToken(check[0], check[1], check[2]); err != nil {
			return err
		}
	}
	_, err := c.run(ctx, "-s", serial, "reverse", remote, local)
	return err
}

func (c *Client) RemoveReverse(ctx context.Context, serial, remote string) error {
	if err := validateToken("serial", "ADB 设备标识", serial); err != nil {
		return err
	}
	if err := validateToken("remote", "ADB 远程套接字", remote); err != nil {
		return err
	}
	_, err := c.run(ctx, "-s", serial, "reverse", "--remove", remote)
	return err
}

func (c *Client) RemoveForward(ctx context.Context, serial, local string) error {
	if err := validateToken("serial", "ADB 设备标识", serial); err != nil {
		return err
	}
	if err := validateToken("local", "ADB 本地端口", local); err != nil {
		return err
	}
	_, err := c.run(ctx, "-s", serial, "forward", "--remove", local)
	return err
}

func (c *Client) run(ctx context.Context, args ...string) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	path, timeout := "", DefaultTimeout
	if c != nil {
		path = c.Path
		if c.Timeout > 0 {
			timeout = c.Timeout
		}
	}
	if err := validatePath(path); err != nil {
		return nil, err
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, path, args...)
	process.HideWindow(cmd)
	cmd.WaitDelay = commandWaitDelay
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	runErr := cmd.Run()
	if runErr == nil {
		return stdout.Bytes(), nil
	}
	stderrText := strings.TrimSpace(stderr.String())
	if stderrors.Is(runErr, fs.ErrNotExist) || stderrors.Is(runErr, exec.ErrNotFound) {
		return nil, apperrors.WithStatus(CodeADBNotFound, fmt.Sprintf("找不到 ADB 可执行文件：%s", path), http.StatusServiceUnavailable, false, map[string]any{"path": path, "error": runErr.Error()})
	}
	details := map[string]any{"path": path, "args": args, "error": runErr.Error()}
	if stderrText != "" {
		details["stderr"] = stderrText
	}
	if runCtx.Err() == context.DeadlineExceeded {
		details["timeout"] = timeout.String()
		msg := fmt.Sprintf("ADB 命令执行超时（%s）", timeout)
		if stderrText != "" {
			msg += "：" + stderrText
		}
		return nil, apperrors.WithStatus(CodeADBTimeout, msg, http.StatusGatewayTimeout, true, details)
	}
	if runCtx.Err() == context.Canceled || ctx.Err() == context.Canceled {
		return nil, apperrors.WithStatus(CodeADBCommandFailed, "ADB 命令已取消", http.StatusBadGateway, false, details)
	}
	exitCode := -1
	var exitErr *exec.ExitError
	if stderrors.As(runErr, &exitErr) {
		exitCode = exitErr.ExitCode()
	}
	details["exitCode"] = exitCode
	msg := "ADB 命令执行失败"
	if stderrText != "" {
		msg += "：" + stderrText
	}
	return nil, apperrors.WithStatus(CodeADBCommandFailed, msg, http.StatusBadGateway, exitCode >= 0, details)
}

func validatePath(path string) error {
	if strings.TrimSpace(path) == "" {
		return apperrors.Validation(CodeADBCommandFailed, "ADB 路径不能为空", map[string]any{"field": "path"})
	}
	for _, r := range path {
		if r == 0 || unicode.IsControl(r) {
			return apperrors.Validation(CodeADBCommandFailed, "ADB 路径包含非法字符", map[string]any{"field": "path"})
		}
	}
	return nil
}

func validateToken(field, label, value string) error {
	if strings.TrimSpace(value) == "" {
		return apperrors.Validation(CodeADBCommandFailed, label+"不能为空", map[string]any{"field": field})
	}
	for _, r := range value {
		if r == 0 || unicode.IsControl(r) || unicode.IsSpace(r) {
			return apperrors.Validation(CodeADBCommandFailed, label+"包含非法字符", map[string]any{"field": field})
		}
	}
	return nil
}

func parseDevices(output string) []Device {
	var devices []Device
	for _, raw := range strings.Split(output, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "List of devices attached") || strings.HasPrefix(line, "(no serial number)") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		d := Device{Serial: fields[0], State: "unknown", Raw: line}
		if len(fields) > 1 {
			d.State = fields[1]
		}
		for _, attr := range fields[min(len(fields), 2):] {
			k, v, ok := strings.Cut(attr, ":")
			if !ok {
				continue
			}
			switch k {
			case "product":
				d.Product = v
			case "model":
				d.Model = v
			case "device":
				d.Device = v
			case "transport_id":
				d.TransportID = v
			}
		}
		devices = append(devices, d)
	}
	return devices
}

// --- Device Stats ---

func (c *Client) DeviceStats(ctx context.Context, serial string) (*DeviceStats, error) {
	script := "echo " + markerLoad + "; cat /proc/loadavg; echo " + markerMem + "; cat /proc/meminfo | head -4; echo " + markerDisk +
		"; df -h /data | tail -1; echo " + markerTemp + "; dumpsys battery | grep temperature; echo " + markerTop + "; top -b -n 1 -d 0.3 | head -5"
	out, err := c.Shell(ctx, serial, script)
	if err != nil {
		return nil, err
	}
	return ParseDeviceStats(out), nil
}

func ParseDeviceStats(output string) *DeviceStats {
	section := func(start, end string) string {
		i := strings.Index(output, start)
		if i < 0 {
			return ""
		}
		s := output[i+len(start):]
		if end != "" {
			if j := strings.Index(s, end); j >= 0 {
				s = s[:j]
			}
		}
		return strings.TrimSpace(s)
	}
	stats := &DeviceStats{}
	loadParts := strings.Fields(section(markerLoad, markerMem))
	for i, dst := range []**float64{&stats.Load1M, &stats.Load5M, &stats.Load15M} {
		if i < len(loadParts) {
			if v, err := strconv.ParseFloat(loadParts[i], 64); err == nil {
				*dst = &v
			}
		}
	}
	topRaw := section(markerTop, "")
	if m, idle := topCPU.FindStringSubmatch(topRaw), topIdle.FindStringSubmatch(topRaw); m != nil && idle != nil {
		total, _ := strconv.Atoi(m[1])
		idleVal, _ := strconv.Atoi(idle[1])
		if total > 0 {
			v := int(float64(total-idleVal)/float64(total)*100 + 0.5)
			stats.CPUPct = &v
		}
	}
	mem := map[string]int{}
	for _, line := range strings.Split(section(markerMem, markerDisk), "\n") {
		if m := memLine.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			mem[m[1]], _ = strconv.Atoi(m[2])
		}
	}
	stats.MemTotalKB, stats.MemFreeKB = mem["MemTotal"], mem["MemAvailable"]
	if stats.MemFreeKB == 0 {
		stats.MemFreeKB = mem["MemFree"]
	}
	stats.MemUsedKB = stats.MemTotalKB - stats.MemFreeKB
	stats.SwapTotalKB, stats.SwapUsedKB = mem["SwapTotal"], mem["SwapTotal"]-mem["SwapFree"]
	stats.MemTotal, stats.MemUsed, stats.MemFree = formatKB(stats.MemTotalKB), formatKB(stats.MemUsedKB), formatKB(stats.MemFreeKB)
	if stats.MemTotalKB > 0 {
		v := int(float64(stats.MemUsedKB)/float64(stats.MemTotalKB)*100 + 0.5)
		stats.MemPct = &v
	}
	if disk := strings.Fields(section(markerDisk, markerTemp)); len(disk) >= 6 {
		stats.DiskTotal, stats.DiskUsed, stats.DiskFree = disk[1], disk[2], disk[3]
		if v, err := strconv.Atoi(strings.TrimSuffix(disk[4], "%")); err == nil {
			stats.DiskPct = &v
		}
	}
	if m := tempLine.FindStringSubmatch(section(markerTemp, markerTop)); m != nil {
		raw, _ := strconv.Atoi(m[1])
		v := raw / 10
		stats.Temp = &v
	}
	return stats
}

func formatKB(kb int) string {
	switch {
	case kb >= 1_048_576:
		return fmt.Sprintf("%.1fG", float64(kb)/1_048_576)
	case kb >= 1024:
		return fmt.Sprintf("%dM", int(float64(kb)/1024+0.5))
	default:
		return fmt.Sprintf("%dK", kb)
	}
}

// --- Windows Emulator Discovery ---

type EmulatorInstallation struct {
	ADBPath, Label, Source string
}
type emulatorSpec struct {
	names    []string
	label    string
	adbFiles []string
}
type windowsProcess struct {
	Name           string `json:"Name"`
	ExecutablePath string `json:"ExecutablePath"`
}

var windowsEmulatorSpecs = []emulatorSpec{
	{[]string{"HD-Player.exe"}, "BlueStacks", []string{"HD-Adb.exe", "adb.exe"}},
	{[]string{"dnplayer.exe"}, "LDPlayer", []string{"adb.exe"}},
	{[]string{"Nox.exe", "NoxVMHandle.exe"}, "夜神模拟器", []string{"nox_adb.exe", "adb.exe"}},
	{[]string{"MuMuPlayer.exe", "MuMuNxDevice.exe", "MuMuNxMain.exe", "MuMuManager.exe"}, "MuMu 模拟器", []string{"adb.exe", "shell/adb.exe", "nx_main/adb.exe", "nx_device/12.0/shell/adb.exe"}},
	{[]string{"MEmu.exe", "MEmuHeadless.exe"}, "逍遥模拟器", []string{"adb.exe", "MEmuHyperv/adb.exe"}},
}

type commonEmulatorPath struct {
	label   string
	relPath string
}

var windowsCommonEmulatorPaths = []commonEmulatorPath{
	{label: "MuMu 模拟器", relPath: `Program Files\Netease\MuMu\nx_main\adb.exe`},
	{label: "MuMu 模拟器", relPath: `Program Files\Netease\MuMu\nx_device\12.0\shell\adb.exe`},
	{label: "MuMu 模拟器", relPath: `Program Files\Netease\MuMuPlayer-12.0\shell\adb.exe`},
	{label: "MuMu 模拟器", relPath: `Program Files\Netease\MuMuPlayerGlobal-12.0\shell\adb.exe`},
	{label: "LDPlayer", relPath: `LDPlayer\LDPlayer9\adb.exe`},
	{label: "LDPlayer", relPath: `LDPlayer\LDPlayer4.0\adb.exe`},
	{label: "BlueStacks", relPath: `Program Files\BlueStacks_nxt\HD-Adb.exe`},
	{label: "BlueStacks", relPath: `Program Files\BlueStacks_nxt_cn\HD-Adb.exe`},
	{label: "夜神模拟器", relPath: `Program Files (x86)\Nox\bin\nox_adb.exe`},
	{label: "逍遥模拟器", relPath: `Program Files\Microvirt\MEmu\adb.exe`},
}

func DiscoverEmulatorADBs(ctx context.Context) []EmulatorInstallation {
	if runtime.GOOS != "windows" {
		return nil
	}
	isReg := func(p string) bool { info, err := os.Stat(p); return err == nil && info.Mode().IsRegular() }
	var procs []windowsProcess
	var filters []string
	for _, s := range windowsEmulatorSpecs {
		for _, n := range s.names {
			filters = append(filters, "Name='"+n+"'")
		}
	}
	cmd := "$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Filter \"" + strings.Join(filters, " OR ") + "\" | Select-Object Name, ExecutablePath | ConvertTo-Json -Compress"
	runCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	psCmd := exec.CommandContext(runCtx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd)
	process.HideWindow(psCmd)
	if out, err := psCmd.Output(); err == nil {
		procs = parseWindowsProcesses(out)
	}
	found := emulatorInstallations(procs, isReg)
	seen := make(map[string]bool, len(found))
	for _, inst := range found {
		seen[strings.ToLower(filepath.Clean(inst.ADBPath))] = true
	}
	for _, inst := range commonWindowsEmulatorInstallations([]string{`C:\`, `D:\`, `E:\`}, isReg) {
		key := strings.ToLower(filepath.Clean(inst.ADBPath))
		if !seen[key] {
			seen[key] = true
			found = append(found, inst)
		}
	}
	return found
}

func commonWindowsEmulatorInstallations(drives []string, isRegularFile func(string) bool) []EmulatorInstallation {
	seen, out := map[string]bool{}, make([]EmulatorInstallation, 0)
	for _, drive := range drives {
		for _, spec := range windowsCommonEmulatorPaths {
			cand := drive + spec.relPath
			key := strings.ToLower(filepath.Clean(cand))
			if !seen[key] && isRegularFile(cand) {
				seen[key] = true
				out = append(out, EmulatorInstallation{ADBPath: cand, Label: spec.label, Source: "emulator-adb"})
			}
		}
	}
	return out
}

func parseWindowsProcesses(output []byte) []windowsProcess {
	trimmed := strings.TrimSpace(string(output))
	if trimmed == "" {
		return nil
	}
	var procs []windowsProcess
	if json.Unmarshal([]byte(trimmed), &procs) == nil {
		return procs
	}
	var single windowsProcess
	if json.Unmarshal([]byte(trimmed), &single) == nil && (single.Name != "" || single.ExecutablePath != "") {
		return []windowsProcess{single}
	}
	return nil
}

func emulatorInstallations(processes []windowsProcess, isRegularFile func(string) bool) []EmulatorInstallation {
	seen, out := map[string]bool{}, make([]EmulatorInstallation, 0)
	for _, proc := range processes {
		if strings.TrimSpace(proc.ExecutablePath) == "" {
			continue
		}
		var spec *emulatorSpec
		for i := range windowsEmulatorSpecs {
			for _, name := range windowsEmulatorSpecs[i].names {
				if strings.EqualFold(name, proc.Name) {
					spec = &windowsEmulatorSpecs[i]
					break
				}
			}
		}
		if spec == nil {
			continue
		}
		exe := filepath.Clean(proc.ExecutablePath)
		for _, root := range []string{filepath.Dir(exe), filepath.Dir(filepath.Dir(exe))} {
			for _, f := range spec.adbFiles {
				cand := filepath.Join(root, filepath.FromSlash(f))
				key := strings.ToLower(filepath.Clean(cand))
				if !seen[key] && isRegularFile(cand) {
					seen[key] = true
					out = append(out, EmulatorInstallation{ADBPath: cand, Label: spec.label, Source: "emulator-adb"})
				}
			}
		}
	}
	return out
}
