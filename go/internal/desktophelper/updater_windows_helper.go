package desktophelper

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const maxWindowsUpdateExtractBytes = 512 << 20 // 512 MiB safety cap against zip bombs

type windowsSelfUpdatePlan struct {
	WaitPID       int
	HelperPID     int
	Mode          string // "nsis" | "zip"
	TargetExe     string
	TargetDir     string
	InstallerPath string // used when Mode == "nsis"
	StagedDir     string // used when Mode == "zip"
	WorkDir       string
	LogFile       string
}

func isWindowsPEFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("无法读取安装包: %w", err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() || info.Size() < 64 {
		return errors.New("安装包文件不完整")
	}
	var magic [2]byte
	if _, err := io.ReadFull(f, magic[:]); err != nil {
		return fmt.Errorf("读取安装包头部失败: %w", err)
	}
	if magic[0] != 'M' || magic[1] != 'Z' {
		return errors.New("安装包格式无效（非 Windows 可执行程序）")
	}
	return nil
}

func extractWindowsZipArchive(archivePath, extractDir string) (string, error) {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return "", fmt.Errorf("打开更新压缩包失败: %w", err)
	}
	defer zr.Close()

	absRoot, err := filepath.Abs(extractDir)
	if err != nil {
		return "", fmt.Errorf("解析解压目录失败: %w", err)
	}
	var totalBytes int64
	for _, f := range zr.File {
		rel := strings.TrimLeft(filepath.ToSlash(f.Name), "/")
		if rel == "" {
			continue
		}
		dest := filepath.Join(absRoot, filepath.FromSlash(rel))
		cleanRel, relErr := filepath.Rel(absRoot, dest)
		if relErr != nil || !filepath.IsLocal(cleanRel) {
			return "", fmt.Errorf("更新包包含非法路径: %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(dest, 0o755); err != nil {
				return "", fmt.Errorf("创建解压子目录失败: %w", err)
			}
			continue
		}
		if f.Mode()&os.ModeSymlink != 0 {
			continue
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return "", fmt.Errorf("创建目标目录失败: %w", err)
		}
		rc, err := f.Open()
		if err != nil {
			return "", fmt.Errorf("读取更新包条目失败: %w", err)
		}
		out, err := os.OpenFile(dest, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
		if err != nil {
			_ = rc.Close()
			return "", fmt.Errorf("写入更新文件失败: %w", err)
		}
		n, copyErr := io.Copy(out, io.LimitReader(rc, maxWindowsUpdateExtractBytes-totalBytes+1))
		closeErr := out.Close()
		_ = rc.Close()
		if copyErr != nil {
			return "", fmt.Errorf("解压更新文件失败: %w", copyErr)
		}
		if closeErr != nil {
			return "", fmt.Errorf("关闭解压文件失败: %w", closeErr)
		}
		totalBytes += n
		if totalBytes > maxWindowsUpdateExtractBytes {
			return "", errors.New("更新包解压体积超出安全限制")
		}
	}
	return findWindowsExtractedRoot(absRoot)
}

func findWindowsExtractedRoot(extractDir string) (string, error) {
	hasExe := func(dir string) bool {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return false
		}
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			lower := strings.ToLower(e.Name())
			if lower == "la pluma.exe" || (strings.HasSuffix(lower, ".exe") && !strings.Contains(lower, "uninstall") && !strings.Contains(lower, "setup")) {
				return true
			}
		}
		return false
	}
	if hasExe(extractDir) {
		return extractDir, nil
	}
	entries, err := os.ReadDir(extractDir)
	if err != nil {
		return "", fmt.Errorf("读取解压目录失败: %w", err)
	}
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") || strings.EqualFold(e.Name(), "__MACOSX") {
			continue
		}
		sub := filepath.Join(extractDir, e.Name())
		if hasExe(sub) {
			return sub, nil
		}
	}
	return "", errors.New("更新包内未找到 La Pluma 可执行文件")
}

func psSingleQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}

