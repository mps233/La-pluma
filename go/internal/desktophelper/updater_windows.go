//go:build windows

package desktophelper

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/mps233/la-pluma/go/internal/app/appupdate"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	winCreateNoWindow        = 0x08000000
	winCreateNewProcessGroup = 0x00000200
)

func resolveWindowsExecutable() (string, error) {
	exePath, err := os.Executable()
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(strings.TrimSpace(exePath))
	if err != nil {
		resolved = strings.TrimSpace(exePath)
	}
	if resolved == "" {
		return "", errors.New("空的可执行文件路径")
	}
	if !strings.HasSuffix(strings.ToLower(resolved), ".exe") {
		return "", errors.New("当前并非从 Windows 可执行程序启动")
	}
	// Reject temporary `go run` / `go test` build outputs.
	dir := filepath.Dir(resolved)
	for d, i := dir, 0; i < 3; d, i = filepath.Dir(d), i+1 {
		if strings.HasPrefix(strings.ToLower(filepath.Base(d)), "go-build") {
			return "", errors.New("当前为开发临时运行环境，不支持自动覆盖更新")
		}
	}
	return resolved, nil
}

func (u *SelfUpdater) canInstallPlatform() bool {
	exePath, err := resolveWindowsExecutable()
	if err != nil {
		return false
	}
	return verifyDirWritable(filepath.Dir(exePath)) == nil
}

func (u *SelfUpdater) installAndRestartPlatform(downloadURL, assetName, checksumsURL string) (InstallResult, error) {
	safeName, err := SanitizeUpdateAssetName(assetName)
	if err != nil {
		return InstallResult{}, err
	}
	lowerName := strings.ToLower(safeName)
	isExe := strings.HasSuffix(lowerName, ".exe")
	isZip := strings.HasSuffix(lowerName, ".zip")
	if !isExe && !isZip {
		return InstallResult{}, errors.New("当前更新包不支持自动覆盖安装")
	}

	targetExe, exeErr := resolveWindowsExecutable()
	if exeErr != nil {
		if u.cfg.OnFallback != nil {
			return u.cfg.OnFallback(downloadURL, safeName, checksumsURL, exeErr)
		}
		return InstallResult{}, fmt.Errorf("当前环境无法自动替换应用（%v），请前往发布页手动下载安装包", exeErr)
	}
	targetDir := filepath.Dir(targetExe)
	if err := verifyDirWritable(targetDir); err != nil {
		reason := fmt.Errorf("应用所在目录无写入权限 (%s)", targetDir)
		if u.cfg.OnFallback != nil {
			return u.cfg.OnFallback(downloadURL, safeName, checksumsURL, reason)
		}
		return InstallResult{}, reason
	}

	workDir, err := os.MkdirTemp("", "la-pluma-update-*")
	if err != nil {
		return InstallResult{}, fmt.Errorf("创建更新临时目录失败: %w", err)
	}
	keepWorkDir := false
	defer func() {
		if !keepWorkDir {
			_ = os.RemoveAll(workDir)
		}
	}()

	downloadPath := filepath.Join(workDir, safeName)
	client := NewUpdateHTTPClient()
	err = DownloadVerifiedUpdateFile(
		context.Background(),
		client,
		downloadURL,
		safeName,
		checksumsURL,
		downloadPath,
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

	waitPID := u.cfg.ParentPID
	if waitPID <= 1 {
		waitPID = os.Getpid()
	}
	plan := windowsSelfUpdatePlan{
		WaitPID:   waitPID,
		HelperPID: os.Getpid(),
		TargetExe: targetExe,
		TargetDir: targetDir,
		WorkDir:   workDir,
		LogFile:   u.resolveLogPath(),
	}

	if isExe {
		u.SetProgress(appupdate.InstallProgress{Phase: "installing", Percent: 100, Message: "正在校验安装包并准备静默更新…"})
		if err := isWindowsPEFile(downloadPath); err != nil {
			return InstallResult{}, err
		}
		plan.Mode = "nsis"
		plan.InstallerPath = downloadPath
	} else {
		u.SetProgress(appupdate.InstallProgress{Phase: "extracting", Percent: 100, Message: "正在解压并校验新版应用…"})
		extractDir := filepath.Join(workDir, "extracted")
		if err := os.MkdirAll(extractDir, 0o755); err != nil {
			return InstallResult{}, fmt.Errorf("创建解压目录失败: %w", err)
		}
		stagedDir, err := extractWindowsZipArchive(downloadPath, extractDir)
		if err != nil {
			return InstallResult{}, err
		}
		plan.Mode = "zip"
		plan.StagedDir = stagedDir
	}

	u.SetProgress(appupdate.InstallProgress{Phase: "installing", Percent: 100, Message: "正在准备替换并重启应用…"})
	scriptPath := filepath.Join(workDir, "apply-update.ps1")
	scriptBody := "\xef\xbb\xbf" + buildWindowsSelfUpdateScript(plan)
	if err := jsonstore.WriteRaw(scriptPath, []byte(scriptBody)); err != nil {
		return InstallResult{}, fmt.Errorf("写入更新脚本失败: %w", err)
	}

	if err := spawnWindowsSelfUpdateHelper(scriptPath); err != nil {
		return InstallResult{}, fmt.Errorf("启动静默更新进程失败: %w", err)
	}

	keepWorkDir = true
	slog.Default().Info("scheduled windows silent self-update", "mode", plan.Mode, "target", targetExe, "wait_pid", waitPID, "log", plan.LogFile)
	return InstallResult{
		Mode:    "restarting",
		Path:    targetExe,
		Message: "更新已准备就绪，正在自动安装并重启 La Pluma…",
	}, nil
}

func resolvePowerShellPath() string {
	if p, err := exec.LookPath("powershell.exe"); err == nil && strings.TrimSpace(p) != "" {
		return p
	}
	const fallback = `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`
	if info, err := os.Stat(fallback); err == nil && !info.IsDir() {
		return fallback
	}
	return "powershell.exe"
}

func spawnWindowsSelfUpdateHelper(scriptPath string) error {
	cmd := exec.Command(
		resolvePowerShellPath(),
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-WindowStyle", "Hidden",
		"-File", scriptPath,
	)
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: winCreateNoWindow | winCreateNewProcessGroup,
	}
	return cmd.Start()
}
