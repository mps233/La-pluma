package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"

	platformconfig "github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	DefaultProfileName        = "default"
	DefaultADBAddress         = "127.0.0.1:16384"
	DefaultClientType         = "Official"
	darwinADBPath             = "/opt/homebrew/bin/adb"
	fallbackADBPath           = "adb"
	CodeConfigTypeInvalid     = "AGENT_CONFIG_TYPE_INVALID"
	CodeConfigLoadFailed      = "AGENT_CONFIG_LOAD_FAILED"
	CodeConfigSaveFailed      = "AGENT_CONFIG_SAVE_FAILED"
	CodeConfigListFailed      = "AGENT_CONFIG_LIST_FAILED"
	CodeConfigDeleteFailed    = "AGENT_CONFIG_DELETE_FAILED"
	CodeProfileIDInvalid      = "AGENT_VALIDATION_PROFILE_ID_INVALID"
	CodeProfileSaveFailed     = "MAA_PROFILE_SAVE_FAILED"
	CodeCLIConfigReadFailed   = "MAA_CLI_CONFIG_READ_FAILED"
	CodeCLIConfigWriteFailed  = "MAA_CLI_CONFIG_WRITE_FAILED"
	CodeMaaCoreChannelInvalid = "MAA_CORE_CHANNEL_INVALID"
)

var (
	profileNamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)
	coreChannelNames   = map[string]string{"stable": "Stable", "beta": "Beta", "alpha": "Alpha"}
	allowedConfigTypes = map[string]struct{}{
		"activity-cache": {}, "auto-update": {}, "automation-tasks": {},
		"combat-tasks": {}, "notification": {}, "roguelike-tasks": {}, "training-queue": {},
	}
)

// --- Connection ---

type ConnectionDefaults struct {
	ADBPath, Address, ClientType string
}

type ResolvedConnection struct {
	ADBPath, Address, ClientType, TouchMode string
	AutoReconnect                           bool
}

func ConnectionDefaultsFromEnv(getenv func(string) string, goos string) ConnectionDefaults {
	read := func(k string) string {
		if getenv == nil {
			return ""
		}
		return strings.TrimSpace(getenv(k))
	}
	adb := read("ADB_PATH")
	if adb == "" {
		adb = fallbackADBPath
		if goos == "darwin" {
			adb = darwinADBPath
		}
		if bundled := read("LA_PLUMA_BUNDLED_ADB_PATH"); bundled != "" && !adbExecutableAvailable(adb) && isRegularFile(bundled) {
			adb = bundled
		}
	}
	addr, ct := read("ADB_ADDRESS"), read("MAA_CLIENT_TYPE")
	if addr == "" {
		addr = DefaultADBAddress
	}
	if ct == "" {
		ct = DefaultClientType
	}
	return ConnectionDefaults{ADBPath: adb, Address: addr, ClientType: ct}
}

func DefaultConnectionDefaults() ConnectionDefaults {
	return ConnectionDefaultsFromEnv(os.Getenv, runtime.GOOS)
}

func ResolveConnection(profile, overrides map[string]any) (ResolvedConnection, error) {
	return ResolveConnectionWithDefaults(profile, overrides, DefaultConnectionDefaults())
}

