//go:build !darwin

package desktophelper

import "errors"

func (u *SelfUpdater) canInstallPlatform() bool {
	return false
}

func (u *SelfUpdater) installAndRestartPlatform(_, _, _ string) (string, string, error) {
	return "", "", errors.New("当前平台不支持 Helper 自动覆盖更新")
}
