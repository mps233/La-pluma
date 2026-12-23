import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { createSpring, prefersReducedMotion, springFrom, type Spring, type SpringConfig } from '@/lib/spring'
import { notifyChromePress } from './opticsEngine'

// ============================================================================
// Calibrated iOS 27 Liquid Glass Spring Presets
// ============================================================================

const DROPLET_OMEGA = 18.5
const DROPLET_ZETA = 0.82

export const GLASS_SPRINGS = {
  /** Standalone circular/pill chrome radial gel-swell (117ms onset to 1.26x). */
  chromePress: springFrom(0.14, 0.82),
  /** Standalone chrome release settle. */
  chromeRelease: springFrom(0.24, 0.86),
  /** Taut in-card / scroll button compression (180ms rebound, zero hover wobble). */
  cardPress: springFrom(0.18, 0.9),
  /** Droplet translational glide: omega_0 = 18.5 rad/s, zeta = 0.82 (~267ms flight, ~2% overshoot). */
  dropletGlide: {
    stiffness: DROPLET_OMEGA * DROPLET_OMEGA,
    damping: 2 * DROPLET_ZETA * DROPLET_OMEGA,
  } satisfies SpringConfig,
  /** Droplet crystal-clear lift onset (~183ms). */
  dropletLift: springFrom(0.21, 0.86),
  /** Droplet geometry contraction on release (~220ms, no bounce). */
  dropletSettle: springFrom(0.24, 0.88),
  /** Droplet crystal-glass liquefy onset (~120ms fast clarity). */
  dropletMaterialLift: springFrom(0.16, 0.9),
  /** Droplet crystal-glass -> recessed/solid cooling dissolve (~380ms lush phase transition). */
  dropletMaterialSettle: springFrom(0.48, 0.95),
  /** Asymmetric popup open morph (~460ms, zeta = 0.78, peak ~287ms, ~1.02x overshoot). */
  popupOpen: springFrom(0.36, 0.78),
  /** Asymmetric popup close morph (~300ms, zeta = 1.0 critically damped, 1.5x faster). */
  popupClose: springFrom(0.24, 1.0),
} as const

export type GlassInteractiveMode = 'chrome' | 'card' | 'none'

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

// ============================================================================
// Pure Kinematic Equations (Tested Directly)
// ============================================================================

export interface DropletSquashStretch {
  scaleX: number
  scaleY: number
}

/**
 * Computes volume-conserving horizontal elongation coupled to translational velocity
 * combined with lifted droplet dimensions.
 */
export function computeDropletSquashStretch(
  velocityX: number,
  lift: number,
  liftScale: { x: number; y: number } = { x: 1.32, y: 1.28 },
  maxStretchX = 1.52,
): DropletSquashStretch {
  const clampedLift = clamp01(lift)
  const baseSx = 1 + (liftScale.x - 1) * clampedLift
  const baseSy = 1 + (liftScale.y - 1) * clampedLift

  const speed = Math.abs(velocityX)
  const maxExtra = Math.max(0, maxStretchX - 1)
  const stretchDelta = Math.min(maxExtra, (speed / 900) * maxExtra)
  const dynamicSx = 1 + stretchDelta
  const dynamicSy = 1 / Math.pow(dynamicSx, 0.55)

  return {
    scaleX: baseSx * dynamicSx,
    scaleY: baseSy * dynamicSy,
  }
}

/**
 * Computes the milky-frost release intermediate opacity (peaks ~0.55 at mid-release,
 * strictly 0 when fully crystal-clear lifted or fully settled solid).
 */
export function computeMilkyFrost(lift: number, releasing: boolean): number {
  if (!releasing) return 0
  const t = clamp01(lift)
  if (t <= 0.01 || t >= 0.99) return 0
  return Math.sin(t * Math.PI)
}

/**
 * Builds an even-odd CSS `clip-path: path(...)` that punches an exact stadium
 * pill cutout `(holeX, holeY, holeW, holeH)` out of a box `(boxW, boxH)` so
 * base tab/nav labels underneath a crystal-clear lifted droplet are cleanly
 * hidden inside the lens without ghosting or double-vision.
 */
export function buildInvertedStadiumClipPath(
  boxW: number,
  boxH: number,
  holeX: number,
  holeY: number,
  holeW: number,
  holeH: number,
): string {
  const pad = 12
  const r = Math.max(0.5, Math.min(holeW, holeH) * 0.5)
  const x0 = holeX
  const y0 = holeY
  const x1 = holeX + holeW
  const y1 = holeY + holeH
  const f = (n: number) => n.toFixed(1)
  return (
    `path(evenodd, "M ${-pad} ${-pad} H ${f(boxW + pad)} V ${f(boxH + pad)} H ${-pad} Z `
    + `M ${f(x0 + r)} ${f(y0)} H ${f(x1 - r)} `
    + `A ${f(r)} ${f(r)} 0 0 1 ${f(x1)} ${f(y0 + r)} `
    + `V ${f(y1 - r)} `
    + `A ${f(r)} ${f(r)} 0 0 1 ${f(x1 - r)} ${f(y1)} `
    + `H ${f(x0 + r)} `
    + `A ${f(r)} ${f(r)} 0 0 1 ${f(x0)} ${f(y1 - r)} `
    + `V ${f(y0 + r)} `
    + `A ${f(r)} ${f(r)} 0 0 1 ${f(x0 + r)} ${f(y0)} Z")`
  )
}

