import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import RBGlassSurface, { GlassLens as RBGlassLens } from '@/components/reactbits/GlassSurface'
import { GlassDropletLens, type GlassDropletVariant } from './GlassDropletLens'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import { useControllableState, useRovingFocus } from './core/ariaPrimitives'
import {
  buildInvertedStadiumClipPath,
  useBarEdgeStretch,
  useSlidingDroplet,
  type DropletFrameState,
  type DropletRect,
} from './core/liquidPhysics'
import './glass-controls.css'

export interface GlassTabOption<T extends string> {
  value: T
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
  'aria-label'?: string
}

export interface GlassTabsProps<T extends string> {
  options: readonly GlassTabOption<T>[]
  value?: T | null
  defaultValue?: T | null
  onValueChange?: (value: T) => void
  onChange?: (value: T) => void
  'aria-label': string
  /** Side by side (default) or stacked. */
  orientation?: 'horizontal' | 'vertical'
  /** Submits the selected value under this name with the form around it. */
  name?: string
  size?: 'sm' | 'md' | 'lg'
  /** Classes applied to the sliding droplet lens. */
  highlightClassName?: string
  /** Outer track glass material. Default `regular`. */
  material?: GlassMaterial
  /** Resting droplet pill appearance: `recessed` (default) or `solid`. */
  dropletVariant?: GlassDropletVariant
  /** Lifted droplet magnification scale (default `{ x: 1.32, y: 1.28 }` for tabs). */
  liftScale?: { x: number; y: number }
  className?: string
}

const SIZES = {
  sm: 'h-7 px-3 text-xs gap-1.5 [&_svg]:size-3.5',
  md: 'h-8 px-3.5 text-[13px] gap-1.5 [&_svg]:size-4',
  lg: 'h-10 px-4 text-sm gap-2 [&_svg]:size-4',
} as const

const STACKED_CORNERS = {
  sm: 'rounded-[var(--app-radius-lg)]',
  md: 'rounded-[var(--app-radius-lg)]',
  lg: 'rounded-[var(--app-radius-lg)]',
} as const

const FOCUS_OUTLINE =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

const DRAG_THRESHOLD_PX = 4
const SEGMENT_LENS_COMMIT_DELAY_MS = 90

function readSegmentedLensTint(): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'auto'
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--app-glass-segmented-lens-tint').trim()
  return raw || 'auto'
}

