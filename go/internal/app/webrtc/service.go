package webrtc

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pion/turn/v5"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/adb"
	"github.com/mps233/la-pluma/go/internal/infra/maccapture"
	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
	scwebrtc "github.com/mps233/la-pluma/go/internal/infra/webrtc"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

const (
	defaultDeviceID         = "mumu-la-pluma"
	defaultTURNPort         = 3478
	turnFallbackPortSpan    = 32
	turnRealm               = "la-pluma"
	mumuSoftEncoderMaxBits  = 12_000_000
	backendScreenCaptureKit = "screencapturekit"
	backendScrcpy           = "scrcpy"
)

var wmSizePattern = regexp.MustCompile(`(\d+)x(\d+)`)

type StartRequest struct {
	ADBPath, Address, DeviceID, ServerPath, ServerVersion string
	MaxSize, MaxFPS, BitRate                              int
}

type turnCredentials struct {
	port               int
	publicIP           net.IP
	username, password string
	hasUDP, hasTCP     bool
}

type activeRuntime struct {
	session                    *scrcpy.Session
	videoCloser                io.Closer
	captureBackend             string
	publisher                  *scwebrtc.Publisher
	adbPath, address, deviceID string
	maxSize, maxFPS, bitRate   int
	startedAt                  time.Time
}

func (r *activeRuntime) closeAll() error {
	if r == nil {
		return nil
	}
	if r.publisher != nil {
		r.publisher.Close()
	}
	if r.videoCloser != nil {
		_ = r.videoCloser.Close()
	}
	if r.session != nil {
		return r.session.Close()
	}
	return nil
}

type Service struct {
	cfg             config.Config
	logger          *slog.Logger
	mu              sync.Mutex
	current         *activeRuntime
	turnMu          sync.Mutex
	turnServer      *turn.Server
	turnCredentials *turnCredentials
	adbPath         string
	address         string
	deviceID        string
	serverPath      string
	serverVersion   string
	maxSize         int
	maxFPS          int
	bitRate         int
}

func New(cfg config.Config, logger *slog.Logger) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	d := config.DefaultTuning()
	return &Service{
		cfg: cfg, logger: logger,
		adbPath:       firstNonEmpty(cfg.Tuning.ADBPath, d.ADBPath),
		address:       firstNonEmpty(cfg.Tuning.ADBAddress, d.ADBAddress),
		deviceID:      firstNonEmpty(cfg.Tuning.WebRTCDeviceID, defaultDeviceID),
		serverPath:    resolveServerPath(cfg.Tuning.ScrcpyServerPath),
		serverVersion: firstNonEmpty(cfg.Tuning.ScrcpyServerVersion, "5.0.1"),
		maxSize:       960, maxFPS: 60, bitRate: 4_000_000,
	}
}

func resolveServerPath(configured string) string {
	if v := strings.TrimSpace(configured); v != "" {
		return v
	}
	cands := []string{"resources/scrcpy-server-v5.0.1", "resources/scrcpy-server", "../resources/scrcpy-server-v5.0.1", "../resources/scrcpy-server"}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		cands = append(cands, filepath.Join(dir, "scrcpy-server"), filepath.Join(dir, "resources", "scrcpy-server"), filepath.Join(dir, "..", "resources", "scrcpy-server"))
	}
	for _, c := range cands {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			if abs, err := filepath.Abs(c); err == nil {
				return abs
			}
			return c
		}
	}
	return ""
}