// ============================================================================
// 1. usePressBloom — Authentic iOS 27 Chrome vs Card Press Physics
// ============================================================================

export interface PressBloomOptions {
  mode?: GlassInteractiveMode
  disabled?: boolean
  /** Radial gel-swell target for `chrome` mode (default 1.26x). */
  chromeScale?: number
  /** Restrained press compression target for `card` mode (default 0.97x). */
  cardScale?: number
}

export interface PressBloomHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onPointerUp: (event: PointerEvent<HTMLElement>) => void
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onKeyUp: (event: KeyboardEvent<HTMLElement>) => void
  onBlur: () => void
}

export interface UsePressBloomResult {
  pressed: boolean
  handlers: PressBloomHandlers
  press: (origin?: { xPct: number; yPct: number }) => void
  release: () => void
}

export function usePressBloom(
  ref: RefObject<HTMLElement | null>,
  options: PressBloomOptions = {},
): UsePressBloomResult {
  const {
    mode = 'card',
    disabled = false,
    chromeScale = 1.26,
    cardScale = 0.97,
  } = options

  const [pressed, setPressed] = useState(false)
  const pressedRef = useRef(false)
  const scaleSpringRef = useRef<Spring | null>(null)
  const bloomSpringRef = useRef<Spring | null>(null)

  const applyScaleVar = useCallback(
    (value: number) => {
      const el = ref.current
      if (!el) return
      if (mode === 'chrome') {
        el.style.setProperty('--lg-plane-scale', value.toFixed(4))
        el.style.setProperty('--lg-press-scale', '1')
      } else if (mode === 'card') {
        el.style.setProperty('--lg-plane-scale', '1')
        el.style.setProperty('--lg-press-scale', value.toFixed(4))
      } else {
        el.style.setProperty('--lg-plane-scale', '1')
        el.style.setProperty('--lg-press-scale', '1')
      }
    },
    [mode, ref],
  )

  const applyBloomVar = useCallback(
    (value: number) => {
      const el = ref.current
      if (!el) return
      el.style.setProperty('--lg-bloom', clamp01(value).toFixed(3))
    },
    [ref],
  )

  useEffect(() => {
    const el = ref.current
    const scaleSpring = createSpring(1, mode === 'chrome' ? GLASS_SPRINGS.chromePress : GLASS_SPRINGS.cardPress, applyScaleVar)
    const bloomSpring = createSpring(0, mode === 'chrome' ? GLASS_SPRINGS.chromePress : GLASS_SPRINGS.cardPress, applyBloomVar)
    scaleSpringRef.current = scaleSpring
    bloomSpringRef.current = bloomSpring
    applyScaleVar(1)
    applyBloomVar(0)

    return () => {
      scaleSpring.stop()
      bloomSpring.stop()
      scaleSpringRef.current = null
      bloomSpringRef.current = null
      if (el && mode === 'chrome') {
        notifyChromePress(el, false)
      }
    }
  }, [applyBloomVar, applyScaleVar, mode, ref])

  const press = useCallback(
    (origin?: { xPct: number; yPct: number }) => {
      if (disabled || mode === 'none') return
      const el = ref.current
      if (el && origin) {
        el.style.setProperty('--lg-px', `${origin.xPct.toFixed(1)}%`)
        el.style.setProperty('--lg-py', `${origin.yPct.toFixed(1)}%`)
      }

      pressedRef.current = true
      setPressed(true)

      const reduced = prefersReducedMotion()
      if (mode === 'chrome') {
        scaleSpringRef.current?.tune(GLASS_SPRINGS.chromePress)
        bloomSpringRef.current?.tune(GLASS_SPRINGS.chromePress)
        scaleSpringRef.current?.set(reduced ? 1 : chromeScale, reduced)
        bloomSpringRef.current?.set(1, reduced)
        if (el) notifyChromePress(el, true)
      } else {
        scaleSpringRef.current?.tune(GLASS_SPRINGS.cardPress)
        bloomSpringRef.current?.tune(GLASS_SPRINGS.cardPress)
        scaleSpringRef.current?.set(reduced ? 1 : cardScale, reduced)
        bloomSpringRef.current?.set(0.42, reduced)
      }
    },
    [cardScale, chromeScale, disabled, mode, ref],
  )

  const release = useCallback(() => {
    if (!pressedRef.current) return
    pressedRef.current = false
    setPressed(false)

    const reduced = prefersReducedMotion()
    const releaseConfig = mode === 'chrome' ? GLASS_SPRINGS.chromeRelease : GLASS_SPRINGS.cardPress
    scaleSpringRef.current?.tune(releaseConfig)
    bloomSpringRef.current?.tune(releaseConfig)
    scaleSpringRef.current?.set(1, reduced)
    bloomSpringRef.current?.set(0, reduced)

    const el = ref.current
    if (el && mode === 'chrome') {
      notifyChromePress(el, false)
    }
  }, [mode, ref])

  useEffect(() => {
    if (!disabled) return
    if (pressedRef.current) {
      pressedRef.current = false
      scaleSpringRef.current?.set(1, true)
      bloomSpringRef.current?.set(0, true)
      const el = ref.current
      if (el && mode === 'chrome') notifyChromePress(el, false)
    }
  }, [disabled, mode, ref])

  const handlers = useMemo<PressBloomHandlers>(
    () => ({
      onPointerDown(event) {
        if (disabled || mode === 'none') return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        const el = ref.current
        if (el) {
          const rect = el.getBoundingClientRect()
          if (rect.width > 0 && rect.height > 0) {
            const xPct = clamp01((event.clientX - rect.left) / rect.width) * 100
            const yPct = clamp01((event.clientY - rect.top) / rect.height) * 100
            press({ xPct, yPct })
            return
          }
        }
        press()
      },
      onPointerUp() {
        release()
      },
      onPointerCancel() {
        release()
      },
      onPointerLeave() {
        release()
      },
      onKeyDown(event) {
        if (disabled || mode === 'none') return
        if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
          press({ xPct: 50, yPct: 50 })
        }
      },
      onKeyUp(event) {
        if (event.key === ' ' || event.key === 'Enter') {
          release()
        }
      },
      onBlur() {
        release()
      },
    }),
    [disabled, mode, press, ref, release],
  )

  return {
    pressed: disabled || mode === 'none' ? false : pressed,
    handlers,
    press,
    release,
  }
}

