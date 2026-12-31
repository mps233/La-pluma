package main

import (
	"context"
	"errors"
	"flag"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/mps233/la-pluma/go/internal/app"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/desktophelper"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaupdate"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
	"github.com/mps233/la-pluma/go/internal/transport/bootstrap"
	"github.com/mps233/la-pluma/go/internal/transport/httpapi"
	appversion "github.com/mps233/la-pluma/go/internal/util/version"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == maaworker.WorkerFlag {
		if err := maaworker.RunStdio(context.Background()); err != nil {
			os.Exit(1)
		}
		return
	}

	if len(os.Args) > 1 && os.Args[1] == "--install-core" {
		runInstallCore()
		return
	}

	fs := flag.NewFlagSet("la-pluma-server", flag.ContinueOnError)
	desktopMode := fs.Bool("desktop", strings.TrimSpace(os.Getenv("LA_PLUMA_DESKTOP_HELPER")) == "1", "run as embedded desktop helper")
	parentPID := fs.Int("parent-pid", 0, "parent desktop app PID to monitor")
	appBundle := fs.String("app-bundle", strings.TrimSpace(os.Getenv("LA_PLUMA_APP_BUNDLE")), "path to parent .app bundle")
	resourcesDir := fs.String("resources-dir", strings.TrimSpace(os.Getenv("LA_PLUMA_RESOURCES_DIR")), "path to bundled Resources directory")
	dataDir := fs.String("data-dir", "", "override data directory")
	cacheDir := fs.String("cache-dir", "", "override cache directory")
	logsDir := fs.String("logs-dir", "", "override logs directory")
	versionFlag := fs.String("version", "", "bundled app version")
	hostFlag := fs.String("host", "", "bind host override")
	portFlag := fs.Int("port", 0, "bind port override")
	_ = fs.Parse(os.Args[1:])

	if *desktopMode {
		runDesktopHelper(desktophelper.Options{
			ParentPID:    *parentPID,
			AppBundle:    *appBundle,
			ResourcesDir: *resourcesDir,
			DataDir:      *dataDir,
			CacheDir:     *cacheDir,
			LogsDir:      *logsDir,
			Version:      *versionFlag,
			Host:         *hostFlag,
			Port:         *portFlag,
		})
		return
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	cfg, err := config.LoadProcess()
	if err != nil {
		logger.Error("config", "error", err)
		os.Exit(1)
	}
	if cfg.Paths.ClientDist != "" {
		if _, statErr := os.Stat(cfg.Paths.ClientDist); statErr != nil {
			logger.Warn("client dist missing; SPA will return 404", "path", cfg.Paths.ClientDist)
		}
	}

	serve(cfg, logger, nil, 0)
}

func runInstallCore() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	cfg, err := config.LoadProcess()
	if err != nil {
		logger.Error("config", "error", err)
		os.Exit(1)
	}
	if _, err := maacore.FindLibrary(cfg.Paths.MaaCoreDir()); err == nil {
		logger.Info("MaaCore already installed", "core_dir", cfg.Paths.MaaCoreDir())
		return
	}
	logger.Info("installing MaaCore and resources", "core_dir", cfg.Paths.MaaCoreDir())
	inst := maaupdate.NewInstaller(nil)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	res, err := inst.InstallOrUpdateCore(ctx, maaupdate.CoreUpdateOptions{
		CoreDir:     cfg.Paths.MaaCoreDir(),
		ResourceDir: cfg.Paths.MaaResourceDir(),
		CacheDir:    cfg.Paths.CacheDir,
		Channel:     "stable",
	})
	if err != nil {
		logger.Error("MaaCore install failed", "error", err)
		os.Exit(1)
	}
	logger.Info("MaaCore installed", "version", res.Version, "asset", res.Asset)
}