func (s *Service) Start(ctx context.Context, req StartRequest) (map[string]any, error) {
	s.ensureTURN()
	s.mu.Lock()
	defer s.mu.Unlock()
	adbPath, addr, devID, srvPath := firstNonEmpty(req.ADBPath, s.adbPath), firstNonEmpty(req.Address, s.address), firstNonEmpty(req.DeviceID, s.deviceID), firstNonEmpty(req.ServerPath, s.serverPath)
	maxSize, maxFPS, bitRate := positive(req.MaxSize, s.maxSize), positive(req.MaxFPS, s.maxFPS), positive(req.BitRate, s.bitRate)
	if s.current != nil {
		changed := (req.MaxSize > 0 && maxSize != s.current.maxSize) || (req.MaxFPS > 0 && maxFPS != s.current.maxFPS) ||
			(req.BitRate > 0 && bitRate != s.current.bitRate) || (req.ADBPath != "" && adbPath != s.current.adbPath) ||
			(req.Address != "" && addr != s.current.address) || (req.DeviceID != "" && devID != s.current.deviceID)
		if !changed {
			return s.statusLocked(), nil
		}
		_ = s.current.closeAll()
		s.current = nil
	}
	if srvPath == "" {
		return nil, fmt.Errorf("找不到 scrcpy-server jar；请设置 LA_PLUMA_SCRCPY_SERVER_PATH")
	}
	client := adb.New(adbPath)
	if err := ensureDevice(ctx, client, addr); err != nil {
		return nil, err
	}
	srvVer := firstNonEmpty(req.ServerVersion, s.serverVersion)
	session, videoCloser, pub, backend, err := s.startCapturePipeline(ctx, client, addr, srvPath, srvVer, maxSize, maxFPS, bitRate)
	if err != nil {
		return nil, err
	}
	pub.SetOnEnded(func() { s.handleVideoEnded(pub) })
	go pub.FeedVideo()
	s.current = &activeRuntime{
		session: session, videoCloser: videoCloser, captureBackend: backend, publisher: pub,
		adbPath: adbPath, address: addr, deviceID: devID, maxSize: maxSize, maxFPS: maxFPS, bitRate: bitRate, startedAt: time.Now(),
	}
	return s.statusLocked(), nil
}

func (s *Service) startCapturePipeline(
	ctx context.Context, client *adb.Client, addr, srvPath, srvVer string, maxSize, maxFPS, bitRate int,
) (*scrcpy.Session, io.Closer, *scwebrtc.Publisher, string, error) {
	if isLocalEmulatorAddress(addr) {
		devW, devH := queryAndroidDisplaySize(ctx, client, addr)
		hwVideo, err := maccapture.Start(ctx, maccapture.Options{
			MaxSize: maxSize, MaxFPS: maxFPS, BitRate: bitRate,
			DeviceWidth: devW, DeviceHeight: devH, Logger: s.logger,
		})
		if err == nil {
			winW, winH := hwVideo.WindowSize()
			touchW, touchH := maccapture.OrientedDisplaySize(winW, winH, devW, devH)
			if touchW <= 0 || touchH <= 0 {
				touchW, touchH = hwVideo.FrameSize()
			}
			ctrl := scrcpy.New(scrcpy.Options{
				ADB: client, Serial: addr, ServerPath: srvPath, ServerVersion: srvVer,
				Control: true, NoVideo: true, Logger: s.logger,
			})
			ctrl.SetFrameSize(touchW, touchH)
			if ctrlErr := ctrl.Start(ctx); ctrlErr == nil {
				pub, pubErr := scwebrtc.NewWithVideoSource(hwVideo, ctrl, s.logger)
				if pubErr == nil {
					s.logger.Info("webrtc preview using native macOS hardware capture", "address", addr, "touchSize", fmt.Sprintf("%dx%d", touchW, touchH))
					return ctrl, hwVideo, pub, backendScreenCaptureKit, nil
				}
				_ = ctrl.Close()
				_ = hwVideo.Close()
				s.logger.Warn("webrtc hardware publisher init failed, falling back to scrcpy", "error", pubErr)
			} else {
				_ = hwVideo.Close()
				s.logger.Warn("scrcpy control-only session failed, falling back to full scrcpy", "error", ctrlErr)
			}
		} else if !errors.Is(err, maccapture.ErrUnsupported) {
			s.logger.Info("native macOS hardware capture unavailable, falling back to scrcpy", "reason", err.Error())
		}
	}

	scrcpyBitRate := bitRate
	if isLocalEmulatorAddress(addr) && scrcpyBitRate > mumuSoftEncoderMaxBits {
		scrcpyBitRate = mumuSoftEncoderMaxBits
	}
	session := scrcpy.New(scrcpy.Options{
		ADB: client, Serial: addr, ServerPath: srvPath, ServerVersion: srvVer,
		BitRate: scrcpyBitRate, MaxSize: maxSize, MaxFPS: maxFPS, Control: true, Logger: s.logger,
	})
	if err := session.Start(ctx); err != nil {
		return nil, nil, nil, "", err
	}
	pub, err := scwebrtc.New(session, s.logger)
	if err != nil {
		_ = session.Close()
		return nil, nil, nil, "", err
	}
	return session, nil, pub, backendScrcpy, nil
}

