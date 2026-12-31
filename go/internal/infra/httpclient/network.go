package httpclient

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

const (
	MirrorModeAuto   = "auto"
	MirrorModeDirect = "direct"
	MirrorModeCustom = "custom"
)

// DefaultGitHubMirrors are community HTTPS file/release mirrors used strictly as
// fallback when direct GitHub access fails in "auto" mode.
var DefaultGitHubMirrors = []string{
	"https://ghfast.top/",
	"https://gh-proxy.org/",
	"https://hk.gh-proxy.org/",
}

// NetworkConfig holds runtime-configurable GitHub acceleration and proxy settings.
type NetworkConfig struct {
	GitHubMirrorMode string `json:"githubMirrorMode"`
	GitHubMirrorURL  string `json:"githubMirrorUrl,omitempty"`
	ProxyURL         string `json:"proxyUrl,omitempty"`
}

var (
	netMu       sync.RWMutex
	netCfg      = NetworkConfig{GitHubMirrorMode: MirrorModeAuto}
	parsedProxy *url.URL

	sharedTransport = newSharedTransport()
)

func newSharedTransport() *http.Transport {
	var tr *http.Transport
	if base, ok := http.DefaultTransport.(*http.Transport); ok && base != nil {
		tr = base.Clone()
	} else {
		tr = &http.Transport{}
	}
	tr.Proxy = proxyForRequest
	return tr
}

func proxyForRequest(req *http.Request) (*url.URL, error) {
	netMu.RLock()
	p := parsedProxy
	netMu.RUnlock()
	if p != nil {
		return p, nil
	}
	return http.ProxyFromEnvironment(req)
}

// ValidateNetworkConfig normalizes and validates a NetworkConfig.
func ValidateNetworkConfig(cfg NetworkConfig) (NetworkConfig, error) {
	mode := strings.ToLower(strings.TrimSpace(cfg.GitHubMirrorMode))
	if mode == "" {
		mode = MirrorModeAuto
	}
	switch mode {
	case MirrorModeAuto, MirrorModeDirect, MirrorModeCustom:
	default:
		return NetworkConfig{}, fmt.Errorf("不支持的 GitHub 加速模式: %s", cfg.GitHubMirrorMode)
	}

	mirrorURL := strings.TrimSpace(cfg.GitHubMirrorURL)
	if mirrorURL != "" {
		u, err := url.Parse(mirrorURL)
		if err != nil || !strings.EqualFold(u.Scheme, "https") || strings.TrimSpace(u.Host) == "" {
			return NetworkConfig{}, errors.New("自定义 GitHub 加速地址必须是有效的 https:// 链接")
		}
		if u.User != nil {
			return NetworkConfig{}, errors.New("自定义 GitHub 加速地址不能包含账号密码")
		}
		if !strings.HasSuffix(mirrorURL, "/") {
			mirrorURL += "/"
		}
	}
	if mode == MirrorModeCustom && mirrorURL == "" {
		return NetworkConfig{}, errors.New("自定义 GitHub 加速模式需要填写加速前缀地址")
	}

	proxyRaw := strings.TrimSpace(cfg.ProxyURL)
	if proxyRaw != "" {
		pu, err := url.Parse(proxyRaw)
		if err != nil || strings.TrimSpace(pu.Host) == "" {
			return NetworkConfig{}, errors.New("代理地址格式无效，请使用 http:// 或 socks5:// 地址")
		}
		switch strings.ToLower(pu.Scheme) {
		case "http", "https", "socks5", "socks5h":
		default:
			return NetworkConfig{}, fmt.Errorf("不支持的代理协议 %q（仅支持 http/https/socks5）", pu.Scheme)
		}
	}

	return NetworkConfig{
		GitHubMirrorMode: mode,
		GitHubMirrorURL:  mirrorURL,
		ProxyURL:         proxyRaw,
	}, nil
}

// SetNetworkConfig validates and applies runtime proxy and GitHub mirror settings.
func SetNetworkConfig(cfg NetworkConfig) error {
	norm, err := ValidateNetworkConfig(cfg)
	if err != nil {
		return err
	}
	var nextProxy *url.URL
	if norm.ProxyURL != "" {
		nextProxy, _ = url.Parse(norm.ProxyURL)
	}
	netMu.Lock()
	proxyChanged := (parsedProxy == nil) != (nextProxy == nil) ||
		(parsedProxy != nil && nextProxy != nil && parsedProxy.String() != nextProxy.String())
	netCfg = norm
	parsedProxy = nextProxy
	netMu.Unlock()
	if proxyChanged {
		sharedTransport.CloseIdleConnections()
	}
	return nil
}

// GetNetworkConfig returns the active runtime network configuration.
func GetNetworkConfig() NetworkConfig {
	netMu.RLock()
	defer netMu.RUnlock()
	return netCfg
}

// IsDirectGitHubHost reports whether host is an official GitHub download/raw domain.
func IsDirectGitHubHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "github.com" ||
		h == "codeload.github.com" ||
		h == "raw.githubusercontent.com" ||
		h == "objects.githubusercontent.com" ||
		strings.HasSuffix(h, ".githubusercontent.com")
}

// GitHubCandidateURLs returns an ordered list of URLs to try for a GitHub download/raw URL
// based on the active NetworkConfig. Non-GitHub URLs are returned as-is.
func GitHubCandidateURLs(rawURL string) []string {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return nil
	}
	u, err := url.Parse(trimmed)
	if err != nil || !strings.EqualFold(u.Scheme, "https") || !IsDirectGitHubHost(u.Hostname()) {
		return []string{trimmed}
	}

	cfg := GetNetworkConfig()
	out := make([]string, 0, len(DefaultGitHubMirrors)+2)
	seen := map[string]bool{}
	add := func(cand string) {
		if cand != "" && !seen[cand] {
			seen[cand] = true
			out = append(out, cand)
		}
	}

	switch cfg.GitHubMirrorMode {
	case MirrorModeDirect:
		add(trimmed)
	case MirrorModeCustom:
		if cfg.GitHubMirrorURL != "" {
			add(cfg.GitHubMirrorURL + trimmed)
		}
		add(trimmed)
	default: // MirrorModeAuto
		add(trimmed)
		for _, m := range DefaultGitHubMirrors {
			add(m + trimmed)
		}
	}
	return out
}
