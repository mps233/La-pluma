import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchWithAuth } from '../services/api'

type WebRTCStatus = 'idle' | 'connecting' | 'signaling' | 'waiting_offer' | 'connecting_webrtc' | 'connected' | 'disconnected' | 'error'

interface ScrcpyOptions {
  max_fps?: number; max_size?: number; bitrate?: number; min_bitrate?: number; max_bitrate?: number; bwe?: boolean
  audio?: boolean; audio_gain?: number; audio_source?: string; audio_dup?: boolean; audio_low_latency?: boolean
  debug?: boolean; snapshot_interval?: number; power_off?: boolean; stay_awake?: boolean
}

interface UseScrcpyWebRTCOptions {
  deviceId?: string
  signalingUrl?: string
  videoRef: React.RefObject<HTMLVideoElement | null>
  connectionPath?: 'auto' | 'relay' | 'direct'
  ipPreference?: 'auto' | 'ipv4' | 'ipv6'
  scrcpyOptions?: ScrcpyOptions
  passive?: boolean
}

interface VideoStats {
  fps: string | number; bitrate: string | number; rtt: string | number
  width: number; height: number; videoLive: boolean; iceState: RTCIceConnectionState | 'unknown'
}

export interface ScrcpyCommandResult {
  requestId: string; success: boolean; output?: string; error?: string; raw?: unknown
}

interface SignalingPayload {
  type: string; success?: boolean; output?: string; result?: string; error?: string
  request_id?: string; message?: string; sdp: string; candidate: RTCIceCandidateInit
}

interface SignalingMessage {
  message_type?: string; type?: string; ice_servers?: RTCIceServer[]
  device_info?: { displays?: Array<{ x_res?: number; y_res?: number }> }
  error?: string; payload?: SignalingPayload
}

interface RenderedVideoGeometry { actualW: number; actualH: number; offsetX: number; offsetY: number }

const DEFAULT_SIGNALING_PATH = '/webrtc-signaling'
const SIGNALING_RETRY_DELAYS_MS = [300, 800]
const SIGNALING_ATTEMPT_TIMEOUT_MS = 4000
const INPUT_CHANNEL_BACKPRESSURE_BYTES = 64 * 1024
const HEARTBEAT_INTERVAL_MS = 5_000
const OFFER_TIMEOUT_MS = 15_000
const RECONNECT_DELAY_MS = 800
const COMMAND_TIMEOUT_MS = 12_000
const RECOVERY_DELAYS_MS = [800, 2_000, 5_000]
const CONNECTION_HEALTH_INTERVAL_MS = 4_000
const DISCONNECT_GRACE_MS = 8_000
const CONTROL_PLANE_GRACE_MS = 8_000
const INPUT_STABLE_WINDOW_MS = 4_000
const PREVIEW_HIDDEN_DISCONNECT_MS = 180_000
const IN_PROGRESS_STATUSES: WebRTCStatus[] = ['connecting', 'signaling', 'waiting_offer', 'connecting_webrtc']
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

const clearTimer = (ref: React.MutableRefObject<number | null>, interval = false) => {
  if (ref.current === null) return
  if (interval) window.clearInterval(ref.current)
  else window.clearTimeout(ref.current)
  ref.current = null
}

function normalizeCommandResult(payload: SignalingPayload, requestId: string): ScrcpyCommandResult {
  const output = typeof payload.output === 'string' ? payload.output : typeof payload.result === 'string' ? payload.result : undefined
  const error = typeof payload.error === 'string' && payload.error
    ? payload.error
    : payload.success === false && output ? output : ''
  return { requestId, success: payload.success !== false && !error, output, error: error || undefined, raw: payload }
}

export function getRenderedVideoGeometry(cw: number, ch: number, vw: number, vh: number): RenderedVideoGeometry | null {
  if (!cw || !ch || !vw || !vh) return null
  const ratio = vw / vh
  if (cw / ch > ratio) {
    const actualW = ch * ratio
    return { actualW, actualH: ch, offsetX: (cw - actualW) / 2, offsetY: 0 }
  }
  const actualH = cw / ratio
  return { actualW: cw, actualH, offsetX: 0, offsetY: (ch - actualH) / 2 }
}

export function isPointInsideRenderedVideo(clientX: number, clientY: number, rect: Pick<DOMRect, 'left' | 'top'>, g: RenderedVideoGeometry) {
  const x = clientX - rect.left - g.offsetX
  const y = clientY - rect.top - g.offsetY
  return x >= 0 && x <= g.actualW && y >= 0 && y <= g.actualH
}

export type VideoRotation = 0 | 90 | 270

export function parseVideoRotation(raw?: string | number | null): VideoRotation {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (n === 90 || n === 270) return n
  if (n === -90) return 270
  return 0
}

