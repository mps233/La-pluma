package config

import (
	"fmt"
	"math"
	"net"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	OperBoxFile          = "operbox.json"
	DepotFile            = "depot.json"
	UserConfigsDir       = "user-configs"
	DefaultTaskTimeout   = 30 * time.Minute
	minBattleOCRInterval = 2 * time.Second
	maxWebPConcurrency   = 16
)

type Getenv func(string) string

type Paths struct {
	DataDir, CacheDir, ClientDist                      string
	MaaDataDir, MaaConfigDir, MaaStateDir, MaaCacheDir string
}

func (p Paths) OperBoxPath() string            { return filepath.Join(p.DataDir, OperBoxFile) }
func (p Paths) DepotPath() string              { return filepath.Join(p.DataDir, DepotFile) }
func (p Paths) UserConfigDir() string          { return filepath.Join(p.DataDir, UserConfigsDir) }
func (p Paths) UserConfigPath(n string) string { return filepath.Join(p.UserConfigDir(), n) }

type Tuning struct {
	BattleOCRDisabled    bool
	BattleOCRInterval    time.Duration
	MasteryTick          time.Duration
	DropStatsTTL         time.Duration
	TaskTimeout          time.Duration
	TaskTimeoutSet       bool
	LongTaskTimeout      time.Duration
	LongTaskTimeoutSet   bool
	TimeZone             string
	AssetWebPDisabled    bool
	AssetWebPConcurrency int
	ScrcpyServerPath     string
	ScrcpyServerVersion  string
	WebRTCDeviceID       string
	ADBPath              string
	ADBAddress           string
	MAAClientType        string
	IsDocker             bool
	TurnDisabled         bool
	TurnPort             int
	TurnUsername         string
	TurnPassword         string
	TurnPublicIP         string
	UpdateRepo           string
}

type Config struct {
	Host, BasePath, Token, TLSCertFile, TLSKeyFile, MAACLIPath string
	Port, LogBufferSize                                        int
	Tuning                                                     Tuning
	Paths                                                      Paths
}

func DefaultTuning() Tuning {
	adbPath := "adb"
	if runtime.GOOS == "darwin" {
		adbPath = "/opt/homebrew/bin/adb"
	}
	return Tuning{
		BattleOCRInterval: 5 * time.Second, MasteryTick: 60 * time.Second, DropStatsTTL: 30 * time.Second,
		TaskTimeout: DefaultTaskTimeout, TaskTimeoutSet: true, LongTaskTimeout: 0, LongTaskTimeoutSet: true,
		TimeZone: "Asia/Shanghai", AssetWebPConcurrency: 4, ScrcpyServerVersion: "5.0.1",
		WebRTCDeviceID: "mumu-la-pluma", ADBPath: adbPath, ADBAddress: "127.0.0.1:16384",
		MAAClientType: "Official", TurnPort: 3478, TurnUsername: "la-pluma",
	}
}

func (t Tuning) ResolveTaskTimeout(longTask bool) time.Duration {
	if longTask {
		if t.LongTaskTimeout > 0 {
			return t.LongTaskTimeout
		}
		return 0
	}
	if t.TaskTimeoutSet {
		if t.TaskTimeout <= 0 {
			return 0
		}
		return t.TaskTimeout
	}
	if t.TaskTimeout > 0 {
		return t.TaskTimeout
	}
	return DefaultTaskTimeout
}

