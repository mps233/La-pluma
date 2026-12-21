import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import { cn } from '@/lib/utils'
import { GlassDropletLens } from './GlassDropletLens'
import { useControllableState } from './core/ariaPrimitives'
import {
  useSlidingDroplet,
  type DropletFrameState,
  type DropletRect,
} from './core/liquidPhysics'
import './glass-controls.css'

export interface GlassSwitchProps {
  id?: string
  checked?: boolean
  defaultChecked?: boolean
  onChange?: (checked: boolean) => void
  label?: string
  description?: string
  'aria-label'?: string
  theme?: 'light' | 'dark'
  /** Track active fill color or CSS variable (default `var(--app-accent)`). */
  color?: string
  size?: 'sm' | 'md' | 'lg'
  labelSide?: 'left' | 'right'
  disabled?: boolean
  /** Submits with the surrounding form under this name while checked. */
  name?: string
  /** Optional pressed droplet scale override (defaults to iOS 27 empirical 1.71xW x 1.88xH). */
  lensScale?: number
  /** Retained for call-site compatibility. */
  refraction?: number
  /** Retained for call-site compatibility. */
  knobBounce?: number
  className?: string
}

export type SwitchProps = GlassSwitchProps

interface SwitchMetrics {
  trackW: number
  trackH: number
  thumbW: number
  thumbH: number
  pad: number
  travel: number
}

// Empirical iOS 27 UISwitch geometry (md: 60x27px track, 35x22.7px stadium pill thumb).
const METRICS: Record<'sm' | 'md' | 'lg', SwitchMetrics> = {
  sm: { trackW: 50, trackH: 22, thumbW: 29, thumbH: 18, pad: 2, travel: 17 },
  md: { trackW: 60, trackH: 27, thumbW: 35, thumbH: 22.7, pad: 2.15, travel: 20.7 },
  lg: { trackW: 72, trackH: 32, thumbW: 42, thumbH: 27, pad: 2.5, travel: 25 },
}

const DEFAULT_LIFT_SCALE = { x: 1.71, y: 1.88 }
const DRAG_THRESHOLD_PX = 3
const FLICK_SPEED_PX_PER_MS = 0.11
const FLICK_WINDOW_MS = 80

const FOCUS_OUTLINE =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

interface SwitchDragState {
  pointerId: number
  startX: number
  startProgress: number
  currentProgress: number
  moved: boolean
  trail: Array<{ x: number; t: number }>
}

