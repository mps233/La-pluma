import { useCallback, useRef, type TouchEvent as ReactTouchEvent, type TouchEventHandler as ReactTouchEventHandler } from 'react'

const DEFAULT_IGNORE = 'a, button, input, textarea, select, [role="button"], [contenteditable="true"], video, .screen-monitor, .scrcpy-device-container, .combat-mode-shell, [data-swipe-ignore]'

export interface SwipePagerCommit { direction: 1 | -1; nextIndex: number }
export type SwipePagerHandlers<T extends HTMLElement = HTMLElement> = {
  onTouchStart: ReactTouchEventHandler<T>; onTouchMove: ReactTouchEventHandler<T>
  onTouchEnd: ReactTouchEventHandler<T>; onTouchCancel: ReactTouchEventHandler<T>
}

const isMobileViewport = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(max-width: 639px)').matches)

function hasHorizontalScroll(target: Element, boundary: Element | null): boolean {
  for (let el: Element | null = target; el && el !== boundary; el = el.parentElement) {
    if (/(auto|scroll)/.test(window.getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1) return true
  }
  return false
}

export function useSwipePager<T extends HTMLElement = HTMLElement>({
  count, index, onChange, threshold = 56, enabled, ignoreSelector = DEFAULT_IGNORE, extraIgnoreSelector, onMove, onRelease,
}: {
  count: number; index: number; onChange: (index: number) => void; threshold?: number; enabled?: boolean
  ignoreSelector?: string; extraIgnoreSelector?: string; onMove?: (offsetX: number) => void; onRelease?: (commit: SwipePagerCommit | null) => void
}): SwipePagerHandlers<T> {
  const startRef = useRef<{ x: number; y: number } | null>(null)

  const onTouchStart = useCallback((e: ReactTouchEvent<T>) => {
    startRef.current = null
    if (enabled === false || (enabled !== true && !isMobileViewport()) || e.touches.length !== 1) return
    const touch = e.touches[0], target = e.target instanceof Element ? e.target : null
    const sel = extraIgnoreSelector ? `${ignoreSelector}, ${extraIgnoreSelector}` : ignoreSelector
    if (!touch || !target || target.closest(sel) || hasHorizontalScroll(target, e.currentTarget)) return
    startRef.current = { x: touch.clientX, y: touch.clientY }
  }, [enabled, ignoreSelector, extraIgnoreSelector])

  const onTouchMove = useCallback((e: ReactTouchEvent<T>) => {
    const start = startRef.current, touch = e.touches[0]
    if (!start || e.touches.length !== 1 || !touch) return
    const dx = touch.clientX - start.x, dy = touch.clientY - start.y
    if (Math.abs(dx) > Math.abs(dy) * 1.25) onMove?.(dx)
  }, [onMove])

  const onTouchEnd = useCallback((e: ReactTouchEvent<T>) => {
    const start = startRef.current
    startRef.current = null
    const touch = e.changedTouches[0]
    if (!start || e.changedTouches.length !== 1 || !touch) { onRelease?.(null); return }
    const dx = touch.clientX - start.x, dy = touch.clientY - start.y
    if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy) * 1.25) { onRelease?.(null); return }
    const direction: 1 | -1 = dx < 0 ? 1 : -1
    const nextIndex = Math.min(count - 1, Math.max(0, index + direction))
    const commit: SwipePagerCommit | null = nextIndex === index ? null : { direction, nextIndex }
    if (onRelease) onRelease(commit)
    else if (commit) onChange(commit.nextIndex)
  }, [count, index, onChange, onRelease, threshold])

  const onTouchCancel = useCallback(() => { startRef.current = null; onRelease?.(null) }, [onRelease])
  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
}
