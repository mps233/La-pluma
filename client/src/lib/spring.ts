export interface SpringConfig { stiffness: number; damping: number; mass?: number }

export interface MotionSpringPreset {
  readonly type: 'spring'
  readonly stiffness: number
  readonly damping: number
  readonly mass: number
  readonly restDelta?: number
  readonly restSpeed?: number
}

export interface ReducedMotionTransition {
  readonly duration: number
}

export type SpringTransition = MotionSpringPreset | ReducedMotionTransition

/**
 * Shared spring physics presets for La Pluma.
 * Compatible with Framer Motion `transition` props and convertible to `createSpring`.
 * All presets are physically damped (interruptible, velocity-preserving).
 */
export const SPRING_SHELL: MotionSpringPreset = {
  type: 'spring',
  stiffness: 380,
  damping: 34,
  mass: 0.9,
}

export const SPRING_REFLOW: MotionSpringPreset = {
  type: 'spring',
  stiffness: 320,
  damping: 30,
  mass: 0.85,
}

export const SPRING_PRESENCE: MotionSpringPreset = {
  type: 'spring',
  stiffness: 420,
  damping: 32,
  mass: 0.75,
}

export const SPRING_SNAPPY: MotionSpringPreset = {
  type: 'spring',
  stiffness: 500,
  damping: 36,
  mass: 0.7,
}

export const SPRING_COLLAPSE: MotionSpringPreset = {
  type: 'spring',
  stiffness: 360,
  damping: 32,
  mass: 0.8,
}

export const SPRING_REDUCED: ReducedMotionTransition = {
  duration: 0.01,
}

export const SPRING_PRESETS = {
  shell: SPRING_SHELL,
  reflow: SPRING_REFLOW,
  presence: SPRING_PRESENCE,
  snappy: SPRING_SNAPPY,
  collapse: SPRING_COLLAPSE,
} as const

export type SpringPresetName = keyof typeof SPRING_PRESETS