// ============================================================================
// 2. useSlidingDroplet — TabBar / Segmented / Switch Phase-Change Droplet
// ============================================================================

export interface DropletRect {
  x: number
  y: number
  width: number
  height: number
}

export interface DropletFrameState {
  x: number
  y: number
  width: number
  height: number
  scaleX: number
  scaleY: number
  lift: number
  /** Independent optical material phase (1 = clear liquid glass, 0 = settled dark/solid pill). */
  phase: number
  milky: number
  velocityX: number
}

export interface UseSlidingDropletOptions {
  target: DropletRect | null
  dropletRef: RefObject<HTMLElement | null>
  /** Lifted droplet scale multiplier (TabBar 1.32x1.28, Segmented 1.39x1.69, Switch 1.71x1.88). */
  liftScale?: { x: number; y: number }
  /** Max horizontal velocity-coupled stretch multiplier (default 1.52). */
  maxStretchX?: number
  onFrame?: (state: DropletFrameState) => void
}

export interface UseSlidingDropletResult {
  lift: () => void
  settle: () => void
  dragTo: (x: number, y?: number) => void
  glideTo: (next: DropletRect, options?: { instant?: boolean; pulseLift?: boolean }) => void
  getState: () => DropletFrameState
}

export function useSlidingDroplet(options: UseSlidingDropletOptions): UseSlidingDropletResult {
  const {
    target,
    dropletRef,
    liftScale = { x: 1.32, y: 1.28 },
    maxStretchX = 1.52,
    onFrame,
  } = options

  const liftScaleRef = useRef(liftScale)
  const maxStretchRef = useRef(maxStretchX)
  const onFrameRef = useRef(onFrame)

  useEffect(() => {
    liftScaleRef.current = liftScale
    maxStretchRef.current = maxStretchX
    onFrameRef.current = onFrame
  }, [liftScale, maxStretchX, onFrame])

  const stateRef = useRef<DropletFrameState>({
    x: target?.x ?? 0,
    y: target?.y ?? 0,
    width: target?.width ?? 0,
    height: target?.height ?? 0,
    scaleX: 1,
    scaleY: 1,
    lift: 0,
    phase: 0,
    milky: 0,
    velocityX: 0,
  })
  const releasingRef = useRef(false)
  const initializedRef = useRef(false)
  const dragSampleRef = useRef<{ x: number; time: number } | null>(null)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const springsRef = useRef<{
    x: Spring
    y: Spring
    w: Spring
    h: Spring
    lift: Spring
    phase: Spring
  } | null>(null)

  const flushDom = useCallback(() => {
    const s = stateRef.current
    const { scaleX, scaleY } = computeDropletSquashStretch(
      s.velocityX,
      s.lift,
      liftScaleRef.current,
      maxStretchRef.current,
    )
    const milky = computeMilkyFrost(s.phase, releasingRef.current)
    s.scaleX = scaleX
    s.scaleY = scaleY
    s.milky = milky

    const el = dropletRef.current
    if (el) {
      const baseW = Math.max(0, s.width)
      const baseH = Math.max(0, s.height)
      const visualW = baseW * scaleX
      const visualH = baseH * scaleY
      const visualX = s.x + (baseW - visualW) * 0.5
      const visualY = s.y + (baseH - visualH) * 0.5

      const clampedLift = clamp01(s.lift)
      const clampedPhase = clamp01(s.phase)
      // Staggered optical phase-change driven by the slower `phase` spring (~380ms on release):
      // glass rim & clarity linger lustrously as the droplet contracts into the slot, then melt smoothly
      // while the dark recessed / solid fill deepens underneath!
      const glassOpacity = clampedPhase <= 0.004 ? 0 : clamp01(Math.pow(clampedPhase, 0.85))
      const restOpacity = clampedPhase >= 0.992 ? 0 : clamp01(Math.pow(1 - clampedPhase, 1.25))

      el.style.setProperty('--lg-x', `${s.x.toFixed(2)}px`)
      el.style.setProperty('--lg-y', `${s.y.toFixed(2)}px`)
      el.style.setProperty('--lg-w', `${baseW.toFixed(2)}px`)
      el.style.setProperty('--lg-h', `${baseH.toFixed(2)}px`)
      el.style.setProperty('--lg-vx', `${visualX.toFixed(2)}px`)
      el.style.setProperty('--lg-vy', `${visualY.toFixed(2)}px`)
      el.style.setProperty('--lg-vw', `${visualW.toFixed(2)}px`)
      el.style.setProperty('--lg-vh', `${visualH.toFixed(2)}px`)
      el.style.setProperty('--lg-sx', scaleX.toFixed(4))
      el.style.setProperty('--lg-sy', scaleY.toFixed(4))
      el.style.setProperty('--lg-lift', clampedLift.toFixed(3))
      el.style.setProperty('--lg-glass-opacity', glassOpacity.toFixed(3))
      el.style.setProperty('--lg-rest-opacity', restOpacity.toFixed(3))
      el.style.setProperty('--lg-milky', clamp01(milky).toFixed(3))
    }
    onFrameRef.current?.({ ...s })
  }, [dropletRef])

  useEffect(() => {
    const initial = stateRef.current
    const xSpring = createSpring(initial.x, GLASS_SPRINGS.dropletGlide, (v, vel) => {
      stateRef.current.x = v
      stateRef.current.velocityX = vel
      flushDom()
    })
    const ySpring = createSpring(initial.y, GLASS_SPRINGS.dropletGlide, (v) => {
      stateRef.current.y = v
      flushDom()
    })
    const wSpring = createSpring(initial.width, GLASS_SPRINGS.dropletGlide, (v) => {
      stateRef.current.width = v
      flushDom()
    })
    const hSpring = createSpring(initial.height, GLASS_SPRINGS.dropletGlide, (v) => {
      stateRef.current.height = v
      flushDom()
    })
    const liftSpring = createSpring(0, GLASS_SPRINGS.dropletLift, (v) => {
      stateRef.current.lift = v
      flushDom()
    })
    const phaseSpring = createSpring(0, GLASS_SPRINGS.dropletMaterialLift, (v) => {
      stateRef.current.phase = v
      if (v <= 0.005) {
        releasingRef.current = false
      }
      flushDom()
    })

    springsRef.current = { x: xSpring, y: ySpring, w: wSpring, h: hSpring, lift: liftSpring, phase: phaseSpring }
    flushDom()

    return () => {
      if (pulseTimerRef.current !== null) {
        clearTimeout(pulseTimerRef.current)
        pulseTimerRef.current = null
      }
      xSpring.stop()
      ySpring.stop()
      wSpring.stop()
      hSpring.stop()
      liftSpring.stop()
      phaseSpring.stop()
      springsRef.current = null
    }
  }, [flushDom])

  const lift = useCallback(() => {
    if (pulseTimerRef.current !== null) {
      clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = null
    }
    releasingRef.current = false
    const springs = springsRef.current
    if (!springs) return
    const reduced = prefersReducedMotion()
    springs.lift.tune(GLASS_SPRINGS.dropletLift)
    springs.lift.set(reduced ? 0 : 1, reduced)
    springs.phase.tune(GLASS_SPRINGS.dropletMaterialLift)
    springs.phase.set(reduced ? 0 : 1, reduced)
  }, [])

  const settle = useCallback(() => {
    dragSampleRef.current = null
    if (pulseTimerRef.current !== null) {
      clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = null
    }
    releasingRef.current = stateRef.current.phase > 0.05 || stateRef.current.lift > 0.05
    const springs = springsRef.current
    if (!springs) return
    const reduced = prefersReducedMotion()
    springs.lift.tune(GLASS_SPRINGS.dropletSettle)
    springs.lift.set(0, reduced)
    springs.phase.tune(GLASS_SPRINGS.dropletMaterialSettle)
    springs.phase.set(0, reduced)
  }, [])

  const dragTo = useCallback(
    (x: number, y?: number) => {
      const springs = springsRef.current
      if (!springs) return
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const prev = dragSampleRef.current
      if (prev && now > prev.time) {
        const dt = Math.max(0.008, (now - prev.time) / 1000)
        stateRef.current.velocityX = (x - prev.x) / dt
      }
      dragSampleRef.current = { x, time: now }

      springs.x.stop()
      springs.x.jump(x, true)
      stateRef.current.x = x
      if (typeof y === 'number') {
        springs.y.stop()
        springs.y.jump(y, false)
        stateRef.current.y = y
      }
      flushDom()
    },
    [flushDom],
  )

  const glideTo = useCallback(
    (next: DropletRect, glideOptions?: { instant?: boolean; pulseLift?: boolean }) => {
      const springs = springsRef.current
      if (!springs) return
      const instant = Boolean(glideOptions?.instant || prefersReducedMotion())
      const shouldPulse = Boolean(glideOptions?.pulseLift) && !instant

      springs.x.set(next.x, instant)
      springs.y.set(next.y, instant)
      springs.w.set(next.width, instant)
      springs.h.set(next.height, instant)

      if (shouldPulse) {
        releasingRef.current = false
        springs.lift.tune(GLASS_SPRINGS.dropletLift)
        springs.lift.set(1, false)
        springs.phase.tune(GLASS_SPRINGS.dropletMaterialLift)
        springs.phase.set(1, false)
        if (pulseTimerRef.current !== null) clearTimeout(pulseTimerRef.current)
        pulseTimerRef.current = setTimeout(() => {
          pulseTimerRef.current = null
          settle()
        }, 200)
      }
    },
    [settle],
  )

  useEffect(() => {
    if (!target) return
    const first = !initializedRef.current
    initializedRef.current = true
    glideTo(target, { instant: first })
  }, [glideTo, target])

  const getState = useCallback(() => ({ ...stateRef.current }), [])

  return { lift, settle, dragTo, glideTo, getState }
}

