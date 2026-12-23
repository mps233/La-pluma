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
import { GlassDropletLens } from './GlassDropletLens'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import { useRovingFocus } from './core/ariaPrimitives'
import { buildInvertedStadiumClipPath, useBarEdgeStretch, useSlidingDroplet, type DropletRect } from './core/liquidPhysics'
import './glass-overlays.css'

export interface GlassNavItem<T extends string = string> {
  id?: T
  label: string
  icon?: ReactNode
}

export interface GlassNavProps<T extends string = string> {
  items: GlassNavItem<T>[]
  /** Active tab index (-1 when no primary destination is active, e.g. overflow route). */
  activeIndex?: number
  /** Optional value-based alternative to `activeIndex` (supports `null` for sub-pages). */
  value?: T | null
  onChange?: (index: number) => void
  onValueChange?: (value: T) => void
  className?: string
  'aria-label'?: string
  material?: GlassMaterial
}

const TABBAR_LIFT_SCALE = { x: 1.32, y: 1.16 } as const
const DRAG_THRESHOLD_PX = 6

export function GlassNav<T extends string = string>({
  items,
  activeIndex,
  value,
  onChange,
  onValueChange,
  className = '',
  'aria-label': ariaLabel = '主导航',
  material = 'regular',
}: GlassNavProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const dropletRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const resolvedIndex = useMemo(() => {
    if (typeof activeIndex === 'number') {
      return activeIndex >= 0 && activeIndex < items.length ? activeIndex : -1
    }
    if (value !== undefined) {
      if (value === null) return -1
      return items.findIndex((item, idx) => (item.id ?? (`nav-${idx}` as T)) === value)
    }
    return -1
  }, [activeIndex, items, value])

  const [targetRect, setTargetRect] = useState<DropletRect | null>(null)
  const [trackSize, setTrackSize] = useState<{ width: number; height: number } | undefined>(undefined)
  const [lifted, setLifted] = useState(false)
  const barStretch = useBarEdgeStretch(trackRef)

  const dragRef = useRef<{
    pointerId: number
    startX: number
    offsetInPill: number
    pillWidth: number
    pillHeight: number
    pillTop: number
    moved: boolean
    hoveredIndex: number
  } | null>(null)
  const suppressNextClickRef = useRef(false)

  const measureItemRect = useCallback((idx: number): DropletRect | null => {
    const track = trackRef.current
    const el = idx >= 0 ? itemRefs.current[idx] : null
    if (!track || !el) return null
    const x = el.offsetLeft
    const y = el.offsetTop
    const width = el.offsetWidth
    const height = el.offsetHeight
    if (width <= 0 || height <= 0) {
      const trackBox = track.getBoundingClientRect()
      const elBox = el.getBoundingClientRect()
      return {
        x: elBox.left - trackBox.left,
        y: elBox.top - trackBox.top,
        width: elBox.width,
        height: elBox.height,
      }
    }
    return { x, y, width, height }
  }, [])

  const syncMeasurements = useCallback(() => {
    const track = trackRef.current
    if (track) {
      const w = track.offsetWidth
      const h = track.offsetHeight
      if (w > 0 && h > 0) {
        setTrackSize((prev) => (prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }))
      }
    }
    if (resolvedIndex < 0) {
      setTargetRect(null)
      return
    }
    const rect = measureItemRect(resolvedIndex)
    if (rect) {
      setTargetRect((prev) =>
        prev && prev.x === rect.x && prev.y === rect.y && prev.width === rect.width && prev.height === rect.height
          ? prev
          : rect,
      )
    }
  }, [measureItemRect, resolvedIndex])

  const syncMeasurementsRef = useRef(syncMeasurements)
  useEffect(() => {
    syncMeasurementsRef.current = syncMeasurements
  }, [syncMeasurements])

  useLayoutEffect(() => {
    syncMeasurements()
  }, [syncMeasurements, items.length])

  useEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(() => syncMeasurementsRef.current())
    ro.observe(track)
    return () => ro.disconnect()
  }, [])

  const droplet = useSlidingDroplet({
    target: targetRect,
    dropletRef,
    liftScale: TABBAR_LIFT_SCALE,
    maxStretchX: 1.32,
    onFrame: (frame) => {
      const isLifted = frame.lift > 0.005 || frame.phase > 0.005
      setLifted((prev) => (prev === isLifted ? prev : isLifted))

      const visualW = frame.width * frame.scaleX
      const visualH = frame.height * frame.scaleY
      const visualX = frame.x + (frame.width - visualW) * 0.5
      const visualY = frame.y + (frame.height - visualH) * 0.5

      for (let i = 0; i < itemRefs.current.length; i += 1) {
        const btn = itemRefs.current[i]
        if (!btn) continue
        if (!isLifted || visualW <= 0 || visualH <= 0) {
          if (btn.style.clipPath) btn.style.removeProperty('clip-path')
          continue
        }
        const bx = btn.offsetLeft
        const by = btn.offsetTop
        const bw = btn.offsetWidth
        const bh = btn.offsetHeight
        if (bw <= 0 || bh <= 0) continue

        const overlaps =
          visualX < bx + bw + 4
          && visualX + visualW > bx - 4
          && visualY < by + bh + 4
          && visualY + visualH > by - 4

        if (!overlaps) {
          if (btn.style.clipPath) btn.style.removeProperty('clip-path')
          continue
        }
        btn.style.clipPath = buildInvertedStadiumClipPath(
          bw,
          bh,
          visualX - bx,
          visualY - by,
          visualW,
          visualH,
        )
      }
    },
  })

  const commitIndex = useCallback(
    (idx: number, pulse = true) => {
      if (idx < 0 || idx >= items.length) return
      const nextRect = measureItemRect(idx)
      if (nextRect) {
        droplet.glideTo(nextRect, { pulseLift: pulse && idx !== resolvedIndex })
      }
      onChange?.(idx)
      const itemId = (items[idx]?.id ?? (`nav-${idx}` as T))
      onValueChange?.(itemId)
    },
    [droplet, items, measureItemRect, onChange, onValueChange, resolvedIndex],
  )

  const { getItemProps, handleKeyDown: rovingKeyDown } = useRovingFocus({
    count: items.length,
    activeIndex: resolvedIndex,
    orientation: 'horizontal',
    loop: true,
    activateOnFocus: true,
    onActiveIndexChange: (nextIdx) => {
      commitIndex(nextIdx, true)
    },
  })

  const indexAtClientX = useCallback((clientX: number): number => {
    let closest = -1
    let bestDist = Number.POSITIVE_INFINITY
    for (let i = 0; i < items.length; i += 1) {
      const btn = itemRefs.current[i]
      if (!btn) continue
      const rect = btn.getBoundingClientRect()
      if (rect.width <= 0) continue
      if (clientX >= rect.left && clientX <= rect.right) return i
      const center = rect.left + rect.width * 0.5
      const dist = Math.abs(clientX - center)
      if (dist < bestDist) {
        bestDist = dist
        closest = i
      }
    }
    return closest
  }, [items.length])

  const handleTrackPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      const track = trackRef.current
      if (!track || items.length === 0) return

      const hitIndex = indexAtClientX(event.clientX)
      const baseIdx = resolvedIndex >= 0 ? resolvedIndex : hitIndex
      const baseRect = measureItemRect(baseIdx >= 0 ? baseIdx : 0)
      if (!baseRect || baseRect.width <= 0) return

      const trackBox = track.getBoundingClientRect()
      const localX = event.clientX - trackBox.left
      const offsetInPill = Math.max(0, Math.min(baseRect.width, localX - baseRect.x))

      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        offsetInPill,
        pillWidth: baseRect.width,
        pillHeight: baseRect.height,
        pillTop: baseRect.y,
        moved: false,
        hoveredIndex: hitIndex >= 0 ? hitIndex : baseIdx,
      }

      if (resolvedIndex >= 0 && hitIndex === resolvedIndex) {
        droplet.lift()
      }
      barStretch.press()
    },
    [barStretch, droplet, indexAtClientX, items.length, measureItemRect, resolvedIndex],
  )

  const handleTrackPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      const track = trackRef.current
      if (!drag || !track || drag.pointerId !== event.pointerId) return

      const deltaX = Math.abs(event.clientX - drag.startX)
      if (!drag.moved && deltaX >= DRAG_THRESHOLD_PX) {
        drag.moved = true
        droplet.lift()
        try {
          track.setPointerCapture(event.pointerId)
        } catch {
          // Ignore pointer capture rejection in synthetic environments.
        }
      }

      if (!drag.moved) return
      const trackBox = track.getBoundingClientRect()
      const maxX = Math.max(0, track.offsetWidth - drag.pillWidth)
      const desiredX = event.clientX - trackBox.left - drag.offsetInPill
      const clampedX = Math.max(0, Math.min(maxX, desiredX))
      const overshoot = desiredX - clampedX
      barStretch.pull(overshoot)
      const rimPush = overshoot === 0 ? 0 : Math.tanh(overshoot / 68) * 4.5
      droplet.dragTo(clampedX + rimPush, drag.pillTop)

      const over = indexAtClientX(event.clientX)
      if (over >= 0) {
        drag.hoveredIndex = over
      }
    },
    [barStretch, droplet, indexAtClientX],
  )

  const finishTrackDrag = useCallback(
    (event: PointerEvent<HTMLElement>, cancelled: boolean) => {
      const drag = dragRef.current
      const track = trackRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      dragRef.current = null

      if (track && track.hasPointerCapture?.(event.pointerId)) {
        try {
          track.releasePointerCapture(event.pointerId)
        } catch {
          // Ignore release failures.
        }
      }

      droplet.settle()
      barStretch.release()

      if (drag.moved) {
        suppressNextClickRef.current = true
        const targetIdx = cancelled
          ? resolvedIndex
          : (drag.hoveredIndex >= 0 ? drag.hoveredIndex : resolvedIndex)
        if (targetIdx >= 0) {
          const rect = measureItemRect(targetIdx)
          if (rect) droplet.glideTo(rect, { pulseLift: false })
          if (!cancelled) {
            onChange?.(targetIdx)
            const itemId = (items[targetIdx]?.id ?? (`nav-${targetIdx}` as T))
            onValueChange?.(itemId)
          }
        }
      }
    },
    [barStretch, droplet, items, measureItemRect, onChange, onValueChange, resolvedIndex],
  )

  const handleItemKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        commitIndex(idx, true)
        return
      }
      rovingKeyDown(event, idx)
    },
    [commitIndex, rovingKeyDown],
  )

  const mirrorNode = useMemo(
    () => (
      <div className="lg-nav-mirror-track">
        {items.map((item, idx) => (
          <div key={item.id ?? idx} className="lg-nav-mirror-item">
            {item.icon ? <span className="inline-flex items-center justify-center">{item.icon}</span> : null}
            <span data-glass-tab-label="">{item.label}</span>
          </div>
        ))}
      </div>
    ),
    [items],
  )

  return (
    <nav className="lg-host lg-nav" data-material={material}>
      <GlassSurface
        ref={trackRef}
        as="div"
        role="radiogroup"
        aria-label={ariaLabel}
        material={material}
        elevation="floating"
        interactive="none"
        meniscus
        optics
        className={cn(
          'lg-track lg-nav-track h-[var(--la-pluma-tabbar-floating-height)] w-full text-[var(--app-text)]',
          className,
        )}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={(e) => finishTrackDrag(e, false)}
        onPointerCancel={(e) => finishTrackDrag(e, true)}
      >
        <GlassDropletLens
          ref={dropletRef}
          variant="recessed"
          data-glass-highlight=""
          data-droplet-lifted={lifted ? 'true' : undefined}
          mirror={mirrorNode}
          mirrorSize={trackSize}
          className={resolvedIndex < 0 && !lifted ? 'opacity-0' : undefined}
        />
        {items.map((item, idx) => {
          const isActive = idx === resolvedIndex
          const roving = getItemProps(idx)
          return (
            <button
              key={item.id ?? idx}
              ref={(node) => {
                itemRefs.current[idx] = node
                roving.ref(node)
              }}
              type="button"
              role="radio"
              aria-label={item.label}
              aria-checked={isActive}
              aria-current={isActive ? 'page' : undefined}
              tabIndex={roving.tabIndex}
              className="lg-nav-item"
              onFocus={roving.onFocus}
              onKeyDown={(e) => handleItemKeyDown(e, idx)}
              onClick={() => {
                if (suppressNextClickRef.current) {
                  suppressNextClickRef.current = false
                  return
                }
                commitIndex(idx, true)
              }}
            >
              {item.icon ? (
                <span className="inline-flex items-center justify-center" aria-hidden="true">
                  {item.icon}
                </span>
              ) : null}
              <span data-glass-tab-label="">{item.label}</span>
            </button>
          )
        })}
      </GlassSurface>
    </nav>
  )
}

export default GlassNav
