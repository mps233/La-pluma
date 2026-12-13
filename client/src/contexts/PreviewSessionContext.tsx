import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useScrcpyWebRTC } from '../hooks/useScrcpyWebRTC'
import { buildPreviewScrcpyOptions, usePreviewStore } from '@/state'
import { maaApi } from '../services/api'
import { captureVideoFrame, PreviewSessionContext } from './previewSession'

export function PreviewSessionProvider({ children }: { children: ReactNode }) {
  const activeVideoRef = useRef<HTMLVideoElement | null>(null)
  const [lastFramePoster, setLastFramePoster] = useState<string | null>(null)
  const streamIdRef = useRef<string | null>(null)
  const quality = usePreviewStore(s => s.quality)
  const fps = usePreviewStore(s => s.fps)
  const maxSize = usePreviewStore(s => s.maxSize)
  const bitrateMbps = usePreviewStore(s => s.bitrateMbps)
  const scrcpyOptions = useMemo(() => buildPreviewScrcpyOptions({ quality, fps, maxSize, bitrateMbps }), [bitrateMbps, fps, maxSize, quality])
  const session = useScrcpyWebRTC({ videoRef: activeVideoRef, deviceId: 'mumu-la-pluma', signalingUrl: '/webrtc-signaling', connectionPath: 'auto', ipPreference: 'ipv4', scrcpyOptions })
  const prevOptsRef = useRef(scrcpyOptions)
  const restartingRef = useRef(false)
  const { status, connect, disconnect, mediaStream } = session

  const captureLastFrame = useCallback((video?: HTMLVideoElement | null) => {
    const frame = captureVideoFrame(video ?? activeVideoRef.current)
    if (frame) setLastFramePoster(frame)
    return frame
  }, [])

  const clearLastFrame = useCallback(() => {
    setLastFramePoster(null)
  }, [])

  useEffect(() => {
    const nextId = mediaStream?.id ?? null
    if (!nextId || (streamIdRef.current && streamIdRef.current !== nextId)) {
      queueMicrotask(() => setLastFramePoster(null))
    }
    streamIdRef.current = nextId
  }, [mediaStream])

  useEffect(() => {
    if (prevOptsRef.current === scrcpyOptions) return
    prevOptsRef.current = scrcpyOptions
    if (restartingRef.current || status !== 'connected') return
    restartingRef.current = true
    clearLastFrame()
    void (async () => {
      try {
        disconnect()
        await maaApi.stopWebrtc().catch(() => undefined)
        const result = await maaApi.startWebrtc('default', 'mumu-la-pluma', undefined, scrcpyOptions)
        if (result.success) connect()
      } finally {
        restartingRef.current = false
      }
    })()
  }, [scrcpyOptions, status, connect, disconnect, clearLastFrame])

  const value = useMemo(() => ({
    session,
    activeVideoRef,
    lastFramePoster,
    captureLastFrame,
    clearLastFrame,
  }), [captureLastFrame, clearLastFrame, lastFramePoster, session])
  return <PreviewSessionContext value={value}>{children}</PreviewSessionContext>
}
