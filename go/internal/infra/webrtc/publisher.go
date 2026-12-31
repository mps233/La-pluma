package webrtc

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"net"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/interceptor"
	"github.com/pion/rtcp"
	"github.com/pion/rtp"
	"github.com/pion/rtp/codecs"
	"github.com/pion/webrtc/v4"

	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
)

var profileLevelIDPattern = regexp.MustCompile(`profile-level-id=[0-9a-fA-F]{6}`)

type TouchMessage struct {
	Type    string  `json:"type"`
	ID      int64   `json:"id"`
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

type VideoSource interface {
	ReadVideoPacket() (scrcpy.PacketHeader, []byte, error)
	FrameSize() (int, int)
	ResetVideo() error
}

type Publisher struct {
	mu                sync.RWMutex
	peers             map[string]*peer
	video             *webrtc.TrackLocalStaticRTP
	packetizer        rtp.Packetizer
	videoSource       VideoSource
	session           *scrcpy.Session
	logger            *slog.Logger
	stop              chan struct{}
	closed            sync.Once
	onEnded           func()
	onPeerCountChange func(int)
	ended             sync.Once
	cacheMu           sync.Mutex
	profileLevel      string
	rtpMu             sync.Mutex
	startTime         time.Time
	lastTS            uint32
	hasLastTS         bool
	keyframeMu        sync.Mutex
	keyframePending   bool
	lastKeyframeAt    time.Time
	lastPacketAt      atomic.Int64
	lastKeyframeSent  atomic.Int64
	lastInputAt       atomic.Int64
}

const (
	h264ClockRate    = 90000
	outboundMTU      = 1180
	sctpRTOMin       = 250 * time.Millisecond
	pacingThreshold  = 12
	pacingBurstSize  = 8
	pacingPauseDelay = 250 * time.Microsecond
)

func New(session *scrcpy.Session, logger *slog.Logger) (*Publisher, error) {
	return NewWithVideoSource(session, session, logger)
}

func NewWithVideoSource(videoSource VideoSource, control *scrcpy.Session, logger *slog.Logger) (*Publisher, error) {
	if logger == nil {
		logger = slog.Default()
	}
	if videoSource == nil {
		videoSource = control
	}
	track, err := webrtc.NewTrackLocalStaticRTP(
		webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeH264, ClockRate: h264ClockRate},
		"video", "scrcpy-video",
	)
	if err != nil {
		return nil, fmt.Errorf("create video track: %w", err)
	}
	pkt := rtp.NewPacketizer(outboundMTU, 0, 0, &codecs.H264Payloader{}, rtp.NewRandomSequencer(), h264ClockRate)
	return &Publisher{
		peers:       make(map[string]*peer),
		video:       track,
		packetizer:  pkt,
		videoSource: videoSource,
		session:     control,
		logger:      logger,
		stop:        make(chan struct{}),
	}, nil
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
	if err := registerH264Codecs(me); err != nil {
		return "", nil, err
	}
	ir := &interceptor.Registry{}
	if err := webrtc.RegisterDefaultInterceptors(me, ir); err != nil {
		return "", nil, err
	}
	se := webrtc.SettingEngine{}
	se.SetInterfaceFilter(isUsableICEInterface)
	se.SetIPFilter(isUsableICEIP)
	se.SetSCTPRTOMin(sctpRTOMin)
	pc, err := webrtc.NewAPI(
		webrtc.WithMediaEngine(me),
		webrtc.WithInterceptorRegistry(ir),
		webrtc.WithSettingEngine(se),
	).NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return "", nil, fmt.Errorf("create peer connection: %w", err)
	}
	sender, err := pc.AddTrack(p.video)
	if err != nil {
		pc.Close()
		return "", nil, fmt.Errorf("add video track: %w", err)
	}
	var peerConnectedAt atomic.Int64
	go func() {
		for {
			pkts, _, err := sender.ReadRTCP()
			if err != nil {
				return
			}
			if rtcpWantsKeyframe(pkts) {
				p.handleRTCPKeyframe(peerConnectedAt.Load())
			}
		}
	}()
	input, err := pc.CreateDataChannel("input-channel", nil)
	if err != nil {
		pc.Close()
		return "", nil, fmt.Errorf("create input channel: %w", err)
	}
	var loggedInput atomic.Bool
	input.OnOpen(func() {
		p.logger.Info("webrtc input channel open", "peer", peerID)
	})
	input.OnClose(func() {
		p.logger.Info("webrtc input channel closed", "peer", peerID)
	})
	input.OnMessage(func(msg webrtc.DataChannelMessage) {
		p.handleInput(peerID, msg.Data, &loggedInput)
	})

	var candidates []webrtc.ICECandidateInit
	var candMu sync.Mutex
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			candMu.Lock()
			candidates = append(candidates, c.ToJSON())
			candMu.Unlock()
		}
	})
	pc.OnICEConnectionStateChange(func(state webrtc.ICEConnectionState) {
		p.logger.Info("webrtc ice state", "peer", peerID, "state", state.String())
	})
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		p.logger.Info("webrtc peer state", "peer", peerID, "state", state.String())
		switch state {
		case webrtc.PeerConnectionStateConnected:
			peerConnectedAt.Store(time.Now().UnixNano())
			p.requestKeyframeWithCooldown(connectKeyframeCooldown)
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
	count := len(p.peers)
	onChange := p.onPeerCountChange
	p.mu.Unlock()
	if onChange != nil {
		onChange(count)
	}
	return pc.LocalDescription().SDP, gathered, nil
}

