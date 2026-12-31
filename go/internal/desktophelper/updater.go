package desktophelper

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/app/appupdate"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	appversion "github.com/mps233/la-pluma/go/internal/util/version"
)

// InstallResult describes how an in-app desktop update was applied.
type InstallResult struct {
	Mode    string `json:"mode"` // "restarting" | "opened_installer"
	Path    string `json:"path,omitempty"`
	Message string `json:"message"`
}

// SelfUpdaterConfig configures the desktop self-updater.
type SelfUpdaterConfig struct {
	AppBundle        string
	ParentPID        int
	LogsDir          string
	OnRequestRestart func()
	// OnFallback handles manual installer download/open when in-place replacement is unavailable.
	OnFallback func(downloadURL, safeName, checksumsURL string, reason error) (InstallResult, error)
}

// SelfUpdater implements appupdate.SelfUpdater for embedded helpers and desktop shells.
type SelfUpdater struct {
	cfg      SelfUpdaterConfig
	mu       sync.Mutex
	active   bool
	progress appupdate.InstallProgress
}

// NewSelfUpdater creates a new self-updater instance.
func NewSelfUpdater(cfg SelfUpdaterConfig) *SelfUpdater {
	return &SelfUpdater{
		cfg:      cfg,
		progress: appupdate.InstallProgress{Phase: "idle"},
	}
}

func (u *SelfUpdater) tryBegin() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.active {
		return false
	}
	u.active = true
	u.progress = appupdate.InstallProgress{
		Active:  true,
		Phase:   "downloading",
		Message: "正在准备下载更新…",
	}
	return true
}

// SetProgress updates the live progress while an update is active.
func (u *SelfUpdater) SetProgress(p appupdate.InstallProgress) {
	u.mu.Lock()
	p.Active = u.active
	u.progress = p
	u.mu.Unlock()
}

func (u *SelfUpdater) finish(p appupdate.InstallProgress) {
	u.mu.Lock()
	u.active = false
	p.Active = false
	u.progress = p
	u.mu.Unlock()
}

// Progress returns the live update installation progress.
func (u *SelfUpdater) Progress() appupdate.InstallProgress {
	u.mu.Lock()
	defer u.mu.Unlock()
	out := u.progress
	out.Active = u.active
	return out
}

// CanInstall reports whether automatic in-place update is supported in this environment.
func (u *SelfUpdater) CanInstall() bool {
	return u.canInstallPlatform()
}

// Install synchronously downloads, verifies, and applies an update, tracking progress.
func (u *SelfUpdater) Install(downloadURL, assetName, checksumsURL string) (InstallResult, error) {
	if !u.tryBegin() {
		return InstallResult{}, appupdate.ErrUpdateInProgress
	}
	return u.runTrackedInstall(downloadURL, assetName, checksumsURL)
}

// StartInstall kicks off an asynchronous verified download, replacement, and restart.
func (u *SelfUpdater) StartInstall(downloadURL, assetName, checksumsURL string) error {
	if !u.tryBegin() {
		return appupdate.ErrUpdateInProgress
	}
	go func() {
		if _, err := u.runTrackedInstall(downloadURL, assetName, checksumsURL); err != nil {
			slog.Default().Warn("self-update failed", "error", err)
		}
	}()
	return nil
}

func (u *SelfUpdater) runTrackedInstall(downloadURL, assetName, checksumsURL string) (InstallResult, error) {
	restarting := false
	defer func() {
		if !restarting {
			cur := u.Progress()
			if cur.Phase != "error" && cur.Phase != "idle" {
				u.finish(appupdate.InstallProgress{Phase: "idle"})
			}
		}
	}()

	res, err := u.installAndRestartPlatform(downloadURL, assetName, checksumsURL)
	if err != nil {
		u.finish(appupdate.InstallProgress{Phase: "error", Message: err.Error(), Error: err.Error()})
		return InstallResult{}, err
	}
	if res.Mode == "restarting" {
		restarting = true
		u.SetProgress(appupdate.InstallProgress{Phase: "restarting", Percent: 100, Mode: res.Mode, Message: res.Message})
		go func() {
			time.Sleep(300 * time.Millisecond)
			if u.cfg.OnRequestRestart != nil {
				u.cfg.OnRequestRestart()
			}
		}()
	} else {
		u.finish(appupdate.InstallProgress{Phase: "idle", Mode: res.Mode, Message: res.Message})
	}
	return res, nil
}

