package signaling

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"

	scwebrtc "github.com/mps233/la-pluma/go/internal/infra/webrtc"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
)

const (
	ticketTTL    = 15 * time.Second
	maxTickets   = 256
	writeTimeout = 10 * time.Second
)

type Server struct {
	provider        func() *scwebrtc.Publisher
	logger          *slog.Logger
	mu              sync.Mutex
	tickets         map[string]time.Time
	iceMu           sync.RWMutex
	iceProvider     func() []any
	iceHostProvider func(host string) []any
}

func New(provider func() *scwebrtc.Publisher, logger *slog.Logger) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	if provider == nil {
		provider = func() *scwebrtc.Publisher { return nil }
	}
	return &Server{provider: provider, logger: logger, tickets: map[string]time.Time{}}
}

func (s *Server) SetICEServers(provider func() []any) {
	s.iceMu.Lock()
	s.iceProvider = provider
	s.iceMu.Unlock()
}

func (s *Server) SetICEServersForHost(provider func(host string) []any) {
	s.iceMu.Lock()
	s.iceHostProvider = provider
	s.iceMu.Unlock()
}

func (s *Server) iceServers() []any {
	return s.iceServersForHost("")
}

func (s *Server) iceServersForHost(host string) []any {
	s.iceMu.RLock()
	hp, p := s.iceHostProvider, s.iceProvider
	s.iceMu.RUnlock()
	if hp != nil {
		return hp(host)
	}
	if p == nil {
		return []any{}
	}
	return p()
}

func (s *Server) publisher() *scwebrtc.Publisher {
	if s.provider == nil {
		return nil
	}
	return s.provider()
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/login", s.Login)
	mux.HandleFunc("GET /connect_client", s.Connect)
	return mux
}

func (s *Server) Login(w http.ResponseWriter, _ *http.Request) {
	if s.publisher() == nil {
		httpx.Failure(w, http.StatusServiceUnavailable, &httpx.APIError{Code: "WEBRTC_NOT_READY", Message: "WebRTC 服务尚未启动", Retryable: true})
		return
	}
	token, err := randomToken()
	if err != nil {
		httpx.Failure(w, http.StatusServiceUnavailable, &httpx.APIError{Code: "WEBRTC_TICKET_FAILED", Message: "无法创建信令票据", Retryable: true})
		return
	}
	now := time.Now()
	s.mu.Lock()
	for ticket, expiry := range s.tickets {
		if now.After(expiry) {
			delete(s.tickets, ticket)
		}
	}
	for len(s.tickets) >= maxTickets {
		var oldest string
		var oldestExpiry time.Time
		for ticket, expiry := range s.tickets {
			if oldest == "" || expiry.Before(oldestExpiry) {
				oldest, oldestExpiry = ticket, expiry
			}
		}
		delete(s.tickets, oldest)
	}
	s.tickets[token] = now.Add(ticketTTL)
	s.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"token": token, "expiresInMs": ticketTTL.Milliseconds()})
}

func (s *Server) Connect(w http.ResponseWriter, r *http.Request) {
	if s.publisher() == nil {
		http.Error(w, "WebRTC service is not running", http.StatusServiceUnavailable)
		return
	}
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if token == "" || !s.consumeTicket(token) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	upgrader := websocket.Upgrader{ReadBufferSize: 64 * 1024, WriteBufferSize: 64 * 1024, CheckOrigin: func(*http.Request) bool { return true }}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		s.logger.Warn("signaling upgrade", "error", err)
		return
	}
	peerID, err := randomToken()
	if err != nil {
		_ = conn.Close()
		return
	}
	client := &wsClient{conn: conn, server: s, peerID: peerID}
	defer client.close()
	reqHost := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if reqHost == "" {
		reqHost = strings.TrimSpace(r.Host)
	}
	iceServers := s.iceServersForHost(reqHost)
	s.logger.Info("signaling connected", "peer", peerID, "host", reqHost, "remote", r.RemoteAddr, "ice_servers", len(iceServers))
	client.writeJSON(map[string]any{"type": "config", "ice_servers": iceServers})

	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var message map[string]any
		if err := json.Unmarshal(data, &message); err != nil {
			client.sendError("无效的信令消息")
			continue
		}
		msgType, _ := message["message_type"].(string)
		if msgType == "" {
			msgType, _ = message["type"].(string)
		}
		switch msgType {
		case "ping":
			client.writeJSON(map[string]any{"type": "pong"})
		case "forward":
			payload, _ := message["payload"].(map[string]any)
			if err := client.forward(payload); err != nil {
				client.sendError(err.Error())
			}
		case "command":
			client.handleCommand(message)
		}
	}
}

