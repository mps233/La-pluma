package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/glass"
	"github.com/egoist/mygo/ui"

	"github.com/mps233/la-pluma/go/internal/app"
	configapp "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/transport/bootstrap"
	"github.com/mps233/la-pluma/go/internal/transport/httpapi"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	appversion "github.com/mps233/la-pluma/go/internal/util/version"
)

const (
	desktopPort             = 32123
	desktopSettingsFileName = "desktop-settings.json"
)

var activeDesktop *desktopRuntime

func desktopHost() string {
	if host := strings.TrimSpace(os.Getenv("LA_PLUMA_HOST")); host != "" {
		return host
	}
	return "127.0.0.1"
}

func main() {
	mygo.App.SetName("La Pluma")
	mygo.Bind(DesktopBridge{})
	if !mygo.App.RequestSingleInstanceLock() {
		os.Exit(0)
	}
	show := func() {
		if activeDesktop != nil {
			activeDesktop.showWindow()
		}
	}
	mygo.App.OnWindowAllClosed(func() {})
	mygo.App.OnSecondInstance(func([]string, string) { show() })
	mygo.App.OnActivate(func(hasVisible bool) {
		if !hasVisible {
			show()
		}
	})
	mygo.App.OnDidBecomeActive(show)
	mygo.App.WhenReady(startDesktop)
	if err := mygo.App.Run(); err != nil {
		fmt.Fprintln(os.Stderr, "la pluma:", err)
		os.Exit(1)
	}
}

func abortStartup(logger *slog.Logger, msg string, err error) {
	logger.Error(msg, "error", err)
	mygo.App.Exit(1)
}

type rotatingFileWriter struct {
	path    string
	maxSize int64
	keep    int
	mu      sync.Mutex
	file    *os.File
	size    int64
}

func newRotatingFileWriter(path string, maxSize int64, keep int) (*rotatingFileWriter, error) {
	w := &rotatingFileWriter{path: path, maxSize: maxSize, keep: keep}
	return w, w.open()
}

func (w *rotatingFileWriter) open() error {
	f, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return err
	}
	w.file, w.size = f, info.Size()
	return nil
}

func (w *rotatingFileWriter) Write(data []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		if err := w.open(); err != nil {
			return 0, err
		}
	}
	if w.maxSize > 0 && w.size > 0 && w.size+int64(len(data)) > w.maxSize {
		_ = w.file.Close()
		w.file = nil
		if w.keep > 0 {
			for i := w.keep - 1; i >= 1; i-- {
				_ = os.Rename(fmt.Sprintf("%s.%d", w.path, i), fmt.Sprintf("%s.%d", w.path, i+1))
			}
			_ = os.Rename(w.path, w.path+".1")
		} else {
			_ = os.Remove(w.path)
		}
		w.size = 0
		_ = w.open()
	}
	n, err := w.file.Write(data)
	w.size += int64(n)
	return n, err
}

func (w *rotatingFileWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	err := w.file.Close()
	w.file = nil
	return err
}

type desktopRuntime struct {
	app       *app.App
	server    *http.Server
	listener  net.Listener
	baseURL   string
	closeOnce sync.Once
	window    *mygo.Window
	tray      *mygo.Tray
	panel     *mygo.Window
}

