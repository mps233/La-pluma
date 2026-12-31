package maaupdate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/process"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

// Installer handles pure-Go installation and updates of MaaCore and resources.
type Installer struct {
	http *http.Client
	now  func() time.Time
}

// NewInstaller builds an Installer backed by the shared httpclient factory.
func NewInstaller(client *http.Client) *Installer {
	if client == nil {
		client = httpclient.New(10 * time.Minute)
	}
	return &Installer{http: client, now: time.Now}
}

// ReadCoreMeta loads the saved core installation metadata if present.
func ReadCoreMeta(coreDir string) (CoreMeta, bool) {
	if strings.TrimSpace(coreDir) == "" {
		return CoreMeta{}, false
	}
	data, err := os.ReadFile(coreMetaPath(coreDir))
	if err != nil {
		return CoreMeta{}, false
	}
	var meta CoreMeta
	if err := json.Unmarshal(data, &meta); err != nil || strings.TrimSpace(meta.Version) == "" {
		return CoreMeta{}, false
	}
	return meta, true
}

type githubRelease struct {
	TagName    string `json:"tag_name"`
	Prerelease bool   `json:"prerelease"`
	Draft      bool   `json:"draft"`
	Assets     []struct {
		Name               string `json:"name"`
		BrowserDownloadURL string `json:"browser_download_url"`
		Size               int64  `json:"size"`
	} `json:"assets"`
}

// InstallOrUpdateCore downloads and atomically installs MaaCore (and bundled resource/)
// for the requested channel and platform.
func (i *Installer) InstallOrUpdateCore(ctx context.Context, opts CoreUpdateOptions) (CoreUpdateResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	coreDir := strings.TrimSpace(opts.CoreDir)
	if coreDir == "" {
		return CoreUpdateResult{}, errors.New("maaupdate: coreDir is required")
	}
	goos, goarch := opts.GOOS, opts.GOARCH
	if goos == "" {
		goos = runtime.GOOS
	}
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	channel := normalizeChannel(opts.Channel)
	apiBase := strings.TrimRight(strings.TrimSpace(opts.GitHubAPIBase), "/")
	if apiBase == "" {
		apiBase = DefaultGitHubAPIBase
	}

	emit := func(phase string, dl, total int64, msg string) {
		if opts.OnProgress == nil {
			return
		}
		pct := 0
		if total > 0 && dl >= 0 {
			pct = int(min(100, (dl*100)/total))
		}
		opts.OnProgress(Progress{
			Phase:           phase,
			Kind:            "core",
			BytesDownloaded: dl,
			TotalBytes:      total,
			Percent:         pct,
			Message:         msg,
		})
	}

	emit("checking", 0, 0, "正在查询 MaaCore 发布版本...")
	releases, err := i.fetchReleases(ctx, apiBase)
	if err != nil {
		return CoreUpdateResult{}, err
	}
	rel, assetName, downloadURL, totalSize, err := selectReleaseAsset(releases, channel, goos, goarch)
	if err != nil {
		return CoreUpdateResult{}, err
	}

	if err := os.MkdirAll(filepath.Dir(coreDir), 0o755); err != nil {
		return CoreUpdateResult{}, err
	}
	tmpWork, err := os.MkdirTemp(filepath.Dir(coreDir), ".maacore-stage-*")
	if err != nil {
		return CoreUpdateResult{}, err
	}
	defer os.RemoveAll(tmpWork)

	archivePath := filepath.Join(tmpWork, assetName)
	emit("downloading", 0, totalSize, fmt.Sprintf("正在下载 %s...", assetName))
	if err := i.downloadFile(ctx, downloadURL, archivePath, totalSize, func(dl, tot int64) {
		emit("downloading", dl, tot, fmt.Sprintf("正在下载 %s...", assetName))
	}); err != nil {
		return CoreUpdateResult{}, err
	}

	return i.installCoreFromArchiveInWork(ctx, opts, tmpWork, archivePath, totalSize, CoreMeta{
		Version: rel.TagName,
		Channel: channel,
		Asset:   assetName,
	}, true)
}