func (s *Server) consumeTicket(token string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	expiry, ok := s.tickets[token]
	if !ok {
		return false
	}
	delete(s.tickets, token)
	return time.Now().Before(expiry)
}

type wsClient struct {
	conn   *websocket.Conn
	server *Server
	peerID string
	mu     sync.Mutex
	closed sync.Once
}

func (c *wsClient) close() {
	c.closed.Do(func() {
		if pub := c.server.publisher(); pub != nil {
			pub.RemovePeer(c.peerID)
		}
		_ = c.conn.Close()
	})
}

func (c *wsClient) writeJSON(value any) {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
	if err := c.conn.WriteJSON(value); err != nil {
		c.server.logger.Info("signaling write failed", "error", err)
	}
}

func (c *wsClient) sendPayload(payload map[string]any) {
	c.writeJSON(map[string]any{"message_type": "device_msg", "payload": payload})
}

func (c *wsClient) sendError(message string) {
	c.sendPayload(map[string]any{"type": "scrcpy_error", "message": message})
}

func (c *wsClient) forward(payload map[string]any) error {
	if payload == nil {
		return fmt.Errorf("缺少信令 payload")
	}
	pub := c.server.publisher()
	if pub == nil {
		return fmt.Errorf("WebRTC 服务尚未启动")
	}
	payloadType, _ := payload["type"].(string)
	switch payloadType {
	case "request-offer":
		c.server.logger.Info("signaling request-offer", "peer", c.peerID)
		c.writeJSON(map[string]any{
			"type":        "device_info",
			"device_info": map[string]any{"displays": []any{map[string]any{"x_res": pub.SessionWidth(), "y_res": pub.SessionHeight()}}},
		})
		sdp, candidates, err := pub.CreateOffer(c.peerID)
		c.server.logger.Info("signaling offer", "peer", c.peerID, "sdp_len", len(sdp), "candidates", len(candidates), "error", err)
		if err != nil {
			return fmt.Errorf("创建 WebRTC offer 失败: %w", err)
		}
		c.sendPayload(map[string]any{"type": "offer", "sdp": sdp})
		for _, cand := range candidates {
			c.sendPayload(map[string]any{"type": "ice-candidate", "candidate": cand})
		}
		return nil
	case "answer":
		sdp, _ := payload["sdp"].(string)
		if sdp == "" {
			return fmt.Errorf("缺少 SDP answer")
		}
		err := pub.SetAnswer(c.peerID, sdp)
		c.server.logger.Info("signaling answer", "peer", c.peerID, "error", err)
		return err
	case "ice-candidate":
		raw, ok := payload["candidate"].(map[string]any)
		if !ok {
			return nil
		}
		cand := webrtc.ICECandidateInit{}
		if v, ok := raw["candidate"].(string); ok {
			cand.Candidate = v
		}
		if v, ok := raw["sdpMid"].(string); ok {
			cand.SDPMid = &v
		}
		if v, ok := raw["sdpMLineIndex"].(float64); ok {
			idx := uint16(v)
			cand.SDPMLineIndex = &idx
		}
		return pub.AddICECandidate(c.peerID, cand)
	default:
		return fmt.Errorf("不支持的信令类型: %s", payloadType)
	}
}

func (c *wsClient) handleCommand(message map[string]any) {
	reqID, _ := message["request_id"].(string)
	cmd, _ := message["command"].(string)
	ok, output := true, ""
	if err := c.server.handleCommand(cmd); err != nil {
		ok, output = false, err.Error()
	}
	payload := map[string]any{"type": "command_result", "request_id": reqID, "success": ok, "output": output}
	if !ok {
		payload["error"] = output
	}
	c.sendPayload(payload)
}

func (s *Server) handleCommand(command string) error {
	parts := strings.Fields(strings.TrimSpace(command))
	if len(parts) == 0 {
		return fmt.Errorf("命令为空")
	}
	if len(parts) >= 3 && parts[0] == "input" && (parts[1] == "keyevent" || parts[1] == "text") {
		pub := s.publisher()
		if pub == nil {
			return fmt.Errorf("WebRTC 服务尚未启动")
		}
		if parts[1] == "keyevent" {
			kc, err := strconv.Atoi(parts[2])
			if err != nil {
				return fmt.Errorf("无效的 keyevent: %s", parts[2])
			}
			return pub.SendKeyTap(kc)
		}
		return pub.SendText(strings.Join(parts[2:], " "))
	}
	return fmt.Errorf("不支持的命令: %s", command)
}

func randomToken() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