func registerH264Codecs(me *webrtc.MediaEngine) error {
	videoRTCPFeedback := []webrtc.RTCPFeedback{
		{Type: "goog-remb", Parameter: ""},
		{Type: "ccm", Parameter: "fir"},
		{Type: "nack", Parameter: ""},
		{Type: "nack", Parameter: "pli"},
	}
	codecs := []webrtc.RTPCodecParameters{
		{
			RTPCodecCapability: webrtc.RTPCodecCapability{
				MimeType:     webrtc.MimeTypeH264,
				ClockRate:    h264ClockRate,
				SDPFmtpLine:  "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
				RTCPFeedback: videoRTCPFeedback,
			},
			PayloadType: 102,
		},
		{
			RTPCodecCapability: webrtc.RTPCodecCapability{
				MimeType:     webrtc.MimeTypeH264,
				ClockRate:    h264ClockRate,
				SDPFmtpLine:  "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f",
				RTCPFeedback: videoRTCPFeedback,
			},
			PayloadType: 104,
		},
		{
			RTPCodecCapability: webrtc.RTPCodecCapability{
				MimeType:     webrtc.MimeTypeH264,
				ClockRate:    h264ClockRate,
				SDPFmtpLine:  "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42c029",
				RTCPFeedback: videoRTCPFeedback,
			},
			PayloadType: 106,
		},
	}
	for _, c := range codecs {
		if err := me.RegisterCodec(c, webrtc.RTPCodecTypeVideo); err != nil {
			return err
		}
	}
	return nil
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
	count := len(p.peers)
	onChange := p.onPeerCountChange
	p.mu.Unlock()
	if e != nil {
		e.pc.Close()
		if onChange != nil {
			onChange(count)
		}
	}
}

func (p *Publisher) PeerCount() int { p.mu.RLock(); defer p.mu.RUnlock(); return len(p.peers) }

func (p *Publisher) SetOnEnded(fn func()) { p.mu.Lock(); p.onEnded = fn; p.mu.Unlock() }

func (p *Publisher) SetOnPeerCountChanged(fn func(int)) {
	p.mu.Lock()
	p.onPeerCountChange = fn
	p.mu.Unlock()
}

