//go:build !darwin && !windows

package desktophelper

import "errors"

func (u *SelfUpdater) canInstallPlatform() bool {
	return false
}

func (u *SelfUpdater) installAndRestartPlatform(downloadURL, assetName, checksumsURL string) (InstallResult, error) {
	safeName, err := SanitizeUpdateAssetName(assetName)
	if err != nil {
		return InstallResult{}, err
	}
	if u.cfg.OnFallback != nil {
		return u.cfg.OnFallback(downloadURL, safeName, checksumsURL, nil)
	}
	return InstallResult{}, errors.New("当前平台不支持 Helper 自动覆盖更新")
}
