package assets

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/draw"
	"image/png"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	activityIndexTTL         = 6 * time.Hour
	activityMissTTL          = 10 * time.Minute
	activityHTTPTimeout      = 12 * time.Second
	activityBannerMaxBytes   = 4 << 20
	activityIndexFileName    = "activity-index.json"
	defaultGameDataCDNBase   = "https://cdn.jsdelivr.net/gh/Kengxxiao/ArknightsGameData@master/zh_CN/gamedata"
	defaultGameDataRawBase   = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata"
	defaultAssetsRepoCDNBase = "https://cdn.jsdelivr.net/gh/ArknightsAssets/ArknightsAssets2@cn"
	defaultAssetsRepoRawBase = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsAssets2/cn"
)

var (
	activityIDPattern          = regexp.MustCompile(`^[A-Za-z0-9_-]{2,64}$`)
	directActIDPattern         = regexp.MustCompile(`(?i)^act[0-9]+[a-z0-9_]*$`)
	quotedTitlePattern         = regexp.MustCompile(`「([^」]+)」`)
	pngSignature               = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	activityPrefixStripPattern = regexp.MustCompile(`(?i)^(?:sidestory|intermezzi|ministory|ssreopen|故事集|插曲|别传|活动|复刻)[:：\-\s]*`)
	activitySuffixStripPattern = regexp.MustCompile(`(?i)(?:[·\-\s]*复刻|[（(]\s*复刻\s*[)）]|[·\-\s]*retro|[·\-\s]*reopen)$`)
)

type activityCatalogEntry struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	NormName    string `json:"normName"`
	DisplayType string `json:"displayType"`
	StartTime   int64  `json:"startTime"`
	IsReplicate bool   `json:"isReplicate"`
	HasStage    bool   `json:"hasStage"`
}

type activityCatalogDisk struct {
	FetchedAt int64                  `json:"fetchedAt"`
	Entries   []activityCatalogEntry `json:"entries"`
}

type activityBannerStore struct {
	logger       *slog.Logger
	cacheDir     string
	stagesPath   string
	httpClient   *http.Client
	gameDataURLs []string
	assetURLs    []string

	indexMu      sync.Mutex
	indexEntries []activityCatalogEntry
	indexExpiry  time.Time

	stageMu     sync.Mutex
	stageMod    time.Time
	stageByCode map[string]string
	stageByName map[string]string

	missMu   sync.Mutex
	missExp  map[string]time.Time
	flightMu sync.Mutex
	inflight map[string]*bannerFlight
}

type bannerFlight struct {
	done chan struct{}
	file string
	ok   bool
}

func newActivityBannerStore(paths config.Paths, cfg Config, logger *slog.Logger) *activityBannerStore {
	cacheDir := strings.TrimSpace(cfg.ActivityCacheDir)
	if cacheDir == "" {
		base := strings.TrimSpace(paths.CacheDir)
		if base == "" {
			base = strings.TrimSpace(paths.MaaCacheDir)
		}
		if base != "" {
			cacheDir = filepath.Join(base, "activity-banners")
		}
	}
	stagesPath := strings.TrimSpace(cfg.StagesPath)
	if stagesPath == "" && strings.TrimSpace(paths.DataDir) != "" {
		stagesPath = filepath.Join(paths.DataDir, "stages.json")
	}
	client := cfg.HTTPClient
	if client == nil {
		client = httpclient.New(activityHTTPTimeout)
	}
	gameDataURLs := cfg.GameDataBaseURLs
	if len(gameDataURLs) == 0 {
		gameDataURLs = []string{defaultGameDataCDNBase, defaultGameDataRawBase}
	}
	assetURLs := cfg.AssetRepoBaseURLs
	if len(assetURLs) == 0 {
		assetURLs = []string{defaultAssetsRepoCDNBase, defaultAssetsRepoRawBase}
	}
	return &activityBannerStore{
		logger:       logger,
		cacheDir:     cacheDir,
		stagesPath:   stagesPath,
		httpClient:   client,
		gameDataURLs: gameDataURLs,
		assetURLs:    assetURLs,
		missExp:      map[string]time.Time{},
		inflight:     map[string]*bannerFlight{},
	}
}