func (u *SelfUpdater) resolveLogPath() string {
	if strings.TrimSpace(u.cfg.LogsDir) != "" {
		_ = os.MkdirAll(u.cfg.LogsDir, 0o755)
		return filepath.Join(u.cfg.LogsDir, "self-update.log")
	}
	return filepath.Join(os.TempDir(), "la-pluma-self-update.log")
}

func verifyDirWritable(dir string) error {
	probe, err := os.CreateTemp(dir, ".la-pluma-update-probe-*")
	if err != nil {
		return err
	}
	name := probe.Name()
	_ = probe.Close()
	_ = os.Remove(name)
	return nil
}

func isAllowedUpdateHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "github.com" || strings.HasSuffix(h, ".githubusercontent.com")
}

// SanitizeUpdateAssetName validates a release asset filename and its extension.
func SanitizeUpdateAssetName(name string) (string, error) {
	base := filepath.Base(strings.TrimSpace(name))
	if base == "" || base == "." || base == ".." || strings.ContainsAny(base, `/\`) {
		return "", errors.New("无效的安装包文件名")
	}
	lower := strings.ToLower(base)
	for _, ext := range []string{".dmg", ".zip", ".exe", ".msi", ".appimage"} {
		if strings.HasSuffix(lower, ext) {
			return base, nil
		}
	}
	return "", errors.New("不支持的安装包格式")
}

// NewUpdateHTTPClient returns an HTTPS-only HTTP client for release downloads.
func NewUpdateHTTPClient() *http.Client {
	client := httpclient.New(10 * time.Minute)
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("下载重定向次数过多")
		}
		if req.URL == nil || req.URL.Scheme != "https" {
			return errors.New("拒绝非 HTTPS 下载重定向")
		}
		return nil
	}
	return client
}

// DownloadVerifiedUpdateFile downloads a GitHub Releases asset (with optional GitHub mirror fallback)
// and verifies its SHA256. Any download fetched through a non-GitHub mirror requires a matching SHA256.
func DownloadVerifiedUpdateFile(
	ctx context.Context,
	client *http.Client,
	downloadURL, safeName, checksumsURL, targetPath string,
	onProgress func(phase string, downloaded, total int64, percent int, msg string),
) error {
	u, err := url.Parse(strings.TrimSpace(downloadURL))
	if err != nil || u.Scheme != "https" || !isAllowedUpdateHost(u.Hostname()) {
		return errors.New("仅允许从 GitHub Releases 下载更新")
	}
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		return fmt.Errorf("创建下载目录失败: %w", err)
	}
	partPath := targetPath + ".part"
	candidates := httpclient.GitHubCandidateURLs(u.String())
	if len(candidates) == 0 {
		candidates = []string{u.String()}
	}

	var (
		actualHash string
		downloaded int64
		total      int64
		usedMirror bool
		lastErr    error
	)
	for _, cand := range candidates {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		candParsed, perr := url.Parse(cand)
		if perr != nil || candParsed.Scheme != "https" {
			continue
		}
		_ = os.Remove(partPath)
		dl, tot, hashHex, derr := downloadCandidateUpdate(ctx, client, cand, partPath, onProgress)
		if derr == nil {
			downloaded, total, actualHash = dl, tot, hashHex
			usedMirror = !isAllowedUpdateHost(candParsed.Hostname())
			lastErr = nil
			break
		}
		lastErr = derr
		_ = os.Remove(partPath)
	}
	if lastErr != nil {
		return lastErr
	}

	csURL := strings.TrimSpace(checksumsURL)
	if usedMirror && csURL == "" {
		_ = os.Remove(partPath)
		return errors.New("通过加速镜像下载更新缺少 SHA256 校验文件，已中止安装")
	}
	if csURL != "" {
		if onProgress != nil {
			onProgress("verifying", downloaded, total, 100, "正在校验安装包完整性…")
		}
		expected, cerr := fetchExpectedSHA256(client, csURL, safeName)
		if cerr != nil || expected == "" {
			if usedMirror {
				_ = os.Remove(partPath)
				return errors.New("通过加速镜像下载的安装包无法获取 SHA256 校验值，已中止安装")
			}
		} else if !strings.EqualFold(actualHash, expected) {
			_ = os.Remove(partPath)
			return errors.New("安装包 SHA256 校验失败，已中止安装")
		}
	}

	if err := os.Rename(partPath, targetPath); err != nil {
		_ = os.Remove(partPath)
		return fmt.Errorf("保存安装包失败: %w", err)
	}
	return nil
}

func downloadCandidateUpdate(
	ctx context.Context,
	client *http.Client,
	candURL, partPath string,
	onProgress func(phase string, downloaded, total int64, percent int, msg string),
) (int64, int64, string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, candURL, nil)
	if err != nil {
		return 0, 0, "", err
	}
	req.Header.Set("User-Agent", "La-Pluma/"+appversion.Current())
	resp, err := client.Do(req)
	if err != nil {
		return 0, 0, "", fmt.Errorf("下载更新失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, 0, "", fmt.Errorf("下载更新失败 (HTTP %d)", resp.StatusCode)
	}

	out, err := os.OpenFile(partPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return 0, 0, "", fmt.Errorf("写入安装包失败: %w", err)
	}

	total := resp.ContentLength
	var downloaded int64
	hasher := sha256.New()
	buf := make([]byte, 64*1024)
	lastReport := time.Time{}

	reportDownload := func(force bool) {
		if onProgress == nil {
			return
		}
		now := time.Now()
		if !force && now.Sub(lastReport) < 100*time.Millisecond {
			return
		}
		lastReport = now
		pct := 0
		if total > 0 {
			pct = min(int(downloaded*100/total), 100)
			if pct > 99 && downloaded < total {
				pct = 99
			}
		}
		onProgress("downloading", downloaded, total, pct, "正在下载更新…")
	}
	reportDownload(true)

	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := out.Write(buf[:n]); werr != nil {
				_ = out.Close()
				return 0, 0, "", fmt.Errorf("保存安装包失败: %w", werr)
			}
			_, _ = hasher.Write(buf[:n])
			downloaded += int64(n)
			reportDownload(false)
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			_ = out.Close()
			return 0, 0, "", fmt.Errorf("下载安装包中断: %w", rerr)
		}
	}
	reportDownload(true)

	if err := out.Close(); err != nil {
		return 0, 0, "", fmt.Errorf("关闭安装包失败: %w", err)
	}
	return downloaded, total, hex.EncodeToString(hasher.Sum(nil)), nil
}

func fetchExpectedSHA256(client *http.Client, rawURL, assetName string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Scheme != "https" || !isAllowedUpdateHost(u.Hostname()) {
		return "", errors.New("invalid checksums url")
	}
	candidates := httpclient.GitHubCandidateURLs(u.String())
	if len(candidates) == 0 {
		candidates = []string{u.String()}
	}
	for _, cand := range candidates {
		cu, perr := url.Parse(cand)
		if perr != nil || cu.Scheme != "https" {
			continue
		}
		req, err := http.NewRequest(http.MethodGet, cu.String(), nil)
		if err != nil {
			continue
		}
		req.Header.Set("User-Agent", "La-Pluma/"+appversion.Current())
		resp, err := client.Do(req)
		if err != nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
			if resp != nil {
				_ = resp.Body.Close()
			}
			continue
		}
		data, rerr := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		_ = resp.Body.Close()
		if rerr != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			fields := strings.Fields(strings.TrimSpace(line))
			if len(fields) >= 2 && filepath.Base(fields[1]) == assetName {
				return fields[0], nil
			}
		}
		return "", nil
	}
	return "", errors.New("fetch checksums failed")
}
