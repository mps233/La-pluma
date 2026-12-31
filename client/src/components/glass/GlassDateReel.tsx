import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { cn } from '@/lib/utils'
import { GlassSurface } from './GlassSurface'
import { useControllableState } from './core/ariaPrimitives'
import './glass-overlays.css'

export type GlassDateReelMode = 'time'

export interface GlassDateReelProps {
  mode?: GlassDateReelMode
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string | null) => void
  hourCycle?: 24
  minuteStep?: 1 | 5 | 10 | 15 | 30
  intro?: boolean
  disabled?: boolean
  readOnly?: boolean
  name?: string
  form?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  className?: string
}

export const DATE_REEL = {
  row: 36,
  angle: (20 * Math.PI) / 180,
  radius: 3.36,
  depth: 4,
  fade: 1.5,
  drag: 42,
  friction: 3,
  spring: { omega: 17.5, zeta: 1.04 },
  wheel: 60,
  wheelSpring: { omega: 52.5, zeta: 1.18 },
} as const

type ReelType = 'hour' | 'minute'

interface ReelSpec {
  type: ReelType
  ariaLabel: string
  count: number
  step: number
}

interface TimeFields {
  hour24: number
  minute: number
}

const SIDE = 5
const NODES = SIDE * 2 + 1

const mod = (a: number, n: number) => ((a % n) + n) % n
const pad2 = (v: number) => String(Math.max(0, Math.floor(v))).padStart(2, '0')

function stepOscillator(
  state: { x: number; v: number },
  target: number,
  pace: { omega: number; zeta: number },
  dt: number,
): boolean {
  const { omega, zeta } = pace
  const acc = -omega * omega * (state.x - target) - 2 * zeta * omega * state.v
  state.v += acc * dt
  state.x += state.v * dt
  if (Math.abs(state.x - target) < 0.002 && Math.abs(state.v) < 0.01) {
    state.x = target
    state.v = 0
    return false
  }
  return true
}

function defaultNowTime(step: number): TimeFields {
  const now = new Date()
  return {
    hour24: now.getHours(),
    minute: (Math.round(now.getMinutes() / step) * step) % 60,
  }
}

function parseTime(raw: string | null | undefined, step: number): TimeFields {
  if (raw) {
    const match = raw.match(/^(\d{1,2}):(\d{2})/)
    if (match) {
      return {
        hour24: Math.max(0, Math.min(23, Number(match[1]))),
        minute: Math.max(0, Math.min(59, Number(match[2]))),
      }
    }
  }
  return defaultNowTime(step)
}

function formatTime(fields: TimeFields): string {
  return `${pad2(fields.hour24)}:${pad2(fields.minute)}`
}

const indexOf = (spec: ReelSpec, val: number) => Math.round(val / spec.step)
const valueAt = (spec: ReelSpec, idx: number) => mod(idx, spec.count) * spec.step

interface ReelRuntime {
  spec: ReelSpec
  pos: number
  target: number
  motion: 'rest' | 'drag' | 'glide' | 'spring' | 'wheel'
  spring: { x: number; v: number }
  rate: number
  commit: boolean
  wheelTarget: number
  wheelIdle: number
  drag: { y0: number; pos0: number; samples: Array<{ t: number; y: number }>; moved: number; pointerId: number } | null
  drumNodes: HTMLElement[]
  lensNodes: HTMLElement[]
  shown: string[]
}

function drawReel(reel: ReelRuntime): void {
  const { row, angle, radius, depth, fade } = DATE_REEL
  const R = radius * row
  const D = depth * R
  const base = Math.round(reel.pos)
  for (let k = -SIDE; k <= SIDE; k += 1) {
    const i = base + k
    const slot = mod(i, NODES)
    const theta = (i - reel.pos) * angle
    const text = pad2(valueAt(reel.spec, i))
    const visible = Math.abs(theta) < Math.PI / 2 - 1e-3
    const cos = Math.cos(theta)
    const p = D / (D + R * (1 - cos))
    const transform = visible
      ? `translate3d(0px, ${(R * Math.sin(theta)).toFixed(2)}px, 0px) scale(${p.toFixed(4)}, ${(p * cos).toFixed(4)})`
      : 'scale(0)'
    const opacity = visible ? Math.pow(cos, fade).toFixed(3) : '0'

    const drumNode = reel.drumNodes[slot]
    if (drumNode) {
      if (reel.shown[slot] !== text) {
        drumNode.textContent = text
        reel.shown[slot] = text
      }
      drumNode.style.transform = transform
      drumNode.style.opacity = opacity
    }

    const lensNode = reel.lensNodes[slot]
    if (lensNode) {
      if (reel.shown[slot + NODES] !== text) {
        lensNode.textContent = text
        reel.shown[slot + NODES] = text
      }
      lensNode.style.transform = transform
      lensNode.style.opacity = visible ? '1' : '0'
    }
  }
}