func buildWindowsSelfUpdateScript(plan windowsSelfUpdatePlan) string {
	var b strings.Builder
	b.WriteString("$ErrorActionPreference = 'Stop'\n")
	fmt.Fprintf(&b, "$waitPid = %d\n", plan.WaitPID)
	fmt.Fprintf(&b, "$helperPid = %d\n", plan.HelperPID)
	fmt.Fprintf(&b, "$mode = %s\n", psSingleQuote(plan.Mode))
	fmt.Fprintf(&b, "$targetExe = %s\n", psSingleQuote(plan.TargetExe))
	fmt.Fprintf(&b, "$targetDir = %s\n", psSingleQuote(plan.TargetDir))
	fmt.Fprintf(&b, "$installerPath = %s\n", psSingleQuote(plan.InstallerPath))
	fmt.Fprintf(&b, "$stagedDir = %s\n", psSingleQuote(plan.StagedDir))
	fmt.Fprintf(&b, "$workDir = %s\n", psSingleQuote(plan.WorkDir))
	fmt.Fprintf(&b, "$logFile = %s\n", psSingleQuote(plan.LogFile))
	b.WriteString(`
function Write-UpdateLog([string]$msg) {
  try {
    $line = "[" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "] " + $msg
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
  } catch {}
}

Write-UpdateLog ("starting windows self-update mode=" + $mode + " wait_pid=" + $waitPid + " target=" + $targetExe)

try {
  $pids = @($waitPid, $helperPid) | Where-Object { $_ -gt 1 } | Select-Object -Unique
  $deadline = (Get-Date).AddSeconds(25)
  $forceAt = (Get-Date).AddSeconds(10)
  $forced = $false
  while ((Get-Date) -lt $deadline) {
    $alive = $false
    foreach ($p in $pids) {
      if (Get-Process -Id $p -ErrorAction SilentlyContinue) {
        $alive = $true
      }
    }
    if (-not $alive) { break }
    if (-not $forced -and (Get-Date) -ge $forceAt) {
      $forced = $true
      Write-UpdateLog "forcing remaining app process exit"
      foreach ($p in $pids) {
        Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
      }
    }
    Start-Sleep -Milliseconds 200
  }

  Start-Sleep -Milliseconds 400

  # Stop bundled adb.exe running out of $targetDir so replacing adb\adb.exe succeeds cleanly.
  Get-Process -Name 'adb' -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      if ($_.Path -and $_.Path.StartsWith($targetDir, [System.StringComparison]::OrdinalIgnoreCase)) {
        Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  }
  Start-Sleep -Milliseconds 200

  if ($mode -eq 'nsis') {
    Write-UpdateLog ("running silent NSIS installer: " + $installerPath)
    $proc = Start-Process -FilePath $installerPath -ArgumentList ("/S /D=" + $targetDir) -PassThru -Wait -WindowStyle Hidden
    if ($null -eq $proc -or $proc.ExitCode -ne 0) {
      $code = if ($null -eq $proc) { -1 } else { $proc.ExitCode }
      Write-UpdateLog ("NSIS silent installer failed with exit code " + $code)
      exit 1
    }
    Write-UpdateLog "NSIS silent install complete"
  } elseif ($mode -eq 'zip') {
    Write-UpdateLog ("applying staged zip update from " + $stagedDir)
    Get-ChildItem -LiteralPath $stagedDir -Force | ForEach-Object {
      $dst = Join-Path $targetDir $_.Name
      if ($_.PSIsContainer) {
        if (Test-Path -LiteralPath $dst) {
          Remove-Item -LiteralPath $dst -Recurse -Force -ErrorAction SilentlyContinue
        }
        Copy-Item -LiteralPath $_.FullName -Destination $targetDir -Recurse -Force
      } else {
        Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
      }
    }
    Write-UpdateLog "zip update copy complete"
  } else {
    Write-UpdateLog ("unsupported update mode: " + $mode)
    exit 1
  }

  $launchExe = $targetExe
  if (-not (Test-Path -LiteralPath $launchExe)) {
    $alt = Join-Path (Join-Path $targetDir 'La Pluma') (Split-Path -Leaf $targetExe)
    if (Test-Path -LiteralPath $alt) {
      $launchExe = $alt
    }
  }
  if (Test-Path -LiteralPath $launchExe) {
    $launchDir = Split-Path -Parent $launchExe
    $launched = $false
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      try {
        Write-UpdateLog ("relaunching " + $launchExe + " (attempt " + $attempt + ")")
        Start-Process -FilePath $launchExe -WorkingDirectory $launchDir
        $launched = $true
        break
      } catch {
        Write-UpdateLog ("relaunch attempt " + $attempt + " failed: " + $_.Exception.Message)
        Start-Sleep -Milliseconds 500
      }
    }
    if (-not $launched) {
      Write-UpdateLog "all relaunch attempts failed"
    }
  } else {
    Write-UpdateLog ("relaunch skipped: target executable not found at " + $launchExe)
  }
} catch {
  Write-UpdateLog ("self-update error: " + $_.Exception.Message)
  exit 1
} finally {
  if ($workDir -and (Test-Path -LiteralPath $workDir)) {
    Start-Sleep -Milliseconds 300
    Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
`)
	return b.String()
}