func (p *Publisher) handleInput(peerID string, data []byte, loggedInput *atomic.Bool) {
	var msg TouchMessage
	if err := json.Unmarshal(data, &msg); err != nil {
		p.logger.Warn("webrtc input decode failed", "peer", peerID, "error", err)
		return
	}
	x, y, w, h := normalizeInputCoords(msg.X, msg.Y, msg.Width, msg.Height, p.session)
	pointerID := normalizePointerID(msg.ID)
	switch msg.Type {
	case "touch":
		pressure := float32(1)
		if msg.Action == scrcpy.TouchActionUp || msg.Action == scrcpy.TouchActionCancel {
			pressure = 0
		}
		err := p.session.SendTouch(msg.Action, pointerID, x, y, w, h, pressure)
		if err != nil {
			p.logger.Warn("webrtc touch inject failed", "peer", peerID, "error", err)
		} else {
			p.markInput()
			if loggedInput != nil && loggedInput.CompareAndSwap(false, true) {
				p.logger.Info("webrtc touch received", "peer", peerID, "action", msg.Action, "x", x, "y", y, "w", w, "h", h)
			}
		}
	case "scroll":
		if err := p.session.SendScroll(x, y, w, h, float32(msg.HScroll), float32(msg.VScroll), msg.Buttons); err != nil {
			p.logger.Warn("webrtc scroll inject failed", "peer", peerID, "error", err)
		} else {
			p.markInput()
		}
	}
}

func normalizePointerID(id int64) uint64 {
	if id < 0 {
		// Map negative platform pointer IDs (e.g. iOS Safari) to non-negative uint32
		// so they never collide with scrcpy's -1/-2 sentinel pointer IDs.
		return uint64(uint32(id))
	}
	return uint64(id)
}

func sanitizeCoord(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}

func clampToIntRange(v float64, lo, hi int) int {
	if math.IsNaN(v) || math.IsInf(v, -1) || v <= float64(lo) {
		return lo
	}
	if math.IsInf(v, 1) || v >= float64(hi) {
		return hi
	}
	r := math.Round(v)
	if r <= float64(lo) {
		return lo
	}
	if r >= float64(hi) {
		return hi
	}
	return int(r)
}

func normalizeInputCoords(rx, ry, rw, rh float64, session *scrcpy.Session) (int32, int32, uint16, uint16) {
	sw, sh := 0, 0
	if session != nil {
		sw, sh = session.FrameSize()
	}
	x, y := sanitizeCoord(rx), sanitizeCoord(ry)
	w, h := sanitizeCoord(rw), sanitizeCoord(rh)
	if sw > 0 && sh > 0 {
		if w > 0 && h > 0 && (clampToIntRange(w, 0, math.MaxInt32) != sw || clampToIntRange(h, 0, math.MaxInt32) != sh) {
			x = x * float64(sw) / w
			y = y * float64(sh) / h
		}
		w, h = float64(sw), float64(sh)
	}
	maxW := clampToIntRange(w, 0, math.MaxUint16)
	maxH := clampToIntRange(h, 0, math.MaxUint16)
	var ix, iy int
	if maxW > 0 {
		ix = clampToIntRange(x, 0, maxW-1)
	} else {
		ix = clampToIntRange(x, 0, math.MaxInt32)
	}
	if maxH > 0 {
		iy = clampToIntRange(y, 0, maxH-1)
	} else {
		iy = clampToIntRange(y, 0, math.MaxInt32)
	}
	return int32(ix), int32(iy), uint16(maxW), uint16(maxH)
}

func monotonicRTP90k(elapsed time.Duration, lastTS uint32, hasLast bool) uint32 {
	if elapsed < 0 {
		elapsed = 0
	}
	ts := uint32((elapsed.Nanoseconds() * h264ClockRate) / int64(time.Second))
	if hasLast && int32(ts-lastTS) <= 0 {
		ts = lastTS + 1
	}
	return ts
}

