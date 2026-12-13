import { createContext, useCallback, useContext, useEffect, useRef, type RefObject } from 'react'
import { useScrcpyWebRTC } from '../hooks/useScrcpyWebRTC'

export type PreviewSession = ReturnType<typeof useScrcpyWebRTC>
type PreviewHookOptions = Omit<Parameters<typeof useScrcpyWebRTC>[0], 'videoRef'>

export function captureVideoFrame(video: HTMLVideoElement | null): string | null {
  if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
    return null
  }
  try {
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
    return dataUrl.startsWith('data:image/') ? dataUrl : null
  } catch {
    return null
  }
}

export function waitForVideoFirstFrame(video: HTMLVideoElement, onReady: () => void): () => void {
  let cancelled = false
  let rvfcId: number | null = null
  let rafId: number | null = null
  let timerId: number | null = null

  const cleanupTimers = () => {
    if (rvfcId !== null && typeof video.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(rvfcId)
      rvfcId = null
    }
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
    if (timerId !== null) {
      window.clearTimeout(timerId)
      timerId = null
    }
  }

  const finish = () => {
    if (cancelled) return
    cancelled = true
    cleanupTimers()
    onReady()
  }

  const scheduleAfterData = () => {
    if (cancelled) return
    if (typeof video.requestVideoFrameCallback === 'function') {
      rvfcId = video.requestVideoFrameCallback(() => finish())
      timerId = window.setTimeout(finish, 180)
      return
    }
    rafId = window.requestAnimationFrame(finish)
  }

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
    scheduleAfterData()
  } else {
    video.addEventListener('loadeddata', scheduleAfterData, { once: true })
    video.addEventListener('playing', scheduleAfterData, { once: true })
  }

  return () => {
    cancelled = true
    video.removeEventListener('loadeddata', scheduleAfterData)
    video.removeEventListener('playing', scheduleAfterData)
    cleanupTimers()
  }
}

export interface PreviewSessionContextValue {
  session: PreviewSession
  activeVideoRef: RefObject<HTMLVideoElement | null>
  lastFramePoster: string | null
  captureLastFrame: (video?: HTMLVideoElement | null) => string | null
  clearLastFrame: () => void
}

export const PreviewSessionContext = createContext<PreviewSessionContextValue | null>(null)

export type PreviewConnection = PreviewSession & {
  lastFramePoster: string | null
  captureLastFrame: (video?: HTMLVideoElement | null) => string | null
}

export function usePreviewConnection(videoRef: RefObject<HTMLVideoElement | null>, options: PreviewHookOptions): PreviewConnection {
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
    if (mediaStream) void Promise.resolve(video.play?.()).catch(() => undefined)
    return () => {
      if (mediaStream) activeContext.captureLastFrame(video)
      if (activeContext.activeVideoRef.current === video) activeContext.activeVideoRef.current = null
      video.srcObject = null
    }
  }, [mediaStream, videoRef])

  const fallbackCapture = useCallback((video?: HTMLVideoElement | null) => (
    captureVideoFrame(video ?? videoRef.current)
  ), [videoRef])

  const session = context?.session ?? localSession
  const lastFramePoster = context?.lastFramePoster ?? null
  const captureLastFrame = context?.captureLastFrame ?? fallbackCapture

  return {
    ...session,
    lastFramePoster,
    captureLastFrame,
  }
}
