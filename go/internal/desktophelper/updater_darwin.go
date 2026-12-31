//go:build darwin

package desktophelper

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

	"github.com/mps233/la-pluma/go/internal/app/appupdate"
)

const darwinSelfUpdateHelperScript = `#!/bin/sh
set -u
WAIT_PID="$1"
HELPER_PID="$2"
TARGET_APP="$3"
STAGED_APP="$4"
BACKUP_APP="$5"
LOG_FILE="$6"

exec >>"$LOG_FILE" 2>&1
echo "[$(date '+%Y-%m-%d %H:%M:%S')] starting native self-update wait_pid=$WAIT_PID helper_pid=$HELPER_PID target=$TARGET_APP"

i=0
while kill -0 "$WAIT_PID" 2>/dev/null || kill -0 "$HELPER_PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -eq 60 ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] sending TERM to wait_pid=$WAIT_PID helper_pid=$HELPER_PID"
    kill -TERM "$WAIT_PID" 2>/dev/null || true
    kill -TERM "$HELPER_PID" 2>/dev/null || true
  fi
  if [ "$i" -ge 140 ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] timed out waiting for app exit"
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

func (u *SelfUpdater) resolveAppBundle() (string, error) {
	if bundle := strings.TrimSpace(u.cfg.AppBundle); bundle != "" {
		return validateAppBundlePath(bundle)
	}
	exePath, err := os.Executable()
	if err != nil {
		return "", err
	}
	return resolveAppBundleFromExecutable(exePath)
}

func (u *SelfUpdater) canInstallPlatform() bool {
	targetApp, err := u.resolveAppBundle()
	if err != nil {
		return false
	}
	return verifyDirWritable(filepath.Dir(targetApp)) == nil
}

func (u *SelfUpdater) installAndRestartPlatform(downloadURL, assetName, checksumsURL string) (InstallResult, error) {
	safeName, err := SanitizeUpdateAssetName(assetName)
	if err != nil {
		return InstallResult{}, err
	}
	lowerName := strings.ToLower(safeName)
	if !strings.HasSuffix(lowerName, ".zip") && !strings.HasSuffix(lowerName, ".dmg") {
		return InstallResult{}, errors.New("当前更新包不支持自动覆盖安装")
	}

	targetApp, appErr := u.resolveAppBundle()
	if appErr != nil {
		if u.cfg.OnFallback != nil {
			return u.cfg.OnFallback(downloadURL, safeName, checksumsURL, appErr)
		}
		return InstallResult{}, fmt.Errorf("当前环境无法自动替换应用（%v），请前往发布页下载 DMG 安装", appErr)
	}
	parentDir := filepath.Dir(targetApp)
	if err := verifyDirWritable(parentDir); err != nil {
		reason := fmt.Errorf("应用所在目录无写入权限 (%s)", parentDir)
		if u.cfg.OnFallback != nil {
			return u.cfg.OnFallback(downloadURL, safeName, checksumsURL, reason)
		}
		return InstallResult{}, reason
	}

	workDir, err := os.MkdirTemp("", "la-pluma-update-*")
	if err != nil {
		return InstallResult{}, fmt.Errorf("创建更新临时目录失败: %w", err)
	}
	defer os.RemoveAll(workDir)

	archivePath := filepath.Join(workDir, safeName)
	client := NewUpdateHTTPClient()
	err = DownloadVerifiedUpdateFile(
		context.Background(),
		client,
		downloadURL,
		safeName,
		checksumsURL,
		archivePath,
		func(phase string, downloaded, total int64, percent int, msg string) {
			u.SetProgress(appupdate.InstallProgress{
				Phase:      phase,
				Downloaded: downloaded,
				Total:      total,
				Percent:    percent,
				Message:    msg,
			})
		},
	)
	if err != nil {
		return InstallResult{}, err
	}

	u.SetProgress(appupdate.InstallProgress{Phase: "extracting", Percent: 100, Message: "正在解压并校验新版应用…"})
	extractDir := filepath.Join(workDir, "extracted")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		return InstallResult{}, fmt.Errorf("创建解压目录失败: %w", err)
	}

	extractedApp, err := extractAppBundleDarwin(archivePath, extractDir, filepath.Base(targetApp))
	if err != nil {
		return InstallResult{}, err
	}
	if err := verifyExtractedAppBundleDarwin(extractedApp); err != nil {
		return InstallResult{}, err
	}

	u.SetProgress(appupdate.InstallProgress{Phase: "installing", Percent: 100, Message: "正在准备替换并重启应用…"})
	stamp := time.Now().UnixNano()
	stagedSibling := filepath.Join(parentDir, fmt.Sprintf(".%s.updating-%d", filepath.Base(targetApp), stamp))
	backupSibling := filepath.Join(parentDir, fmt.Sprintf(".%s.backup-%d", filepath.Base(targetApp), stamp))

	if err := moveOrCopyAppBundle(extractedApp, stagedSibling); err != nil {
		_ = os.RemoveAll(stagedSibling)
		return InstallResult{}, fmt.Errorf("准备新版应用失败: %w", err)
	}

	logFile := u.resolveLogPath()
	waitPID := u.cfg.ParentPID
	if waitPID <= 1 {
		waitPID = os.Getpid()
	}
	if err := spawnDarwinSelfUpdateHelper(waitPID, os.Getpid(), targetApp, stagedSibling, backupSibling, logFile); err != nil {
		_ = os.RemoveAll(stagedSibling)
		return InstallResult{}, fmt.Errorf("启动更新重启进程失败: %w", err)
	}

	slog.Default().Info("scheduled macOS native self-update", "target", targetApp, "wait_pid", waitPID, "log", logFile)
	return InstallResult{
		Mode:    "restarting",
		Path:    targetApp,
		Message: "更新已准备就绪，正在自动重启 La Pluma…",
	}, nil
}

func (u *SelfUpdater) resolveLogPath() string {
	if strings.TrimSpace(u.cfg.LogsDir) != "" {
		_ = os.MkdirAll(u.cfg.LogsDir, 0o755)
		return filepath.Join(u.cfg.LogsDir, "self-update.log")
	}
	return filepath.Join(os.TempDir(), "la-pluma-self-update.log")
}

func validateAppBundlePath(bundlePath string) (string, error) {
	resolved, err := filepath.EvalSymlinks(strings.TrimSpace(bundlePath))
	if err != nil {
		resolved = strings.TrimSpace(bundlePath)
	}
	if resolved == "" {
		return "", errors.New("空的应用包路径")
	}
	if strings.Contains(resolved, "/AppTranslocation/") {
		return "", errors.New("应用正运行在临时隔离目录中，请先拖入「应用程序」")
	}
	if !strings.HasSuffix(strings.ToLower(resolved), ".app") {
		return "", errors.New("当前并非从 .app 应用包启动")
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.IsDir() {
		return "", errors.New("应用包目录不存在")
	}
	return resolved, nil
}

func resolveAppBundleFromExecutable(exePath string) (string, error) {
	resolved, err := filepath.EvalSymlinks(strings.TrimSpace(exePath))
	if err != nil {
		resolved = strings.TrimSpace(exePath)
	}
	if resolved == "" {
		return "", errors.New("空的可执行文件路径")
	}
	// Handles both Contents/MacOS/<bin> and Contents/Helpers/<bin>.
	parent := filepath.Dir(resolved)
	contents := filepath.Dir(parent)
	bundle := filepath.Dir(contents)
	if (filepath.Base(parent) != "MacOS" && filepath.Base(parent) != "Helpers") ||
		filepath.Base(contents) != "Contents" {
		return "", errors.New("当前并非从 .app 应用包启动")
	}
	return validateAppBundlePath(bundle)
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
	infoPlist := filepath.Join(appPath, "Contents", "Info.plist")
	if info, err := os.Stat(infoPlist); err != nil || info.IsDir() {
		return errors.New("新版应用缺少 Info.plist")
	}
	macOSDir := filepath.Join(appPath, "Contents", "MacOS")
	entries, err := os.ReadDir(macOSDir)
	if err != nil || len(entries) == 0 {
		return errors.New("新版应用缺少可执行文件")
	}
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

func spawnDarwinSelfUpdateHelper(waitPID, helperPID int, targetApp, stagedApp, backupApp, logFile string) error {
	cmd := exec.Command(
		"/bin/sh",
		"-c",
		darwinSelfUpdateHelperScript,
		"la-pluma-updater",
		strconv.Itoa(waitPID),
		strconv.Itoa(helperPID),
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
