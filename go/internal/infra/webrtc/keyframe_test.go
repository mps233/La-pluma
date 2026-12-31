package webrtc

import (
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pion/rtcp"

	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
)

type stubVideoSource struct {
	resets atomic.Int32
}

func (s *stubVideoSource) ReadVideoPacket() (scrcpy.PacketHeader, []byte, error) {
	return scrcpy.PacketHeader{}, nil, nil
}
func (s *stubVideoSource) FrameSize() (int, int) { return 1280, 720 }
func (s *stubVideoSource) ResetVideo() error {
	s.resets.Add(1)
	return nil
}

func TestKeyframeRequestCoalescesBursts(t *testing.T) {
	p := &Publisher{}
	if !p.beginKeyframeRequest() {
		t.Fatal("first request should be admitted")
	}
	if p.beginKeyframeRequest() {
		t.Fatal("second request should be coalesced")
	}
	p.endKeyframeRequest()
	if !p.beginKeyframeRequest() {
		t.Fatal("request after completion should be admitted")
	}
	p.endKeyframeRequest()
}

func TestShouldResetForRTCP(t *testing.T) {
	base := time.Unix(1_700_000_000, 0)
	cases := []struct {
		name             string
		now              time.Time
		peerConnectedAt  int64
		lastPacketAt     int64
		lastKeyframeSent int64
		want             bool
	}{
		{
			name:             "static screen idle PLI after keyframe is ignored",
			now:              base.Add(4 * time.Second),
			peerConnectedAt:  base.UnixNano(),
			lastPacketAt:     base.Add(1 * time.Second).UnixNano(),
			lastKeyframeSent: base.Add(50 * time.Millisecond).UnixNano(),
			want:             false,
		},
		{
			name:             "active stream packet-loss PLI is allowed",
			now:              base.Add(4 * time.Second),
			peerConnectedAt:  base.UnixNano(),
			lastPacketAt:     base.Add(3800 * time.Millisecond).UnixNano(),
			lastKeyframeSent: base.Add(50 * time.Millisecond).UnixNano(),
			want:             true,
		},
		{
			name:             "new peer missing initial keyframe on static screen is allowed",
			now:              base.Add(20 * time.Second),
			peerConnectedAt:  base.Add(19 * time.Second).UnixNano(),
			lastPacketAt:     base.Add(1 * time.Second).UnixNano(),
			lastKeyframeSent: base.Add(50 * time.Millisecond).UnixNano(),
			want:             true,
		},
		{
			name:             "pre-connect PLI with idle stream defers to connect handler",
			now:              base.Add(10 * time.Second),
			peerConnectedAt:  0,
			lastPacketAt:     base.Add(1 * time.Second).UnixNano(),
			lastKeyframeSent: base.Add(50 * time.Millisecond).UnixNano(),
			want:             false,
		},
		{
			name:             "no packets yet and not connected is ignored",
			now:              base.Add(1 * time.Second),
			peerConnectedAt:  0,
			lastPacketAt:     0,
			lastKeyframeSent: 0,
			want:             false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := shouldResetForRTCP(tc.now, tc.peerConnectedAt, tc.lastPacketAt, tc.lastKeyframeSent)
			if got != tc.want {
				t.Fatalf("shouldResetForRTCP = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestShouldResetForWatchdog(t *testing.T) {
	base := time.Unix(1_700_000_000, 0)
	t.Run("static screen with no pending input never resets", func(t *testing.T) {
		reset, _ := shouldResetForWatchdog(
			base.Add(60*time.Second), base, time.Time{}, 1,
			base.Add(1*time.Second).UnixNano(), 0, 0,
		)
		if reset {
			t.Fatal("expected static screen without input not to reset")
		}
	})
	t.Run("no viewers never resets", func(t *testing.T) {
		reset, _ := shouldResetForWatchdog(
			base.Add(20*time.Second), base, time.Time{}, 0,
			0, 0, 0,
		)
		if reset {
			t.Fatal("expected zero viewers not to reset")
		}
	})
	t.Run("startup stall with active viewer resets after threshold", func(t *testing.T) {
		if reset, _ := shouldResetForWatchdog(base.Add(4*time.Second), base, time.Time{}, 1, 0, 0, 0); reset {
			t.Fatal("too early for startup stall reset")
		}
		if reset, _ := shouldResetForWatchdog(base.Add(7*time.Second), base, time.Time{}, 1, 0, 0, 0); !reset {
			t.Fatal("expected startup stall reset")
		}
	})
	t.Run("input without subsequent video triggers one reset per input", func(t *testing.T) {
		pktAt := base.Add(1 * time.Second).UnixNano()
		inAt := base.Add(10 * time.Second).UnixNano()
		if reset, _ := shouldResetForWatchdog(base.Add(12*time.Second), base, time.Time{}, 1, pktAt, inAt, 0); reset {
			t.Fatal("should wait for inputStallThreshold before resetting")
		}
		reset, mark := shouldResetForWatchdog(base.Add(14*time.Second), base, time.Time{}, 1, pktAt, inAt, 0)
		if !reset || mark != inAt {
			t.Fatalf("got reset=%v mark=%d, want true/%d", reset, mark, inAt)
		}
		if resetAgain, _ := shouldResetForWatchdog(base.Add(60*time.Second), base, base.Add(14*time.Second), 1, pktAt, inAt, mark); resetAgain {
			t.Fatal("same input should not trigger a second reset")
		}
	})
	t.Run("watchdog respects cooldown across distinct inputs", func(t *testing.T) {
		pktAt := base.Add(1 * time.Second).UnixNano()
		in1 := base.Add(10 * time.Second).UnixNano()
		in2 := base.Add(20 * time.Second).UnixNano()
		if reset, _ := shouldResetForWatchdog(base.Add(25*time.Second), base, base.Add(14*time.Second), 1, pktAt, in2, in1); reset {
			t.Fatal("should respect watchdogResetCooldown")
		}
		if reset, mark := shouldResetForWatchdog(base.Add(45*time.Second), base, base.Add(14*time.Second), 1, pktAt, in2, in1); !reset || mark != in2 {
			t.Fatalf("expected reset after cooldown, got reset=%v mark=%d", reset, mark)
		}
	})
}

func TestHandleRTCPKeyframeSkipsIdleScreen(t *testing.T) {
	src := &stubVideoSource{}
	p := &Publisher{
		videoSource: src,
		stop:        make(chan struct{}),
	}
	defer close(p.stop)

	now := time.Now()
	connAt := now.Add(-10 * time.Second).UnixNano()
	p.lastKeyframeSent.Store(now.Add(-9 * time.Second).UnixNano())
	p.lastPacketAt.Store(now.Add(-4 * time.Second).UnixNano())

	p.handleRTCPKeyframe(connAt)
	time.Sleep(25 * time.Millisecond)
	if got := src.resets.Load(); got != 0 {
		t.Fatalf("idle PLI triggered %d resets, want 0", got)
	}

	// Simulate active stream packet loss -> should reset once.
	p.lastPacketAt.Store(time.Now().UnixNano())
	p.handleRTCPKeyframe(connAt)
	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) && src.resets.Load() == 0 {
		time.Sleep(5 * time.Millisecond)
	}
	if got := src.resets.Load(); got != 1 {
		t.Fatalf("active-stream PLI triggered %d resets, want 1", got)
	}
}

func TestRequestKeyframeSkipsAfterCooldownIfFreshKeyframeArrived(t *testing.T) {
	src := &stubVideoSource{}
	p := &Publisher{
		videoSource:    src,
		stop:           make(chan struct{}),
		lastKeyframeAt: time.Now().Add(-keyframeCooldown + 40*time.Millisecond),
	}
	defer close(p.stop)

	p.requestKeyframe()
	time.Sleep(10 * time.Millisecond)
	p.lastKeyframeSent.Store(time.Now().UnixNano())

	time.Sleep(80 * time.Millisecond)
	if got := src.resets.Load(); got != 0 {
		t.Fatalf("expected redundant delayed reset to be skipped, got %d resets", got)
	}
}

func TestRTCPWantsKeyframe(t *testing.T) {
	cases := []struct {
		name   string
		packet rtcp.Packet
		want   bool
	}{
		{"pli", &rtcp.PictureLossIndication{MediaSSRC: 1}, true},
		{"fir", &rtcp.FullIntraRequest{MediaSSRC: 1}, true},
		{"receiver report", &rtcp.ReceiverReport{}, false},
		{"sender report", &rtcp.SenderReport{}, false},
	}
	for _, tc := range cases {
		if got := rtcpWantsKeyframe([]rtcp.Packet{tc.packet}); got != tc.want {
			t.Fatalf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
	if rtcpWantsKeyframe(nil) {
		t.Fatal("empty packet list should not request a keyframe")
	}
}

func TestApplyProfileLevelReplacesAnyLevel(t *testing.T) {
	p := &Publisher{profileLevel: "42c029"}
	sdp := "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f\r\n"
	got := p.applyProfileLevel(sdp)
	if !strings.Contains(got, "profile-level-id=42c029") {
		t.Fatalf("profile-level-id not applied: %s", got)
	}
	if strings.Contains(got, "42001f") {
		t.Fatalf("stale level left in SDP: %s", got)
	}

	empty := &Publisher{}
	if got := empty.applyProfileLevel(sdp); got != sdp {
		t.Fatalf("empty profile should leave SDP untouched")
	}
}

func TestConnectKeyframeUsesShorterCooldown(t *testing.T) {
	src := &stubVideoSource{}
	p := &Publisher{
		videoSource:    src,
		stop:           make(chan struct{}),
		lastKeyframeAt: time.Now().Add(-connectKeyframeCooldown - 50*time.Millisecond),
	}
	defer close(p.stop)

	p.requestKeyframeWithCooldown(connectKeyframeCooldown)
	deadline := time.Now().Add(300 * time.Millisecond)
	for time.Now().Before(deadline) && src.resets.Load() == 0 {
		time.Sleep(5 * time.Millisecond)
	}
	if got := src.resets.Load(); got != 1 {
		t.Fatalf("expected immediate reconnect keyframe reset after connectKeyframeCooldown, got %d resets", got)
	}
}
