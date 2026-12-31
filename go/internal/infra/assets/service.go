package assets

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image/png"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"

	webp "github.com/SeriousBug/webp-go-pure/std"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	defaultWebPMaxEntries  = 256
	defaultWebPMaxBytes    = 64 << 20
	defaultWebPConcurrency = 4
	maxWebPConcurrency     = 16
)

var (
	itemKeyPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	avatarKeyPattern = regexp.MustCompile(`^char_[A-Za-z0-9_]{1,120}$`)
)

type ItemAssetMapLoader func(resourceDir string) (map[string]string, error)
type WebPEncoder interface {
	Encode(sourcePath string) ([]byte, error)
}

type Config struct {
	ResourceDir        string
	ResourceDirFunc    func() (string, error)
	LoadItemAssetMap   ItemAssetMapLoader
	Logger             *slog.Logger
	WebPEncoder        WebPEncoder
	WebPMaxEntries     int
	WebPMaxBytes       int64
	WebPConcurrency    int
	WebPCacheDir       string
	ActivityCacheDir   string
	ModuleTypeCacheDir string
	StagesPath         string
	HTTPClient         *http.Client
	GameDataBaseURLs   []string
	AssetRepoBaseURLs  []string
	ModuleTypeBaseURLs []string
}

type Service struct {
	logger             *slog.Logger
	resourceDir        string
	resourceDirFunc    func() (string, error)
	loadItemAssetMap   ItemAssetMapLoader
	useDefaultAssetMap bool
	itemAssetCache     jsonstore.FileCache[map[string]string]
	cache              *webPCache
	activityBanners    *activityBannerStore
	moduleTypes        *moduleTypeStore
}

func NewService(paths config.Paths, cfg Config) *Service {
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	resourceDir := cfg.ResourceDir
	if resourceDir == "" {
		resourceDir = paths.MaaResourceDir()
	}
	loader := cfg.LoadItemAssetMap
	useDefault := loader == nil
	if useDefault {
		loader = LoadItemAssetMap
	}
	webpCacheDir := strings.TrimSpace(cfg.WebPCacheDir)
	if webpCacheDir == "" {
		base := strings.TrimSpace(paths.CacheDir)
		if base != "" {
			webpCacheDir = filepath.Join(base, "webp")
		}
	}
	return &Service{
		logger: logger, resourceDir: resourceDir, resourceDirFunc: cfg.ResourceDirFunc,
		loadItemAssetMap: loader, useDefaultAssetMap: useDefault,
		cache:           newWebPCache(cfg.WebPEncoder, cfg.WebPMaxEntries, cfg.WebPMaxBytes, cfg.WebPConcurrency, webpCacheDir),
		activityBanners: newActivityBannerStore(paths, cfg, logger),
		moduleTypes:     newModuleTypeStore(paths, cfg, logger),
	}
}

func (s *Service) ItemFile(key string) (string, bool, error) {
	root, err := s.resolveRoot()
	if err != nil {
		return "", false, err
	}
	itemsDir, ok := safeJoin(root, "template", "items")
	if !ok {
		return "", false, nil
	}
	if file, ok := safeJoin(itemsDir, key+".png"); ok && isFile(file) {
		return file, true, nil
	}
	var assetMap map[string]string
	if s.useDefaultAssetMap {
		watch := []string{
			filepath.Join(root, "item_index.json"),
			filepath.Join(root, "gamedata", "excel", "item_table.json"),
		}
		assetMap, err = s.itemAssetCache.Get(root, watch, func() (map[string]string, error) {
			return s.loadItemAssetMap(root)
		})
	} else {
		assetMap, err = s.loadItemAssetMap(root)
	}
	if err != nil {
		s.logger.Warn("解析 MaaResource 物品图标失败", "key", key, "error", err)
		return "", false, nil
	}
	if itemID := SelectItemAssetID(key, assetMap); itemID != "" {
		if file, ok := safeJoin(itemsDir, itemID+".png"); ok && isFile(file) {
			return file, true, nil
		}
	}
	return "", false, nil
}

func (s *Service) AvatarFile(id string) (string, bool, error) {
	root, err := s.resolveRoot()
	if err != nil {
		return "", false, err
	}
	if dir, ok := safeJoin(root, "template", "avatar"); ok {
		if file, ok := safeJoin(dir, id+".png"); ok && isFile(file) {
			return file, true, nil
		}
	}
	return "", false, nil
}

func (s *Service) WebPVariant(file string, info os.FileInfo, acceptsWebP bool) ([]byte, error) {
	if s.cache == nil || !acceptsWebP {
		return nil, nil
	}
	data, err := s.cache.variant(file, info)
	if err != nil || data == nil || int64(len(data)) >= info.Size() {
		return nil, err
	}
	return data, nil
}