function GlassTabsHorizontalRB<T extends string>({
  options,
  value,
  defaultValue = null,
  onValueChange,
  onChange,
  name,
  size = 'md',
  className = '',
  'aria-label': ariaLabel,
}: GlassTabsProps<T>) {
  const resolvedTheme = useResolvedTheme()
  const [currentValue, setCurrentValue] = useControllableState<T | null>({
    value,
    defaultValue,
    onChange: (next) => {
      if (next !== null) {
        onValueChange?.(next)
        onChange?.(next)
      }
    },
  })

  const activeIndex = useMemo(
    () => (currentValue === null ? -1 : options.findIndex((o) => o.value === currentValue)),
    [currentValue, options],
  )

  const [pendingTarget, setPendingTarget] = useState<{ index: number; from: number } | null>(null)
  const displayIndex =
    pendingTarget && pendingTarget.from === activeIndex && pendingTarget.index >= 0 && pendingTarget.index < options.length
      ? pendingTarget.index
      : activeIndex

  const [lensTint, setLensTint] = useState<string>(() => readSegmentedLensTint())
  const [hasLayout, setHasLayout] = useState(false)

  const shellRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const itemElsRef = useRef<Array<HTMLButtonElement | null>>([])
  const lastLensCommitRef = useRef<{ index: number; at: number } | null>(null)
  const commitTimerRef = useRef<number | null>(null)
  const resetPendingTimerRef = useRef<number | null>(null)
  const fallbackDragRef = useRef<{ pointerId: number; startX: number; moved: boolean } | null>(null)

  useEffect(() => {
    const syncTint = () => setLensTint(readSegmentedLensTint())
    const timer = window.setTimeout(syncTint, 0)
    const mo =
      typeof MutationObserver !== 'undefined' && typeof document !== 'undefined'
        ? new MutationObserver(syncTint)
        : null
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => {
      window.clearTimeout(timer)
      mo?.disconnect()
    }
  }, [resolvedTheme])

  useEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    const check = () => {
      const rect = track.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) setHasLayout(true)
    }
    const ro = new ResizeObserver(check)
    ro.observe(track)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current)
        commitTimerRef.current = null
      }
      if (resetPendingTimerRef.current !== null) {
        window.clearTimeout(resetPendingTimerRef.current)
        resetPendingTimerRef.current = null
      }
    }
  }, [activeIndex])

  const commitSelection = useCallback(
    (nextValue: T) => {
      const opt = options.find((o) => o.value === nextValue)
      if (!opt || opt.disabled) return
      if (nextValue === currentValue) {
        onValueChange?.(nextValue)
        onChange?.(nextValue)
        return
      }
      setCurrentValue(nextValue)
    },
    [currentValue, onChange, onValueChange, options, setCurrentValue],
  )

  const commitSelectionRef = useRef(commitSelection)
  useEffect(() => {
    commitSelectionRef.current = commitSelection
  }, [commitSelection])

  const handleLensChange = useCallback(
    (nextIndex: number) => {
      const opt = options[nextIndex]
      if (!opt || opt.disabled) return
      lastLensCommitRef.current = { index: nextIndex, at: Date.now() }
      const hadPending = commitTimerRef.current !== null
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current)
        commitTimerRef.current = null
      }
      if (resetPendingTimerRef.current !== null) {
        window.clearTimeout(resetPendingTimerRef.current)
        resetPendingTimerRef.current = null
      }
      if (nextIndex === activeIndex) {
        setPendingTarget(null)
        if (!hadPending) commitSelectionRef.current(opt.value)
        return
      }
      setPendingTarget({ index: nextIndex, from: activeIndex })
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null
        commitSelectionRef.current(opt.value)
        resetPendingTimerRef.current = window.setTimeout(() => {
          resetPendingTimerRef.current = null
          setPendingTarget(null)
        }, 450)
      }, SEGMENT_LENS_COMMIT_DELAY_MS)
    },
    [activeIndex, options],
  )

  const roving = useRovingFocus({
    count: options.length,
    activeIndex: displayIndex,
    orientation: 'both',
    loop: true,
    activateOnFocus: true,
    isDisabled: (i) => Boolean(options[i]?.disabled),
    onActiveIndexChange: (nextIdx) => {
      const opt = options[nextIdx]
      if (opt && !opt.disabled) commitSelection(opt.value)
    },
  })

  const handleTrackPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      fallbackDragRef.current = { pointerId: event.pointerId, startX: event.clientX, moved: false }
    },
    [],
  )

  const handleTrackPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const drag = fallbackDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (Math.abs(event.clientX - drag.startX) >= DRAG_THRESHOLD_PX) drag.moved = true
  }, [])

  const handleTrackPointerEnd = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const drag = fallbackDragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      fallbackDragRef.current = null
      if (!drag.moved || event.type === 'pointercancel') return
      if (hasLayout) return
      const recent = lastLensCommitRef.current
      if (recent && Date.now() - recent.at < 260) return
      const track = trackRef.current
      if (!track) return
      const trackRect = track.getBoundingClientRect()
      const localX = event.clientX - trackRect.left
      let bestIdx = -1
      let bestDist = Infinity
      for (let i = 0; i < options.length; i++) {
        if (options[i]?.disabled) continue
        const btn = itemElsRef.current[i]
        if (!btn) continue
        const center = btn.offsetLeft + btn.offsetWidth / 2
        const dist = Math.abs(localX - center)
        if (dist < bestDist) {
          bestDist = dist
          bestIdx = i
        }
      }
      if (bestIdx >= 0) {
        const opt = options[bestIdx]
        if (opt && !opt.disabled) commitSelection(opt.value)
      }
    },
    [commitSelection, hasLayout, options],
  )

  const corners = /(^|\s)!?rounded-/.test(className) ? '' : 'rounded-full'

  return (
    <div ref={shellRef} className={cn('lg-tabs-rb-shell', corners, className)}>
      <RBGlassSurface
        bare
        backdrop={shellRef}
        width="100%"
        height="auto"
        borderRadius={999}
        interactive={false}
        elasticity={0.9}
        intro={false}
        frost={12}
        refraction={0.9}
        depth={14}
        dispersion={0}
        saturation={1.15}
        shine={1.05}
        shadow={0.45}
        className={cn('lg-tabs-rb-surface', corners)}
      >
        <div
          ref={trackRef}
          role="radiogroup"
          aria-label={ariaLabel}
          aria-orientation="horizontal"
          data-glass-host=""
          data-orientation="horizontal"
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerEnd}
          onPointerCancel={handleTrackPointerEnd}
          className={cn('lg-tabs-surface lg-tabs-track lg-tabs-rb-track lg-track gap-1 p-1', corners)}
        >
          {options.map((opt, index) => {
            const selected = index === displayIndex
            const rovingProps = roving.getItemProps(index)
            return (
              <button
                key={opt.value}
                ref={(node) => {
                  itemElsRef.current[index] = node
                  rovingProps.ref(node)
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={opt['aria-label']}
                disabled={opt.disabled}
                tabIndex={rovingProps.tabIndex}
                onFocus={rovingProps.onFocus}
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  rovingProps.onKeyDown(event)
                  if (event.defaultPrevented) return
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    commitSelection(opt.value)
                  }
                }}
                onClick={() => {
                  const recent = lastLensCommitRef.current
                  if (recent && recent.index === index && Date.now() - recent.at < 160) {
                    lastLensCommitRef.current = null
                    return
                  }
                  commitSelection(opt.value)
                }}
                className={cn(
                  'relative inline-flex items-center justify-center rounded-full font-semibold whitespace-nowrap select-none [&_svg]:shrink-0',
                  FOCUS_OUTLINE,
                  SIZES[size],
                  selected ? 'text-[var(--app-text)]' : 'text-[var(--app-text-soft)]',
                )}
              >
                {opt.icon ? (
                  <span data-glass-tab-icon="" className="relative z-10 flex items-center justify-center">
                    {opt.icon}
                  </span>
                ) : null}
                {opt.label !== undefined && opt.label !== null && opt.label !== '' ? (
                  <span data-glass-tab-label="" className="relative z-10">
                    {opt.label}
                  </span>
                ) : null}
              </button>
            )
          })}
          {displayIndex >= 0 ? <span data-glass-highlight="" className="sr-only" aria-hidden="true" /> : null}
          {name ? <input type="hidden" aria-hidden="true" name={name} value={currentValue ?? ''} /> : null}
        </div>
        {hasLayout && displayIndex >= 0 ? (
          <RBGlassLens
            control="segments"
            value={displayIndex}
            inset={4}
            tint={lensTint}
            onChange={handleLensChange}
          >
            <div className={cn('lg-tabs-rb-mirror gap-1 p-1', corners)}>
              {options.map((opt) => (
                <span
                  key={opt.value}
                  className={cn(
                    'lg-tabs-mirror-item lg-tabs-rb-mirror-item [&_svg]:shrink-0',
                    SIZES[size],
                  )}
                >
                  {opt.icon ? <span className="flex items-center justify-center">{opt.icon}</span> : null}
                  {opt.label !== undefined && opt.label !== null && opt.label !== '' ? <span>{opt.label}</span> : null}
                </span>
              ))}
            </div>
          </RBGlassLens>
        ) : null}
      </RBGlassSurface>
    </div>
  )
}