func ResolveConnectionWithDefaults(profile, overrides map[string]any, defaults ConnectionDefaults) (ResolvedConnection, error) {
	src := profile
	if conn, ok := profile["connection"].(map[string]any); ok {
		src = conn
	}
	firstStr := func(m map[string]any, keys ...string) string {
		for _, k := range keys {
			if v, ok := m[k].(string); ok && v != "" {
				return v
			}
		}
		return ""
	}
	firstBool := func(m map[string]any, keys ...string) (bool, bool) {
		for _, k := range keys {
			if v, ok := m[k].(bool); ok {
				return v, true
			}
		}
		return false, false
	}
	ovrStr := func(dst *string, keys ...string) {
		for _, k := range keys {
			if v, ok := overrides[k].(string); ok {
				if t := strings.TrimSpace(v); t != "" {
					*dst = t
					return
				}
			}
		}
	}
	res := ResolvedConnection{
		ADBPath: firstStr(src, "adb_path", "adbPath"), Address: firstStr(src, "address"),
		ClientType: firstStr(src, "client_type", "clientType"),
	}
	autoReconnect, hasAuto := firstBool(src, "auto_reconnect", "autoReconnect")
	if !hasAuto {
		if b, ok := profile["behavior"].(map[string]any); ok {
			autoReconnect, hasAuto = firstBool(b, "auto_reconnect", "autoReconnect")
		}
	}
	if ioMap, ok := profile["instance_options"].(map[string]any); ok {
		res.TouchMode = firstStr(ioMap, "touch_mode", "touchMode")
	}
	if res.TouchMode == "" {
		res.TouchMode = firstStr(src, "touch_mode", "touchMode")
	}
	ovrStr(&res.ADBPath, "adbPath", "adb_path")
	ovrStr(&res.Address, "address")
	ovrStr(&res.ClientType, "clientType", "client_type")
	ovrStr(&res.TouchMode, "touchMode", "touch_mode")
	if v, ok := firstBool(overrides, "autoReconnect", "auto_reconnect"); ok {
		res.AutoReconnect = v
	} else if hasAuto {
		res.AutoReconnect = autoReconnect
	}
	if res.ADBPath == "" {
		res.ADBPath = defaults.ADBPath
	} else if isDefaultADBPlaceholder(res.ADBPath) && !adbExecutableAvailable(res.ADBPath) {
		if bundled := strings.TrimSpace(os.Getenv("LA_PLUMA_BUNDLED_ADB_PATH")); bundled != "" && isRegularFile(bundled) {
			res.ADBPath = bundled
		} else if defaults.ADBPath != "" && defaults.ADBPath != res.ADBPath && isRegularFile(defaults.ADBPath) {
			res.ADBPath = defaults.ADBPath
		}
	}
	if res.Address == "" {
		res.Address = defaults.Address
	}
	if res.ClientType == "" {
		res.ClientType = defaults.ClientType
	}
	return res, nil
}

func isDefaultADBPlaceholder(path string) bool {
	switch strings.ToLower(strings.TrimSpace(path)) {
	case "", "adb", "adb.exe", darwinADBPath:
		return true
	default:
		return false
	}
}

