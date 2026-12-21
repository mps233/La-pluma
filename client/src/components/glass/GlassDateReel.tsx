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

export type GlassDateReelMode = 'datetime' | 'date' | 'time'

export interface GlassDateReelProps {
  mode?: GlassDateReelMode
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string | null) => void
  min?: string
  max?: string
  hourCycle?: 12 | 24
  locale?: string
  unavailable?: unknown
  minuteStep?: 1 | 5 | 10 | 15 | 30
  intro?: boolean
  disabled?: boolean
  readOnly?: boolean
  required?: boolean
  name?: string
  form?: string
  controller?: { setValue: (value: string | null) => boolean; getValue: () => string | null }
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
  set: { omega: 12.75, zeta: 1.04 },
  stretch: { limit: 3, resistance: 0.5 },
  wheel: 60,
  wheelSpring: { omega: 52.5, zeta: 1.18 },
  stagger: 0.07,
  intro: 6,
  reveal: { duration: 0.36, ease: 'cubic-bezier(.22,1,.36,1)', turn: 0.12 },
} as const

type ReelType = 'year' | 'month' | 'day' | 'hour' | 'minute' | 'dayPeriod'

interface ReelSpec {
  type: ReelType
  ariaLabel: string
  min: number
  count: number
  step: number
  cyclic: boolean
  label: (value: number) => string
}

interface ParsedFields {
  year: number
  month: number
  day: number
  hour24: number
  minute: number
}

const SIDE = 5
const NODES = SIDE * 2 + 1

const mod = (a: number, n: number) => ((a % n) + n) % n
const pad2 = (v: number) => String(Math.max(0, Math.floor(v))).padStart(2, '0')
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

function rubberBand(d: number, limit: number, resistance: number): number {
  return (d * limit * resistance) / (limit + d * resistance)
}

function stepOscillator(
  state: { x: number; v: number },
  target: number,
  pace: { omega: number; zeta: number },
  dt: number,
): boolean {
  const { omega, zeta } = pace
  const dx = state.x - target
  const acc = -omega * omega * dx - 2 * zeta * omega * state.v
  state.v += acc * dt
  state.x += state.v * dt
  if (Math.abs(state.x - target) < 0.002 && Math.abs(state.v) < 0.01) {
    state.x = target
    state.v = 0
    return false
  }
  return true
}

function defaultNowFields(step: number): ParsedFields {
  const now = new Date()
  const roundedMin = (Math.round(now.getMinutes() / step) * step) % 60
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour24: now.getHours(),
    minute: roundedMin,
  }
}

function parseIso(raw: string | null | undefined, step: number): ParsedFields {
  const base = defaultNowFields(step)
  if (!raw) return base
  const dateMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (dateMatch) {
    const year = Number(dateMatch[1])
    const month = Math.max(1, Math.min(12, Number(dateMatch[2])))
    const day = Math.max(1, Math.min(daysInMonth(year, month), Number(dateMatch[3])))
    const hour24 = dateMatch[4] !== undefined ? Math.max(0, Math.min(23, Number(dateMatch[4]))) : base.hour24
    const minute = dateMatch[5] !== undefined ? Math.max(0, Math.min(59, Number(dateMatch[5]))) : base.minute
    return { year, month, day, hour24, minute }
  }
  const timeMatch = raw.match(/^(\d{1,2}):(\d{2})/)
  if (timeMatch) {
    return {
      ...base,
      hour24: Math.max(0, Math.min(23, Number(timeMatch[1]))),
      minute: Math.max(0, Math.min(59, Number(timeMatch[2]))),
    }
  }
  return base
}

function formatIso(fields: ParsedFields, mode: GlassDateReelMode): string {
  const time = `${pad2(fields.hour24)}:${pad2(fields.minute)}`
  if (mode === 'time') return time
  const day = Math.min(fields.day, daysInMonth(fields.year, fields.month))
  const date = `${String(fields.year).padStart(4, '0')}-${pad2(fields.month)}-${pad2(day)}`
  return mode === 'date' ? date : `${date}T${time}`
}

function indexOf(spec: ReelSpec, val: number): number {
  return Math.round((val - spec.min) / spec.step)
}

function valueAt(spec: ReelSpec, idx: number): number {
  const i = spec.cyclic ? mod(idx, spec.count) : Math.max(0, Math.min(spec.count - 1, idx))
  return spec.min + i * spec.step
}

