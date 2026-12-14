import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AndroidNavBack, AndroidNavHome, AndroidNavRecents, Maximize2, Minimize2, Play, Radio, RotateCw, Smartphone } from '@/icons'
import { SmoothPanel } from './common'
import { GlassButton } from '@/components/glass'
import { SpringPresence, useMediaQuery } from '@/components/motion'
import PreviewModeControls, { PreviewAutoStartToggle, PreviewQualityControls } from './PreviewModeControls'
import { captureVideoFrame, waitForVideoFirstFrame } from '../contexts/previewSession'
import { useDashboardPreview } from '../hooks/useDashboardPreview'
import { useScrcpyInput } from '../hooks/useScrcpyInput'
import { maaApi } from '../services/api'
import { usePreviewStore } from '@/state'

const EMULATOR_NAV_ACTIONS = [
  { label: '返回', keycode: 4, command: 'input keyevent 4', Icon: AndroidNavBack },
  { label: '主页', keycode: 3, command: 'input keyevent 3', Icon: AndroidNavHome },
  { label: '多任务', keycode: 187, command: 'input keyevent 187', Icon: AndroidNavRecents },
] as const

const accentBtn = (icon: ReactNode, label: string, onClick: () => void, tinted = true, primary = true) => (
  <GlassButton
    size="sm"
    material={tinted ? 'tinted' : undefined}
    className={tinted ? `lg-host lg-button scrcpy-empty-action min-w-32 ${primary ? 'bg-[var(--app-accent-action)] text-white' : 'bg-[var(--app-surface-muted)] text-[var(--app-text)]'}` : 'scrcpy-empty-action min-w-32'}
    style={tinted && primary ? { height: 36, color: 'var(--app-on-accent)' } : { height: 36 }}
    icon={icon} iconPosition="start" onClick={onClick}
  >
    {label}
  </GlassButton>
)

