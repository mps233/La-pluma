import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Download, RefreshCw, Share2, SquarePlus } from '@/icons'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useStatusStore } from '@/state'
import { GlassCard } from '@/components/glass'
import { Button, CjkText, IconButton } from '@/components/common'
import { createDocumentBuildCheck } from '@/utils/pwaUpdate'
import { PWA_INSTALL_REQUEST_EVENT } from '@/utils/pwaInstallPrompt'
import { isDesktopRuntime } from '@/desktop/desktopMode'
import { useMobileSheet } from '@/hooks/useMobileSheet'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { brandMarkUrl } from '@/utils/brandAssets'

const IosPwaInstallDrawer = lazy(() => import('./IosPwaInstallDrawer'))

interface BeforeInstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
type WebInstallNavigator = Navigator & {
  standalone?: boolean
  install?: (installUrl?: string, manifestId?: string) => Promise<unknown>
}
const DISMISS_KEY = 'pwa-install-dismissed-at'
const hasDocumentBuildChanged = createDocumentBuildCheck(document, new URL(import.meta.env.BASE_URL, window.location.href))
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (window.navigator as WebInstallNavigator).standalone === true
const isIosDevice = () => /iPad|iPhone|iPod/i.test(window.navigator.userAgent) || (/Macintosh/i.test(window.navigator.userAgent) && window.navigator.maxTouchPoints > 1)
const supportsWebInstall = () => typeof (window.navigator as WebInstallNavigator).install === 'function'
const canInstall = () => window.isSecureContext || ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
const isDesktopViewport = () => window.matchMedia('(min-width: 1024px)').matches
const shouldRemind = () => {
  try { const at = Number(window.localStorage.getItem(DISMISS_KEY)); return !Number.isFinite(at) || at <= 0 || Date.now() - at >= 7 * 86_400_000 } catch { return true }
}
const setDismissed = (save: boolean) => {
  try { if (save) window.localStorage.setItem(DISMISS_KEY, String(Date.now())); else window.localStorage.removeItem(DISMISS_KEY) } catch { /* ignore */ }
}

export default function PWAInstallPrompt() {
  return isDesktopRuntime() ? null : <PWAInstallPromptWeb />
}