interface DragSession {
  pointerId: number
  startClientX: number
  startClientY: number
  startRect: DropletRect
  moved: boolean
  originIndex: number
  lastClientX: number
  lastClientY: number
  lastTime: number
  velocityX: number
  velocityY: number
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function GlassTabsLegacy<T extends string>({
  options,
  value,
  defaultValue = null,
  onValueChange,
  onChange,
  orientation = 'horizontal',
  name,
  size = 'md',
  highlightClassName = 'lg-tabs-highlight',
  material = 'regular',
  dropletVariant = 'recessed',
  liftScale = { x: 1.32, y: 1.28 },
  className = '',
  'aria-label': ariaLabel,
}: GlassTabsProps<T>) {
  const vertical = orientation === 'vertical'
  const trackRef = useRef<HTMLDivElement | null>(null)
  const dropletRef = useRef<HTMLDivElement | null>(null)
  const itemElsRef = useRef<Array<HTMLButtonElement | null>>([])
  const itemRectsRef = useRef<DropletRect[]>([])
  const dragRef = useRef<DragSession | null>(null)
  const suppressClickRef = useRef(false)
  const liftedAttrRef = useRef(false)
  const barStretch = useBarEdgeStretch(trackRef)

  const handleStateChange = useCallback(
    (next: T | null) => {
      if (next !== null) {
        onValueChange?.(next)
        onChange?.(next)
      }
    },
    [onChange, onValueChange],
  )

  const [currentValue, setCurrentValue] = useControllableState<T | null>({
    value,
    defaultValue,
    onChange: handleStateChange,
  })

  const activeIndex = useMemo(
    () => (currentValue === null ? -1 : options.findIndex((o) => o.value === currentValue)),
    [currentValue, options],
  )

  const [itemRects, setItemRects] = useState<DropletRect[]>([])
  const [trackSize, setTrackSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })

