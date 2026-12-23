package main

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

	"github.com/egoist/mygo"

	"github.com/mps233/la-pluma/go/internal/app/appupdate"
	appversion "github.com/mps233/la-pluma/go/internal/util/version"
)

// UpdateProgress describes the live progress of an in-app desktop update.
type UpdateProgress struct {
	Active     bool   `json:"active"`
	Phase      string `json:"phase"`
	Downloaded int64  `json:"downloaded,omitempty"`
	Total      int64  `json:"total,omitempty"`
	Percent    int    `json:"percent,omitempty"`
	Message    string `json:"message,omitempty"`
	Mode       string `json:"mode,omitempty"`
	Error      string `json:"error,omitempty"`
}

// UpdateInstallResult describes how the update was applied.
type UpdateInstallResult struct {
	Mode    string `json:"mode"` // "restarting" | "opened_installer"
	Path    string `json:"path,omitempty"`
	Message string `json:"message"`
}

type selfUpdateTracker struct {
	mu       sync.Mutex
	active   bool
	progress UpdateProgress
}

var desktopUpdater = &selfUpdateTracker{
	progress: UpdateProgress{Phase: "idle"},
}

func (t *selfUpdateTracker) tryBegin() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.active {
		return false
	}
	t.active = true
	t.progress = UpdateProgress{Active: true, Phase: "downloading", Message: "正在准备下载更新…"}
	return true
}

func (t *selfUpdateTracker) set(p UpdateProgress) {
	t.mu.Lock()
	p.Active = t.active
	t.progress = p
	t.mu.Unlock()
}

func (t *selfUpdateTracker) finish(p UpdateProgress) {
	t.mu.Lock()
	t.active = false
	p.Active = false
	t.progress = p
	t.mu.Unlock()
}

func (t *selfUpdateTracker) snapshot() UpdateProgress {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := t.progress
	out.Active = t.active
	return out
}

func (DesktopBridge) GetUpdateProgress() UpdateProgress {
	return desktopUpdater.snapshot()
}

func (DesktopBridge) InstallAndRestartUpdate(downloadURL, assetName, checksumsURL string) (UpdateInstallResult, error) {
	if !desktopUpdater.tryBegin() {
		return UpdateInstallResult{}, appupdate.ErrUpdateInProgress
	}
	return runTrackedInstall(downloadURL, assetName, checksumsURL)
}

func runTrackedInstall(downloadURL, assetName, checksumsURL string) (UpdateInstallResult, error) {
	restarting := false
	defer func() {
		if !restarting {
			cur := desktopUpdater.snapshot()
			if cur.Phase != "error" && cur.Phase != "idle" {
				desktopUpdater.finish(UpdateProgress{Phase: "idle"})
			}
		}
	}()

	res, err := installAndRestartPlatform(downloadURL, assetName, checksumsURL)
	if err != nil {
		desktopUpdater.finish(UpdateProgress{Phase: "error", Message: err.Error(), Error: err.Error()})
		return UpdateInstallResult{}, err
	}
	if res.Mode == "restarting" {
		restarting = true
		desktopUpdater.set(UpdateProgress{Phase: "restarting", Percent: 100, Mode: res.Mode, Message: res.Message})
		scheduleDesktopRestartQuit()
	} else {
		desktopUpdater.finish(UpdateProgress{Phase: "idle", Mode: res.Mode, Message: res.Message})
	}
	return res, nil
}

type desktopSelfUpdater struct{}

func (desktopSelfUpdater) CanInstall() bool {
	return canSelfUpdatePlatform()
}

func (desktopSelfUpdater) StartInstall(downloadURL, assetName, checksumsURL string) error {
	if !desktopUpdater.tryBegin() {
		return appupdate.ErrUpdateInProgress
	}
	go func() {
		if _, err := runTrackedInstall(downloadURL, assetName, checksumsURL); err != nil {
			slog.Default().Warn("remote self-update failed", "error", err)
		}
	}()
	return nil
}

func (desktopSelfUpdater) Progress() appupdate.InstallProgress {
	p := desktopUpdater.snapshot()
	return appupdate.InstallProgress{
		Active:     p.Active,
		Phase:      p.Phase,
		Downloaded: p.Downloaded,
		Total:      p.Total,
		Percent:    p.Percent,
		Message:    p.Message,
		Mode:       p.Mode,
		Error:      p.Error,
	}
}