export function resolveSpringTransition(
  preset: SpringPresetName | MotionSpringPreset = 'reflow',
  reducedMotion = false,
): SpringTransition {
  if (reducedMotion) return SPRING_REDUCED
  return typeof preset === 'string' ? SPRING_PRESETS[preset] : preset
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface Spring {
  readonly value: number
  readonly velocity: number
  readonly target: number
  readonly active: boolean
  set: (target: number, instant?: boolean) => void
  /** Offset current position without discarding velocity (ideal for interruptible FLIP). */
  shift: (delta: number) => void
  /** Reset position immediately, optionally preserving current velocity. */
  jump: (value: number, preserveVelocity?: boolean) => void
  tune: (next: SpringConfig) => void
  impulse: (velocity: number) => void
  stop: () => void
}

type Internal = {
  value: number
  target: number
  velocity: number
  k: number
  c: number
  onUpdate: (v: number, vel: number) => void
}

const activeSprings = new Set<Internal>()
let frame = 0
let last = 0

function normalizeConfig(config: SpringConfig): { k: number; c: number } {
  const mass = config.mass && config.mass > 0 ? config.mass : 1
  return { k: config.stiffness / mass, c: config.damping / mass }
}

function step(s: Internal, dt: number) {
  const x = s.value - s.target
  const v = s.velocity
  const half = s.c / 2
  const disc = half * half - s.k
  if (Math.abs(disc) < 1e-6) {
    const decay = Math.exp(-half * dt)
    const b = v + half * x
    s.value = s.target + decay * (x + b * dt)
    s.velocity = decay * (v - half * b * dt)
  } else if (disc > 0) {
    const r = Math.sqrt(disc)
    const r1 = -half + r
    const r2 = -half - r
    const a = (v - r2 * x) / (r1 - r2)
    const b = x - a
    const e1 = Math.exp(r1 * dt)
    const e2 = Math.exp(r2 * dt)
    s.value = s.target + a * e1 + b * e2
    s.velocity = a * r1 * e1 + b * r2 * e2
  } else {
    const w = Math.sqrt(-disc)
    const decay = Math.exp(-half * dt)
    const cos = Math.cos(w * dt)
    const sin = Math.sin(w * dt)
    s.value = s.target + decay * (x * cos + ((v + half * x) / w) * sin)
    s.velocity = decay * (v * cos - ((half * v + s.k * x) / w) * sin)
  }
}

let inLoop = false

function loop(time: number) {
  if (inLoop) return
  inLoop = true
  try {
    frame = 0
    const dt = time > last ? Math.min(0.064, (time - last) / 1000) : 1 / 60
    last = time
    for (const s of [...activeSprings]) {
      step(s, dt)
      if (Math.abs(s.value - s.target) < 1e-4 && Math.abs(s.velocity) < 1e-3) {
        s.value = s.target
        s.velocity = 0
        activeSprings.delete(s)
      }
      s.onUpdate(s.value, s.velocity)
    }
    if (activeSprings.size && !frame) frame = requestAnimationFrame(loop)
  } finally {
    inLoop = false
  }
}

const wake = () => {
  if (!frame) {
    last = performance.now()
    frame = requestAnimationFrame(loop)
  }
}

export function createSpring(
  initial: number,
  config: SpringConfig,
  onUpdate: (v: number, vel: number) => void,
): Spring {
  const { k, c } = normalizeConfig(config)
  const s: Internal = { value: initial, target: initial, velocity: 0, k, c, onUpdate }
  return {
    get value() { return s.value },
    get velocity() { return s.velocity },
    get target() { return s.target },
    get active() { return activeSprings.has(s) },
    set(target, instant = false) {
      s.target = target
      if (instant || prefersReducedMotion() || (typeof document !== 'undefined' && document.hidden)) {
        s.value = target
        s.velocity = 0
        activeSprings.delete(s)
        onUpdate(s.value, 0)
        return
      }
      activeSprings.add(s)
      wake()
    },
    shift(delta) {
      if (delta === 0) return
      s.value += delta
      if (prefersReducedMotion() || (typeof document !== 'undefined' && document.hidden)) {
        s.value = s.target
        s.velocity = 0
        activeSprings.delete(s)
        onUpdate(s.value, 0)
        return
      }
      onUpdate(s.value, s.velocity)
      activeSprings.add(s)
      wake()
    },
    jump(value, preserveVelocity = false) {
      s.value = value
      if (!preserveVelocity) s.velocity = 0
      onUpdate(s.value, s.velocity)
    },
    tune(next) {
      const normalized = normalizeConfig(next)
      s.k = normalized.k
      s.c = normalized.c
    },
    impulse(vel) {
      if (prefersReducedMotion()) return
      s.velocity += vel
      activeSprings.add(s)
      wake()
    },
    stop() {
      activeSprings.delete(s)
    },
  }
}

export function springFrom(response: number, dampingFraction: number): SpringConfig {
  const w = (2 * Math.PI) / response
  return { stiffness: w * w, damping: 2 * dampingFraction * w }
}

// ============================================================================
// Singleton Window Live-Resize Controller
// ============================================================================

const DEFAULT_RESIZE_SETTLE_MS = 140
const resizeListeners = new Set<() => void>()
let resizeListening = false
let resizing = false
let resizeTimer: ReturnType<typeof setTimeout> | null = null
let resizeSettleMs = DEFAULT_RESIZE_SETTLE_MS
let lastResizeW = -1
let lastResizeH = -1

function setDocumentResizingAttr(active: boolean) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (!root) return
  if (active) root.dataset.windowResizing = 'true'
  else delete root.dataset.windowResizing
}

function notifyResizeListeners() {
  for (const listener of [...resizeListeners]) listener()
}

function handleWindowResize() {
  if (typeof window === 'undefined') return
  const w = window.innerWidth
  const h = window.innerHeight
  if (lastResizeW >= 0 && Math.abs(w - lastResizeW) < 1 && Math.abs(h - lastResizeH) < 1) {
    return
  }
  lastResizeW = w
  lastResizeH = h

  if (!resizing) {
    resizing = true
    setDocumentResizingAttr(true)
    notifyResizeListeners()
  }

  if (resizeTimer !== null) clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    resizeTimer = null
    if (!resizing) return
    resizing = false
    setDocumentResizingAttr(false)
    notifyResizeListeners()
  }, resizeSettleMs)
}

function attachWindowResizeListener() {
  if (resizeListening || typeof window === 'undefined') return
  resizeListening = true
  lastResizeW = window.innerWidth
  lastResizeH = window.innerHeight
  window.addEventListener('resize', handleWindowResize, { passive: true })
}