export function GlassDateReel({
  value: valueProp,
  defaultValue,
  onValueChange,
  minuteStep = 1,
  disabled = false,
  readOnly = false,
  name,
  form,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  className = '',
}: GlassDateReelProps) {
  const initialDefault = useMemo(
    () => defaultValue ?? formatTime(defaultNowTime(minuteStep)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const [timeValue, setTimeValue] = useControllableState<string | null>({
    value: valueProp,
    defaultValue: initialDefault,
    onChange: onValueChange,
  })

  const fields = useMemo(() => parseTime(timeValue, minuteStep), [timeValue, minuteStep])

  const specs = useMemo<ReelSpec[]>(
    () => [
      { type: 'hour', ariaLabel: '小时', count: 24, step: 1 },
      { type: 'minute', ariaLabel: '分钟', count: Math.floor(59 / minuteStep) + 1, step: minuteStep },
    ],
    [minuteStep],
  )

  const commitFieldValue = useCallback(
    (type: ReelType, nextVal: number) => {
      if (disabled || readOnly) return
      const next: TimeFields = {
        hour24: type === 'hour' ? mod(nextVal, 24) : fields.hour24,
        minute: type === 'minute' ? mod(nextVal, 60) : fields.minute,
      }
      setTimeValue(formatTime(next))
    },
    [disabled, fields.hour24, fields.minute, readOnly, setTimeValue],
  )

  const height = 2 * DATE_REEL.radius * DATE_REEL.row

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cn('lg-reel-root', className)}
    >
      <GlassSurface
        as="div"
        aria-hidden="true"
        material="clear"
        elevation="surface"
        interactive="none"
        meniscus={false}
        caustic={false}
        className="lg-reel-band"
        style={{ top: height / 2 - DATE_REEL.row / 2, height: DATE_REEL.row }}
      />
      {specs.map((spec) => (
        <ReelColumn
          key={spec.type}
          spec={spec}
          value={spec.type === 'hour' ? fields.hour24 : fields.minute}
          height={height}
          disabled={disabled}
          readOnly={readOnly}
          onCommit={(val) => commitFieldValue(spec.type, val)}
        />
      ))}
      {name ? <input type="hidden" aria-hidden="true" name={name} form={form} value={timeValue ?? ''} /> : null}
    </div>
  )
}

interface ReelColumnProps {
  spec: ReelSpec
  value: number
  height: number
  disabled: boolean
  readOnly: boolean
  onCommit: (value: number) => void
}

