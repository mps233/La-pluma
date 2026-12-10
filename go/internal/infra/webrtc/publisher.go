package webrtc

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"

	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
)

var profileLevelIDPattern = regexp.MustCompile(`profile-level-id=[0-9a-fA-F]{6}`)

type TouchMessage struct {
	Type    string  `json:"type"`
	ID      uint64  `json:"id"`
	Action  int     `json:"action"`
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
	Width   float64 `json:"w"`
	Height  float64 `json:"h"`
	HScroll float64 `json:"hscroll"`
	VScroll float64 `json:"vscroll"`
	Buttons int     `json:"buttons"`
}

type peer struct {
	pc      *webrtc.PeerConnection
	pending []webrtc.ICECandidateInit
	answer  bool
	mu      sync.Mutex
}

type Publisher struct {
	mu              sync.RWMutex
	peers           map[string]*peer
	video           *webrtc.TrackLocalStaticSample
	session         *scrcpy.Session
	logger          *slog.Logger
	stop            chan struct{}
	closed          sync.Once
	onEnded         func()
	ended           sync.Once
	cacheMu         sync.Mutex
	lastKeyframe    []byte
	profileLevel    string
	keyframeMu      sync.Mutex
	keyframePending bool
}

func New(session *scrcpy.Session, logger *slog.Logger) (*Publisher, error) {
	if logger == nil {
		logger = slog.Default()
	}
	track, err := webrtc.NewTrackLocalStaticSample(
		webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeH264, ClockRate: 90000, SDPFmtpLine: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42c029"},
		"video", "scrcpy-video",
	)
	if err != nil {
		return nil, fmt.Errorf("create video track: %w", err)
	}
	return &Publisher{peers: make(map[string]*peer), video: track, session: session, logger: logger, stop: make(chan struct{})}, nil
}

func (p *Publisher) CreateOffer(peerID string) (string, []webrtc.ICECandidateInit, error) {
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		p.cacheMu.Lock()
		prof := p.profileLevel
		p.cacheMu.Unlock()
		if prof != "" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	me := &webrtc.MediaEngine{}
	if err := me.RegisterDefaultCodecs(); err != nil {
		return "", nil, err
	}
	pc, err := webrtc.NewAPI(webrtc.WithMediaEngine(me)).NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return "", nil, fmt.Errorf("create peer connection: %w", err)
	}
	sender, err := pc.AddTrack(p.video)
	if err != nil {
		pc.Close()
		return "", nil, fmt.Errorf("add video track: %w", err)
	}
	go func() {
		for {
			pkts, _, err := sender.ReadRTCP()
			if err != nil {
				return
			}
			if rtcpWantsKeyframe(pkts) {
				p.requestKeyframe()
			}
		}
	}()
	input, err := pc.CreateDataChannel("input-channel", nil)
	if err != nil {
		pc.Close()
		return "", nil, fmt.Errorf("create input channel: %w", err)
	}
	input.OnMessage(func(msg webrtc.DataChannelMessage) { p.handleInput(msg.Data) })

	var candidates []webrtc.ICECandidateInit
	var candMu sync.Mutex
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			candMu.Lock()
			candidates = append(candidates, c.ToJSON())
			candMu.Unlock()
		}
	})
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		switch state {
		case webrtc.PeerConnectionStateConnected:
			p.writeCachedKeyframe()
			go p.refreshKeyframeForPeer()
		case webrtc.PeerConnectionStateFailed, webrtc.PeerConnectionStateClosed, webrtc.PeerConnectionStateDisconnected:
			p.RemovePeer(peerID)
		}
	})
	offer, err := pc.CreateOffer(nil)
	if err == nil {
		err = pc.SetLocalDescription(offer)
	}
	if err != nil {
		pc.Close()
		return "", nil, err
	}
	<-webrtc.GatheringCompletePromise(pc)
	candMu.Lock()
	gathered := append([]webrtc.ICECandidateInit(nil), candidates...)
	candMu.Unlock()
	p.mu.Lock()
	p.peers[peerID] = &peer{pc: pc}
	p.mu.Unlock()
	return p.applyProfileLevel(pc.LocalDescription().SDP), gathered, nil
}

