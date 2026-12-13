import { useCallback, useEffect, useRef, type PointerEvent, type WheelEvent } from 'react'
import type { PreviewSession } from '../contexts/previewSession'

interface TrackedPointer { clientX: number; clientY: number; target: HTMLVideoElement; normalizedId: number }

const normalizePointerId = (pointerId: number) => (pointerId >= 0 ? pointerId : (pointerId >>> 0))

export function useScrcpyInput({ enabled, inputReady, sendTouch, sendScroll }: {
  enabled: boolean; inputReady: boolean; sendTouch: PreviewSession['sendTouch']; sendScroll: PreviewSession['sendScroll']
}) {
  const trackedRef = useRef(new Map<number, TrackedPointer>())
  const pendingRef = useRef(new Map<number, TrackedPointer>())
  const frameRef = useRef<number | null>(null)
  const touchRef = useRef(sendTouch)
  const scrollRef = useRef(sendScroll)
  useEffect(() => { touchRef.current = sendTouch }, [sendTouch])
  useEffect(() => { scrollRef.current = sendScroll }, [sendScroll])
  const interactive = enabled && inputReady

  const flushMoves = useCallback(() => {
    frameRef.current = null
    const entries = Array.from(pendingRef.current.entries())
    pendingRef.current.clear()
    entries.forEach(([id, p]) => { if (trackedRef.current.has(id)) touchRef.current(2, p.clientX, p.clientY, p.normalizedId, p.target) })
  }, [])

  const cancelActiveGestures = useCallback(() => {
    if (frameRef.current !== null) { window.cancelAnimationFrame(frameRef.current); frameRef.current = null }
    pendingRef.current.clear()
    trackedRef.current.forEach(p => touchRef.current(3, p.clientX, p.clientY, p.normalizedId, p.target))
    trackedRef.current.clear()
  }, [])

  const onPointerDown = (e: PointerEvent<HTMLVideoElement>) => {
    if (!interactive) return
    const normalizedId = normalizePointerId(e.pointerId)
    const p = { clientX: e.clientX, clientY: e.clientY, target: e.currentTarget, normalizedId }
    if (!touchRef.current(0, p.clientX, p.clientY, normalizedId, p.target)) return
    trackedRef.current.set(e.pointerId, p)
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
  }

  const onWheel = (e: WheelEvent<HTMLVideoElement>) => {
    if (interactive && scrollRef.current(e.deltaX, e.deltaY, e.clientX, e.clientY, e.currentTarget)) e.preventDefault()
  }

  const onPointerMove = (e: PointerEvent<HTMLVideoElement>) => {
    const existing = trackedRef.current.get(e.pointerId)
    if (!interactive || !existing) return
    const p = { clientX: e.clientX, clientY: e.clientY, target: e.currentTarget, normalizedId: existing.normalizedId }
    trackedRef.current.set(e.pointerId, p)
    pendingRef.current.set(e.pointerId, p)
    if (frameRef.current === null) frameRef.current = window.requestAnimationFrame(flushMoves)
  }

  const finishPointer = (e: PointerEvent<HTMLVideoElement>, cancelled = false, release = true) => {
    const p = trackedRef.current.get(e.pointerId)
    if (!p) return
    pendingRef.current.delete(e.pointerId)
    trackedRef.current.delete(e.pointerId)
    touchRef.current(cancelled ? 3 : 1, cancelled ? p.clientX : e.clientX, cancelled ? p.clientY : e.clientY, p.normalizedId, p.target)
    if (release) {
      try { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    }
  }

  useEffect(() => () => cancelActiveGestures(), [cancelActiveGestures])

  return {
    onPointerDown, onPointerMove, onWheel, cancelActiveGestures,
    onPointerUp: (e: PointerEvent<HTMLVideoElement>) => finishPointer(e, false, true),
    onPointerCancel: (e: PointerEvent<HTMLVideoElement>) => finishPointer(e, true, true),
    onLostPointerCapture: (e: PointerEvent<HTMLVideoElement>) => finishPointer(e, true, false),
  }
}