func (s *Service) handleVideoEnded(pub *scwebrtc.Publisher) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil || s.current.publisher != pub {
		return
	}
	_ = s.current.closeAll()
	s.current = nil
}

func (s *Service) Stop(ctx context.Context) error {
	s.stopTURN()
	s.mu.Lock()
	entry := s.current
	s.current = nil
	s.mu.Unlock()
	if entry == nil {
		return nil
	}
	return entry.closeAll()
}

func (s *Service) currentSession() (*scrcpy.Session, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil || s.current.session == nil {
		return nil, apperrors.WithStatus("WEBRTC_NOT_RUNNING", "实时预览未启动", 409, false, nil)
	}
	return s.current.session, nil
}

func (s *Service) GetClipboard(ctx context.Context) (string, error) {
	sess, err := s.currentSession()
	if err != nil {
		return "", err
	}
	text, err := sess.GetClipboard(ctx)
	if err != nil {
		return "", apperrors.WithStatus("WEBRTC_CLIPBOARD_READ_FAILED", "读取设备剪贴板失败", 502, true, map[string]any{"error": err.Error()})
	}
	return text, nil
}

func (s *Service) SetClipboard(ctx context.Context, text string, paste bool) error {
	sess, err := s.currentSession()
	if err != nil {
		return err
	}
	if err := sess.SetClipboard(ctx, text, paste); err != nil {
		return apperrors.WithStatus("WEBRTC_CLIPBOARD_WRITE_FAILED", "写入设备剪贴板失败", 502, true, map[string]any{"error": err.Error()})
	}
	return nil
}

func IsAllowedNavigationKeycode(keycode int) bool {
	return keycode == scrcpy.KeycodeHome || keycode == scrcpy.KeycodeBack || keycode == scrcpy.KeycodeAppSwitch
}

func (s *Service) SendKeyEventWithConnection(ctx context.Context, keycode int, adbPath, address string) (string, error) {
	if !IsAllowedNavigationKeycode(keycode) {
		return "", apperrors.Validation("AGENT_VALIDATION_KEYEVENT_INVALID", "不支持的导航按键 keycode", map[string]any{"keycode": keycode})
	}
	s.mu.Lock()
	var sess *scrcpy.Session
	if s.current != nil {
		sess = s.current.session
	}
	s.mu.Unlock()
	if sess != nil {
		if err := sess.SendKeyTap(keycode); err == nil {
			return "scrcpy", nil
		}
	}
	p, a := s.connectionFor(adbPath, address)
	client := adb.New(p)
	kcStr := strconv.Itoa(keycode)
	if _, err := client.Input(ctx, a, "keyevent", kcStr); err != nil {
		if strings.Contains(a, ":") {
			if _, connErr := client.Connect(ctx, a); connErr == nil {
				if _, retryErr := client.Input(ctx, a, "keyevent", kcStr); retryErr == nil {
					return "adb", nil
				}
			}
		}
		return "", apperrors.WithStatus("AGENT_KEYEVENT_FAILED", "发送模拟器按键失败", 502, true, map[string]any{"keycode": keycode, "error": err.Error()})
	}
	return "adb", nil
}

func (s *Service) CurrentPublisher() *scwebrtc.Publisher {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil {
		return nil
	}
	return s.current.publisher
}

func (s *Service) Status() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.statusLocked()
}

func (s *Service) statusLocked() map[string]any {
	info, err := os.Stat(s.serverPath)
	installed := s.serverPath != "" && err == nil && !info.IsDir()
	st := map[string]any{
		"installed": installed, "serverRunning": s.current != nil, "signalingUrl": "/webrtc-signaling",
		"deviceId": s.deviceID, "devices": []string{}, "serverVersion": s.serverVersion,
	}
	if s.current != nil {
		w, h := s.current.publisher.SessionWidth(), s.current.publisher.SessionHeight()
		if w == 0 || h == 0 {
			w, h = s.current.session.FrameSize()
		}
		st["deviceId"], st["address"], st["width"], st["height"] = s.current.deviceID, s.current.address, w, h
		st["captureBackend"] = s.current.captureBackend
		st["viewers"], st["startedAt"], st["devices"] = s.current.publisher.PeerCount(), s.current.startedAt.UTC().Format(time.RFC3339), []string{s.current.address}
	}
	return st
}