// NormalizeActivityID validates an Arknights activity identifier (e.g. act56side).
func NormalizeActivityID(value string) string {
	id := strings.TrimSpace(value)
	if len(id) >= 4 && strings.EqualFold(id[len(id)-4:], ".png") {
		id = id[:len(id)-4]
	}
	if !activityIDPattern.MatchString(id) {
		return ""
	}
	return strings.ToLower(id)
}

// NormalizeActivityName strips quotes, rerun tags, whitespace, and punctuation for resilient matching.
func NormalizeActivityName(raw string) string {
	text := strings.TrimSpace(raw)
	if text == "" {
		return ""
	}
	if m := quotedTitlePattern.FindStringSubmatch(text); len(m) == 2 && strings.TrimSpace(m[1]) != "" {
		text = strings.TrimSpace(m[1])
	}
	for {
		next := strings.TrimSpace(activityPrefixStripPattern.ReplaceAllString(text, ""))
		next = strings.TrimSpace(activitySuffixStripPattern.ReplaceAllString(next, ""))
		if next == text {
			break
		}
		text = next
	}
	var b strings.Builder
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

func isRerunHint(code, name string) bool {
	lower := strings.ToLower(code + " " + name)
	return strings.Contains(lower, "复刻") || strings.Contains(lower, "reopen") || strings.Contains(lower, "retro")
}

// ActivityBannerFile resolves and caches the official Arknights activity cover banner PNG.
func (s *Service) ActivityBannerFile(ctx context.Context, code, name string) (string, bool, error) {
	if s == nil || s.activityBanners == nil {
		return "", false, nil
	}
	return s.activityBanners.resolveAssetFile(ctx, code, name, "banner")
}

// ActivityLogoFile resolves and caches the official Arknights activity title Logo strip PNG
// (medalgroupactivity / trial_title) where the bilingual event Logo sits cleanly on the left.
func (s *Service) ActivityLogoFile(ctx context.Context, code, name string) (string, bool, error) {
	if s == nil || s.activityBanners == nil {
		return "", false, nil
	}
	return s.activityBanners.resolveAssetFile(ctx, code, name, "logo")
}

func (b *activityBannerStore) resolveAssetFile(ctx context.Context, code, name, kind string) (string, bool, error) {
	cleanCode := strings.TrimSpace(code)
	cleanName := strings.TrimSpace(name)
	if cleanCode == "" && cleanName == "" {
		return "", false, nil
	}
	if b.cacheDir == "" {
		return "", false, nil
	}

	seen := map[string]struct{}{}
	tryIDs := func(ids []string) (string, bool) {
		for _, raw := range ids {
			actID := NormalizeActivityID(raw)
			if actID == "" {
				continue
			}
			if _, ok := seen[actID]; ok {
				continue
			}
			seen[actID] = struct{}{}
			if file, ok := b.ensureCachedAsset(ctx, actID, kind); ok {
				return file, true
			}
		}
		return "", false
	}

	var localIDs []string
	if directActIDPattern.MatchString(cleanCode) {
		localIDs = append(localIDs, cleanCode)
	}
	if id := b.lookupLocalStages(cleanCode, cleanName); id != "" {
		localIDs = append(localIDs, id)
	}
	if file, ok := tryIDs(localIDs); ok {
		return file, true, nil
	}

	if entries := b.loadCatalog(ctx); len(entries) > 0 {
		if file, ok := tryIDs(matchCatalogEntries(entries, cleanCode, cleanName)); ok {
			return file, true, nil
		}
	}
	return "", false, nil
}

func (b *activityBannerStore) lookupLocalStages(code, name string) string {
	if b.stagesPath == "" {
		return ""
	}
	info, err := os.Stat(b.stagesPath)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}

	b.stageMu.Lock()
	if b.stageByCode == nil || !info.ModTime().Equal(b.stageMod) {
		byCode, byName := parseLocalStageZones(b.stagesPath)
		b.stageByCode = byCode
		b.stageByName = byName
		b.stageMod = info.ModTime()
	}
	byCode, byName := b.stageByCode, b.stageByName
	b.stageMu.Unlock()

	if normName := NormalizeActivityName(name); normName != "" {
		if id, ok := byName[normName]; ok && id != "" {
			return id
		}
	}
	if upCode := strings.ToUpper(strings.TrimSpace(code)); upCode != "" {
		if id, ok := byCode[upCode]; ok && id != "" {
			return id
		}
	}
	return ""
}

