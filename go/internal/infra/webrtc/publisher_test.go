package webrtc

import (
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	pionwebrtc "github.com/pion/webrtc/v4"

	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
)

func TestCreateOfferCompletes(t *testing.T) {
	publisher, err := New(&scrcpy.Session{Width: 1280, Height: 720}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer publisher.Close()
	type result struct {
		sdp string
		err error
	}
	done := make(chan result, 1)
	go func() {
		sdp, _, err := publisher.CreateOffer("test")
		done <- result{sdp: sdp, err: err}
	}()
	select {
	case got := <-done:
		if got.err != nil {
			t.Fatal(got.err)
		}
		if len(got.sdp) < 100 {
			t.Fatalf("offer too short: %q", got.sdp)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("CreateOffer timed out")
	}
}

func TestSPSProfileLevelID(t *testing.T) {
	config := []byte{
		0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x29, 0xaa, 0xbb,
		0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80,
	}
	if got := spsProfileLevelID(config); got != "42c029" {
		t.Fatalf("profile-level-id = %q", got)
	}
	if got := spsProfileLevelID([]byte{0, 0, 0, 1, 0x68, 0xce}); got != "" {
		t.Fatalf("missing SPS should be empty, got %q", got)
	}
}

func TestApplyProfileLevel(t *testing.T) {
	publisher := &Publisher{profileLevel: "42c029"}
	sdp := "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f\r\n"
	got := publisher.applyProfileLevel(sdp)
	if !strings.Contains(got, "profile-level-id=42c029") {
		t.Fatalf("profile-level-id not applied: %q", got)
	}
	publisher.profileLevel = ""
	if got := publisher.applyProfileLevel(sdp); got != sdp {
		t.Fatalf("empty profile should leave SDP unchanged: %q", got)
	}
}

func TestNormalizePointerIDHandlesNegativeIOSPointerIDs(t *testing.T) {
	if got := normalizePointerID(3); got != 3 {
		t.Fatalf("positive pointer id = %d, want 3", got)
	}
	if got := normalizePointerID(-1); got != 4294967295 {
		t.Fatalf("negative -1 pointer id = %d, want 4294967295", got)
	}
	if got := normalizePointerID(-1082130432); got != 3212836864 {
		t.Fatalf("negative iOS pointer id = %d, want 3212836864", got)
	}
}

func TestNormalizeInputCoordsRescalesToSessionFrameSize(t *testing.T) {
	session := &scrcpy.Session{Width: 720, Height: 408}
	x, y, w, h := normalizeInputCoords(640, 360, 1280, 720, session)
	if w != 720 || h != 408 || x != 360 || y != 204 {
		t.Fatalf("rescaled = (%d, %d, %d, %d), want (360, 204, 720, 408)", x, y, w, h)
	}
}

func TestMonotonicRTP90kAdvancesSmoothlyWithoutFutureJumps(t *testing.T) {
	ts0 := monotonicRTP90k(0, 0, false)
	if ts0 != 0 {
		t.Fatalf("ts0 = %d, want 0", ts0)
	}
	// Duplicate / zero-delta frame still advances strictly monotonically by 1 tick.
	tsDup := monotonicRTP90k(0, ts0, true)
	if tsDup != 1 {
		t.Fatalf("tsDup = %d, want 1", tsDup)
	}
	// After 1s idle gap, frame is stamped at 90000; 16.67ms later frame is at ~91500 (no +250ms jump!).
	tsAfterIdle := monotonicRTP90k(time.Second, tsDup, true)
	if tsAfterIdle != 90000 {
		t.Fatalf("tsAfterIdle = %d, want 90000", tsAfterIdle)
	}
	tsNext := monotonicRTP90k(time.Second+16667*time.Microsecond, tsAfterIdle, true)
	delta := tsNext - tsAfterIdle
	if delta < 1490 || delta > 1510 {
		t.Fatalf("delta after 16.67ms = %d ticks, want ~1500", delta)
	}
}

func TestCreateOfferNegotiatesNACKFeedback(t *testing.T) {
	publisher, err := New(&scrcpy.Session{Width: 1280, Height: 720}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer publisher.Close()
	sdp, _, err := publisher.CreateOffer("nack-peer")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sdp, "rtcp-fb:") || !strings.Contains(sdp, "nack") {
		t.Fatalf("expected NACK rtcp-fb in SDP offer: %s", sdp)
	}
}

func TestSetAnswerAcceptsSafariAndChromeH264Profiles(t *testing.T) {
	profiles := []struct {
		name string
		fmtp string
	}{
		{"ios-safari-constrained-baseline", "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f"},
		{"baseline-42001f", "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f"},
		{"scrcpy-42c029", "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42c029"},
	}
	for _, tc := range profiles {
		t.Run(tc.name, func(t *testing.T) {
			pub, err := New(&scrcpy.Session{Width: 1600, Height: 900}, slog.New(slog.NewTextHandler(io.Discard, nil)))
			if err != nil {
				t.Fatal(err)
			}
			defer pub.Close()
			// Simulate VideoToolbox emitting Baseline Level 4.2 SPS (42002a).
			pub.profileLevel = "42002a"

			offerSDP, _, err := pub.CreateOffer("peer-" + tc.name)
			if err != nil {
				t.Fatalf("CreateOffer: %v", err)
			}

			remoteME := &pionwebrtc.MediaEngine{}
			if err := remoteME.RegisterCodec(pionwebrtc.RTPCodecParameters{
				RTPCodecCapability: pionwebrtc.RTPCodecCapability{
					MimeType:    pionwebrtc.MimeTypeH264,
					ClockRate:   90000,
					SDPFmtpLine: tc.fmtp,
				},
				PayloadType: 102,
			}, pionwebrtc.RTPCodecTypeVideo); err != nil {
				t.Fatal(err)
			}
			remotePC, err := pionwebrtc.NewAPI(pionwebrtc.WithMediaEngine(remoteME)).NewPeerConnection(pionwebrtc.Configuration{})
			if err != nil {
				t.Fatal(err)
			}
			defer remotePC.Close()

			if err := remotePC.SetRemoteDescription(pionwebrtc.SessionDescription{Type: pionwebrtc.SDPTypeOffer, SDP: offerSDP}); err != nil {
				t.Fatalf("remote SetRemoteDescription: %v", err)
			}
			answer, err := remotePC.CreateAnswer(nil)
			if err != nil {
				t.Fatalf("remote CreateAnswer: %v", err)
			}
			if err := remotePC.SetLocalDescription(answer); err != nil {
				t.Fatalf("remote SetLocalDescription: %v", err)
			}
			if err := pub.SetAnswer("peer-"+tc.name, answer.SDP); err != nil {
				t.Fatalf("pub.SetAnswer(%s) failed: %v", tc.name, err)
			}
		})
	}
}