func startDesktop() {
	if bundled := appversion.Normalize(mygo.App.Version()); bundled != "" {
		appversion.Version = bundled
	}
	applySavedMAAExecutable()
	resolveDesktopMAA()
	logOutput := io.Writer(os.Stderr)
	if logsDir, err := mygo.App.Path(mygo.PathLogs); err == nil {
		if w, err := newRotatingFileWriter(filepath.Join(logsDir, "la-pluma.log"), 10<<20, 3); err == nil {
			logOutput = io.MultiWriter(os.Stderr, w)
		}
	}
	logger := slog.New(slog.NewTextHandler(logOutput, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	userData, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		abortStartup(logger, "user data path", err)
		return
	}
	cacheDir, err := mygo.App.Path(mygo.PathCache)
	if err != nil {
		abortStartup(logger, "cache path", err)
		return
	}
	resources, _ := mygo.App.Path(mygo.PathResources)
	seedDataDir(resources, filepath.Join(userData, "data"))

	clientDist := os.Getenv("LA_PLUMA_CLIENT_DIST")
	if clientDist == "" {
		for _, c := range []string{filepath.Join(resources, "client"), filepath.Join(resources, "dist"), filepath.Join("..", "client", "dist")} {
			if directoryExists(c) {
				clientDist = c
				break
			}
		}
	}
	clientDist = resolveClientDist(clientDist)
	if os.Getenv("LA_PLUMA_SCRCPY_SERVER_PATH") == "" {
		if cand := filepath.Join(resources, "scrcpy-server"); fileExists(cand) {
			_ = os.Setenv("LA_PLUMA_SCRCPY_SERVER_PATH", cand)
		}
	}

	token := strings.TrimSpace(os.Getenv("LA_PLUMA_TOKEN"))

	paths := config.DefaultPaths(".")
	paths.DataDir, paths.CacheDir, paths.ClientDist = filepath.Join(userData, "data"), cacheDir, clientDist
	host := desktopHost()
	cfg := config.Config{
		Host: host, Port: desktopPort, BasePath: "/", Token: token, LogBufferSize: 5000,
		MAACLIPath: strings.TrimSpace(os.Getenv("MAA_CLI_PATH")), Tuning: config.LoadTuning(os.Getenv), Paths: paths,
	}
	application, err := app.New(cfg, logger)
	if err != nil {
		abortStartup(logger, "app", err)
		return
	}
	application.ResumeInterruptedFlows(context.Background(), logger)
	opts := bootstrap.ServerOptions(application, logger)
	handler := httpapi.New(cfg, logger, opts...).Handler()

	listener, err := net.Listen("tcp", fmt.Sprintf("%s:%d", host, desktopPort))
	if err != nil {
		_ = application.Close(context.Background())
		abortStartup(logger, "listen", fmt.Errorf("port %d: %w", desktopPort, err))
		return
	}
	rt := &desktopRuntime{
		app: application, listener: listener,
		baseURL: fmt.Sprintf("http://127.0.0.1:%d/", desktopPort),
		server:  &http.Server{Handler: handler, ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 120 * time.Second},
	}
	go func() {
		logger.Info("desktop server", "bind", listener.Addr().String(), "url", rt.baseURL, "data_dir", cfg.Paths.DataDir)
		if err := rt.server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("desktop server", "error", err)
		}
	}()
	_ = mygo.DefaultSession().ClearData(mygo.SiteDataServiceWorkers | mygo.SiteDataCaches)
	activeDesktop = rt
	rt.showWindow()
	rt.setupTray(logger)
	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) { rt.close(logger) })
}

func (r *desktopRuntime) setupTray(logger *slog.Logger) {
	tray, err := mygo.NewTray(mygo.TrayOptions{Icon: trayIcon(), IconIsTemplate: runtime.GOOS == "darwin", ToolTip: "La Pluma"})
	if err != nil {
		logger.Warn("tray", "error", err)
		return
	}
	r.tray = tray
	tray.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		{Label: "状态面板", Click: func(*mygo.MenuItem, *mygo.Window) { r.togglePanel() }},
		{Label: "显示主窗口", Click: func(*mygo.MenuItem, *mygo.Window) { r.showWindow() }},
		mygo.Separator(),
		{Label: "退出 La Pluma", Click: func(*mygo.MenuItem, *mygo.Window) { r.close(logger); mygo.App.Quit() }},
	}))
	if runtime.GOOS != "linux" {
		tray.OnClick(func() { r.togglePanel() })
	}
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) { tray.Destroy() })
}

func (r *desktopRuntime) close(logger *slog.Logger) {
	r.closeOnce.Do(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		if r.app != nil {
			if err := r.app.Close(ctx); err != nil {
				logger.Warn("app close", "error", err)
			}
		}
		if r.server != nil {
			_ = r.server.Shutdown(ctx)
		}
		if r.listener != nil {
			_ = r.listener.Close()
		}
	})
}

func preloadScript() string {
	return "try {\n  localStorage.removeItem('laPlumaToken');\n  window.__LA_PLUMA_DESKTOP__ = true;\n} catch (error) {}"
}

func fileExists(path string) bool      { info, err := os.Stat(path); return err == nil && !info.IsDir() }
func directoryExists(path string) bool { info, err := os.Stat(path); return err == nil && info.IsDir() }

func resolveClientDist(candidate string) string {
	if candidate == "" {
		return ""
	}
	if abs, err := filepath.Abs(candidate); err == nil {
		return abs
	}
	return candidate
}