func (s *Service) SetConnection(adbPath, address string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if v := strings.TrimSpace(adbPath); v != "" {
		s.adbPath = v
	}
	if v := strings.TrimSpace(address); v != "" {
		s.address = v
	}
}

func (s *Service) connectionFor(adbPath, address string) (string, string) {
	s.mu.Lock()
	defADB, defAddr := s.adbPath, s.address
	if s.current != nil {
		defAddr = s.current.address
	}
	s.mu.Unlock()
	return firstNonEmpty(adbPath, defADB), firstNonEmpty(address, defAddr)
}

func (s *Service) DevicesWithConnection(ctx context.Context, adbPath string) ([]string, error) {
	p, _ := s.connectionFor(adbPath, "")
	devices, err := adb.New(p).Devices(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(devices))
	for _, d := range devices {
		if d.State == "device" {
			out = append(out, d.Serial)
		}
	}
	return out, nil
}

func (s *Service) DeviceStatsWithConnection(ctx context.Context, adbPath, address string) (*adb.DeviceStats, error) {
	p, a := s.connectionFor(adbPath, address)
	return adb.New(p).DeviceStats(ctx, a)
}

func (s *Service) Screenshot(ctx context.Context) ([]byte, error) {
	return s.ScreenshotWithConnection(ctx, "", "")
}

func (s *Service) ScreenshotWithConnection(ctx context.Context, adbPath, address string) ([]byte, error) {
	p, a := s.connectionFor(adbPath, address)
	return adb.New(p).Screenshot(ctx, a)
}

func (s *Service) SnapshotWithConnection(ctx context.Context, deviceID, adbPath, address string) (map[string]any, error) {
	img, err := s.ScreenshotWithConnection(ctx, adbPath, address)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"deviceId": firstNonEmpty(deviceID, s.deviceID), "image": base64.StdEncoding.EncodeToString(img),
		"mediaType": "image/png", "size": len(img), "capturedAt": time.Now().UTC().Format(time.RFC3339),
	}, nil
}

func ensureDevice(ctx context.Context, client *adb.Client, address string) error {
	hasOnline := func() (bool, error) {
		devs, err := client.Devices(ctx)
		if err != nil {
			return false, err
		}
		for _, d := range devs {
			if d.Serial == address && d.State == "device" {
				return true, nil
			}
		}
		return false, nil
	}
	if ok, err := hasOnline(); err != nil || ok {
		return err
	}
	if strings.Contains(address, ":") {
		if _, err := client.Connect(ctx, address); err != nil {
			return err
		}
		if ok, err := hasOnline(); err != nil || ok {
			return err
		}
	}
	return fmt.Errorf("ADB 设备不可用: %s", address)
}

// --- Embedded TURN ---

