package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"github.com/mps233/la-pluma/go/internal/app/appupdate"
	"github.com/mps233/la-pluma/go/internal/desktophelper"
)

// UpdateProgress describes the live progress of an in-app desktop update.
type UpdateProgress = appupdate.InstallProgress

// UpdateInstallResult describes how the update was applied.
type UpdateInstallResult = desktophelper.InstallResult

var (
	desktopUpdaterOnce sync.Once
	desktopUpdaterInst *desktophelper.SelfUpdater
)

func desktopUpdater() *desktophelper.SelfUpdater {
	desktopUpdaterOnce.Do(func() {
		logsDir, _ := mygo.App.Path(mygo.PathLogs)
		desktopUpdaterInst = desktophelper.NewSelfUpdater(desktophelper.SelfUpdaterConfig{
			LogsDir:          logsDir,
			OnRequestRestart: scheduleDesktopRestartQuit,
			OnFallback:       fallbackToManualInstaller,
		})
	})
	return desktopUpdaterInst
}

func (DesktopBridge) GetUpdateProgress() UpdateProgress {
	return desktopUpdater().Progress()
}

func (DesktopBridge) InstallAndRestartUpdate(downloadURL, assetName, checksumsURL string) (UpdateInstallResult, error) {
	return desktopUpdater().Install(downloadURL, assetName, checksumsURL)
}

func scheduleDesktopRestartQuit() {
	go func() {
		if activeDesktop != nil {
			activeDesktop.close(slog.Default())
		}
		time.AfterFunc(4*time.Second, func() { os.Exit(0) })
		mygo.App.Quit()
	}()
}

func resolveDownloadsDir() (string, error) {
	if dir, err := mygo.App.Path(mygo.PathDownloads); err == nil && strings.TrimSpace(dir) != "" {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("无法定位下载目录: %w", err)
	}
	return filepath.Join(home, "Downloads"), nil
}

func fallbackToManualInstaller(downloadURL, safeName, checksumsURL string, reason error) (UpdateInstallResult, error) {
	if runtime.GOOS == "darwin" && !strings.HasSuffix(strings.ToLower(safeName), ".dmg") {
		return UpdateInstallResult{}, fmt.Errorf("当前环境无法自动替换应用（%v），请前往发布页下载 DMG 安装", reason)
	}
	downloadsDir, err := resolveDownloadsDir()
	if err != nil {
		return UpdateInstallResult{}, err
	}
	targetPath := filepath.Join(downloadsDir, safeName)
	err = desktophelper.DownloadVerifiedUpdateFile(
		context.Background(),
		desktophelper.NewUpdateHTTPClient(),
		downloadURL,
		safeName,
		checksumsURL,
		targetPath,
		func(phase string, downloaded, total int64, percent int, msg string) {
			desktopUpdater().SetProgress(appupdate.InstallProgress{
				Phase:      phase,
				Downloaded: downloaded,
				Total:      total,
				Percent:    percent,
				Message:    msg,
			})
		},
	)
	if err != nil {
		return UpdateInstallResult{}, err
	}
	if err := mygo.Shell.OpenPath(targetPath); err != nil {
		return UpdateInstallResult{}, fmt.Errorf("已下载至 %s，但自动打开失败: %w", targetPath, err)
	}
	msg := fmt.Sprintf("安装包已下载并打开（%s），请按提示完成安装。", filepath.Base(targetPath))
	if reason != nil {
		if runtime.GOOS == "darwin" {
			msg = fmt.Sprintf("当前位置无法自动替换（%v），已为你打开安装包 %s，请拖入「应用程序」完成更新。", reason, safeName)
		} else {
			msg = fmt.Sprintf("当前位置无法自动替换（%v），已为你打开安装包 %s，请按提示完成更新。", reason, safeName)
		}
	}
	return UpdateInstallResult{Mode: "opened_installer", Path: targetPath, Message: msg}, nil
}

func (DesktopBridge) DownloadAndOpenUpdate(downloadURL, assetName, checksumsURL string) (string, error) {
	safeName, err := desktophelper.SanitizeUpdateAssetName(assetName)
	if err != nil {
		return "", err
	}
	downloadsDir, err := resolveDownloadsDir()
	if err != nil {
		return "", err
	}
	targetPath := filepath.Join(downloadsDir, safeName)
	if err := desktophelper.DownloadVerifiedUpdateFile(context.Background(), desktophelper.NewUpdateHTTPClient(), downloadURL, safeName, checksumsURL, targetPath, nil); err != nil {
		return "", err
	}
	if err := mygo.Shell.OpenPath(targetPath); err != nil {
		return targetPath, fmt.Errorf("已下载至 %s，但自动打开失败: %w", targetPath, err)
	}
	return targetPath, nil
}
