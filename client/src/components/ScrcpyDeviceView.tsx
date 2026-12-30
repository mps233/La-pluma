import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { AndroidNavBack, AndroidNavHome, AndroidNavRecents, Clipboard, ClipboardPaste, Gauge, Maximize2, Minimize2, Plug, RotateCw, Server, SlidersHorizontal, Smartphone, Unplug } from '@/icons'
import { maaApi } from '../services/api'
import { Button, IconButton, TruncatedText } from './common'
import SmoothCollapse from './common/SmoothCollapse'
import { keepNumberWithUnit } from '../utils/typography'
import { previewQualityPresets, usePreviewStore, type PreviewQuality } from '@/state'
import { useMediaQuery } from '@/components/motion'
import { captureVideoFrame, usePreviewConnection, waitForVideoFirstFrame } from '../contexts/previewSession'
import { useScrcpyInput } from '../hooks/useScrcpyInput'

interface ScrcpyDeviceViewProps {
  enabled: boolean; automationAvailable?: boolean; automationUnavailableMessage?: string
  variant?: 'full' | 'compact'; deviceId?: string; signalingUrl?: string
  onStartInfrastructure?: () => Promise<string | undefined> | string | undefined; onCancelInfrastructure?: () => void
  autoConnect?: boolean
  infrastructureStatus?: { installed?: boolean; serverRunning?: boolean; serverVersion?: string | null } | null
  infrastructureStatusState?: 'loading' | 'ready' | 'error'; infrastructureLoading?: string | null
  infrastructureError?: string | null; onStopPreview?: () => Promise<void> | void
}

const STATUS_LABEL: Record<string, string> = {
  idle: '未连接', connecting: '连接中', signaling: '信令中', waiting_offer: '等待画面',
  connecting_webrtc: '建立 WebRTC', connected: '已连接', disconnected: '已断开', error: '连接失败',
}
const CONNECTING_STATES = new Set(['connecting', 'signaling', 'waiting_offer', 'connecting_webrtc'])
const NAV_ACTIONS = [
  { label: '返回', command: 'input keyevent 4', Icon: AndroidNavBack },
  { label: 'Home', command: 'input keyevent 3', Icon: AndroidNavHome },
  { label: '后台任务', command: 'input keyevent 187', Icon: AndroidNavRecents },
] as const

function DeviceNavButtons({ connected, automationAvailable, unavailableMsg, immersive = false, onCommand }: {
  connected: boolean; automationAvailable: boolean; unavailableMsg: string; immersive?: boolean; onCommand: (cmd: string) => void
}) {
  return NAV_ACTIONS.map(({ label, command, Icon }) => (
    <IconButton
      key={label} icon={<Icon className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />}
      variant={immersive ? 'ghost' : 'secondary'} size={immersive ? 'md' : 'sm'} liquid
      onClick={() => onCommand(command)} disabled={!connected || !automationAvailable}
      aria-label={label} title={immersive ? label : undefined}
      tooltip={immersive ? undefined : (!automationAvailable ? unavailableMsg : label)} tooltipSide="top"
      className={immersive ? 'scrcpy-immersive-control' : 'scrcpy-preview-control'}
    />
  ))
}

