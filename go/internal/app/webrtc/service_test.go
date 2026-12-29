package webrtc

import (
	"context"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/adb"
	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
	scwebrtc "github.com/mps233/la-pluma/go/internal/infra/webrtc"
	"github.com/pion/turn/v5"
)

func TestStatusReportsScrcpyServerAvailability(t *testing.T) {
	missing := &Service{serverPath: filepath.Join(t.TempDir(), "missing-scrcpy-server")}
	if status := missing.Status(); status["installed"] != false {
		t.Fatalf("missing component status = %#v", status)
	}

	path := filepath.Join(t.TempDir(), "scrcpy-server")
	if err := os.WriteFile(path, []byte("jar"), 0o600); err != nil {
		t.Fatal(err)
	}
	present := &Service{serverPath: path}
	if status := present.Status(); status["installed"] != true {
		t.Fatalf("present component status = %#v", status)
	}
}

func TestICEServersEmptyBeforeTURNStarts(t *testing.T) {
	service := &Service{}
	if servers := service.ICEServers(); len(servers) != 0 {
		t.Fatalf("ice servers = %#v", servers)
	}
}

func TestEmbeddedTURNServesCredentials(t *testing.T) {
	probe, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := probe.LocalAddr().(*net.UDPAddr).Port
	_ = probe.Close()
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PORT", strconv.Itoa(port))
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PUBLIC_IP", "127.0.0.1")

	service := &Service{
		cfg:    config.Config{Tuning: config.LoadTuning(os.Getenv)},
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	service.ensureTURN()
	t.Cleanup(service.stopTURN)
	servers := service.ICEServers()
	if len(servers) != 1 {
		t.Fatalf("ice servers = %#v", servers)
	}
	entry, _ := servers[0].(map[string]any)
	urls, _ := entry["urls"].([]string)
	if len(urls) != 3 || entry["username"] == "" || entry["credential"] == "" {
		t.Fatalf("ice entry = %#v", entry)
	}
}

func TestICEServersForHostUsesRequestDomainWhenNoPublicIPOverride(t *testing.T) {
	probe, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := probe.LocalAddr().(*net.UDPAddr).Port
	_ = probe.Close()
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PORT", strconv.Itoa(port))

	service := &Service{
		cfg:    config.Config{Tuning: config.LoadTuning(os.Getenv)},
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	service.ensureTURN()
	t.Cleanup(service.stopTURN)

	servers := service.ICEServersForHost("mps.sgponte:32123")
	if len(servers) != 1 {
		t.Fatalf("ice servers = %#v", servers)
	}
	entry, _ := servers[0].(map[string]any)
	urls, _ := entry["urls"].([]string)
	want := []string{
		"turn:mps.sgponte:" + strconv.Itoa(port) + "?transport=udp",
		"turn:mps.sgponte:" + strconv.Itoa(port) + "?transport=tcp",
		"stun:mps.sgponte:" + strconv.Itoa(port),
	}
	if len(urls) != len(want) || urls[0] != want[0] || urls[1] != want[1] || urls[2] != want[2] {
		t.Fatalf("urls = %#v, want %#v", urls, want)
	}

	// Loopback host falls back to the local non-loopback IPv4.
	loopbackServers := service.ICEServersForHost("127.0.0.1:32123")
	lbEntry, _ := loopbackServers[0].(map[string]any)
	lbURLs, _ := lbEntry["urls"].([]string)
	if len(lbURLs) != 3 || lbURLs[0] == "turn:127.0.0.1:"+strconv.Itoa(port)+"?transport=udp" {
		t.Fatalf("loopback urls = %#v", lbURLs)
	}
}

func TestEmbeddedTURNAllocatesRelayOverTCP(t *testing.T) {
	probe, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := probe.Addr().(*net.TCPAddr).Port
	_ = probe.Close()
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PORT", strconv.Itoa(port))
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PUBLIC_IP", "127.0.0.1")
	t.Setenv("LA_PLUMA_WEBRTC_TURN_USERNAME", "tcp-user")
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PASSWORD", "tcp-pass")

	service := &Service{
		cfg:    config.Config{Tuning: config.LoadTuning(os.Getenv)},
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	service.ensureTURN()
	t.Cleanup(service.stopTURN)
	credentials := service.turnCredentials
	if credentials == nil {
		t.Fatal("TURN did not start")
	}

	echo, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer echo.Close()
	go func() {
		buffer := make([]byte, 64)
		n, address, readErr := echo.ReadFrom(buffer)
		if readErr == nil {
			_, _ = echo.WriteTo(append([]byte("tcp-echo:"), buffer[:n]...), address)
		}
	}()

	tcpConn, err := net.Dial("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		t.Fatal(err)
	}
	defer tcpConn.Close()
	client, err := turn.NewClient(&turn.ClientConfig{
		STUNServerAddr: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)),
		TURNServerAddr: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)),
		Username:       credentials.username,
		Password:       credentials.password,
		Realm:          turnRealm,
		Conn:           turn.NewSTUNConn(tcpConn),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if err := client.Listen(); err != nil {
		t.Fatal(err)
	}
	relay, err := client.Allocate()
	if err != nil {
		t.Fatal(err)
	}
	defer relay.Close()

	if _, err := relay.WriteTo([]byte("ping"), echo.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	_ = relay.SetReadDeadline(time.Now().Add(5 * time.Second))
	buffer := make([]byte, 64)
	n, _, err := relay.ReadFrom(buffer)
	if err != nil {
		t.Fatal(err)
	}
	if string(buffer[:n]) != "tcp-echo:ping" {
		t.Fatalf("reply = %q", buffer[:n])
	}
}

func TestEmbeddedTURNAllocatesRelay(t *testing.T) {
	probe, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := probe.LocalAddr().(*net.UDPAddr).Port
	_ = probe.Close()
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PORT", strconv.Itoa(port))
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PUBLIC_IP", "127.0.0.1")
	t.Setenv("LA_PLUMA_WEBRTC_TURN_USERNAME", "test-user")
	t.Setenv("LA_PLUMA_WEBRTC_TURN_PASSWORD", "test-pass")

	service := &Service{
		cfg:    config.Config{Tuning: config.LoadTuning(os.Getenv)},
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	service.ensureTURN()
	t.Cleanup(service.stopTURN)
	credentials := service.turnCredentials
	if credentials == nil {
		t.Fatal("TURN did not start")
	}

	echo, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer echo.Close()
	go func() {
		buffer := make([]byte, 64)
		n, address, readErr := echo.ReadFrom(buffer)
		if readErr == nil {
			_, _ = echo.WriteTo(append([]byte("echo:"), buffer[:n]...), address)
		}
	}()

	conn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	client, err := turn.NewClient(&turn.ClientConfig{
		STUNServerAddr: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)),
		TURNServerAddr: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)),
		Username:       credentials.username,
		Password:       credentials.password,
		Realm:          turnRealm,
		Conn:           conn,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if err := client.Listen(); err != nil {
		t.Fatal(err)
	}
	relay, err := client.Allocate()
	if err != nil {
		t.Fatal(err)
	}
	defer relay.Close()

	if _, err := relay.WriteTo([]byte("ping"), echo.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	_ = relay.SetReadDeadline(time.Now().Add(5 * time.Second))
	buffer := make([]byte, 64)
	n, _, err := relay.ReadFrom(buffer)
	if err != nil {
		t.Fatal(err)
	}
	if string(buffer[:n]) != "echo:ping" {
		t.Fatalf("reply = %q", buffer[:n])
	}
}

func TestIsLocalEmulatorAddress(t *testing.T) {
	cases := []struct {
		addr string
		want bool
	}{
		{"127.0.0.1:16384", true},
		{"localhost:5555", true},
		{"emulator-5554", true},
		{"192.168.50.40:5555", false},
		{"R58M123456A", false},
		{"", false},
	}
	for _, tc := range cases {
		if got := isLocalEmulatorAddress(tc.addr); got != tc.want {
			t.Fatalf("isLocalEmulatorAddress(%q) = %v, want %v", tc.addr, got, tc.want)
		}
	}
}

func TestIdleAutoStopWhenLastViewerDisconnects(t *testing.T) {
	pub, err := scwebrtc.New(&scrcpy.Session{Width: 1280, Height: 720}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	svc := &Service{
		logger:        slog.New(slog.NewTextHandler(io.Discard, nil)),
		idleStopDelay: 40 * time.Millisecond,
		current: &activeRuntime{
			captureBackend: backendScrcpy,
			publisher:      pub,
			address:        "127.0.0.1:16384",
		},
	}

	// Viewer leaves -> count drops to 0 -> idle timer fires and stops capture.
	svc.handlePeerCountChanged(pub, 0)
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if svc.CurrentPublisher() == nil {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("expected capture pipeline to auto-stop after last viewer disconnected")
}

func TestIdleAutoStopCancelledWhenViewerReconnects(t *testing.T) {
	pub, err := scwebrtc.New(&scrcpy.Session{Width: 1280, Height: 720}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer pub.Close()
	svc := &Service{
		logger:        slog.New(slog.NewTextHandler(io.Discard, nil)),
		idleStopDelay: 60 * time.Millisecond,
		current: &activeRuntime{
			captureBackend: backendScrcpy,
			publisher:      pub,
			address:        "127.0.0.1:16384",
		},
	}

	svc.handlePeerCountChanged(pub, 0)
	time.Sleep(15 * time.Millisecond)
	svc.handlePeerCountChanged(pub, 1)
	time.Sleep(85 * time.Millisecond)

	if svc.CurrentPublisher() != pub {
		t.Fatal("expected idle auto-stop to be cancelled when a viewer reconnected")
	}
}

func TestEmbeddedTURNFallsBackWhenPreferredPortOccupied(t *testing.T) {
	blocker, err := net.ListenPacket("udp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer blocker.Close()
	occupiedPort := blocker.LocalAddr().(*net.UDPAddr).Port

	t.Setenv("LA_PLUMA_WEBRTC_TURN_PORT", strconv.Itoa(occupiedPort))
	service := &Service{
		cfg:    config.Config{Tuning: config.LoadTuning(os.Getenv)},
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	service.ensureTURN()
	t.Cleanup(service.stopTURN)

	if service.turnCredentials == nil {
		t.Fatal("expected TURN to fall back to an alternate port when preferred port is occupied")
	}
	if service.turnCredentials.port == occupiedPort {
		t.Fatalf("expected fallback port different from occupied port %d", occupiedPort)
	}
	if !service.turnCredentials.hasUDP || !service.turnCredentials.hasTCP {
		t.Fatalf("expected both UDP and TCP TURN transports, got udp=%v tcp=%v", service.turnCredentials.hasUDP, service.turnCredentials.hasTCP)
	}
	servers := service.ICEServersForHost("mps.sgponte:32123")
	if len(servers) != 1 {
		t.Fatalf("ice servers = %#v, want 1", servers)
	}
	entry, _ := servers[0].(map[string]any)
	urls, _ := entry["urls"].([]string)
	fallback := strconv.Itoa(service.turnCredentials.port)
	want := []string{
		"turn:mps.sgponte:" + fallback + "?transport=udp",
		"turn:mps.sgponte:" + fallback + "?transport=tcp",
		"stun:mps.sgponte:" + fallback,
	}
	if len(urls) != len(want) || urls[0] != want[0] || urls[1] != want[1] || urls[2] != want[2] {
		t.Fatalf("urls = %#v, want %#v", urls, want)
	}
}

func TestDeviceStatsWithConnectionCachesAndDeduplicatesConcurrentCalls(t *testing.T) {
	var calls atomic.Int32
	gate := make(chan struct{})
	svc := &Service{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		statsFetcher: func(_ context.Context, _, _ string) (*adb.DeviceStats, error) {
			if calls.Add(1) == 1 {
				<-gate
			}
			return &adb.DeviceStats{MemTotalKB: 8192}, nil
		},
	}

	var wg sync.WaitGroup
	results := make([]*adb.DeviceStats, 2)
	errs := make([]error, 2)
	for i := range 2 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			results[idx], errs[idx] = svc.DeviceStatsWithConnection(context.Background(), "adb", "127.0.0.1:16384")
		}(i)
	}
	time.Sleep(15 * time.Millisecond)
	close(gate)
	wg.Wait()

	for i := range 2 {
		if errs[i] != nil || results[i] == nil || results[i].MemTotalKB != 8192 {
			t.Fatalf("call %d = (%+v, %v)", i, results[i], errs[i])
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("concurrent calls = %d, want 1", calls.Load())
	}

	cached, err := svc.DeviceStatsWithConnection(context.Background(), "adb", "127.0.0.1:16384")
	if err != nil || cached == nil || cached.MemTotalKB != 8192 {
		t.Fatalf("cached = (%+v, %v)", cached, err)
	}
	if calls.Load() != 1 {
		t.Fatalf("calls after TTL cache hit = %d, want 1", calls.Load())
	}
}