// ============================================================================
// 2b. useBarEdgeStretch — Elastic Rubber-Band Bar Pull (unzoid/liquid-glass)
// ============================================================================

export interface UseBarEdgeStretchResult {
  press: () => void
  pull: (overshootPx: number) => void
  release: () => void
}

const BAR_STRETCH_SPRING = springFrom(0.24, 0.74)

export function useBarEdgeStretch(trackRef: RefObject<HTMLElement | null>): UseBarEdgeStretchResult {
  const pullSpringRef = useRef<Spring | null>(null)
  const pressSpringRef = useRef<Spring | null>(null)
  const stateRef = useRef({ pull: 0, press: 0 })

  const flush = useCallback(() => {
    const el = trackRef.current
    if (!el) return
    const { pull: tx, press: pr } = stateRef.current
    const absTx = Math.abs(tx)
    const sx = 1 + pr * 0.012 + absTx * 0.0055
    const sy = 1 + pr * 0.008 - absTx * 0.0025
    el.style.setProperty('--lg-bar-tx', `${tx.toFixed(2)}px`)
    el.style.setProperty('--lg-bar-sx', sx.toFixed(4))
    el.style.setProperty('--lg-bar-sy', sy.toFixed(4))
  }, [trackRef])

  useEffect(() => {
    const pullSpring = createSpring(0, BAR_STRETCH_SPRING, (v) => {
      stateRef.current.pull = v
      flush()
    })
    const pressSpring = createSpring(0, GLASS_SPRINGS.dropletLift, (v) => {
      stateRef.current.press = v
      flush()
    })
    pullSpringRef.current = pullSpring
    pressSpringRef.current = pressSpring
    flush()
    return () => {
      pullSpring.stop()
      pressSpring.stop()
      pullSpringRef.current = null
      pressSpringRef.current = null
    }
  }, [flush])

  const press = useCallback(() => {
    if (prefersReducedMotion()) return
    pressSpringRef.current?.set(1, false)
  }, [])

  const pull = useCallback(
    (overshootPx: number) => {
      if (prefersReducedMotion()) return
      const damped = overshootPx === 0 ? 0 : Math.tanh(overshootPx / 68) * 9
      pullSpringRef.current?.stop()
      pullSpringRef.current?.jump(damped, true)
      stateRef.current.pull = damped
      flush()
    },
    [flush],
  )

  const release = useCallback(() => {
    const reduced = prefersReducedMotion()
    pullSpringRef.current?.set(0, reduced)
    pressSpringRef.current?.set(0, reduced)
  }, [])

  return { press, pull, release }
}