  const measureGeometry = useCallback(() => {
    const track = trackRef.current
    if (!track) return
    const nextRects: DropletRect[] = options.map((_, idx) => {
      const btn = itemElsRef.current[idx]
      if (!btn) return { x: 0, y: 0, width: 0, height: 0 }
      return {
        x: btn.offsetLeft,
        y: btn.offsetTop,
        width: btn.offsetWidth,
        height: btn.offsetHeight,
      }
    })
    itemRectsRef.current = nextRects
    setItemRects(nextRects)
    setTrackSize({
      width: track.clientWidth,
      height: track.clientHeight,
    })
  }, [options])

  useLayoutEffect(() => {
    measureGeometry()
    const track = trackRef.current
    if (!track || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measureGeometry)
    ro.observe(track)
    for (const el of itemElsRef.current) {
      if (el) ro.observe(el)
    }
    return () => ro.disconnect()
  }, [measureGeometry])

  const activeRect = activeIndex >= 0 ? (itemRects[activeIndex] ?? null) : null

  const handleDropletFrame = useCallback((frame: DropletFrameState) => {
    const track = trackRef.current
    if (!track) return
    const isLifted = frame.lift > 0.005 || frame.phase > 0.005
    if (isLifted !== liftedAttrRef.current) {
      liftedAttrRef.current = isLifted
      if (isLifted) {
        track.setAttribute('data-glass-lifted', 'true')
      } else {
        track.removeAttribute('data-glass-lifted')
      }
    }

    const rects = itemRectsRef.current
    const visualW = frame.width * frame.scaleX
    const visualH = frame.height * frame.scaleY
    const cx = frame.x + frame.width * 0.5
    const cy = frame.y + frame.height * 0.5
    const left = cx - visualW * 0.5
    const right = cx + visualW * 0.5
    const top = cy - visualH * 0.5
    const bottom = cy + visualH * 0.5

    for (let i = 0; i < rects.length; i += 1) {
      const btn = itemElsRef.current[i]
      if (!btn) continue
      if (!isLifted || visualW <= 0 || visualH <= 0) {
        if (btn.style.clipPath) btn.style.removeProperty('clip-path')
        btn.style.removeProperty('--lg-tab-cover')
        continue
      }
      const r = rects[i]!
      const overlaps =
        left < r.x + r.width + 4
        && right > r.x - 4
        && top < r.y + r.height + 4
        && bottom > r.y - 4

      if (!overlaps || r.width <= 0 || r.height <= 0) {
        if (btn.style.clipPath) btn.style.removeProperty('clip-path')
        continue
      }
      btn.style.clipPath = buildInvertedStadiumClipPath(
        r.width,
        r.height,
        left - r.x,
        top - r.y,
        visualW,
        visualH,
      )
    }
  }, [])

  const droplet = useSlidingDroplet({
    target: activeRect,
    dropletRef,
    liftScale,
    maxStretchX: 1.52,
    onFrame: handleDropletFrame,
  })

  const commitSelection = useCallback(
    (nextValue: T, pulse = true) => {
      const nextIndex = options.findIndex((o) => o.value === nextValue)
      if (nextIndex < 0 || options[nextIndex]?.disabled) return

      const alreadyActive = Object.is(currentValue, nextValue)
      const nextRect = itemRectsRef.current[nextIndex]
      if (nextRect && !alreadyActive) {
        droplet.glideTo(nextRect, { pulseLift: pulse })
      }

      setCurrentValue(nextValue)
      if (alreadyActive) {
        // Re-tapping or pressing Enter on the already-active tab must still invoke onChange/onValueChange.
        onValueChange?.(nextValue)
        onChange?.(nextValue)
      }
    },
    [currentValue, droplet, onChange, onValueChange, options, setCurrentValue],
  )

  const isOptionDisabled = useCallback(
    (index: number) => Boolean(options[index]?.disabled),
    [options],
  )

  const roving = useRovingFocus({
    count: options.length,
    activeIndex,
    // WAI-ARIA radiogroup: all four arrow keys cycle options regardless of layout axis.
    orientation: 'both',
    loop: true,
    activateOnFocus: true,
    isDisabled: isOptionDisabled,
    onActiveIndexChange: (index) => {
      const opt = options[index]
      if (opt && !opt.disabled) {
        commitSelection(opt.value, true)
      }
    },
  })

