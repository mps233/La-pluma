package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/mps233/la-pluma/go/internal/app"
	configapp "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/desktophelper"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
	"github.com/mps233/la-pluma/go/internal/transport/bootstrap"
	"github.com/mps233/la-pluma/go/internal/transport/httpapi"
	appversion "github.com/mps233/la-pluma/go/internal/util/version"
)

const (
	desktopPort        = 32123
	webView2InstallURL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
)

var activeDesktop *desktopRuntime

func desktopHost() string {
	if host := strings.TrimSpace(os.Getenv("LA_PLUMA_HOST")); host != "" {
		return host
	}
	return "127.0.0.1"
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == maaworker.WorkerFlag {
		if err := maaworker.RunStdio(context.Background()); err != nil {
			fmt.Fprintln(os.Stderr, "maa-worker:", err)
			os.Exit(1)
		}
		return
	}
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
	mygo.App.WhenReady(startDesktop)
	if err := mygo.App.Run(); err != nil {
		fmt.Fprintln(os.Stderr, "la pluma:", err)
		showFatalStartupAlert("La Pluma 启动失败", formatStartupError("应用运行失败", err, ""))
		os.Exit(1)
	}
}

func formatStartupError(stage string, err error, logsDir string) string {
	var b strings.Builder
	b.WriteString("La Pluma 启动失败（")
	b.WriteString(stage)
	b.WriteString("）：\n")
	if err != nil {
		b.WriteString(err.Error())
	} else {
		b.WriteString("未知错误")
	}
	if strings.TrimSpace(logsDir) != "" {
		b.WriteString("\n\n日志目录：\n")
		b.WriteString(logsDir)
	}
	return b.String()
}

func abortStartup(logger *slog.Logger, msg string, err error) {
	logger.Error(msg, "error", err)
	logsDir, _ := mygo.App.Path(mygo.PathLogs)
	showFatalStartupAlert("La Pluma 启动失败", formatStartupError(msg, err, logsDir))
	mygo.App.Exit(1)
}

type desktopRuntime struct {
	app                *app.App
	server             *http.Server
	listener           net.Listener
	baseURL            string
	closeOnce          sync.Once
	window             *mygo.Window
	tray               *mygo.Tray
	panel              *mygo.Window
	brandIcon          *ui.Bitmap
	doctorAvatarID     string
	doctorAvatar       *ui.Bitmap
	panelState         trayPanelUIState
	panelSyncing       atomic.Bool
	stopTrayLoop       chan struct{}
	webViewUnavailable atomic.Bool
	webViewPromptOnce  sync.Once
}

