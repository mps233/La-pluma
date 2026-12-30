package httpapi

import (
	"bufio"
	"compress/gzip"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"runtime/debug"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/transport/httpx"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

type Server struct{ handler http.Handler }
type Option func(*serverOptions)
type Middleware func(http.Handler) http.Handler

type serverOptions struct {
	authHandler, agentHandler, mcpHandler, signalingHandler, quotesHandler, assetsHandler http.Handler
	tokenSource                                                                           func() string
	authenticator                                                                         func(*http.Request) (*http.Request, error)
}

func WithAuthHandler(h http.Handler) Option  { return func(o *serverOptions) { o.authHandler = h } }
func WithAgentHandler(h http.Handler) Option { return func(o *serverOptions) { o.agentHandler = h } }
func WithMCPHandler(h http.Handler) Option   { return func(o *serverOptions) { o.mcpHandler = h } }
func WithTokenSource(s func() string) Option { return func(o *serverOptions) { o.tokenSource = s } }
func WithAuthenticator(fn func(*http.Request) (*http.Request, error)) Option {
	return func(o *serverOptions) { o.authenticator = fn }
}
func WithSignalingHandler(h http.Handler) Option {
	return func(o *serverOptions) { o.signalingHandler = h }
}
func WithQuotesHandler(h http.Handler) Option { return func(o *serverOptions) { o.quotesHandler = h } }
func WithAssetsHandler(h http.Handler) Option { return func(o *serverOptions) { o.assetsHandler = h } }

func New(cfg config.Config, logger *slog.Logger, options ...Option) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": true, "status": "ok"})
	})
	mux.HandleFunc("/webrtc-signaling", signalingNotFound)

	opts := serverOptions{}
	for _, option := range options {
		option(&opts)
	}
	tokenSource := opts.tokenSource
	if tokenSource == nil {
		tokenSource = func() string { return cfg.Token }
	}
	if opts.authHandler != nil {
		mux.Handle("/api/auth/", http.StripPrefix("/api/auth", opts.authHandler))
	}
	if opts.agentHandler != nil {
		mux.Handle("/api/agent/", http.StripPrefix("/api/agent", opts.agentHandler))
	}
	if opts.mcpHandler != nil {
		mux.Handle("/api/mcp", opts.mcpHandler)
		mux.Handle("/api/mcp/", http.StripPrefix("/api/mcp", opts.mcpHandler))
	}
	if opts.signalingHandler != nil {
		mux.Handle("/webrtc-signaling/", http.StripPrefix("/webrtc-signaling", opts.signalingHandler))
	} else {
		mux.HandleFunc("/webrtc-signaling/", signalingNotFound)
	}
	if opts.assetsHandler != nil {
		mux.Handle("/api/maa-assets/", http.StripPrefix("/api/maa-assets", opts.assetsHandler))
	} else {
		mux.HandleFunc("/api/maa-assets", assetsPlaceholder)
		mux.HandleFunc("/api/maa-assets/", assetsPlaceholder)
	}
	if opts.quotesHandler != nil {
		mux.Handle("/api/operator-quotes/", http.StripPrefix("/api/operator-quotes", opts.quotesHandler))
	}
	mux.HandleFunc("/api", apiNotFound)
	mux.HandleFunc("/api/", apiNotFound)

	static := &staticHandler{root: cfg.Paths.ClientDist, basePath: cfg.BasePath, files: http.FileServer(http.Dir(cfg.Paths.ClientDist))}
	if cfg.BasePath == "/" {
		mux.Handle("/", static)
	} else {
		mux.Handle(cfg.BasePath, static)
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			httpx.Failure(w, http.StatusNotFound, httpx.NewError("NOT_FOUND", "资源不存在"))
		})
	}
	return &Server{handler: Chain(mux, Recover(logger), RequestID(), AccessLog(logger), CORS(), Gzip(), AuthMiddleware(tokenSource, nil, opts.authenticator))}
}

func (s *Server) Handler() http.Handler { return s.handler }

func apiNotFound(w http.ResponseWriter, _ *http.Request) {
	httpx.Failure(w, http.StatusNotFound, httpx.NewError("AGENT_NOT_FOUND", "API 不存在"))
}

func assetsPlaceholder(w http.ResponseWriter, _ *http.Request) {
	httpx.Failure(w, http.StatusNotFound, httpx.NewError("ASSET_NOT_FOUND", "资源不存在"))
}

func signalingNotFound(w http.ResponseWriter, _ *http.Request) {
	httpx.WriteJSON(w, http.StatusNotFound, map[string]any{"error": "Not Found"})
}

func RequestID() Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id := strings.TrimSpace(r.Header.Get("X-Request-Id"))
			if id == "" {
				var b [12]byte
				if _, err := rand.Read(b[:]); err == nil {
					id = hex.EncodeToString(b[:])
				} else {
					id = "unknown"
				}
			}
			w.Header().Set("X-Request-Id", id)
			next.ServeHTTP(w, r)
		})
	}
}