/** Updates `data-scroll-top` / `data-scroll-bottom` edge-fade cues on a scroll container. */
export function syncScrollEdgeCues(el: HTMLElement | null): void {
  if (!el) return
  const hasOverflow = el.scrollHeight > el.clientHeight + 2
  const canScrollUp = hasOverflow && el.scrollTop > 2
  const canScrollDown = hasOverflow && el.scrollTop + el.clientHeight < el.scrollHeight - 2
  if (canScrollUp) el.setAttribute('data-scroll-top', 'true')
  else el.removeAttribute('data-scroll-top')
  if (canScrollDown) el.setAttribute('data-scroll-bottom', 'true')
  else el.removeAttribute('data-scroll-bottom')
}

// ============================================================================
// 3. usePopupMorph — Asymmetric 483ms Open / 333ms Close Circle-to-Squircle
// ============================================================================

export type PopupMorphPhase = 'opening' | 'open' | 'closing' | 'closed'

export interface UsePopupMorphOptions {
  panelRef: RefObject<HTMLElement | null>
  contentRef?: RefObject<HTMLElement | null>
  /** CSS transform-origin string (e.g. 'bottom right', 'top center'). */
  anchorOrigin?: string
  /** Called once the close morph finishes and the overlay can cleanly unmount. */
  onExited?: () => void
}

