package appupdate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	"github.com/mps233/la-pluma/go/internal/util/version"
)

var (
	// ErrRemoteInstallUnsupported is returned when the runtime cannot self-replace and restart.
	ErrRemoteInstallUnsupported = errors.New("当前运行环境不支持远程自动更新")
	// ErrUpdateInProgress is returned when a self-update is already running.
	ErrUpdateInProgress = errors.New("已有更新正在进行中")
	// ErrNoUpdateAvailable is returned when no newer release exists.
	ErrNoUpdateAvailable = errors.New("当前已是最新版本")
)

// InstallProgress describes the live progress of an in-place self-update.
type InstallProgress struct {
	Active     bool   `json:"active"`
	Phase      string `json:"phase"`
	Downloaded int64  `json:"downloaded,omitempty"`
	Total      int64  `json:"total,omitempty"`
	Percent    int    `json:"percent,omitempty"`
	Message    string `json:"message,omitempty"`
	Mode       string `json:"mode,omitempty"`
	Error      string `json:"error,omitempty"`
}

// InstallResult describes how a self-update was applied.
type InstallResult struct {
	Mode    string `json:"mode"`
	Path    string `json:"path,omitempty"`
	Message string `json:"message"`
}

// SelfUpdater performs an in-place application update and restart when supported.
type SelfUpdater interface {
	CanInstall() bool
	StartInstall(downloadURL, assetName, checksumsURL string) error
	Progress() InstallProgress
}

const (
	defaultRepo     = "mps233/La-pluma"
	defaultCacheTTL = 30 * time.Minute
	maxResponseSize = 1 << 20 // 1 MiB
	maxNotesRunes   = 4000
)

// Status describes the current application version and latest GitHub release info.
type Status struct {
	CurrentVersion   string `json:"currentVersion"`
	LatestVersion    string `json:"latestVersion,omitempty"`
	HasUpdate        bool   `json:"hasUpdate"`
	ReleaseName      string `json:"releaseName,omitempty"`
	ReleaseURL       string `json:"releaseUrl,omitempty"`
	DownloadURL      string `json:"downloadUrl,omitempty"`
	AssetName        string `json:"assetName,omitempty"`
	AssetSize        int64  `json:"assetSize,omitempty"`
	InstallURL       string `json:"installUrl,omitempty"`
	InstallAssetName string `json:"installAssetName,omitempty"`
	InstallAssetSize int64  `json:"installAssetSize,omitempty"`
	ChecksumsURL     string `json:"checksumsUrl,omitempty"`
	PublishedAt      string `json:"publishedAt,omitempty"`
	Notes            string `json:"notes,omitempty"`
	CheckedAt        string `json:"checkedAt"`
	Platform         string `json:"platform"`
	Arch             string `json:"arch"`
	CanAutoInstall   bool   `json:"canAutoInstall"`
	CanRemoteInstall bool   `json:"canRemoteInstall"`
	CheckError       string `json:"checkError,omitempty"`
}

// Options configures the application update checker.
type Options struct {
	CurrentVersion func() string
	Repo           string
	Endpoint       string
	HTTPClient     *http.Client
	CacheTTL       time.Duration
	Now            func() time.Time
	GOOS           string
	GOARCH         string
}

// Service checks GitHub Releases for newer La Pluma versions with in-memory caching.
type Service struct {
	currentVersion func() string
	repo           string
	endpoint       string
	client         *http.Client
	cacheTTL       time.Duration
	now            func() time.Time
	goos           string
	goarch         string

	mu       sync.Mutex
	cached   *Status
	cachedAt time.Time
	updater  SelfUpdater
}

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	Name        string        `json:"name"`
	HTMLURL     string        `json:"html_url"`
	Body        string        `json:"body"`
	Draft       bool          `json:"draft"`
	Prerelease  bool          `json:"prerelease"`
	PublishedAt string        `json:"published_at"`
	Assets      []githubAsset `json:"assets"`
}