func Recover(logger *slog.Logger) Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if recovered := recover(); recovered != nil {
					logger.Error("panic recovered", "panic", recovered, "path", r.URL.Path, "stack", string(debug.Stack()))
					httpx.Failure(w, http.StatusInternalServerError, httpx.NewError("INTERNAL_ERROR", "服务器内部错误"))
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}

type statusRecorder struct {
	http.ResponseWriter
	status, bytes int
	hijacked      bool
}

func (r *statusRecorder) WriteHeader(status int) {
	if r.status == 0 {
		r.status = status
	}
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Write(p []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	n, err := r.ResponseWriter.Write(p)
	r.bytes += n
	return n, err
}

func (r *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if h, ok := r.ResponseWriter.(http.Hijacker); ok {
		conn, rw, err := h.Hijack()
		if err == nil {
			r.hijacked = true
			if r.status == 0 {
				r.status = http.StatusSwitchingProtocols
			}
		}
		return conn, rw, err
	}
	return nil, nil, http.ErrNotSupported
}

func (r *statusRecorder) Flush() {
	if f, ok := r.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

var quietPollingSuffixes = []string{
	"/api/agent/schedules/execution",
	"/api/agent/runs/current",
	"/api/agent/tasks/status",
	"/api/agent/skland/status",
	"/api/agent/operator-mastery/status",
	"/api/agent/device-stats",
	"/api/agent/webrtc/status",
	"/health",
}

func isQuietPollingPath(p string) bool {
	for _, suffix := range quietPollingSuffixes {
		if p == suffix || strings.HasSuffix(p, suffix) {
			return true
		}
	}
	return false
}

func AccessLog(logger *slog.Logger) Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start, rec := time.Now(), &statusRecorder{ResponseWriter: w}
			next.ServeHTTP(rec, r)
			durMs := time.Since(start).Milliseconds()
			if r.Method == http.MethodGet && isQuietPollingPath(r.URL.Path) && rec.status >= 200 && rec.status < 400 && durMs < 500 {
				logger.Debug("http", "method", r.Method, "path", r.URL.Path, "status", rec.status, "bytes", rec.bytes, "duration_ms", durMs)
				return
			}
			logger.Info("http", "method", r.Method, "path", r.URL.Path, "status", rec.status, "bytes", rec.bytes, "duration_ms", durMs)
		})
	}
}

func CORS() Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
			} else {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			}
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, X-La-Pluma-Token, X-CSRF-Token, Content-Type, Idempotency-Key, X-Request-Id, Accept, Mcp-Session-Id, MCP-Protocol-Version")
			w.Header().Set("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version")
			w.Header().Set("Access-Control-Max-Age", "600")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func requiresAuth(p string) bool {
	if p == "/api/maa-assets" || strings.HasPrefix(p, "/api/maa-assets/") {
		return false
	}
	switch p {
	case "/api/auth/status", "/api/auth/setup", "/api/auth/login", "/api/auth/logout":
		return false
	}
	return p == "/api" || strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/webrtc-signaling/api/")
}

func AuthMiddleware(source func() string, validateSession func(string) bool, authenticator func(*http.Request) (*http.Request, error)) Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !requiresAuth(r.URL.Path) {
				next.ServeHTTP(w, r)
				return
			}
			if authenticator != nil {
				authedReq, err := authenticator(r)
				if err == nil {
					next.ServeHTTP(w, authedReq)
					return
				}
				if appErr, ok := apperrors.As(err); ok {
					if appErr.StatusCode == http.StatusUnauthorized {
						w.Header().Set("WWW-Authenticate", `Bearer realm="la-pluma"`)
					}
					httpx.Failure(w, appErr.StatusCode, &httpx.APIError{
						Code:      appErr.Code,
						Message:   appErr.Message,
						Retryable: appErr.Retryable,
						Details:   appErr.Details,
					})
					return
				}
				w.Header().Set("WWW-Authenticate", `Bearer realm="la-pluma"`)
				httpx.Failure(w, http.StatusUnauthorized, &httpx.APIError{Code: "AGENT_AUTH_REQUIRED", Message: "请先登录 La Pluma"})
				return
			}
			token := ""
			if source != nil {
				token = source()
			}
			if token == "" && validateSession == nil {
				next.ServeHTTP(w, r)
				return
			}
			bearer := ""
			if authHeader := r.Header.Get("Authorization"); strings.HasPrefix(authHeader, "Bearer ") {
				bearer = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
			}
			headerToken := strings.TrimSpace(r.Header.Get("X-La-Pluma-Token"))
			if token != "" && (sameToken(bearer, token) || sameToken(headerToken, token)) {
				next.ServeHTTP(w, r)
				return
			}
			if validateSession != nil {
				cookieToken := ""
				if c, err := r.Cookie("la_pluma_session"); err == nil {
					cookieToken = strings.TrimSpace(c.Value)
				}
				if (cookieToken != "" && validateSession(cookieToken)) ||
					(bearer != "" && validateSession(bearer)) ||
					(headerToken != "" && validateSession(headerToken)) {
					next.ServeHTTP(w, r)
					return
				}
			}
			w.Header().Set("WWW-Authenticate", `Bearer realm="la-pluma"`)
			msg := "请先登录 La Pluma"
			if validateSession == nil {
				msg = "需要有效的 LA_PLUMA_TOKEN"
			}
			httpx.Failure(w, http.StatusUnauthorized, &httpx.APIError{Code: "AGENT_AUTH_REQUIRED", Message: msg})
		})
	}
}