func scheduleDesktopRestartQuit() {
	go func() {
		time.Sleep(250 * time.Millisecond)
		if activeDesktop != nil {
			activeDesktop.close(slog.Default())
		}
		time.AfterFunc(4*time.Second, func() { os.Exit(0) })
		mygo.App.Quit()
	}()
}

func isAllowedUpdateHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "github.com" || strings.HasSuffix(h, ".githubusercontent.com")
}

func sanitizeUpdateAssetName(name string) (string, error) {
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

func newUpdateHTTPClient() *http.Client {
	return &http.Client{
		Timeout: 10 * time.Minute,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("下载重定向次数过多")
			}
			if req.URL == nil || req.URL.Scheme != "https" {
				return errors.New("拒绝非 HTTPS 下载重定向")
			}
			return nil
		},
	}
}

func downloadVerifiedUpdateFile(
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
	_ = os.Remove(partPath)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "La-Pluma/"+appversion.Current())
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("下载更新失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("下载更新失败 (HTTP %d)", resp.StatusCode)
	}

	out, err := os.OpenFile(partPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return fmt.Errorf("写入安装包失败: %w", err)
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
			pct = int(downloaded * 100 / total)
			if pct > 99 && downloaded < total {
				pct = 99
			}
			if pct > 100 {
				pct = 100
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
				_ = os.Remove(partPath)
				return fmt.Errorf("保存安装包失败: %w", werr)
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
			_ = os.Remove(partPath)
			return fmt.Errorf("下载安装包中断: %w", rerr)
		}
	}
	reportDownload(true)

	if err := out.Close(); err != nil {
		_ = os.Remove(partPath)
		return fmt.Errorf("关闭安装包失败: %w", err)
	}

	if csURL := strings.TrimSpace(checksumsURL); csURL != "" {
		if onProgress != nil {
			onProgress("verifying", downloaded, total, 100, "正在校验安装包完整性…")
		}
		if expected, err := fetchExpectedSHA256(client, csURL, safeName); err == nil && expected != "" {
			actual := hex.EncodeToString(hasher.Sum(nil))
			if !strings.EqualFold(actual, expected) {
				_ = os.Remove(partPath)
				return errors.New("安装包 SHA256 校验失败，已中止安装")
			}
		}
	}

	if err := os.Rename(partPath, targetPath); err != nil {
		_ = os.Remove(partPath)
		return fmt.Errorf("保存安装包失败: %w", err)
	}
	return nil
}

func (DesktopBridge) DownloadAndOpenUpdate(downloadURL, assetName, checksumsURL string) (string, error) {
	safeName, err := sanitizeUpdateAssetName(assetName)
	if err != nil {
		return "", err
	}
	downloadsDir, err := mygo.App.Path(mygo.PathDownloads)
	if err != nil || strings.TrimSpace(downloadsDir) == "" {
		home, herr := os.UserHomeDir()
		if herr != nil {
			return "", fmt.Errorf("无法定位下载目录: %w", herr)
		}
		downloadsDir = filepath.Join(home, "Downloads")
	}
	targetPath := filepath.Join(downloadsDir, safeName)
	client := newUpdateHTTPClient()
	if err := downloadVerifiedUpdateFile(context.Background(), client, downloadURL, safeName, checksumsURL, targetPath, nil); err != nil {
		return "", err
	}
	if err := mygo.Shell.OpenPath(targetPath); err != nil {
		return targetPath, fmt.Errorf("已下载至 %s，但自动打开失败: %w", targetPath, err)
	}
	return targetPath, nil
}

func fetchExpectedSHA256(client *http.Client, rawURL, assetName string) (string, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "https" || !isAllowedUpdateHost(u.Hostname()) {
		return "", errors.New("invalid checksums url")
	}
	req, err := http.NewRequest(http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "La-Pluma/"+appversion.Current())
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if resp != nil {
			_ = resp.Body.Close()
		}
		return "", errors.New("fetch checksums failed")
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(string(data), "\n") {
		fields := strings.Fields(strings.TrimSpace(line))
		if len(fields) >= 2 && filepath.Base(fields[1]) == assetName {
			return fields[0], nil
		}
	}
	return "", nil
}