interface ReelRuntime {
  spec: ReelSpec
  pos: number
  target: number
  motion: 'rest' | 'drag' | 'glide' | 'spring' | 'wheel'
  spring: { x: number; v: number }
  pace: { omega: number; zeta: number }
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
    const off = i - reel.pos
    const theta = off * angle
    const inside = reel.spec.cyclic || (i >= 0 && i < reel.spec.count)
    const text = inside ? reel.spec.label(valueAt(reel.spec, i)) : ''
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
  mode = 'datetime',
  value: valueProp,
  defaultValue,
  onValueChange,
  min,
  max,
  hourCycle = 24,
  locale,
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
    () => defaultValue ?? formatIso(defaultNowFields(minuteStep), mode),
    // Compute initial default once per mount configuration
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const [isoValue, setIsoValue] = useControllableState<string | null>({
    value: valueProp,
    defaultValue: initialDefault,
    onChange: onValueChange,
  })

  const fields = useMemo(() => parseIso(isoValue, minuteStep), [isoValue, minuteStep])

  const thisYear = new Date().getFullYear()
  const minYear = min ? Number(min.slice(0, 4)) || thisYear - 100 : thisYear - 100
  const maxYear = max ? Number(max.slice(0, 4)) || thisYear + 20 : thisYear + 20

  const specs = useMemo<ReelSpec[]>(() => {
    const result: ReelSpec[] = []
    if (mode === 'date' || mode === 'datetime') {
      const monthFmt = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
      const monthNames = Array.from({ length: 12 }, (_, m) => monthFmt.format(Date.UTC(2001, m, 1)))
      result.push(
        {
          type: 'year',
          ariaLabel: '年',
          min: minYear,
          count: Math.max(1, maxYear - minYear + 1),
          step: 1,
          cyclic: false,
          label: String,
        },
        {
          type: 'month',
          ariaLabel: '月',
          min: 1,
          count: 12,
          step: 1,
          cyclic: true,
          label: (v) => monthNames[v - 1] ?? pad2(v),
        },
        {
          type: 'day',
          ariaLabel: '日',
          min: 1,
          count: daysInMonth(fields.year, fields.month),
          step: 1,
          cyclic: true,
          label: pad2,
        },
      )
    }

    if (mode === 'time' || mode === 'datetime') {
      if (hourCycle === 12) {
        result.push(
          {
            type: 'hour',
            ariaLabel: '小时',
            min: 1,
            count: 12,
            step: 1,
            cyclic: true,
            label: String,
          },
          {
            type: 'minute',
            ariaLabel: '分钟',
            min: 0,
            count: Math.floor(59 / minuteStep) + 1,
            step: minuteStep,
            cyclic: true,
            label: pad2,
          },
          {
            type: 'dayPeriod',
            ariaLabel: '时段',
            min: 0,
            count: 2,
            step: 1,
            cyclic: false,
            label: (v) => (v === 0 ? 'AM' : 'PM'),
          },
        )
      } else {
        result.push(
          {
            type: 'hour',
            ariaLabel: '小时',
            min: 0,
            count: 24,
            step: 1,
            cyclic: true,
            label: pad2,
          },
          {
            type: 'minute',
            ariaLabel: '分钟',
            min: 0,
            count: Math.floor(59 / minuteStep) + 1,
            step: minuteStep,
            cyclic: true,
            label: pad2,
          },
        )
      }
    }
    return result
  }, [fields.month, fields.year, hourCycle, locale, maxYear, minYear, minuteStep, mode])

  const getFieldValue = useCallback(
    (type: ReelType): number => {
      switch (type) {
        case 'year':
          return fields.year
        case 'month':
          return fields.month
        case 'day':
          return fields.day
        case 'hour':
          return hourCycle === 12 ? (fields.hour24 % 12 || 12) : fields.hour24
        case 'minute':
          return fields.minute
        case 'dayPeriod':
          return fields.hour24 >= 12 ? 1 : 0
      }
    },
    [fields, hourCycle],
  )

