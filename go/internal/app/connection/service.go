package connection

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/adb"
)

const (
	DefaultProbeTimeout = 400 * time.Millisecond
	DefaultConnectWait  = time.Second
	DefaultConnectPoll  = 200 * time.Millisecond
	DefaultTestBudget   = 10 * time.Second

	VerdictReady          = "ready"
	VerdictBooting        = "booting"
	VerdictOffline        = "offline"
	VerdictAbsent         = "absent"
	VerdictUnauthorized   = "unauthorized"
	VerdictADBMismatch    = "adb_mismatch"
	VerdictADBUnavailable = "adb_unavailable"
)

var defaultLocalAddresses = []string{
	"127.0.0.1:16384", "127.0.0.1:5555", "127.0.0.1:7555", "127.0.0.1:62001", "127.0.0.1:21503",
}

type Options struct {
	LocalAddresses []string
	ProbeTimeout   time.Duration
	ConnectWait    time.Duration
	ConnectPoll    time.Duration
	TestBudget     time.Duration
	Logger         *slog.Logger
	Probe          func(ctx context.Context, address string, timeout time.Duration) bool
	EmulatorADBs   func(ctx context.Context) []adb.EmulatorInstallation
	BundledADBPath string
	Sleep          func(ctx context.Context, duration time.Duration) bool
	SharedADBGuard func(ctx context.Context, adbPath string) adb.SharedADBGuardResult
}

type Service struct {
	localAddresses []string
	probeTimeout   time.Duration
	connectWait    time.Duration
	connectPoll    time.Duration
	testBudget     time.Duration
	logger         *slog.Logger
	probe          func(context.Context, string, time.Duration) bool
	emulatorADBs   func(context.Context) []adb.EmulatorInstallation
	bundledADBPath string
	sleep          func(context.Context, time.Duration) bool
	sharedADBGuard func(context.Context, string) adb.SharedADBGuardResult
}

type Device struct {
	Address string `json:"address"`
	Serial  string `json:"serial,omitempty"`
	State   string `json:"state"`
	Details string `json:"details,omitempty"`
	ADBPath string `json:"adbPath,omitempty"`
	Source  string `json:"source"`
	Model   string `json:"model,omitempty"`
	Raw     string `json:"raw,omitempty"`
}

type Installation struct {
	ADBPath string `json:"adbPath"`
	Label   string `json:"label"`
	Source  string `json:"source"`
}

type DiscoveryResult struct {
	Success          bool                      `json:"success"`
	ADBAvailable     bool                      `json:"adbAvailable"`
	Message          string                    `json:"message"`
	Devices          []Device                  `json:"devices"`
	Candidates       []Device                  `json:"candidates"`
	ADBInstallations []Installation            `json:"adbInstallations"`
	SharedADB        *adb.SharedADBGuardResult `json:"sharedAdb,omitempty"`
}

type TestResult struct {
	Success       bool                      `json:"success"`
	Message       string                    `json:"message"`
	Connected     bool                      `json:"connected"`
	State         string                    `json:"state"`
	Verdict       string                    `json:"verdict"`
	ReasonCode    string                    `json:"reasonCode,omitempty"`
	Remediation   string                    `json:"remediation,omitempty"`
	SharedADB     *adb.SharedADBGuardResult `json:"sharedAdb,omitempty"`
	BootCompleted *bool                     `json:"bootCompleted,omitempty"`
	BudgetMs      int64                     `json:"budgetMs,omitempty"`
	ElapsedMs     int64                     `json:"elapsedMs,omitempty"`
	ADBPath       string                    `json:"adbPath"`
	Address       string                    `json:"address"`
}