export interface UsePopupMorphResult {
  mounted: boolean
  phase: PopupMorphPhase
}

export function usePopupMorph(open: boolean, options: UsePopupMorphOptions): UsePopupMorphResult {
  const { panelRef, contentRef, anchorOrigin = 'top center', onExited } = options

  const [prevOpen, setPrevOpen] = useState(open)
  const [phase, setPhase] = useState<PopupMorphPhase>(open ? 'open' : 'closed')
  const onExitedRef = useRef(onExited)
  const anchorOriginRef = useRef(anchorOrigin)
  const springRef = useRef<Spring | null>(null)
  const targetOpenRef = useRef(open)
  const hasOpenedRef = useRef(open)

  useEffect(() => {
    onExitedRef.current = onExited
  }, [onExited])

  useLayoutEffect(() => {
    anchorOriginRef.current = anchorOrigin
    const panel = panelRef.current
    if (panel) {
      panel.style.setProperty('transform-origin', anchorOrigin)
    }
  }, [anchorOrigin, panelRef])

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setPhase(prefersReducedMotion() ? 'open' : 'opening')
    } else {
      setPhase(prefersReducedMotion() ? 'closed' : 'closing')
    }
  }

  const mounted = open || phase === 'closing'

  useLayoutEffect(() => {
    targetOpenRef.current = open
    const reduced = prefersReducedMotion()
    const origin = anchorOriginRef.current

    if (reduced) {
      const panel = panelRef.current
      const content = contentRef?.current
      if (panel) {
        panel.style.setProperty('transform-origin', origin)
        panel.style.setProperty('--lg-morph-sx', '1')
        panel.style.setProperty('--lg-morph-sy', '1')
        panel.style.setProperty('--lg-morph-tx', '0px')
        panel.style.setProperty('--lg-morph-ty', '0px')
        panel.style.setProperty('--lg-morph-opacity', open ? '1' : '0')
        panel.style.removeProperty('--lg-morph-radius')
        panel.style.removeProperty('--lg-morph-corner-shape')
        panel.style.removeProperty('width')
        panel.style.removeProperty('height')
        panel.removeAttribute('data-morphing')
      }
      if (content) {
        content.style.setProperty('--lg-morph-blur', '0px')
        content.style.setProperty('--lg-morph-content-scale', '1')
        content.style.setProperty('opacity', open ? '1' : '0')
        content.style.removeProperty('width')
        content.style.removeProperty('height')
      }
      if (!open && hasOpenedRef.current) {
        onExitedRef.current?.()
      }
      if (open) hasOpenedRef.current = true
      return
    }

    // Measure natural full dimensions of the panel before morphing begins.
    let fullW = 0
    let fullH = 0
    const measureFullSize = () => {
      const panel = panelRef.current
      if (!panel) return
      const hadMorphing = panel.hasAttribute('data-morphing')
      const prevW = panel.style.width
      const prevH = panel.style.height
      if (hadMorphing) panel.removeAttribute('data-morphing')
      panel.style.removeProperty('width')
      panel.style.removeProperty('height')
      const w = panel.offsetWidth
      const h = panel.offsetHeight
      if (w > 40 && h > 40) {
        fullW = w
        fullH = h
      }
      if (prevW) panel.style.width = prevW
      if (prevH) panel.style.height = prevH
      if (hadMorphing) panel.setAttribute('data-morphing', 'true')
    }
    measureFullSize()

    const clearMorphBox = (panel: HTMLElement | null, content: HTMLElement | null | undefined) => {
      if (panel) {
        panel.style.removeProperty('width')
        panel.style.removeProperty('height')
        panel.style.removeProperty('--lg-morph-radius')
        panel.style.removeProperty('--lg-morph-corner-shape')
        panel.style.setProperty('transform-origin', anchorOriginRef.current)
        panel.style.setProperty('--lg-morph-tx', '0px')
        panel.style.setProperty('--lg-morph-ty', '0px')
        panel.style.setProperty('--lg-morph-sx', '1')
        panel.style.setProperty('--lg-morph-sy', '1')
        panel.style.setProperty('--lg-morph-opacity', '1')
        panel.removeAttribute('data-morphing')
      }
      if (content) {
        content.style.removeProperty('width')
        content.style.removeProperty('height')
        content.style.setProperty('--lg-morph-blur', '0px')
        content.style.setProperty('--lg-morph-content-scale', '1')
        content.style.setProperty('opacity', '1')
      }
    }

    const applyProgress = (p: number) => {
      const panel = panelRef.current
      const content = contentRef?.current
      const opening = targetOpenRef.current
      const currentOrigin = anchorOriginRef.current
      const isCentered = currentOrigin.startsWith('center')
      const isBottomOrigin = currentOrigin.includes('bottom') || currentOrigin.endsWith('100%')
      const isTopOrigin = !isBottomOrigin && (currentOrigin.includes('top') || currentOrigin.endsWith('0%'))
      const isRightOrigin = currentOrigin.includes('right') || currentOrigin.includes('100% -')
      const isLeftOrigin = !isRightOrigin && currentOrigin.includes('left')

      if (fullW <= 0 || fullH <= 0) {
        measureFullSize()
      }

      // Allow gentle elastic overshoot (~1.02x) during opening; clamp cleanly on critically-damped close.
      const clampedP = opening ? Math.max(0, p) : clamp01(p)
      const unitP = clamp01(clampedP)
      const settledOpen = opening && Math.abs(1 - p) < 0.004 && Math.abs(springRef.current?.velocity ?? 0) < 0.015

      if (settledOpen) {
        clearMorphBox(panel, content)
        setPhase('open')
        return
      }

      if (isCentered || fullW <= 40 || fullH <= 40) {
        // Centered modal / sheet spring lift (or JSDOM fallback when layout size is 0)
        const sx = isCentered ? 0.88 + 0.12 * clampedP : 0.28 + 0.72 * clampedP
        const sy = isCentered ? 0.88 + 0.12 * clampedP : 0.26 + 0.74 * clampedP
        const ty = (1 - clampedP) * (isCentered ? 14 : isBottomOrigin ? 36 : -28)
        const opacity = opening ? clamp01(clampedP * 2.4) : clamp01(clampedP * 1.8)
        if (panel) {
          panel.style.setProperty('transform-origin', currentOrigin)
          panel.style.setProperty('--lg-morph-sx', sx.toFixed(4))
          panel.style.setProperty('--lg-morph-sy', sy.toFixed(4))
          panel.style.setProperty('--lg-morph-tx', '0px')
          panel.style.setProperty('--lg-morph-ty', `${ty.toFixed(2)}px`)
          panel.style.setProperty('--lg-morph-opacity', opacity.toFixed(3))
        }
        if (content) {
          const blurPx = opening
            ? Math.pow(Math.max(0, 1 - unitP / 0.78), 1.35) * 6
            : (1 - clamp01((clampedP - 0.4) / 0.6)) * 6
          const contentOpacity = opening ? clamp01(clampedP * 1.8) : clamp01((clampedP - 0.4) / 0.6)
          content.style.setProperty('--lg-morph-blur', `${blurPx.toFixed(2)}px`)
          content.style.setProperty('--lg-morph-content-scale', '1')
          content.style.setProperty('opacity', contentOpacity.toFixed(3))
        }
      } else {
        // Native iOS 27 two-stage circular glass aperture morph:
        // Stage 1 (p = 0 -> 0.60, t = 0 -> 100ms):
        //   True geometric circle (curW === curH === D, R = D/2 = 50% circle!)
        //   expands from ~78pt orb up to ~84% diameter while full-size blurred menu rows
        //   emerge inside the circular glass lens (zero miniature text scaling!).
        // Stage 2 (p = 0.60 -> 1.00, t = 100 -> 260ms):
        //   Circle un-rounds smoothly into full W x H squircle (R = D/2 -> 40px)
        //   with ~1.022x elastic peak at ~287ms as inner rows snap razor sharp!
        const minDim = Math.min(fullW, fullH)
        const startD = Math.min(minDim * 0.42, 82)
        const midD = minDim * 0.85
        const split = 0.6
        const supportsSuperellipse =
          typeof CSS !== 'undefined'
          && typeof CSS.supports === 'function'
          && CSS.supports('corner-shape', 'superellipse(1.37)')

        let curW: number
        let curH: number
        let radiusPx: number
        let cornerShapeValue: string

        if (unitP <= split) {
          const t1 = unitP / split
          const eased = 1 - Math.pow(1 - t1, 1.35)
          const d = startD + (midD - startD) * eased
          curW = d
          curH = d
          radiusPx = d * 0.5
          cornerShapeValue = 'round'
        } else {
          const t2 = (unitP - split) / (1 - split)
          const smooth = t2 * t2 * (3 - 2 * t2)
          curW = midD + (fullW - midD) * smooth
          curH = midD + (fullH - midD) * smooth
          const targetR = Math.min(supportsSuperellipse ? 40 : 32, minDim * 0.5)
          radiusPx = midD * 0.5 + (targetR - midD * 0.5) * smooth
          cornerShapeValue = supportsSuperellipse ? `superellipse(${(1 + 0.37 * smooth).toFixed(3)})` : 'round'
        }

        // Keep morphing glass circle centered inside final box, plus subtle emergence drift from trigger circle.
        const centerShiftX = isRightOrigin ? -(fullW - curW) * 0.5 : isLeftOrigin ? (fullW - curW) * 0.5 : 0
        const centerShiftY = isBottomOrigin ? -(fullH - curH) * 0.5 : isTopOrigin ? (fullH - curH) * 0.5 : 0
        const driftEase = Math.pow(1 - unitP, 1.4)
        const driftX = (isRightOrigin ? 24 : isLeftOrigin ? -24 : 0) * driftEase
        const driftY = (isBottomOrigin ? 44 : isTopOrigin ? -34 : 0) * driftEase
        const tx = centerShiftX + driftX
        const ty = centerShiftY + driftY

        let sx = 1
        let sy = 1
        if (opening && clampedP > 1) {
          const extra = (clampedP - 1) * 1.15
          sx = 1 + extra
          sy = 1 + extra * 0.85
        }

        const opacity = opening ? clamp01(clampedP * 4.5) : clamp01(clampedP * 2.6)

        if (panel) {
          panel.setAttribute('data-morphing', 'true')
          panel.style.width = `${curW.toFixed(1)}px`
          panel.style.height = `${curH.toFixed(1)}px`
          panel.style.setProperty('transform-origin', 'center center')
          panel.style.setProperty('--lg-morph-sx', sx.toFixed(4))
          panel.style.setProperty('--lg-morph-sy', sy.toFixed(4))
          panel.style.setProperty('--lg-morph-tx', `${tx.toFixed(2)}px`)
          panel.style.setProperty('--lg-morph-ty', `${ty.toFixed(2)}px`)
          panel.style.setProperty('--lg-morph-opacity', opacity.toFixed(3))
          panel.style.setProperty('--lg-morph-radius', `${radiusPx.toFixed(1)}px`)
          panel.style.setProperty('--lg-morph-corner-shape', cornerShapeValue)
        }

        if (content) {
          // Keep menu rows at FULL 1:1 native layout size inside the circular aperture!
          content.style.width = `${fullW.toFixed(1)}px`
          content.style.height = `${fullH.toFixed(1)}px`
          if (opening) {
            const blurPx = Math.pow(Math.max(0, 1 - unitP / 0.88), 1.3) * 14
            const contentOpacity = clamp01((clampedP - 0.08) / 0.58)
            const contentScale = 0.94 + 0.06 * unitP
            content.style.setProperty('--lg-morph-blur', `${blurPx.toFixed(2)}px`)
            content.style.setProperty('--lg-morph-content-scale', contentScale.toFixed(4))
            content.style.setProperty('opacity', contentOpacity.toFixed(3))
          } else {
            const fadeP = clamp01((clampedP - 0.45) / 0.55)
            const blurPx = (1 - fadeP) * 12
            content.style.setProperty('--lg-morph-blur', `${blurPx.toFixed(2)}px`)
            content.style.setProperty('--lg-morph-content-scale', (0.95 + 0.05 * fadeP).toFixed(4))
            content.style.setProperty('opacity', fadeP.toFixed(3))
          }
        }
      }

      if (!opening && p <= 0.008) {
        setPhase('closed')
        onExitedRef.current?.()
      }
    }

    if (!springRef.current) {
      springRef.current = createSpring(open ? 0 : 0, open ? GLASS_SPRINGS.popupOpen : GLASS_SPRINGS.popupClose, applyProgress)
    }

    const spring = springRef.current
    if (open) {
      hasOpenedRef.current = true
      spring.tune(GLASS_SPRINGS.popupOpen)
      if (spring.value <= 0.02) {
        spring.jump(0, false)
        applyProgress(0)
      }
      spring.set(1, false)
    } else if (hasOpenedRef.current) {
      spring.tune(GLASS_SPRINGS.popupClose)
      spring.set(0, false)
    }
  }, [contentRef, open, panelRef])

  useEffect(() => {
    return () => {
      springRef.current?.stop()
      springRef.current = null
    }
  }, [])

  return { mounted, phase }
}
