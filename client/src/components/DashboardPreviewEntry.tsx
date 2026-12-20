import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import {
  AlertTriangle,
  AndroidNavBack,
  AndroidNavHome,
  AndroidNavRecents,
  Camera,
  Check,
  ChevronsUpDown,
  ClipboardPaste,
  Download,
  LandscapeRotate,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Play,
  RotateCw,
  Send,
  SmartphoneLandscape,
  X,
} from '@/icons'
import { SmoothPanel } from './common'
import {
  GlassButton,
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/glass'
import { SpringPresence, useMediaQuery } from '@/components/motion'
import { captureVideoFrame, waitForVideoFirstFrame } from '../contexts/previewSession'
import { useDashboardPreview } from '../hooks/useDashboardPreview'
import { useScrcpyInput } from '../hooks/useScrcpyInput'
import { maaApi } from '../services/api'
import { previewQualityPresets, usePreviewStore, type PreviewQuality } from '@/state'

const EMULATOR_NAV_ACTIONS = [
  { label: '返回', keycode: 4, command: 'input keyevent 4', Icon: AndroidNavBack },
  { label: '主页', keycode: 3, command: 'input keyevent 3', Icon: AndroidNavHome },
  { label: '多任务', keycode: 187, command: 'input keyevent 187', Icon: AndroidNavRecents },
] as const

const QUALITY_MENU_ITEMS: ReadonlyArray<{
  key: Exclude<PreviewQuality, 'custom'>
  label: string
  subtitle: string
}> = [
  { key: 'power', label: previewQualityPresets.power.label, subtitle: '30fps · 720p' },
  { key: 'smooth', label: previewQualityPresets.smooth.label, subtitle: '60fps · 960p' },
  { key: 'balanced', label: previewQualityPresets.balanced.label, subtitle: '45fps · 1280p' },
  { key: 'crisp', label: previewQualityPresets.crisp.label, subtitle: '60fps · 1600p' },
  { key: 'ultra', label: previewQualityPresets.ultra.label, subtitle: '60fps · 1920p' },
]

const DashboardPreviewEntry = memo(function DashboardPreviewEntry() {
  const {
    mode, videoRef, mediaStream, fallbackSnapshot, lastFramePoster = null, captureLastFrame, showLivePreview, inputReady, sendTouch, sendScroll, sendCommand, refreshSnapshot,
    isConnecting, statusText, headerStatusText, connectionStatus, connectionError, reconnectPreview,
  } = useDashboardPreview()
  const setMode = usePreviewStore(s => s.setMode)
  const quality = usePreviewStore(s => s.quality)
  const setQuality = usePreviewStore(s => s.setQuality)
  const autoStart = usePreviewStore(s => s.autoStart)
  const setAutoStart = usePreviewStore(s => s.setAutoStart)

  const isPortraitViewport = useMediaQuery('(orientation: portrait)', false)
  const isPortraitMobile = useMediaQuery('(orientation: portrait) and (pointer: coarse), (orientation: portrait) and (max-width: 767px)', false)
  const isTouchCompact = useMediaQuery('(pointer: coarse), (max-width: 767px)', false)

  const [commandError, setCommandError] = useState<string | null>(null)
  const [immersiveMode, setImmersiveMode] = useState(false)
  const [immersiveRotation, setImmersiveRotation] = useState<'auto' | 0 | 90 | 270>('auto')
  const [immersivePoster, setImmersivePoster] = useState<string | null>(null)
  const [immersiveAspect, setImmersiveAspect] = useState(16 / 9)
  const [clipboardOpen, setClipboardOpen] = useState(false)
  const [clipboardText, setClipboardText] = useState('')
  const [clipboardBusy, setClipboardBusy] = useState(false)
  const [clipboardNotice, setClipboardNotice] = useState<{ text: string; isError?: boolean } | null>(null)
  const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null)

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
  const isSnapshotVisible = mode === 'snapshot' && Boolean(posterImage) && !showLivePreview
  const hasError = mode === 'live' && Boolean(connectionError) && !isConnecting && !showLivePreview
  const effectiveRotation: 0 | 90 | 270 = !isPortraitViewport
    ? 0
    : immersiveRotation === 'auto'
      ? (isPortraitMobile ? 90 : 0)
      : immersiveRotation
  const useLiveSignalingNav = mode === 'live' && connectionStatus === 'connected' && Boolean(sendCommand)

  const stateToneClass = showLivePreview || Boolean(lastFramePoster)
    ? 'is-live'
    : hasError
      ? 'is-error'
      : isConnecting
        ? 'is-connecting'
        : isSnapshotVisible
          ? 'is-snapshot'
          : ''

  const statusDotClass = showLivePreview || Boolean(lastFramePoster)
    ? 'bg-[var(--app-success)]'
    : hasError
      ? 'bg-[var(--app-danger)]'
      : isConnecting
        ? 'bg-[var(--app-warning)]'
        : isSnapshotVisible
          ? 'bg-[var(--app-accent)]'
          : 'bg-[var(--app-text-soft)]'

  const qualityLabel = quality === 'custom' ? '自定义' : previewQualityPresets[quality].label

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
    if (mode === 'off') {
      setMode('live')
    }
    if (hasFrame) {
      syncImmersiveAspect(videoRef.current)
      const transitionPoster = captureLastFrame?.(videoRef.current) || captureVideoFrame(videoRef.current) || lastFramePoster || null
      setImmersivePoster(transitionPoster)
    } else {
      setImmersivePoster(null)
    }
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

  const triggerSnapshotMode = () => {
    if (mode === 'snapshot') refreshSnapshot()
    else setMode('snapshot')
  }

  const handlePullClipboard = async () => {
    if (clipboardBusy) return
    setClipboardBusy(true)
    setClipboardNotice(null)
    try {
      const res = await maaApi.getClipboard()
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      const text = res.data?.text ?? ''
      setClipboardText(text)
      if (text) {
        try { await navigator.clipboard?.writeText(text) } catch { /* ignore clipboard permission */ }
        setClipboardNotice({ text: '已读取模拟器剪贴板' })
      } else {
        setClipboardNotice({ text: '模拟器剪贴板为空' })
      }
    } catch (err: unknown) {
      setClipboardNotice({ text: err instanceof Error ? err.message : '读取失败', isError: true })
    } finally {
      setClipboardBusy(false)
    }
  }

  const handleReadLocalClipboard = async () => {
    try {
      const text = await navigator.clipboard?.readText()
      if (text) {
        setClipboardText(text)
        setClipboardNotice({ text: '已从本机剪贴板填入' })
      } else {
        setClipboardNotice({ text: '本机剪贴板为空', isError: true })
      }
    } catch {
      setClipboardNotice({ text: '浏览器未授予读取剪贴板权限，请直接粘贴到输入框', isError: true })
    }
  }

  const handlePushClipboard = async () => {
    if (clipboardBusy || !clipboardText) return
    setClipboardBusy(true)
    setClipboardNotice(null)
    try {
      const res = await maaApi.setClipboard(clipboardText, true)
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      setClipboardNotice({ text: '已发送并粘贴到模拟器' })
      setClipboardOpen(false)
    } catch (err: unknown) {
      setClipboardNotice({ text: err instanceof Error ? err.message : '发送失败', isError: true })
    } finally {
      setClipboardBusy(false)
    }
  }

  const handleQualitySelect = (next: Exclude<PreviewQuality, 'custom'>) => {
    if (quality === next) return
    setQuality(next)
    if (mode === 'live') reconnectPreview()
  }

  const fullscreenLabel = isTouchCompact ? '横屏全屏' : '全屏预览'

  return (
    <>
      <SmoothPanel
        data-dashboard-preview-card data-preview-mode={mode} data-preview-status={statusText}
        data-preview-connection={connectionStatus} data-preview-error={connectionError ?? ''}
        className="dashboard-preview-card" surfaceClassName="automation-monitor-surface dashboard-preview-surface" aria-busy={isConnecting}
      >
        <div className="task-monitor-panel is-compact">
          <div className="scrcpy-device-layout is-compact">
            <div className="dashboard-preview-stack min-w-0">
              {/* iOS-aligned compact header */}
              <div className="scrcpy-view-header dashboard-preview-header is-compact flex items-center justify-between gap-2">
                <div className="scrcpy-view-title-row flex min-w-0 items-center gap-2">
                  <span className={`dashboard-preview-mark ${stateToneClass}`} aria-hidden="true">
                    <SmartphoneLandscape size={14} strokeWidth={1.85} />
                  </span>
                  <div className="dashboard-preview-title-line min-w-0">
                    <h2 className="scrcpy-view-title dashboard-preview-title truncate text-primary">模拟器画面</h2>
                    <span className={`dashboard-preview-status-chip ${stateToneClass}`} role="status" aria-live="polite" title={statusText}>
                      <span className={`scrcpy-view-status-dot rounded-full ${statusDotClass}`} aria-hidden="true" />
                      <span>{headerStatusText}</span>
                    </span>
                  </div>
                </div>

                <div ref={setMenuContainer} className="dashboard-preview-header-actions relative flex shrink-0 items-center gap-1.5">
                  <Menu container={menuContainer}>
                    <MenuTrigger
                      aria-label={`画质预设：${qualityLabel}`}
                      title="画质预设与辅助工具"
                      className="dashboard-preview-quality-pill"
                    >
                      <span>{qualityLabel}</span>
                      <ChevronsUpDown size={10} strokeWidth={2.2} aria-hidden="true" />
                    </MenuTrigger>
                    <MenuContent
                      align="end"
                      side="bottom"
                      sideOffset={8}
                      aria-label="预览选项"
                      className="la-pluma-plain-menu-content dashboard-preview-menu-content min-w-52 rounded-3xl p-1.5 text-[14px] text-[var(--app-text)] outline-none"
                    >
                      <MenuGroup className="flex flex-col">
                        <MenuGroupLabel className="dashboard-preview-menu-label">画质预设</MenuGroupLabel>
                        <MenuRadioGroup
                          value={quality === 'custom' ? '' : quality}
                          onValueChange={val => handleQualitySelect(val as Exclude<PreviewQuality, 'custom'>)}
                          className="flex flex-col"
                        >
                          {QUALITY_MENU_ITEMS.map(item => (
                            <MenuRadioItem
                              key={item.key}
                              value={item.key}
                              className="dashboard-preview-menu-item"
                            >
                              <span className="dashboard-preview-menu-item-main">
                                <span>{item.label}</span>
                                <span className="dashboard-preview-menu-item-sub">{item.subtitle}</span>
                              </span>
                              <MenuItemIndicator className="dashboard-preview-menu-check">
                                <Check size={14} strokeWidth={2.3} aria-hidden="true" />
                              </MenuItemIndicator>
                            </MenuRadioItem>
                          ))}
                        </MenuRadioGroup>
                      </MenuGroup>

                      <MenuSeparator className="dashboard-preview-menu-sep" />

                      <MenuGroup className="flex flex-col">
                        <MenuGroupLabel className="dashboard-preview-menu-label">预览偏好</MenuGroupLabel>
                        <MenuCheckboxItem
                          value="auto-start"
                          checked={autoStart}
                          onCheckedChange={checked => setAutoStart(Boolean(checked))}
                          className="dashboard-preview-menu-item"
                        >
                          <span>打开时自动恢复预览</span>
                          <MenuItemIndicator className="dashboard-preview-menu-check">
                            <Check size={14} strokeWidth={2.3} aria-hidden="true" />
                          </MenuItemIndicator>
                        </MenuCheckboxItem>
                      </MenuGroup>

                      <MenuSeparator className="dashboard-preview-menu-sep" />

                      <MenuGroup className="flex flex-col">
                        <MenuGroupLabel className="dashboard-preview-menu-label">辅助工具</MenuGroupLabel>
                        <MenuItem onSelect={triggerSnapshotMode} className="dashboard-preview-menu-item">
                          <Camera size={15} strokeWidth={1.8} aria-hidden="true" />
                          <span>刷新单帧快照</span>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => {
                            setClipboardNotice(null)
                            setClipboardOpen(true)
                          }}
                          className="dashboard-preview-menu-item"
                        >
                          <ClipboardPaste size={15} strokeWidth={1.8} aria-hidden="true" />
                          <span>模拟器剪贴板</span>
                        </MenuItem>
                        {mode === 'live' && (
                          <MenuItem onSelect={reconnectPreview} className="dashboard-preview-menu-item">
                            <RotateCw size={15} strokeWidth={1.8} aria-hidden="true" />
                            <span>重新连接画面</span>
                          </MenuItem>
                        )}
                      </MenuGroup>
                    </MenuContent>
                  </Menu>

                  {mode !== 'off' && (
                    <button
                      type="button"
                      onClick={() => setMode('off')}
                      title="关闭预览"
                      aria-label="关闭预览"
                      className="dashboard-preview-close-btn"
                    >
                      <X size={12} strokeWidth={2.4} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {/* Standalone 16:9 Viewport matching iOS viewportArea */}
              <div className="dashboard-preview-viewport">
                <div
                  data-dashboard-preview-frame
                  className={`scrcpy-video-frame dashboard-preview-frame status-border-beam relative flex aspect-video w-full items-center justify-center overflow-hidden ${isConnecting ? 'is-active ' : ''}${hasFrame ? 'is-connected bg-black' : 'is-empty'}`}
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

                  {/* Snapshot floating bottom-right glass actions (iOS parity) */}
                  {isSnapshotVisible && (
                    <div className="dashboard-preview-snapshot-actions">
                      <button
                        type="button"
                        onClick={refreshSnapshot}
                        className="dashboard-preview-overlay-pill"
                      >
                        <RotateCw size={12} strokeWidth={2} aria-hidden="true" />
                        <span>刷新快照</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('live')}
                        className="dashboard-preview-overlay-pill is-primary"
                      >
                        <Play size={11} strokeWidth={2} aria-hidden="true" />
                        <span>切至实时</span>
                      </button>
                    </div>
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

                  {/* Idle / Connecting / Error state matching iOS */}
                  <SpringPresence
                    show={!hasFrame}
                    preset="scaleFade"
                    spring="presence"
                    className="scrcpy-empty-state absolute inset-0 flex items-center justify-center px-4 text-center"
                    role={hasError ? 'alert' : 'status'}
                  >
                    <div className="dashboard-preview-idle-stack">
                      {isConnecting ? (
                        <>
                          <LoaderCircle className="dashboard-preview-spinner motion-safe:animate-spin" size={24} strokeWidth={2} aria-hidden="true" />
                          <div className="dashboard-preview-idle-label">正在连接实时画面...</div>
                        </>
                      ) : (
                        <>
                          <div className={`device-preview-empty-icon ${hasError ? 'is-error' : ''}`} aria-hidden="true">
                            {hasError
                              ? <AlertTriangle size={22} strokeWidth={1.9} />
                              : <SmartphoneLandscape size={22} strokeWidth={1.8} />}
                          </div>

                          {hasError ? (
                            <div className="dashboard-preview-idle-error">{connectionError}</div>
                          ) : (
                            <div className="dashboard-preview-idle-label">
                              {mode === 'snapshot' ? '等待画面快照' : '预览已关闭'}
                            </div>
                          )}

                          <div className="dashboard-preview-idle-actions">
                            <GlassButton
                              size="sm"
                              material="tinted"
                              className="lg-host lg-button dashboard-preview-cta-primary bg-[var(--app-accent-action)] text-white"
                              style={{ height: 32, color: 'var(--app-on-accent)' }}
                              icon={hasError
                                ? <RotateCw size={13} strokeWidth={2} aria-hidden="true" />
                                : <Play size={12} strokeWidth={2} aria-hidden="true" />}
                              iconPosition="start"
                              onClick={() => {
                                if (mode === 'live') reconnectPreview()
                                else setMode('live')
                              }}
                            >
                              {hasError ? '重新连接' : '启动预览'}
                            </GlassButton>
                            <GlassButton
                              size="sm"
                              className="dashboard-preview-cta-secondary"
                              style={{ height: 32 }}
                              icon={<Camera size={13} strokeWidth={1.9} aria-hidden="true" />}
                              iconPosition="start"
                              onClick={triggerSnapshotMode}
                            >
                              快照
                            </GlassButton>
                          </div>
                        </>
                      )}
                    </div>
                  </SpringPresence>
                </div>
              </div>

              {commandError && (
                <p className="dashboard-preview-nav-error" role="alert" aria-live="polite">{commandError}</p>
              )}

              {/* Bottom Liquid Glass Control Bar matching iOS controlBar */}
              <div className="dashboard-preview-control-bar">
                <div className="dashboard-preview-nav-capsule" role="toolbar" aria-label="模拟器导航">
                  {EMULATOR_NAV_ACTIONS.map(({ label, keycode, command, Icon }) => (
                    <button
                      key={label}
                      type="button"
                      className="dashboard-preview-nav-btn"
                      aria-label={label}
                      title={label}
                      onClick={() => triggerNavCommand(keycode, command)}
                    >
                      <Icon size={15} className="shrink-0" strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="dashboard-preview-fullscreen-pill"
                  onClick={openImmersive}
                  title={fullscreenLabel}
                  aria-label={fullscreenLabel}
                >
                  {isTouchCompact
                    ? <LandscapeRotate size={15} className="shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    : <Maximize2 size={13.5} className="shrink-0" strokeWidth={1.9} aria-hidden="true" />}
                  <span>{fullscreenLabel}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </SmoothPanel>

      {/* Emulator Clipboard Dialog (iOS parity) */}
      <GlassDialog open={clipboardOpen} onOpenChange={setClipboardOpen}>
        <GlassDialogContent className="dashboard-preview-clipboard-dialog">
          <GlassDialogTitle>模拟器剪贴板</GlassDialogTitle>
          <div className="flex flex-col gap-3">
            <textarea
              value={clipboardText}
              onChange={e => setClipboardText(e.target.value)}
              rows={4}
              placeholder="输入要粘贴到模拟器的文本…"
              aria-label="模拟器剪贴板文本"
              className="dashboard-preview-clipboard-textarea"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={clipboardBusy}
                onClick={() => void handlePullClipboard()}
                className="dashboard-preview-clipboard-util"
              >
                <Download size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>读取模拟器</span>
              </button>
              <button
                type="button"
                disabled={clipboardBusy}
                onClick={() => void handleReadLocalClipboard()}
                className="dashboard-preview-clipboard-util"
              >
                <ClipboardPaste size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>从本机填入</span>
              </button>
            </div>
            {clipboardNotice && (
              <p className={`text-xs ${clipboardNotice.isError ? 'text-[var(--app-danger-text)]' : 'text-secondary'}`} role="status">
                {clipboardNotice.text}
              </p>
            )}
          </div>
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet">关闭</GlassDialogClose>
            <button
              type="button"
              disabled={clipboardBusy || !clipboardText}
              onClick={() => void handlePushClipboard()}
              className="dashboard-preview-clipboard-send"
            >
              <Send size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>发送并粘贴</span>
            </button>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      {/* Immersive Fullscreen Overlay matching iOS FullscreenPreviewView */}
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
                {!hasFrame && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center text-white/85">
                    {isConnecting ? (
                      <>
                        <LoaderCircle className="motion-safe:animate-spin text-white" size={24} strokeWidth={2} aria-hidden="true" />
                        <span className="text-sm font-medium">正在连接实时画面...</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="text-[var(--app-warning)]" size={24} strokeWidth={2} aria-hidden="true" />
                        <span className="max-w-sm text-sm">{connectionError || '等待画面连接'}</span>
                        <button
                          type="button"
                          onClick={reconnectPreview}
                          className="dashboard-preview-overlay-pill is-primary mt-1"
                        >
                          <RotateCw size={12} strokeWidth={2} aria-hidden="true" />
                          <span>重新连接</span>
                        </button>
                      </>
                    )}
                  </div>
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

            {/* Grouped Liquid Glass dock matching iOS FullscreenPreviewView */}
            <div className="dashboard-preview-immersive-dock" role="toolbar" aria-label="沉浸预览控制">
              <div className="dashboard-preview-immersive-capsule">
                {EMULATOR_NAV_ACTIONS.map(({ label, keycode, command, Icon }, idx) => (
                  <span key={label} className="contents">
                    {idx > 0 && <span className="dashboard-preview-immersive-divider" aria-hidden="true" />}
                    <button
                      type="button"
                      className="dashboard-preview-immersive-btn"
                      aria-label={label}
                      title={label}
                      onClick={() => triggerNavCommand(keycode, command)}
                    >
                      <Icon size={16.5} className="shrink-0" strokeWidth={1.85} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>

              <div className="dashboard-preview-immersive-capsule">
                <button
                  type="button"
                  className="dashboard-preview-immersive-btn"
                  onClick={() => {
                    if (mode === 'snapshot') refreshSnapshot()
                    else reconnectPreview()
                  }}
                  title={mode === 'snapshot' ? '刷新快照' : '重连预览'}
                  aria-label={mode === 'snapshot' ? '刷新快照' : '重连预览'}
                >
                  <RotateCw size={15} className="shrink-0" strokeWidth={1.85} aria-hidden="true" />
                </button>
                {isPortraitViewport && (
                  <>
                    <span className="dashboard-preview-immersive-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="dashboard-preview-immersive-btn"
                      onClick={cycleImmersiveRotation}
                      title="旋转画面"
                      aria-label="旋转画面"
                    >
                      <LandscapeRotate size={15.5} className="shrink-0" strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </>
                )}
                <span className="dashboard-preview-immersive-divider" aria-hidden="true" />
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
          </div>
        </div>,
        document.body,
      )}
    </>
  )
})

export default DashboardPreviewEntry