func (p *Publisher) SetAnswer(peerID, sdp string) error {
	p.mu.RLock()
	e := p.peers[peerID]
	p.mu.RUnlock()
	if e == nil {
		return fmt.Errorf("unknown peer %s", peerID)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: sdp}); err != nil {
		return fmt.Errorf("set remote answer: %w", err)
	}
	e.answer = true
	for _, c := range e.pending {
		_ = e.pc.AddICECandidate(c)
	}
	e.pending = nil
	return nil
}

func (p *Publisher) AddICECandidate(peerID string, candidate webrtc.ICECandidateInit) error {
	p.mu.RLock()
	e := p.peers[peerID]
	p.mu.RUnlock()
	if e == nil {
		return fmt.Errorf("unknown peer %s", peerID)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if !e.answer {
		e.pending = append(e.pending, candidate)
		return nil
	}
	return e.pc.AddICECandidate(candidate)
}

func (p *Publisher) RemovePeer(peerID string) {
	p.mu.Lock()
	e := p.peers[peerID]
	delete(p.peers, peerID)
	p.mu.Unlock()
	if e != nil {
		e.pc.Close()
	}
}

func (p *Publisher) PeerCount() int { p.mu.RLock(); defer p.mu.RUnlock(); return len(p.peers) }

func (p *Publisher) SetOnEnded(fn func()) { p.mu.Lock(); p.onEnded = fn; p.mu.Unlock() }

func (p *Publisher) handleInput(data []byte) {
	var msg TouchMessage
	if json.Unmarshal(data, &msg) != nil {
		return
	}
	w, h := uint16(msg.Width), uint16(msg.Height)
	if w == 0 || h == 0 {
		sw, sh := p.session.FrameSize()
		if w == 0 {
			w = uint16(sw)
		}
		if h == 0 {
			h = uint16(sh)
		}
	}
	switch msg.Type {
	case "touch":
		pressure := float32(1)
		if msg.Action == scrcpy.TouchActionUp || msg.Action == scrcpy.TouchActionCancel {
			pressure = 0
		}
		_ = p.session.SendTouch(msg.Action, msg.ID, int32(msg.X), int32(msg.Y), w, h, pressure)
	case "scroll":
		_ = p.session.SendScroll(int32(msg.X), int32(msg.Y), w, h, float32(msg.HScroll), float32(msg.VScroll), msg.Buttons)
	}
}

func (p *Publisher) FeedVideo() {
	var configData []byte
	var lastPTS uint64
	var lastPacket atomic.Int64
	go p.watchVideo(&lastPacket)
	for {
		select {
		case <-p.stop:
			return
		default:
		}
		hdr, data, err := p.session.ReadVideoPacket()
		if err != nil {
			p.ended.Do(func() {
				p.mu.RLock()
				fn := p.onEnded
				p.mu.RUnlock()
				if fn != nil {
					fn()
				}
			})
			return
		}
		lastPacket.Store(time.Now().UnixNano())
		if hdr.IsConfig() {
			configData = append([]byte(nil), data...)
			p.cacheMu.Lock()
			p.profileLevel = spsProfileLevelID(data)
			p.cacheMu.Unlock()
			continue
		}
		sample := data
		if hdr.IsKeyFrame() {
			if len(configData) > 0 {
				sample = append(append(make([]byte, 0, len(configData)+len(data)), configData...), data...)
			}
			p.cacheMu.Lock()
			p.lastKeyframe = append([]byte(nil), sample...)
			p.cacheMu.Unlock()
		}
		pts, dur := hdr.PTS(), 33*time.Millisecond
		if lastPTS > 0 && pts > lastPTS {
			dur = time.Duration(pts-lastPTS) * time.Microsecond
		}
		lastPTS = pts
		dur = max(time.Millisecond, min(500*time.Millisecond, dur))
		if p.video.WriteSample(media.Sample{Data: sample, Duration: dur}) != nil {
			return
		}
	}
}

func (p *Publisher) writeCachedKeyframe() {
	p.cacheMu.Lock()
	sample := append([]byte(nil), p.lastKeyframe...)
	p.cacheMu.Unlock()
	if len(sample) > 0 {
		_ = p.video.WriteSample(media.Sample{Data: sample, Duration: 33 * time.Millisecond})
	}
}

func (p *Publisher) Close() {
	p.closed.Do(func() { close(p.stop) })
	p.mu.Lock()
	peers := p.peers
	p.peers = make(map[string]*peer)
	p.mu.Unlock()
	for _, e := range peers {
		e.pc.Close()
	}
}

func (p *Publisher) SessionWidth() int            { w, _ := p.session.FrameSize(); return w }
func (p *Publisher) SessionHeight() int           { _, h := p.session.FrameSize(); return h }
func (p *Publisher) SendKeyTap(keycode int) error { return p.session.SendKeyTap(keycode) }
func (p *Publisher) SendText(text string) error   { return p.session.SendText(text) }

func (p *Publisher) applyProfileLevel(sdp string) string {
	p.cacheMu.Lock()
	prof := p.profileLevel
	p.cacheMu.Unlock()
	if prof == "" {
		return sdp
	}
	return profileLevelIDPattern.ReplaceAllString(sdp, "profile-level-id="+prof)
}

func nalTypes(data []byte) []int {
	types := make([]int, 0, 8)
	for i := 0; i+3 < len(data); {
		if data[i] == 0 && data[i+1] == 0 {
			if data[i+2] == 1 {
				types = append(types, int(data[i+3]&0x1f))
				i += 4
				continue
			}
			if data[i+2] == 0 && data[i+3] == 1 && i+4 < len(data) {
				types = append(types, int(data[i+4]&0x1f))
				i += 5
				continue
			}
		}
		i++
	}
	return types
}

func spsProfileLevelID(data []byte) string {
	for i := 0; i+3 < len(data); i++ {
		if data[i] != 0 || data[i+1] != 0 {
			continue
		}
		start := -1
		if data[i+2] == 1 {
			start = i + 3
		} else if data[i+2] == 0 && data[i+3] == 1 {
			start = i + 4
		}
		if start >= 0 && start+3 < len(data) && data[start]&0x1f == 7 {
			return fmt.Sprintf("%02x%02x%02x", data[start+1], data[start+2], data[start+3])
		}
	}
	return ""
}

func candidateSummary(candidate string) string {
	f := strings.Fields(strings.TrimPrefix(candidate, "candidate:"))
	if len(f) < 8 || f[6] != "typ" {
		return "invalid"
	}
	loopback := strings.HasPrefix(f[4], "127.") || f[4] == "::1"
	return fmt.Sprintf("typ=%s loopback=%t protocol=%s", f[7], loopback, f[2])
}

func (p *Publisher) watchVideo(lastPacket *atomic.Int64) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	var lastReset time.Time
	for {
		select {
		case <-p.stop:
			return
		case now := <-ticker.C:
			last := lastPacket.Load()
			if last == 0 || now.Sub(time.Unix(0, last)) < 10*time.Second || (!lastReset.IsZero() && now.Sub(lastReset) < 30*time.Second) {
				continue
			}
			if p.session.ResetVideo() == nil {
				lastReset = now
			}
		}
	}
}

func rtcpWantsKeyframe(packets []rtcp.Packet) bool {
	for _, pkt := range packets {
		switch pkt.(type) {
		case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
			return true
		}
	}
	return false
}

func (p *Publisher) beginKeyframeRequest() bool {
	p.keyframeMu.Lock()
	defer p.keyframeMu.Unlock()
	if p.keyframePending {
		return false
	}
	p.keyframePending = true
	return true
}

func (p *Publisher) endKeyframeRequest() {
	p.keyframeMu.Lock()
	p.keyframePending = false
	p.keyframeMu.Unlock()
}

func (p *Publisher) requestKeyframe() {
	if !p.beginKeyframeRequest() {
		return
	}
	go func() { defer p.endKeyframeRequest(); p.refreshKeyframeForPeer() }()
}

func (p *Publisher) refreshKeyframeForPeer() {
	if p.session.ResetVideo() != nil {
		return
	}
	time.Sleep(700 * time.Millisecond)
	p.writeCachedKeyframe()
	time.Sleep(500 * time.Millisecond)
	p.writeCachedKeyframe()
}
