import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { useReducedMotion } from 'framer-motion'
import { Check } from '@/icons'
import { cn } from '@/lib/utils'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import RBGlassSurface, { GlassGroup as RBGlassGroup } from '@/components/reactbits/GlassSurface'
import './glass-controls.css'

const MENU_W = 220
const ROW_H = 34
const PAD_Y = 6
const GAP = 8
const SEED = 20
const ROUND = 20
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
  [0.033, 6.2],
  [0.067, 22.0],
  [0.083, 30.8],
  [0.1, 36.5],
  [0.117, 38.4],
  [0.133, 37.2],
  [0.15, 33.4],
  [0.183, 23.0],
  [0.217, 12.6],
  [0.25, 5.4],
  [0.283, 1.2],
  [0.317, -0.8],
  [0.367, -1.4],
  [0.433, -0.7],
  [0.533, 0],
]

const DUCK: TrackPoint[] = [
  [0, null],
  [0.017, 11.4],
  [0.034, 24.0],
  [0.05, 33.2],
  [0.067, 36.8],
  [0.084, 36.0],
  [0.1, 32.5],
  [0.134, 22.8],
  [0.167, 13.8],
  [0.2, 7.6],
  [0.25, 2.8],
  [0.3, 1.0],
  [0.4, 0],
]

const HOP: TrackPoint[] = [
  [0, null],
  [0.025, 3],
  [0.075, 5.5],
  [0.13, 3.6],
  [0.19, 1.4],
  [0.26, 0.4],
  [0.33, 0.1],
  [0.43, 0],
]

const FOG: TrackPoint[] = [
  [0, null],
  [0.025, 2],
  [0.13, 0],
]

const HAZE: TrackPoint[] = [
  [0, null],
  [0.06, 2],
  [0.26, 0],
]

const easeLinear = (t: number) => t
const easeRadiusOpen = (t: number) => {
  const s = 1 - t
  return 3 * s * s * t * 0.25 + 3 * s * t * t * 0.8 + t * t * t
}

const seedOf = (value: number) => SEED * (1 + clamp01(1 - value * 6))
const mistOf = (shown: number, fog: number, scale: number) => {
  const blur = Math.min(((1 - shown) * 18 + fog) / Math.max(scale, 0.35), 24)
  return blur > 0.08 ? `blur(${blur.toFixed(2)}px)` : 'none'
}

const stepSpring = (s: SpringState, dt: number): boolean => {
  if (!s.active) return false
  const substeps = 4
  const h = dt / substeps
  const m = s.config.mass ?? 1
  for (let i = 0; i < substeps; i++) {
    const f = -s.config.stiffness * (s.value - s.goal) - s.config.damping * s.speed
    s.speed += (f / m) * h
    s.value += s.speed * h
  }
  if (Math.abs(s.value - s.goal) < 0.0005 && Math.abs(s.speed) < 0.002) {
    s.value = s.goal
    s.speed = 0
    s.active = false
    return false
  }
  return true
}