func (p *Publisher) FeedVideo() {
	var configData []byte
	var keyframeBuf []byte
	go p.watchVideo(time.Now())
	for {
		select {
		case <-p.stop:
			return
		default:
		}
		hdr, data, err := p.videoSource.ReadVideoPacket()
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
		now := time.Now()
		if hdr.IsConfig() {
			configData = append(configData[:0], data...)
			p.cacheMu.Lock()
			p.profileLevel = spsProfileLevelID(data)
			p.cacheMu.Unlock()
			continue
		}
		p.lastPacketAt.Store(now.UnixNano())
		sample := data
		if hdr.IsKeyFrame() && len(configData) > 0 {
			need := len(configData) + len(data)
			if cap(keyframeBuf) < need {
				keyframeBuf = make([]byte, need)
			}
			keyframeBuf = keyframeBuf[:need]
			copy(keyframeBuf, configData)
			copy(keyframeBuf[len(configData):], data)
			sample = keyframeBuf
		}
		if err := p.writeH264Sample(sample, hdr.IsKeyFrame()); err != nil {
			// A single closing peer's WriteRTP error must not kill the shared
			// capture loop for remaining or subsequent viewers.
			p.logger.Debug("webrtc write video sample error", "error", err)
		}
	}
}

func (p *Publisher) writeH264Sample(sample []byte, isKeyframe bool) error {
	if p.video == nil || p.packetizer == nil || len(sample) == 0 {
		return nil
	}
	p.rtpMu.Lock()
	defer p.rtpMu.Unlock()
	now := time.Now()
	if p.startTime.IsZero() {
		p.startTime = now
	}
	ts := monotonicRTP90k(now.Sub(p.startTime), p.lastTS, p.hasLastTS)
	p.lastTS = ts
	p.hasLastTS = true
	packets := p.packetizer.Packetize(sample, 0)
	pace := len(packets) > pacingThreshold
	var writeErr error
	for i, pkt := range packets {
		pkt.Timestamp = ts
		if err := p.video.WriteRTP(pkt); err != nil && writeErr == nil {
			writeErr = err
		}
		if pace && (i+1)%pacingBurstSize == 0 && i+1 < len(packets) {
			time.Sleep(pacingPauseDelay)
		}
	}
	if isKeyframe {
		p.lastKeyframeSent.Store(time.Now().UnixNano())
	}
	return writeErr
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

func (p *Publisher) SessionWidth() int {
	if p.videoSource != nil {
		w, _ := p.videoSource.FrameSize()
		if w > 0 {
			return w
		}
	}
	if p.session != nil {
		w, _ := p.session.FrameSize()
		return w
	}
	return 0
}
func (p *Publisher) SessionHeight() int {
	if p.videoSource != nil {
		_, h := p.videoSource.FrameSize()
		if h > 0 {
			return h
		}
	}
	if p.session != nil {
		_, h := p.session.FrameSize()
		return h
	}
	return 0
}
func (p *Publisher) markInput() { p.lastInputAt.Store(time.Now().UnixNano()) }

func (p *Publisher) SendKeyTap(keycode int) error {
	if err := p.session.SendKeyTap(keycode); err != nil {
		return err
	}
	p.markInput()
	return nil
}

func (p *Publisher) SendText(text string) error {
	if err := p.session.SendText(text); err != nil {
		return err
	}
	p.markInput()
	return nil
}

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

func isUsableICEInterface(name string) bool {
	lower := strings.ToLower(name)
	for _, prefix := range []string{"bridge", "vmenet", "awdl", "llw", "anpi", "gif", "stf", "docker", "vmnet"} {
		if strings.HasPrefix(lower, prefix) {
			return false
		}
	}
	return true
}

func isUsableICEIP(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return false
	}
	if v4 := ip.To4(); v4 != nil && v4[0] == 198 && (v4[1] == 18 || v4[1] == 19) {
		return false
	}
	return true
}

func candidateSummary(candidate string) string {
	f := strings.Fields(strings.TrimPrefix(candidate, "candidate:"))
	if len(f) < 8 || f[6] != "typ" {
		return "invalid"
	}
	loopback := strings.HasPrefix(f[4], "127.") || f[4] == "::1"
	return fmt.Sprintf("typ=%s loopback=%t protocol=%s", f[7], loopback, f[2])
}