func parseLocalStageZones(stagesPath string) (map[string]string, map[string]string) {
	byCode := map[string]string{}
	byName := map[string]string{}
	raw, err := os.ReadFile(stagesPath)
	if err != nil {
		return byCode, byName
	}
	var parsed map[string]struct {
		Code     string `json:"code"`
		ZoneID   string `json:"zoneId"`
		ZoneName string `json:"zoneName"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return byCode, byName
	}
	for key, st := range parsed {
		actID := extractActIDFromZoneID(st.ZoneID)
		if actID == "" {
			continue
		}
		stageCode := strings.ToUpper(strings.TrimSpace(st.Code))
		if stageCode == "" {
			stageCode = strings.ToUpper(strings.TrimSpace(key))
		}
		if idx := strings.IndexByte(stageCode, '-'); idx > 0 {
			prefix := stageCode[:idx]
			if _, exists := byCode[prefix]; !exists {
				byCode[prefix] = actID
			}
		}
		if normName := NormalizeActivityName(st.ZoneName); normName != "" {
			if _, exists := byName[normName]; !exists {
				byName[normName] = actID
			}
		}
	}
	return byCode, byName
}

func extractActIDFromZoneID(zoneID string) string {
	z := strings.TrimSpace(zoneID)
	if z == "" {
		return ""
	}
	if idx := strings.Index(strings.ToLower(z), "_zone"); idx > 0 {
		z = z[:idx]
	}
	if !directActIDPattern.MatchString(z) {
		return ""
	}
	return strings.ToLower(z)
}

func (b *activityBannerStore) loadCatalog(ctx context.Context) []activityCatalogEntry {
	now := time.Now()
	b.indexMu.Lock()
	if len(b.indexEntries) > 0 && now.Before(b.indexExpiry) {
		entries := b.indexEntries
		b.indexMu.Unlock()
		return entries
	}
	b.indexMu.Unlock()

	diskPath := filepath.Join(b.cacheDir, activityIndexFileName)
	if raw, err := os.ReadFile(diskPath); err == nil {
		var disk activityCatalogDisk
		if json.Unmarshal(raw, &disk) == nil && len(disk.Entries) > 0 {
			fetched := time.UnixMilli(disk.FetchedAt)
			if now.Sub(fetched) < activityIndexTTL {
				b.indexMu.Lock()
				b.indexEntries = disk.Entries
				b.indexExpiry = fetched.Add(activityIndexTTL)
				b.indexMu.Unlock()
				return disk.Entries
			}
		}
	}

	entries := b.fetchRemoteCatalog(ctx)
	if len(entries) > 0 {
		b.indexMu.Lock()
		b.indexEntries = entries
		b.indexExpiry = now.Add(activityIndexTTL)
		b.indexMu.Unlock()
		_ = jsonstore.EnsureDir(b.cacheDir)
		if payload, err := json.Marshal(activityCatalogDisk{FetchedAt: now.UnixMilli(), Entries: entries}); err == nil {
			_ = writeFileAtomic(diskPath, payload)
		}
		return entries
	}

	// Offline fallback: return stale disk catalog if available.
	if raw, err := os.ReadFile(diskPath); err == nil {
		var disk activityCatalogDisk
		if json.Unmarshal(raw, &disk) == nil && len(disk.Entries) > 0 {
			b.indexMu.Lock()
			b.indexEntries = disk.Entries
			b.indexExpiry = now.Add(activityMissTTL)
			b.indexMu.Unlock()
			return disk.Entries
		}
	}
	return nil
}

func (b *activityBannerStore) fetchRemoteCatalog(ctx context.Context) []activityCatalogEntry {
	for _, base := range b.gameDataURLs {
		u := strings.TrimRight(base, "/") + "/excel/activity_table.json"
		reqCtx, cancel := context.WithTimeout(ctx, activityHTTPTimeout)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u, nil)
		if err != nil {
			cancel()
			continue
		}
		req.Header.Set("Accept", "application/json")
		resp, err := b.httpClient.Do(req)
		if err != nil {
			cancel()
			continue
		}
		if resp.StatusCode != http.StatusOK {
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			cancel()
			continue
		}
		var doc struct {
			BasicInfo map[string]struct {
				ID          string `json:"id"`
				Name        string `json:"name"`
				DisplayType string `json:"displayType"`
				StartTime   int64  `json:"startTime"`
				IsReplicate bool   `json:"isReplicate"`
				HasStage    bool   `json:"hasStage"`
			} `json:"basicInfo"`
		}
		decErr := json.NewDecoder(resp.Body).Decode(&doc)
		resp.Body.Close()
		cancel()
		if decErr != nil || len(doc.BasicInfo) == 0 {
			continue
		}
		entries := make([]activityCatalogEntry, 0, len(doc.BasicInfo))
		for id, info := range doc.BasicInfo {
			actID := strings.TrimSpace(info.ID)
			if actID == "" {
				actID = id
			}
			norm := NormalizeActivityName(info.Name)
			if actID == "" || norm == "" {
				continue
			}
			entries = append(entries, activityCatalogEntry{
				ID:          strings.ToLower(actID),
				Name:        info.Name,
				NormName:    norm,
				DisplayType: strings.ToUpper(strings.TrimSpace(info.DisplayType)),
				StartTime:   info.StartTime,
				IsReplicate: info.IsReplicate,
				HasStage:    info.HasStage,
			})
		}
		return entries
	}
	return nil
}

func matchCatalogEntries(entries []activityCatalogEntry, code, name string) []string {
	normTarget := NormalizeActivityName(name)
	if normTarget == "" {
		return nil
	}
	wantRerun := isRerunHint(code, name)

	type scored struct {
		id    string
		score int
		start int64
	}
	var matches []scored
	for _, e := range entries {
		s := 0
		if e.NormName == normTarget {
			s += 100
		} else if len([]rune(normTarget)) >= 2 && (strings.Contains(e.NormName, normTarget) || strings.Contains(normTarget, e.NormName)) {
			s += 50
		} else {
			continue
		}
		if e.HasStage {
			s += 20
		}
		if e.DisplayType == "SIDESTORY" || e.DisplayType == "MINISTORY" || e.DisplayType == "BRANCHLINE" {
			s += 15
		}
		if e.IsReplicate == wantRerun {
			s += 10
		}
		matches = append(matches, scored{id: e.ID, score: s, start: e.StartTime})
	}
	sort.Slice(matches, func(i, j int) bool {
		if matches[i].score != matches[j].score {
			return matches[i].score > matches[j].score
		}
		return matches[i].start > matches[j].start
	})
	ids := make([]string, 0, len(matches))
	for _, m := range matches {
		ids = append(ids, m.id)
		if len(ids) >= 3 {
			break
		}
	}
	return ids
}

func (b *activityBannerStore) ensureCachedAsset(ctx context.Context, actID, kind string) (string, bool) {
	fileName := actID + ".png"
	flightKey := kind + ":" + actID
	if kind == "logo" {
		fileName = actID + "-logo-v2.png"
	}
	filePath, ok := safeJoin(b.cacheDir, fileName)
	if !ok {
		return "", false
	}
	if isFile(filePath) {
		return filePath, true
	}

	b.missMu.Lock()
	if exp, exists := b.missExp[flightKey]; exists && time.Now().Before(exp) {
		b.missMu.Unlock()
		return "", false
	}
	b.missMu.Unlock()

	b.flightMu.Lock()
	if f, exists := b.inflight[flightKey]; exists {
		b.flightMu.Unlock()
		select {
		case <-f.done:
			return f.file, f.ok
		case <-ctx.Done():
			return "", false
		}
	}
	flight := &bannerFlight{done: make(chan struct{})}
	b.inflight[flightKey] = flight
	b.flightMu.Unlock()

	defer func() {
		b.flightMu.Lock()
		delete(b.inflight, flightKey)
		b.flightMu.Unlock()
		close(flight.done)
	}()

	var data []byte
	if kind == "logo" {
		data = b.downloadTransparentLogoPNG(ctx, candidateLogoPaths(actID))
	} else {
		data = b.downloadPNG(ctx, candidateBannerPaths(actID))
	}
	if len(data) == 0 {
		b.missMu.Lock()
		b.missExp[flightKey] = time.Now().Add(activityMissTTL)
		b.missMu.Unlock()
		return "", false
	}
	if err := jsonstore.EnsureDir(b.cacheDir); err != nil {
		b.logger.Warn("创建活动资源缓存目录失败", "dir", b.cacheDir, "error", err)
		return "", false
	}
	if err := writeFileAtomic(filePath, data); err != nil {
		b.logger.Warn("写入活动资源缓存失败", "path", filePath, "error", err)
		return "", false
	}
	flight.file = filePath
	flight.ok = true
	return filePath, true
}

func candidateLogoPaths(actID string) []string {
	id := strings.ToLower(strings.TrimSpace(actID))
	ids := []string{id}
	if strings.HasSuffix(id, "sre") && len(id) > 3 {
		ids = append(ids, id[:len(id)-3]+"side")
	}
	fileNames := []string{
		"logo_title.png",
		"title_chi.png",
		"title_ch.png",
		"title_cn.png",
		"kv1_title_ch.png",
		"title_01_text.png",
		"logo_cn.png",
		"logo_ch.png",
		"logo_chi.png",
		"logo.png",
		"title_main.png",
		"title.png",
		"logo_eng.png",
	}
	var paths []string
	for _, cid := range ids {
		folders := []string{
			"assets/dyn/activity/%5Buc%5D" + cid + "/prefabs/" + cid + "_activity_stage/",
			"assets/dyn/activity/%5Buc%5D" + cid + "/prefabs/panel_" + cid + "_entry/",
		}
		// Interleave both folder layouts by filename priority so common names hit early.
		for _, fn := range fileNames {
			for _, folder := range folders {
				paths = append(paths, folder+fn)
			}
		}
	}
	return paths
}

func (b *activityBannerStore) downloadTransparentLogoPNG(ctx context.Context, relPaths []string) []byte {
	const batchSize = 6
	for _, base := range b.assetURLs {
		trimmedBase := strings.TrimRight(base, "/")
		for start := 0; start < len(relPaths); start += batchSize {
			if ctx.Err() != nil {
				return nil
			}
			end := min(start+batchSize, len(relPaths))
			batch := relPaths[start:end]
			results := make([][]byte, len(batch))
			var wg sync.WaitGroup
			for i, rel := range batch {
				wg.Add(1)
				go func(idx int, relPath string) {
					defer wg.Done()
					u := trimmedBase + "/" + relPath
					reqCtx, cancel := context.WithTimeout(ctx, activityHTTPTimeout)
					defer cancel()
					req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u, nil)
					if err != nil {
						return
					}
					req.Header.Set("Accept", "image/png,image/*;q=0.8")
					resp, err := b.httpClient.Do(req)
					if err != nil {
						return
					}
					if resp.StatusCode != http.StatusOK {
						_, _ = io.Copy(io.Discard, resp.Body)
						resp.Body.Close()
						return
					}
					body, readErr := io.ReadAll(io.LimitReader(resp.Body, activityBannerMaxBytes+1))
					resp.Body.Close()
					if readErr != nil || len(body) > activityBannerMaxBytes || !bytes.HasPrefix(body, pngSignature) {
						return
					}
					if trimmed, ok := trimTransparentLogoPNG(body); ok {
						results[idx] = trimmed
					}
				}(i, rel)
			}
			wg.Wait()
			for _, res := range results {
				if len(res) > 0 {
					return res
				}
			}
		}
	}
	return nil
}

// trimTransparentLogoPNG ensures the candidate image actually has transparent pixels
// (rejecting opaque rectangular banners) and crops away empty transparent margins.
func trimTransparentLogoPNG(raw []byte) ([]byte, bool) {
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, false
	}
	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if w <= 0 || h <= 0 {
		return nil, false
	}
	minX, minY, maxX, maxY := bounds.Max.X, bounds.Max.Y, bounds.Min.X-1, bounds.Min.Y-1
	transparentCount := 0
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			_, _, _, a := img.At(x, y).RGBA()
			if a < 0xf000 {
				transparentCount++
			}
			if a > 0x0a00 {
				if x < minX {
					minX = x
				}
				if y < minY {
					minY = y
				}
				if x > maxX {
					maxX = x
				}
				if y > maxY {
					maxY = y
				}
			}
		}
	}
	// Require meaningful transparency so opaque rectangular banners never slip through as pure logos.
	if transparentCount == 0 || maxX < minX || maxY < minY {
		return nil, false
	}
	cropRect := image.Rect(minX, minY, maxX+1, maxY+1)
	if cropRect == bounds {
		return raw, true
	}
	dst := image.NewNRGBA(image.Rect(0, 0, cropRect.Dx(), cropRect.Dy()))
	draw.Draw(dst, dst.Bounds(), img, cropRect.Min, draw.Src)
	var out bytes.Buffer
	if err := png.Encode(&out, dst); err != nil {
		return raw, true
	}
	return out.Bytes(), true
}

func candidateBannerPaths(actID string) []string {
	id := strings.ToLower(strings.TrimSpace(actID))
	baseID := id
	if strings.HasSuffix(id, "sre") && len(id) > 3 {
		baseID = id[:len(id)-3] + "side"
	}
	suffix := strings.TrimPrefix(baseID, "act")

	paths := []string{
		"assets/dyn/activity/%5Buc%5D" + id + "/prefabs/res_holder/stage_act_entry_" + id + ".png",
		"assets/dyn/arts/ui/stage/%5Buc%5Dhomeentry/" + id + ".png",
	}
	if baseID != id {
		paths = append(paths,
			"assets/dyn/activity/%5Buc%5D"+baseID+"/prefabs/res_holder/stage_act_entry_"+baseID+".png",
			"assets/dyn/arts/ui/stage/%5Buc%5Dhomeentry/"+baseID+".png",
		)
	}
	paths = append(paths,
		"assets/dyn/arts/ui/storyreview/hubs/activity/storyentrypic_"+baseID+".png",
		"assets/dyn/arts/ui/storyreview/hubs/mini/storyentrypic/storyentrypic_"+baseID+".png",
	)
	if suffix != "" {
		paths = append(paths, "assets/dyn/arts/ui/medaltitle/medalgroupactivity"+suffix+".png")
	}
	return paths
}

func (b *activityBannerStore) downloadPNG(ctx context.Context, relPaths []string) []byte {
	for _, base := range b.assetURLs {
		trimmedBase := strings.TrimRight(base, "/")
		for _, rel := range relPaths {
			if ctx.Err() != nil {
				return nil
			}
			u := trimmedBase + "/" + rel
			reqCtx, cancel := context.WithTimeout(ctx, activityHTTPTimeout)
			req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u, nil)
			if err != nil {
				cancel()
				continue
			}
			req.Header.Set("Accept", "image/png,image/*;q=0.8")
			resp, err := b.httpClient.Do(req)
			if err != nil {
				cancel()
				// Network failure on this mirror -> switch to next mirror.
				break
			}
			if resp.StatusCode != http.StatusOK {
				_, _ = io.Copy(io.Discard, resp.Body)
				resp.Body.Close()
				cancel()
				continue
			}
			body, readErr := io.ReadAll(io.LimitReader(resp.Body, activityBannerMaxBytes+1))
			resp.Body.Close()
			cancel()
			if readErr != nil || len(body) > activityBannerMaxBytes || !bytes.HasPrefix(body, pngSignature) {
				continue
			}
			return body
		}
	}
	return nil
}

func writeFileAtomic(target string, data []byte) error {
	dir := filepath.Dir(target)
	tmp, err := os.CreateTemp(dir, ".tmp-banner-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, target); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}