function ReelColumn({ spec, value, height, disabled, readOnly, onCommit }: ReelColumnProps) {
  const colRef = useRef<HTMLDivElement | null>(null)
  const drumRef = useRef<HTMLSpanElement | null>(null)
  const lensRef = useRef<HTMLSpanElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [dragging, setDragging] = useState(false)
  const digitBufferRef = useRef<{ digits: string; time: number }>({ digits: '', time: 0 })

  const onCommitRef = useRef(onCommit)
  useEffect(() => {
    onCommitRef.current = onCommit
  }, [onCommit])

  const initialIdx = useMemo(() => indexOf(spec, value), [spec, value])

  const runtimeRef = useRef<ReelRuntime>({
    spec,
    pos: initialIdx,
    target: initialIdx,
    motion: 'rest',
    spring: { x: initialIdx, v: 0 },
    rate: DATE_REEL.friction,
    commit: false,
    wheelTarget: initialIdx,
    wheelIdle: 0,
    drag: null,
    drumNodes: [],
    lensNodes: [],
    shown: [],
  })

  const rafRef = useRef(0)
  const lastFrameRef = useRef(0)

  const restReel = useCallback((reel: ReelRuntime) => {
    reel.motion = 'rest'
    reel.spring.v = 0
    const wrapped = mod(reel.target, reel.spec.count)
    reel.pos += wrapped - reel.target
    reel.target = wrapped
    reel.spring.x = reel.pos
    if (reel.commit) {
      reel.commit = false
      onCommitRef.current(valueAt(reel.spec, reel.target))
    }
  }, [])

  const wake = useCallback(() => {
    if (rafRef.current || typeof window === 'undefined') return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    lastFrameRef.current = performance.now()
    const tick = (now: number) => {
      rafRef.current = 0
      const dt = Math.min(0.05, Math.max(0, (now - lastFrameRef.current) / 1000))
      lastFrameRef.current = now
      const reel = runtimeRef.current

      let moving = false
      if (reel.motion === 'glide') {
        if (reduced) {
          reel.pos = reel.target
          restReel(reel)
        } else {
          const left = (reel.target - reel.pos) * Math.exp(-reel.rate * dt)
          reel.pos = reel.target - left
          reel.spring.v = reel.rate * left
          if (Math.abs(left) < 0.002) {
            reel.pos = reel.target
            restReel(reel)
          } else {
            moving = true
          }
        }
      } else if (reel.motion === 'wheel') {
        reel.wheelIdle += dt
        const idle = reel.wheelIdle > 0.15
        if (idle) reel.wheelTarget = Math.round(reel.wheelTarget)
        const stepMoving = !reduced && stepOscillator(reel.spring, reel.wheelTarget, DATE_REEL.wheelSpring, dt)
        reel.pos = reduced ? Math.round(reel.wheelTarget) : reel.spring.x
        if (!stepMoving && idle) {
          reel.target = reel.wheelTarget
          restReel(reel)
        } else {
          moving = true
        }
      } else if (reel.motion === 'spring') {
        if (reduced) {
          reel.pos = reel.target
          restReel(reel)
        } else {
          moving = stepOscillator(reel.spring, reel.target, DATE_REEL.spring, dt)
          reel.pos = reel.spring.x
          if (!moving) restReel(reel)
        }
      }

      drawReel(reel)
      if (moving) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [restReel])

  const settleTo = useCallback(
    (target: number, commit: boolean) => {
      const reel = runtimeRef.current
      reel.target = target
      reel.commit = commit
      reel.motion = 'spring'
      reel.spring.x = reel.pos
      wake()
    },
    [wake],
  )

  useLayoutEffect(() => {
    const reel = runtimeRef.current
    reel.spec = spec
    reel.drumNodes = Array.from(drumRef.current?.children ?? []) as HTMLElement[]
    reel.lensNodes = Array.from(lensRef.current?.children ?? []) as HTMLElement[]
    reel.shown = []
    if (reel.motion !== 'drag') {
      const current = mod(reel.target, spec.count)
      if (initialIdx !== current) {
        let d = mod(initialIdx - current, spec.count)
        if (d > spec.count / 2) d -= spec.count
        const to = reel.target + d
        reel.target = to
        reel.pos = to
        reel.spring.x = to
        reel.spring.v = 0
        reel.motion = 'rest'
      }
    }
    drawReel(reel)
  }, [initialIdx, spec])

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
  }, [])

  useEffect(() => {
    const node = colRef.current
    if (!node) return
    const handleWheel = (event: WheelEvent) => {
      if (disabled || readOnly) return
      event.preventDefault()
      const reel = runtimeRef.current
      const dy =
        event.deltaMode === 1
          ? event.deltaY * 16
          : event.deltaMode === 2
            ? event.deltaY * node.clientHeight
            : event.deltaY
      if (reel.motion !== 'wheel') {
        reel.wheelTarget = reel.motion === 'rest' ? reel.target : reel.pos
        reel.spring.x = reel.pos
      }
      reel.motion = 'wheel'
      reel.commit = true
      reel.wheelIdle = 0
      reel.wheelTarget += dy / DATE_REEL.wheel
      wake()
    }
    node.addEventListener('wheel', handleWheel, { passive: false })
    return () => node.removeEventListener('wheel', handleWheel)
  }, [disabled, readOnly, wake])

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return
    event.preventDefault()
    if (inputRef.current) {
      inputRef.current.dataset.pressed = 'true'
      inputRef.current.focus({ preventScroll: true })
    }
    if (readOnly) return
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Ignore synthetic pointer capture rejection
    }
    const reel = runtimeRef.current
    reel.motion = 'drag'
    reel.drag = {
      y0: event.clientY,
      pos0: reel.pos,
      samples: [{ t: performance.now(), y: event.clientY }],
      moved: 0,
      pointerId: event.pointerId,
    }
    setDragging(true)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const reel = runtimeRef.current
    const drag = reel.drag
    if (!drag || drag.pointerId !== event.pointerId) return
    drag.moved = Math.max(drag.moved, Math.abs(event.clientY - drag.y0))
    drag.samples.push({ t: performance.now(), y: event.clientY })
    if (drag.samples.length > 8) drag.samples.shift()
    reel.pos = drag.pos0 - (event.clientY - drag.y0) / DATE_REEL.drag
    drawReel(reel)
  }

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const reel = runtimeRef.current
    const drag = reel.drag
    if (!drag || drag.pointerId !== event.pointerId) return
    reel.drag = null
    setDragging(false)

    if (drag.moved < 4 && event.type === 'pointerup') {
      const box = event.currentTarget.getBoundingClientRect()
      if (box.height > 0) {
        const R = DATE_REEL.radius * DATE_REEL.row
        const y = Math.max(-1, Math.min(1, (event.clientY - (box.top + box.height / 2)) / R))
        settleTo(Math.round(reel.pos + Math.asin(y) / DATE_REEL.angle), true)
        return
      }
    }

    const now = performance.now()
    const recent = drag.samples.filter((s) => now - s.t < 60)
    const first = recent[0]
    const end = recent[recent.length - 1]
    const span = first && end ? (end.t - first.t) / 1000 : 0
    const velocity = span > 0.004 ? -((end.y - first.y) / DATE_REEL.drag) / span : 0
    reel.spring.v = velocity

    if (Math.abs(velocity) > 0.5) {
      const target = Math.round(reel.pos + velocity / DATE_REEL.friction)
      const delta = target - reel.pos
      const rate = Math.abs(delta) > 0.01 ? velocity / delta : 0
      if (rate > 1 && rate < 8) {
        reel.target = target
        reel.rate = rate
        reel.motion = 'glide'
        reel.commit = true
        wake()
        return
      }
      settleTo(target, true)
      reel.spring.v = velocity
      return
    }
    settleTo(Math.round(reel.pos), true)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Shift') delete event.currentTarget.dataset.pressed
    if (disabled || readOnly) return

    const currentIdx = indexOf(spec, value)
    let nextIdx: number | null = null
    if (event.key === 'ArrowUp') nextIdx = currentIdx + 1
    else if (event.key === 'ArrowDown') nextIdx = currentIdx - 1
    else if (event.key === 'PageUp') nextIdx = currentIdx + 3
    else if (event.key === 'PageDown') nextIdx = currentIdx - 3
    else if (event.key === 'Home') nextIdx = 0
    else if (event.key === 'End') nextIdx = spec.count - 1

    if (nextIdx !== null) {
      event.preventDefault()
      event.stopPropagation()
      onCommit(valueAt(spec, nextIdx))
      return
    }

    if (/^\d$/.test(event.key)) {
      event.preventDefault()
      const now = Date.now()
      const prev = digitBufferRef.current
      const maxVal = (spec.count - 1) * spec.step
      const combined = now - prev.time < 900 ? (prev.digits + event.key).slice(-2) : event.key
      let parsed = Number(combined)
      if (parsed > maxVal) {
        parsed = Number(event.key)
        digitBufferRef.current = { digits: event.key, time: now }
      } else {
        digitBufferRef.current = { digits: combined, time: now }
      }
      onCommit(valueAt(spec, indexOf(spec, Math.max(0, Math.min(maxVal, parsed)))))
    }
  }

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    delete event.currentTarget.dataset.pressed
    digitBufferRef.current = { digits: '', time: 0 }
  }

  const itemClass = 'absolute inset-x-0 top-1/2 text-center whitespace-nowrap will-change-transform'
  const itemStyle: CSSProperties = {
    height: DATE_REEL.row,
    marginTop: -DATE_REEL.row / 2,
    lineHeight: `${DATE_REEL.row}px`,
    opacity: 0,
  }

  const maxVal = (spec.count - 1) * spec.step
  const formattedText = pad2(value)

  return (
    <div
      ref={colRef}
      data-reel={spec.type}
      data-dragging={dragging ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="lg-reel-column"
      style={{ height }}
    >
      <span
        aria-hidden="true"
        className="invisible grid font-medium"
        style={{ height: DATE_REEL.row, lineHeight: `${DATE_REEL.row}px`, marginTop: height / 2 - DATE_REEL.row / 2 }}
      >
        <span className="col-start-1 row-start-1 whitespace-nowrap">88</span>
      </span>

      <span ref={drumRef} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden text-[var(--app-text-soft)]">
        {Array.from({ length: NODES }, (_, idx) => (
          <span key={idx} className={itemClass} style={itemStyle} />
        ))}
      </span>

      <span
        ref={lensRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 z-[2] overflow-hidden font-semibold text-[var(--app-text)]"
        style={{ top: height / 2 - DATE_REEL.row / 2, height: DATE_REEL.row }}
      >
        {Array.from({ length: NODES }, (_, idx) => (
          <span key={idx} className={itemClass} style={itemStyle} />
        ))}
      </span>

      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-label={spec.ariaLabel}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={maxVal}
        aria-valuetext={formattedText}
        value={formattedText}
        readOnly
        disabled={disabled}
        className="lg-reel-input"
        style={{ top: height / 2 - DATE_REEL.row / 2, height: DATE_REEL.row }}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        onChange={() => {}}
      />
    </div>
  )
}

export default GlassDateReel