// InstallCoreFromArchive extracts a local MaaCore archive (e.g. a bundled release zip)
// into opts.CoreDir and opts.ResourceDir without requiring network access.
func (i *Installer) InstallCoreFromArchive(ctx context.Context, opts CoreUpdateOptions, archivePath string, meta CoreMeta) (CoreUpdateResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	coreDir := strings.TrimSpace(opts.CoreDir)
	if coreDir == "" {
		return CoreUpdateResult{}, errors.New("maaupdate: coreDir is required")
	}
	info, err := os.Stat(archivePath)
	if err != nil {
		return CoreUpdateResult{}, fmt.Errorf("maaupdate: bundled archive %s: %w", archivePath, err)
	}
	if err := os.MkdirAll(filepath.Dir(coreDir), 0o755); err != nil {
		return CoreUpdateResult{}, err
	}
	tmpWork, err := os.MkdirTemp(filepath.Dir(coreDir), ".maacore-stage-*")
	if err != nil {
		return CoreUpdateResult{}, err
	}
	defer os.RemoveAll(tmpWork)

	return i.installCoreFromArchiveInWork(ctx, opts, tmpWork, archivePath, info.Size(), meta, false)
}

func (i *Installer) installCoreFromArchiveInWork(ctx context.Context, opts CoreUpdateOptions, tmpWork, archivePath string, totalSize int64, meta CoreMeta, refreshActivity bool) (CoreUpdateResult, error) {
	coreDir := strings.TrimSpace(opts.CoreDir)
	goos := opts.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	channel := normalizeChannel(meta.Channel)
	if strings.TrimSpace(meta.Channel) == "" {
		channel = normalizeChannel(opts.Channel)
	}
	assetName := strings.TrimSpace(meta.Asset)
	if assetName == "" {
		assetName = filepath.Base(archivePath)
	}
	version := strings.TrimSpace(meta.Version)
	if version == "" {
		version = "bundled"
	}

	emit := func(phase string, pct int, msg string) {
		if opts.OnProgress == nil {
			return
		}
		opts.OnProgress(Progress{
			Phase:           phase,
			Kind:            "core",
			BytesDownloaded: totalSize,
			TotalBytes:      totalSize,
			Percent:         pct,
			Message:         msg,
		})
	}

	extractDir := filepath.Join(tmpWork, "extracted")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		return CoreUpdateResult{}, err
	}
	emit("extracting", 35, "正在解压 MaaCore...")
	if err := extractArchive(archivePath, extractDir); err != nil {
		return CoreUpdateResult{}, err
	}

	root := unwrapSingleTopDir(extractDir)
	if _, err := maacore.FindLibraryForOS(root, goos); err != nil {
		return CoreUpdateResult{}, fmt.Errorf("maaupdate: release archive missing MaaCore library: %w", err)
	}

	// Separate bundled resource/ if requested so coreDir stays clean and resourceDir is updated.
	resourceUpdated := false
	resDir := strings.TrimSpace(opts.ResourceDir)
	if resDir != "" {
		if bundledRes := findBundledResourceDir(root); bundledRes != "" {
			emit("installing", 70, "正在更新随包游戏资源...")
			if err := copyDirMerge(bundledRes, resDir); err != nil {
				return CoreUpdateResult{}, fmt.Errorf("maaupdate: install bundled resource: %w", err)
			}
			_ = os.RemoveAll(bundledRes)
			resourceUpdated = true
		}
	}

	emit("installing", 90, "正在切换 MaaCore 版本...")
	stageCore := filepath.Join(tmpWork, "core-ready")
	if err := os.Rename(root, stageCore); err != nil {
		if err := copyDirMerge(root, stageCore); err != nil {
			return CoreUpdateResult{}, err
		}
	}
	writtenMeta := CoreMeta{
		Version:     version,
		Channel:     channel,
		Asset:       assetName,
		InstalledAt: i.now().UTC().Format(time.RFC3339),
	}
	if err := jsonstore.Write(coreMetaPath(stageCore), writtenMeta, true); err != nil {
		return CoreUpdateResult{}, err
	}
	if err := swapDir(stageCore, coreDir); err != nil {
		return CoreUpdateResult{}, err
	}

	if refreshActivity && strings.TrimSpace(opts.CacheDir) != "" {
		_, _ = i.RefreshStageActivity(ctx, opts.CacheDir, opts.ActivityURL)
	}

	emit("done", 100, fmt.Sprintf("MaaCore %s 安装完成", version))
	return CoreUpdateResult{
		Version:         version,
		Channel:         channel,
		Asset:           assetName,
		ResourceUpdated: resourceUpdated,
		Output:          fmt.Sprintf("已安装 MaaCore %s (%s)", version, assetName),
	}, nil
}