func (s *Service) resolveRoot() (string, error) {
	if s.resourceDirFunc != nil {
		return s.resourceDirFunc()
	}
	return s.resourceDir, nil
}

func isFile(p string) bool {
	info, err := os.Stat(p)
	return err == nil && info.Mode().IsRegular()
}

func NormalizeItemKey(value any) string {
	key := strings.TrimSpace(coerceString(value))
	if len(key) >= 4 && strings.EqualFold(key[len(key)-4:], ".png") {
		key = key[:len(key)-4]
	}
	if !itemKeyPattern.MatchString(key) {
		return ""
	}
	return key
}

func NormalizeAvatarID(value any) string {
	id := strings.TrimSpace(coerceString(value))
	if !avatarKeyPattern.MatchString(id) {
		return ""
	}
	return id
}

func SelectItemAssetID(key any, assetMap map[string]string) string {
	normalized := NormalizeItemKey(key)
	if normalized == "" || assetMap == nil {
		return normalized
	}
	if mapped := assetMap[normalized]; mapped != "" {
		return mapped
	}
	return normalized
}

func BuildItemAssetMap(itemIndex, itemTable any) map[string]string {
	byIconID := map[string]string{}
	source, _ := itemIndex.(map[string]any)
	table, _ := itemTable.(map[string]any)
	tableItems, _ := table["items"].(map[string]any)
	ids := make([]string, 0, len(source))
	for id := range source {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		tableItem, _ := tableItems[id].(map[string]any)
		iconID := coerceString(truthyValue(tableItem["iconId"]))
		if iconID != "" {
			if _, exists := byIconID[iconID]; !exists {
				byIconID[iconID] = id
			}
		}
	}
	return byIconID
}

func LoadItemAssetMap(resourceDir string) (map[string]string, error) {
	itemIndex, err := jsonstore.Read(filepath.Join(resourceDir, "item_index.json"), nil)
	if err != nil {
		return nil, err
	}
	itemTable, err := jsonstore.Read(filepath.Join(resourceDir, "gamedata", "excel", "item_table.json"), nil)
	if err != nil {
		return nil, err
	}
	return BuildItemAssetMap(itemIndex, itemTable), nil
}

func safeJoin(root string, parts ...string) (string, bool) {
	joined := filepath.Join(append([]string{root}, parts...)...)
	rel, err := filepath.Rel(root, joined)
	if err != nil || !filepath.IsLocal(rel) {
		return "", false
	}
	return joined, true
}

func coerceString(value any) string {
	switch v := value.(type) {
	case nil:
		return ""
	case string:
		return v
	case json.Number:
		return v.String()
	default:
		return fmt.Sprint(v)
	}
}

func truthyValue(value any) any {
	switch v := value.(type) {
	case nil:
		return ""
	case bool:
		if v {
			return "true"
		}
		return ""
	case json.Number:
		if v == "0" {
			return ""
		}
		return v
	default:
		return value
	}
}

type webPCacheEntry struct {
	key  string
	data []byte
}

type webPCache struct {
	encoder    WebPEncoder
	diskDir    string
	maxEntries int
	maxBytes   int64
	mu         sync.Mutex
	entries    map[string]*list.Element
	order      *list.List
	bytes      int64
	pending    map[string]chan struct{}
	sem        chan struct{}
}

func newWebPCache(encoder WebPEncoder, maxEntries int, maxBytes int64, concurrency int, diskDir string) *webPCache {
	if encoder == nil {
		return nil
	}
	if maxEntries <= 0 {
		maxEntries = defaultWebPMaxEntries
	}
	if maxBytes <= 0 {
		maxBytes = defaultWebPMaxBytes
	}
	if concurrency <= 0 {
		concurrency = defaultWebPConcurrency
	} else if concurrency > maxWebPConcurrency {
		concurrency = maxWebPConcurrency
	}
	return &webPCache{
		encoder: encoder, diskDir: strings.TrimSpace(diskDir), maxEntries: maxEntries, maxBytes: maxBytes,
		entries: map[string]*list.Element{}, order: list.New(), pending: map[string]chan struct{}{},
		sem: make(chan struct{}, concurrency),
	}
}

func (c *webPCache) diskPath(key string) string {
	if c.diskDir == "" {
		return ""
	}
	return filepath.Join(c.diskDir, key+".webp")
}