const stepTrack = (t: TrackAnim, dt: number): boolean => {
  if (!t.active) return false
  t.elapsed += dt
  const last = t.points[t.points.length - 1]!
  if (t.elapsed >= last[0]) {
    t.value = (last[1] ?? t.startValue) * t.strength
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

export interface ReactBitsSelectOption {
  key: string
  label: string
  subtitle?: string
  icon?: ReactNode
  checked?: boolean
  role?: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'
  disabled?: boolean
  separatorBefore?: boolean
  onSelect: () => void
}

export interface ReactBitsGlassSelectProps {
  items: ReactBitsSelectOption[]
  triggerContent: ReactNode
  'aria-label': string
  menuLabel?: string
  title?: string
  menuWidth?: number
  className?: string
  triggerClassName?: string
}

export function ReactBitsGlassSelect({
  items,
  triggerContent,
  'aria-label': ariaLabel,
  menuLabel,
  title,
  menuWidth = MENU_W,
  className,
  triggerClassName,
}: ReactBitsGlassSelectProps) {
  const id = useId()
  const resolvedTheme = useResolvedTheme()
  const isDark = resolvedTheme === 'dark'
  const reducedMotion = Boolean(useReducedMotion())
  const soft = reducedMotion ? 0 : 0.9

  const groupRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const btnPieceRef = useRef<HTMLDivElement>(null)
  const menuPieceRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const lightRef = useRef<HTMLSpanElement>(null)

  const timers = useRef<Record<string, number>>({})
  const press = useRef<{ id: number; x: number; y: number; moved: boolean; row?: boolean; rowIndex?: number } | null>(null)
  const openedRef = useRef(false)
  const btnSizeRef = useRef({ w: 72, h: 28 })

  const count = Math.max(items.length, 1)
  const last = count - 1
  const deep = PAD_Y * 2 + ROW_H * count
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

  const measureTrigger = useCallback(() => {
    const node = btnPieceRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      btnSizeRef.current = { w: rect.width, h: rect.height }
    }
  }, [])

  useLayoutEffect(() => {
    measureTrigger()
  }, [measureTrigger, triggerContent])

  const applyFrame = useCallback(
    (menuDeep: number) => {
      const a = animRef.current
      const v = a.grown.value
      const { w: btnW, h: btnH } = btnSizeRef.current

      const by = a.hop.value * 0.25
      if (btnPieceRef.current) {
        btnPieceRef.current.style.transform = `translate3d(0px, ${by.toFixed(2)}px, 0)`
      }

      const mw = Math.max(mix(seedOf(v), menuWidth, v), 1)
      const mh = Math.max(mix(seedOf(v), menuDeep, v), 1)
      // Right-aligned below the trigger pill, morphing down out of its center with liquid merge=20.
      const mx = mix(btnW / 2, btnW - menuWidth / 2, v) - mw / 2
      const my = mix(btnH * 0.65, btnH + GAP + menuDeep / 2, v) + a.dip.value * 0.35 - mh / 2

      if (menuPieceRef.current) {
        menuPieceRef.current.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0)`
        menuPieceRef.current.style.width = `${mw.toFixed(2)}px`
        menuPieceRef.current.style.height = `${mh.toFixed(2)}px`
      }

      const mShown = clamp01(v) ** 1.6
      const mScale = mw / menuWidth
      if (listRef.current) {
        listRef.current.style.transform = `scale(${mScale.toFixed(4)})`
        listRef.current.style.opacity = mShown.toFixed(3)
        listRef.current.style.filter = mistOf(mShown, a.fog.value, mScale)
      }

      if (lightRef.current) {
        lightRef.current.style.transform = `translate3d(0, ${(a.row.value * ROW_H).toFixed(2)}px, 0)`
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
    [menuWidth],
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
      measureTrigger()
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
    [applyFrame, checkedIndex, deep, kickLoop, measureTrigger, point, reducedMotion, soft],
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
      if (entry && !entry.disabled) entry.onSelect()
    },
    [hide, items],
  )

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
      const spot = Math.floor((y - PAD_Y) / ROW_H)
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
    if (event.button) return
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

  const triggerSurfaceProps = {
    tint: 'auto' as const,
    tintOpacity: isDark ? 0.42 : 0.52,
    adaptive: false,
    interactive: true,
    elasticity: 0.9,
    width: 'auto' as const,
    height: 'auto' as const,
  }

  const menuSurfaceProps = {
    tint: 'auto' as const,
    tintOpacity: isDark ? 0.62 : 0.72,
    adaptive: false,
    interactive: false,
    elasticity: 0.9,
    width: '100%' as const,
    height: '100%' as const,
  }

  return (
    <RBGlassGroup
      ref={groupRef}
      className={cn('lg-rb-select-group', mounted && 'is-mounted', className)}
      merge={mergeVal}
      refraction={0.9}
      depth={16}
      dispersion={0}
      frost={16}
      saturation={1.18}
      brightness={1}
      shine={1.08}
      shadow={0.5}
    >
      <div ref={btnPieceRef} className="lg-rb-select-trigger-piece">
        <RBGlassSurface {...triggerSurfaceProps} borderRadius={25} intro={false}>
          <button
            ref={triggerRef}
            type="button"
            className={cn('lg-rb-select-trigger', triggerClassName)}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={ariaLabel}
            title={title}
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
            {triggerContent}
          </button>
        </RBGlassSurface>
      </div>

      {mounted && (
        <div
          ref={menuPieceRef}
          className="lg-rb-select-menu-piece"
          inert={open ? undefined : true}
        >
          <RBGlassSurface {...menuSurfaceProps} borderRadius={corner} intro={false}>
            <div className="lg-rb-select-clip">
              <div
                ref={listRef}
                id={id}
                className="lg-rb-select-list"
                style={{ width: menuWidth }}
                role="menu"
                aria-label={menuLabel ?? ariaLabel}
                aria-activedescendant={hoverIdx < 0 ? undefined : `${id}-${hoverIdx}`}
                tabIndex={-1}
                onKeyDown={onListKeyDown}
              >
                <span
                  ref={lightRef}
                  className="lg-rb-select-light"
                  data-on={hoverIdx >= 0 ? 'true' : undefined}
                />
                {items.map((item, i) => {
                  const role = item.role ?? (typeof item.checked === 'boolean' ? 'menuitemradio' : 'menuitem')
                  const isCheckable = role === 'menuitemradio' || role === 'menuitemcheckbox'
                  return (
                    <div
                      key={item.key}
                      id={`${id}-${i}`}
                      className={cn('lg-rb-select-row', item.separatorBefore && 'has-separator')}
                      role={role}
                      aria-checked={isCheckable ? Boolean(item.checked) : undefined}
                      aria-disabled={item.disabled || undefined}
                      onPointerDown={(event) => onRowPointerDown(event, i)}
                      onClick={({ detail }) => {
                        if (open) choose(i, detail === 0)
                      }}
                    >
                      {item.icon ? (
                        <span className="lg-rb-select-row-icon" aria-hidden="true">
                          {item.icon}
                        </span>
                      ) : null}
                      <span className="lg-rb-select-row-copy">
                        <span className="lg-rb-select-row-label">{item.label}</span>
                        {item.subtitle ? (
                          <span className="lg-rb-select-row-sub">{item.subtitle}</span>
                        ) : null}
                      </span>
                      {item.checked ? (
                        <span className="lg-rb-select-row-check" aria-hidden="true">
                          <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                        </span>
                      ) : null}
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

export default ReactBitsGlassSelect
