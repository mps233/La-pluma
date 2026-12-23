//go:build darwin

package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/egoist/mygo"
)

const darwinSelfUpdateHelperScript = `#!/bin/sh
set -u
OLD_PID="$1"
TARGET_APP="$2"
STAGED_APP="$3"
BACKUP_APP="$4"
LOG_FILE="$5"

exec >>"$LOG_FILE" 2>&1
echo "[$(date '+%Y-%m-%d %H:%M:%S')] starting self-update pid=$OLD_PID target=$TARGET_APP"

i=0
while kill -0 "$OLD_PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -eq 60 ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] sending TERM to pid=$OLD_PID"
    kill -TERM "$OLD_PID" 2>/dev/null || true
  fi
  if [ "$i" -ge 120 ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] timed out waiting for pid=$OLD_PID"
    rm -rf "$STAGED_APP"
    exit 1
  fi
  sleep 0.15
done

sleep 0.35

rm -rf "$BACKUP_APP"
if ! mv "$TARGET_APP" "$BACKUP_APP"; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] failed to move current app to backup"
  rm -rf "$STAGED_APP"
  exit 1
fi

if ! mv "$STAGED_APP" "$TARGET_APP"; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] failed to move staged app into place, rolling back"
  mv "$BACKUP_APP" "$TARGET_APP" || true
  rm -rf "$STAGED_APP"
  exit 1
fi

touch "$TARGET_APP" 2>/dev/null || true
rm -rf "$BACKUP_APP"
echo "[$(date '+%Y-%m-%d %H:%M:%S')] swap complete, relaunching $TARGET_APP"
open "$TARGET_APP" || open -n "$TARGET_APP"
`

func canSelfUpdatePlatform() bool {
	exePath, err := os.Executable()
	if err != nil {
		return false
	}
	targetApp, err := resolveCurrentAppBundle(exePath)
	if err != nil {
		return false
	}
	return verifyDirWritable(filepath.Dir(targetApp)) == nil
}