const DashboardPreviewEntry = memo(function DashboardPreviewEntry() {
  const {
    mode, videoRef, mediaStream, fallbackSnapshot, lastFramePoster = null, captureLastFrame, showLivePreview, inputReady, sendTouch, sendScroll, sendCommand, refreshSnapshot,
    isConnecting, statusText, headerStatusText, connectionStatus, connectionError, reconnectPreview,
  } = useDashboardPreview()
  const setMode = usePreviewStore(s => s.setMode)
  const showSettingLabel = !useMediaQuery('(max-width: 1279px)', false)
  const isPortraitViewport = useMediaQuery('(orientation: portrait)', false)
  const isPortraitMobile = useMediaQuery('(orientation: portrait) and (pointer: coarse), (orientation: portrait) and (max-width: 767px)', false)
  const [commandError, setCommandError] = useState<string | null>(null)
  const [immersiveMode, setImmersiveMode] = useState(false)
  const [immersiveRotation, setImmersiveRotation] = useState<'auto' | 0 | 90 | 270>('auto')
  const [immersivePoster, setImmersivePoster] = useState<string | null>(null)
  const [immersiveAspect, setImmersiveAspect] = useState(16 / 9)
  const syncImmersiveAspect = useCallback((el: HTMLVideoElement | null) => {
    if (el && el.videoWidth > 0 && el.videoHeight > 0) setImmersiveAspect(el.videoWidth / el.videoHeight)
  }, [])
  const pendingKeycodeRef = useRef<number | null>(null)
  const cmdErrTimerRef = useRef<number | null>(null)
  const snapRefreshTimerRef = useRef<number | null>(null)
  const immersiveVideoRef = useRef<HTMLVideoElement | null>(null)
  const immersiveDialogRef = useRef<HTMLDivElement | null>(null)
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const bgStateRef = useRef(new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>())
  const historyEntryRef = useRef(false)
  const previewInput = useScrcpyInput({ enabled: mode === 'live' && showLivePreview, inputReady, sendTouch, sendScroll })
  const posterImage = !showLivePreview ? (lastFramePoster || fallbackSnapshot) : null
  const hasFrame = showLivePreview || Boolean(posterImage)
  const effectiveRotation: 0 | 90 | 270 = !isPortraitViewport
    ? 0
    : immersiveRotation === 'auto'
      ? (isPortraitMobile ? 90 : 0)
      : immersiveRotation
  const useLiveSignalingNav = mode === 'live' && connectionStatus === 'connected' && Boolean(sendCommand)
  const statusDotClass = showLivePreview || Boolean(lastFramePoster) ? 'bg-[var(--app-success)]' : hasFrame ? 'bg-[var(--app-accent)]' : 'bg-[var(--app-text-soft)]'

  const cycleImmersiveRotation = () => {
    setImmersiveRotation(cur => {
      const active = cur === 'auto' ? (isPortraitMobile ? 90 : 0) : cur
      return active === 90 ? 270 : active === 270 ? 0 : 90
    })
  }

  useEffect(() => () => {
    if (cmdErrTimerRef.current !== null) window.clearTimeout(cmdErrTimerRef.current)
    if (snapRefreshTimerRef.current !== null) window.clearTimeout(snapRefreshTimerRef.current)
  }, [])

  const openImmersive = () => {
    if (!hasFrame) return
    syncImmersiveAspect(videoRef.current)
    const transitionPoster = captureLastFrame?.(videoRef.current) || captureVideoFrame(videoRef.current) || lastFramePoster || null
    setImmersivePoster(transitionPoster)
    setImmersiveRotation('auto')
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!historyEntryRef.current) {
      const cur = window.history.state && typeof window.history.state === 'object' ? window.history.state : {}
      window.history.pushState({ ...cur, scrcpyImmersive: true }, '')
      historyEntryRef.current = true
    }
    setImmersiveMode(true)
  }

  const exitImmersive = useCallback(() => {
    setImmersiveMode(false)
    setImmersivePoster(null)
    if (historyEntryRef.current) {
      historyEntryRef.current = false
      window.history.back()
    }
  }, [])

  useLayoutEffect(() => {
    if (!immersiveMode) return
    const dialog = immersiveDialogRef.current
    const prevOverflow = document.body.style.overflow
    const prevOverscroll = document.body.style.overscrollBehavior
    const bgStates = bgStateRef.current
    dialog?.focus({ preventScroll: true })
    bgStates.clear()
    Array.from(document.body.children).forEach(child => {
      if (!(child instanceof HTMLElement) || child === dialog) return
      bgStates.set(child, { inert: child.inert, ariaHidden: child.getAttribute('aria-hidden') })
      child.inert = true
      child.setAttribute('aria-hidden', 'true')
    })
    document.body.style.overflow = 'hidden'
    document.body.style.overscrollBehavior = 'none'

    const onPop = () => {
      historyEntryRef.current = false
      setImmersiveMode(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        exitImmersive()
        return
      }
      if (e.key !== 'Tab' || !dialog) return
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'))
      if (!focusable.length) {
        e.preventDefault()
        dialog.focus({ preventScroll: true })
        return
      }
      if (e.shiftKey && document.activeElement === focusable[0]) {
        e.preventDefault()
        focusable[focusable.length - 1]?.focus()
      } else if (!e.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
        e.preventDefault()
        focusable[0]?.focus()
      }
    }
    window.addEventListener('popstate', onPop)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      document.body.style.overscrollBehavior = prevOverscroll
      bgStates.forEach((st, el) => {
        if (!el.isConnected) return
        el.inert = st.inert
        if (st.ariaHidden === null) el.removeAttribute('aria-hidden')
        else el.setAttribute('aria-hidden', st.ariaHidden)
      })
      bgStates.clear()
      prevFocusRef.current?.focus({ preventScroll: true })
      prevFocusRef.current = null
    }
  }, [exitImmersive, immersiveMode])

  useEffect(() => {
    const overlay = immersiveVideoRef.current
    if (!immersiveMode || !overlay) return
    const stream = mediaStream || (videoRef.current?.srcObject as MediaStream | null)
    let cancelWait: (() => void) | undefined
    if (stream) {
      overlay.srcObject = stream
      void Promise.resolve(overlay.play?.()).catch(() => {})
      cancelWait = waitForVideoFirstFrame(overlay, () => setImmersivePoster(null))
    }
    return () => {
      cancelWait?.()
      if (stream) captureLastFrame?.(overlay)
      overlay.srcObject = null
    }
  }, [captureLastFrame, immersiveMode, mediaStream, videoRef])

  const showNavError = (message: string) => {
    if (cmdErrTimerRef.current !== null) window.clearTimeout(cmdErrTimerRef.current)
    setCommandError(message)
    cmdErrTimerRef.current = window.setTimeout(() => { cmdErrTimerRef.current = null; setCommandError(null) }, 3500)
  }

  const scheduleSnapshotRefresh = () => {
    if (showLivePreview || !refreshSnapshot) return
    if (snapRefreshTimerRef.current !== null) window.clearTimeout(snapRefreshTimerRef.current)
    snapRefreshTimerRef.current = window.setTimeout(() => {
      snapRefreshTimerRef.current = null
      refreshSnapshot()
    }, 350)
  }

  const triggerNavCommand = (keycode: number, command: string) => {
    if (pendingKeycodeRef.current === keycode) return
    pendingKeycodeRef.current = keycode
    void (async () => {
      try {
        if (useLiveSignalingNav && sendCommand) {
          const wsRes = await sendCommand(command)
          if (wsRes.success) {
            setCommandError(null)
            return
          }
        }
        const httpRes = await maaApi.sendPreviewKeyevent(keycode)
        if (httpRes.success) {
          setCommandError(null)
          scheduleSnapshotRefresh()
          return
        }
        showNavError(maaApi.getErrorMessage(httpRes) || '按键发送失败')
      } catch (err: unknown) {
        showNavError(err instanceof Error && err.message ? err.message : '按键发送失败')
      } finally {
        if (pendingKeycodeRef.current === keycode) pendingKeycodeRef.current = null
      }
    })()
  }

  const emptyState = mode === 'off'
    ? { title: '预览已关闭', description: '', action: accentBtn(<Play className="h-3.5 w-3.5" strokeWidth={1.8} />, '启动预览', () => setMode('live')) }
    : mode === 'snapshot'
      ? { title: '等待画面快照', description: '每 10\u00A0秒刷新，仅查看', action: accentBtn(<Radio className="h-3.5 w-3.5" strokeWidth={1.8} />, '改用实时', () => setMode('live'), true, false) }
      : connectionError
        ? { title: '预览连接失败', description: connectionError, action: accentBtn(<RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />, '重试预览', reconnectPreview) }
        : isConnecting
          ? { title: '正在连接实时画面', description: '', action: undefined }
          : { title: '等待实时画面', description: '设备息屏时请先唤醒', action: accentBtn(<RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />, '重试预览', reconnectPreview, false) }

  const liveClass = showLivePreview ? 'is-live' : isConnecting ? 'is-connecting' : ''

  return (
    <>
      <SmoothPanel
        data-dashboard-preview-card data-preview-mode={mode} data-preview-status={statusText}
        data-preview-connection={connectionStatus} data-preview-error={connectionError ?? ''}
        className="dashboard-preview-card" surfaceClassName="automation-monitor-surface dashboard-preview-surface" aria-busy={isConnecting}
      >
      <div className="task-monitor-panel is-compact">
        <div className="scrcpy-device-layout is-compact">
          <div className="space-y-3 min-w-0">
            <div className="scrcpy-view-header dashboard-preview-header is-compact flex items-center justify-between gap-2.5">
              <div className="scrcpy-view-title-row flex min-w-0 items-center gap-2.5">
                <span className={`dashboard-preview-mark ${liveClass}`} aria-hidden="true"><Smartphone className="h-5 w-5" strokeWidth={2} /></span>
                <div className="min-w-0 flex-1">
                  <div className="dashboard-preview-title-line">
                    <h2 className="scrcpy-view-title dashboard-preview-title truncate text-primary">模拟器画面</h2>
                    <span className={`dashboard-preview-status-chip ${liveClass}`} role="status" aria-live="polite" title={statusText}>
                      <span className={`scrcpy-view-status-dot h-1.5 w-1.5 rounded-full ${statusDotClass}`} aria-hidden="true" />
                      <span>{headerStatusText}</span>
                    </span>
                  </div>
                </div>
              </div>
              <div className="dashboard-preview-header-actions flex shrink-0 items-center gap-1.5">
                {mode === 'live' && !showLivePreview && (
                  <button type="button" onClick={reconnectPreview} title="重连预览" aria-label="重连预览" className="dashboard-preview-reconnect">
                    <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />
                  </button>
                )}
                <SpringPresence show={mode !== 'off'} preset="scaleFade" spring="snappy" as="span" className="inline-flex">
                  <PreviewAutoStartToggle />
                </SpringPresence>
              </div>
            </div>

            <div className="dashboard-preview-viewport">
              <div className={`dashboard-preview-device-shell${hasFrame ? ' has-frame' : ''}`}>
                <div
                  data-dashboard-preview-frame
                  className={`scrcpy-video-frame status-border-beam relative flex aspect-video w-full items-center justify-center overflow-hidden ${isConnecting ? 'is-active ' : ''}${hasFrame ? 'is-connected bg-black' : 'is-empty'}`}
                  aria-busy={isConnecting}
                >
                  <video
                    ref={videoRef} autoPlay muted playsInline disablePictureInPicture
                    aria-label={showLivePreview ? '模拟器实时画面' : undefined} aria-hidden={showLivePreview ? undefined : 'true'}
                    aria-disabled={!showLivePreview || !inputReady ? true : undefined}
                    className={`relative h-full w-full bg-black object-contain transform-gpu ${showLivePreview ? 'opacity-100 touch-none select-none' : 'pointer-events-none opacity-0'}`}
                    onPointerDown={previewInput.onPointerDown} onPointerMove={previewInput.onPointerMove} onWheel={previewInput.onWheel}
                    onPointerUp={previewInput.onPointerUp} onPointerCancel={previewInput.onPointerCancel} onLostPointerCapture={previewInput.onLostPointerCapture}
                  />
                  {posterImage && (
                    <img
                      src={posterImage}
                      alt={lastFramePoster ? '模拟器最近一帧画面' : '模拟器画面快照'}
                      width={1280}
                      height={720}
                      draggable={false}
                      className="absolute inset-0 h-full w-full select-none object-contain pointer-events-none"
                    />
                  )}
                  <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
                    <SpringPresence
                      show={mode === 'live' && showLivePreview && !inputReady}
                      preset="slideUp"
                      spring="snappy"
                      className="rounded-md bg-black/70 px-2.5 py-1.5 text-xs text-white/90"
                      role="status"
                    >
                      触控连接中
                    </SpringPresence>
                  </div>
                  <SpringPresence
                    show={!hasFrame}
                    preset="scaleFade"
                    spring="presence"
                    className="scrcpy-empty-state absolute inset-0 flex items-center justify-center px-4 text-center"
                    role={mode === 'live' && connectionError ? 'alert' : 'status'}
                  >
                    <div className="scrcpy-empty-content w-full max-w-sm">
                      <div className="device-preview-empty-icon mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-lg"><Smartphone className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" /></div>
                      <div className="scrcpy-empty-title mb-1 text-sm font-semibold text-primary">{emptyState.title}</div>
                      {emptyState.description && <div className="scrcpy-empty-description mx-auto max-w-md text-xs leading-5 text-secondary">{emptyState.description}</div>}
                      {emptyState.action && <div className="scrcpy-empty-actions mt-3 flex justify-center gap-2">{emptyState.action}</div>}
                    </div>
                  </SpringPresence>
                </div>

                <div className="dashboard-preview-nav-bar" role="toolbar" aria-label="模拟器导航">
                  <div className="dashboard-preview-nav-keys">
                    {EMULATOR_NAV_ACTIONS.map(({ label, keycode, command, Icon }) => (
                      <button
                        key={label}
                        type="button"
                        className="dashboard-preview-nav-btn"
                        aria-label={label}
                        title={label}
                        onClick={() => triggerNavCommand(keycode, command)}
                      >
                        <Icon size={14} className="shrink-0" strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  {hasFrame && (
                    <button
                      type="button"
                      className="dashboard-preview-nav-btn dashboard-preview-nav-fullscreen"
                      onClick={openImmersive}
                      title="全屏"
                      aria-label="全屏"
                    >
                      <Maximize2 size={13.5} className="shrink-0" strokeWidth={1.85} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>
            {commandError && (
              <p className="dashboard-preview-nav-error" role="alert" aria-live="polite">{commandError}</p>
            )}

            <div className="dashboard-preview-settings">
              <div className="dashboard-preview-setting-row">
                <SpringPresence show={showSettingLabel} preset="inlineLabel" spring="snappy" as="span" className="dashboard-preview-setting-label">
                  预览模式
                </SpringPresence>
                <PreviewModeControls />
              </div>
              <SpringPresence show={mode === 'live'} preset="collapse" spring="collapse" presenceKey="dashboard-preview-quality-row">
                <div className="dashboard-preview-setting-row">
                  <SpringPresence show={showSettingLabel} preset="inlineLabel" spring="snappy" as="span" className="dashboard-preview-setting-label">
                    画面帧率
                  </SpringPresence>
                  <PreviewQualityControls />
                </div>
              </SpringPresence>
            </div>
          </div>
        </div>
      </div>
      </SmoothPanel>

      {immersiveMode && createPortal(
        <div
          ref={immersiveDialogRef}
          data-scrcpy-immersive-layer="true"
          role="dialog"
          aria-modal="true"
          aria-label="模拟器沉浸预览"
          tabIndex={-1}
          className="dashboard-preview-immersive-layer fixed inset-0 z-[9999] bg-black outline-none"
        >
          <div className="dashboard-preview-immersive-stage" data-rotation={String(effectiveRotation)}>
            <div className="dashboard-preview-immersive-viewport">
              <div className="dashboard-preview-immersive-frame" style={{ '--immersive-aspect': String(immersiveAspect) } as CSSProperties}>
                <video
                  ref={immersiveVideoRef}
                  autoPlay
                  muted
                  playsInline
                  disablePictureInPicture
                  data-video-rotation={effectiveRotation || undefined}
                  aria-label={showLivePreview ? '模拟器沉浸画面' : undefined}
                  aria-hidden={showLivePreview ? undefined : 'true'}
                  aria-disabled={!showLivePreview || !inputReady ? true : undefined}
                  className={`h-full w-full bg-black object-contain transform-gpu ${showLivePreview ? 'opacity-100 touch-none select-none' : 'pointer-events-none opacity-0'}`}
                  onLoadedMetadata={e => syncImmersiveAspect(e.currentTarget)}
                  onResize={e => syncImmersiveAspect(e.currentTarget)}
                  onPointerDown={previewInput.onPointerDown}
                  onPointerMove={previewInput.onPointerMove}
                  onWheel={previewInput.onWheel}
                  onPointerUp={previewInput.onPointerUp}
                  onPointerCancel={previewInput.onPointerCancel}
                  onLostPointerCapture={previewInput.onLostPointerCapture}
                />
                {showLivePreview && immersivePoster && (
                  <img src={immersivePoster} alt="模拟器过渡画面" width={1280} height={720} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain" />
                )}
                {!showLivePreview && posterImage && (
                  <img src={posterImage} alt="模拟器沉浸快照" width={1280} height={720} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain" />
                )}
                {mode === 'live' && showLivePreview && !inputReady && (
                  <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2.5 py-1.5 text-xs text-white/90" role="status">
                    触控连接中
                  </div>
                )}
                {commandError && (
                  <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-black/80 px-3 py-1.5 text-xs text-[var(--app-danger-text)]" role="alert" aria-live="polite">
                    {commandError}
                  </div>
                )}
              </div>
            </div>
            <div className="dashboard-preview-immersive-bar" role="toolbar" aria-label="沉浸预览控制">
              {EMULATOR_NAV_ACTIONS.map(({ label, keycode, command, Icon }) => (
                <button
                  key={label}
                  type="button"
                  className="dashboard-preview-immersive-btn"
                  aria-label={label}
                  title={label}
                  onClick={() => triggerNavCommand(keycode, command)}
                >
                  <Icon size={16} className="shrink-0" strokeWidth={1.8} aria-hidden="true" />
                </button>
              ))}
              <span className="dashboard-preview-immersive-divider" aria-hidden="true" />
              {isPortraitViewport && (
                <button
                  type="button"
                  className="dashboard-preview-immersive-btn"
                  onClick={cycleImmersiveRotation}
                  title="旋转画面"
                  aria-label="旋转画面"
                >
                  <RotateCw size={15} className="shrink-0" strokeWidth={1.85} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="dashboard-preview-immersive-btn"
                onClick={exitImmersive}
                title="退出全屏"
                aria-label="退出全屏"
              >
                <Minimize2 size={15} className="shrink-0" strokeWidth={1.85} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
})

export default DashboardPreviewEntry