export function mapClientPointToVideo(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>,
  videoWidth: number,
  videoHeight: number,
  targetWidth: number,
  targetHeight: number,
  requireInside: boolean,
  rotation: VideoRotation = 0,
) {
  if (!rect.width || !rect.height || !videoWidth || !videoHeight || !targetWidth || !targetHeight) return null
  const localW = rotation === 0 ? rect.width : rect.height
  const localH = rotation === 0 ? rect.height : rect.width
  const localX = rotation === 90
    ? clientY - rect.top
    : rotation === 270
      ? rect.bottom - clientY
      : clientX - rect.left
  const localY = rotation === 90
    ? rect.right - clientX
    : rotation === 270
      ? clientX - rect.left
      : clientY - rect.top

  const g = getRenderedVideoGeometry(localW, localH, videoWidth, videoHeight)
  if (!g) return null
  const relX = localX - g.offsetX
  const relY = localY - g.offsetY
  if (requireInside && (relX < 0 || relX > g.actualW || relY < 0 || relY > g.actualH)) return null
  return {
    x: Math.max(0, Math.min(targetWidth - 1, Math.round((relX / g.actualW) * targetWidth))),
    y: Math.max(0, Math.min(targetHeight - 1, Math.round((relY / g.actualH) * targetHeight))),
    w: targetWidth,
    h: targetHeight,
  }
}

export function resolveTouchTargetSize(dw: number, dh: number, vw: number, vh: number) {
  if (!dw || !dh || !vw || !vh) return { width: dw, height: dh }
  return (vw > vh) !== (dw > dh) ? { width: dh, height: dw } : { width: dw, height: dh }
}

export function isTouchMoveBackpressured(action: number, bufferedAmount: number) {
  return action === 2 && bufferedAmount > INPUT_CHANNEL_BACKPRESSURE_BYTES
}

export function bindInputChannelReadiness(channel: RTCDataChannel, onChange: (ready: boolean) => void, onClosed?: () => void) {
  channel.bufferedAmountLowThreshold = INPUT_CHANNEL_BACKPRESSURE_BYTES / 2
  const update = () => onChange(channel.readyState === 'open')
  channel.onopen = update
  channel.onclose = () => { update(); onClosed?.() }
  channel.onerror = update
  update()
  return () => { channel.onopen = null; channel.onclose = null; channel.onerror = null }
}

const endpointBase = (u: URL) => `${u.origin}${u.pathname.replace(/\/+$/, '') === '/' ? '' : u.pathname.replace(/\/+$/, '')}`

export function resolveSignalingEndpoints(signalingUrl: string, pageUrl = window.location.href) {
  const page = new URL(pageUrl)
  const fallback = new URL(DEFAULT_SIGNALING_PATH, page)
  let ep: URL
  try { ep = new URL(signalingUrl || DEFAULT_SIGNALING_PATH, page) } catch { ep = fallback }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(ep.protocol)) ep = fallback
  if (page.protocol === 'https:' && (ep.protocol === 'http:' || ep.protocol === 'ws:')) ep = fallback
  ep.search = ''
  ep.hash = ''
  const httpEp = new URL(ep)
  httpEp.protocol = ep.protocol === 'wss:' ? 'https:' : ep.protocol === 'ws:' ? 'http:' : ep.protocol
  const wsEp = new URL(ep)
  wsEp.protocol = ep.protocol === 'https:' ? 'wss:' : ep.protocol === 'http:' ? 'ws:' : ep.protocol
  return { httpBase: endpointBase(httpEp), websocketBase: endpointBase(wsEp) }
}

async function getSignalingToken(httpBase: string, signal: AbortSignal) {
  let res: Response
  try {
    res = await fetchWithAuth(`${httpBase}/api/login`, { method: 'POST', cache: 'no-store', signal })
  } catch {
    throw new Error('暂时无法连接信令服务')
  }
  if (!res.ok) throw new Error(`信令服务登录失败 (HTTP ${res.status})`)
  const data = await res.json().catch(() => null)
  if (typeof data?.token !== 'string' || !data.token.trim()) throw new Error('信令服务返回了无效凭证')
  return data.token as string
}

export function normalizeIceServers(value: unknown): RTCIceServer[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const r = item as Record<string, unknown>
    const urls = (Array.isArray(r.urls) ? r.urls : [r.urls])
      .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      .map(u => u.trim().replace(/^(turns?):@/i, '$1:'))
    if (!urls.length) return []
    const s: RTCIceServer = { urls: urls.length === 1 ? urls[0]! : urls }
    if (typeof r.username === 'string' && r.username) s.username = r.username
    if (typeof r.credential === 'string' && r.credential) s.credential = r.credential
    return [s]
  })
}

const candidateAddr = (c: string) => String(c || '').trim().replace(/^a=/, '').split(/\s+/)[4] || ''
const candidateIsLoopback = (c: string) => { const a = candidateAddr(c); return a.startsWith('127.') || a === '::1' }

function filterCandidateLine(c: string, path: 'auto' | 'relay' | 'direct', ip: 'auto' | 'ipv4' | 'ipv6') {
  const isRelay = c.includes(' typ relay')
  if ((path === 'relay' && !isRelay) || (path === 'direct' && isRelay)) return false
  const addr = candidateAddr(c)
  const isV4 = IPV4_RE.test(addr)
  if (ip === 'ipv4' && addr.includes(':') && !isV4) return false
  if (ip === 'ipv6' && isV4) return false
  return true
}

export function shouldKeepCandidate(c: string, path: 'auto' | 'relay' | 'direct', ip: 'auto' | 'ipv4' | 'ipv6') {
  return Boolean(c) && filterCandidateLine(c, path, ip)
}