  const findNearestOptionIndex = useCallback(
    (centerX: number, centerY: number): number => {
      const rects = itemRectsRef.current
      let bestIndex = -1
      let bestDist = Infinity
      for (let i = 0; i < rects.length; i += 1) {
        if (options[i]?.disabled) continue
        const r = rects[i]!
        const dist = vertical
          ? Math.abs(r.y + r.height * 0.5 - centerY)
          : Math.abs(r.x + r.width * 0.5 - centerX)
        if (dist < bestDist) {
          bestDist = dist
          bestIndex = i
        }
      }
      return bestIndex
    },
    [options, vertical],
  )

  const handleTrackPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      const targetEl = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="radio"]') : null
      if (!targetEl) return
      const idx = itemElsRef.current.indexOf(targetEl as HTMLButtonElement)
      if (idx < 0 || options[idx]?.disabled) return

      measureGeometry()
      const startRect =
        (activeIndex >= 0 ? itemRectsRef.current[activeIndex] : itemRectsRef.current[idx])
        ?? { x: 0, y: 0, width: 0, height: 0 }

      dragRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startRect,
        moved: false,
        originIndex: idx,
        lastClientX: event.clientX,
        lastClientY: event.clientY,
        lastTime: event.timeStamp || performance.now(),
        velocityX: 0,
        velocityY: 0,
      }

      if (activeIndex >= 0) {
        droplet.lift()
      }
      if (!vertical) {
        barStretch.press()
      }
    },
    [activeIndex, barStretch, droplet, measureGeometry, options, vertical],
  )

  const handleTrackPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return

      const dx = event.clientX - drag.startClientX
      const dy = event.clientY - drag.startClientY

      if (!drag.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
        drag.moved = true
        trackRef.current?.setPointerCapture?.(event.pointerId)
        droplet.lift()
      }

      const now = event.timeStamp || performance.now()
      const dt = Math.max(0.008, (now - drag.lastTime) / 1000)
      drag.velocityX = (event.clientX - drag.lastClientX) / dt
      drag.velocityY = (event.clientY - drag.lastClientY) / dt
      drag.lastClientX = event.clientX
      drag.lastClientY = event.clientY
      drag.lastTime = now

      const rects = itemRectsRef.current
      if (rects.length === 0) return
      const first = rects[0]!
      const last = rects[rects.length - 1]!

      if (vertical) {
        const minY = first.y
        const maxY = Math.max(minY, last.y + last.height - drag.startRect.height)
        const nextY = clamp(drag.startRect.y + dy, minY, maxY)
        droplet.dragTo(drag.startRect.x, nextY)
      } else {
        const minX = first.x
        const maxX = Math.max(minX, last.x + last.width - drag.startRect.width)
        const desiredX = drag.startRect.x + dx
        const nextX = clamp(desiredX, minX, maxX)
        const overshoot = desiredX - nextX
        barStretch.pull(overshoot)
        const rimPush = overshoot === 0 ? 0 : Math.tanh(overshoot / 68) * 3.5
        droplet.dragTo(nextX + rimPush, drag.startRect.y)
      }
    },
    [barStretch, droplet, vertical],
  )

  const handleTrackPointerEnd = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      barStretch.release()

      if (drag.moved) {
        if (trackRef.current?.hasPointerCapture?.(event.pointerId)) {
          trackRef.current.releasePointerCapture(event.pointerId)
        }
        suppressClickRef.current = true
        queueMicrotask(() => {
          suppressClickRef.current = false
        })

        const currentState = droplet.getState()
        const trackSpan = Math.max(1, vertical ? trackSize.height : trackSize.width)
        const carryX = clamp(drag.velocityX * 0.08, -trackSpan * 0.35, trackSpan * 0.35)
        const carryY = clamp(drag.velocityY * 0.08, -trackSpan * 0.35, trackSpan * 0.35)
        const projectedCx = currentState.x + currentState.width * 0.5 + (vertical ? 0 : carryX)
        const projectedCy = currentState.y + currentState.height * 0.5 + (vertical ? carryY : 0)

        const targetIndex =
          event.type === 'pointercancel'
            ? activeIndex
            : findNearestOptionIndex(projectedCx, projectedCy)

        if (targetIndex >= 0 && options[targetIndex] && !options[targetIndex]!.disabled) {
          const targetRect = itemRectsRef.current[targetIndex]
          if (targetRect) {
            droplet.glideTo(targetRect, { pulseLift: false })
          }
          if (event.type !== 'pointercancel') {
            commitSelection(options[targetIndex]!.value, false)
          }
        }
        droplet.settle()
        return
      }

      if (drag.originIndex === activeIndex || event.type === 'pointercancel') {
        droplet.settle()
      }
    },
    [activeIndex, barStretch, commitSelection, droplet, findNearestOptionIndex, options, trackSize.height, trackSize.width, vertical],
  )

  useEffect(() => {
    return () => {
      dragRef.current = null
    }
  }, [])

  const mirrorContent = useMemo(() => {
    if (activeIndex < 0 || itemRects.length !== options.length) return null
    return (
      <div className="lg-tabs-mirror-grid">
        {options.map((opt, idx) => {
          const rect = itemRects[idx]
          if (!rect || rect.width <= 0 || rect.height <= 0) return null
          return (
            <span
              key={opt.value}
              data-selected={opt.value === currentValue ? 'true' : undefined}
              className={cn('lg-tabs-mirror-item', SIZES[size])}
              style={{
                position: 'absolute',
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
              }}
            >
              {opt.icon ? <span className="flex items-center justify-center">{opt.icon}</span> : null}
              {opt.label !== undefined && opt.label !== null && opt.label !== '' ? <span>{opt.label}</span> : null}
            </span>
          )
        })}
      </div>
    )
  }, [activeIndex, currentValue, itemRects, options, size])

  const corners = /(^|\s)!?rounded-/.test(className)
    ? ''
    : vertical
      ? STACKED_CORNERS[size]
      : 'rounded-full'

  return (
    <GlassSurface
      ref={trackRef as React.Ref<HTMLElement>}
      as="div"
      role="radiogroup"
      aria-label={ariaLabel}
      aria-orientation={orientation}
      material={material}
      interactive="none"
      meniscus={false}
      caustic={false}
      data-orientation={orientation}
      onPointerDown={handleTrackPointerDown}
      onPointerMove={handleTrackPointerMove}
      onPointerUp={handleTrackPointerEnd}
      onPointerCancel={handleTrackPointerEnd}
      className={cn(
        'lg-tabs-surface lg-tabs-track lg-track relative isolate inline-flex gap-1 p-1',
        vertical ? 'flex-col items-stretch' : 'items-center',
        corners,
        className,
      )}
    >
      {activeIndex >= 0 ? (
        <GlassDropletLens
          ref={dropletRef}
          variant={dropletVariant}
          data-glass-highlight=""
          mirror={mirrorContent}
          mirrorSize={trackSize.width > 0 ? trackSize : undefined}
          className={highlightClassName}
        />
      ) : null}

      {options.map((opt, index) => {
        const selected = opt.value === currentValue
        const rovingProps = roving.getItemProps(index)
        return (
          <button
            key={opt.value}
            ref={(node) => {
              itemElsRef.current[index] = node
              rovingProps.ref(node)
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={opt['aria-label']}
            disabled={opt.disabled}
            tabIndex={rovingProps.tabIndex}
            onFocus={rovingProps.onFocus}
            onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
              rovingProps.onKeyDown(event)
              if (event.defaultPrevented) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                commitSelection(opt.value, true)
              }
            }}
            onClick={() => {
              if (suppressClickRef.current) return
              commitSelection(opt.value, true)
            }}
            className={cn(
              'relative inline-flex items-center justify-center rounded-full font-semibold whitespace-nowrap select-none [&_svg]:shrink-0',
              FOCUS_OUTLINE,
              SIZES[size],
              selected ? 'text-[var(--app-text)]' : 'text-[var(--app-text-soft)]',
            )}
          >
            {opt.icon ? (
              <span data-glass-tab-icon="" className="relative z-10 flex items-center justify-center">
                {opt.icon}
              </span>
            ) : null}
            {opt.label !== undefined && opt.label !== null && opt.label !== '' ? (
              <span data-glass-tab-label="" className="relative z-10">
                {opt.label}
              </span>
            ) : null}
          </button>
        )
      })}

      {name ? <input type="hidden" aria-hidden="true" name={name} value={currentValue ?? ''} /> : null}
    </GlassSurface>
  )
}

export function GlassTabs<T extends string>(props: GlassTabsProps<T>) {
  if (props.orientation === 'vertical') {
    return <GlassTabsLegacy {...props} />
  }
  return <GlassTabsHorizontalRB {...props} />
}

export default GlassTabs