  const commitFieldValue = useCallback(
    (type: ReelType, nextVal: number) => {
      if (disabled || readOnly) return
      const next: ParsedFields = { ...fields }
      switch (type) {
        case 'year':
          next.year = Math.max(minYear, Math.min(maxYear, nextVal))
          next.day = Math.min(next.day, daysInMonth(next.year, next.month))
          break
        case 'month':
          next.month = mod(nextVal - 1, 12) + 1
          next.day = Math.min(next.day, daysInMonth(next.year, next.month))
          break
        case 'day': {
          const maxD = daysInMonth(next.year, next.month)
          next.day = mod(nextVal - 1, maxD) + 1
          break
        }
        case 'hour':
          if (hourCycle === 12) {
            const isPm = next.hour24 >= 12
            const h12 = mod(nextVal - 1, 12) + 1
            next.hour24 = (h12 % 12) + (isPm ? 12 : 0)
          } else {
            next.hour24 = mod(nextVal, 24)
          }
          break
        case 'minute':
          next.minute = mod(nextVal, 60)
          break
        case 'dayPeriod': {
          const h12 = next.hour24 % 12
          next.hour24 = nextVal === 1 ? h12 + 12 : h12
          break
        }
      }
      setIsoValue(formatIso(next, mode))
    },
    [disabled, fields, hourCycle, maxYear, minYear, mode, readOnly, setIsoValue],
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
          value={getFieldValue(spec.type)}
          height={height}
          disabled={disabled}
          readOnly={readOnly}
          onCommit={(val) => commitFieldValue(spec.type, val)}
        />
      ))}
      {name ? <input type="hidden" aria-hidden="true" name={name} form={form} value={isoValue ?? ''} /> : null}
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

  const initialIdx = useMemo(() => {
    const raw = indexOf(spec, value)
    return spec.cyclic ? raw : Math.max(0, Math.min(spec.count - 1, raw))
  }, [spec, value])

  const runtimeRef = useRef<ReelRuntime>({
    spec,
    pos: initialIdx,
    target: initialIdx,
    motion: 'rest',
    spring: { x: initialIdx, v: 0 },
    pace: DATE_REEL.spring,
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

  const landIndex = useCallback((reel: ReelRuntime, at: number) => {
    const rounded = Math.round(at)
    return reel.spec.cyclic ? rounded : Math.max(0, Math.min(reel.spec.count - 1, rounded))
  }, [])

  const restReel = useCallback((reel: ReelRuntime) => {
    reel.motion = 'rest'
    reel.spring.v = 0
    if (reel.spec.cyclic) {
      const wrapped = mod(reel.target, reel.spec.count)
      reel.pos += wrapped - reel.target
      reel.target = wrapped
    }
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
        if (idle) reel.wheelTarget = landIndex(reel, reel.wheelTarget)
        const stepMoving = !reduced && stepOscillator(reel.spring, reel.wheelTarget, DATE_REEL.wheelSpring, dt)
        reel.pos = reduced ? landIndex(reel, reel.wheelTarget) : reel.spring.x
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
          moving = stepOscillator(reel.spring, reel.target, reel.pace, dt)
          reel.pos = reel.spring.x
          if (!moving) restReel(reel)
        }
      }

      drawReel(reel)
      if (moving) {
        rafRef.current = requestAnimationFrame(tick)
      }
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [landIndex, restReel])

  const settleTo = useCallback(
    (target: number, commit: boolean) => {
      const reel = runtimeRef.current
      reel.target = target
      reel.pace = DATE_REEL.spring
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
      const want = initialIdx
      const current = spec.cyclic ? mod(reel.target, spec.count) : reel.target
      if (want !== current) {
        let to = want
        if (spec.cyclic) {
          let d = mod(want - current, spec.count)
          if (d > spec.count / 2) d -= spec.count
          to = reel.target + d
        }
        reel.target = to
        reel.pos = to
        reel.spring.x = to
        reel.spring.v = 0
        reel.motion = 'rest'
      }
    }
    drawReel(reel)
  }, [initialIdx, spec])

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  // Mouse wheel stepping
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
      if (!spec.cyclic) {
        reel.wheelTarget = Math.max(0, Math.min(spec.count - 1, reel.wheelTarget))
      }
      wake()
    }
    node.addEventListener('wheel', handleWheel, { passive: false })
    return () => node.removeEventListener('wheel', handleWheel)
  }, [disabled, readOnly, spec, wake])

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return
    event.preventDefault()
    const input = inputRef.current
    if (input) {
      input.dataset.pressed = 'true'
      input.focus({ preventScroll: true })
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

    const raw = drag.pos0 - (event.clientY - drag.y0) / DATE_REEL.drag
    const { limit, resistance } = DATE_REEL.stretch
    const last = reel.spec.count - 1
    reel.pos = reel.spec.cyclic
      ? raw
      : raw < 0
        ? -rubberBand(-raw, limit, resistance)
        : raw > last
          ? last + rubberBand(raw - last, limit, resistance)
          : raw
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
        const rows = Math.asin(y) / DATE_REEL.angle
        settleTo(landIndex(reel, reel.pos + rows), true)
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

    const pastBounds = !reel.spec.cyclic && (reel.pos < 0 || reel.pos > reel.spec.count - 1)
    if (!pastBounds && Math.abs(velocity) > 0.5) {
      const target = landIndex(reel, reel.pos + velocity / DATE_REEL.friction)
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
    settleTo(landIndex(reel, reel.pos), true)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Shift') {
      delete event.currentTarget.dataset.pressed
    }
    if (disabled || readOnly) return

    const currentIdx = indexOf(spec, value)
    let nextIdx: number | null = null

    if (event.key === 'ArrowUp') {
      nextIdx = currentIdx + 1
    } else if (event.key === 'ArrowDown') {
      nextIdx = currentIdx - 1
    } else if (event.key === 'PageUp') {
      nextIdx = currentIdx + (spec.type === 'year' ? 5 : 3)
    } else if (event.key === 'PageDown') {
      nextIdx = currentIdx - (spec.type === 'year' ? 5 : 3)
    } else if (event.key === 'Home') {
      nextIdx = 0
    } else if (event.key === 'End') {
      nextIdx = spec.count - 1
    }

    if (nextIdx !== null) {
      event.preventDefault()
      event.stopPropagation()
      const bounded = spec.cyclic ? mod(nextIdx, spec.count) : Math.max(0, Math.min(spec.count - 1, nextIdx))
      onCommit(valueAt(spec, bounded))
      return
    }

    // Direct numeric typing support (e.g., typing "09" or "45")
    if (/^\d$/.test(event.key) && spec.type !== 'dayPeriod') {
      event.preventDefault()
      const now = Date.now()
      const prev = digitBufferRef.current
      const maxVal = spec.min + (spec.count - 1) * spec.step
      const maxLen = String(maxVal).length
      const combined = now - prev.time < 900 ? (prev.digits + event.key).slice(-maxLen) : event.key
      let parsed = Number(combined)
      if (parsed > maxVal) {
        parsed = Number(event.key)
        digitBufferRef.current = { digits: event.key, time: now }
      } else {
        digitBufferRef.current = { digits: combined, time: now }
      }
      const clamped = Math.max(spec.min, Math.min(maxVal, parsed))
      const snapped = valueAt(spec, indexOf(spec, clamped))
      onCommit(snapped)
    }
  }

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    delete event.currentTarget.dataset.pressed
    digitBufferRef.current = { digits: '', time: 0 }
  }

  const sampleLabels = useMemo(
    () => Array.from({ length: Math.min(spec.count, 60) }, (_, i) => spec.label(spec.min + i * spec.step)),
    [spec],
  )

  const itemClass = 'absolute inset-x-0 top-1/2 text-center whitespace-nowrap will-change-transform'
  const itemStyle: CSSProperties = {
    height: DATE_REEL.row,
    marginTop: -DATE_REEL.row / 2,
    lineHeight: `${DATE_REEL.row}px`,
    opacity: 0,
  }

  const maxVal = spec.min + (spec.count - 1) * spec.step
  const formattedText = spec.label(value)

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
      {/* Hidden sizer ensures column is as wide as its widest entry */}
      <span
        aria-hidden="true"
        className="invisible grid font-medium"
        style={{ height: DATE_REEL.row, lineHeight: `${DATE_REEL.row}px`, marginTop: height / 2 - DATE_REEL.row / 2 }}
      >
        {sampleLabels.map((lbl, idx) => (
          <span key={idx} className="col-start-1 row-start-1 whitespace-nowrap">
            {lbl}
          </span>
        ))}
      </span>

      {/* Drum rows outside the active selection band */}
      <span ref={drumRef} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden text-[var(--app-text-soft)]">
        {Array.from({ length: NODES }, (_, idx) => (
          <span key={idx} className={itemClass} style={itemStyle} />
        ))}
      </span>

      {/* Crisp foreground rows clipped strictly to the center band */}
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

      {/* Accessible spinbutton input overlaid on the center selection band */}
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-label={spec.ariaLabel}
        aria-valuenow={value}
        aria-valuemin={spec.min}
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
