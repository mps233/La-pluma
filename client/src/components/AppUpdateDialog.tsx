import { useEffect, useState } from 'react'
import { AlertCircle, ArrowRight, CheckCircle2, Download, RefreshCw } from '@/icons'
import { Button } from '@/components/common'
import { Modal } from '@/components/common/Modal'
import { desktopBridge, isDesktopRuntime, type UpdateProgress } from '@/desktop/bridge'
import { getAppUpdateProgress, getAppUpdateStatus, installAppUpdate, type AppUpdateStatus } from '@/services/api'

interface AppUpdateDialogProps {
  isOpen: boolean
  onClose: () => void
  status: AppUpdateStatus | null
  checking: boolean
  onCheckAgain: () => Promise<void>
  brandMark: string
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function formatPublishedDate(raw?: string): string {
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

export default function AppUpdateDialog({
  isOpen,
  onClose,
  status,
  checking,
  onCheckAgain,
  brandMark,
}: AppUpdateDialogProps) {
  const [installing, setInstalling] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [progress, setProgress] = useState<UpdateProgress | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const currentVersion = status?.currentVersion || ''
  const latestVersion = status?.latestVersion || ''
  const hasUpdate = Boolean(status?.hasUpdate && latestVersion)
  const isDesktop = isDesktopRuntime()
  const installTargetUrl = status?.installUrl || status?.downloadUrl || ''
  const installTargetName = status?.installAssetName || status?.assetName || ''
  const installTargetSize = status?.installAssetSize || status?.assetSize
  const canDesktopAutoUpdate = Boolean(isDesktop && status?.canAutoInstall && installTargetUrl && installTargetName)
  const canRemoteAutoUpdate = Boolean(!isDesktop && status?.canRemoteInstall)
  const canAutoUpdate = canDesktopAutoUpdate || canRemoteAutoUpdate
  const externalTarget = status?.downloadUrl || status?.releaseUrl || 'https://github.com/mps233/La-pluma/releases'
  const releasePageUrl = status?.releaseUrl || 'https://github.com/mps233/La-pluma/releases'
  const publishedText = formatPublishedDate(status?.publishedAt)
  const sizeText = formatBytes(canAutoUpdate ? installTargetSize : status?.assetSize)
  const busy = installing || restarting

  // Desktop bridge live progress polling.
  useEffect(() => {
    if (!installing || !isDesktop) return
    let active = true
    const poll = () => {
      void desktopBridge.getUpdateProgress().then(next => {
        if (active && next) setProgress(next)
      }).catch(() => undefined)
    }
    poll()
    const timer = window.setInterval(poll, 160)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [installing, isDesktop])

  // Remote HTTP live progress polling (for mobile PWA / remote browser controlling Mac host).
  useEffect(() => {
    if (!installing || isDesktop) return
    let active = true
    let sawRestarting = false
    const poll = async () => {
      try {
        const res = await getAppUpdateProgress()
        if (!active || !res?.success || !res.data) return
        const p = res.data
        setProgress(p)
        if (p.phase === 'restarting') {
          sawRestarting = true
          setRestarting(true)
          setInstalling(false)
          setFeedback({
            kind: 'success',
            text: p.message || 'Mac 端更新已就绪，正在自动重启，稍后将自动重连…',
          })
          return
        }
        if (p.phase === 'error') {
          setInstalling(false)
          setProgress(null)
          setFeedback({ kind: 'error', text: p.error || p.message || '远程更新失败' })
          return
        }
        if (!p.active && p.phase === 'idle') {
          setInstalling(false)
          setProgress(null)
          if (p.message) setFeedback({ kind: 'success', text: p.message })
        }
      } catch {
        // When the Mac host exits to swap bundles, requests briefly fail; transition to reconnecting.
        if (!active) return
        if (sawRestarting) return
        setRestarting(true)
        setInstalling(false)
        setProgress({ phase: 'restarting', percent: 100, message: '服务端正在重启，等待重新连接…' })
        setFeedback({ kind: 'success', text: '服务端正在自动重启，等待重新连接…' })
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 250)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [installing, isDesktop])

  // After a remote restart starts, wait for the host to come back on the new version and reload PWA.
  useEffect(() => {
    if (!restarting || isDesktop) return
    let active = true
    let attempts = 0
    const timer = window.setInterval(() => {
      attempts += 1
      if (attempts > 30) {
        if (active) {
          setRestarting(false)
          setFeedback({ kind: 'error', text: '等待服务端重启超时，请手动刷新页面确认版本。' })
        }
        window.clearInterval(timer)
        return
      }
      void getAppUpdateStatus(true)
        .then(res => {
          if (!active || !res?.success || !res.data) return
          const cur = res.data.currentVersion
          if (cur && cur !== currentVersion) {
            window.clearInterval(timer)
            setFeedback({ kind: 'success', text: `服务端已更新至 v${cur}，正在刷新界面…` })
            window.setTimeout(() => window.location.reload(), 650)
          }
        })
        .catch(() => undefined)
    }, 2000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [restarting, isDesktop, currentVersion])

  // Attach to an already running remote update if dialog is reopened mid-flight.
  useEffect(() => {
    if (!isOpen || isDesktop || !canRemoteAutoUpdate || busy) return
    let active = true
    void getAppUpdateProgress()
      .then(res => {
        if (!active || !res?.success || !res.data) return
        if (res.data.active) {
          setProgress(res.data)
          if (res.data.phase === 'restarting') setRestarting(true)
          else setInstalling(true)
        }
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [isOpen, isDesktop, canRemoteAutoUpdate, busy])

  const openUrl = async (url: string) => {
    setFeedback(null)
    if (isDesktop) {
      try {
        await desktopBridge.openExternal(url)
        return
      } catch (err) {
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '无法打开外部链接' })
        return
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleInstallAndRestart = async () => {
    if (busy) return
    if (canDesktopAutoUpdate) {
      if (!installTargetUrl || !installTargetName) return
      setInstalling(true)
      setFeedback(null)
      setProgress({ phase: 'downloading', percent: 0, message: '正在准备下载更新…' })
      try {
        const result = await desktopBridge.installAndRestartUpdate(
          installTargetUrl,
          installTargetName,
          status?.checksumsUrl || '',
        )
        if (result?.mode === 'restarting') {
          setRestarting(true)
          setProgress({ phase: 'restarting', percent: 100, message: result.message })
          setFeedback({
            kind: 'success',
            text: result.message || '更新已准备就绪，正在自动重启 La Pluma…',
          })
        } else {
          setProgress(null)
          setFeedback({
            kind: 'success',
            text: result?.message || '安装包已打开，请完成安装。',
          })
        }
      } catch (err) {
        setProgress(null)
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '更新失败' })
      } finally {
        setInstalling(false)
      }
      return
    }

    if (canRemoteAutoUpdate) {
      setInstalling(true)
      setFeedback(null)
      setProgress({ phase: 'downloading', percent: 0, message: '正在通知服务端下载更新…' })
      try {
        const res = await installAppUpdate()
        if (!res?.success) {
          setInstalling(false)
          setProgress(null)
          setFeedback({ kind: 'error', text: res?.message || '启动远程更新失败' })
        } else if (res.data?.progress) {
          setProgress(res.data.progress)
        }
      } catch (err) {
        setInstalling(false)
        setProgress(null)
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '启动远程更新失败' })
      }
    }
  }

  const progressLabel = (() => {
    if (!progress || progress.phase === 'idle') return ''
    if (progress.phase === 'downloading') {
      const pct = typeof progress.percent === 'number' && progress.total ? `${progress.percent}%` : ''
      return pct ? `正在下载 ${pct}` : '正在下载…'
    }
    if (progress.phase === 'verifying') return '正在校验…'
    if (progress.phase === 'extracting') return '正在解压…'
    if (progress.phase === 'installing') return '正在安装…'
    if (progress.phase === 'restarting') return '正在重启…'
    return '正在更新…'
  })()

  const title = hasUpdate ? `发现新版本 v${latestVersion}` : '版本与更新'

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <Button
        variant="ghost"
        size="sm"
        disabled={checking || busy}
        onClick={() => {
          setFeedback(null)
          void onCheckAgain()
        }}
        icon={<RefreshCw className={`h-3.5 w-3.5${checking ? ' motion-safe:animate-spin' : ''}`} aria-hidden="true" />}
      >
        {checking ? '检查中…' : '重新检查'}
      </Button>
      <div className="flex items-center gap-2">
        {hasUpdate && canAutoUpdate ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void openUrl(releasePageUrl)}
            >
              查看发布页
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              disabled={busy}
              onClick={() => void handleInstallAndRestart()}
              icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              {busy
                ? (progressLabel || '正在更新…')
                : canRemoteAutoUpdate
                  ? (sizeText ? `远程更新并重启 (${sizeText})` : '远程更新并重启')
                  : (sizeText ? `更新并重启 (${sizeText})` : '更新并重启')}
            </Button>
          </>
        ) : hasUpdate ? (
          <Button
            variant="primary"
            size="sm"
            onClick={() => void openUrl(externalTarget)}
            icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            前往下载
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={onClose}>
            知道了
          </Button>
        )}
      </div>
    </div>
  )

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!restarting) onClose() }} title={title} size="md" footer={footer}>
      <div className="flex flex-col gap-3.5">
        <div className="surface-soft flex items-center gap-3 rounded-xl p-3">
          <img src={brandMark} alt="" width={36} height={36} className="h-9 w-9 shrink-0 object-contain" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[var(--app-text)]">La Pluma</span>
              {currentVersion && (
                <span className="rounded-full bg-[var(--app-surface-muted)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--app-text-muted)]">
                  v{currentVersion}
                </span>
              )}
              {hasUpdate && (
                <>
                  <ArrowRight className="h-3 w-3 text-[var(--app-text-soft)]" aria-hidden="true" />
                  <span className="rounded-full bg-[var(--app-accent-soft)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--app-accent-strong)]">
                    v{latestVersion}
                  </span>
                </>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--app-text-soft)]">
              {hasUpdate
                ? publishedText
                  ? `发布于 ${publishedText}${installTargetName ? ` · ${installTargetName}` : ''}`
                  : (installTargetName || 'GitHub Releases 已有新版可用')
                : status?.checkError
                  ? status.checkError
                  : '当前已是最新版本'}
            </p>
          </div>
          {!hasUpdate && !status?.checkError && (
            <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-[var(--app-success-text)]" aria-hidden="true" />
          )}
          {status?.checkError && (
            <AlertCircle className="h-4.5 w-4.5 shrink-0 text-[var(--app-warning-text)]" aria-hidden="true" />
          )}
        </div>

        {hasUpdate && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[var(--app-text-muted)]">更新内容</span>
            <div className="surface-soft max-h-56 overflow-y-auto rounded-xl p-3 text-xs leading-relaxed whitespace-pre-wrap text-[var(--app-text-muted)]">
              {status?.notes?.trim() || '本次发布未附带详细说明，可前往发布页查看变更记录。'}
            </div>
          </div>
        )}

        {busy && progress && (
          <div className="surface-soft flex flex-col gap-2 rounded-xl px-3 py-2.5" role="status">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--app-text)]">
                {progress.message || progressLabel}
              </span>
              <span className="tabular-nums text-[var(--app-text-soft)]">
                {progress.phase === 'downloading' && progress.total
                  ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)}`
                  : typeof progress.percent === 'number'
                    ? `${progress.percent}%`
                    : ''}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--app-surface-muted)]">
              <div
                className="h-full rounded-full bg-[var(--app-accent)] transition-[width] duration-150 ease-out"
                style={{ width: `${Math.max(4, Math.min(100, progress.percent ?? 0))}%` }}
              />
            </div>
          </div>
        )}

        {feedback && !installing && (
          <div
            role="status"
            className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
              feedback.kind === 'success' ? 'status-success' : 'status-danger'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>
    </Modal>
  )
}