func New(options Options) *Service {
	s := &Service{
		localAddresses: defaultLocalAddresses, probeTimeout: DefaultProbeTimeout,
		connectWait: DefaultConnectWait, connectPoll: DefaultConnectPoll, testBudget: DefaultTestBudget,
		logger: slog.Default(), probe: probeAddress, emulatorADBs: adb.DiscoverEmulatorADBs,
		sleep: waitContext, sharedADBGuard: adb.GuardSharedServer,
	}
	if options.LocalAddresses != nil {
		s.localAddresses = options.LocalAddresses
	}
	s.localAddresses = append([]string(nil), s.localAddresses...)
	if options.ProbeTimeout > 0 {
		s.probeTimeout = options.ProbeTimeout
	}
	if options.ConnectWait > 0 {
		s.connectWait = options.ConnectWait
	}
	if options.ConnectPoll > 0 {
		s.connectPoll = options.ConnectPoll
	}
	if options.TestBudget > 0 {
		s.testBudget = options.TestBudget
	}
	if options.Logger != nil {
		s.logger = options.Logger
	}
	if options.Probe != nil {
		s.probe = options.Probe
	}
	if options.EmulatorADBs != nil {
		s.emulatorADBs = options.EmulatorADBs
	}
	s.bundledADBPath = strings.TrimSpace(options.BundledADBPath)
	if options.Sleep != nil {
		s.sleep = options.Sleep
	}
	if options.SharedADBGuard != nil {
		s.sharedADBGuard = options.SharedADBGuard
	}
	return s
}

func (s *Service) Test(ctx context.Context, adbPath, address string) (TestResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	startedAt := time.Now()
	budget := s.testBudget
	if budget <= 0 {
		budget = DefaultTestBudget
	}
	if dl, ok := ctx.Deadline(); ok {
		if rem := time.Until(dl); rem > 0 && rem < budget {
			budget = rem
		}
	}
	testCtx, cancel := context.WithTimeout(ctx, budget)
	defer cancel()

	result := TestResult{
		ADBPath:  adbPath,
		Address:  address,
		State:    "unknown",
		Verdict:  VerdictAbsent,
		BudgetMs: budget.Milliseconds(),
	}
	finish := func(r TestResult) TestResult {
		r.ElapsedMs = time.Since(startedAt).Milliseconds()
		return r
	}

	guard := s.sharedADBGuard(testCtx, adbPath)
	result.SharedADB = &guard
	if !guard.Safe {
		if guard.Mismatch {
			result.Verdict = VerdictADBMismatch
			result.ReasonCode = "ADB_PROTOCOL_MISMATCH"
			result.Message = guard.Summary
			result.Remediation = guard.Remediation
			return finish(result), nil
		}
		if guard.ServerStatus == adb.ADBServerTimeout {
			result.Verdict = VerdictOffline
			result.ReasonCode = "ADB_SERVER_TIMEOUT"
			result.Message = guard.Summary
			result.Remediation = guard.Remediation
			return finish(result), nil
		}
	}

	client := adb.New(adbPath)
	devices, err := client.Devices(testCtx)
	if err != nil {
		return TestResult{}, err
	}
	state, found := deviceState(devices, address)
	if found {
		result.State = normalizeState(state)
	}
	if found && result.State == "device" {
		return finish(s.verifyDeviceReady(testCtx, client, result, "已连接到 "+address)), nil
	}
	if strings.Contains(address, ":") && (!found || result.State == "offline") {
		if _, err := client.Connect(testCtx, address); err != nil {
			s.logger.Debug("adb connect failed during connection test", "address", address, "error", err)
		}
		if s.waitForDevice(testCtx, client, address) {
			result.State = "device"
			return finish(s.verifyDeviceReady(testCtx, client, result, "成功连接到 "+address)), nil
		}
		if refreshed, err := client.Devices(testCtx); err == nil {
			if st, ok := deviceState(refreshed, address); ok {
				result.State = normalizeState(st)
			}
		}
	}
	switch result.State {
	case "unauthorized":
		result.Verdict = VerdictUnauthorized
		result.ReasonCode = "DEVICE_UNAUTHORIZED"
		result.Message = fmt.Sprintf("设备 %s 未授权，请在设备或模拟器上允许调试后重试", address)
		result.Remediation = "请在模拟器或手机屏幕弹出「允许 USB 调试」对话框时点击确定，并勾选始终允许"
	case "offline":
		result.Verdict = VerdictOffline
		result.ReasonCode = "DEVICE_OFFLINE"
		result.Message = fmt.Sprintf("设备 %s 处于离线状态，请重启 ADB 或模拟器后重试", address)
		result.Remediation = "目标设备已被 ADB 发现但处于 offline 状态，建议等待模拟器启动完成或重启对应多开实例"
	default:
		result.Verdict = VerdictAbsent
		result.ReasonCode = "DEVICE_ABSENT"
		result.Message = fmt.Sprintf("无法连接到 %s，请确保模拟器已启动并已开启 ADB 调试", address)
		result.Remediation = "请确认模拟器已开机、已开启 ADB 调试，且端口与地址配置一致（可点击「查找设备」自动识别）"
	}
	return finish(result), nil
}