func installAndRestartPlatform(downloadURL, assetName, checksumsURL string) (UpdateInstallResult, error) {
	safeName, err := sanitizeUpdateAssetName(assetName)
	if err != nil {
		return UpdateInstallResult{}, err
	}
	lowerName := strings.ToLower(safeName)
	if !strings.HasSuffix(lowerName, ".zip") && !strings.HasSuffix(lowerName, ".dmg") {
		return UpdateInstallResult{}, errors.New("当前更新包不支持自动覆盖安装")
	}

	exePath, err := os.Executable()
	if err != nil {
		return UpdateInstallResult{}, fmt.Errorf("无法定位当前应用路径: %w", err)
	}
	targetApp, appErr := resolveCurrentAppBundle(exePath)
	if appErr != nil {
		return fallbackToManualInstaller(downloadURL, safeName, checksumsURL, appErr)
	}
	parentDir := filepath.Dir(targetApp)
	if err := verifyDirWritable(parentDir); err != nil {
		return fallbackToManualInstaller(downloadURL, safeName, checksumsURL, fmt.Errorf("应用所在目录无写入权限 (%s)", parentDir))
	}

	workDir, err := os.MkdirTemp("", "la-pluma-update-*")
	if err != nil {
		return UpdateInstallResult{}, fmt.Errorf("创建更新临时目录失败: %w", err)
	}
	defer os.RemoveAll(workDir)

	archivePath := filepath.Join(workDir, safeName)
	client := newUpdateHTTPClient()
	err = downloadVerifiedUpdateFile(
		context.Background(),
		client,
		downloadURL,
		safeName,
		checksumsURL,
		archivePath,
		func(phase string, downloaded, total int64, percent int, msg string) {
			desktopUpdater.set(UpdateProgress{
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

	desktopUpdater.set(UpdateProgress{Phase: "extracting", Percent: 100, Message: "正在解压并校验新版应用…"})
	extractDir := filepath.Join(workDir, "extracted")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		return UpdateInstallResult{}, fmt.Errorf("创建解压目录失败: %w", err)
	}

	extractedApp, err := extractAppBundleDarwin(archivePath, extractDir, filepath.Base(targetApp))
	if err != nil {
		return UpdateInstallResult{}, err
	}

	if err := verifyExtractedAppBundleDarwin(extractedApp); err != nil {
		return UpdateInstallResult{}, err
	}

	desktopUpdater.set(UpdateProgress{Phase: "installing", Percent: 100, Message: "正在准备替换并重启应用…"})
	stamp := time.Now().UnixNano()
	stagedSibling := filepath.Join(parentDir, fmt.Sprintf(".%s.updating-%d", filepath.Base(targetApp), stamp))
	backupSibling := filepath.Join(parentDir, fmt.Sprintf(".%s.backup-%d", filepath.Base(targetApp), stamp))

	if err := moveOrCopyAppBundle(extractedApp, stagedSibling); err != nil {
		_ = os.RemoveAll(stagedSibling)
		return UpdateInstallResult{}, fmt.Errorf("准备新版应用失败: %w", err)
	}

	logFile := resolveSelfUpdateLogPath()
	if err := spawnDarwinSelfUpdateHelper(os.Getpid(), targetApp, stagedSibling, backupSibling, logFile); err != nil {
		_ = os.RemoveAll(stagedSibling)
		return UpdateInstallResult{}, fmt.Errorf("启动更新重启进程失败: %w", err)
	}

	slog.Default().Info("scheduled macOS self-update", "target", targetApp, "log", logFile)
	return UpdateInstallResult{
		Mode:    "restarting",
		Path:    targetApp,
		Message: "更新已准备就绪，正在自动重启 La Pluma…",
	}, nil
}

func fallbackToManualInstaller(downloadURL, safeName, checksumsURL string, reason error) (UpdateInstallResult, error) {
	if !strings.HasSuffix(strings.ToLower(safeName), ".dmg") {
		return UpdateInstallResult{}, fmt.Errorf("当前环境无法自动替换应用（%v），请前往发布页下载 DMG 安装", reason)
	}
	downloadsDir, err := mygo.App.Path(mygo.PathDownloads)
	if err != nil || strings.TrimSpace(downloadsDir) == "" {
		home, herr := os.UserHomeDir()
		if herr != nil {
			return UpdateInstallResult{}, fmt.Errorf("无法定位下载目录: %w", herr)
		}
		downloadsDir = filepath.Join(home, "Downloads")
	}
	targetPath := filepath.Join(downloadsDir, safeName)
	client := newUpdateHTTPClient()
	err = downloadVerifiedUpdateFile(
		context.Background(),
		client,
		downloadURL,
		safeName,
		checksumsURL,
		targetPath,
		func(phase string, downloaded, total int64, percent int, msg string) {
			desktopUpdater.set(UpdateProgress{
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
	return UpdateInstallResult{
		Mode:    "opened_installer",
		Path:    targetPath,
		Message: fmt.Sprintf("当前位置无法自动替换（%v），已为你打开安装包 %s，请拖入「应用程序」完成更新。", reason, safeName),
	}, nil
}

func resolveCurrentAppBundle(exePath string) (string, error) {
	resolved, err := filepath.EvalSymlinks(strings.TrimSpace(exePath))
	if err != nil {
		resolved = strings.TrimSpace(exePath)
	}
	if resolved == "" {
		return "", errors.New("空的可执行文件路径")
	}
	if strings.Contains(resolved, "/AppTranslocation/") {
		return "", errors.New("应用正运行在临时隔离目录中，请先拖入「应用程序」")
	}
	macOSDir := filepath.Dir(resolved)
	contentsDir := filepath.Dir(macOSDir)
	bundleDir := filepath.Dir(contentsDir)
	if filepath.Base(macOSDir) != "MacOS" ||
		filepath.Base(contentsDir) != "Contents" ||
		!strings.HasSuffix(strings.ToLower(bundleDir), ".app") {
		return "", errors.New("当前并非从 .app 应用包启动")
	}
	info, err := os.Stat(bundleDir)
	if err != nil || !info.IsDir() {
		return "", errors.New("应用包目录不存在")
	}
	return bundleDir, nil
}

func verifyDirWritable(dir string) error {
	probe, err := os.CreateTemp(dir, ".la-pluma-update-probe-*")
	if err != nil {
		return err
	}
	name := probe.Name()
	_ = probe.Close()
	_ = os.Remove(name)
	return nil
}

func extractAppBundleDarwin(archivePath, extractDir, preferredAppName string) (string, error) {
	lower := strings.ToLower(archivePath)
	switch {
	case strings.HasSuffix(lower, ".zip"):
		cmd := exec.Command("ditto", "-x", "-k", archivePath, extractDir)
		if out, err := cmd.CombinedOutput(); err != nil {
			return "", fmt.Errorf("解压更新包失败: %s", strings.TrimSpace(string(out)))
		}
		return findExtractedAppBundle(extractDir, preferredAppName)

	case strings.HasSuffix(lower, ".dmg"):
		mountDir, err := os.MkdirTemp("", "la-pluma-dmg-*")
		if err != nil {
			return "", fmt.Errorf("创建挂载目录失败: %w", err)
		}
		defer os.RemoveAll(mountDir)

		attach := exec.Command("hdiutil", "attach", "-nobrowse", "-readonly", "-noverify", "-mountpoint", mountDir, archivePath)
		if out, err := attach.CombinedOutput(); err != nil {
			return "", fmt.Errorf("挂载 DMG 失败: %s", strings.TrimSpace(string(out)))
		}
		defer func() {
			_ = exec.Command("hdiutil", "detach", "-force", mountDir).Run()
		}()

		mountedApp, err := findExtractedAppBundle(mountDir, preferredAppName)
		if err != nil {
			return "", err
		}
		dst := filepath.Join(extractDir, filepath.Base(mountedApp))
		if out, err := exec.Command("ditto", mountedApp, dst).CombinedOutput(); err != nil {
			return "", fmt.Errorf("复制新版应用失败: %s", strings.TrimSpace(string(out)))
		}
		return dst, nil

	default:
		return "", errors.New("不支持的更新包格式")
	}
}

func findExtractedAppBundle(root, preferredAppName string) (string, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return "", fmt.Errorf("读取更新包内容失败: %w", err)
	}
	var fallback string
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") || strings.EqualFold(name, "__MACOSX") {
			continue
		}
		if strings.HasSuffix(strings.ToLower(name), ".app") {
			full := filepath.Join(root, name)
			if preferredAppName != "" && strings.EqualFold(name, preferredAppName) {
				return full, nil
			}
			if fallback == "" {
				fallback = full
			}
		}
	}
	if fallback != "" {
		return fallback, nil
	}
	return "", errors.New("更新包内未找到 .app 应用")
}

func verifyExtractedAppBundleDarwin(appPath string) error {
	if !fileExists(filepath.Join(appPath, "Contents", "Info.plist")) {
		return errors.New("新版应用缺少 Info.plist")
	}
	macOSDir := filepath.Join(appPath, "Contents", "MacOS")
	entries, err := os.ReadDir(macOSDir)
	if err != nil || len(entries) == 0 {
		return errors.New("新版应用缺少可执行文件")
	}
	// Strip quarantine so Gatekeeper won't block automatic relaunch after update.
	_ = exec.Command("xattr", "-dr", "com.apple.quarantine", appPath).Run()

	if out, err := exec.Command("codesign", "--verify", "--deep", "--strict", appPath).CombinedOutput(); err != nil {
		return fmt.Errorf("新版应用签名校验失败: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func moveOrCopyAppBundle(src, dst string) error {
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	if out, err := exec.Command("ditto", src, dst).CombinedOutput(); err != nil {
		return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	_ = os.RemoveAll(src)
	return nil
}

func resolveSelfUpdateLogPath() string {
	if logsDir, err := mygo.App.Path(mygo.PathLogs); err == nil && strings.TrimSpace(logsDir) != "" {
		_ = os.MkdirAll(logsDir, 0o755)
		return filepath.Join(logsDir, "self-update.log")
	}
	return filepath.Join(os.TempDir(), "la-pluma-self-update.log")
}

func spawnDarwinSelfUpdateHelper(oldPID int, targetApp, stagedApp, backupApp, logFile string) error {
	cmd := exec.Command(
		"/bin/sh",
		"-c",
		darwinSelfUpdateHelperScript,
		"la-pluma-updater",
		strconv.Itoa(oldPID),
		targetApp,
		stagedApp,
		backupApp,
		logFile,
	)
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	return cmd.Start()
}
