import { useState } from 'react'
import { AlertCircle, ArrowRight, CheckCircle2, Download, RefreshCw } from '@/icons'
import { Button } from '@/components/common'
import { Modal } from '@/components/common/Modal'
import { desktopBridge, isDesktopRuntime } from '@/desktop/bridge'
import type { AppUpdateStatus } from '@/services/api'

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
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const currentVersion = status?.currentVersion || ''
  const latestVersion = status?.latestVersion || ''
  const hasUpdate = Boolean(status?.hasUpdate && latestVersion)
  const isDesktop = isDesktopRuntime()
  const canDownloadInApp = Boolean(isDesktop && status?.canAutoInstall && status?.downloadUrl && status?.assetName)
  const externalTarget = status?.downloadUrl || status?.releaseUrl || 'https://github.com/mps233/La-pluma/releases'
  const releasePageUrl = status?.releaseUrl || 'https://github.com/mps233/La-pluma/releases'
  const publishedText = formatPublishedDate(status?.publishedAt)
  const sizeText = formatBytes(status?.assetSize)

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

  const handleDownloadAndOpen = async () => {
    if (!status?.downloadUrl || !status?.assetName || installing) return
    setInstalling(true)
    setFeedback(null)
    try {
      const savedPath = await desktopBridge.downloadAndOpenUpdate(
        status.downloadUrl,
        status.assetName,
        status.checksumsUrl || '',
      )
      setFeedback({
        kind: 'success',
        text: savedPath ? `安装包已下载并打开（${status.assetName}），请拖入「应用程序」完成更新。` : '安装包已打开，请完成安装。',
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '下载更新失败' })
    } finally {
      setInstalling(false)
    }
  }

  const title = hasUpdate ? `发现新版本 v${latestVersion}` : '版本与更新'

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <Button
        variant="ghost"
        size="sm"
        disabled={checking || installing}
        onClick={() => {
          setFeedback(null)
          void onCheckAgain()
        }}
        icon={<RefreshCw className={`h-3.5 w-3.5${checking ? ' motion-safe:animate-spin' : ''}`} aria-hidden="true" />}
      >
        {checking ? '检查中…' : '重新检查'}
      </Button>
      <div className="flex items-center gap-2">
        {hasUpdate && canDownloadInApp ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={installing}
              onClick={() => void openUrl(releasePageUrl)}
            >
              查看发布页
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={installing}
              onClick={() => void handleDownloadAndOpen()}
              icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              {installing ? '正在下载…' : sizeText ? `下载更新 (${sizeText})` : '下载更新'}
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
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="md" footer={footer}>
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
                  ? `发布于 ${publishedText}${status?.assetName ? ` · ${status.assetName}` : ''}`
                  : (status?.assetName || 'GitHub Releases 已有新版可用')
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

        {feedback && (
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