func (s *Service) verifyDeviceReady(ctx context.Context, client *adb.Client, result TestResult, readyMessage string) TestResult {
	booted, known := checkBootCompleted(ctx, client, result.Address)
	if known {
		result.BootCompleted = &booted
		if !booted {
			result.Success = false
			result.Connected = false
			result.Verdict = VerdictBooting
			result.ReasonCode = "DEVICE_BOOTING"
			result.Message = fmt.Sprintf("设备 %s 正在启动中，请等待系统就绪后重试", result.Address)
			result.Remediation = "ADB 链路已建立，但 Android 系统尚未完成开机（sys.boot_completed=0），请稍候 10–30 秒"
			return result
		}
	}
	result.Success = true
	result.Connected = true
	result.State = "device"
	result.Verdict = VerdictReady
	result.ReasonCode = "DEVICE_READY"
	result.Message = readyMessage
	return result
}

func checkBootCompleted(ctx context.Context, client *adb.Client, serial string) (booted bool, known bool) {
	checkCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	out, err := client.Shell(checkCtx, serial, "getprop", "sys.boot_completed")
	if err != nil {
		return false, false
	}
	switch strings.TrimSpace(out) {
	case "1":
		return true, true
	case "0":
		return false, true
	default:
		return false, false
	}
}

func (s *Service) Discover(ctx context.Context, adbPath string) (DiscoveryResult, error) {
	result := DiscoveryResult{Success: true, ADBAvailable: true, Devices: []Device{}, Candidates: []Device{}, ADBInstallations: []Installation{}}
	guard := s.sharedADBGuard(ctx, adbPath)
	result.SharedADB = &guard
	byAddress, order := map[string]Device{}, []string{}
	addDevice := func(d Device) {
		existing, ok := byAddress[d.Address]
		if !ok {
			order = append(order, d.Address)
		}
		if !ok || (existing.Source == "emulator-adb" && d.Source != "emulator-adb") {
			byAddress[d.Address] = d
		}
	}
	var configuredErr error
	if guard.Mismatch {
		result.ADBAvailable = false
		s.logger.Warn("configured ADB protocol mismatch with shared server during discovery", "path", adbPath, "serverProtocol", guard.ServerProtocol, "clientProtocol", guard.ClientProtocol)
	} else if devices, err := adb.New(adbPath).Devices(ctx); err != nil {
		configuredErr, result.ADBAvailable = err, false
		s.logger.Debug("configured ADB unavailable during discovery", "path", adbPath, "error", err)
	} else {
		for _, d := range devices {
			addDevice(deviceFromADB(d, adbPath, "adb", ""))
		}
	}
	installations := s.emulatorADBs(ctx)
	if bundled := s.bundledADBPath; bundled != "" {
		if info, err := os.Stat(bundled); err == nil && !info.IsDir() {
			cleanBundled := filepath.Clean(bundled)
			dup := strings.EqualFold(filepath.Clean(strings.TrimSpace(adbPath)), cleanBundled)
			for _, inst := range installations {
				if strings.EqualFold(filepath.Clean(inst.ADBPath), cleanBundled) {
					dup = true
					break
				}
			}
			if !dup {
				installations = append(installations, adb.EmulatorInstallation{
					ADBPath: cleanBundled,
					Label:   "La Pluma 内置 ADB",
					Source:  "bundled-adb",
				})
			}
		}
	}
	for _, inst := range installations {
		result.ADBInstallations = append(result.ADBInstallations, Installation{ADBPath: inst.ADBPath, Label: inst.Label, Source: inst.Source})
		instGuard := s.sharedADBGuard(ctx, inst.ADBPath)
		if instGuard.Mismatch {
			s.logger.Debug("skipping emulator ADB during discovery to protect shared server", "path", inst.ADBPath, "serverProtocol", instGuard.ServerProtocol, "clientProtocol", instGuard.ClientProtocol)
			continue
		}
		if devices, err := adb.New(inst.ADBPath).Devices(ctx); err != nil {
			s.logger.Debug("emulator ADB unavailable during discovery", "path", inst.ADBPath, "error", err)
		} else {
			for _, d := range devices {
				addDevice(deviceFromADB(d, inst.ADBPath, inst.Source, inst.Label))
			}
		}
	}
	if configuredErr != nil && len(installations) == 0 {
		return DiscoveryResult{}, configuredErr
	}
	known := make(map[string]bool, len(order))
	for _, addr := range order {
		result.Devices = append(result.Devices, byAddress[addr])
		known[addr] = true
	}
	result.Candidates = s.probeCandidates(ctx, known)
	total := len(result.Devices) + len(result.Candidates)
	switch {
	case total > 0:
		result.Message = fmt.Sprintf("找到 %d 个设备或可尝试地址", total)
	case guard.Mismatch:
		result.Message = guard.Summary
	case len(result.ADBInstallations) > 0:
		result.Message = fmt.Sprintf("未找到已连接的模拟器，已发现 %d 个模拟器内置 ADB", len(result.ADBInstallations))
	default:
		result.Message = "未找到已连接的模拟器"
	}
	return result, nil
}