function detachWindowResizeListenerIfUnused() {
  if (!resizeListening || resizeListeners.size > 0 || typeof window === 'undefined') return
  resizeListening = false
  window.removeEventListener('resize', handleWindowResize)
  if (resizeTimer !== null) {
    clearTimeout(resizeTimer)
    resizeTimer = null
  }
  if (resizing) {
    resizing = false
    setDocumentResizingAttr(false)
  }
}

export function isWindowResizing(): boolean {
  return resizing
}

export function getWindowResizeSnapshot(): boolean {
  return resizing
}

export function getServerWindowResizeSnapshot(): boolean {
  return false
}

export function subscribeWindowResizing(
  listener: () => void,
  settleMs = DEFAULT_RESIZE_SETTLE_MS,
): () => void {
  if (settleMs > 0) resizeSettleMs = settleMs
  resizeListeners.add(listener)
  attachWindowResizeListener()
  return () => {
    resizeListeners.delete(listener)
    detachWindowResizeListenerIfUnused()
  }
}

/**
 * Ensures the `html[data-window-resizing="true"]` marker is tracked even if no
 * React hook is explicitly reading `isWindowResizing`. Returns a disposer.
 */
export function ensureWindowResizeTracker(settleMs = DEFAULT_RESIZE_SETTLE_MS): () => void {
  const noop = () => {}
  return subscribeWindowResizing(noop, settleMs)
}

// ============================================================================
// Discrete Viewport Breakpoint Tier Store (zero per-pixel resize re-renders)
// ============================================================================

export const VIEWPORT_BREAKPOINTS = {
  sm: 640,
  tablet: 768,
  tabletWide: 900,
  desktop: 960,
  compact: 1024,
  standard: 1280,
  wide: 1440,
  ultrawide: 1680,
} as const

export type ViewportTier =
  | 'mobile'
  | 'sm'
  | 'tablet'
  | 'tablet-wide'
  | 'rail'
  | 'compact'
  | 'standard'
  | 'wide'
  | 'ultrawide'

const TIER_THRESHOLDS: ReadonlyArray<{ readonly minWidth: number; readonly tier: ViewportTier }> = [
  { minWidth: VIEWPORT_BREAKPOINTS.ultrawide, tier: 'ultrawide' },
  { minWidth: VIEWPORT_BREAKPOINTS.wide, tier: 'wide' },
  { minWidth: VIEWPORT_BREAKPOINTS.standard, tier: 'standard' },
  { minWidth: VIEWPORT_BREAKPOINTS.compact, tier: 'compact' },
  { minWidth: VIEWPORT_BREAKPOINTS.desktop, tier: 'rail' },
  { minWidth: VIEWPORT_BREAKPOINTS.tabletWide, tier: 'tablet-wide' },
  { minWidth: VIEWPORT_BREAKPOINTS.tablet, tier: 'tablet' },
  { minWidth: VIEWPORT_BREAKPOINTS.sm, tier: 'sm' },
]

export function getViewportTier(): ViewportTier {
  if (typeof window === 'undefined') return 'standard'
  if (typeof window.matchMedia === 'function') {
    for (const entry of TIER_THRESHOLDS) {
      if (window.matchMedia(`(min-width: ${entry.minWidth}px)`).matches) {
        return entry.tier
      }
    }
    return 'mobile'
  }
  const width = window.innerWidth
  if (width > 0) {
    for (const entry of TIER_THRESHOLDS) {
      if (width >= entry.minWidth) return entry.tier
    }
  }
  return 'mobile'
}

export function subscribeMediaQuery(query: string, listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {}
  }
  const mql = window.matchMedia(query)
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', listener)
    return () => mql.removeEventListener('change', listener)
  }
  mql.addListener(listener)
  return () => mql.removeListener(listener)
}

export function getMediaQuerySnapshot(query: string, fallback = false): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return fallback
  }
  return window.matchMedia(query).matches
}

export function subscribeViewportTier(listener: () => void): () => void {
  const unsubs = TIER_THRESHOLDS.map(({ minWidth }) =>
    subscribeMediaQuery(`(min-width: ${minWidth}px)`, listener),
  )
  return () => {
    for (const unsub of unsubs) unsub()
  }
}
