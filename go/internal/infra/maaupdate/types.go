package maaupdate

import (
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	DefaultGitHubAPIBase     = "https://api.github.com/repos/MaaAssistantArknights/MaaAssistantArknights"
	DefaultMirrorChyanBase   = "https://mirrorchyan.com/api"
	DefaultResourceGitURL    = "https://github.com/MaaAssistantArknights/MaaResource.git"
	DefaultResourceGitBranch = "main"
	DefaultResourceArchive   = "https://codeload.github.com/MaaAssistantArknights/MaaResource/tar.gz/refs/heads/main"
	DefaultActivityURL       = "https://api.maa.plus/MaaAssistantArknights/api/gui/StageActivityV2.json"
	CoreMetaFileName         = "la-pluma-core-meta.json"
	ResourceCheckFileName    = "resource-check.json"
)

// Progress describes live download/extract progress for UI display.
type Progress struct {
	Phase           string `json:"phase"`
	Kind            string `json:"kind"`
	BytesDownloaded int64  `json:"bytesDownloaded"`
	TotalBytes      int64  `json:"totalBytes"`
	Percent         int    `json:"percent"`
	Message         string `json:"message"`
}

// CoreMeta is stored inside <DataDir>/maa/core/la-pluma-core-meta.json after installation.
type CoreMeta struct {
	Version     string `json:"version"`
	Channel     string `json:"channel"`
	Asset       string `json:"asset"`
	InstalledAt string `json:"installedAt"`
}

// CoreUpdateOptions configures installing or updating MaaCore.
type CoreUpdateOptions struct {
	CoreDir       string
	ResourceDir   string
	CacheDir      string
	Channel       string // "stable", "beta", "alpha"
	GOOS          string
	GOARCH        string
	GitHubAPIBase string
	ActivityURL   string
	OnProgress    func(Progress)
}

// CoreUpdateResult summarizes a completed Core installation.
type CoreUpdateResult struct {
	Version         string `json:"version"`
	Channel         string `json:"channel"`
	Asset           string `json:"asset"`
	ResourceUpdated bool   `json:"resourceUpdated"`
	Output          string `json:"output"`
}

// ResourceUpdateOptions configures updating MaaCore game resources.
type ResourceUpdateOptions struct {
	ResourceDir     string
	CacheDir        string
	SourceType      string // "git" or "mirrorchyan"
	CDK             string
	CheckInterval   int
	Force           bool
	GitURL          string
	GitBranch       string
	MirrorChyanBase string
	ResourceArchive string
	ActivityURL     string
	GOOS            string
	GOARCH          string
	Channel         string
	CurrentVersion  string
	DisableGitCLI   bool
	OnProgress      func(Progress)
}

// ResourceUpdateResult summarizes a completed resource update.
type ResourceUpdateResult struct {
	Source  string `json:"source"`
	Version string `json:"version,omitempty"`
	Skipped bool   `json:"skipped,omitempty"`
	Output  string `json:"output"`
}

// AssetName returns the official MaaAssistantArknights release asset filename for (tag, goos, goarch).
func AssetName(tag, goos, goarch string) (string, error) {
	if goos == "" {
		goos = runtime.GOOS
	}
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	t := strings.TrimSpace(tag)
	if t == "" {
		return "", fmt.Errorf("maaupdate: release tag is empty")
	}
	switch goos {
	case "darwin":
		return fmt.Sprintf("MAA-%s-macos-runtime-universal.zip", t), nil
	case "linux":
		switch goarch {
		case "amd64":
			return fmt.Sprintf("MAA-%s-linux-x86_64.tar.gz", t), nil
		case "arm64":
			return fmt.Sprintf("MAA-%s-linux-aarch64.tar.gz", t), nil
		}
	case "windows":
		switch goarch {
		case "amd64":
			return fmt.Sprintf("MAA-%s-win-x64.zip", t), nil
		case "arm64":
			return fmt.Sprintf("MAA-%s-win-arm64.zip", t), nil
		}
	}
	return "", fmt.Errorf("maaupdate: unsupported platform %s/%s", goos, goarch)
}

func mirrorChyanPlatform(goos, goarch string) (string, string) {
	if goos == "" {
		goos = runtime.GOOS
	}
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	osName := goos
	if osName == "windows" {
		osName = "win"
	} else if osName == "darwin" {
		osName = "macos"
	}
	archName := goarch
	switch archName {
	case "amd64":
		archName = "x86_64"
	case "arm64":
		archName = "aarch64"
	}
	return osName, archName
}

func coreMetaPath(coreDir string) string {
	return filepath.Join(coreDir, CoreMetaFileName)
}