func trayIcon() []byte {
	img := image.NewNRGBA(image.Rect(0, 0, 32, 32))
	ink := color.NRGBA{R: 232, G: 237, B: 244, A: 255}
	if runtime.GOOS != "darwin" {
		ink = color.NRGBA{R: 79, G: 124, B: 255, A: 255}
	}
	for y := 0; y < 32; y++ {
		for x := 0; x < 32; x++ {
			dx, dy := float64(x)-15.5, float64(y)-15.5
			d := dx*dx + dy*dy
			if (d < 169 && d > 100) || (d < 81 && d > 36) || (d < 16 && d > 4) {
				img.Set(x, y, ink)
			}
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

type DesktopBridge struct{}

func (DesktopBridge) ChooseExecutable(kind string) (string, error) {
	titles := map[string]string{"adb": "选择 ADB 可执行文件", "maa": "选择 MAA CLI 可执行文件"}
	title := titles[kind]
	if title == "" {
		title = "选择可执行文件"
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: title, Filters: []mygo.FileFilter{{Name: "可执行文件", Extensions: []string{"*"}}}})
	if err != nil || len(paths) == 0 {
		return "", err
	}
	return paths[0], nil
}

func (DesktopBridge) SetExecutable(kind, path string) error {
	path = strings.TrimSpace(path)
	if path == "" || !fileExists(path) {
		return errors.New("可执行文件路径不存在")
	}
	if activeDesktop == nil || activeDesktop.app == nil {
		return errors.New("桌面服务尚未就绪")
	}
	switch kind {
	case "maa":
		s := loadDesktopSettings()
		s.MAAExecutable = path
		if err := saveDesktopSettings(s); err != nil {
			return err
		}
		activeDesktop.app.MAA.SetPath(path)
		if activeDesktop.app.Updates != nil {
			activeDesktop.app.Updates.SetMAACLIPath(path)
		}
		_ = os.Setenv("MAA_CLI_PATH", path)
		return nil
	case "adb":
		profile, err := activeDesktop.app.Profiles.Load(configapp.DefaultProfileName)
		if err != nil {
			return err
		}
		merged := activeDesktop.app.Profiles.MergeConnection(profile, map[string]any{"adb_path": path})
		if merged == nil {
			return errors.New("无法更新连接配置")
		}
		if err := activeDesktop.app.Profiles.Save(configapp.DefaultProfileName, merged); err != nil {
			return err
		}
		addr, _ := profile["address"].(string)
		activeDesktop.app.WebRTC.SetConnection(path, addr)
		return nil
	default:
		return errors.New("不支持的可执行文件类型")
	}
}

func openAppPath(kind mygo.PathName) error {
	p, err := mygo.App.Path(kind)
	if err != nil {
		return err
	}
	return mygo.Shell.OpenPath(p)
}

func (DesktopBridge) OpenDataDir() error         { return openAppPath(mygo.PathUserData) }
func (DesktopBridge) OpenLogs() error            { return openAppPath(mygo.PathLogs) }
func (DesktopBridge) GetAutostart() bool         { return mygo.App.OpenAtLogin() }
func (DesktopBridge) SetAutostart(en bool) error { return mygo.App.SetOpenAtLogin(en) }
func (DesktopBridge) Notify(title, body string) error {
	return mygo.NewNotification(mygo.NotificationOptions{ID: "la-pluma-" + title, Title: title, Body: body}).Show()
}

func (DesktopBridge) AppInfo() map[string]any {
	userData, _ := mygo.App.Path(mygo.PathUserData)
	ver := appversion.Normalize(mygo.App.Version())
	if ver == "" {
		ver = appversion.Current()
	}
	return map[string]any{"name": "La Pluma", "version": ver, "platform": runtime.GOOS, "userData": userData}
}

func (DesktopBridge) OpenExternal(rawURL string) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return errors.New("无效的外部链接")
	}
	return mygo.Shell.OpenExternal(u.String())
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

func (DesktopBridge) DownloadAndOpenUpdate(downloadURL, assetName, checksumsURL string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(downloadURL))
	if err != nil || u.Scheme != "https" || !isAllowedUpdateHost(u.Hostname()) {
		return "", errors.New("仅允许从 GitHub Releases 下载更新")
	}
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
	if err := os.MkdirAll(downloadsDir, 0o755); err != nil {
		return "", fmt.Errorf("创建下载目录失败: %w", err)
	}
	targetPath := filepath.Join(downloadsDir, safeName)
	partPath := targetPath + ".part"

	client := &http.Client{Timeout: 5 * time.Minute}
	req, err := http.NewRequest(http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "La-Pluma/"+appversion.Current())
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("下载更新失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("下载更新失败 (HTTP %d)", resp.StatusCode)
	}

	out, err := os.OpenFile(partPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return "", fmt.Errorf("写入安装包失败: %w", err)
	}
	hasher := sha256.New()
	if _, err := io.Copy(io.MultiWriter(out, hasher), resp.Body); err != nil {
		_ = out.Close()
		_ = os.Remove(partPath)
		return "", fmt.Errorf("保存安装包失败: %w", err)
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(partPath)
		return "", fmt.Errorf("关闭安装包失败: %w", err)
	}

	if csURL := strings.TrimSpace(checksumsURL); csURL != "" {
		if expected, err := fetchExpectedSHA256(client, csURL, safeName); err == nil && expected != "" {
			actual := hex.EncodeToString(hasher.Sum(nil))
			if !strings.EqualFold(actual, expected) {
				_ = os.Remove(partPath)
				return "", errors.New("安装包 SHA256 校验失败，已中止安装")
			}
		}
	}

	if err := os.Rename(partPath, targetPath); err != nil {
		_ = os.Remove(partPath)
		return "", fmt.Errorf("保存安装包失败: %w", err)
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

func seedDataDir(resources, dataDir string) {
	seedDir := filepath.Join(resources, "seed")
	entries, err := os.ReadDir(seedDir)
	if err != nil {
		return
	}
	_ = os.MkdirAll(dataDir, 0o700)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		src := filepath.Join(seedDir, e.Name())
		dst := filepath.Join(dataDir, e.Name())
		if _, err := os.Stat(dst); err == nil {
			if !seedFileHasNewerVersion(src, dst) {
				continue
			}
		}
		if data, err := os.ReadFile(src); err == nil {
			_ = jsonstore.WriteRaw(dst, data)
		}
	}
}

func seedFileHasNewerVersion(src, dst string) bool {
	readVersion := func(path string) string {
		raw, err := jsonstore.Read(path, nil)
		if err != nil {
			return ""
		}
		rec, _ := raw.(map[string]any)
		meta, _ := rec["metadata"].(map[string]any)
		ver, _ := meta["version"].(string)
		return strings.TrimSpace(ver)
	}
	srcVer, dstVer := readVersion(src), readVersion(dst)
	return srcVer != "" && srcVer != dstVer && compareSemverLike(srcVer, dstVer) > 0
}

func compareSemverLike(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	n := max(len(pa), len(pb))
	for i := range n {
		var va, vb int
		if i < len(pa) {
			va, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			vb, _ = strconv.Atoi(pb[i])
		}
		if va != vb {
			if va > vb {
				return 1
			}
			return -1
		}
	}
	return 0
}

func (r *desktopRuntime) showWindow() {
	if r.window != nil {
		r.window.Show()
		r.window.Focus()
		return
	}
	style := mygo.TitleBarDefault
	var tlPos *mygo.Point
	if runtime.GOOS == "darwin" {
		style, tlPos = mygo.TitleBarHiddenInset, &mygo.Point{X: 22, Y: 22}
	}
	win := mygo.NewWindow(mygo.WindowOptions{
		Title: "La Pluma", URL: fmt.Sprintf("%s?desktop=%d", r.baseURL, time.Now().UnixMilli()),
		Width: 1180, Height: 800, MinWidth: 980, MinHeight: 680, BackgroundColor: "#101318", StateKey: "main",
		TitleBarStyle: style, TrafficLightPosition: tlPos,
		Page: mygo.PageOptions{
			TrustedOrigins: []string{r.baseURL[:len(r.baseURL)-1]}, BackgroundThrottling: mygo.ThrottlingOff,
			Autoplay: mygo.AutoplayAllow, PreloadScript: preloadScript(),
		},
	})
	if runtime.GOOS == "darwin" {
		roundWindowCorners(win, 28)
	}
	win.OnClosed(func() {
		if r.window == win {
			r.window = nil
		}
	})
	r.window = win
}

func (r *desktopRuntime) stopAllTasks(ctx context.Context) {
	if r.app == nil {
		return
	}
	r.app.Scheduler.Stop(ctx)
	if _, err := r.app.Mastery.StopCampaign(ctx); err != nil {
		slog.Default().Warn("stop mastery campaign", "error", err)
	}
	if err := r.app.MAAService.Stop(ctx); err != nil {
		slog.Default().Warn("stop MAA task", "error", err)
	}
}

type desktopSettings struct {
	MAAExecutable string `json:"maaExecutable,omitempty"`
	AccessToken   string `json:"accessToken,omitempty"`
}

func desktopSettingsPath() (string, error) {
	d, err := mygo.App.Path(mygo.PathUserData)
	return filepath.Join(d, desktopSettingsFileName), err
}

func loadDesktopSettings() desktopSettings {
	p, err := desktopSettingsPath()
	if err != nil {
		return desktopSettings{}
	}
	data, err := os.ReadFile(p)
	if err != nil {
		return desktopSettings{}
	}
	var s desktopSettings
	_ = json.Unmarshal(data, &s)
	return s
}

func saveDesktopSettings(s desktopSettings) error {
	p, err := desktopSettingsPath()
	if err != nil {
		return err
	}
	return jsonstore.Write(p, s, true)
}

func applySavedMAAExecutable() {
	if strings.TrimSpace(os.Getenv("MAA_CLI_PATH")) != "" {
		return
	}
	if p := strings.TrimSpace(loadDesktopSettings().MAAExecutable); p != "" && fileExists(p) {
		_ = os.Setenv("MAA_CLI_PATH", p)
	}
}

func resolveDesktopMAA() {
	if strings.TrimSpace(os.Getenv("MAA_CLI_PATH")) != "" {
		return
	}
	if p, err := exec.LookPath("maa"); err == nil && p != "" {
		_ = os.Setenv("MAA_CLI_PATH", p)
		return
	}
	home, _ := os.UserHomeDir()
	cands := []string{"/usr/local/bin/maa", "/usr/bin/maa", filepath.Join(home, ".local", "bin", "maa")}
	if runtime.GOOS == "darwin" {
		cands = []string{"/opt/homebrew/bin/maa", "/usr/local/bin/maa", filepath.Join(home, ".local", "bin", "maa")}
	} else if runtime.GOOS == "windows" {
		cands = []string{filepath.Join(home, ".local", "bin", "maa.exe"), filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "maa", "maa.exe")}
	}
	for _, c := range cands {
		if c != "" && fileExists(c) {
			_ = os.Setenv("MAA_CLI_PATH", c)
			return
		}
	}
}