func (s *Service) ensureTURN() {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	if (s.turnServer != nil && s.turnCredentials != nil) || s.cfg.Tuning.TurnDisabled {
		return
	}
	t := s.cfg.Tuning
	port := positive(t.TurnPort, defaultTURNPort)
	user := firstNonEmpty(t.TurnUsername, "la-pluma")
	pass := t.TurnPassword
	if pass == "" {
		var b [16]byte
		if _, err := rand.Read(b[:]); err == nil {
			pass = hex.EncodeToString(b[:])
		} else {
			pass = "la-pluma-turn"
		}
	}
	pubIP := net.ParseIP(t.TurnPublicIP)
	if pubIP == nil {
		pubIP = localIPv4()
	}
	if pubIP == nil {
		s.logger.Warn("embedded TURN disabled: unable to resolve local IPv4")
		return
	}
	ln, tcpLn, boundPort, err := bindTURNListeners(port)
	if err != nil {
		s.logger.Warn("embedded TURN bind failed", "requested_port", port, "error", err)
		return
	}
	if boundPort != port {
		s.logger.Warn("embedded TURN preferred port unavailable, fell back to alternate port", "requested_port", port, "port", boundPort)
	}
	if uc, ok := ln.(*net.UDPConn); ok {
		_ = uc.SetReadBuffer(2 << 20)
		_ = uc.SetWriteBuffer(2 << 20)
	}
	relayGen := &turn.RelayAddressGeneratorStatic{RelayAddress: pubIP, Address: "0.0.0.0"}
	authKey := turn.GenerateAuthKey(user, turnRealm, pass)
	srvCfg := turn.ServerConfig{
		Realm: turnRealm,
		AuthHandler: func(attr *turn.RequestAttributes) (string, []byte, bool) {
			if attr.Username != user {
				return "", nil, false
			}
			return user, authKey, true
		},
	}
	if ln != nil {
		srvCfg.PacketConnConfigs = []turn.PacketConnConfig{{
			PacketConn:            ln,
			RelayAddressGenerator: relayGen,
		}}
	}
	if tcpLn != nil {
		srvCfg.ListenerConfigs = []turn.ListenerConfig{{
			Listener:              tcpLn,
			RelayAddressGenerator: relayGen,
		}}
	}
	srv, err := turn.NewServer(srvCfg)
	if err != nil {
		if ln != nil {
			_ = ln.Close()
		}
		if tcpLn != nil {
			_ = tcpLn.Close()
		}
		s.logger.Warn("embedded TURN server start failed", "port", boundPort, "error", err)
		return
	}
	s.turnServer = srv
	s.turnCredentials = &turnCredentials{
		port: boundPort, publicIP: pubIP, username: user, password: pass,
		hasUDP: ln != nil, hasTCP: tcpLn != nil,
	}
	s.logger.Info("embedded TURN started", "port", boundPort, "public_ip", pubIP.String(), "udp", ln != nil, "tcp", tcpLn != nil)
}

func listenTURNUDP(port int) (net.PacketConn, error) {
	ln, err := net.ListenPacket("udp", fmt.Sprintf(":%d", port))
	if err != nil {
		ln, err = net.ListenPacket("udp4", fmt.Sprintf("0.0.0.0:%d", port))
	}
	return ln, err
}

func listenTURNTCP(port int) (net.Listener, error) {
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
	if err != nil {
		ln, err = net.Listen("tcp4", fmt.Sprintf("0.0.0.0:%d", port))
	}
	return ln, err
}

func bindTURNListeners(preferredPort int) (net.PacketConn, net.Listener, int, error) {
	var lastErr error
	// First pass: find a port where both UDP and TCP bind cleanly so clients get
	// both low-latency UDP relay and firewall/tunnel-friendly TCP relay on one port.
	for offset := 0; offset <= turnFallbackPortSpan; offset++ {
		p := preferredPort + offset
		if p <= 0 || p > 65535 {
			break
		}
		udpLn, udpErr := listenTURNUDP(p)
		if udpErr != nil {
			lastErr = udpErr
			continue
		}
		tcpLn, tcpErr := listenTURNTCP(p)
		if tcpErr == nil {
			return udpLn, tcpLn, p, nil
		}
		lastErr = tcpErr
		_ = udpLn.Close()
	}

	// Second pass: OS-assigned ephemeral UDP port + matching TCP port if free.
	if udpLn, err := listenTURNUDP(0); err == nil {
		if addr, ok := udpLn.LocalAddr().(*net.UDPAddr); ok && addr.Port > 0 {
			tcpLn, _ := listenTURNTCP(addr.Port)
			return udpLn, tcpLn, addr.Port, nil
		}
		_ = udpLn.Close()
	} else {
		lastErr = err
	}

	// Last resort: TCP-only TURN on preferred port or ephemeral port.
	if tcpLn, err := listenTURNTCP(preferredPort); err == nil {
		return nil, tcpLn, preferredPort, nil
	}
	if tcpLn, err := listenTURNTCP(0); err == nil {
		if addr, ok := tcpLn.Addr().(*net.TCPAddr); ok && addr.Port > 0 {
			return nil, tcpLn, addr.Port, nil
		}
		_ = tcpLn.Close()
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("unable to bind TURN port starting at %d", preferredPort)
	}
	return nil, nil, 0, lastErr
}

func (s *Service) ICEServers() []any {
	return s.ICEServersForHost("")
}

