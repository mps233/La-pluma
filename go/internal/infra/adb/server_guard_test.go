//go:build !windows

package adb

import (
	"context"
	"io"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func startFakeADBServer(t *testing.T, reply func(conn net.Conn)) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer func() { _ = c.Close() }()
				reply(c)
			}(conn)
		}
	}()
	return ln.Addr().String()
}

func TestProbeServerRunningParsesHexProtocolVersion(t *testing.T) {
	addr := startFakeADBServer(t, func(conn net.Conn) {
		buf := make([]byte, 16)
		if _, err := io.ReadFull(conn, buf); err != nil {
			return
		}
		if string(buf) != "000chost:version" {
			return
		}
		_, _ = conn.Write([]byte("OKAY00040029"))
	})

	res := ProbeServer(context.Background(), addr, time.Second)
	if res.Status != ADBServerRunning || res.ProtocolVersion != 41 {
		t.Fatalf("ProbeServer = %+v, want running v41", res)
	}
}

func TestProbeServerAbsentOnConnectionRefused(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()

	res := ProbeServer(context.Background(), addr, time.Second)
	if res.Status != ADBServerAbsent {
		t.Fatalf("ProbeServer = %+v, want absent", res)
	}
}

func TestProbeServerTimeoutLeavesListenerUnproven(t *testing.T) {
	block := make(chan struct{})
	t.Cleanup(func() { close(block) })
	addr := startFakeADBServer(t, func(conn net.Conn) {
		<-block
	})

	res := ProbeServer(context.Background(), addr, 80*time.Millisecond)
	if res.Status != ADBServerTimeout || res.Phase != "response" {
		t.Fatalf("ProbeServer = %+v, want timeout during response", res)
	}
}

func TestProbeServerInvalidReplyReportsError(t *testing.T) {
	addr := startFakeADBServer(t, func(conn net.Conn) {
		buf := make([]byte, 16)
		_, _ = io.ReadFull(conn, buf)
		_, _ = conn.Write([]byte("FAIL0004nope"))
	})

	res := ProbeServer(context.Background(), addr, time.Second)
	if res.Status != ADBServerError {
		t.Fatalf("ProbeServer = %+v, want error", res)
	}
}

func TestGuardSharedServerDetectsProtocolMismatchWithoutKilling(t *testing.T) {
	addr := startFakeADBServer(t, func(conn net.Conn) {
		buf := make([]byte, 16)
		_, _ = io.ReadFull(conn, buf)
		_, _ = conn.Write([]byte("OKAY00040029")) // v41
	})
	adbScript := filepath.Join(t.TempDir(), "adb")
	writeScript(t, adbScript, `
if [ "$1" = "version" ]; then
  echo "Android Debug Bridge version 1.0.40"
  echo "Version 28.0.2-5303910"
  exit 0
fi
exit 9
`)

	res := guardSharedServerWith(context.Background(), adbScript, addr, time.Second, func(string) string { return "" })
	if res.Safe || !res.Mismatch {
		t.Fatalf("expected mismatch unsafe verdict, got %+v", res)
	}
	if res.ServerProtocol != 41 || res.ClientProtocol != 40 || res.ClientVersion != "28.0.2-5303910" {
		t.Fatalf("unexpected protocol/version details: %+v", res)
	}
	if !strings.Contains(res.Remediation, "模拟器内置 ADB") {
		t.Fatalf("expected remediation guidance, got %q", res.Remediation)
	}
}

func TestGuardSharedServerSafeWhenProtocolsMatch(t *testing.T) {
	addr := startFakeADBServer(t, func(conn net.Conn) {
		buf := make([]byte, 16)
		_, _ = io.ReadFull(conn, buf)
		_, _ = conn.Write([]byte("OKAY00040029")) // v41
	})
	adbScript := filepath.Join(t.TempDir(), "adb")
	writeScript(t, adbScript, `
if [ "$1" = "version" ]; then
  echo "Android Debug Bridge version 1.0.41"
  echo "Version 35.0.2-12147458"
  exit 0
fi
exit 0
`)

	res := guardSharedServerWith(context.Background(), adbScript, addr, time.Second, func(string) string { return "" })
	if !res.Safe || res.Mismatch || res.ServerStatus != ADBServerRunning {
		t.Fatalf("expected safe match verdict, got %+v", res)
	}
}

func TestGuardSharedServerRejectsRedirectedEnvironment(t *testing.T) {
	res := guardSharedServerWith(context.Background(), "/usr/bin/adb", DefaultADBServerAddress, time.Second, func(key string) string {
		if key == "ANDROID_ADB_SERVER_PORT" {
			return "5038"
		}
		return ""
	})
	if res.Safe || res.ServerStatus != ADBServerRedirected {
		t.Fatalf("expected redirected verdict, got %+v", res)
	}
}