func sameToken(got, want string) bool {
	return len(got) == len(want) && subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

type gzipWriter struct {
	http.ResponseWriter
	writer                        *gzip.Writer
	bypass, hijacked, wroteHeader bool
}

func (w *gzipWriter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	ct := strings.ToLower(w.Header().Get("Content-Type"))
	if w.hijacked || status == http.StatusNoContent || status == http.StatusNotModified || (ct != "" && (strings.HasPrefix(ct, "image/") || strings.HasPrefix(ct, "video/") || strings.HasPrefix(ct, "audio/") || strings.Contains(ct, "zip") || strings.Contains(ct, "octet-stream"))) {
		w.bypass = true
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Add("Vary", "Accept-Encoding")
	w.Header().Del("Content-Length")
	w.ResponseWriter.WriteHeader(status)
}

func (w *gzipWriter) Write(p []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	if w.bypass {
		return w.ResponseWriter.Write(p)
	}
	return w.writer.Write(p)
}

func (w *gzipWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, http.ErrNotSupported
	}
	w.hijacked, w.bypass = true, true
	return h.Hijack()
}

func (w *gzipWriter) Flush() {
	if w.writer != nil && !w.bypass {
		_ = w.writer.Flush()
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func Gzip() Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip") ||
				strings.EqualFold(r.Header.Get("Upgrade"), "websocket") ||
				strings.Contains(strings.ToLower(r.Header.Get("Connection")), "upgrade") {
				next.ServeHTTP(w, r)
				return
			}
			gw := &gzipWriter{ResponseWriter: w, writer: gzip.NewWriter(w)}
			defer func() {
				if !gw.bypass && !gw.hijacked {
					_ = gw.writer.Close()
				}
			}()
			next.ServeHTTP(gw, r)
		})
	}
}

func Chain(h http.Handler, middleware ...Middleware) http.Handler {
	for i := len(middleware) - 1; i >= 0; i-- {
		h = middleware[i](h)
	}
	return h
}

type staticHandler struct {
	root, basePath string
	files          http.Handler
}

func (s *staticHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		httpx.Failure(w, http.StatusMethodNotAllowed, httpx.NewError("METHOD_NOT_ALLOWED", "请求方法不支持"))
		return
	}
	appPath := s.appPath(r.URL.Path)
	if appPath == "" {
		appPath = "/"
	}
	for _, reserved := range []string{"/api", "/health", "/webrtc-signaling"} {
		if appPath == reserved || strings.HasPrefix(appPath, reserved+"/") {
			httpx.Failure(w, http.StatusNotFound, httpx.NewError("NOT_FOUND", "资源不存在"))
			return
		}
	}
	clean := path.Clean("/" + appPath)
	if strings.HasSuffix(r.URL.Path, "/") && clean != "/" {
		clean += "/"
	}
	if clean == "/" {
		s.serveIndex(w, r)
		return
	}
	if path.Ext(clean) != "" {
		s.serveFile(w, r, clean)
		return
	}
	if info, err := os.Stat(filepath.Join(s.root, filepath.FromSlash(strings.TrimPrefix(clean, "/")))); err == nil && !info.IsDir() {
		s.serveFile(w, r, clean)
		return
	}
	s.serveIndex(w, r)
}

func (s *staticHandler) appPath(reqPath string) string {
	if s.basePath == "/" {
		return reqPath
	}
	base := strings.TrimSuffix(s.basePath, "/")
	if reqPath == base {
		return "/"
	}
	if strings.HasPrefix(reqPath, s.basePath) {
		return reqPath[len(base):]
	}
	return ""
}

func (s *staticHandler) serveIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache")
	indexPath := filepath.Join(s.root, "index.html")
	if _, err := os.Stat(indexPath); err != nil {
		httpx.Failure(w, http.StatusNotFound, httpx.NewError("CLIENT_DIST_MISSING", "前端构建产物不存在"))
		return
	}
	http.ServeFile(w, r, indexPath)
}

func (s *staticHandler) serveFile(w http.ResponseWriter, r *http.Request, clean string) {
	normalized := strings.TrimPrefix(clean, "/")
	base := path.Base(normalized)
	if strings.HasPrefix(normalized, "assets/") || (strings.HasPrefix(base, "workbox-") && strings.HasSuffix(base, ".js")) {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if base == "index.html" || base == "sw.js" || base == "manifest.webmanifest" || base == "registerSW.js" {
		w.Header().Set("Cache-Control", "no-cache")
	}
	if strings.EqualFold(base, "manifest.webmanifest") || strings.EqualFold(base, "manifest.json") {
		w.Header().Set("Content-Type", "application/manifest+json")
	}
	clone := *r
	u := *r.URL
	u.Path = clean
	clone.URL = &u
	s.files.ServeHTTP(w, &clone)
}
