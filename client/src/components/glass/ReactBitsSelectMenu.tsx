import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { useReducedMotion } from 'framer-motion'
import { Check } from '@/icons'
import RBGlassSurface, { GlassGroup as RBGlassGroup } from '@/components/reactbits/GlassSurface'
import type { GlassMenuEntry } from './GlassMenu'

const BTN = 68
const MENU = 228
const ROW = 44
const PAD = 10
const GAP = 12
const SEED = 24
const ROUND = 28
const MERGE = 20

const OPEN: [number, number] = [0.35, 0.75]
const SHUT: [number, number] = [0.49, 0.8]

interface SpringConfig {
  stiffness: number
  damping: number
  mass?: number
}

interface SpringState {
  value: number
  speed: number
  goal: number
  config: SpringConfig
  active: boolean
}

type TrackPoint = [number, number | null]

interface TrackAnim {
  points: TrackPoint[]
  startValue: number
  strength: number
  elapsed: number
  value: number
  active: boolean
}

interface TweenAnim {
  from: number
  to: number
  delay: number
  duration: number
  elapsed: number
  ease: (t: number) => number
  value: number
  active: boolean
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const mix = (from: number, to: number, share: number) => from + (to - from) * share
const bounce = (response: number, ratio: number): SpringConfig => ({
  stiffness: ((2 * Math.PI) / response) ** 2,
  damping: (4 * Math.PI * ratio) / response,
})
const SLIDE = bounce(0.22, 0.9)
const loosen = ([response, ratio]: [number, number], soft: number) => bounce(response, 1 - (1 - ratio) * soft)
const strengthOf = (soft: number) => (soft > 1 ? 1 + (soft - 1) * 0.3 : soft)

const DIP: TrackPoint[] = [
  [0, null],
  [0.033, 7.8],
  [0.067, 28.4],
  [0.083, 39.7],
  [0.1, 48.2],
  [0.117, 51.6],
  [0.133, 50.5],
  [0.15, 46],
  [0.183, 32],
  [0.217, 18],
  [0.25, 7.7],
  [0.283, 1.7],
  [0.317, -1.1],
  [0.367, -2],
  [0.433, -1.1],
  [0.533, 0],
]

const DUCK: TrackPoint[] = [
  [0, null],
  [0.017, 15.6],
  [0.034, 33.2],
  [0.05, 45.8],
  [0.067, 50.9],
  [0.084, 50.1],
  [0.1, 45.5],
  [0.134, 32],
  [0.167, 19.6],
  [0.2, 10.9],
  [0.25, 4],
  [0.3, 1.4],
  [0.4, 0],
]

const HOP: TrackPoint[] = [
  [0, null],
  [0.034, -0.8],
  [0.067, -3.8],
  [0.1, -9.1],
  [0.117, -11.8],
  [0.134, -13.8],
  [0.167, -15.3],
  [0.2, -14.4],
  [0.234, -12],
  [0.267, -9.1],
  [0.3, -6.4],
  [0.35, -3.2],
  [0.4, -1.2],
  [0.45, -0.2],
  [0.55, 0],
]

const FOG: TrackPoint[] = [
  [0, null],
  [0.03, 1.05],
  [0.06, 1.8],
  [0.09, 2.8],
  [0.12, 2.9],
  [0.16, 2.1],
  [0.21, 1],
  [0.29, 0.1],
  [0.32, 0],
]

const HAZE: TrackPoint[] = [
  [0, null],
  [0.02, 1.05],
  [0.05, 2.4],
  [0.08, 2.6],
  [0.11, 2],
  [0.15, 1.3],
  [0.2, 0.5],
  [0.27, 0],
]

const seedOf = (grown: number) => SEED * clamp01(grown / 0.15)

const mistOf = (shown: number, fogVal: number, scale: number) => {
  const size = Math.hypot((1 - shown) * 4, fogVal / Math.max(scale, 0.2))
  return size < 0.05 || shown < 0.005 ? 'none' : `blur(${size.toFixed(2)}px)`
}

const easeLinear = (t: number) => t
const easeRadiusOpen = (t: number) => {
  // Smooth approximation of cubic-bezier(0.3, 0, 0.4, 1)
  const u = 1 - t
  return 3 * u * t * t + t * t * t
}

const settle = ({ stiffness, damping, mass = 1 }: SpringConfig, gap: number, speed: number, time: number) => {
  const pull = stiffness / mass
  const drag = damping / mass / 2
  const fade = Math.exp(-drag * time)
  const swingVal = pull - drag * drag
  const rate = Math.sqrt(Math.abs(swingVal))
  const [even, odd] =
    rate < 1e-4
      ? [1, time]
      : swingVal > 0
        ? [Math.cos(rate * time), Math.sin(rate * time) / rate]
        : [Math.cosh(rate * time), Math.sinh(rate * time) / rate]
  return {
    gap: fade * (gap * even + (speed + drag * gap) * odd),
    speed: fade * (speed * even - (pull * gap + drag * speed) * odd),
  }
}

const stepSpring = (s: SpringState, dt: number): boolean => {
  if (!s.active) return false
  const next = settle(s.config, s.value - s.goal, s.speed, dt)
  const rests = Math.abs(next.gap) < 0.0005 && Math.abs(next.speed) < 0.005
  s.value = rests ? s.goal : s.goal + next.gap
  s.speed = rests ? 0 : next.speed
  s.active = !rests
  return s.active
}

const stepTrack = (t: TrackAnim, dt: number): boolean => {
  if (!t.active) return false
  t.elapsed += dt
  const end = t.points[t.points.length - 1]![0]
  if (t.elapsed >= end) {
    const endVal = t.points[t.points.length - 1]![1]
    t.value = endVal === null ? t.startValue : endVal * t.strength
    t.active = false
    return false
  }
  for (let i = 0; i < t.points.length - 1; i++) {
    const [t0, v0Raw] = t.points[i]!
    const [t1, v1Raw] = t.points[i + 1]!
    if (t.elapsed <= t1) {
      const v0 = v0Raw === null ? t.startValue : v0Raw * t.strength
      const v1 = v1Raw === null ? t.startValue : v1Raw * t.strength
      const frac = t1 > t0 ? (t.elapsed - t0) / (t1 - t0) : 1
      t.value = mix(v0, v1, clamp01(frac))
      return true
    }
  }
  t.active = false
  return false
}

const stepTween = (tw: TweenAnim, dt: number): boolean => {
  if (!tw.active) return false
  tw.elapsed += dt
  if (tw.elapsed < tw.delay) return true
  const raw = tw.duration > 0 ? (tw.elapsed - tw.delay) / tw.duration : 1
  if (raw >= 1) {
    tw.value = tw.to
    tw.active = false
    return false
  }
  tw.value = mix(tw.from, tw.to, tw.ease(clamp01(raw)))
  return true
}

export interface ReactBitsSelectMenuProps {
  items: GlassMenuEntry[]
  icon: ReactNode
  active: boolean
  folded: boolean
  tintOpacity: number
  dataTheme?: 'light' | 'dark'
  backdropRef: RefObject<HTMLElement | null>
  'aria-label': string
}

export function ReactBitsSelectMenu({
  items,
  icon,
  active,
  folded,
  tintOpacity,
  dataTheme,
  backdropRef,
  'aria-label': ariaLabel,
}: ReactBitsSelectMenuProps) {
  const id = useId()
  const reducedMotion = Boolean(useReducedMotion())
  const soft = reducedMotion ? 0 : 0.9

  const groupRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const btnPieceRef = useRef<HTMLDivElement>(null)
  const btnIconRef = useRef<HTMLSpanElement>(null)
  const menuPieceRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const lightRef = useRef<HTMLSpanElement>(null)

  const timers = useRef<Record<string, number>>({})
  const press = useRef<{ id: number; x: number; y: number; moved: boolean; row?: boolean; rowIndex?: number } | null>(null)
  const openedRef = useRef(false)

  const count = Math.max(items.length, 1)
  const last = count - 1
  const deep = PAD * 2 + ROW * count
  const checkedIndex = items.findIndex((item) => item.checked)

  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [hoverIdx, setHoverIdx] = useState(-1)
  const [corner, setCorner] = useState(deep / 2)
  const [mergeVal, setMergeVal] = useState(0)

  const animRef = useRef<{
    frameId: number
    lastTime: number
    grown: SpringState
    row: SpringState
    dip: TrackAnim
    hop: TrackAnim
    fog: TrackAnim
    radius: TweenAnim
    lastCorner: number
    lastMerge: number
  }>({
    frameId: 0,
    lastTime: 0,
    grown: { value: 0, speed: 0, goal: 0, config: loosen(OPEN, 1), active: false },
    row: { value: 0, speed: 0, goal: 0, config: SLIDE, active: false },
    dip: { points: DIP, startValue: 0, strength: 0, elapsed: 0, value: 0, active: false },
    hop: { points: HOP, startValue: 0, strength: 0, elapsed: 0, value: 0, active: false },
    fog: { points: FOG, startValue: 0, strength: 1, elapsed: 0, value: 0, active: false },
    radius: { from: deep / 2, to: deep / 2, delay: 0, duration: 0, elapsed: 0, ease: easeLinear, value: deep / 2, active: false },
    lastCorner: deep / 2,
    lastMerge: 0,
  })

  const applyFrame = useCallback(
    (menuDeep: number) => {
      const a = animRef.current
      const v = a.grown.value

      const by = -a.hop.value * 0.35
      if (btnPieceRef.current) {
        btnPieceRef.current.style.transform = `translate3d(0px, ${by.toFixed(2)}px, 0)`
        btnPieceRef.current.style.width = `${BTN}px`
        btnPieceRef.current.style.height = `${BTN}px`
      }

      if (btnIconRef.current) {
        btnIconRef.current.style.transform = ''
        btnIconRef.current.style.opacity = '1'
        btnIconRef.current.style.filter = 'none'
      }

      const mw = Math.max(mix(seedOf(v), MENU, v), 1)
      const mh = Math.max(mix(seedOf(v), menuDeep, v), 1)
      const mx = mix(BTN / 2, BTN - MENU / 2, v) - mw / 2
      const my = mix(16, -GAP - menuDeep / 2, v) - a.dip.value * 0.45 - mh / 2

      if (menuPieceRef.current) {
        menuPieceRef.current.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0)`
        menuPieceRef.current.style.width = `${mw.toFixed(2)}px`
        menuPieceRef.current.style.height = `${mh.toFixed(2)}px`
      }

      const mShown = clamp01(v) ** 1.6
      const mScale = mw / MENU
      if (listRef.current) {
        listRef.current.style.transform = `scale(${mScale.toFixed(4)})`
        listRef.current.style.opacity = mShown.toFixed(3)
        listRef.current.style.filter = mistOf(mShown, a.fog.value, mScale)
      }

      if (lightRef.current) {
        lightRef.current.style.transform = `translate3d(0, ${(a.row.value * ROW).toFixed(2)}px, 0)`
      }

      const nextCorner = Math.round(a.radius.value * 2) / 2
      if (nextCorner !== a.lastCorner) {
        a.lastCorner = nextCorner
        setCorner(nextCorner)
      }

      const nextMerge = Math.round(MERGE * clamp01(Math.min(v / 0.18, (0.85 - v) / 0.25)) * 10) / 10
      if (nextMerge !== a.lastMerge) {
        a.lastMerge = nextMerge
        setMergeVal(nextMerge)
      }

      if (v <= 0 && !openedRef.current) {
        setMounted(false)
      }
    },
    [],
  )

  const kickLoop = useCallback(
    (menuDeep: number) => {
      const a = animRef.current
      if (a.frameId) return
      a.lastTime = 0
      const loop = (now: number) => {
        const dt = a.lastTime ? Math.min(0.05, (now - a.lastTime) / 1000) : 1 / 60
        a.lastTime = now
        const busy =
          Number(stepSpring(a.grown, dt)) +
          Number(stepSpring(a.row, dt)) +
          Number(stepTrack(a.dip, dt)) +
          Number(stepTrack(a.hop, dt)) +
          Number(stepTrack(a.fog, dt)) +
          Number(stepTween(a.radius, dt)) >
          0
        applyFrame(menuDeep)
        if (busy) {
          a.frameId = window.requestAnimationFrame(loop)
        } else {
          a.frameId = 0
        }
      }
      a.frameId = window.requestAnimationFrame(loop)
    },
    [applyFrame],
  )

  useEffect(() => {
    applyFrame(deep)
  }, [applyFrame, deep, mounted])

  useEffect(() => {
    const a = animRef.current
    const pending = timers.current
    return () => {
      if (a.frameId) window.cancelAnimationFrame(a.frameId)
      Object.values(pending).forEach((t) => window.clearTimeout(t))
    }
  }, [])

  const later = useCallback((name: string, run: () => void, wait: number) => {
    window.clearTimeout(timers.current[name])
    timers.current[name] = window.setTimeout(run, wait)
  }, [])

  const point = useCallback(
    (next: number) => {
      setHoverIdx((prev) => {
        if (next === prev) return prev
        const a = animRef.current
        if (prev < 0 && next >= 0) {
          a.row.value = next
          a.row.goal = next
          a.row.speed = 0
          a.row.active = false
          applyFrame(deep)
        } else if (next >= 0) {
          a.row.goal = next
          a.row.config = SLIDE
          a.row.active = true
          kickLoop(deep)
        }
        return next
      })
    },
    [applyFrame, deep, kickLoop],
  )

  const show = useCallback(
    (keyed = false) => {
      if (folded) return
      window.clearTimeout(timers.current.open)
      setMounted(true)
      setOpen(true)
      setHoverIdx(-1)
      if (keyed) point(checkedIndex >= 0 ? checkedIndex : 0)
      openedRef.current = true
      const a = animRef.current
      if (reducedMotion) {
        a.grown = { value: 1, speed: 0, goal: 1, config: loosen(OPEN, 0), active: false }
        a.dip.value = 0
        a.dip.active = false
        a.hop.value = 0
        a.hop.active = false
        a.fog.value = 0
        a.fog.active = false
        a.radius.value = ROUND
        a.radius.active = false
        applyFrame(deep)
        return
      }
      a.grown.goal = 1
      a.grown.config = loosen(OPEN, soft)
      a.grown.active = true
      a.fog = { points: FOG, startValue: a.fog.value, strength: 1, elapsed: 0, value: a.fog.value, active: true }
      a.hop = { points: HOP, startValue: 0, strength: 0, elapsed: 0, value: 0, active: false }
      a.dip = {
        points: DIP,
        startValue: a.dip.value,
        strength: strengthOf(soft),
        elapsed: 0,
        value: a.dip.value,
        active: true,
      }
      const startRadius = a.grown.value < 0.05 ? deep / 2 : a.radius.value
      a.radius = {
        from: startRadius,
        to: ROUND,
        delay: 0.17,
        duration: 0.14,
        elapsed: 0,
        ease: easeRadiusOpen,
        value: startRadius,
        active: true,
      }
      kickLoop(deep)
    },
    [applyFrame, checkedIndex, deep, folded, kickLoop, point, reducedMotion, soft],
  )

  const hide = useCallback(
    (keyed = false) => {
      window.clearTimeout(timers.current.open)
      window.clearTimeout(timers.current.light)
      press.current = null
      setOpen(false)
      setHoverIdx(-1)
      openedRef.current = false
      const a = animRef.current
      if (reducedMotion) {
        a.grown = { value: 0, speed: 0, goal: 0, config: loosen(SHUT, 0), active: false }
        a.dip.value = 0
        a.dip.active = false
        a.hop.value = 0
        a.hop.active = false
        a.fog.value = 0
        a.fog.active = false
        a.radius.value = deep / 2
        a.radius.active = false
        applyFrame(deep)
        setMounted(false)
      } else {
        a.grown.goal = 0
        a.grown.config = loosen(SHUT, soft)
        a.grown.active = true
        a.fog = { points: HAZE, startValue: a.fog.value, strength: 1, elapsed: 0, value: a.fog.value, active: true }
        a.dip = {
          points: DUCK,
          startValue: a.dip.value,
          strength: strengthOf(Math.min(soft, 1)),
          elapsed: 0,
          value: a.dip.value,
          active: true,
        }
        a.hop = {
          points: HOP,
          startValue: a.hop.value,
          strength: strengthOf(soft),
          elapsed: 0,
          value: a.hop.value,
          active: true,
        }
        a.radius = {
          from: a.radius.value,
          to: deep / 2,
          delay: 0,
          duration: 0.2,
          elapsed: 0,
          ease: easeLinear,
          value: a.radius.value,
          active: true,
        }
        kickLoop(deep)
      }
      if (keyed) triggerRef.current?.focus({ preventScroll: true })
    },
    [applyFrame, deep, kickLoop, reducedMotion, soft],
  )

  const choose = useCallback(
    (next: number, keyed = false) => {
      const entry = next >= 0 ? items[next] : undefined
      hide(keyed)
      if (entry && !entry.disabled) entry.onSelect?.()
    },
    [hide, items],
  )

  useEffect(() => {
    if (folded && openedRef.current) {
      const idRaf = window.requestAnimationFrame(() => hide(false))
      return () => window.cancelAnimationFrame(idRaf)
    }
    return undefined
  }, [folded, hide])

  useEffect(() => {
    if (open) listRef.current?.focus({ preventScroll: true })
  }, [open])

  const rowAt = useCallback(
    (event: PointerEvent | ReactPointerEvent) => {
      const list = listRef.current
      if (!list) return -1
      const box = list.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) return -1
      const scaleY = box.height / deep
      const x = event.clientX - box.left
      const y = (event.clientY - box.top) / Math.max(scaleY, 0.2)
      const spot = Math.floor((y - PAD) / ROW)
      return x < 0 || x > box.width || spot < 0 || spot > last ? -1 : spot
    },
    [deep, last],
  )

  const actionsRef = useRef({ rowAt, point, choose, hide, show, open })
  useEffect(() => {
    actionsRef.current = { rowAt, point, choose, hide, show, open }
  }, [rowAt, point, choose, hide, show, open])

  useEffect(() => {
    const ends = new AbortController()
    const on = <K extends keyof WindowEventMap>(
      name: K,
      run: (event: WindowEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => window.addEventListener(name, run, { signal: ends.signal, ...options })

    on(
      'pointerdown',
      ({ target }) => {
        if (actionsRef.current.open && target instanceof Node && !groupRef.current?.contains(target)) {
          actionsRef.current.hide(false)
        }
      },
      { capture: true },
    )
    on('pointermove', (event) => {
      const held = press.current
      if (!actionsRef.current.open) return
      if (!held || held.id !== event.pointerId) {
        if (event.pointerType === 'mouse' && !held) actionsRef.current.point(actionsRef.current.rowAt(event))
        return
      }
      if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10) held.moved = true
      if (held.moved) actionsRef.current.point(actionsRef.current.rowAt(event))
    })
    on('pointerup', (event) => {
      const held = press.current
      if (held?.id !== event.pointerId) return
      press.current = null
      if (!actionsRef.current.open) {
        if (!held.row && !held.moved) actionsRef.current.show(false)
        return
      }
      if (held.row && !held.moved && held.rowIndex !== undefined) {
        actionsRef.current.choose(held.rowIndex, false)
        return
      }
      const next = actionsRef.current.rowAt(event)
      if (held.row || held.moved) {
        if (next >= 0) actionsRef.current.choose(next, false)
        else if (held.moved) actionsRef.current.point(-1)
      }
    })
    on('pointercancel', (event) => {
      if (press.current?.id !== event.pointerId) return
      press.current = null
      window.clearTimeout(timers.current.open)
      actionsRef.current.point(-1)
    })
    return () => ends.abort()
  }, [])

  const onTriggerPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button || folded) return
    if (open) {
      hide(false)
      return
    }
    press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
    later('open', () => show(false), 110)
  }

  const onRowPointerDown = (event: ReactPointerEvent<HTMLDivElement>, rowIndex: number) => {
    if (event.button || !open) return
    press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, row: true, rowIndex }
    later('light', () => {
      if (press.current?.row && !press.current.moved) actionsRef.current.point(rowIndex)
    }, 120)
  }

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    if (!event.repeat && !open) show(true)
  }

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { key } = event
    if (key === 'Tab') {
      hide(false)
      return
    }
    const base = hoverIdx < 0 ? (checkedIndex >= 0 ? checkedIndex : 0) : hoverIdx
    const spotMap: Record<string, number> = {
      ArrowDown: Math.min(base + (hoverIdx < 0 ? 0 : 1), last),
      ArrowUp: Math.max(base - (hoverIdx < 0 ? 0 : 1), 0),
      Home: 0,
      End: last,
    }
    if (key in spotMap) {
      point(spotMap[key]!)
    } else if (key === 'Enter' || key === ' ') {
      if (hoverIdx >= 0) choose(hoverIdx, true)
      else hide(true)
    } else if (key === 'Escape') {
      hide(true)
    } else {
      return
    }
    event.stopPropagation()
    event.preventDefault()
  }

  const surfaceProps = {
    tint: 'auto' as const,
    tintOpacity,
    adaptive: false,
    interactive: !folded,
    elasticity: 0.9,
    width: '100%' as const,
    height: '100%' as const,
  }

  return (
    <RBGlassGroup
      ref={groupRef}
      className={`la-pluma-tabbar-more-anchor la-pluma-rb-select${active ? ' is-active' : ''}${mounted ? ' is-mounted' : ''}`}
      data-theme={dataTheme}
      backdrop={backdropRef}
      merge={mergeVal}
      refraction={0.9}
      depth={18}
      dispersion={0}
      frost={18}
      saturation={1.18}
      brightness={1}
      shine={1.08}
      shadow={0.55}
    >
      <div ref={btnPieceRef} className="la-pluma-rb-select-piece" style={{ width: BTN, height: BTN }}>
        <RBGlassSurface {...surfaceProps} borderRadius={BTN / 2} intro={false}>
          <button
            ref={triggerRef}
            type="button"
            className="lg-button la-pluma-rb-select-trigger"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={ariaLabel}
            tabIndex={0}
            onPointerDown={onTriggerPointerDown}
            onKeyDown={onTriggerKeyDown}
            onClick={({ detail }) => {
              if (!detail) {
                if (open) hide(true)
                else show(true)
              }
            }}
          >
            <span ref={btnIconRef} className="la-pluma-rb-select-icon">
              {icon}
            </span>
          </button>
        </RBGlassSurface>
      </div>

      {mounted && (
        <div
          ref={menuPieceRef}
          className="la-pluma-rb-select-piece la-pluma-rb-select-menu-piece"
          inert={open ? undefined : true}
        >
          <RBGlassSurface {...surfaceProps} borderRadius={corner} intro={false}>
            <div className="la-pluma-rb-select-clip">
              <div
                ref={listRef}
                id={id}
                className="la-pluma-rb-select-list"
                role="menu"
                aria-label={ariaLabel}
                aria-activedescendant={hoverIdx < 0 ? undefined : `${id}-${hoverIdx}`}
                tabIndex={-1}
                onKeyDown={onListKeyDown}
              >
                <span
                  ref={lightRef}
                  className="la-pluma-rb-select-light"
                  data-on={hoverIdx >= 0 ? 'true' : undefined}
                />
                {items.map((item, i) => {
                  const isRadio = typeof item.checked === 'boolean'
                  return (
                    <div
                      key={typeof item.label === 'string' ? item.label : i}
                      id={`${id}-${i}`}
                      className="la-pluma-rb-select-row"
                      role={isRadio ? 'menuitemradio' : 'menuitem'}
                      aria-checked={isRadio ? item.checked : undefined}
                      aria-disabled={item.disabled || undefined}
                      onPointerDown={(event) => onRowPointerDown(event, i)}
                      onClick={({ detail }) => {
                        if (open) choose(i, detail === 0)
                      }}
                    >
                      <span className="la-pluma-rb-select-row-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="la-pluma-rb-select-row-label">{item.label}</span>
                      {item.checked && (
                        <span className="la-pluma-rb-select-row-check" aria-hidden="true">
                          <Check className="h-4 w-4" strokeWidth={2.2} />
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </RBGlassSurface>
        </div>
      )}
    </RBGlassGroup>
  )
}

export default ReactBitsSelectMenu