function PWAInstallPromptWeb() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [isIos] = useState(isIosDevice)
  const [hasWebInstall] = useState(supportsWebInstall)
  const [showInstallPrompt, setShowInstallPrompt] = useState(() => !isStandalone() && canInstall() && (isIosDevice() || supportsWebInstall()) && shouldRemind())
  const [isInstallExpanded, setIsInstallExpanded] = useState(() => !isDesktopViewport())
  const [isUpdateCollapsed, setIsUpdateCollapsed] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null)
  const lastCheckRef = useRef(0)
  const setStatusMessage = useStatusStore(s => s.setMessage)

  const checkForUpdate = useCallback(() => {
    if (!window.navigator.onLine) return
    const now = Date.now()
    if (now - lastCheckRef.current < 60_000) return
    lastCheckRef.current = now
    if (swRegRef.current) { void swRegRef.current.update().catch(() => {}); return }
    void hasDocumentBuildChanged().then(changed => { if (changed) window.location.reload() }).catch(() => {})
  }, [])

  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    immediate: true,
    onOfflineReady: useCallback(() => { setStatusMessage('界面已准备好；自动化操作仍需连接服务', 'success') }, [setStatusMessage]),
    onRegisteredSW: useCallback((_: string, reg: ServiceWorkerRegistration | undefined) => { swRegRef.current = reg ?? null }, []),
    onRegisterError: useCallback(() => { setStatusMessage('应用安装服务启动失败，请刷新页面重试', 'error') }, [setStatusMessage]),
  })

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') checkForUpdate() }
    window.addEventListener('pageshow', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.removeEventListener('pageshow', onVisible); document.removeEventListener('visibilitychange', onVisible) }
  }, [checkForUpdate])

  useEffect(() => {
    if (isStandalone() || !canInstall()) return
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
      if (shouldRemind()) { setIsInstallExpanded(!isDesktopViewport()); setShowInstallPrompt(true) }
    }
    const onInstalled = () => {
      setDismissed(false); setDeferredPrompt(null); setShowInstallPrompt(false); setIsInstallExpanded(false)
      setStatusMessage('La Pluma 已安装', 'success')
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled) }
  }, [setStatusMessage])

  useEffect(() => {
    const onRequest = () => {
      if (!isStandalone() && canInstall() && (deferredPrompt || hasWebInstall || isIos)) { setShowInstallPrompt(true); setIsInstallExpanded(true) }
    }
    window.addEventListener(PWA_INSTALL_REQUEST_EVENT, onRequest)
    return () => window.removeEventListener(PWA_INSTALL_REQUEST_EVENT, onRequest)
  }, [deferredPrompt, hasWebInstall, isIos])

  const handleInstall = async () => {
    const navInstall = (window.navigator as WebInstallNavigator).install
    if (typeof navInstall === 'function') {
      try {
        await navInstall.call(window.navigator)
        setDismissed(false)
        setDeferredPrompt(null); setShowInstallPrompt(false); setIsInstallExpanded(false)
        return
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setDismissed(true)
          setShowInstallPrompt(false); setIsInstallExpanded(false)
          return
        }
        if (!deferredPrompt) {
          setStatusMessage('未能打开安装窗口，请稍后重试', 'error')
          return
        }
      }
    }
    if (!deferredPrompt) return
    try {
      await deferredPrompt.prompt()
      const { outcome } = await deferredPrompt.userChoice
      setDismissed(outcome === 'dismissed')
      setDeferredPrompt(null); setShowInstallPrompt(false); setIsInstallExpanded(false)
    } catch { setStatusMessage('未能打开安装窗口，请稍后重试', 'error') }
  }

  const handleUpdate = async () => {
    setIsUpdating(true)
    try { await updateServiceWorker(true) } catch { setStatusMessage('更新失败，请检查连接后重试', 'error') } finally { setIsUpdating(false) }
  }

  const isMobileSheet = useMobileSheet()
  const showUpdateCard = needRefresh && !isUpdateCollapsed
  const showInstallCard = !needRefresh && showInstallPrompt && isInstallExpanded
  const showIosInstallDrawer = showInstallCard && isIos && isMobileSheet
  const [iosDrawerEverShown, setIosDrawerEverShown] = useState(showIosInstallDrawer)
  if (showIosInstallDrawer && !iosDrawerEverShown) setIosDrawerEverShown(true)
  const showFloatingCard = showUpdateCard || (showInstallCard && !showIosInstallDrawer)
  const showInstallEntry = !needRefresh && showInstallPrompt && !isInstallExpanded
  const announcement = showUpdateCard ? '发现新版本，可以立即更新' : showInstallPrompt ? (isIos ? '可以将 La Pluma 添加到主屏幕' : '可以安装 La Pluma') : ''
  const logoUrl = brandMarkUrl(useResolvedTheme())
  const dismissInstallPrompt = () => {
    setDismissed(true)
    setShowInstallPrompt(false)
    setIsInstallExpanded(false)
  }

  return (
    <>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>

      {iosDrawerEverShown && (
        <Suspense fallback={null}>
          <IosPwaInstallDrawer open={showIosInstallDrawer} logoUrl={logoUrl} onDismiss={dismissInstallPrompt} />
        </Suspense>
      )}

      {showFloatingCard && (
        <section key={showUpdateCard ? 'update' : 'install'} role="region" aria-labelledby="pwa-prompt-title" aria-busy={showUpdateCard && isUpdating} className="pwa-install-prompt app-pop-in fixed z-50 sm:w-96">
          <GlassCard material="tinted" className="lg-host lg-card app-glass-panel w-full rounded-[var(--app-radius-lg)] bg-[var(--app-surface-muted)] p-4">
            <div className="flex items-start gap-4">
              <img src={logoUrl} alt="" width={44} height={44} aria-hidden="true" className="h-11 w-11 shrink-0" />
              <div className="min-w-0 flex-1">
                <h2 id="pwa-prompt-title" className="text-base font-semibold text-primary"><CjkText>{showUpdateCard ? '发现新版本' : '安装 La Pluma'}</CjkText></h2>
                <p className="mt-1 text-sm leading-6 text-secondary">
                  {showUpdateCard ? '刷新页面后即可使用最新版本。' : isIos ? '添加到主屏幕后，可以像普通应用一样打开。' : '安装到设备后，可以从桌面快速打开。'}
                </p>
                {showInstallCard && isIos && (
                  <ol className="surface-soft mt-3 space-y-2 rounded-lg p-3 text-xs leading-5 text-secondary">
                    <li className="flex items-center gap-2"><Share2 className="h-4 w-4 shrink-0 brand-text" aria-hidden="true" />在 Safari 工具栏中点击“分享”</li>
                    <li className="flex items-center gap-2"><SquarePlus className="h-4 w-4 shrink-0 brand-text" aria-hidden="true" />选择“添加到主屏幕”</li>
                  </ol>
                )}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button
                    variant="primary" size="sm" loading={showUpdateCard && isUpdating} loadingText="更新中..."
                    icon={showUpdateCard ? <RefreshCw className="h-4 w-4" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                    onClick={showUpdateCard ? handleUpdate : handleInstall}
                    disabled={showInstallCard && isIos} className={showInstallCard && isIos ? 'hidden' : ''}
                  >
                    {showUpdateCard ? '立即更新' : '安装'}
                  </Button>
                  <Button
                    variant="secondary" size="sm"
                    onClick={showUpdateCard ? () => setIsUpdateCollapsed(true) : dismissInstallPrompt}
                    className={showInstallCard && isIos ? 'col-span-2' : ''}
                  >
                    稍后
                  </Button>
                </div>
              </div>
            </div>
          </GlassCard>
        </section>
      )}

      {showInstallEntry && (
        <div className="pwa-install-entry app-pop-in fixed z-50">
          <IconButton variant="secondary" size="md" icon={<SquarePlus className="h-5 w-5" aria-hidden="true" />} onClick={() => setIsInstallExpanded(true)} className="pwa-install-entry-button" title="安装 La Pluma" tooltip="安装 La Pluma" aria-label="安装 La Pluma" aria-expanded="false" />
        </div>
      )}

      {needRefresh && isUpdateCollapsed && (
        <div className="pwa-update-chip app-pop-in fixed z-50">
          <Button variant="secondary" size="sm" icon={<RefreshCw className="h-4 w-4 brand-text" aria-hidden="true" />} onClick={() => setIsUpdateCollapsed(false)}>应用更新</Button>
        </div>
      )}
    </>
  )
}