func (r *desktopRuntime) togglePanel() {
	if r.panel != nil {
		r.panel.Close()
		return
	}
	r.panel = mygo.NewFlyout(mygo.FlyoutOptions{
		Tray: r.tray, Placement: mygo.PlacementBottom, Gap: 4, Width: 320, Height: 230,
		Focusable: true, Shadow: true, Popover: true, Content: ui.View(r.panelView),
	})
	r.panel.OnClosed(func() { r.panel = nil })
}

func (r *desktopRuntime) panelView(c *ui.Context) {
	theme := c.Theme()
	col := ui.Column(c).Fill().Padding(16).Gap(10)
	col.Radius(10).Material(glass.Glass{Tint: ui.RGBA(theme.Surface.R, theme.Surface.G, theme.Surface.B, 0.72)})
	col.Children(func() {
		ui.Text(c, "La Pluma").FontSize(17).Bold()
		status := "空闲"
		if task := r.app.TaskStatus(); task.IsRunning {
			status = "运行中"
			if task.TaskName != "" {
				status += "：" + task.TaskName
			}
		}
		ui.Textf(c, "状态：%s", status).FontSize(12).TextColor(theme.TextMuted)
		if run, ok := r.app.CurrentRun(); ok {
			ui.Textf(c, "当前 Run：%s", run.OperationID).FontSize(12).TextColor(theme.TextMuted)
		}
		if info := r.app.Execution.Status(); info.State != "" {
			ui.Textf(c, "MAA 租约：%s", info.State).FontSize(12).TextColor(theme.TextMuted)
		}
		ui.Row(c).Gap(8).Children(func() {
			ui.Button(c.Key("show"), "打开主窗口").OnClick(func() {
				r.showWindow()
				if r.panel != nil {
					r.panel.Close()
				}
			})
			ui.Button(c.Key("stop"), "停止任务").OnClick(func() {
				go func() {
					ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
					defer cancel()
					r.stopAllTasks(ctx)
				}()
			})
		})
		ui.Row(c).Gap(8).Children(func() {
			ui.Button(c.Key("logs"), "打开日志").OnClick(func() { _ = openAppPath(mygo.PathLogs) })
			ui.Button(c.Key("quit"), "退出").OnClick(func() { r.close(slog.Default()); mygo.App.Quit() })
		})
	})
}