func findBundledResourceDir(root string) string {
	candidates := []string{
		filepath.Join(root, "resource"),
		filepath.Join(root, "share", "MAA", "resource"),
		filepath.Join(root, "MAA.app", "Contents", "Resources", "resource"),
		filepath.Join(root, "Contents", "Resources", "resource"),
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && info.IsDir() {
			return c
		}
	}
	return ""
}

func normalizeChannel(ch string) string {
	switch strings.ToLower(strings.TrimSpace(ch)) {
	case "beta":
		return "Beta"
	case "alpha":
		return "Alpha"
	default:
		return "Stable"
	}
}

func (i *Installer) fetchReleases(ctx context.Context, apiBase string) ([]githubRelease, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, apiBase+"/releases?per_page=15", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "La-Pluma")
	resp, err := i.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("maaupdate: fetch releases: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("maaupdate: github releases returned HTTP %d", resp.StatusCode)
	}
	var releases []githubRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8*1024*1024)).Decode(&releases); err != nil {
		return nil, fmt.Errorf("maaupdate: decode releases: %w", err)
	}
	return releases, nil
}

func selectReleaseAsset(releases []githubRelease, channel, goos, goarch string) (githubRelease, string, string, int64, error) {
	allowPrerelease := strings.EqualFold(channel, "Beta") || strings.EqualFold(channel, "Alpha")
	for _, rel := range releases {
		if rel.Draft {
			continue
		}
		if !allowPrerelease && rel.Prerelease {
			continue
		}
		wantAsset, err := AssetName(rel.TagName, goos, goarch)
		if err != nil {
			return githubRelease{}, "", "", 0, err
		}
		for _, a := range rel.Assets {
			if strings.EqualFold(a.Name, wantAsset) && strings.TrimSpace(a.BrowserDownloadURL) != "" {
				return rel, a.Name, a.BrowserDownloadURL, a.Size, nil
			}
		}
	}
	return githubRelease{}, "", "", 0, fmt.Errorf("maaupdate: no matching %s release asset found for %s/%s", channel, goos, goarch)
}

type progressReader struct {
	r       io.Reader
	total   int64
	read    int64
	lastPct int
	onTick  func(dl, total int64)
}

func (p *progressReader) Read(buf []byte) (int, error) {
	n, err := p.r.Read(buf)
	if n > 0 {
		p.read += int64(n)
		if p.onTick != nil {
			if p.total > 0 {
				pct := int((p.read * 100) / p.total)
				if pct != p.lastPct {
					p.lastPct = pct
					p.onTick(p.read, p.total)
				}
			} else {
				p.onTick(p.read, 0)
			}
		}
	}
	return n, err
}

func validateHTTPURL(rawURL string) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil {
		return fmt.Errorf("maaupdate: invalid URL %q", rawURL)
	}
	scheme := strings.ToLower(u.Scheme)
	if (scheme != "https" && scheme != "http") || strings.TrimSpace(u.Host) == "" {
		return fmt.Errorf("maaupdate: unsupported URL scheme %q", u.Scheme)
	}
	return nil
}

func validateGitBranch(branch string) error {
	b := strings.TrimSpace(branch)
	if b == "" || strings.HasPrefix(b, "-") || strings.ContainsAny(b, " \t\r\n") {
		return fmt.Errorf("maaupdate: invalid git branch %q", branch)
	}
	return nil
}

func (i *Installer) downloadFile(ctx context.Context, rawURL, dstPath string, expectedSize int64, onTick func(dl, total int64)) error {
	if err := validateHTTPURL(rawURL); err != nil {
		return err
	}
	candidates := httpclient.GitHubCandidateURLs(rawURL)
	var lastErr error
	for _, cand := range candidates {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := i.downloadSingleFile(ctx, cand, dstPath, expectedSize, onTick); err == nil {
			return nil
		} else {
			lastErr = err
			_ = os.Remove(dstPath)
		}
	}
	return lastErr
}

func (i *Installer) downloadSingleFile(ctx context.Context, rawURL, dstPath string, expectedSize int64, onTick func(dl, total int64)) error {
	if err := validateHTTPURL(rawURL); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "La-Pluma")
	resp, err := i.http.Do(req)
	if err != nil {
		return fmt.Errorf("maaupdate: download %s: %w", rawURL, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("maaupdate: download returned HTTP %d", resp.StatusCode)
	}
	total := resp.ContentLength
	if total <= 0 {
		total = expectedSize
	}
	pr := &progressReader{r: resp.Body, total: total, lastPct: -1, onTick: onTick}
	return writeFileStream(dstPath, pr, 0o644)
}