const (
	keyframeCooldown        = 2500 * time.Millisecond
	connectKeyframeCooldown = 500 * time.Millisecond
	idleStreamThreshold     = 1500 * time.Millisecond
	inputStallThreshold     = 3 * time.Second
	startupStallThreshold   = 6 * time.Second
	watchdogResetCooldown   = 30 * time.Second
)

func shouldResetForWatchdog(now, startedAt, lastReset time.Time, peers int, lastPacketAt, lastInputAt, lastResetForInput int64) (bool, int64) {
	if peers <= 0 {
		return false, lastResetForInput
	}
	if !lastReset.IsZero() && now.Sub(lastReset) < watchdogResetCooldown {
		return false, lastResetForInput
	}
	if lastPacketAt == 0 {
		return now.Sub(startedAt) >= startupStallThreshold, lastResetForInput
	}
	if lastInputAt > lastPacketAt && lastInputAt > lastResetForInput && now.Sub(time.Unix(0, lastInputAt)) >= inputStallThreshold {
		return true, lastInputAt
	}
	return false, lastResetForInput
}

func (p *Publisher) watchVideo(startedAt time.Time) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	var lastReset time.Time
	var lastResetForInput int64
	for {
		select {
		case <-p.stop:
			return
		case now := <-ticker.C:
			reset, nextInputMark := shouldResetForWatchdog(
				now, startedAt, lastReset, p.PeerCount(),
				p.lastPacketAt.Load(), p.lastInputAt.Load(), lastResetForInput,
			)
			if !reset {
				continue
			}
			if p.videoSource != nil && p.videoSource.ResetVideo() == nil {
				lastReset = now
				lastResetForInput = nextInputMark
				p.keyframeMu.Lock()
				p.lastKeyframeAt = now
				p.keyframeMu.Unlock()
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

// shouldResetForRTCP distinguishes real packet-loss PLI/FIR from periodic
// no-frame timeout PLIs emitted by browser receivers on a static screen
// (Android GraphicBufferSource stops repeating static frames after ~1s, and
// libwebrtc emits PLI after ~3s of silence). Resetting scrcpy on those idle
// PLIs tears down and recreates the encoder/VirtualDisplay every ~4s, causing
// periodic black flashes.
func shouldResetForRTCP(now time.Time, peerConnectedAt, lastPacketAt, lastKeyframeSent int64) bool {
	if peerConnectedAt > 0 && lastKeyframeSent < peerConnectedAt {
		return true
	}
	if lastPacketAt == 0 {
		return false
	}
	return now.Sub(time.Unix(0, lastPacketAt)) < idleStreamThreshold
}

func (p *Publisher) handleRTCPKeyframe(peerConnectedAt int64) {
	if !shouldResetForRTCP(time.Now(), peerConnectedAt, p.lastPacketAt.Load(), p.lastKeyframeSent.Load()) {
		return
	}
	p.requestKeyframe()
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
	p.requestKeyframeWithCooldown(keyframeCooldown)
}

func (p *Publisher) requestKeyframeWithCooldown(cooldown time.Duration) {
	if !p.beginKeyframeRequest() {
		return
	}
	reqAt := time.Now().UnixNano()
	go func() {
		defer p.endKeyframeRequest()
		p.keyframeMu.Lock()
		wait := cooldown - time.Since(p.lastKeyframeAt)
		p.keyframeMu.Unlock()
		if wait > 0 {
			select {
			case <-time.After(wait):
			case <-p.stop:
				return
			}
			if p.lastKeyframeSent.Load() > reqAt {
				return
			}
		}
		if p.videoSource != nil && p.videoSource.ResetVideo() == nil {
			p.keyframeMu.Lock()
			p.lastKeyframeAt = time.Now()
			p.keyframeMu.Unlock()
		}
	}()
}