export default function ScrcpyDeviceView({
  enabled, automationAvailable = true, automationUnavailableMessage = '后端服务暂不可用，请稍后重试',
  variant = 'full', deviceId = 'mumu-la-pluma', signalingUrl = '/webrtc-signaling',
  onStartInfrastructure, onCancelInfrastructure, autoConnect = false,
  infrastructureStatus, infrastructureStatusState, infrastructureLoading, infrastructureError, onStopPreview,
}: ScrcpyDeviceViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const immersiveVideoRef = useRef<HTMLVideoElement | null>(null)
  const immersiveDialogRef = useRef<HTMLDivElement | null>(null)
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const bgStateRef = useRef(new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>())
  const historyEntryRef = useRef(false)
  const lastGeoRef = useRef({ width: 0, height: 0, status: 'idle' })
  const autoConnectRef = useRef(false)
  const connectGenRef = useRef(0)
  const cmdErrTimerRef = useRef<number | null>(null)

  const quality = usePreviewStore(s => s.quality) as PreviewQuality
  const customFps = usePreviewStore(s => s.fps)
  const customMaxSize = usePreviewStore(s => s.maxSize)
  const customBitrateMbps = usePreviewStore(s => s.bitrateMbps)
  const setQuality = usePreviewStore(s => s.setQuality)
  const setCustomFps = usePreviewStore(s => s.setCustomFps)
  const setCustomMaxSize = usePreviewStore(s => s.setCustomMaxSize)
  const setCustomBitrateMbps = usePreviewStore(s => s.setCustomBitrateMbps)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const [commandError, setCommandError] = useState<string | null>(null)
  const [immersiveMode, setImmersiveMode] = useState(false)
  const [immersiveRotation, setImmersiveRotation] = useState<'auto' | 0 | 90 | 270>('auto')
  const [immersivePoster, setImmersivePoster] = useState<string | null>(null)
  const [mainVideoReady, setMainVideoReady] = useState(false)
  const [compactControlsOpen, setCompactControlsOpen] = useState(false)
  const compactControlsId = `scrcpy-controls-${useId()}`
  const isPortraitViewport = useMediaQuery('(orientation: portrait)', false)
  const isPortraitMobile = useMediaQuery('(orientation: portrait) and (pointer: coarse), (orientation: portrait) and (max-width: 767px)', false)
  const effectiveRotation: 0 | 90 | 270 = !isPortraitViewport
    ? 0
    : immersiveRotation === 'auto'
      ? (isPortraitMobile ? 90 : 0)
      : immersiveRotation
  const cycleImmersiveRotation = () => {
    setImmersiveRotation(cur => {
      const active = cur === 'auto' ? (isPortraitMobile ? 90 : 0) : cur
      return active === 90 ? 270 : active === 270 ? 0 : 90
    })
  }

  const selectedPreset = quality === 'custom' ? null : previewQualityPresets[quality]
  const scrcpyOptions = useMemo(() => ({
    max_fps: customFps, max_size: customMaxSize, bitrate: customBitrateMbps * 1_000_000,
    min_bitrate: Math.max(1_000_000, Math.round(customBitrateMbps * 0.35 * 1_000_000)),
    max_bitrate: Math.max(customBitrateMbps, selectedPreset?.maxBitrateMbps ?? customBitrateMbps) * 1_000_000,
    bwe: true, audio: false, snapshot_interval: 10, stay_awake: true,
  }), [customBitrateMbps, customFps, customMaxSize, selectedPreset?.maxBitrateMbps])

  const webrtc = usePreviewConnection(videoRef, { deviceId, signalingUrl, connectionPath: 'auto', ipPreference: 'ipv4', scrcpyOptions })
  const previewInput = useScrcpyInput({ enabled: automationAvailable, inputReady: webrtc.inputReady, sendTouch: webrtc.sendTouch, sendScroll: webrtc.sendScroll })
  const { connect: connectWebrtc, mediaStream: webrtcMediaStream, captureLastFrame: capturePreviewLastFrame } = webrtc
  const { cancelActiveGestures } = previewInput

  useEffect(() => {
    const w = webrtc.stats?.width ?? 0, h = webrtc.stats?.height ?? 0, prev = lastGeoRef.current
    const changed = (prev.width > 0 && prev.height > 0 && w > 0 && h > 0 && (prev.width !== w || prev.height !== h))
      || (prev.status === 'connected' && webrtc.status !== 'connected')
    lastGeoRef.current = { width: w, height: h, status: webrtc.status }
    if (changed) cancelActiveGestures()
  }, [cancelActiveGestures, webrtc.stats?.height, webrtc.stats?.width, webrtc.status])

  const isCompact = variant === 'compact'
  const isConnecting = CONNECTING_STATES.has(webrtc.status)
  const previewBusy = infrastructureLoading === 'preview' || isConnecting
  const canDisconnect = webrtc.status !== 'idle' && webrtc.status !== 'disconnected'
  const infraKnown = infrastructureStatus != null
  const infraBusy = infrastructureLoading != null
  const visibleError = webrtc.error || infrastructureError
  const statusDotClass = visibleError ? 'bg-[var(--app-danger)]' : webrtc.status === 'connected' ? 'bg-[var(--app-success)]' : isConnecting ? 'bg-[var(--app-warning)]' : 'bg-[var(--app-text-soft)]'

  const connect = useCallback(async () => {
    if (!automationAvailable) return false
    const gen = ++connectGenRef.current
    try {
      const freshUrl = await onStartInfrastructure?.()
      if (gen !== connectGenRef.current || (onStartInfrastructure && !freshUrl)) return false
      connectWebrtc(freshUrl)
      return true
    } catch { return false }
  }, [automationAvailable, connectWebrtc, onStartInfrastructure])

  const showCmdErr = (msg: string) => {
    if (cmdErrTimerRef.current !== null) window.clearTimeout(cmdErrTimerRef.current)
    setCommandError(msg)
    cmdErrTimerRef.current = window.setTimeout(() => { cmdErrTimerRef.current = null; setCommandError(null) }, 4000)
  }

  const sendDeviceCommand = (cmd: string) => {
    if (!automationAvailable) return
    void webrtc.sendCommand(cmd).then(res => { if (res.success) setCommandError(null); else showCmdErr(res.error || '命令执行失败') })
  }

  const copyDeviceClipboard = () => {
    if (!automationAvailable || webrtc.status !== 'connected') return
    void maaApi.getClipboard().then(async res => {
      if (!res.success) { showCmdErr(maaApi.getErrorMessage(res)); return }
      const text = res.data?.text ?? ''
      if (!text) { showCmdErr('设备剪贴板为空'); return }
      try { await navigator.clipboard.writeText(text); setCommandError(null) } catch { showCmdErr('无法写入本机剪贴板') }
    }).catch(() => showCmdErr('读取设备剪贴板失败'))
  }

  const pasteLocalClipboard = () => {
    if (!automationAvailable || webrtc.status !== 'connected') return
    void navigator.clipboard.readText().then(async text => {
      if (!text) { showCmdErr('本机剪贴板为空'); return }
      const res = await maaApi.setClipboard(text, true)
      if (!res.success) showCmdErr(maaApi.getErrorMessage(res))
      else setCommandError(null)
    }).catch(() => showCmdErr('无法读取本机剪贴板'))
  }

  useEffect(() => {
    if (!autoConnect) { autoConnectRef.current = false; return }
    if (!enabled || !automationAvailable || autoConnectRef.current) return
    autoConnectRef.current = true
    void connect().then(ok => { if (ok) setSettingsDirty(false); else autoConnectRef.current = false })
    return () => { autoConnectRef.current = false }
  }, [autoConnect, automationAvailable, connect, enabled])

  useEffect(() => () => {
    connectGenRef.current += 1
    if (cmdErrTimerRef.current !== null) window.clearTimeout(cmdErrTimerRef.current)
  }, [])

  const openImmersive = () => {
    const snapshot = webrtc.captureLastFrame(videoRef.current) || captureVideoFrame(videoRef.current) || webrtc.lastFramePoster || null
    setImmersivePoster(snapshot)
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
    if (historyEntryRef.current) { historyEntryRef.current = false; window.history.back() }
  }, [])

  useLayoutEffect(() => {
    if (!immersiveMode) return
    const dialog = immersiveDialogRef.current
    const prevOverflow = document.body.style.overflow, prevOverscroll = document.body.style.overscrollBehavior
    const bgStates = bgStateRef.current
    dialog?.focus({ preventScroll: true })
    bgStates.clear()
    Array.from(document.body.children).forEach(child => {
      if (!(child instanceof HTMLElement) || child === dialog) return
      bgStates.set(child, { inert: child.inert, ariaHidden: child.getAttribute('aria-hidden') })
      child.inert = true; child.setAttribute('aria-hidden', 'true')
    })
    document.body.style.overflow = 'hidden'
    document.body.style.overscrollBehavior = 'none'

    const onPop = () => { historyEntryRef.current = false; setImmersiveMode(false) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); exitImmersive(); return }
      if (e.key !== 'Tab' || !dialog) return
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'))
      if (!focusable.length) { e.preventDefault(); dialog.focus({ preventScroll: true }); return }
      if (e.shiftKey && document.activeElement === focusable[0]) { e.preventDefault(); focusable[focusable.length - 1]?.focus() }
      else if (!e.shiftKey && document.activeElement === focusable[focusable.length - 1]) { e.preventDefault(); focusable[0]?.focus() }
    }
    window.addEventListener('popstate', onPop)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow; document.body.style.overscrollBehavior = prevOverscroll
      bgStates.forEach((st, el) => {
        if (!el.isConnected) return
        el.inert = st.inert
        if (st.ariaHidden === null) el.removeAttribute('aria-hidden'); else el.setAttribute('aria-hidden', st.ariaHidden)
      })
      bgStates.clear()
      prevFocusRef.current?.focus({ preventScroll: true }); prevFocusRef.current = null
    }
  }, [exitImmersive, immersiveMode])

  useEffect(() => {
    const main = videoRef.current
    if (!main || !webrtcMediaStream) {
      queueMicrotask(() => setMainVideoReady(false))
      return undefined
    }
    queueMicrotask(() => setMainVideoReady(false))
    return waitForVideoFirstFrame(main, () => setMainVideoReady(true))
  }, [webrtcMediaStream])

  useEffect(() => {
    const main = videoRef.current, overlay = immersiveVideoRef.current
    if (!immersiveMode || !main || !overlay) return
    const stream = webrtcMediaStream || (main.srcObject as MediaStream | null)
    let cancelWait: (() => void) | undefined
    if (stream) {
      overlay.srcObject = stream
      void Promise.resolve(overlay.play?.()).catch(() => {})
      cancelWait = waitForVideoFirstFrame(overlay, () => setImmersivePoster(null))
    }
    return () => {
      cancelWait?.()
      if (stream) capturePreviewLastFrame(overlay)
      overlay.srcObject = null
    }
  }, [capturePreviewLastFrame, immersiveMode, webrtcMediaStream])

  const statusText = STATUS_LABEL[webrtc.status] || webrtc.status
  const serverStatusLabel = infraKnown ? (infrastructureStatus.serverRunning ? '运行中' : '已停止') : ((infrastructureStatusState || (infrastructureStatus ? 'ready' : 'loading')) === 'loading' ? '检查中' : '未知')
  const statusCards = [
    ['信令', statusText], ['ICE', webrtc.stats?.iceState || '--'], ['视频', webrtc.stats?.videoLive ? 'live' : '--'],
    ['分辨率', webrtc.stats?.width ? `${webrtc.stats.width}×${webrtc.stats.height}` : '--'],
    ['FPS', webrtc.stats?.fps ?? '--'], ['码率', webrtc.stats?.bitrate ? `${webrtc.stats.bitrate} kbps` : '--'],
    ['延迟', webrtc.stats?.rtt ? `${webrtc.stats.rtt} ms` : '--'], ['触控', webrtc.inputReady ? 'ready' : webrtc.status === 'connected' ? '等待通道' : '--'],
  ]
  const videoInputProps = {
    autoPlay: true, playsInline: true, muted: true, disablePictureInPicture: true, 'aria-disabled': !webrtc.inputReady,
    onPointerDown: previewInput.onPointerDown, onPointerMove: previewInput.onPointerMove, onWheel: previewInput.onWheel,
    onPointerUp: previewInput.onPointerUp, onPointerCancel: previewInput.onPointerCancel, onLostPointerCapture: previewInput.onLostPointerCapture,
  }

  return (
    <>
      <div className={`scrcpy-device-layout ${isCompact ? 'is-compact' : ''}`}>
        <div className="space-y-3 min-w-0">
          <div className={`scrcpy-view-header flex items-start justify-between gap-4 flex-wrap ${isCompact ? 'is-compact' : ''}`}>
            <div className="min-w-0">
              <div className="scrcpy-view-title-row flex items-center gap-2">
                <span className={`scrcpy-view-status-dot h-2 w-2 rounded-full ${statusDotClass}`} />
                <span className="scrcpy-view-title text-sm font-semibold text-primary">{isCompact ? '模拟器画面' : '模拟器实时预览'}</span>
                <span className="scrcpy-view-status text-xs text-secondary" role="status" aria-live="polite">{statusText}</span>
              </div>
            </div>
            {isCompact && canDisconnect && (
              <button type="button" onClick={webrtc.disconnect} title="断开预览" aria-label="断开预览" className="scrcpy-compact-disconnect control-surface flex h-7 min-h-11 w-7 min-w-11 items-center justify-center rounded-md text-secondary transition-colors hover:text-primary">
                <Unplug className="h-4 w-4" strokeWidth={1.8} />
              </button>
            )}
            {!isCompact && (
              <div className="flex flex-wrap gap-2 text-xs justify-end">
                <span className="surface-soft rounded-full px-2 py-1 text-secondary">预览服务：{serverStatusLabel}{infrastructureStatus?.serverVersion ? ` · scrcpy ${infrastructureStatus.serverVersion}` : ''}</span>
                {visibleError && <span className="px-2 py-1 rounded-full status-danger">{visibleError}</span>}
              </div>
            )}
          </div>

          {!isCompact && (
            <div className="scrcpy-status-grid">
              {statusCards.map(([label, value]) => (
                <div key={label} className="surface-soft rounded-lg px-2 py-1.5">
                  <div className="text-tertiary">{label}</div>
                  <TruncatedText as="div" tooltip={value} className="font-medium tabular-nums text-primary">{value}</TruncatedText>
                </div>
              ))}
            </div>
          )}

          <div className={`scrcpy-video-frame status-border-beam relative aspect-video overflow-hidden flex items-center justify-center shadow-xs ${previewBusy ? 'is-active ' : ''}${webrtc.status === 'connected' ? 'is-connected bg-black' : 'is-empty ring-1 ring-inset ring-[var(--app-border)]'}`} aria-busy={previewBusy}>
            <video ref={videoRef} aria-label="模拟器实时画面" className="w-full h-full object-contain touch-none select-none transform-gpu" {...videoInputProps} />
            {webrtc.status === 'connected' && !mainVideoReady && webrtc.lastFramePoster && (
              <img src={webrtc.lastFramePoster} alt="模拟器最近一帧画面" width={1280} height={720} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain" />
            )}
            {webrtc.status === 'connected' && !webrtc.inputReady && (
              <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2.5 py-1.5 text-xs text-white/90" role="status" aria-live="polite">触控连接中</div>
            )}
            {webrtc.status !== 'connected' && (
              <div className="scrcpy-empty-state absolute inset-0 flex items-center justify-center px-6 text-center" role={visibleError ? 'alert' : 'status'} aria-live="polite">
                <div className="scrcpy-empty-content w-full max-w-sm">
                  <div className="device-preview-empty-icon mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg"><Smartphone className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" /></div>
                  <div className="scrcpy-empty-title mb-1 text-sm font-semibold text-primary">{visibleError ? '预览启动失败' : '等待实时画面'}</div>
                  {(visibleError || !automationAvailable) && (
                    <div className="scrcpy-empty-description mx-auto max-w-md text-xs leading-5 text-secondary">
                      {visibleError || automationUnavailableMessage}
                    </div>
                  )}
                  <div className="scrcpy-empty-actions mt-4 flex justify-center gap-2">
                    <Button size="sm" variant="primary" liquid className="scrcpy-empty-action min-w-32 px-4" icon={<Plug className="h-3.5 w-3.5" strokeWidth={1.8} />} onClick={async () => { if (await connect()) setSettingsDirty(false) }} disabled={!automationAvailable || infraBusy || isConnecting} title={!automationAvailable ? automationUnavailableMessage : undefined} loading={previewBusy}>
                      {visibleError ? '重试预览' : '启动预览'}
                    </Button>
                    {previewBusy && onCancelInfrastructure && (
                      <Button size="sm" variant="secondary" className="scrcpy-empty-action min-w-24 px-3" onClick={() => { webrtc.disconnect(); onCancelInfrastructure() }}>取消启动</Button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="scrcpy-preview-toolbar flex items-center justify-center gap-2 bg-transparent px-2 py-1" role="toolbar" aria-label="模拟器导航">
            <DeviceNavButtons connected={webrtc.status === 'connected'} automationAvailable={automationAvailable} unavailableMsg={automationUnavailableMessage} onCommand={sendDeviceCommand} />
            <IconButton icon={<Clipboard className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />} variant="secondary" size="sm" liquid onClick={copyDeviceClipboard} disabled={!automationAvailable || webrtc.status !== 'connected'} aria-label="读取设备剪贴板" tooltip="读取设备剪贴板" tooltipSide="top" className="scrcpy-preview-control" />
            <IconButton icon={<ClipboardPaste className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />} variant="secondary" size="sm" liquid onClick={pasteLocalClipboard} disabled={!automationAvailable || webrtc.status !== 'connected'} aria-label="发送本机剪贴板" tooltip="发送本机剪贴板" tooltipSide="top" className="scrcpy-preview-control" />
            <IconButton icon={<Maximize2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />} variant="secondary" size="sm" liquid onClick={openImmersive} disabled={webrtc.status !== 'connected'} aria-label="全屏" tooltip="全屏" tooltipSide="top" className="scrcpy-preview-control" />
            {isCompact && (
              <IconButton icon={<SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />} variant="secondary" size="sm" liquid onClick={() => setCompactControlsOpen(o => !o)} aria-label={compactControlsOpen ? '收起预览设置' : '打开预览设置'} aria-expanded={compactControlsOpen} aria-controls={compactControlsId} tooltip={compactControlsOpen ? '收起预览设置' : '打开预览设置'} tooltipSide="top" className={`scrcpy-preview-control${compactControlsOpen ? ' is-active' : ''}`} />
            )}
          </div>

          <SmoothCollapse open={Boolean(commandError)}>
            {commandError && <p className="pt-1 text-center text-xs text-[var(--app-danger-text)]" role="alert" aria-live="polite">{commandError}</p>}
          </SmoothCollapse>
        </div>

        {(!isCompact || compactControlsOpen) && (
          <aside id={compactControlsId} className={`scrcpy-control-rail surface-soft${isCompact ? ' is-compact' : ''}`}>
            <section className="scrcpy-control-section">
              <div className="scrcpy-control-header">
                <div className="scrcpy-control-title"><Plug className="h-4 w-4" strokeWidth={1.8} /><span>连接与服务</span></div>
                <span className="scrcpy-inline-status" role="status" aria-live="polite"><span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />{statusText}</span>
              </div>
              <SmoothCollapse open={webrtc.status === 'connected'}>
                {webrtc.status === 'connected' && (
                  <Button size="sm" variant="secondary" fullWidth className="scrcpy-preview-action" icon={<RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />} onClick={async () => { if (await connect()) setSettingsDirty(false) }} disabled={!automationAvailable || infraBusy} title={!automationAvailable ? automationUnavailableMessage : undefined} loading={infrastructureLoading === 'preview'}>重连预览</Button>
                )}
              </SmoothCollapse>
              <SmoothCollapse open={Boolean(infrastructureStatus?.serverRunning)}>
                {infrastructureStatus?.serverRunning && (
                  <div className="scrcpy-service-grid">
                    <button type="button" onClick={() => { if (onStopPreview) void onStopPreview() }} disabled={!infraKnown || infraBusy} className="scrcpy-service-action control-surface min-h-11">
                      <Server className="h-3.5 w-3.5" strokeWidth={1.7} /><span>{infrastructureLoading === 'stop' ? '处理中' : '停止预览'}</span>
                    </button>
                  </div>
                )}
              </SmoothCollapse>
              <div className="scrcpy-service-utilities">
                <button type="button" onClick={webrtc.disconnect} disabled={!canDisconnect} className="scrcpy-utility-action min-h-11"><Unplug className="h-3.5 w-3.5" strokeWidth={1.8} /><span>断开</span></button>
              </div>
            </section>

            <section className="scrcpy-control-section">
              <div className="scrcpy-quality-header">
                <div className="scrcpy-control-title"><SlidersHorizontal className="h-4 w-4" strokeWidth={1.8} /><span>画质设置</span></div>
                <span className="scrcpy-quality-current tabular-nums">{quality === 'custom' ? '自定义 · ' : ''}{customMaxSize}p · {keepNumberWithUnit(`${customFps} FPS`)}</span>
              </div>
              <div className="scrcpy-quality-content">
                <div className="scrcpy-quality-body">
                  <div className="scrcpy-setting-group">
                    <div className="scrcpy-setting-label">画质预设</div>
                    <div className="scrcpy-preset-grid" role="group" aria-label="画质预设">
                      {Object.entries(previewQualityPresets).map(([key, preset]) => (
                        <button
                          key={key} type="button" aria-pressed={quality === key} aria-label={`${preset.label}画质`}
                          className={`scrcpy-preset-option ${quality === key ? 'is-active' : ''}`}
                          onClick={() => { setQuality(key as keyof typeof previewQualityPresets); setCustomFps(preset.fps); setCustomMaxSize(preset.maxSize); setCustomBitrateMbps(preset.bitrateMbps); setSettingsDirty(true) }}
                        >
                          <span>{preset.label}</span>
                          <small>{preset.maxSize}p · {keepNumberWithUnit(`${preset.fps} FPS`)} · {preset.bitrateMbps}M</small>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="scrcpy-setting-group">
                    <div className="scrcpy-setting-label">帧率</div>
                    <div className="scrcpy-fps-segment" role="group" aria-label="视频帧率">
                      {([30, 60, 90, 120] as const).map(fps => (
                        <button key={fps} type="button" aria-pressed={customFps === fps} aria-label={`${fps} FPS`} className={`${customFps === fps ? 'is-active ' : ''}!min-h-11`} onClick={() => { setCustomFps(fps); setQuality('custom'); setSettingsDirty(true) }}>{fps}</button>
                      ))}
                    </div>
                  </div>
                  <div className="scrcpy-bitrate-control">
                    <div className="scrcpy-bitrate-header">
                      <span className="scrcpy-bitrate-label"><Gauge className="h-3.5 w-3.5" strokeWidth={1.8} />码率</span>
                      <output htmlFor="scrcpy-bitrate" className="scrcpy-bitrate-value tabular-nums"><strong className="inline-block min-w-[2ch] text-right">{customBitrateMbps}</strong><span>Mbps</span></output>
                    </div>
                    <div className="scrcpy-bitrate-slider min-h-11" style={{ '--scrcpy-range-progress': `${((customBitrateMbps - 2) / 30) * 100}%` } as CSSProperties}>
                      <div className="scrcpy-bitrate-track" aria-hidden="true"><span className="scrcpy-bitrate-fill" /><span className="scrcpy-bitrate-handle" /></div>
                      <input id="scrcpy-bitrate" type="range" min={2} max={32} step={1} value={customBitrateMbps} aria-label="视频码率" onChange={e => { setCustomBitrateMbps(Number(e.target.value)); setQuality('custom'); setSettingsDirty(true) }} />
                    </div>
                  </div>
                  {settingsDirty && <p className="text-xs leading-5 text-[var(--app-accent-strong)]" role="status">重连后生效</p>}
                </div>
              </div>
            </section>
          </aside>
        )}
      </div>

      {immersiveMode && createPortal(
        <div
          ref={immersiveDialogRef} data-scrcpy-immersive-layer="true" role="dialog" aria-modal="true" aria-label="模拟器沉浸预览" tabIndex={-1}
          className="dashboard-preview-immersive-layer fixed inset-0 z-[9999] bg-black outline-none"
        >
          <div className="dashboard-preview-immersive-stage" data-rotation={String(effectiveRotation)}>
            <div className="dashboard-preview-immersive-viewport">
              <div
                className="dashboard-preview-immersive-frame"
                style={{ '--immersive-aspect': String((webrtc.stats?.width && webrtc.stats?.height) ? webrtc.stats.width / webrtc.stats.height : 16 / 9) } as CSSProperties}
              >
                <video ref={immersiveVideoRef} data-video-rotation={effectiveRotation || undefined} aria-label="模拟器沉浸画面" className="h-full w-full object-contain touch-none select-none transform-gpu" {...videoInputProps} />
                {immersivePoster && (
                  <img src={immersivePoster} alt="模拟器过渡画面" width={1280} height={720} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain" />
                )}
                {!webrtc.inputReady && <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2.5 py-1.5 text-xs text-white/90" role="status">触控连接中</div>}
              </div>
            </div>
            <div className="dashboard-preview-immersive-bar flex shrink-0 items-center justify-center gap-2" role="toolbar" aria-label="沉浸预览控制">
              <DeviceNavButtons connected={webrtc.status === 'connected'} automationAvailable={automationAvailable} unavailableMsg={automationUnavailableMessage} immersive onCommand={sendDeviceCommand} />
              {isPortraitViewport && (
                <IconButton icon={<RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />} variant="ghost" size="md" liquid onClick={cycleImmersiveRotation} title="旋转画面" aria-label="旋转画面" className="scrcpy-immersive-control" />
              )}
              <IconButton icon={<Minimize2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />} variant="ghost" size="md" liquid onClick={exitImmersive} title="退出全屏" aria-label="退出全屏" className="scrcpy-immersive-control" />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