type resourceCheckState struct {
	CheckedAt int64  `json:"checkedAt"`
	Version   string `json:"version,omitempty"`
	Source    string `json:"source,omitempty"`
}

// UpdateResources updates MaaCore's resource/ directory via MirrorChyan, git CLI,
// or pure-Go HTTPS tarball fallback, and refreshes StageActivityV2.json.
func (i *Installer) UpdateResources(ctx context.Context, opts ResourceUpdateOptions) (ResourceUpdateResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	resDir := strings.TrimSpace(opts.ResourceDir)
	if resDir == "" {
		return ResourceUpdateResult{}, errors.New("maaupdate: resourceDir is required")
	}

	emit := func(phase string, dl, total int64, msg string) {
		if opts.OnProgress == nil {
			return
		}
		pct := 0
		if total > 0 && dl >= 0 {
			pct = int(min(100, (dl*100)/total))
		}
		opts.OnProgress(Progress{
			Phase:           phase,
			Kind:            "resources",
			BytesDownloaded: dl,
			TotalBytes:      total,
			Percent:         pct,
			Message:         msg,
		})
	}

	sourceType := strings.ToLower(strings.TrimSpace(opts.SourceType))
	if sourceType == "" {
		sourceType = "git"
	}

	var result ResourceUpdateResult
	var err error
	if sourceType == "mirrorchyan" && strings.TrimSpace(opts.CDK) != "" {
		result, err = i.updateViaMirrorChyan(ctx, opts, emit)
	} else {
		result, err = i.updateViaGitOrArchive(ctx, opts, emit)
	}
	if err != nil {
		return ResourceUpdateResult{}, err
	}

	if strings.TrimSpace(opts.CacheDir) != "" {
		_, _ = i.RefreshStageActivity(ctx, opts.CacheDir, opts.ActivityURL)
	}
	emit("done", 100, 100, result.Output)
	return result, nil
}