func LoadTuning(getenv Getenv) Tuning {
	t := DefaultTuning()
	if getenv == nil {
		return t
	}
	read := func(k string) string { return strings.TrimSpace(getenv(k)) }
	setStr := func(dst *string, k string) {
		if v := read(k); v != "" {
			*dst = v
		}
	}
	switch strings.ToLower(read("LA_PLUMA_BATTLE_OCR")) {
	case "0", "false", "off":
		t.BattleOCRDisabled = true
	}
	if v, err := strconv.Atoi(read("LA_PLUMA_BATTLE_OCR_INTERVAL_MS")); err == nil {
		t.BattleOCRInterval = min(max(time.Duration(v)*time.Millisecond, 2*time.Second), 60*time.Second)
	}
	if v, err := strconv.ParseFloat(read("LA_PLUMA_MASTERY_TICK_MS"), 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 1000 {
		t.MasteryTick = time.Duration(int64(v)) * time.Millisecond
	}
	if v, err := strconv.ParseFloat(read("LA_PLUMA_DROP_STATS_TTL_MS"), 64); err == nil && !math.IsNaN(v) && v >= 0 {
		t.DropStatsTTL = time.Duration(math.Trunc(v)) * time.Millisecond
	}
	if v, err := strconv.ParseFloat(read("LA_PLUMA_TASK_TIMEOUT_SECONDS"), 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 {
		t.TaskTimeout = time.Duration(math.Trunc(v)) * time.Second
		t.TaskTimeoutSet = true
	}
	if v, err := strconv.ParseFloat(read("LA_PLUMA_LONG_TASK_TIMEOUT_SECONDS"), 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 {
		t.LongTaskTimeout = time.Duration(math.Trunc(v)) * time.Second
		t.LongTaskTimeoutSet = true
	}
	t.AssetWebPDisabled = read("LA_PLUMA_ASSET_WEBP_GO") == "0"
	if v, err := strconv.ParseFloat(read("LA_PLUMA_ASSET_WEBP_CONCURRENCY"), 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v > 0 {
		t.AssetWebPConcurrency = min(max(int(math.Trunc(v)), 1), 16)
	}
	t.IsDocker = DetectDocker(getenv)
	t.TurnDisabled = read("LA_PLUMA_WEBRTC_TURN_DISABLED") == "1"
	if p, err := strconv.Atoi(read("LA_PLUMA_WEBRTC_TURN_PORT")); err == nil && p > 0 && p < 65536 {
		t.TurnPort = p
	}
	setStr(&t.TimeZone, "TZ")
	setStr(&t.ScrcpyServerPath, "LA_PLUMA_SCRCPY_SERVER_PATH")
	setStr(&t.ScrcpyServerVersion, "LA_PLUMA_SCRCPY_SERVER_VERSION")
	setStr(&t.WebRTCDeviceID, "LA_PLUMA_WEBRTC_DEVICE_ID")
	setStr(&t.ADBPath, "ADB_PATH")
	setStr(&t.ADBAddress, "ADB_ADDRESS")
	setStr(&t.MAAClientType, "MAA_CLIENT_TYPE")
	setStr(&t.TurnUsername, "LA_PLUMA_WEBRTC_TURN_USERNAME")
	setStr(&t.TurnPassword, "LA_PLUMA_WEBRTC_TURN_PASSWORD")
	setStr(&t.TurnPublicIP, "LA_PLUMA_WEBRTC_TURN_PUBLIC_IP")
	setStr(&t.UpdateRepo, "LA_PLUMA_UPDATE_REPO")
	return t
}

func DetectDocker(getenv Getenv) bool {
	if getenv != nil && strings.TrimSpace(getenv("DOCKER_ENV")) != "" {
		return true
	}
	_, err := os.Stat("/.dockerenv")
	return err == nil
}

func ResolvePaths(getenv Getenv, osName, home, cwd string) Paths {
	if getenv == nil {
		getenv = func(string) string { return "" }
	}
	read := func(k string) string { return strings.TrimSpace(getenv(k)) }
	dirEnv := func(k, fb string) string {
		if v := read(k); v != "" {
			return v
		}
		return fb
	}
	var maaData, maaState, maaConfig, maaCache string
	switch osName {
	case "darwin":
		support := filepath.Join(home, "Library", "Application Support", "com.loong.maa")
		maaData, maaState, maaConfig = support, support, filepath.Join(support, "config")
		maaCache = filepath.Join(home, "Library", "Caches", "com.loong.maa")
	case "windows":
		roaming := dirEnv("APPDATA", filepath.Join(home, "AppData", "Roaming"))
		local := dirEnv("LOCALAPPDATA", filepath.Join(home, "AppData", "Local"))
		maaData = filepath.Join(roaming, "loong", "maa", "data")
		maaState, maaConfig = maaData, filepath.Join(roaming, "loong", "maa", "config")
		maaCache = filepath.Join(local, "loong", "maa", "cache")
	default:
		xdg := func(k, fb string) string {
			if v := read(k); v != "" {
				return filepath.Join(v, "maa")
			}
			return fb
		}
		maaData = xdg("XDG_DATA_HOME", filepath.Join(home, ".local", "share", "maa"))
		maaState = xdg("XDG_STATE_HOME", filepath.Join(home, ".local", "state", "maa"))
		maaConfig = xdg("XDG_CONFIG_HOME", filepath.Join(home, ".config", "maa"))
		maaCache = xdg("XDG_CACHE_HOME", filepath.Join(home, ".cache", "maa"))
	}
	return Paths{
		DataDir:    dirEnv("LA_PLUMA_DATA_DIR", filepath.Join(cwd, "server", "data")),
		CacheDir:   dirEnv("LA_PLUMA_CACHE_DIR", filepath.Join(cwd, "server", "data", "cache")),
		ClientDist: dirEnv("LA_PLUMA_CLIENT_DIST", filepath.Join(cwd, "client", "dist")),
		MaaDataDir: dirEnv("MAA_DATA_DIR", maaData), MaaConfigDir: dirEnv("MAA_CONFIG_DIR", maaConfig),
		MaaStateDir: dirEnv("MAA_STATE_DIR", maaState), MaaCacheDir: dirEnv("MAA_CACHE_DIR", maaCache),
	}
}

func DefaultPaths(cwd string) Paths { return ResolvePaths(os.Getenv, runtime.GOOS, homeDir(), cwd) }

func LoadProcess() (Config, error) {
	cwd, err := os.Getwd()
	if err != nil {
		cwd = "."
	}
	return Load(os.Getenv, runtime.GOOS, homeDir(), cwd)
}

func homeDir() string {
	if h, err := os.UserHomeDir(); err == nil && h != "" {
		return h
	}
	if u, err := user.Current(); err == nil && u.HomeDir != "" {
		return u.HomeDir
	}
	return "."
}

func Load(getenv Getenv, osName, home, cwd string) (Config, error) {
	if getenv == nil {
		getenv = func(string) string { return "" }
	}
	read := func(k, fb string) string {
		if v := strings.TrimSpace(getenv(k)); v != "" {
			return v
		}
		return fb
	}
	host := read("LA_PLUMA_HOST", "0.0.0.0")
	if net.ParseIP(host) == nil && host != "localhost" {
		return Config{}, fmt.Errorf("LA_PLUMA_HOST 必须是 IP 或 localhost，收到 %q", host)
	}
	port := 3000
	if raw := strings.TrimSpace(getenv("PORT")); raw != "" {
		p, err := strconv.Atoi(raw)
		if err != nil || p < 0 || p > 65535 {
			return Config{}, fmt.Errorf("PORT 必须是 0-65535 的整数，收到 %q", raw)
		}
		port = p
	}
	logBufferSize := 5000
	if raw := strings.TrimSpace(getenv("LA_PLUMA_MAX_REALTIME_LOGS")); raw != "" {
		p, err := strconv.Atoi(raw)
		if err != nil || p < 100 || p > 1_000_000 {
			return Config{}, fmt.Errorf("LA_PLUMA_MAX_REALTIME_LOGS 必须是 100-1000000 的整数，收到 %q", raw)
		}
		logBufferSize = p
	}
	maaCLIPath := read("MAA_CLI_PATH", "")
	if maaCLIPath == "" {
		if read("DOCKER_ENV", "") != "" {
			maaCLIPath = "/usr/local/bin/maa"
		} else {
			maaCLIPath = "maa"
		}
	}
	cert, key := strings.TrimSpace(getenv("LA_PLUMA_HTTPS_CERT_PATH")), strings.TrimSpace(getenv("LA_PLUMA_HTTPS_KEY_PATH"))
	if (cert == "") != (key == "") {
		return Config{}, fmt.Errorf("LA_PLUMA_HTTPS_CERT_PATH 和 LA_PLUMA_HTTPS_KEY_PATH 必须同时配置")
	}
	if cert != "" {
		if _, err := os.Stat(cert); err != nil {
			return Config{}, fmt.Errorf("TLS 证书不可读: %w", err)
		}
		if _, err := os.Stat(key); err != nil {
			return Config{}, fmt.Errorf("TLS 私钥不可读: %w", err)
		}
	}
	paths := ResolvePaths(getenv, osName, home, cwd)
	for _, p := range []*string{&paths.DataDir, &paths.CacheDir, &paths.ClientDist} {
		if abs, err := filepath.Abs(*p); err == nil {
			*p = abs
		}
	}
	return Config{
		Host: host, Port: port, BasePath: NormalizeBasePath(getenv("LA_PLUMA_BASE_PATH")),
		Token: strings.TrimSpace(getenv("LA_PLUMA_TOKEN")), TLSCertFile: cert, TLSKeyFile: key,
		LogBufferSize: logBufferSize, MAACLIPath: maaCLIPath, Tuning: LoadTuning(getenv), Paths: paths,
	}, nil
}

func (c Config) MAAExecutable() string {
	if v := strings.TrimSpace(c.MAACLIPath); v != "" {
		return v
	}
	if v := strings.TrimSpace(os.Getenv("MAA_CLI_PATH")); v != "" {
		return v
	}
	return "maa"
}

func NormalizeBasePath(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" || trimmed == "/" {
		return "/"
	}
	if !strings.HasPrefix(trimmed, "/") {
		trimmed = "/" + trimmed
	}
	if trimmed = strings.TrimRight(trimmed, "/"); trimmed == "" {
		return "/"
	}
	return trimmed + "/"
}