func (c *webPCache) readDisk(key string) []byte {
	path := c.diskPath(key)
	if path == "" {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 || int64(len(data)) > c.maxBytes {
		return nil
	}
	return data
}

func (c *webPCache) writeDisk(key string, data []byte) {
	path := c.diskPath(key)
	if path == "" || len(data) == 0 {
		return
	}
	_ = jsonstore.WriteRaw(path, data)
}

func (c *webPCache) variant(sourcePath string, info os.FileInfo) ([]byte, error) {
	digest := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%d\x00%d", sourcePath, info.ModTime().UnixNano(), info.Size())))
	key := hex.EncodeToString(digest[:])

	c.mu.Lock()
	if data := c.touchLocked(key); data != nil {
		c.mu.Unlock()
		return data, nil
	}
	if wait, ok := c.pending[key]; ok {
		c.mu.Unlock()
		<-wait
		c.mu.Lock()
		data := c.touchLocked(key)
		c.mu.Unlock()
		return data, nil
	}
	done := make(chan struct{})
	c.pending[key] = done
	c.mu.Unlock()

	var data []byte
	var err error
	if cached := c.readDisk(key); cached != nil {
		data = cached
	} else {
		c.sem <- struct{}{}
		data, err = c.encoder.Encode(sourcePath)
		<-c.sem
		if err == nil && len(data) > 0 && int64(len(data)) <= c.maxBytes {
			c.writeDisk(key, data)
		}
	}

	c.mu.Lock()
	delete(c.pending, key)
	if err == nil && len(data) > 0 {
		if int64(len(data)) <= c.maxBytes {
			c.putLocked(key, data)
		}
	} else {
		data = nil
	}
	c.mu.Unlock()
	close(done)
	return data, err
}

func (c *webPCache) touchLocked(key string) []byte {
	el, ok := c.entries[key]
	if !ok {
		return nil
	}
	c.order.MoveToFront(el)
	return el.Value.(*webPCacheEntry).data
}

func (c *webPCache) putLocked(key string, data []byte) {
	if existing, ok := c.entries[key]; ok {
		entry := existing.Value.(*webPCacheEntry)
		c.bytes += int64(len(data)) - int64(len(entry.data))
		entry.data = data
		c.order.MoveToFront(existing)
	} else {
		c.entries[key] = c.order.PushFront(&webPCacheEntry{key: key, data: data})
		c.bytes += int64(len(data))
	}
	for c.order.Len() > c.maxEntries || c.bytes > c.maxBytes {
		oldest := c.order.Back()
		if oldest == nil {
			break
		}
		entry := oldest.Value.(*webPCacheEntry)
		c.order.Remove(oldest)
		delete(c.entries, entry.key)
		c.bytes -= int64(len(entry.data))
	}
}

type PureGoWebPEncoder struct {
	ItemLossless, AvatarLossless                         bool
	ItemQuality, ItemEffort, AvatarQuality, AvatarEffort int
}

func NewPureGoWebPEncoder() *PureGoWebPEncoder {
	// webp-go-pure v1.2.0's amd64 lossy assembly (disto_amd64.s / sse_amd64.s)
	// uses Plan 9 MOVD -> 8-byte MOVQ on 4-byte rows, causing fatal page-boundary
	// access violations (0xc0000005 / SIGSEGV) on x86_64. Avoid lossy on amd64.
	return &PureGoWebPEncoder{
		ItemLossless:   true,
		AvatarLossless: runtime.GOARCH == "amd64",
		ItemQuality:    90,
		AvatarQuality:  90,
	}
}

// NewDefaultWebPEncoder returns the default production WebP encoder for the
// current architecture. On amd64 it returns nil (serving original PNGs) to
// avoid webp-go-pure v1.2.0's x86_64 assembly memory-safety bug.
func NewDefaultWebPEncoder() WebPEncoder {
	if runtime.GOARCH == "amd64" {
		return nil
	}
	return NewPureGoWebPEncoder()
}

func (e *PureGoWebPEncoder) Encode(sourcePath string) ([]byte, error) {
	source, err := os.Open(sourcePath)
	if err != nil {
		return nil, fmt.Errorf("open PNG for WebP encoding: %w", err)
	}
	defer source.Close()
	img, err := png.Decode(source)
	if err != nil {
		return nil, fmt.Errorf("decode PNG for WebP encoding: %w", err)
	}
	data, err := webp.EncodeBytes(img, e.optionsFor(sourcePath))
	if err != nil {
		return nil, fmt.Errorf("encode WebP: %w", err)
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("encode WebP: empty output")
	}
	return data, nil
}

func (e *PureGoWebPEncoder) optionsFor(sourcePath string) *webp.Options {
	if strings.Contains(filepath.ToSlash(sourcePath), "/avatar/") {
		return &webp.Options{Quality: e.AvatarQuality, Effort: e.AvatarEffort, Lossless: e.AvatarLossless}
	}
	return &webp.Options{Quality: e.ItemQuality, Effort: e.ItemEffort, Lossless: e.ItemLossless}
}
