import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useScrcpyWebRTC } from '../hooks/useScrcpyWebRTC'
import { buildPreviewScrcpyOptions, usePreviewStore } from '@/state'
import { maaApi } from '../services/api'
import { PreviewSessionContext } from './previewSession'

export function PreviewSessionProvider({ children }: { children: ReactNode }) {
  const activeVideoRef = useRef<HTMLVideoElement | null>(null)
  const quality = usePreviewStore(s => s.quality)
  const fps = usePreviewStore(s => s.fps)
  const maxSize = usePreviewStore(s => s.maxSize)
  const bitrateMbps = usePreviewStore(s => s.bitrateMbps)
  const scrcpyOptions = useMemo(() => buildPreviewScrcpyOptions({ quality, fps, maxSize, bitrateMbps }), [bitrateMbps, fps, maxSize, quality])
  const session = useScrcpyWebRTC({ videoRef: activeVideoRef, deviceId: 'mumu-la-pluma', signalingUrl: '/webrtc-signaling', connectionPath: 'auto', ipPreference: 'ipv4', scrcpyOptions })
  const prevOptsRef = useRef(scrcpyOptions)
  const restartingRef = useRef(false)
  const { status, connect, disconnect } = session

  useEffect(() => {
    if (prevOptsRef.current === scrcpyOptions) return
    prevOptsRef.current = scrcpyOptions
    if (restartingRef.current || status !== 'connected') return
    restartingRef.current = true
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
  }, [scrcpyOptions, status, connect, disconnect])

  const value = useMemo(() => ({ session, activeVideoRef }), [session])
  return <PreviewSessionContext value={value}>{children}</PreviewSessionContext>
}