func startDesktop() {
	if bundled := appversion.Normalize(mygo.App.Version()); bundled != "" {
		appversion.Version = bundled
	}
	logOutput := io.Writer(os.Stderr)
	if logsDir, err := mygo.App.Path(mygo.PathLogs); err == nil {
		if w, err := desktophelper.NewRotatingFileWriter(filepath.Join(logsDir, "la-pluma.log"), 10<<20, 3); err == nil {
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
	desktophelper.SeedDataDir(resources, filepath.Join(userData, "data"))

	clientDist := desktophelper.ResolveClientDist(resources, os.Getenv("LA_PLUMA_CLIENT_DIST"))
	if os.Getenv("LA_PLUMA_SCRCPY_SERVER_PATH") == "" {
		if cand := desktophelper.ResolveBundledScrcpyServer(resources); cand != "" {
			_ = os.Setenv("LA_PLUMA_SCRCPY_SERVER_PATH", cand)
		}
	}
	if os.Getenv("LA_PLUMA_BUNDLED_ADB_PATH") == "" {
		if cand := desktophelper.ResolveBundledADB(resources); cand != "" {
			_ = os.Setenv("LA_PLUMA_BUNDLED_ADB_PATH", cand)
		}
	}

	token := strings.TrimSpace(os.Getenv("LA_PLUMA_TOKEN"))

	paths := config.DefaultPaths(".")
	paths.DataDir, paths.CacheDir, paths.ClientDist = filepath.Join(userData, "data"), cacheDir, clientDist
	host := desktopHost()
	cfg := config.Config{
		Host: host, Port: desktopPort, BasePath: "/", Token: token, LogBufferSize: 5000,
		Tuning: config.LoadTuning(os.Getenv), Paths: paths,
	}
	application, err := app.New(cfg, logger)
	if err != nil {
		abortStartup(logger, "app", err)
		return
	}
	if application.AppUpdate != nil {
		application.AppUpdate.SetSelfUpdater(desktopUpdater())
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
	activeDesktop = rt
	rt.setupTray(logger)
	rt.showWindow()
	if !rt.webViewUnavailable.Load() {
		go func() {
			_ = mygo.DefaultSession().ClearData(mygo.SiteDataServiceWorkers | mygo.SiteDataCaches)
		}()
	}
	if application.Updates != nil && strings.TrimSpace(resources) != "" {
		go func() {
			if installed, err := application.Updates.EnsureBundledCore(context.Background(), resources); err != nil {
				logger.Warn("seed bundled maa core", "error", err)
			} else if installed {
				logger.Info("bundled maa core installed", "resources", resources)
			}
		}()
	}
	if missing := desktophelper.MissingSeedFiles(cfg.Paths.DataDir); len(missing) > 0 && application.Training != nil {
		go func(files []string) {
			logger.Info("bootstrapping missing static gamedata", "missing", files)
			seedCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			defer cancel()
			if _, err := application.Training.FetchOperatorMaterials(seedCtx); err != nil {
				logger.Warn("bootstrap missing gamedata failed", "error", err)
			} else {
				logger.Info("bootstrapped missing static gamedata", "count", len(files))
			}
		}(missing)
	}
	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) { rt.close(logger) })
}

func (r *desktopRuntime) setupTray(logger *slog.Logger) {
	tray, err := mygo.NewTray(mygo.TrayOptions{
		Icon:           buildTrayIconPNG(),
		IconIsTemplate: runtime.GOOS == "darwin",
		ToolTip:        formatTrayTooltip(collectTraySnapshot(r.app, time.Now(), 7)),
	})
	if err != nil {
		logger.Warn("tray", "error", err)
		return
	}
	r.tray = tray

	contextMenu := mygo.NewMenu([]*mygo.MenuItem{
		{Label: "状态面板", Click: func(*mygo.MenuItem, *mygo.Window) { r.togglePanel() }},
		{Label: "打开主窗口", Click: func(*mygo.MenuItem, *mygo.Window) { r.showWindow() }},
		mygo.Separator(),
		{Label: "打开日志目录", Click: func(*mygo.MenuItem, *mygo.Window) { _ = openAppPath(mygo.PathLogs) }},
		{Label: "打开数据目录", Click: func(*mygo.MenuItem, *mygo.Window) { _ = openAppPath(mygo.PathUserData) }},
		mygo.Separator(),
		{Label: "退出 La Pluma", Click: func(*mygo.MenuItem, *mygo.Window) { r.close(logger); mygo.App.Quit() }},
	})

	if runtime.GOOS == "linux" {
		tray.SetMenu(contextMenu)
	} else {
		// Keep menu unset so left-click opens the rich status popover directly,
		// while right-click / Control-click shows the quick context menu.
		tray.OnClick(func() { r.togglePanel() })
		tray.OnRightClick(func() {
			r.closePanel()
			contextMenu.Popup(nil)
		})
	}

	r.stopTrayLoop = make(chan struct{})
	go func(stop <-chan struct{}) {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case now := <-ticker.C:
				if r.tray != nil {
					r.tray.SetToolTip(formatTrayTooltip(collectTraySnapshot(r.app, now, 7)))
				}
			}
		}
	}(r.stopTrayLoop)

	mygo.App.OnWillQuit(func(*mygo.QuitEvent) {
		if r.stopTrayLoop != nil {
			close(r.stopTrayLoop)
			r.stopTrayLoop = nil
		}
		tray.Destroy()
	})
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
	return fmt.Sprintf("try {\n  localStorage.removeItem('laPlumaToken');\n  window.__LA_PLUMA_DESKTOP__ = true;\n  window.__LA_PLUMA_PLATFORM__ = %q;\n} catch (error) {}", runtime.GOOS)
}

func fileExists(path string) bool { info, err := os.Stat(path); return err == nil && !info.IsDir() }

type DesktopBridge struct{}

func (DesktopBridge) ChooseExecutable(kind string) (string, error) {
	titles := map[string]string{"adb": "选择 ADB 可执行文件"}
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

func resolveWindowThemeSource(mode string) mygo.ThemeSource {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "light":
		return mygo.ThemeLight
	case "dark":
		return mygo.ThemeDark
	default:
		return mygo.ThemeSystem
	}
}

func (DesktopBridge) SetWindowTheme(mode string) bool {
	src := resolveWindowThemeSource(mode)
	mygo.Theme.SetSource(src)
	if activeDesktop != nil && activeDesktop.window != nil {
		activeDesktop.window.SetWindowButtonsTheme(src)
	}
	return mygo.Theme.IsDark()
}

func (DesktopBridge) OpenExternal(rawURL string) error {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return errors.New("无效的外部链接")
	}
	return mygo.Shell.OpenExternal(u.String())
}