func runDesktopHelper(opts desktophelper.Options) {
	if normalized := appversion.Normalize(opts.Version); normalized != "" {
		appversion.Version = normalized
	}

	defaultData, defaultCache, defaultLogs, dirErr := desktophelper.DefaultMacDirs()
	if strings.TrimSpace(opts.DataDir) == "" {
		opts.DataDir = defaultData
	}
	if strings.TrimSpace(opts.CacheDir) == "" {
		opts.CacheDir = defaultCache
	}
	if strings.TrimSpace(opts.LogsDir) == "" {
		opts.LogsDir = defaultLogs
	}

	logOutput := io.Writer(os.Stderr)
	var logWriter *desktophelper.RotatingFileWriter
	if strings.TrimSpace(opts.LogsDir) != "" {
		if w, err := desktophelper.NewRotatingFileWriter(filepath.Join(opts.LogsDir, "la-pluma.log"), 10<<20, 3); err == nil {
			logWriter = w
			logOutput = io.MultiWriter(os.Stderr, w)
			defer logWriter.Close()
		}
	}
	logger := slog.New(slog.NewTextHandler(logOutput, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	if dirErr != nil && (opts.DataDir == "" || opts.CacheDir == "") {
		logger.Error("resolve macOS directories", "error", dirErr)
		os.Exit(1)
	}

	desktophelper.SeedDataDir(opts.ResourcesDir, opts.DataDir)
	if strings.TrimSpace(os.Getenv("LA_PLUMA_SCRCPY_SERVER_PATH")) == "" {
		if bundled := desktophelper.ResolveBundledScrcpyServer(opts.ResourcesDir); bundled != "" {
			_ = os.Setenv("LA_PLUMA_SCRCPY_SERVER_PATH", bundled)
		}
	}
	if strings.TrimSpace(os.Getenv("LA_PLUMA_BUNDLED_ADB_PATH")) == "" {
		if bundled := desktophelper.ResolveBundledADB(opts.ResourcesDir); bundled != "" {
			_ = os.Setenv("LA_PLUMA_BUNDLED_ADB_PATH", bundled)
		}
	}
	clientDist := desktophelper.ResolveClientDist(opts.ResourcesDir, os.Getenv("LA_PLUMA_CLIENT_DIST"))

	host := strings.TrimSpace(opts.Host)
	if host == "" {
		host = strings.TrimSpace(os.Getenv("LA_PLUMA_HOST"))
	}
	if host == "" {
		host = "127.0.0.1"
	}
	port := opts.Port
	if port <= 0 {
		if envPort, err := strconv.Atoi(strings.TrimSpace(os.Getenv("LA_PLUMA_PORT"))); err == nil && envPort > 0 {
			port = envPort
		} else {
			port = 32123
		}
	}

	paths := config.DefaultPaths(".")
	paths.DataDir = opts.DataDir
	paths.CacheDir = opts.CacheDir
	paths.ClientDist = clientDist

	cfg := config.Config{
		Host:          host,
		Port:          port,
		BasePath:      "/",
		Token:         strings.TrimSpace(os.Getenv("LA_PLUMA_TOKEN")),
		LogBufferSize: 5000,
		Tuning:        config.LoadTuning(os.Getenv),
		Paths:         paths,
	}

	serve(cfg, logger, &opts, opts.ParentPID)
}

func serve(cfg config.Config, logger *slog.Logger, desktopOpts *desktophelper.Options, parentPID int) {
	application, err := app.New(cfg, logger)
	if err != nil {
		logger.Error("app init", "error", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if desktopOpts != nil && application.AppUpdate != nil {
		updater := desktophelper.NewSelfUpdater(desktophelper.SelfUpdaterConfig{
			AppBundle: desktopOpts.AppBundle,
			ParentPID: desktopOpts.ParentPID,
			LogsDir:   desktopOpts.LogsDir,
			OnRequestRestart: func() {
				desktophelper.TerminateProcess(desktopOpts.ParentPID)
				stop()
			},
		})
		application.AppUpdate.SetSelfUpdater(updater)
	}

	application.ResumeInterruptedFlows(context.Background(), logger)
	server := httpapi.New(cfg, logger, bootstrap.ServerOptions(application, logger)...)
	addr := net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port))
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		_ = application.Close(context.Background())
		logger.Error("listen", "addr", addr, "error", err)
		os.Exit(1)
	}
	defer listener.Close()

	httpServer := &http.Server{
		Handler:           server.Handler(),
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	if parentPID > 1 {
		go desktophelper.WatchParentPID(ctx, parentPID, func() {
			logger.Info("parent desktop process exited; shutting down helper", "parent_pid", parentPID)
			stop()
		})
	}
	if missing := desktophelper.MissingSeedFiles(cfg.Paths.DataDir); len(missing) > 0 && application.Training != nil {
		go func(files []string) {
			logger.Info("bootstrapping missing static gamedata", "missing", files)
			seedCtx, cancel := context.WithTimeout(ctx, 3*time.Minute)
			defer cancel()
			if _, err := application.Training.FetchOperatorMaterials(seedCtx); err != nil {
				logger.Warn("bootstrap missing gamedata failed", "error", err)
			} else {
				logger.Info("bootstrapped missing static gamedata", "count", len(files))
			}
		}(missing)
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("la pluma go server", "addr", listener.Addr().String(), "base_path", cfg.BasePath, "data_dir", cfg.Paths.DataDir, "desktop", desktopOpts != nil)
		if cfg.TLSCertFile != "" {
			errCh <- httpServer.ServeTLS(listener, cfg.TLSCertFile, cfg.TLSKeyFile)
			return
		}
		errCh <- httpServer.Serve(listener)
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutdown requested")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("serve", "error", err)
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := application.Close(shutdownCtx); err != nil {
		logger.Error("app shutdown", "error", err)
	}
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		logger.Error("shutdown", "error", err)
		os.Exit(1)
	}
}