type githubAsset struct {
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

// New creates an application update checker with sensible defaults.
func New(o Options) *Service {
	if o.CurrentVersion == nil {
		o.CurrentVersion = version.Current
	}
	repo := strings.TrimSpace(o.Repo)
	if repo == "" {
		repo = defaultRepo
	}
	endpoint := strings.TrimSpace(o.Endpoint)
	if endpoint == "" {
		endpoint = fmt.Sprintf("https://api.github.com/repos/%s/releases/latest", repo)
	}
	client := o.HTTPClient
	if client == nil {
		client = httpclient.New(8 * time.Second)
	}
	ttl := o.CacheTTL
	if ttl <= 0 {
		ttl = defaultCacheTTL
	}
	now := o.Now
	if now == nil {
		now = time.Now
	}
	goos := o.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := o.GOARCH
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	return &Service{
		currentVersion: o.CurrentVersion,
		repo:           repo,
		endpoint:       endpoint,
		client:         client,
		cacheTTL:       ttl,
		now:            now,
		goos:           goos,
		goarch:         goarch,
	}
}

// SetSelfUpdater registers an in-place self-updater for desktop runtimes.
func (s *Service) SetSelfUpdater(u SelfUpdater) {
	s.mu.Lock()
	s.updater = u
	s.mu.Unlock()
}

func (s *Service) canRemoteInstall(canAuto bool) bool {
	if !canAuto {
		return false
	}
	s.mu.Lock()
	u := s.updater
	s.mu.Unlock()
	return u != nil && u.CanInstall()
}

// Progress returns the current self-update progress snapshot.
func (s *Service) Progress() InstallProgress {
	s.mu.Lock()
	u := s.updater
	s.mu.Unlock()
	if u == nil {
		return InstallProgress{Phase: "idle"}
	}
	return u.Progress()
}

// CachedStatus returns the last checked update status from memory without performing any network request.
func (s *Service) CachedStatus() (Status, bool) {
	if s == nil {
		return Status{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cached == nil {
		return Status{}, false
	}
	return *s.cached, true
}

// StartRemoteInstall kicks off an asynchronous in-place update on the host runtime.
func (s *Service) StartRemoteInstall(ctx context.Context) (Status, InstallProgress, error) {
	s.mu.Lock()
	u := s.updater
	s.mu.Unlock()
	if u == nil || !u.CanInstall() {
		return Status{}, InstallProgress{Phase: "idle"}, ErrRemoteInstallUnsupported
	}
	if prog := u.Progress(); prog.Active {
		return Status{}, prog, ErrUpdateInProgress
	}

	// Always force-check GitHub Releases right before installing so back-to-back
	// releases are never skipped due to the 30-minute passive cache.
	status := s.Check(ctx, true)
	if status.CheckError != "" {
		if cached := s.Check(ctx, false); cached.HasUpdate {
			status = cached
		} else {
			return status, u.Progress(), errors.New(status.CheckError)
		}
	}
	if !status.HasUpdate {
		return status, u.Progress(), ErrNoUpdateAvailable
	}

	targetURL := strings.TrimSpace(status.InstallURL)
	targetName := strings.TrimSpace(status.InstallAssetName)
	if targetURL == "" || targetName == "" {
		targetURL = strings.TrimSpace(status.DownloadURL)
		targetName = strings.TrimSpace(status.AssetName)
	}
	if targetURL == "" || targetName == "" {
		return status, u.Progress(), errors.New("当前发布未找到适配的安装包")
	}

	if err := u.StartInstall(targetURL, targetName, status.ChecksumsURL); err != nil {
		return status, u.Progress(), err
	}
	return status, u.Progress(), nil
}

// Check returns the latest update status. When force is false, a recent cached
// result (within CacheTTL) is returned without making a network request.
func (s *Service) Check(ctx context.Context, force bool) Status {
	now := s.now().UTC()
	current := version.Normalize(s.currentVersion())
	if current == "" {
		current = version.Current()
	}

	s.mu.Lock()
	if !force && s.cached != nil && now.Sub(s.cachedAt) < s.cacheTTL {
		out := *s.cached
		out.CurrentVersion = current
		if out.LatestVersion != "" {
			out.HasUpdate = version.Compare(out.LatestVersion, current) > 0
		}
		u := s.updater
		s.mu.Unlock()
		out.CanRemoteInstall = out.CanAutoInstall && u != nil && u.CanInstall()
		return out
	}
	s.mu.Unlock()

	status := Status{
		CurrentVersion: current,
		ReleaseURL:     fmt.Sprintf("https://github.com/%s/releases", s.repo),
		CheckedAt:      now.Format(time.RFC3339),
		Platform:       s.goos,
		Arch:           s.goarch,
	}

	rel, err := s.fetchLatestRelease(ctx, current)
	if err != nil {
		status.CheckError = err.Error()
		return status
	}

	latest := version.Normalize(rel.TagName)
	status.LatestVersion = latest
	status.ReleaseName = strings.TrimSpace(rel.Name)
	if status.ReleaseName == "" {
		status.ReleaseName = strings.TrimSpace(rel.TagName)
	}
	if strings.TrimSpace(rel.HTMLURL) != "" {
		status.ReleaseURL = strings.TrimSpace(rel.HTMLURL)
	}
	status.PublishedAt = strings.TrimSpace(rel.PublishedAt)
	status.Notes = truncateNotes(strings.TrimSpace(rel.Body))
	status.HasUpdate = latest != "" && version.Compare(latest, current) > 0

	if asset, ok := pickPlatformAsset(rel.Assets, s.goos, s.goarch); ok {
		status.DownloadURL = strings.TrimSpace(asset.BrowserDownloadURL)
		status.AssetName = strings.TrimSpace(asset.Name)
		status.AssetSize = asset.Size
	}
	if installAsset, ok := pickAutoInstallAsset(rel.Assets, s.goos, s.goarch); ok {
		status.InstallURL = strings.TrimSpace(installAsset.BrowserDownloadURL)
		status.InstallAssetName = strings.TrimSpace(installAsset.Name)
		status.InstallAssetSize = installAsset.Size
		status.CanAutoInstall = isAutoInstallableAsset(s.goos, status.InstallAssetName)
	} else if status.AssetName != "" {
		status.CanAutoInstall = isAutoInstallableAsset(s.goos, status.AssetName)
	}
	status.ChecksumsURL = pickChecksumsURL(rel.Assets, s.goos)

	status.CanRemoteInstall = s.canRemoteInstall(status.CanAutoInstall)

	s.mu.Lock()
	cachedCopy := status
	s.cached = &cachedCopy
	s.cachedAt = now
	s.mu.Unlock()
	return status
}

func (s *Service) fetchLatestRelease(ctx context.Context, current string) (githubRelease, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.endpoint, nil)
	if err != nil {
		return githubRelease{}, fmt.Errorf("构建更新请求失败: %w", err)
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "La-Pluma/"+current)

	resp, err := s.client.Do(req)
	if err != nil {
		return githubRelease{}, fmt.Errorf("无法连接更新服务器")
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		return githubRelease{}, fmt.Errorf("GitHub API 请求受限，请稍后再试")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return githubRelease{}, fmt.Errorf("检查更新失败 (HTTP %d)", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseSize))
	if err != nil {
		return githubRelease{}, fmt.Errorf("读取更新信息失败")
	}
	var rel githubRelease
	if err := json.Unmarshal(body, &rel); err != nil {
		return githubRelease{}, fmt.Errorf("解析更新信息失败")
	}
	if strings.TrimSpace(rel.TagName) == "" {
		return githubRelease{}, fmt.Errorf("未找到可用发布版本")
	}
	return rel, nil
}

func isAutoInstallableAsset(goos, assetName string) bool {
	lower := strings.ToLower(strings.TrimSpace(assetName))
	switch goos {
	case "darwin":
		return strings.HasSuffix(lower, ".zip") || strings.HasSuffix(lower, ".dmg")
	case "windows":
		return strings.HasSuffix(lower, ".exe") || strings.HasSuffix(lower, ".zip")
	default:
		return false
	}
}

func pickChecksumsURL(assets []githubAsset, goos string) string {
	var fallback string
	for _, a := range assets {
		name := strings.TrimSpace(a.Name)
		url := strings.TrimSpace(a.BrowserDownloadURL)
		if url == "" {
			continue
		}
		if goos == "windows" && strings.EqualFold(name, "SHA256SUMS-Windows.txt") {
			return url
		}
		if strings.EqualFold(name, "SHA256SUMS.txt") && fallback == "" {
			fallback = url
		}
	}
	return fallback
}

func pickPlatformAsset(assets []githubAsset, goos, goarch string) (githubAsset, bool) {
	return pickScoredAsset(assets, func(name string) int {
		return scoreAsset(name, goos, goarch, false)
	})
}

func pickAutoInstallAsset(assets []githubAsset, goos, goarch string) (githubAsset, bool) {
	if goos != "darwin" && goos != "windows" {
		return githubAsset{}, false
	}
	return pickScoredAsset(assets, func(name string) int {
		return scoreAsset(name, goos, goarch, true)
	})
}

func pickScoredAsset(assets []githubAsset, scorer func(string) int) (githubAsset, bool) {
	if len(assets) == 0 {
		return githubAsset{}, false
	}
	bestScore := -1
	var best githubAsset
	for _, asset := range assets {
		name := strings.ToLower(strings.TrimSpace(asset.Name))
		if name == "" || strings.TrimSpace(asset.BrowserDownloadURL) == "" {
			continue
		}
		if strings.HasSuffix(name, ".txt") || strings.HasSuffix(name, ".ipa") {
			continue
		}
		score := scorer(name)
		if score > bestScore {
			bestScore = score
			best = asset
		}
	}
	return best, bestScore > 0
}

func scoreAsset(name, goos, goarch string, preferAutoInstall bool) int {
	switch goos {
	case "darwin":
		if !strings.Contains(name, "macos") && !strings.Contains(name, "darwin") && !strings.Contains(name, "osx") {
			return 0
		}
		score := 10
		if strings.Contains(name, goarch) || (goarch == "arm64" && strings.Contains(name, "aarch64")) {
			score += 20
		} else if strings.Contains(name, "universal") {
			score += 10
		} else if strings.Contains(name, "amd64") || strings.Contains(name, "x86_64") || strings.Contains(name, "arm64") {
			return 0
		}
		if preferAutoInstall {
			if strings.HasSuffix(name, ".zip") {
				score += 15
			} else if strings.HasSuffix(name, ".dmg") {
				score += 10
			} else {
				return 0
			}
		} else {
			if strings.HasSuffix(name, ".dmg") {
				score += 10
			} else if strings.HasSuffix(name, ".zip") {
				score += 5
			}
		}
		return score
	case "windows":
		if !strings.Contains(name, "win") {
			return 0
		}
		score := 10
		if strings.Contains(name, goarch) || (goarch == "amd64" && strings.Contains(name, "x64")) {
			score += 20
		} else if strings.Contains(name, "arm64") || strings.Contains(name, "amd64") || strings.Contains(name, "x64") || strings.Contains(name, "386") {
			return 0
		}
		if preferAutoInstall {
			if strings.HasSuffix(name, ".exe") {
				score += 15
			} else if strings.HasSuffix(name, ".zip") {
				score += 10
			} else {
				return 0
			}
		} else {
			if strings.HasSuffix(name, ".exe") || strings.HasSuffix(name, ".msi") {
				score += 10
			} else if strings.HasSuffix(name, ".zip") {
				score += 5
			}
		}
		return score
	case "linux":
		if !strings.Contains(name, "linux") {
			return 0
		}
		score := 10
		if strings.Contains(name, goarch) || (goarch == "amd64" && strings.Contains(name, "x86_64")) {
			score += 20
		}
		if strings.HasSuffix(name, ".appimage") || strings.HasSuffix(name, ".tar.gz") {
			score += 5
		}
		return score
	default:
		return 0
	}
}

func truncateNotes(notes string) string {
	runes := []rune(notes)
	if len(runes) <= maxNotesRunes {
		return notes
	}
	return string(runes[:maxNotesRunes]) + "\n…"
}
