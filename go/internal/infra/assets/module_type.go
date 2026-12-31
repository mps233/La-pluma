package assets

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	moduleTypeHTTPTimeout        = 10 * time.Second
	moduleTypeMissTTL            = 10 * time.Minute
	moduleTypeMaxBytes           = 256 << 10
	defaultHypergryphModuleBase  = "https://web.hycdn.cn/arknights/game/assets/uniequip/type/icon"
	defaultModuleTypeAssets2Path = "/assets/dyn/arts/ui/uniequiptype"
)

var moduleTypeIconPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

type moduleTypeStore struct {
	logger     *slog.Logger
	cacheDir   string
	httpClient *http.Client
	baseURLs   []string

	missMu   sync.Mutex
	missExp  map[string]time.Time
	flightMu sync.Mutex
	inflight map[string]*bannerFlight
}

func newModuleTypeStore(paths config.Paths, cfg Config, logger *slog.Logger) *moduleTypeStore {
	cacheDir := strings.TrimSpace(cfg.ModuleTypeCacheDir)
	if cacheDir == "" {
		base := strings.TrimSpace(paths.CacheDir)
		if base != "" {
			cacheDir = filepath.Join(base, "module-types")
		}
	}
	client := cfg.HTTPClient
	if client == nil {
		client = httpclient.New(moduleTypeHTTPTimeout)
	}
	baseURLs := cfg.ModuleTypeBaseURLs
	if len(baseURLs) == 0 {
		assetBases := cfg.AssetRepoBaseURLs
		if len(assetBases) == 0 {
			assetBases = []string{defaultAssetsRepoCDNBase, defaultAssetsRepoRawBase}
		}
		baseURLs = make([]string, 0, 1+len(assetBases))
		baseURLs = append(baseURLs, defaultHypergryphModuleBase)
		for _, base := range assetBases {
			trimmed := strings.TrimRight(strings.TrimSpace(base), "/")
			if trimmed != "" {
				baseURLs = append(baseURLs, trimmed+defaultModuleTypeAssets2Path)
			}
		}
	}
	return &moduleTypeStore{
		logger:     logger,
		cacheDir:   cacheDir,
		httpClient: client,
		baseURLs:   baseURLs,
		missExp:    map[string]time.Time{},
		inflight:   map[string]*bannerFlight{},
	}
}

// NormalizeModuleTypeIcon validates and lowercases an Arknights module typeIcon key (e.g. "CRU-X" -> "cru-x").
func NormalizeModuleTypeIcon(value string) string {
	key := strings.TrimSpace(value)
	if len(key) >= 4 && strings.EqualFold(key[len(key)-4:], ".png") {
		key = key[:len(key)-4]
	}
	if !moduleTypeIconPattern.MatchString(key) {
		return ""
	}
	return strings.ToLower(key)
}

// ModuleTypeIconFile resolves and caches the official Arknights module type glyph PNG (e.g. cru-x.png).
func (s *Service) ModuleTypeIconFile(ctx context.Context, rawKey string) (string, bool, error) {
	if s == nil || s.moduleTypes == nil {
		return "", false, nil
	}
	return s.moduleTypes.resolveFile(ctx, rawKey)
}

func (st *moduleTypeStore) resolveFile(ctx context.Context, rawKey string) (string, bool, error) {
	key := NormalizeModuleTypeIcon(rawKey)
	if key == "" || st.cacheDir == "" {
		return "", false, nil
	}
	cachedPath, ok := safeJoin(st.cacheDir, key+".png")
	if !ok {
		return "", false, nil
	}
	if isFile(cachedPath) {
		return cachedPath, true, nil
	}
	if st.isRecentMiss(key) {
		return "", false, nil
	}

	st.flightMu.Lock()
	if flight, exists := st.inflight[key]; exists {
		st.flightMu.Unlock()
		select {
		case <-flight.done:
			return flight.file, flight.ok, nil
		case <-ctx.Done():
			return "", false, ctx.Err()
		}
	}
	flight := &bannerFlight{done: make(chan struct{})}
	st.inflight[key] = flight
	st.flightMu.Unlock()

	data, ok := st.downloadPNG(ctx, key)
	if ok {
		if err := jsonstore.WriteRaw(cachedPath, data); err != nil {
			st.logger.Warn("写入模组图标缓存失败", "key", key, "error", err)
			ok = false
		}
	}
	if ok {
		flight.file = cachedPath
		flight.ok = true
	} else if ctx.Err() == nil {
		st.markMiss(key)
	}

	st.flightMu.Lock()
	delete(st.inflight, key)
	close(flight.done)
	st.flightMu.Unlock()

	return flight.file, flight.ok, nil
}

func (st *moduleTypeStore) downloadPNG(ctx context.Context, key string) ([]byte, bool) {
	for _, base := range st.baseURLs {
		trimmed := strings.TrimRight(strings.TrimSpace(base), "/")
		if trimmed == "" {
			continue
		}
		targetURL := trimmed + "/" + key + ".png"
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
		if err != nil {
			continue
		}
		req.Header.Set("User-Agent", "La-Pluma/1.0")
		resp, err := st.httpClient.Do(req)
		if err != nil {
			if ctx.Err() != nil {
				return nil, false
			}
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, moduleTypeMaxBytes+1))
		_ = resp.Body.Close()
		if readErr != nil || resp.StatusCode != http.StatusOK {
			continue
		}
		if len(body) < len(pngSignature) || len(body) > moduleTypeMaxBytes || !bytes.HasPrefix(body, pngSignature) {
			continue
		}
		return body, true
	}
	return nil, false
}

func (st *moduleTypeStore) isRecentMiss(key string) bool {
	st.missMu.Lock()
	defer st.missMu.Unlock()
	exp, ok := st.missExp[key]
	if !ok {
		return false
	}
	if time.Now().After(exp) {
		delete(st.missExp, key)
		return false
	}
	return true
}

func (st *moduleTypeStore) markMiss(key string) {
	st.missMu.Lock()
	defer st.missMu.Unlock()
	st.missExp[key] = time.Now().Add(moduleTypeMissTTL)
}
