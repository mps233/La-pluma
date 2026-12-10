import { useCallback, useEffect, useRef, useState } from 'react'

export const FOLD_DISTANCE = 8
export const FOLD_LATCH_MS = 320
export const FOLD_TOP_OPEN = 48

export interface FoldScrollSample { scrollTop: number; maxScrollTop: number; viewportHeight: number }
export interface FoldTracker { folded: boolean; lastTop: number; travel: number; latchedAt: number }

export const createFoldTracker = (): FoldTracker => ({ folded: false, lastTop: 0, travel: 0, latchedAt: Number.NEGATIVE_INFINITY })

export function sampleFold(tracker: FoldTracker, sample: FoldScrollSample, now: number, canFold: boolean): FoldTracker {
  const { scrollTop, maxScrollTop, viewportHeight } = sample
  const delta = scrollTop - tracker.lastTop
  if (scrollTop <= 0 || scrollTop >= maxScrollTop || Math.abs(delta) > viewportHeight) {
    return tracker.folded && scrollTop <= FOLD_TOP_OPEN
      ? { folded: false, lastTop: scrollTop, travel: 0, latchedAt: now }
      : { ...tracker, lastTop: scrollTop, travel: 0 }
  }
  const travel = (Math.sign(delta) !== Math.sign(tracker.travel) ? 0 : tracker.travel) + delta
  if (tracker.folded && delta < 0 && scrollTop <= FOLD_TOP_OPEN) return { folded: false, lastTop: scrollTop, travel: 0, latchedAt: now }
  if (now - tracker.latchedAt < FOLD_LATCH_MS) return { ...tracker, lastTop: scrollTop, travel }
  if (!tracker.folded && canFold && travel >= FOLD_DISTANCE) return { folded: true, lastTop: scrollTop, travel: 0, latchedAt: now }
  if (tracker.folded && travel <= -FOLD_DISTANCE) return { folded: false, lastTop: scrollTop, travel: 0, latchedAt: now }
  return { ...tracker, lastTop: scrollTop, travel }
}

function hasKeyboardFocusWithin(bar: HTMLElement | null): boolean {
  const active = document.activeElement
  if (!bar || !(active instanceof HTMLElement) || !bar.contains(active)) return false
  try { return active.matches(':focus-visible') } catch { return false }
}

export function useTabBarFold() {
  const [folded, setFolded] = useState(false)
  const trackerRef = useRef(createFoldTracker())
  const barRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const host = document.querySelector<HTMLElement>('.la-pluma-scroll-host')
    if (!host) return undefined
    const onScroll = () => {
      const canFold = !barRef.current?.querySelector('[aria-expanded="true"]') && !hasKeyboardFocusWithin(barRef.current)
      const next = sampleFold(trackerRef.current, { scrollTop: host.scrollTop, maxScrollTop: Math.max(0, host.scrollHeight - host.clientHeight), viewportHeight: host.clientHeight }, performance.now(), canFold)
      const changed = next.folded !== trackerRef.current.folded
      trackerRef.current = next
      if (changed) setFolded(next.folded)
    }
    host.addEventListener('scroll', onScroll, { passive: true })
    return () => host.removeEventListener('scroll', onScroll)
  }, [])

  const open = useCallback(() => {
    if (!trackerRef.current.folded) return
    trackerRef.current = { ...trackerRef.current, folded: false, travel: 0, latchedAt: performance.now() }
    setFolded(false)
  }, [])

  return { folded, open, barRef }
}
