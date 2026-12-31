package httpclient

import (
	"net/http"
	"strings"
	"testing"
)

func TestGitHubCandidateURLsByMode(t *testing.T) {
	t.Cleanup(func() {
		_ = SetNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeAuto})
	})

	target := "https://github.com/MaaAssistantArknights/MaaAssistantArknights/releases/download/v5.0.0/MAA.zip"

	// Auto mode: direct first, then built-in mirrors.
	if err := SetNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeAuto}); err != nil {
		t.Fatal(err)
	}
	auto := GitHubCandidateURLs(target)
	if len(auto) != 1+len(DefaultGitHubMirrors) || auto[0] != target || !strings.HasPrefix(auto[1], DefaultGitHubMirrors[0]) {
		t.Fatalf("unexpected auto candidates: %#v", auto)
	}

	// Custom mode: custom prefix first, direct fallback second.
	if err := SetNetworkConfig(NetworkConfig{
		GitHubMirrorMode: MirrorModeCustom,
		GitHubMirrorURL:  "https://mirror.example.com",
	}); err != nil {
		t.Fatal(err)
	}
	custom := GitHubCandidateURLs(target)
	if len(custom) != 2 || custom[0] != "https://mirror.example.com/"+target || custom[1] != target {
		t.Fatalf("unexpected custom candidates: %#v", custom)
	}

	// Direct mode: only original URL.
	if err := SetNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeDirect}); err != nil {
		t.Fatal(err)
	}
	direct := GitHubCandidateURLs(target)
	if len(direct) != 1 || direct[0] != target {
		t.Fatalf("unexpected direct candidates: %#v", direct)
	}

	// Non-GitHub URLs are never rewritten even in custom mode.
	_ = SetNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeCustom, GitHubMirrorURL: "https://mirror.example.com/"})
	other := GitHubCandidateURLs("https://api.maa.plus/StageActivityV2.json")
	if len(other) != 1 || other[0] != "https://api.maa.plus/StageActivityV2.json" {
		t.Fatalf("non-GitHub URL should not be rewritten: %#v", other)
	}
}

func TestValidateNetworkConfigAndProxyRouting(t *testing.T) {
	t.Cleanup(func() {
		_ = SetNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeAuto})
	})

	if _, err := ValidateNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeCustom}); err == nil {
		t.Fatal("expected error when custom mode lacks URL")
	}
	if _, err := ValidateNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeCustom, GitHubMirrorURL: "http://insecure.example.com/"}); err == nil {
		t.Fatal("expected error for non-HTTPS mirror URL")
	}
	if _, err := ValidateNetworkConfig(NetworkConfig{GitHubMirrorMode: MirrorModeAuto, ProxyURL: "ftp://127.0.0.1:21"}); err == nil {
		t.Fatal("expected error for unsupported proxy scheme")
	}

	if err := SetNetworkConfig(NetworkConfig{
		GitHubMirrorMode: MirrorModeAuto,
		ProxyURL:         "http://127.0.0.1:7890",
	}); err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest(http.MethodGet, "https://api.github.com/repos/mps233/La-pluma/releases/latest", nil)
	gotProxy, err := proxyForRequest(req)
	if err != nil || gotProxy == nil || gotProxy.String() != "http://127.0.0.1:7890" {
		t.Fatalf("proxyForRequest = (%v, %v), want http://127.0.0.1:7890", gotProxy, err)
	}
}
