import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useReducedMotion } from 'framer-motion'

export type TrackPoint = [number, number | null]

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

export const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
export const mix = (from: number, to: number, share: number) => from + (to - from) * share

const OPEN: [number, number] = [0.35, 0.75]
const SHUT: [number, number] = [0.49, 0.8]
const MERGE = 20

const bounce = (response: number, ratio: number): SpringConfig => ({
  stiffness: ((2 * Math.PI) / response) ** 2,
  damping: (4 * Math.PI * ratio) / response,
})
const SLIDE = bounce(0.22, 0.9)
const loosen = ([response, ratio]: [number, number], soft: number) => bounce(response, 1 - (1 - ratio) * soft)
const strengthOf = (soft: number) => (soft > 1 ? 1 + (soft - 1) * 0.3 : soft)
const easeLinear = (t: number) => t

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
  const lastPt = t.points[t.points.length - 1]!
  if (t.elapsed >= lastPt[0]) {
    t.value = (lastPt[1] ?? t.startValue) * t.strength
    t.active = false
    return false
  }
  for (let i = 0; i < t.points.length - 1; i++) {
    const [t0, v0Raw] = t.points[i]!
    const [t1, v1Raw] = t.points[i + 1]!
    if (t.elapsed <= t1) {
      const v0 = v0Raw === null ? t.startValue : v0Raw * t.strength
      const v1 = v1Raw === null ? t.startValue : v1Raw * t.strength
      t.value = mix(v0, v1, clamp01(t1 > t0 ? (t.elapsed - t0) / (t1 - t0) : 1))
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

export interface LiquidMenuLayoutArgs {
  grown: number
  dip: number
  hop: number
  fog: number
  row: number
  menuDeep: number
  btnPiece: HTMLDivElement | null
  menuPiece: HTMLDivElement | null
  list: HTMLDivElement | null
  light: HTMLSpanElement | null
}

export interface UseReactBitsMenuOptions {
  itemCount: number
  checkedIndex: number
  rowHeight: number
  padY: number
  round: number
  folded?: boolean
  dipTrack: TrackPoint[]
  duckTrack: TrackPoint[]
  hopTrack: TrackPoint[]
  fogTrack: TrackPoint[]
  hazeTrack: TrackPoint[]
  easeRadiusOpen: (t: number) => number
  onBeforeShow?: (btnPiece: HTMLDivElement | null) => void
  onChoose: (index: number) => void
  applyLayout: (args: LiquidMenuLayoutArgs) => void
}

export function useReactBitsMenu(opts: UseReactBitsMenuOptions) {
  const {
    itemCount,
    checkedIndex,
    rowHeight,
    padY,
    round,
    folded = false,
    dipTrack,
    duckTrack,
    hopTrack,
    fogTrack,
    hazeTrack,
    easeRadiusOpen,
    onBeforeShow,
    onChoose,
    applyLayout,
  } = opts

  const id = useId()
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

  const count = Math.max(itemCount, 1)
  const last = count - 1
  const deep = padY * 2 + rowHeight * count

  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [hoverIdx, setHoverIdx] = useState(-1)
  const [corner, setCorner] = useState(deep / 2)
  const [mergeVal, setMergeVal] = useState(0)

  const animRef = useRef({
    frameId: 0,
    lastTime: 0,
    grown: { value: 0, speed: 0, goal: 0, config: loosen(OPEN, 1), active: false } as SpringState,
    row: { value: 0, speed: 0, goal: 0, config: SLIDE, active: false } as SpringState,
    dip: { points: dipTrack, startValue: 0, strength: 0, elapsed: 0, value: 0, active: false } as TrackAnim,
    hop: { points: hopTrack, startValue: 0, strength: 0, elapsed: 0, value: 0, active: false } as TrackAnim,
    fog: { points: fogTrack, startValue: 0, strength: 1, elapsed: 0, value: 0, active: false } as TrackAnim,
    radius: { from: deep / 2, to: deep / 2, delay: 0, duration: 0, elapsed: 0, ease: easeLinear, value: deep / 2, active: false } as TweenAnim,
    lastCorner: deep / 2,
    lastMerge: 0,
  })

  const applyFrame = useCallback(
    (menuDeep: number) => {
      const a = animRef.current
      const v = a.grown.value
      applyLayout({
        grown: v,
        dip: a.dip.value,
        hop: a.hop.value,
        fog: a.fog.value,
        row: a.row.value,
        menuDeep,
        btnPiece: btnPieceRef.current,
        menuPiece: menuPieceRef.current,
        list: listRef.current,
        light: lightRef.current,
      })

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

      if (v <= 0 && !openedRef.current) setMounted(false)
    },
    [applyLayout],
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
        a.frameId = busy ? window.requestAnimationFrame(loop) : 0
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
      onBeforeShow?.(btnPieceRef.current)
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
        a.radius.value = round
        a.radius.active = false
        applyFrame(deep)
        return
      }
      a.grown.goal = 1
      a.grown.config = loosen(OPEN, soft)
      a.grown.active = true
      a.fog = { points: fogTrack, startValue: a.fog.value, strength: 1, elapsed: 0, value: a.fog.value, active: true }
      a.hop = { points: hopTrack, startValue: 0, strength: 0, elapsed: 0, value: 0, active: false }
      a.dip = { points: dipTrack, startValue: a.dip.value, strength: strengthOf(soft), elapsed: 0, value: a.dip.value, active: true }
      const startRadius = a.grown.value < 0.05 ? deep / 2 : a.radius.value
      a.radius = { from: startRadius, to: round, delay: 0.17, duration: 0.14, elapsed: 0, ease: easeRadiusOpen, value: startRadius, active: true }
      kickLoop(deep)
    },
    [applyFrame, checkedIndex, deep, dipTrack, easeRadiusOpen, fogTrack, folded, hopTrack, kickLoop, onBeforeShow, point, reducedMotion, round, soft],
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
        a.fog = { points: hazeTrack, startValue: a.fog.value, strength: 1, elapsed: 0, value: a.fog.value, active: true }
        a.dip = { points: duckTrack, startValue: a.dip.value, strength: strengthOf(Math.min(soft, 1)), elapsed: 0, value: a.dip.value, active: true }
        a.hop = { points: hopTrack, startValue: a.hop.value, strength: strengthOf(soft), elapsed: 0, value: a.hop.value, active: true }
        a.radius = { from: a.radius.value, to: deep / 2, delay: 0, duration: 0.2, elapsed: 0, ease: easeLinear, value: a.radius.value, active: true }
        kickLoop(deep)
      }
      if (keyed) triggerRef.current?.focus({ preventScroll: true })
    },
    [applyFrame, deep, duckTrack, hazeTrack, hopTrack, kickLoop, reducedMotion, soft],
  )

  const choose = useCallback(
    (next: number, keyed = false) => {
      hide(keyed)
      if (next >= 0) onChoose(next)
    },
    [hide, onChoose],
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
      const spot = Math.floor((y - padY) / rowHeight)
      return x < 0 || x > box.width || spot < 0 || spot > last ? -1 : spot
    },
    [deep, last, padY, rowHeight],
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
    later(
      'light',
      () => {
        if (press.current?.row && !press.current.moved) actionsRef.current.point(rowIndex)
      },
      120,
    )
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

  return {
    id,
    open,
    mounted,
    hoverIdx,
    corner,
    mergeVal,
    groupRef,
    triggerRef,
    btnPieceRef,
    menuPieceRef,
    listRef,
    lightRef,
    show,
    hide,
    choose,
    onTriggerPointerDown,
    onRowPointerDown,
    onTriggerKeyDown,
    onListKeyDown,
  }
}