func isRegularFile(path string) bool {
	if strings.TrimSpace(path) == "" {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func adbExecutableAvailable(path string) bool {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return false
	}
	if strings.ContainsAny(trimmed, `/\`) {
		return isRegularFile(trimmed)
	}
	_, err := exec.LookPath(trimmed)
	return err == nil
}

// --- Profiles ---

func ValidateProfileName(name string) (string, error) {
	if !profileNamePattern.MatchString(name) {
		return "", apperrors.WithStatus(CodeProfileIDInvalid, "连接配置名称不合法", http.StatusBadRequest, false, map[string]any{"profileId": name})
	}
	return name, nil
}

type Profiles struct {
	Dir      string
	Defaults *ConnectionDefaults
}

func NewProfiles(userConfigDir string) *Profiles {
	return &Profiles{Dir: filepath.Join(userConfigDir, "profiles")}
}

func (p *Profiles) pathFor(name string) (string, error) {
	norm, err := ValidateProfileName(name)
	if err != nil {
		return "", err
	}
	dir := filepath.Clean(p.Dir)
	path := filepath.Join(dir, norm+".json")
	if filepath.Dir(path) != dir {
		return "", apperrors.WithStatus(CodeProfileIDInvalid, "连接配置名称不合法", http.StatusBadRequest, false, map[string]any{"profileId": name})
	}
	return path, nil
}

func DefaultPlatformConnectionConfig() string {
	return platformConnectionConfig(runtime.GOOS)
}

func platformConnectionConfig(goos string) string {
	switch goos {
	case "darwin":
		return "CompatMac"
	case "linux":
		return "CompatPOSIXShell"
	default:
		return "General"
	}
}

func (p *Profiles) Load(name string) (map[string]any, error) {
	path, err := p.pathFor(name)
	if err != nil {
		return nil, err
	}
	fallback := func() map[string]any {
		d := DefaultConnectionDefaults()
		if p.Defaults != nil {
			d = *p.Defaults
		}
		return map[string]any{"adb_path": d.ADBPath, "address": d.Address, "config": DefaultPlatformConnectionConfig()}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return fallback(), nil
	}
	var profile map[string]any
	if json.Unmarshal(data, &profile) != nil {
		return fallback(), nil
	}
	if profile == nil {
		return map[string]any{}, nil
	}
	src := profile
	if conn, ok := profile["connection"].(map[string]any); ok {
		src = conn
	}
	res := cloneMap(src)
	if b, ok := profile["behavior"].(map[string]any); ok {
		if v, has := b["auto_reconnect"]; has {
			if _, exists := res["auto_reconnect"]; !exists {
				res["auto_reconnect"] = v
			}
		}
	}
	if ioMap, ok := profile["instance_options"].(map[string]any); ok {
		if v, has := ioMap["touch_mode"]; has && jsval.Truthy(v) {
			res["touch_mode"] = normalizeTouchModeValue(v)
		}
		if v, has := ioMap["deployment_with_pause"]; has {
			res["deployment_with_pause"] = v
		}
		if v, has := ioMap["adb_lite_enabled"]; has {
			res["adb_lite_enabled"] = v
		}
	}
	if soMap, ok := profile["static_options"].(map[string]any); ok {
		if v, has := soMap["gpu_ocr"]; has && v != nil {
			if norm, valid := normalizeGPUOCR(v); valid {
				res["gpu_ocr"] = norm
			}
		}
	}
	if extMap, ok := profile["connection_extras"].(map[string]any); ok && len(extMap) > 0 {
		res["connection_extras"] = cloneMap(extMap)
	}
	return res, nil
}

func (p *Profiles) Save(name string, value map[string]any) error {
	path, err := p.pathFor(name)
	if err != nil {
		return err
	}
	saveErr := func(e error) error {
		return apperrors.WithStatus(CodeProfileSaveFailed, "保存配置失败: "+e.Error(), http.StatusInternalServerError, false, nil)
	}
	existing := map[string]any{}
	if data, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(data, &existing); err != nil {
			return saveErr(err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return saveErr(err)
	}
	merged, err := mergeMaaProfileConnection(existing, value)
	if err != nil {
		return saveErr(err)
	}
	if err := jsonstore.Write(path, merged, true); err != nil {
		return saveErr(err)
	}
	return nil
}

func (p *Profiles) MergeConnection(profile, connection map[string]any) map[string]any {
	m, _ := mergeMaaProfileConnection(profile, connection)
	return m
}

func mergeMaaProfileConnection(profile, connection map[string]any) (map[string]any, error) {
	if profile == nil {
		profile = map[string]any{}
	}
	if connection == nil {
		connection = map[string]any{}
	}
	rawConn := any(connection)
	if v, ok := connection["connection"]; ok {
		rawConn = v
	}
	updates, ok := rawConn.(map[string]any)
	if !ok {
		return nil, errors.New("connection 配置格式不合法")
	}
	existingConn := map[string]any{}
	if v, ok := profile["connection"]; ok && v != nil {
		rec, ok := v.(map[string]any)
		if !ok {
			return nil, errors.New("现有 connection section 格式不合法")
		}
		existingConn = rec
	}
	mergedConn := map[string]any{}
	for k, v := range existingConn {
		if k != "auto_reconnect" && k != "touch_mode" && k != "gpu_ocr" && k != "connection_extras" {
			mergedConn[k] = v
		}
	}
	var autoReconnect, touchMode, gpuOCR, deployPause, adbLite, connExtras any
	var hasAuto, hasTouch, hasGpuOCR, hasDeployPause, hasAdbLite, hasConnExtras bool
	explicitConfig := false
	for k, v := range updates {
		if v == nil {
			continue
		}
		switch k {
		case "auto_reconnect":
			autoReconnect, hasAuto = v, true
		case "touch_mode":
			touchMode, hasTouch = normalizeTouchModeValue(v), true
		case "deployment_with_pause":
			deployPause, hasDeployPause = v, true
		case "adb_lite_enabled":
			adbLite, hasAdbLite = v, true
		case "gpu_ocr":
			gpuOCR, hasGpuOCR = v, true
		case "connection_extras":
			connExtras, hasConnExtras = v, true
		case "config":
			if s := strings.TrimSpace(fmt.Sprint(v)); s != "" {
				mergedConn[k] = s
				explicitConfig = true
			}
		default:
			mergedConn[k] = v
		}
	}
	if len(updates) > 0 && !explicitConfig {
		mergedConn["config"] = DefaultPlatformConnectionConfig()
	}
	res := cloneMap(profile)
	res["connection"] = mergedConn
	setSection := func(section, key string, val any) {
		sec, ok := res[section].(map[string]any)
		if !ok {
			sec, _ = profile[section].(map[string]any)
		}
		cp := cloneMap(sec)
		cp[key] = val
		res[section] = cp
	}
	if hasAuto {
		setSection("behavior", "auto_reconnect", autoReconnect)
	}
	if hasTouch {
		setSection("instance_options", "touch_mode", touchMode)
	}
	if hasDeployPause {
		setSection("instance_options", "deployment_with_pause", jsval.Truthy(deployPause))
	}
	if hasAdbLite {
		setSection("instance_options", "adb_lite_enabled", jsval.Truthy(adbLite))
	}
	if hasGpuOCR {
		sec, _ := profile["static_options"].(map[string]any)
		cp := cloneMap(sec)
		if norm, valid := normalizeGPUOCR(gpuOCR); valid {
			cp["cpu_ocr"] = false
			if n, err := strconv.ParseInt(norm, 10, 64); err == nil {
				cp["gpu_ocr"] = n
			} else {
				cp["gpu_ocr"] = norm
			}
		} else {
			delete(cp, "gpu_ocr")
			cp["cpu_ocr"] = true
		}
		res["static_options"] = cp
	}
	if hasConnExtras {
		if rec, ok := connExtras.(map[string]any); ok {
			cleaned := sanitizeConnectionExtras(rec)
			if len(cleaned) > 0 {
				res["connection_extras"] = cleaned
			} else {
				delete(res, "connection_extras")
			}
		} else {
			delete(res, "connection_extras")
		}
	}
	return res, nil
}

func normalizeTouchModeValue(v any) any {
	s, ok := v.(string)
	if !ok {
		return v
	}
	trimmed := strings.TrimSpace(s)
	if strings.EqualFold(trimmed, "MaaFwAdb") {
		return "MaaTouch"
	}
	return trimmed
}

var (
	gpuOCRBackendPattern = regexp.MustCompile(`^(?:webgpu|directml):[0-9]{1,3}$`)
	gpuOCRLUIDPattern    = regexp.MustCompile(`^luid:[0-9a-fA-F]{1,16}$`)
	allowedExtrasKeys    = map[string]bool{
		"WSA":            true,
		"ARPS":           true,
		"MaaFw":          true,
		"MuMuEmulator12": true,
		"LDPlayer":       true,
		"ModAVD":         true,
	}
)

// normalizeGPUOCR validates MaaCore v6.24+ GpuOCR selectors: non-negative GPU
// device index ("0"), explicit backend ("webgpu:0", "directml:0"), or Windows
// DirectML adapter LUID ("luid:<hex>"). Empty / "-1" / "cpu" resets to CPU OCR.
func normalizeGPUOCR(v any) (string, bool) {
	if v == nil {
		return "", false
	}
	raw := strings.TrimSpace(fmt.Sprint(v))
	if raw == "" || raw == "-1" || strings.EqualFold(raw, "cpu") {
		return "", false
	}
	if n, err := strconv.ParseInt(raw, 10, 64); err == nil {
		if n >= 0 && n <= 0xffffffff {
			return strconv.FormatInt(n, 10), true
		}
		return "", false
	}
	lower := strings.ToLower(raw)
	if gpuOCRBackendPattern.MatchString(lower) || gpuOCRLUIDPattern.MatchString(lower) {
		return lower, true
	}
	return "", false
}

func sanitizeConnectionExtras(raw map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range raw {
		if !allowedExtrasKeys[k] {
			continue
		}
		if obj, ok := v.(map[string]any); ok && len(obj) > 0 {
			out[k] = cloneMap(obj)
		}
	}
	return out
}

// --- Runtime Config (Core Channel & Resource Source in maa-runtime.json) ---

type RuntimeConfig struct {
	Dir string
}

// CLIConfig is kept as a type alias for callers transitioning to RuntimeConfig.
type CLIConfig = RuntimeConfig

func NewRuntimeConfig(userConfigDir string) *RuntimeConfig { return &RuntimeConfig{Dir: userConfigDir} }

func NewCLIConfig(userConfigDir string) *RuntimeConfig { return NewRuntimeConfig(userConfigDir) }

func NormalizeMaaCoreChannel(channel any) (string, error) {
	disp := "undefined"
	if channel != nil {
		disp = fmt.Sprint(channel)
	}
	if norm, ok := coreChannelNames[strings.ToLower(strings.TrimSpace(disp))]; ok {
		return norm, nil
	}
	return "", apperrors.WithStatus(CodeMaaCoreChannelInvalid, "不支持的 MaaCore 更新渠道: "+disp, http.StatusBadRequest, false, nil)
}

func BuildMaaCliConfigWithChannel(cfg map[string]any, channel any) (map[string]any, error) {
	norm, err := NormalizeMaaCoreChannel(channel)
	if err != nil {
		return nil, err
	}
	res := cloneMap(cfg)
	existing, _ := res["core"].(map[string]any)
	core := cloneMap(existing)
	core["channel"] = norm
	res["core"] = core
	return res, nil
}

func (c *RuntimeConfig) path() string { return filepath.Join(c.Dir, "maa-runtime.json") }

func (c *RuntimeConfig) read() (map[string]any, error) {
	data, err := os.ReadFile(c.path())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return map[string]any{}, nil
		}
		return nil, apperrors.WithStatus(CodeCLIConfigReadFailed, "读取 MAA 运行时配置失败: "+err.Error(), http.StatusInternalServerError, false, nil)
	}
	var cfg map[string]any
	if err := json.Unmarshal(data, &cfg); err != nil {
		return nil, apperrors.WithStatus(CodeCLIConfigReadFailed, "读取 MAA 运行时配置失败: "+err.Error(), http.StatusInternalServerError, false, nil)
	}
	if cfg == nil {
		cfg = map[string]any{}
	}
	return cfg, nil
}

func (c *RuntimeConfig) GetCoreChannel() (string, error) {
	cfg, err := c.read()
	if err != nil {
		return "", err
	}
	if core, ok := cfg["core"].(map[string]any); ok {
		if ch, ok := core["channel"].(string); ok {
			return ch, nil
		}
	}
	return "Stable", nil
}

func (c *RuntimeConfig) SetCoreChannel(channel any) (string, error) {
	norm, err := NormalizeMaaCoreChannel(channel)
	if err != nil {
		return "", err
	}
	cfg, err := c.read()
	if err != nil {
		return "", err
	}
	updated, err := BuildMaaCliConfigWithChannel(cfg, norm)
	if err != nil {
		return "", err
	}
	if err := jsonstore.Write(c.path(), updated, true); err != nil {
		return "", apperrors.WithStatus(CodeCLIConfigWriteFailed, "写入 MAA 运行时配置失败: "+err.Error(), http.StatusInternalServerError, false, nil)
	}
	return norm, nil
}

// RawResourceSource holds the unmasked resource source settings for the updater.
type RawResourceSource struct {
	Type          string
	CDK           string
	CheckInterval int
	GitURL        string
	GitBranch     string
}

func (c *RuntimeConfig) GetRawResourceSource() (RawResourceSource, error) {
	cfg, err := c.read()
	if err != nil {
		return RawResourceSource{}, err
	}
	out := RawResourceSource{Type: "git", CheckInterval: 600}
	resSec, ok := cfg["resource"].(map[string]any)
	if !ok {
		return out, nil
	}
	srcSec, ok := resSec["source"].(map[string]any)
	if !ok {
		return out, nil
	}
	if t, ok := srcSec["type"].(string); ok && strings.EqualFold(strings.TrimSpace(t), "mirrorchyan") {
		out.Type = "mirrorchyan"
	}
	if rawCDK, ok := srcSec["cdk"].(string); ok {
		out.CDK = strings.TrimSpace(rawCDK)
	}
	if iv, ok := jsval.Integer(srcSec["check_interval"]); ok && iv >= 0 {
		out.CheckInterval = iv
	}
	if u, ok := srcSec["url"].(string); ok {
		out.GitURL = strings.TrimSpace(u)
	}
	if br, ok := srcSec["branch"].(string); ok {
		out.GitBranch = strings.TrimSpace(br)
	}
	return out, nil
}

// --- Resource Source (Git / MirrorChyan CDK in maa-runtime.json) ---

type ResourceSourceConfig struct {
	Type             string `json:"type"`
	HasCDK           bool   `json:"hasCdk"`
	CDKMasked        string `json:"cdkMasked,omitempty"`
	CheckInterval    int    `json:"checkInterval"`
	GitHubMirrorMode string `json:"githubMirrorMode"`
	GitHubMirrorURL  string `json:"githubMirrorUrl,omitempty"`
	ProxyURL         string `json:"proxyUrl,omitempty"`
}

type ResourceSourceUpdate struct {
	Type             string  `json:"type"`
	CDK              string  `json:"cdk,omitempty"`
	ClearCDK         bool    `json:"clearCdk,omitempty"`
	CheckInterval    *int    `json:"checkInterval,omitempty"`
	GitHubMirrorMode *string `json:"githubMirrorMode,omitempty"`
	GitHubMirrorURL  *string `json:"githubMirrorUrl,omitempty"`
	ProxyURL         *string `json:"proxyUrl,omitempty"`
}

func maskSecretCDK(cdk string) string {
	s := strings.TrimSpace(cdk)
	if s == "" {
		return ""
	}
	r := []rune(s)
	if len(r) <= 4 {
		return "****"
	}
	if len(r) <= 8 {
		return string(r[:2]) + "****" + string(r[len(r)-2:])
	}
	return string(r[:4]) + "****" + string(r[len(r)-4:])
}

func (c *CLIConfig) GetResourceSource() (ResourceSourceConfig, error) {
	cfg, err := c.read()
	if err != nil {
		return ResourceSourceConfig{}, err
	}
	out := ResourceSourceConfig{
		Type:             "git",
		CheckInterval:    600,
		GitHubMirrorMode: httpclient.MirrorModeAuto,
	}
	if netSec, ok := cfg["network"].(map[string]any); ok {
		netCfg, err := httpclient.ValidateNetworkConfig(httpclient.NetworkConfig{
			GitHubMirrorMode: jsval.Text(netSec["github_mirror_mode"]),
			GitHubMirrorURL:  jsval.Text(netSec["github_mirror_url"]),
			ProxyURL:         jsval.Text(netSec["proxy_url"]),
		})
		if err == nil {
			out.GitHubMirrorMode = netCfg.GitHubMirrorMode
			out.GitHubMirrorURL = netCfg.GitHubMirrorURL
			out.ProxyURL = netCfg.ProxyURL
		}
	}
	resSec, ok := cfg["resource"].(map[string]any)
	if !ok {
		return out, nil
	}
	srcSec, ok := resSec["source"].(map[string]any)
	if !ok {
		return out, nil
	}
	if t, ok := srcSec["type"].(string); ok && strings.EqualFold(strings.TrimSpace(t), "mirrorchyan") {
		out.Type = "mirrorchyan"
	}
	if rawCDK, ok := srcSec["cdk"].(string); ok && strings.TrimSpace(rawCDK) != "" {
		out.HasCDK = true
		out.CDKMasked = maskSecretCDK(rawCDK)
	} else if cdkObj, ok := srcSec["cdk"].(map[string]any); ok && len(cdkObj) > 0 {
		out.HasCDK = true
		out.CDKMasked = "环境变量/外部凭证"
	}
	if iv, ok := jsval.Integer(srcSec["check_interval"]); ok && iv >= 0 {
		out.CheckInterval = iv
	}
	return out, nil
}

// ApplyNetworkConfig loads persisted GitHub mirror & proxy settings and activates them in httpclient.
func (c *CLIConfig) ApplyNetworkConfig() {
	if c == nil {
		return
	}
	src, err := c.GetResourceSource()
	if err != nil {
		return
	}
	_ = httpclient.SetNetworkConfig(httpclient.NetworkConfig{
		GitHubMirrorMode: src.GitHubMirrorMode,
		GitHubMirrorURL:  src.GitHubMirrorURL,
		ProxyURL:         src.ProxyURL,
	})
}

func (c *CLIConfig) SetResourceSource(upd ResourceSourceUpdate) (ResourceSourceConfig, error) {
	srcType := strings.ToLower(strings.TrimSpace(upd.Type))
	if srcType == "" {
		srcType = "git"
	}
	if srcType != "git" && srcType != "mirrorchyan" {
		return ResourceSourceConfig{}, apperrors.Validation("CLI_RESOURCE_SOURCE_INVALID", "不支持的资源来源类型: "+upd.Type, map[string]any{"type": upd.Type})
	}
	cfg, err := c.read()
	if err != nil {
		return ResourceSourceConfig{}, err
	}
	updated := cloneMap(cfg)
	existingRes, _ := updated["resource"].(map[string]any)
	resSec := cloneMap(existingRes)
	existingSrc, _ := resSec["source"].(map[string]any)

	// maa-cli forbids combining [resource.source] with legacy `backend` / `[resource.remote]`.
	legacyBackend := resSec["backend"]
	legacyRemote, _ := resSec["remote"].(map[string]any)
	delete(resSec, "backend")
	delete(resSec, "remote")

	if srcType == "mirrorchyan" {
		cdk := strings.TrimSpace(upd.CDK)
		var preservedCDK any
		if cdk != "" {
			preservedCDK = cdk
		} else if !upd.ClearCDK && existingSrc != nil {
			if prevStr, ok := existingSrc["cdk"].(string); ok && strings.TrimSpace(prevStr) != "" {
				preservedCDK = strings.TrimSpace(prevStr)
			} else if prevObj, ok := existingSrc["cdk"].(map[string]any); ok && len(prevObj) > 0 {
				preservedCDK = cloneMap(prevObj)
			}
		}
		if preservedCDK == nil {
			return ResourceSourceConfig{}, apperrors.Validation("CLI_MIRRORCHYAN_CDK_REQUIRED", "启用 Mirror酱 资源加速需要填写有效 CDK", nil)
		}
		interval := 600
		if upd.CheckInterval != nil {
			if *upd.CheckInterval < 0 {
				interval = 0
			} else {
				interval = *upd.CheckInterval
			}
		} else if prev, ok := jsval.Integer(existingSrc["check_interval"]); ok && prev >= 0 {
			interval = prev
		}
		resSec["source"] = map[string]any{
			"type":           "mirrorchyan",
			"cdk":            preservedCDK,
			"check_interval": interval,
		}
	} else {
		gitSrc := map[string]any{"type": "git"}
		if existingSrc != nil && strings.EqualFold(jsval.Text(existingSrc["type"]), "git") {
			for _, k := range []string{"backend", "branch", "url", "use_ssh_agent", "ssh_key", "passphrase"} {
				if v, ok := existingSrc[k]; ok && v != nil {
					gitSrc[k] = v
				}
			}
		} else {
			if legacyBackend != nil {
				gitSrc["backend"] = legacyBackend
			}
			for _, k := range []string{"branch", "url", "use_ssh_agent", "ssh_key", "passphrase"} {
				if v, ok := legacyRemote[k]; ok && v != nil {
					gitSrc[k] = v
				}
			}
		}
		resSec["source"] = gitSrc
	}
	updated["resource"] = resSec

	existingNet, _ := updated["network"].(map[string]any)
	nextNet := httpclient.NetworkConfig{
		GitHubMirrorMode: jsval.Text(existingNet["github_mirror_mode"]),
		GitHubMirrorURL:  jsval.Text(existingNet["github_mirror_url"]),
		ProxyURL:         jsval.Text(existingNet["proxy_url"]),
	}
	if upd.GitHubMirrorMode != nil {
		nextNet.GitHubMirrorMode = *upd.GitHubMirrorMode
	}
	if upd.GitHubMirrorURL != nil {
		nextNet.GitHubMirrorURL = *upd.GitHubMirrorURL
	}
	if upd.ProxyURL != nil {
		nextNet.ProxyURL = *upd.ProxyURL
	}
	validatedNet, netErr := httpclient.ValidateNetworkConfig(nextNet)
	if netErr != nil {
		return ResourceSourceConfig{}, apperrors.Validation("CLI_NETWORK_CONFIG_INVALID", netErr.Error(), nil)
	}
	netSec := map[string]any{
		"github_mirror_mode": validatedNet.GitHubMirrorMode,
	}
	if validatedNet.GitHubMirrorURL != "" {
		netSec["github_mirror_url"] = validatedNet.GitHubMirrorURL
	}
	if validatedNet.ProxyURL != "" {
		netSec["proxy_url"] = validatedNet.ProxyURL
	}
	updated["network"] = netSec

	if err := jsonstore.Write(c.path(), updated, true); err != nil {
		return ResourceSourceConfig{}, apperrors.WithStatus(CodeCLIConfigWriteFailed, "写入 MAA 运行时配置失败: "+err.Error(), http.StatusInternalServerError, false, nil)
	}
	_ = httpclient.SetNetworkConfig(validatedNet)
	return c.GetResourceSource()
}

// --- User Config Storage ---

type Storage struct {
	paths platformconfig.Paths
}

func NewStorage(paths platformconfig.Paths) *Storage { return &Storage{paths: paths} }

func ValidateConfigType(configType string) (string, error) {
	if _, ok := allowedConfigTypes[configType]; !ok {
		return "", apperrors.WithStatus(CodeConfigTypeInvalid, "配置类型不合法", http.StatusBadRequest, false, map[string]any{"configType": configType})
	}
	return configType, nil
}

func (s *Storage) pathFor(configType string) (string, error) {
	norm, err := ValidateConfigType(configType)
	if err != nil {
		return "", err
	}
	dir := filepath.Clean(s.paths.UserConfigDir())
	p := filepath.Join(dir, norm+".json")
	if filepath.Dir(p) != dir {
		return "", apperrors.WithStatus(CodeConfigTypeInvalid, "配置类型不合法", http.StatusBadRequest, false, map[string]any{"configType": configType})
	}
	return p, nil
}

func (s *Storage) Load(configType string) (map[string]any, error) {
	p, err := s.pathFor(configType)
	if err != nil {
		return nil, err
	}
	v, err := jsonstore.Read(p, nil)
	if err != nil {
		return nil, apperrors.WithStatus(CodeConfigLoadFailed, "读取配置失败", http.StatusInternalServerError, true, nil)
	}
	if v == nil {
		return nil, nil
	}
	rec, ok := v.(map[string]any)
	if !ok {
		return nil, apperrors.WithStatus(CodeConfigLoadFailed, "读取配置失败", http.StatusInternalServerError, true, nil)
	}
	return rec, nil
}

func (s *Storage) Save(configType string, value any) error {
	p, err := s.pathFor(configType)
	if err != nil {
		return err
	}
	if jsonstore.Write(p, value, true) != nil {
		return apperrors.WithStatus(CodeConfigSaveFailed, "保存配置失败", http.StatusInternalServerError, true, nil)
	}
	return nil
}

func (s *Storage) Delete(configType string) error {
	p, err := s.pathFor(configType)
	if err != nil {
		return err
	}
	if info, err := os.Lstat(p); err == nil && info.IsDir() {
		return apperrors.WithStatus(CodeConfigDeleteFailed, "删除配置失败", http.StatusInternalServerError, true, nil)
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return apperrors.WithStatus(CodeConfigDeleteFailed, "删除配置失败", http.StatusInternalServerError, true, nil)
	}
	return nil
}

func (s *Storage) List() ([]string, error) {
	dir := s.paths.UserConfigDir()
	if jsonstore.EnsureDir(dir) != nil {
		return nil, apperrors.WithStatus(CodeConfigListFailed, "获取配置列表失败", http.StatusInternalServerError, true, nil)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, apperrors.WithStatus(CodeConfigListFailed, "获取配置列表失败", http.StatusInternalServerError, true, nil)
	}
	types := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			ct := strings.TrimSuffix(e.Name(), ".json")
			if _, ok := allowedConfigTypes[ct]; ok {
				types = append(types, ct)
			}
		}
	}
	sort.Strings(types)
	return types, nil
}

func cloneMap(src map[string]any) map[string]any {
	out := make(map[string]any, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}
