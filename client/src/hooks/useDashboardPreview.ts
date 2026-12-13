import { useEffect, useMemo, useRef, useState } from 'react'
import { maaApi, type WebrtcStatusData } from '../services/api'
import { buildPreviewScrcpyOptions, usePreviewStore } from '@/state'
import { usePreviewConnection } from '../contexts/previewSession'

const DEFAULT_DEVICE_ID = 'mumu-la-pluma'
const SAMPLE = 8
const CONNECTING = new Set(['connecting', 'signaling', 'waiting_offer', 'connecting_webrtc'])

export function useDashboardPreview() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const autoConnectRef = useRef(false)
  const startingRef = useRef(false)
  const lastLiveAtRef = useRef(0)
  const fallbackUrlRef = useRef<string | null>(null)
  const fetchSnapshotRef = useRef<(() => Promise<void>) | null>(null)
  const mode = usePreviewStore(s => s.mode)
  const quality = usePreviewStore(s => s.quality)
  const fps = usePreviewStore(s => s.fps)
  const maxSize = usePreviewStore(s => s.maxSize)
  const bitrateMbps = usePreviewStore(s => s.bitrateMbps)
  const [webrtcStatus, setWebrtcStatus] = useState<WebrtcStatusData | null>(null)
  const [fallbackSnapshot, setFallbackSnapshot] = useState<string | null>(null)
  const [showLivePreview, setShowLivePreview] = useState(false)
  const [statusSettled, setStatusSettled] = useState(false)
  const [previewStartError, setPreviewStartError] = useState<string | null>(null)
  const serverRunning = Boolean(webrtcStatus?.serverRunning)
  const scrcpyOptions = useMemo(() => buildPreviewScrcpyOptions({ quality, fps, maxSize, bitrateMbps }), [bitrateMbps, fps, maxSize, quality])

  const preview = usePreviewConnection(videoRef, {
    deviceId: DEFAULT_DEVICE_ID, signalingUrl: webrtcStatus?.signalingUrl || '/webrtc-signaling',
    connectionPath: 'auto', ipPreference: 'ipv4', scrcpyOptions,
  })
  const { connect: connectPreview, disconnect: disconnectPreview } = preview

  const startInfra = () => maaApi.startWebrtc('default', DEFAULT_DEVICE_ID, undefined, scrcpyOptions)
    .then(res => {
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      setPreviewStartError(null)
      if (res.data) setWebrtcStatus(res.data)
    })
    .catch((err: unknown) => { setPreviewStartError(err instanceof Error ? err.message : '无法启动实时预览') })

  const reconnectPreview = () => {
    autoConnectRef.current = false
    disconnectPreview()
    if (!serverRunning) { void startInfra(); return }
    autoConnectRef.current = true
    connectPreview()
  }

  useEffect(() => {
    if (mode === 'off') return undefined
    let cancelled = false, inFlight = false
    const isDashboardInactive = () => {
      const host = document.querySelector<HTMLElement>('.la-pluma-content[data-active-tab]')
      return Boolean(host && host.dataset.activeTab !== 'dashboard')
    }
    const fetchStatus = () => {
      if (cancelled || inFlight || document.hidden || isDashboardInactive()) return
      inFlight = true
      maaApi.getWebrtcStatus()
        .then(res => { if (!cancelled && res.success) setWebrtcStatus(res.data ?? null) })
        .catch(() => {})
        .finally(() => { inFlight = false; if (!cancelled) setStatusSettled(true) })
    }
    fetchStatus()
    const timer = setInterval(fetchStatus, 10000)
    const onVis = () => { if (!document.hidden && !isDashboardInactive()) fetchStatus() }
    document.addEventListener('visibilitychange', onVis)
    return () => { cancelled = true; clearInterval(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [mode])

  useEffect(() => { if (!serverRunning) autoConnectRef.current = false }, [serverRunning])

  useEffect(() => {
    if (mode !== 'live') { autoConnectRef.current = false; disconnectPreview(); return }
    if (!serverRunning || autoConnectRef.current) return
    autoConnectRef.current = true
    connectPreview()
  }, [connectPreview, disconnectPreview, mode, serverRunning])

  useEffect(() => {
    if (mode !== 'live' || !statusSettled || serverRunning || startingRef.current) return
    startingRef.current = true
    void startInfra().finally(() => { startingRef.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, serverRunning, scrcpyOptions, statusSettled])

  useEffect(() => {
    if (mode !== 'live' || !preview.mediaStream) {
      lastLiveAtRef.current = 0
      queueMicrotask(() => setShowLivePreview(false))
      return undefined
    }
    const video = videoRef.current
    const track = preview.mediaStream.getVideoTracks?.()[0]
    let timer: ReturnType<typeof setInterval> | null = null
    let settledLive = false
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SAMPLE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const isDashboardInactive = () => {
      const host = document.querySelector<HTMLElement>('.la-pluma-content[data-active-tab]')
      return Boolean(host && host.dataset.activeTab !== 'dashboard')
    }
    const stopProbe = () => {
      if (timer !== null) { clearInterval(timer); timer = null }
    }
    const markLive = () => {
      settledLive = true
      lastLiveAtRef.current = Date.now()
      stopProbe()
      setShowLivePreview(true)
    }
    const checkFrame = () => {
      if (settledLive || document.hidden || isDashboardInactive()) return
      const el = videoRef.current
      if (!el || el.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !el.videoWidth || !el.videoHeight) return
      if (!ctx) { markLive(); return }
      try {
        ctx.drawImage(el, 0, 0, SAMPLE, SAMPLE)
        const d = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data
        let sum = 0
        for (let i = 0; i < d.length; i += 4) sum += (d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0)
        if (sum / (SAMPLE * SAMPLE * 3) > 18) markLive()
      } catch {
        markLive()
      }
    }
    const onLost = () => {
      settledLive = false
      lastLiveAtRef.current = 0
      setShowLivePreview(false)
    }
    checkFrame()
    video?.addEventListener('loadeddata', checkFrame)
    video?.addEventListener('playing', checkFrame)
    video?.addEventListener('emptied', onLost)
    track?.addEventListener?.('ended', onLost)
    if (!settledLive) timer = setInterval(checkFrame, 250)
    return () => {
      stopProbe()
      video?.removeEventListener('loadeddata', checkFrame)
      video?.removeEventListener('playing', checkFrame)
      video?.removeEventListener('emptied', onLost)
      track?.removeEventListener?.('ended', onLost)
    }
  }, [mode, preview.mediaStream])

  const holdingPoster = mode === 'live' && preview.mediaStream && !showLivePreview ? preview.lastFramePoster : null
  const shouldShowSnapshot = mode === 'snapshot' || (mode === 'live' && !showLivePreview && !holdingPoster)
  useEffect(() => {
    if (!statusSettled || !shouldShowSnapshot) return
    let cancelled = false, inFlight = false
    const controller = new AbortController()
    const isDashboardInactive = () => {
      const host = document.querySelector<HTMLElement>('.la-pluma-content[data-active-tab]')
      return Boolean(host && host.dataset.activeTab !== 'dashboard')
    }
    const updateFallback = (next: string) => {
      if (fallbackUrlRef.current && fallbackUrlRef.current !== next) URL.revokeObjectURL(fallbackUrlRef.current)
      fallbackUrlRef.current = next.startsWith('blob:') ? next : null
      setFallbackSnapshot(next)
    }
    const fetchSnapshot = async () => {
      if (document.hidden || inFlight || isDashboardInactive()) return
      inFlight = true
      try {
        if (serverRunning) {
          try {
            const snap = (await maaApi.getWebrtcSnapshot(DEFAULT_DEVICE_ID))?.data
            if (!cancelled && snap?.image) { updateFallback(`data:${snap.mediaType || 'image/jpeg'};base64,${snap.image}`); return }
          } catch { /* fallback to ADB */ }
        }
        try {
          const blob = await maaApi.captureScreenFrame('default', controller.signal)
          if (!cancelled) updateFallback(URL.createObjectURL(blob))
        } catch { /* keep last frame */ }
      } finally { inFlight = false }
    }
    fetchSnapshotRef.current = fetchSnapshot
    void fetchSnapshot()
    const timer = setInterval(fetchSnapshot, 10000)
    return () => {
      cancelled = true
      if (fetchSnapshotRef.current === fetchSnapshot) fetchSnapshotRef.current = null
      controller.abort()
      clearInterval(timer)
    }
  }, [serverRunning, shouldShowSnapshot, statusSettled])

  const refreshSnapshot = () => {
    void fetchSnapshotRef.current?.()
  }

  useEffect(() => () => {
    if (fallbackUrlRef.current) { URL.revokeObjectURL(fallbackUrlRef.current); fallbackUrlRef.current = null }
  }, [])

  const previewError = previewStartError || preview.error
  const visibleFallback = shouldShowSnapshot ? fallbackSnapshot : null
  return {
    mode, videoRef, mediaStream: preview.mediaStream, fallbackSnapshot: visibleFallback, lastFramePoster: holdingPoster, captureLastFrame: preview.captureLastFrame, showLivePreview: mode === 'live' ? showLivePreview : false,
    inputReady: preview.inputReady, sendTouch: preview.sendTouch, sendScroll: preview.sendScroll, sendCommand: preview.sendCommand, refreshSnapshot,
    isConnecting: mode === 'live' && CONNECTING.has(preview.status),
    connectionStatus: preview.status, connectionError: previewError, reconnectPreview,
    statusText: mode === 'off' ? '预览已关闭'
      : mode === 'snapshot' ? (visibleFallback ? '画面快照 · 10s' : '等待画面快照')
      : showLivePreview || holdingPoster ? 'Live' : previewError ? '实时连接失败' : visibleFallback ? '正在连接实时画面' : preview.status,
    headerStatusText: mode === 'off' ? '已关闭'
      : mode === 'snapshot' ? (visibleFallback ? '画面快照' : '等待快照')
      : showLivePreview || holdingPoster ? `${preview.stats?.width || 0}×${preview.stats?.height || 0}` : previewError && !CONNECTING.has(preview.status) ? '连接失败' : visibleFallback ? '实时连接中' : '连接中',
  }
}