export function filterSdpCandidatesForPolicy(sdp: string, path: 'auto' | 'relay' | 'direct', ip: 'auto' | 'ipv4' | 'ipv6', forceDropLoopback = false) {
  const lines = sdp.split('\r\n')
  const dropLoopback = forceDropLoopback || lines.some(l => l.startsWith('a=candidate:') && !candidateIsLoopback(l))
  return lines.filter(l => !l.startsWith('a=candidate:') || ((!dropLoopback || !candidateIsLoopback(l)) && filterCandidateLine(l, path, ip))).join('\r\n')
}

export function useScrcpyWebRTC({
  deviceId = 'mumu-la-pluma',
  signalingUrl = DEFAULT_SIGNALING_PATH,
  videoRef,
  connectionPath = 'relay',
  ipPreference = 'ipv4',
  scrcpyOptions = {},
  passive = false,
}: UseScrcpyWebRTCOptions) {
  const scrcpyOptionsRef = useRef(scrcpyOptions)
  useEffect(() => { scrcpyOptionsRef.current = scrcpyOptions }, [scrcpyOptions])

  const [status, setStatus] = useState<WebRTCStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<VideoStats | null>(null)
  const [inputReady, setInputReady] = useState(false)
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null)
  const [deviceSize, setDeviceSize] = useState({ width: 1080, height: 1920 })

  const wsRef = useRef<WebSocket | null>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const videoReceiverRef = useRef<(RTCRtpReceiver & { playoutDelayHint?: number; jitterBufferTarget?: number | null }) | null>(null)
  const lastJitterTargetMsRef = useRef<number | null>(null)
  const inputChannelRef = useRef<RTCDataChannel | null>(null)
  const inputChannelCleanupRef = useRef<(() => void) | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }])
  const touchSeqRef = useRef(0)
  const connectionGenerationRef = useRef(0)
  const retryTimerRef = useRef<number | null>(null)
  const attemptTimeoutRef = useRef<number | null>(null)
  const authAbortControllerRef = useRef<AbortController | null>(null)
  const heartbeatTimerRef = useRef<number | null>(null)
  const offerTimeoutRef = useRef<number | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const hiddenDisconnectTimerRef = useRef<number | null>(null)
  const disconnectedByHiddenRef = useRef(false)
  const connectionIntentRef = useRef(false)
  const recoveryTimerRef = useRef<number | null>(null)
  const recoveryAttemptRef = useRef(0)
  const recoveryExhaustedRef = useRef(false)
  const recoveryInFlightRef = useRef(false)
  const disconnectGraceTimerRef = useRef<number | null>(null)
  const controlPlaneTimerRef = useRef<number | null>(null)
  const controlPlaneExpiredRef = useRef(false)
  const inputStableTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const connectRef = useRef<((signalingUrlOverride?: string) => void) | null>(null)
  const statusRef = useRef<WebRTCStatus>('idle')
  const pendingCommandsRef = useRef(new Map<string, { requestId: string; resolve: (r: ScrcpyCommandResult) => void; timer: number }>())
  const prevStatsRef = useRef({ timestamp: 0, bytesReceived: 0, framesDecoded: 0 })

  useEffect(() => { statusRef.current = status }, [status])

  const sendForward = useCallback((payload: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ message_type: 'forward', device_id: deviceId, payload }))
    }
  }, [deviceId])

  const startHeartbeat = useCallback((ws: WebSocket) => {
    clearTimer(heartbeatTimerRef, true)
    heartbeatTimerRef.current = window.setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return
      try { ws.send(JSON.stringify({ type: 'ping' })) } catch { /* close handler handles failure */ }
    }, HEARTBEAT_INTERVAL_MS)
  }, [])

  const resolvePendingCommands = useCallback((err: string) => {
    const pending = pendingCommandsRef.current
    pendingCommandsRef.current = new Map()
    pending.forEach(e => { window.clearTimeout(e.timer); e.resolve({ requestId: e.requestId, success: false, error: err }) })
  }, [])

  const clearControlPlaneGrace = useCallback(() => {
    controlPlaneExpiredRef.current = false
    clearTimer(controlPlaneTimerRef)
  }, [])

  const resetRecoveryState = useCallback(() => {
    recoveryAttemptRef.current = 0
    recoveryExhaustedRef.current = false
    clearTimer(recoveryTimerRef)
    clearTimer(disconnectGraceTimerRef)
    clearControlPlaneGrace()
    clearTimer(inputStableTimerRef)
  }, [clearControlPlaneGrace])

  const teardownPeerMedia = useCallback(() => {
    inputChannelRef.current = null
    inputChannelCleanupRef.current?.()
    inputChannelCleanupRef.current = null
    setInputReady(false)
    const pc = pcRef.current
    pcRef.current = null
    videoReceiverRef.current = null
    lastJitterTargetMsRef.current = null
    if (pc) {
      pc.oniceconnectionstatechange = null
      pc.onconnectionstatechange = null
      pc.close()
    }
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    setMediaStream(null)
    if (videoRef.current) videoRef.current.srcObject = null
    prevStatsRef.current = { timestamp: 0, bytesReceived: 0, framesDecoded: 0 }
    setStats(null)
  }, [videoRef])

  const scheduleRecovery = useCallback((force = false) => {
    if (!mountedRef.current || passive || !connectionIntentRef.current || document.hidden) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    if (recoveryTimerRef.current !== null || IN_PROGRESS_STATUSES.includes(statusRef.current)) return
    if (!force && inputChannelRef.current?.readyState === 'open') {
      clearTimer(recoveryTimerRef)
      clearControlPlaneGrace()
      return
    }
    if (recoveryExhaustedRef.current) return
    const attempt = recoveryAttemptRef.current
    if (attempt >= RECOVERY_DELAYS_MS.length) {
      recoveryExhaustedRef.current = true
      setError('预览连接已断开，请重新连接预览')
      setStatus('error')
      return
    }
    recoveryTimerRef.current = window.setTimeout(() => {
      recoveryTimerRef.current = null
      if (!mountedRef.current || passive || !connectionIntentRef.current || document.hidden) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (IN_PROGRESS_STATUSES.includes(statusRef.current)) return
      const pc = pcRef.current
      const ch = inputChannelRef.current
      if (pc?.connectionState === 'connected' && pc.iceConnectionState !== 'failed' && wsRef.current?.readyState === WebSocket.OPEN) {
        if (ch?.readyState === 'open') { clearTimer(recoveryTimerRef); clearControlPlaneGrace(); return }
        if ((ch === null || ch.readyState === 'connecting') && !controlPlaneExpiredRef.current) return
      }
      if (pc && (pc.connectionState === 'new' || pc.connectionState === 'connecting')) return
      if (!force && ch?.readyState === 'open') { clearTimer(recoveryTimerRef); clearControlPlaneGrace(); return }
      recoveryAttemptRef.current += 1
      recoveryInFlightRef.current = true
      try { connectRef.current?.() } finally { recoveryInFlightRef.current = false }
    }, RECOVERY_DELAYS_MS[attempt])
  }, [clearControlPlaneGrace, passive])

  const armControlPlaneGrace = useCallback(() => {
    if (!mountedRef.current || passive || !connectionIntentRef.current || document.hidden) return
    if (controlPlaneExpiredRef.current) { scheduleRecovery(true); return }
    if (controlPlaneTimerRef.current !== null) return
    controlPlaneTimerRef.current = window.setTimeout(() => {
      controlPlaneTimerRef.current = null
      if (!mountedRef.current || passive || !connectionIntentRef.current || document.hidden) return
      if (pcRef.current?.connectionState !== 'connected' || inputChannelRef.current?.readyState === 'open') return
      controlPlaneExpiredRef.current = true
      scheduleRecovery(true)
    }, CONTROL_PLANE_GRACE_MS)
  }, [passive, scheduleRecovery])

  const checkConnectionHealth = useCallback((fromInterval: boolean) => {
    if (!mountedRef.current || passive || !connectionIntentRef.current || document.hidden) return
    if (IN_PROGRESS_STATUSES.includes(statusRef.current)) return
    const pc = pcRef.current
    const ch = inputChannelRef.current
    if (statusRef.current === 'error' && ch?.readyState !== 'open') { scheduleRecovery(true); return }
    if (!pc) {
      if (!fromInterval || statusRef.current === 'disconnected' || (statusRef.current === 'error' && !recoveryExhaustedRef.current)) {
        scheduleRecovery(true)
      }
      return
    }
    if (pc.connectionState === 'connected') {
      if (pc.iceConnectionState === 'failed' || wsRef.current?.readyState !== WebSocket.OPEN) { scheduleRecovery(true); return }
      if (ch?.readyState === 'open') return
      if (ch?.readyState === 'closed') { scheduleRecovery(); return }
      armControlPlaneGrace()
      return
    }
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || (!fromInterval && pc.connectionState === 'disconnected')) {
      scheduleRecovery(true)
    }
  }, [armControlPlaneGrace, passive, scheduleRecovery])

  const filterSdpCandidates = useCallback((sdp: string, forceDropLoopback = false) =>
    filterSdpCandidatesForPolicy(sdp, connectionPath, ipPreference, forceDropLoopback), [connectionPath, ipPreference])

  const createPeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current
    let pc: RTCPeerConnection
    try {
      pc = new RTCPeerConnection({ iceServers: iceServersRef.current, iceTransportPolicy: connectionPath === 'relay' ? 'relay' : 'all' })
    } catch (err) {
      setError(`实时连接初始化失败: ${err instanceof Error ? err.message : String(err)}`)
      setStatus('error')
      throw err
    }
    pcRef.current = pc
    const initStream = new MediaStream()
    streamRef.current = initStream
    setMediaStream(initStream)

    pc.ontrack = evt => {
      if (pcRef.current !== pc || evt.track.kind !== 'video') return
      const receiver = evt.receiver as RTCRtpReceiver & { playoutDelayHint?: number; jitterBufferTarget?: number | null }
      videoReceiverRef.current = receiver
      lastJitterTargetMsRef.current = 15
      try {
        if (receiver && 'playoutDelayHint' in receiver) receiver.playoutDelayHint = 0.015
        if (receiver && 'jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 15
      } catch { /* ignore unsupported receiver hints */ }
      const s = streamRef.current || new MediaStream()
      streamRef.current = s
      if (!s.getTracks().some(t => t.id === evt.track.id)) s.addTrack(evt.track)
      if (videoRef.current) {
        videoRef.current.srcObject = s
        void videoRef.current.play().catch(() => {})
      }
    }

    pc.onicecandidate = evt => {
      if (pcRef.current !== pc || !evt.candidate) return
      const c = evt.candidate.candidate
      if (candidateIsLoopback(c) || !shouldKeepCandidate(c, connectionPath, ipPreference)) return
      sendForward({ type: 'ice-candidate', candidate: { candidate: c, sdpMid: evt.candidate.sdpMid, sdpMLineIndex: evt.candidate.sdpMLineIndex } })
    }

    pc.ondatachannel = evt => {
      if (pcRef.current !== pc || evt.channel.label !== 'input-channel') return
      const ch = evt.channel
      inputChannelCleanupRef.current?.()
      inputChannelRef.current = ch
      inputChannelCleanupRef.current = bindInputChannelReadiness(ch, ready => {
        if (inputChannelRef.current !== ch) return
        setInputReady(ready)
        clearTimer(inputStableTimerRef)
        if (!ready) return
        clearTimer(recoveryTimerRef)
        clearControlPlaneGrace()
        inputStableTimerRef.current = window.setTimeout(() => {
          inputStableTimerRef.current = null
          if (inputChannelRef.current !== ch || ch.readyState !== 'open') return
          recoveryAttemptRef.current = 0
          recoveryExhaustedRef.current = false
          clearTimer(recoveryTimerRef)
          clearControlPlaneGrace()
        }, INPUT_STABLE_WINDOW_MS)
        if (pc.connectionState === 'connected') { setError(null); setStatus('connected') }
      }, () => { if (inputChannelRef.current === ch) scheduleRecovery() })
    }

    pc.oniceconnectionstatechange = () => {
      if (pcRef.current !== pc) return
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') setStatus('connected')
      else if (pc.iceConnectionState === 'failed') {
        setError('ICE connection failed')
        setStatus('error')
        clearControlPlaneGrace()
        clearTimer(inputStableTimerRef)
        scheduleRecovery(true)
      }
    }

    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return
      const s = pc.connectionState
      if (s === 'connected') {
        clearTimer(disconnectGraceTimerRef)
        setStatus('connected')
        const ch = inputChannelRef.current
        if (ch?.readyState === 'open') { clearControlPlaneGrace(); clearTimer(recoveryTimerRef) }
        else if (ch?.readyState === 'closed') { clearControlPlaneGrace(); scheduleRecovery() }
        else armControlPlaneGrace()
        return
      }
      if (s === 'failed' || s === 'closed' || s === 'disconnected') {
        if (s === 'failed') setError('WebRTC connection failed')
        setStatus(s === 'failed' ? 'error' : 'disconnected')
        clearControlPlaneGrace()
        clearTimer(inputStableTimerRef)
        if (s !== 'disconnected') { scheduleRecovery(true); return }
        if (disconnectGraceTimerRef.current === null) {
          disconnectGraceTimerRef.current = window.setTimeout(() => {
            disconnectGraceTimerRef.current = null
            if (pcRef.current === pc && pc.connectionState !== 'connected') scheduleRecovery(true)
          }, DISCONNECT_GRACE_MS)
        }
      }
    }

    return pc
  }, [armControlPlaneGrace, clearControlPlaneGrace, connectionPath, ipPreference, scheduleRecovery, sendForward, videoRef])

  const teardownConnection = useCallback(() => {
    clearTimer(heartbeatTimerRef, true)
    clearTimer(offerTimeoutRef)
    clearTimer(recoveryTimerRef)
    clearTimer(disconnectGraceTimerRef)
    clearControlPlaneGrace()
    clearTimer(inputStableTimerRef)
    clearTimer(reconnectTimerRef)
    resolvePendingCommands('连接已断开')
    clearTimer(retryTimerRef)
    clearTimer(attemptTimeoutRef)
    authAbortControllerRef.current?.abort()
    authAbortControllerRef.current = null
    teardownPeerMedia()
    const ws = wsRef.current
    wsRef.current = null
    if (ws && ws.readyState < WebSocket.CLOSING) ws.close()
  }, [clearControlPlaneGrace, resolvePendingCommands, teardownPeerMedia])

  const disconnect = useCallback(() => {
    if (passive) return
    connectionIntentRef.current = false
    resetRecoveryState()
    disconnectedByHiddenRef.current = false
    clearTimer(hiddenDisconnectTimerRef)
    connectionGenerationRef.current += 1
    teardownConnection()
    setError(null)
    setStatus('disconnected')
  }, [passive, resetRecoveryState, teardownConnection])

  const connect = useCallback((signalingUrlOverride?: string) => {
    if (passive) return
    connectionIntentRef.current = true
    if (!recoveryInFlightRef.current) resetRecoveryState()
    const generation = ++connectionGenerationRef.current
    const hadActive = Boolean(wsRef.current || pcRef.current)
    teardownConnection()

    const requested = resolveSignalingEndpoints(signalingUrlOverride || signalingUrl)
    const gateway = resolveSignalingEndpoints(DEFAULT_SIGNALING_PATH)
    let endpoints = requested
    try { if (new URL(requested.httpBase).origin !== window.location.origin) endpoints = gateway } catch { endpoints = gateway }
    setStatus('connecting')
    setError(null)

    const armProtocolTimeout = (message: string) => {
      clearTimer(offerTimeoutRef)
      offerTimeoutRef.current = window.setTimeout(() => {
        offerTimeoutRef.current = null
        if (connectionGenerationRef.current !== generation) return
        setError(message); setStatus('error'); resolvePendingCommands(message)
      }, OFFER_TIMEOUT_MS)
    }

    const attemptConnection = (attemptIndex: number) => {
      if (connectionGenerationRef.current !== generation) return
      let finished = false
      let socket: WebSocket | null = null
      let attemptTimeout: number | null = null
      const abort = new AbortController()
      authAbortControllerRef.current = abort

      const clearAttempt = () => {
        if (attemptTimeout !== null) {
          window.clearTimeout(attemptTimeout)
          if (attemptTimeoutRef.current === attemptTimeout) attemptTimeoutRef.current = null
          attemptTimeout = null
        }
        if (authAbortControllerRef.current === abort) authAbortControllerRef.current = null
        abort.abort()
      }

      const failStartup = (reason: unknown) => {
        if (finished || connectionGenerationRef.current !== generation) return
        finished = true
        clearAttempt()
        clearTimer(heartbeatTimerRef, true)
        clearTimer(offerTimeoutRef)
        resolvePendingCommands('信令连接未建立')
        if (socket) {
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
          if (wsRef.current === socket) wsRef.current = null
          if (socket.readyState < WebSocket.CLOSING) socket.close()
        }
        const retryDelay = SIGNALING_RETRY_DELAYS_MS[attemptIndex]
        if (retryDelay !== undefined) {
          setError(null)
          setStatus('connecting')
          retryTimerRef.current = window.setTimeout(() => { retryTimerRef.current = null; attemptConnection(attemptIndex + 1) }, retryDelay)
          return
        }
        setError(reason instanceof Error ? reason.message : '信令服务暂时不可用，请稍后重试')
        setStatus('error')
      }

      attemptTimeout = window.setTimeout(() => failStartup(new Error('信令连接超时，请稍后重试')), SIGNALING_ATTEMPT_TIMEOUT_MS)
      attemptTimeoutRef.current = attemptTimeout

      void getSignalingToken(endpoints.httpBase, abort.signal).then(token => {
        if (finished || connectionGenerationRef.current !== generation) return
        const q = deviceId ? `&deviceId=${encodeURIComponent(deviceId)}` : ''
        const ws = new WebSocket(`${endpoints.websocketBase}/connect_client?token=${encodeURIComponent(token)}${q}`)
        socket = ws
        wsRef.current = ws
        let opened = false

        ws.onopen = () => {
          if (connectionGenerationRef.current !== generation) { ws.close(); return }
          opened = finished = true
          clearAttempt()
          setError(null)
          setStatus('signaling')
          startHeartbeat(ws)
          ws.send(JSON.stringify({ message_type: 'connect', device_id: deviceId }))
          armProtocolTimeout('等待信令配置超时，请重新连接预览')
        }

        ws.onmessage = event => {
          if (connectionGenerationRef.current !== generation) return
          let msg: SignalingMessage
          try { msg = JSON.parse(event.data) } catch { setError('收到无效的信令消息'); setStatus('error'); return }
          const type = msg.message_type || msg.type
          if (type === 'pong') return
          if (type === 'config') {
            if (Array.isArray(msg.ice_servers) && msg.ice_servers.length > 0) iceServersRef.current = normalizeIceServers(msg.ice_servers)
            setStatus('waiting_offer')
            sendForward({
              type: 'request-offer',
              ip_preference: ipPreference,
              scrcpy_options: { max_fps: 30, max_size: 1280, bitrate: 4000000, min_bitrate: 1000000, max_bitrate: 8000000, bwe: true, audio: false, snapshot_interval: 10, ...scrcpyOptionsRef.current },
            })
            armProtocolTimeout('等待设备画面超时，请重新连接预览')
            return
          }
          const display = msg.device_info?.displays?.[0]
          if (type === 'device_info' && display) { setDeviceSize({ width: display.x_res || 1080, height: display.y_res || 1920 }); return }
          if (type === 'error') {
            clearTimer(offerTimeoutRef); clearTimer(recoveryTimerRef)
            const m = msg.error || '信令服务返回错误'
            setError(m); setStatus('error'); resolvePendingCommands(m)
            return
          }
          if (type !== 'device_msg' || !msg.payload?.type) return
          const payload = msg.payload
          if (payload.type === 'command_result') {
            const reqId = typeof payload.request_id === 'string' ? payload.request_id : ''
            const pending = pendingCommandsRef.current.get(reqId)
            if (pending) { window.clearTimeout(pending.timer); pendingCommandsRef.current.delete(reqId); pending.resolve(normalizeCommandResult(payload, reqId)) }
            return
          }
          if (payload.type === 'scrcpy_error') {
            clearTimer(offerTimeoutRef); clearTimer(recoveryTimerRef)
            const m = typeof payload.message === 'string' && payload.message ? payload.message : '设备端视频服务启动失败'
            setError(m); setStatus('error'); resolvePendingCommands(m); teardownPeerMedia()
            return
          }
          if (payload.type === 'offer') {
            clearTimer(offerTimeoutRef); setError(null); setStatus('connecting_webrtc')
            const pc = createPeerConnection()
            const isCurrent = () => connectionGenerationRef.current === generation && pcRef.current === pc
            void (async () => {
              try {
                await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: filterSdpCandidates(payload.sdp) }))
                if (!isCurrent()) return
                const answer = await pc.createAnswer()
                if (!isCurrent()) return
                let sdp = answer.sdp || ''
                if (/m=video 0/i.test(sdp)) { setError('浏览器未接受视频流，请尝试其他浏览器或重新连接预览'); setStatus('error'); return }
                const bps = Math.max(1_000_000, scrcpyOptionsRef.current.max_bitrate || scrcpyOptionsRef.current.bitrate || 8_000_000)
                sdp = sdp
                  .replace(/m=video ([1-9]\d* .*)\r\n/g, `m=video $1\r\nb=AS:${Math.round(bps / 1000)}\r\n`)
                  .replace(/a=fmtp:(\d+) (.*)\r\n/g, `a=fmtp:$1 $2;x-google-start-bitrate=${bps};x-google-max-bitrate=${bps}\r\n`)
                await pc.setLocalDescription(new RTCSessionDescription({ type: 'answer', sdp }))
                if (!isCurrent() || !pc.localDescription) return
                sendForward({ type: 'answer', sdp: filterSdpCandidates(pc.localDescription.sdp || '', true) })
              } catch (err) {
                if (!isCurrent()) return
                setError(`SDP 处理失败: ${err instanceof Error ? err.message : String(err)}`)
                setStatus('error')
              }
            })()
          } else if (payload.type === 'ice-candidate' && payload.candidate) {
            const c = payload.candidate.candidate ?? ''
            if (!candidateIsLoopback(c) && shouldKeepCandidate(c, connectionPath, ipPreference)) {
              void pcRef.current?.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {})
            }
          }
        }

        ws.onerror = () => { if (!opened) failStartup(new Error('信令连接暂时不可用，请稍后重试')) }
        ws.onclose = evt => {
          if (connectionGenerationRef.current !== generation) return
          clearTimer(heartbeatTimerRef, true); clearTimer(offerTimeoutRef); resolvePendingCommands('信令连接已中断')
          if (!opened) { failStartup(new Error(evt.code === 1008 ? '信令认证失败，请稍后重试' : '信令连接暂时不可用，请稍后重试')); return }
          if (wsRef.current === ws) wsRef.current = null
          if (evt.code === 1000) { setError(null); setStatus('disconnected') }
          else { setError('信令连接已中断，请重新启动预览'); setStatus('error') }
        }
      }).catch(failStartup)
    }

    const begin = () => { if (connectionGenerationRef.current === generation) attemptConnection(0) }
    if (hadActive) reconnectTimerRef.current = window.setTimeout(() => { reconnectTimerRef.current = null; begin() }, RECONNECT_DELAY_MS)
    else begin()
  }, [connectionPath, createPeerConnection, deviceId, filterSdpCandidates, ipPreference, passive, resetRecoveryState, resolvePendingCommands, sendForward, signalingUrl, startHeartbeat, teardownConnection, teardownPeerMedia])

  useEffect(() => { connectRef.current = connect }, [connect])

  const mapVideoPoint = useCallback((clientX: number, clientY: number, requireInside: boolean, targetVideo?: HTMLVideoElement | null) => {
    const video = targetVideo || videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) return null
    const rect = video.getBoundingClientRect()
    const rotation = parseVideoRotation(video.dataset?.videoRotation)
    const { width: w, height: h } = resolveTouchTargetSize(deviceSize.width, deviceSize.height, video.videoWidth, video.videoHeight)
    return mapClientPointToVideo(clientX, clientY, rect, video.videoWidth, video.videoHeight, w, h, requireInside, rotation)
  }, [deviceSize.height, deviceSize.width, videoRef])

  const sendTouch = useCallback((action: number, clientX: number, clientY: number, id = 0, targetVideo?: HTMLVideoElement | null) => {
    const ch = inputChannelRef.current
    if (!ch || ch.readyState !== 'open' || isTouchMoveBackpressured(action, ch.bufferedAmount)) return false
    const pt = mapVideoPoint(clientX, clientY, action === 0, targetVideo)
    const coords = pt ?? (action === 1 || action === 3 ? { x: 0, y: 0, w: deviceSize.width, h: deviceSize.height } : null)
    if (!coords) return false
    try {
      ch.send(JSON.stringify({ type: 'touch', id, seq: ++touchSeqRef.current, client_ts_ms: Date.now(), action, ...coords }))
      return true
    } catch { return false }
  }, [deviceSize.height, deviceSize.width, mapVideoPoint])

  const sendScroll = useCallback((deltaX: number, deltaY: number, clientX: number, clientY: number, targetVideo?: HTMLVideoElement | null) => {
    const ch = inputChannelRef.current
    if (!ch || ch.readyState !== 'open') return false
    const video = targetVideo || videoRef.current
    const rotation = parseVideoRotation(video?.dataset?.videoRotation)
    const pt = mapVideoPoint(clientX, clientY, true, video)
    if (!pt) return false
    const hscroll = rotation === 90 ? deltaY : rotation === 270 ? -deltaY : deltaX
    const vscroll = rotation === 90 ? -deltaX : rotation === 270 ? deltaX : deltaY
    try {
      ch.send(JSON.stringify({ type: 'scroll', ...pt, hscroll, vscroll, buttons: 0, client_ts_ms: Date.now() }))
      return true
    } catch { return false }
  }, [mapVideoPoint, videoRef])

  const sendCommand = useCallback((command: string): Promise<ScrcpyCommandResult> => {
    const ws = wsRef.current
    if (ws?.readyState !== WebSocket.OPEN) return Promise.resolve({ requestId: '', success: false, error: '信令连接未就绪' })
    const requestId = Math.random().toString(36).slice(2)
    return new Promise<ScrcpyCommandResult>(resolve => {
      const timer = window.setTimeout(() => {
        pendingCommandsRef.current.delete(requestId)
        resolve({ requestId, success: false, error: '命令执行超时' })
      }, COMMAND_TIMEOUT_MS)
      pendingCommandsRef.current.set(requestId, { requestId, resolve, timer })
      try {
        ws.send(JSON.stringify({ message_type: 'command', device_id: deviceId, request_id: requestId, command }))
      } catch {
        window.clearTimeout(timer)
        pendingCommandsRef.current.delete(requestId)
        resolve({ requestId, success: false, error: '命令发送失败' })
      }
    })
  }, [deviceId])

  useEffect(() => {
    const timer = window.setInterval(async () => {
      const pc = pcRef.current
      if (!pc || document.hidden) return
      const reports = await pc.getStats().catch(() => null)
      if (!reports) return
      let rtt = 0
      let isRelay = false
      for (const r of reports.values()) {
        if (r.type === 'candidate-pair' && (r.state === 'succeeded' || r.selected || r.nominated)) {
          rtt = (r.currentRoundTripTime || 0) * 1000
          const localCand = r.localCandidateId ? reports.get(r.localCandidateId) : null
          const remoteCand = r.remoteCandidateId ? reports.get(r.remoteCandidateId) : null
          isRelay = localCand?.candidateType === 'relay' || remoteCand?.candidateType === 'relay'
          break
        }
      }
      const receiver = videoReceiverRef.current
      if (receiver) {
        const targetMs = !isRelay && rtt > 0 && rtt < 12 ? 0 : (isRelay || rtt >= 12 ? 25 : 15)
        if (lastJitterTargetMsRef.current !== targetMs) {
          lastJitterTargetMsRef.current = targetMs
          try {
            if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = targetMs / 1000
            if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = targetMs
          } catch { /* ignore unsupported receiver hints */ }
        }
      }
      for (const r of reports.values()) {
        if (r.type === 'inbound-rtp' && r.kind === 'video') {
          const prev = prevStatsRef.current
          const dt = prev.timestamp ? (r.timestamp - prev.timestamp) / 1000 : 0
          prevStatsRef.current = { timestamp: r.timestamp, bytesReceived: r.bytesReceived, framesDecoded: r.framesDecoded }
          const track = streamRef.current?.getVideoTracks()[0]
          const next = {
            fps: dt > 0 ? ((r.framesDecoded - prev.framesDecoded) / dt).toFixed(0) : 0,
            bitrate: dt > 0 ? (((r.bytesReceived - prev.bytesReceived) * 8) / dt / 1000).toFixed(0) : 0,
            rtt: rtt.toFixed(0),
            width: videoRef.current?.videoWidth || 0,
            height: videoRef.current?.videoHeight || 0,
            videoLive: track?.readyState === 'live' && !track.muted,
            iceState: pc.iceConnectionState || 'unknown',
          }
          setStats(cur => (
            cur && cur.fps === next.fps && cur.bitrate === next.bitrate && cur.rtt === next.rtt
            && cur.width === next.width && cur.height === next.height
            && cur.videoLive === next.videoLive && cur.iceState === next.iceState
              ? cur
              : next
          ))
          break
        }
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [inputReady, videoRef])

  const scheduleHiddenDisconnect = useCallback(() => {
    if (!connectionIntentRef.current || hiddenDisconnectTimerRef.current !== null) return
    hiddenDisconnectTimerRef.current = window.setTimeout(() => {
      hiddenDisconnectTimerRef.current = null
      if (!connectionIntentRef.current) return
      disconnectedByHiddenRef.current = true
      connectionGenerationRef.current += 1
      teardownConnection()
      setError(null)
      setStatus('disconnected')
    }, PREVIEW_HIDDEN_DISCONNECT_MS)
  }, [teardownConnection])

  useEffect(() => {
    if (passive) return undefined
    clearTimer(hiddenDisconnectTimerRef)
    if (disconnectedByHiddenRef.current) {
      disconnectedByHiddenRef.current = false
      queueMicrotask(() => connect())
    }
    return () => scheduleHiddenDisconnect()
  }, [connect, passive, scheduleHiddenDisconnect])

  useEffect(() => {
    if (passive) return undefined
    const handleResume = () => {
      if (document.hidden) return
      clearTimer(hiddenDisconnectTimerRef)
      if (!connectionIntentRef.current) return
      if (disconnectedByHiddenRef.current) { disconnectedByHiddenRef.current = false; connect(); return }
      checkConnectionHealth(false)
    }
    const handleVisibility = () => { if (document.hidden) scheduleHiddenDisconnect(); else handleResume() }
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('pageshow', handleResume)
    window.addEventListener('online', handleResume)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('pageshow', handleResume)
      window.removeEventListener('online', handleResume)
    }
  }, [checkConnectionHealth, connect, passive, scheduleHiddenDisconnect])

  useEffect(() => {
    if (passive) return undefined
    const timer = window.setInterval(() => checkConnectionHealth(true), CONNECTION_HEALTH_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [checkConnectionHealth, passive])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimer(recoveryTimerRef)
      clearTimer(disconnectGraceTimerRef)
      clearControlPlaneGrace()
      clearTimer(inputStableTimerRef)
    }
  }, [clearControlPlaneGrace])

  return { status, error, stats, inputReady, mediaStream, connect, disconnect, sendTouch, sendScroll, sendCommand }
}