func (s *Service) ICEServersForHost(requestHost string) []any {
	s.mu.Lock()
	running := s.current != nil
	s.mu.Unlock()
	if running {
		s.ensureTURN()
	}
	s.turnMu.Lock()
	srv, creds := s.turnServer, s.turnCredentials
	s.turnMu.Unlock()
	if srv == nil || creds == nil {
		return []any{}
	}
	host := creds.publicIP.String()
	if reqHost := usableRequestHost(requestHost); reqHost != "" && strings.TrimSpace(s.cfg.Tuning.TurnPublicIP) == "" {
		host = reqHost
	}
	hp := net.JoinHostPort(host, strconv.Itoa(creds.port))
	urls := make([]string, 0, 3)
	if creds.hasUDP {
		urls = append(urls, "turn:"+hp+"?transport=udp")
	}
	if creds.hasTCP {
		urls = append(urls, "turn:"+hp+"?transport=tcp")
	}
	if creds.hasUDP {
		urls = append(urls, "stun:"+hp)
	}
	if len(urls) == 0 {
		return []any{}
	}
	return []any{map[string]any{"urls": urls, "username": creds.username, "credential": creds.password}}
}

func usableRequestHost(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if idx := strings.IndexByte(raw, ','); idx >= 0 {
		raw = strings.TrimSpace(raw[:idx])
	}
	host := raw
	if h, _, err := net.SplitHostPort(raw); err == nil {
		host = h
	}
	host = strings.Trim(strings.TrimSpace(host), "[]")
	if host == "" || strings.EqualFold(host, "localhost") {
		return ""
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		return ""
	}
	return host
}

func (s *Service) stopTURN() {
	s.turnMu.Lock()
	srv := s.turnServer
	s.turnServer, s.turnCredentials = nil, nil
	s.turnMu.Unlock()
	if srv != nil {
		_ = srv.Close()
	}
}

func localIPv4() net.IP {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var fallback net.IP
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		virtual := isVirtualInterface(iface.Name)
		addrs, _ := iface.Addrs()
		for _, a := range addrs {
			var ip net.IP
			switch v := a.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			v4 := ip.To4()
			if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() || isFakeIPv4(v4) {
				continue
			}
			if !virtual {
				return v4
			}
			if fallback == nil {
				fallback = v4
			}
		}
	}
	return fallback
}

func isVirtualInterface(name string) bool {
	lower := strings.ToLower(name)
	for _, prefix := range []string{"utun", "bridge", "vmenet", "awdl", "llw", "anpi", "gif", "stf", "docker", "vmnet", "tap", "tun"} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func isFakeIPv4(ip net.IP) bool {
	v4 := ip.To4()
	return v4 != nil && v4[0] == 198 && (v4[1] == 18 || v4[1] == 19)
}

func isLocalEmulatorAddress(addr string) bool {
	a := strings.ToLower(strings.TrimSpace(addr))
	return strings.HasPrefix(a, "127.0.0.1:") || strings.HasPrefix(a, "localhost:") || strings.HasPrefix(a, "emulator-")
}

func queryAndroidDisplaySize(ctx context.Context, client *adb.Client, serial string) (int, int) {
	if client == nil || serial == "" {
		return 0, 0
	}
	qctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	out, err := client.Shell(qctx, serial, "wm", "size")
	if err != nil {
		return 0, 0
	}
	return parseWMSize(out)
}

func parseWMSize(out string) (int, int) {
	var physW, physH, overW, overH int
	for _, line := range strings.Split(out, "\n") {
		m := wmSizePattern.FindStringSubmatch(line)
		if len(m) != 3 {
			continue
		}
		w, err1 := strconv.Atoi(m[1])
		h, err2 := strconv.Atoi(m[2])
		if err1 != nil || err2 != nil || w <= 0 || h <= 0 {
			continue
		}
		lower := strings.ToLower(line)
		if strings.Contains(lower, "override") {
			overW, overH = w, h
		} else if physW == 0 {
			physW, physH = w, h
		}
	}
	if overW > 0 && overH > 0 {
		return overW, overH
	}
	return physW, physH
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if t := strings.TrimSpace(v); t != "" {
			return t
		}
	}
	return ""
}

func positive(v, fb int) int {
	if v > 0 {
		return v
	}
	return fb
}