func (i *Installer) updateViaMirrorChyan(ctx context.Context, opts ResourceUpdateOptions, emit func(string, int64, int64, string)) (ResourceUpdateResult, error) {
	checkFile := ""
	if strings.TrimSpace(opts.CacheDir) != "" {
		checkFile = filepath.Join(opts.CacheDir, ResourceCheckFileName)
	}
	if !opts.Force && opts.CheckInterval > 0 && checkFile != "" {
		if data, err := os.ReadFile(checkFile); err == nil {
			var st resourceCheckState
			if json.Unmarshal(data, &st) == nil && i.now().Unix()-st.CheckedAt < int64(opts.CheckInterval) {
				return ResourceUpdateResult{Source: "mirrorchyan", Version: st.Version, Skipped: true, Output: "资源检查间隔内跳过更新"}, nil
			}
		}
	}

	base := strings.TrimRight(strings.TrimSpace(opts.MirrorChyanBase), "/")
	if base == "" {
		base = DefaultMirrorChyanBase
	}
	osName, archName := mirrorChyanPlatform(opts.GOOS, opts.GOARCH)
	q := url.Values{}
	q.Set("user_agent", "LaPluma")
	q.Set("cdk", strings.TrimSpace(opts.CDK))
	q.Set("os", osName)
	q.Set("arch", archName)
	if ch := strings.ToLower(strings.TrimSpace(opts.Channel)); ch != "" {
		q.Set("channel", ch)
	}
	if cur := strings.TrimSpace(opts.CurrentVersion); cur != "" {
		q.Set("current_version", cur)
	}

	emit("checking", 0, 0, "正在向 Mirror酱 查询资源更新...")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/resources/MAA/latest?"+q.Encode(), nil)
	if err != nil {
		return ResourceUpdateResult{}, err
	}
	req.Header.Set("User-Agent", "La-Pluma")
	resp, err := i.http.Do(req)
	if err != nil {
		return ResourceUpdateResult{}, fmt.Errorf("maaupdate: mirrorchyan query: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ResourceUpdateResult{}, fmt.Errorf("maaupdate: mirrorchyan returned HTTP %d", resp.StatusCode)
	}

	var payload struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Data struct {
			VersionName string `json:"version_name"`
			URL         string `json:"url"`
			FileSize    int64  `json:"file_size"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4*1024*1024)).Decode(&payload); err != nil {
		return ResourceUpdateResult{}, fmt.Errorf("maaupdate: decode mirrorchyan response: %w", err)
	}
	if payload.Code != 0 {
		return ResourceUpdateResult{}, fmt.Errorf("maaupdate: mirrorchyan error %d: %s", payload.Code, payload.Msg)
	}

	saveCheck := func(ver string) {
		if checkFile != "" {
			_ = jsonstore.Write(checkFile, resourceCheckState{
				CheckedAt: i.now().Unix(),
				Version:   ver,
				Source:    "mirrorchyan",
			}, true)
		}
	}

	if strings.TrimSpace(payload.Data.URL) == "" {
		saveCheck(payload.Data.VersionName)
		return ResourceUpdateResult{Source: "mirrorchyan", Version: payload.Data.VersionName, Skipped: true, Output: "资源已是最新版本"}, nil
	}

	if err := os.MkdirAll(filepath.Dir(opts.ResourceDir), 0o755); err != nil {
		return ResourceUpdateResult{}, err
	}
	tmpWork, err := os.MkdirTemp(filepath.Dir(opts.ResourceDir), ".maares-mc-*")
	if err != nil {
		return ResourceUpdateResult{}, err
	}
	defer os.RemoveAll(tmpWork)

	archivePath := filepath.Join(tmpWork, "resource-update.zip")
	if strings.Contains(strings.ToLower(payload.Data.URL), ".tar.gz") {
		archivePath = filepath.Join(tmpWork, "resource-update.tar.gz")
	}
	emit("downloading", 0, payload.Data.FileSize, "正在通过 Mirror酱 下载资源...")
	if err := i.downloadFile(ctx, payload.Data.URL, archivePath, payload.Data.FileSize, func(dl, tot int64) {
		emit("downloading", dl, tot, "正在通过 Mirror酱 下载资源...")
	}); err != nil {
		return ResourceUpdateResult{}, err
	}

	extractDir := filepath.Join(tmpWork, "extracted")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		return ResourceUpdateResult{}, err
	}
	emit("extracting", payload.Data.FileSize, payload.Data.FileSize, "正在解压资源文件...")
	if err := extractArchive(archivePath, extractDir); err != nil {
		return ResourceUpdateResult{}, err
	}

	root := unwrapSingleTopDir(extractDir)
	if nested := findBundledResourceDir(root); nested != "" {
		root = nested
	}
	if err := copyDirMerge(root, opts.ResourceDir); err != nil {
		return ResourceUpdateResult{}, err
	}
	saveCheck(payload.Data.VersionName)
	return ResourceUpdateResult{
		Source:  "mirrorchyan",
		Version: payload.Data.VersionName,
		Output:  fmt.Sprintf("已通过 Mirror酱 更新资源 (%s)", payload.Data.VersionName),
	}, nil
}

func (i *Installer) updateViaGitOrArchive(ctx context.Context, opts ResourceUpdateOptions, emit func(string, int64, int64, string)) (ResourceUpdateResult, error) {
	gitURL := strings.TrimSpace(opts.GitURL)
	if gitURL == "" {
		gitURL = DefaultResourceGitURL
	}
	branch := strings.TrimSpace(opts.GitBranch)
	if branch == "" {
		branch = DefaultResourceGitBranch
	}

	// Prefer system git if available and no explicit archive URL override was supplied.
	if !opts.DisableGitCLI && strings.TrimSpace(opts.ResourceArchive) == "" {
		if gitBin, err := exec.LookPath("git"); err == nil && gitBin != "" {
			if out, gitErr := i.updateViaGitCLI(ctx, gitBin, gitURL, branch, opts.ResourceDir, emit); gitErr == nil {
				return ResourceUpdateResult{Source: "git", Output: out}, nil
			}
		}
	}

	archiveURL := strings.TrimSpace(opts.ResourceArchive)
	if archiveURL == "" {
		archiveURL = DefaultResourceArchive
	}
	if err := os.MkdirAll(filepath.Dir(opts.ResourceDir), 0o755); err != nil {
		return ResourceUpdateResult{}, err
	}
	tmpWork, err := os.MkdirTemp(filepath.Dir(opts.ResourceDir), ".maares-http-*")
	if err != nil {
		return ResourceUpdateResult{}, err
	}
	defer os.RemoveAll(tmpWork)

	archivePath := filepath.Join(tmpWork, "resource.tar.gz")
	emit("downloading", 0, 0, "正在下载游戏资源归档...")
	if err := i.downloadFile(ctx, archiveURL, archivePath, 0, func(dl, tot int64) {
		emit("downloading", dl, tot, "正在下载游戏资源归档...")
	}); err != nil {
		return ResourceUpdateResult{}, err
	}

	extractDir := filepath.Join(tmpWork, "extracted")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		return ResourceUpdateResult{}, err
	}
	emit("extracting", 0, 0, "正在解压游戏资源...")
	if err := extractArchive(archivePath, extractDir); err != nil {
		return ResourceUpdateResult{}, err
	}
	root := unwrapSingleTopDir(extractDir)
	if nested := findBundledResourceDir(root); nested != "" {
		root = nested
	}
	if err := copyDirMerge(root, opts.ResourceDir); err != nil {
		return ResourceUpdateResult{}, err
	}
	return ResourceUpdateResult{Source: "archive", Output: "已通过归档包更新游戏资源"}, nil
}

func (i *Installer) updateViaGitCLI(ctx context.Context, gitBin, repoURL, branch, resourceDir string, emit func(string, int64, int64, string)) (string, error) {
	if err := validateHTTPURL(repoURL); err != nil {
		return "", err
	}
	if err := validateGitBranch(branch); err != nil {
		return "", err
	}
	repoDir := filepath.Join(filepath.Dir(resourceDir), ".resource-git")
	emit("downloading", 0, 0, "正在通过 Git 同步游戏资源...")
	reuseExisting := false
	if _, err := os.Stat(filepath.Join(repoDir, ".git")); err == nil {
		checkCmd := exec.CommandContext(ctx, gitBin, "-C", repoDir, "remote", "get-url", "origin")
		process.HideWindow(checkCmd)
		if out, err := checkCmd.Output(); err == nil && strings.TrimSpace(string(out)) == strings.TrimSpace(repoURL) {
			reuseExisting = true
		}
	}
	if reuseExisting {
		cmd := exec.CommandContext(ctx, gitBin, "-C", repoDir, "fetch", "--depth", "1", "origin", "--", branch)
		process.HideWindow(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			return "", fmt.Errorf("git fetch: %w (%s)", err, strings.TrimSpace(string(out)))
		}
		reset := exec.CommandContext(ctx, gitBin, "-C", repoDir, "reset", "--hard", "FETCH_HEAD")
		process.HideWindow(reset)
		if out, err := reset.CombinedOutput(); err != nil {
			return "", fmt.Errorf("git reset: %w (%s)", err, strings.TrimSpace(string(out)))
		}
	} else {
		_ = os.RemoveAll(repoDir)
		if err := os.MkdirAll(filepath.Dir(repoDir), 0o755); err != nil {
			return "", err
		}
		cmd := exec.CommandContext(ctx, gitBin, "clone", "--depth", "1", "--branch", branch, "--", repoURL, repoDir)
		process.HideWindow(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			return "", fmt.Errorf("git clone: %w (%s)", err, strings.TrimSpace(string(out)))
		}
	}

	src := findBundledResourceDir(repoDir)
	if src == "" {
		src = repoDir
	}
	if err := copyDirMerge(src, resourceDir); err != nil {
		return "", err
	}
	return "已通过 Git 同步最新游戏资源", nil
}

// RefreshStageActivity fetches StageActivityV2.json with ETag caching into <cacheDir>/StageActivityV2.json.
func (i *Installer) RefreshStageActivity(ctx context.Context, cacheDir, activityURL string) (bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if strings.TrimSpace(cacheDir) == "" {
		return false, nil
	}
	target := filepath.Join(cacheDir, "StageActivityV2.json")
	etagFile := filepath.Join(cacheDir, "StageActivityV2.etag")
	rawURL := strings.TrimSpace(activityURL)
	if rawURL == "" {
		rawURL = DefaultActivityURL
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("User-Agent", "La-Pluma")
	if etagBytes, err := os.ReadFile(etagFile); err == nil {
		if etag := strings.TrimSpace(string(etagBytes)); etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
	}

	resp, err := i.http.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("maaupdate: stage activity returned HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return false, err
	}
	if !json.Valid(body) {
		return false, errors.New("maaupdate: invalid StageActivityV2.json payload")
	}
	if err := jsonstore.WriteRaw(target, body); err != nil {
		return false, err
	}
	if etag := strings.TrimSpace(resp.Header.Get("ETag")); etag != "" {
		_ = jsonstore.WriteRaw(etagFile, []byte(etag))
	}
	return true, nil
}