func (s *Service) probeCandidates(ctx context.Context, known map[string]bool) []Device {
	if len(s.localAddresses) == 0 {
		return []Device{}
	}
	type probeResult struct {
		address   string
		reachable bool
	}
	ch := make(chan probeResult, len(s.localAddresses))
	var wg sync.WaitGroup
	for _, addr := range s.localAddresses {
		wg.Add(1)
		go func(a string) {
			defer wg.Done()
			ch <- probeResult{a, s.probe(ctx, a, s.probeTimeout)}
		}(addr)
	}
	wg.Wait()
	close(ch)
	reachable := make(map[string]bool, len(s.localAddresses))
	for r := range ch {
		reachable[r.address] = r.reachable
	}
	candidates := []Device{}
	for _, addr := range s.localAddresses {
		if reachable[addr] && !known[addr] {
			candidates = append(candidates, Device{Address: addr, State: "candidate", Details: "发现可尝试连接的本机模拟器端口", Source: "local-port"})
		}
	}
	return candidates
}

func (s *Service) waitForDevice(ctx context.Context, client *adb.Client, address string) bool {
	deadline := time.Now().Add(s.connectWait)
	for {
		if devices, err := client.Devices(ctx); err == nil {
			if state, ok := deviceState(devices, address); ok && state == "device" {
				return true
			}
		}
		if !time.Now().Before(deadline) || !s.sleep(ctx, s.connectPoll) {
			return false
		}
	}
}

func deviceFromADB(d adb.Device, adbPath, source, label string) Device {
	details := ""
	if source == "emulator-adb" && label != "" {
		details = label + " 内置 ADB"
	}
	return Device{Address: d.Serial, Serial: d.Serial, State: normalizeState(d.State), Details: details, ADBPath: adbPath, Source: source, Model: d.Model, Raw: d.Raw}
}

func deviceState(devices []adb.Device, address string) (string, bool) {
	for _, d := range devices {
		if d.Serial == address {
			return d.State, true
		}
	}
	return "", false
}

func normalizeState(state string) string {
	switch state {
	case "device", "offline", "unauthorized":
		return state
	default:
		return "unknown"
	}
}

func probeAddress(ctx context.Context, address string, timeout time.Duration) bool {
	conn, err := (&net.Dialer{Timeout: timeout}).DialContext(ctx, "tcp", address)
	if err != nil {
		return false
	}
	_ = conn.Close()
	return true
}

func waitContext(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