export const GlassSwitch = forwardRef<HTMLButtonElement, GlassSwitchProps>(function GlassSwitch(
  {
    id,
    checked,
    defaultChecked = false,
    onChange,
    label = '',
    description,
    'aria-label': ariaLabel,
    theme,
    color,
    size = 'md',
    labelSide = 'right',
    disabled = false,
    name,
    lensScale,
    refraction: _refraction,
    knobBounce: _knobBounce,
    className = '',
  },
  forwardedRef,
) {
  void _refraction
  void _knobBounce

  const generatedId = useId()
  const controlId = id ?? generatedId
  const m = METRICS[size]

  const [on, setOn] = useControllableState<boolean>({
    value: checked,
    defaultValue: defaultChecked,
    onChange,
  })

  const trackRef = useRef<HTMLButtonElement | null>(null)
  const dropletRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<SwitchDragState | null>(null)
  const suppressClickRef = useRef(false)

  const setTrackRef = useCallback(
    (node: HTMLButtonElement | null) => {
      trackRef.current = node
      if (typeof forwardedRef === 'function') {
        forwardedRef(node)
      } else if (forwardedRef) {
        forwardedRef.current = node
      }
    },
    [forwardedRef],
  )

  const rectFor = useCallback(
    (isChecked: boolean): DropletRect => ({
      x: m.pad + (isChecked ? m.travel : 0),
      y: m.pad,
      width: m.thumbW,
      height: m.thumbH,
    }),
    [m.pad, m.thumbH, m.thumbW, m.travel],
  )

  const targetRect = useMemo(() => rectFor(on), [on, rectFor])

  const liftScale = useMemo(() => {
    if (typeof lensScale === 'number' && Number.isFinite(lensScale) && lensScale > 1) {
      return { x: lensScale, y: lensScale * 1.09 }
    }
    return DEFAULT_LIFT_SCALE
  }, [lensScale])

  const handleFrame = useCallback(
    (frame: DropletFrameState) => {
      const track = trackRef.current
      if (!track) return
      const progress = m.travel > 0 ? clamp01((frame.x - m.pad) / m.travel) : on ? 1 : 0
      track.style.setProperty('--lg-switch-fill', progress.toFixed(3))
    },
    [m.pad, m.travel, on],
  )

  const droplet = useSlidingDroplet({
    target: targetRect,
    dropletRef,
    liftScale,
    maxStretchX: 1.35,
    onFrame: handleFrame,
  })

  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    if (!dragRef.current) {
      track.style.setProperty('--lg-switch-fill', on ? '1' : '0')
    }
  }, [on])

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (disabled || (event.pointerType === 'mouse' && event.button !== 0) || dragRef.current) return
      const now = event.timeStamp || performance.now()
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startProgress: on ? 1 : 0,
        currentProgress: on ? 1 : 0,
        moved: false,
        trail: [{ x: event.clientX, t: now }],
      }
      droplet.lift()
    },
    [disabled, droplet, on],
  )

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      const now = event.timeStamp || performance.now()
      drag.trail.push({ x: event.clientX, t: now })
      while (drag.trail.length > 2 && now - drag.trail[0]!.t > FLICK_WINDOW_MS) {
        drag.trail.shift()
      }

      const dx = event.clientX - drag.startX
      if (!drag.moved) {
        if (Math.abs(dx) < DRAG_THRESHOLD_PX) return
        drag.moved = true
        event.currentTarget.setAttribute('data-dragging', 'true')
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }

      const nextProgress = clamp01(drag.startProgress + dx / m.travel)
      drag.currentProgress = nextProgress
      droplet.dragTo(m.pad + nextProgress * m.travel, m.pad)
    },
    [droplet, m.pad, m.travel],
  )

  const handlePointerEnd = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      event.currentTarget.removeAttribute('data-dragging')

      if (drag.moved) {
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
        suppressClickRef.current = true
        queueMicrotask(() => {
          suppressClickRef.current = false
        })

        if (event.type === 'pointercancel') {
          droplet.glideTo(rectFor(on), { pulseLift: false })
          droplet.settle()
          return
        }

        const now = event.timeStamp || performance.now()
        const first = drag.trail[0]!
        const span = now - first.t
        const speed = span > 0 && span <= FLICK_WINDOW_MS * 2 ? (event.clientX - first.x) / span : 0
        const next = Math.abs(speed) >= FLICK_SPEED_PX_PER_MS ? speed > 0 : drag.currentProgress > 0.5

        droplet.glideTo(rectFor(next), { pulseLift: false })
        setOn(next)
        droplet.settle()
        return
      }

      if (event.type === 'pointercancel') {
        droplet.settle()
      }
    },
    [droplet, on, rectFor, setOn],
  )

  const handleClick = useCallback(() => {
    if (disabled) return
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    const next = !on
    droplet.glideTo(rectFor(next), { pulseLift: true })
    setOn(next)
  }, [disabled, droplet, on, rectFor, setOn])

  const trackStyle = {
    width: m.trackW,
    height: m.trackH,
    '--lg-switch-accent': color || 'var(--app-glass-switch-on-bg)',
  } as CSSProperties

  const control = (
    <>
      <button
        ref={setTrackRef}
        id={controlId}
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={ariaLabel || (label ? undefined : undefined)}
        disabled={disabled}
        data-state={on ? 'checked' : 'unchecked'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClick={handleClick}
        style={trackStyle}
        className={cn('lg-switch-track', FOCUS_OUTLINE, className)}
      >
        <span aria-hidden="true" className="lg-switch-fill" />
        <GlassDropletLens
          ref={dropletRef}
          variant="solid"
          data-glass-thumb=""
        />
      </button>
      {name && on && !disabled ? <input type="hidden" aria-hidden="true" name={name} value="on" /> : null}
    </>
  )

  if (!label) {
    return (
      <span data-theme={theme} className="inline-flex items-center">
        {control}
      </span>
    )
  }

  return (
    <div
      data-theme={theme}
      className={cn('inline-flex items-center gap-3', labelSide === 'left' && 'flex-row-reverse')}
    >
      {control}
      <label htmlFor={controlId} className="relative flex cursor-pointer flex-col select-none">
        <span className="text-[13px] font-medium text-[var(--app-text)]">{label}</span>
        {description ? <span className="text-[12px] text-[var(--app-text-soft)]">{description}</span> : null}
      </label>
    </div>
  )
})

export { GlassSwitch as Switch }
export default GlassSwitch
