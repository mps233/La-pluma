//go:build !darwin

package main

import (
	"fmt"
	"path/filepath"
)

func canSelfUpdatePlatform() bool {
	return false
}

func installAndRestartPlatform(downloadURL, assetName, checksumsURL string) (UpdateInstallResult, error) {
	savedPath, err := (DesktopBridge{}).DownloadAndOpenUpdate(downloadURL, assetName, checksumsURL)
	if err != nil {
		return UpdateInstallResult{}, err
	}
	return UpdateInstallResult{
		Mode:    "opened_installer",
		Path:    savedPath,
		Message: fmt.Sprintf("安装包已下载并打开（%s），请按提示完成安装。", filepath.Base(savedPath)),
	}, nil
}
