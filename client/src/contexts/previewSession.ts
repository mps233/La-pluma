import { createContext, useContext, useEffect, useRef, type RefObject } from 'react'
import { useScrcpyWebRTC } from '../hooks/useScrcpyWebRTC'

export type PreviewSession = ReturnType<typeof useScrcpyWebRTC>
type PreviewHookOptions = Omit<Parameters<typeof useScrcpyWebRTC>[0], 'videoRef'>

export const PreviewSessionContext = createContext<{ session: PreviewSession; activeVideoRef: RefObject<HTMLVideoElement | null> } | null>(null)

export function usePreviewConnection(videoRef: RefObject<HTMLVideoElement | null>, options: PreviewHookOptions): PreviewSession {
  const context = useContext(PreviewSessionContext)
  const localSession = useScrcpyWebRTC({ ...options, videoRef, passive: Boolean(context) })
  const contextRef = useRef(context)
  useEffect(() => { contextRef.current = context }, [context])
  const mediaStream = context?.session.mediaStream ?? null

  useEffect(() => {
    const activeContext = contextRef.current
    const video = videoRef.current
    if (!activeContext || !video) return undefined
    activeContext.activeVideoRef.current = video
    video.srcObject = mediaStream
    if (mediaStream) void video.play().catch(() => undefined)
    return () => {
      if (activeContext.activeVideoRef.current === video) activeContext.activeVideoRef.current = null
      video.srcObject = null
    }
  }, [mediaStream, videoRef])

  return context?.session ?? localSession
}