func createWindowSafely(factory func() *mygo.Window) (win *mygo.Window, err error) {
	defer func() {
		if rec := recover(); rec != nil {
			win = nil
			err = fmt.Errorf("%v", rec)
		}
	}()
	return factory(), nil
}

func (r *desktopRuntime) handleWebViewUnavailable(reason string) {
	r.webViewUnavailable.Store(true)
	slog.Default().Warn("system webview unavailable; falling back to browser mode", "url", r.baseURL, "reason", reason)
	prompted := false
	r.webViewPromptOnce.Do(func() {
		prompted = true
		go r.promptWebViewUnavailable(reason)
	})
	if !prompted {
		_ = mygo.Shell.OpenExternal(r.baseURL)
	}
}

func (r *desktopRuntime) promptWebViewUnavailable(reason string) {
	detail := fmt.Sprintf("本地服务已在 %s 启动，但当前系统缺少或损坏了 Microsoft Edge WebView2 运行时，无法打开内置桌面窗口。\n\n你可以直接用系统浏览器打开使用，或先安装/修复 WebView2 运行时后重启 La Pluma。", r.baseURL)
	if strings.TrimSpace(reason) != "" {
		detail += "\n\n详细信息：\n" + strings.TrimSpace(reason)
	}
	res, err := mygo.Dialog.Message(mygo.MessageOptions{
		Type:          mygo.MessageWarning,
		Title:         "La Pluma",
		Message:       "未检测到可用的 WebView2 运行时",
		Detail:        detail,
		Buttons:       []string{"用浏览器打开", "下载 WebView2", "仅后台运行"},
		DefaultButton: 0,
		CancelButton:  2,
	})
	if err != nil {
		showFatalStartupAlert("La Pluma - 缺少 WebView2 运行时", detail)
		_ = mygo.Shell.OpenExternal(r.baseURL)
		return
	}
	switch res.Button {
	case 0:
		_ = mygo.Shell.OpenExternal(r.baseURL)
	case 1:
		_ = mygo.Shell.OpenExternal(webView2InstallURL)
	}
}

func (r *desktopRuntime) showWindow() {
	if r.webViewUnavailable.Load() {
		_ = mygo.Shell.OpenExternal(r.baseURL)
		return
	}
	if r.window != nil {
		r.window.Show()
		r.window.Focus()
		return
	}
	if !mygo.WebViewAvailable() {
		r.handleWebViewUnavailable("未检测到已安装的 Microsoft Edge WebView2 Runtime（或注册表指向的运行时目录缺失/损坏）")
		return
	}
	style := mygo.TitleBarDefault
	titleBarHeight := 0
	var tlPos *mygo.Point
	switch runtime.GOOS {
	case "darwin":
		style, tlPos = mygo.TitleBarHiddenInset, &mygo.Point{X: 22, Y: 22}
	case "windows":
		style, titleBarHeight = mygo.TitleBarHidden, 56
		mygo.Theme.SetSource(mygo.ThemeDark)
	}
	win, err := createWindowSafely(func() *mygo.Window {
		return mygo.NewWindow(mygo.WindowOptions{
			Title: "La Pluma", URL: fmt.Sprintf("%s?desktop=%d", r.baseURL, time.Now().UnixMilli()),
			Width: 1180, Height: 800, MinWidth: 980, MinHeight: 680, BackgroundColor: "#101318", StateKey: "main",
			TitleBarStyle: style, TitleBarHeight: titleBarHeight, TrafficLightPosition: tlPos,
			Page: mygo.PageOptions{
				TrustedOrigins: []string{r.baseURL[:len(r.baseURL)-1]}, BackgroundThrottling: mygo.ThrottlingOff,
				Autoplay: mygo.AutoplayAllow, HighRefreshRate: true, PreloadScript: preloadScript(),
			},
		})
	})
	if err != nil || win == nil {
		reason := "创建桌面窗口失败"
		if err != nil {
			reason = err.Error()
		}
		r.handleWebViewUnavailable(reason)
		return
	}
	if runtime.GOOS == "windows" {
		win.SetWindowButtonsTheme(mygo.ThemeDark)
	}
	if runtime.GOOS == "darwin" {
		roundWindowCorners(win, 28)
	}
	if page := win.Page(); page != nil {
		page.OnRenderProcessGone(func(reason string) {
			slog.Default().Error("webview render process gone", "reason", reason)
			if reason == "crashed" || reason == "unresponsive" {
				go func() {
					time.Sleep(500 * time.Millisecond)
					if r.window == win {
						if p := win.Page(); p != nil {
							p.LoadURL(fmt.Sprintf("%s?desktop=%d", r.baseURL, time.Now().UnixMilli()))
						}
					}
				}()
			}
		})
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
