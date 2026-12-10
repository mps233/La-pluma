package connection

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/adb"
)

const (
	DefaultProbeTimeout = 400 * time.Millisecond
	DefaultConnectWait  = time.Second
	DefaultConnectPoll  = 200 * time.Millisecond
)

var defaultLocalAddresses = []string{
	"127.0.0.1:16384", "127.0.0.1:5555", "127.0.0.1:7555", "127.0.0.1:62001", "127.0.0.1:21503",
}

type Options struct {
	LocalAddresses []string
	ProbeTimeout   time.Duration
	ConnectWait    time.Duration
	ConnectPoll    time.Duration
	Logger         *slog.Logger
	Probe          func(ctx context.Context, address string, timeout time.Duration) bool
	EmulatorADBs   func(ctx context.Context) []adb.EmulatorInstallation
	Sleep          func(ctx context.Context, duration time.Duration) bool
}

type Service struct {
	localAddresses []string
	probeTimeout   time.Duration
	connectWait    time.Duration
	connectPoll    time.Duration
	logger         *slog.Logger
	probe          func(context.Context, string, time.Duration) bool
	emulatorADBs   func(context.Context) []adb.EmulatorInstallation
	sleep          func(context.Context, time.Duration) bool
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
	Success          bool           `json:"success"`
	ADBAvailable     bool           `json:"adbAvailable"`
	Message          string         `json:"message"`
	Devices          []Device       `json:"devices"`
	Candidates       []Device       `json:"candidates"`
	ADBInstallations []Installation `json:"adbInstallations"`
}

type TestResult struct {
	Success   bool   `json:"success"`
	Message   string `json:"message"`
	Connected bool   `json:"connected"`
	State     string `json:"state"`
	ADBPath   string `json:"adbPath"`
	Address   string `json:"address"`
}

func New(options Options) *Service {
	s := &Service{
		localAddresses: defaultLocalAddresses, probeTimeout: DefaultProbeTimeout,
		connectWait: DefaultConnectWait, connectPoll: DefaultConnectPoll,
		logger: slog.Default(), probe: probeAddress, emulatorADBs: adb.DiscoverEmulatorADBs, sleep: waitContext,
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
	if options.Logger != nil {
		s.logger = options.Logger
	}
	if options.Probe != nil {
		s.probe = options.Probe
	}
	if options.EmulatorADBs != nil {
		s.emulatorADBs = options.EmulatorADBs
	}
	if options.Sleep != nil {
		s.sleep = options.Sleep
	}
	return s
}

func (s *Service) Test(ctx context.Context, adbPath, address string) (TestResult, error) {
	result := TestResult{ADBPath: adbPath, Address: address, State: "unknown"}
	client := adb.New(adbPath)
	devices, err := client.Devices(ctx)
	if err != nil {
		return TestResult{}, err
	}
	state, found := deviceState(devices, address)
	if found {
		result.State = normalizeState(state)
	}
	if found && result.State == "device" {
		result.Success, result.Connected, result.Message = true, true, "已连接到 "+address
		return result, nil
	}
	if strings.Contains(address, ":") && (!found || result.State == "offline") {
		if _, err := client.Connect(ctx, address); err != nil {
			s.logger.Debug("adb connect failed during connection test", "address", address, "error", err)
		}
		if s.waitForDevice(ctx, client, address) {
			result.Success, result.Connected, result.State, result.Message = true, true, "device", "成功连接到 "+address
			return result, nil
		}
		if refreshed, err := client.Devices(ctx); err == nil {
			if st, ok := deviceState(refreshed, address); ok {
				result.State = normalizeState(st)
			}
		}
	}
	switch result.State {
	case "unauthorized":
		result.Message = fmt.Sprintf("设备 %s 未授权，请在设备或模拟器上允许调试后重试", address)
	case "offline":
		result.Message = fmt.Sprintf("设备 %s 处于离线状态，请重启 ADB 或模拟器后重试", address)
	default:
		result.Message = fmt.Sprintf("无法连接到 %s，请确保模拟器已启动并已开启 ADB 调试", address)
	}
	return result, nil
}

func (s *Service) Discover(ctx context.Context, adbPath string) (DiscoveryResult, error) {
	result := DiscoveryResult{Success: true, ADBAvailable: true, Devices: []Device{}, Candidates: []Device{}, ADBInstallations: []Installation{}}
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
	if devices, err := adb.New(adbPath).Devices(ctx); err != nil {
		configuredErr, result.ADBAvailable = err, false
		s.logger.Debug("configured ADB unavailable during discovery", "path", adbPath, "error", err)
	} else {
		for _, d := range devices {
			addDevice(deviceFromADB(d, adbPath, "adb", ""))
		}
	}
	installations := s.emulatorADBs(ctx)
	for _, inst := range installations {
		result.ADBInstallations = append(result.ADBInstallations, Installation{ADBPath: inst.ADBPath, Label: inst.Label, Source: inst.Source})
		if devices, err := adb.New(inst.ADBPath).Devices(ctx); err != nil {
			s.logger.Debug("emulator ADB unavailable during discovery", "path", inst.ADBPath, "error", err)
		} else {
			for _, d := range devices {
				addDevice(deviceFromADB(d, inst.ADBPath, "emulator-adb", inst.Label))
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
