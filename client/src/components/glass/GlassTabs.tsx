import {
  useCallback,
  useEffect,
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
import type { GlassDropletVariant } from './GlassDropletLens'
import type { GlassMaterial } from './GlassSurface'
import { useControllableState, useRovingFocus } from './core/ariaPrimitives'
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
  name?: string
  size?: 'sm' | 'md' | 'lg'
  material?: GlassMaterial
  dropletVariant?: GlassDropletVariant
  liftScale?: { x: number; y: number }
  className?: string
}

const SIZES = {
  sm: 'h-7 px-3 text-xs gap-1.5 [&_svg]:size-3.5',
  md: 'h-8 px-3.5 text-[13px] gap-1.5 [&_svg]:size-4',
  lg: 'h-10 px-4 text-sm gap-2 [&_svg]:size-4',
} as const

const FOCUS_OUTLINE =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

const DRAG_THRESHOLD_PX = 4
const SEGMENT_LENS_COMMIT_DELAY_MS = 90

export function GlassTabs<T extends string>({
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
  const isDark = resolvedTheme === 'dark'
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

  const [hasLayout, setHasLayout] = useState(false)

  const shellRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const itemElsRef = useRef<Array<HTMLButtonElement | null>>([])
  const lastLensCommitRef = useRef<{ index: number; at: number } | null>(null)
  const commitTimerRef = useRef<number | null>(null)
  const resetPendingTimerRef = useRef<number | null>(null)
  const fallbackDragRef = useRef<{ pointerId: number; startX: number; moved: boolean } | null>(null)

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

  const handleTrackPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    fallbackDragRef.current = { pointerId: event.pointerId, startX: event.clientX, moved: false }
  }, [])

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
      if (!drag.moved || event.type === 'pointercancel' || hasLayout) return
      const recent = lastLensCommitRef.current
      if (recent && Date.now() - recent.at < 260) return
      const track = trackRef.current
      if (!track) return
      const localX = event.clientX - track.getBoundingClientRect().left
      let bestIdx = -1
      let bestDist = Infinity
      for (let i = 0; i < options.length; i++) {
        if (options[i]?.disabled) continue
        const btn = itemElsRef.current[i]
        if (!btn) continue
        const dist = Math.abs(localX - (btn.offsetLeft + btn.offsetWidth / 2))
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
        width="100%"
        height="auto"
        borderRadius={999}
        tint="auto"
        tintOpacity={isDark ? 0.42 : 0.52}
        adaptive={false}
        interactive={false}
        elasticity={0.9}
        intro={false}
        frost={14}
        refraction={0.9}
        depth={14}
        dispersion={0}
        saturation={1.18}
        brightness={1}
        shine={1.08}
        shadow={0.48}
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
                  selected ? 'text-[var(--app-text)]' : 'text-[var(--app-text-soft)] enabled:hover:text-[var(--app-text)]',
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
            tint="auto"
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

export default GlassTabs
