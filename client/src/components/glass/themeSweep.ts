import { flushSync } from 'react-dom'
import { snapGlassTheme } from '@/components/reactbits/GlassSurface'

export type ResolvedTheme = 'light' | 'dark'

export interface SweepThemeChangeOptions {
  nextAppearance: ResolvedTheme
  control: Element | null
  apply: () => void
}

const SWEEP_DURATION_MS = 460
const SWEEP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

let sweepInFlight = false

function canPlayThemeSweep(control: Element | null): control is Element {
  return (
    !sweepInFlight
    && control !== null
    && control.isConnected
    && typeof document !== 'undefined'
    && !document.hidden
    && typeof document.startViewTransition === 'function'
    && typeof window !== 'undefined'
    && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

function applyWithFinishedTransitions(apply: () => void): void {
  if (typeof document === 'undefined' || !document.documentElement) {
    apply()
    return
  }
  // Swap colours synchronously and finish any triggered CSS transitions before the
  // next frame paints so the View Transition captures a crisp target snapshot.
  flushSync(apply)
  snapGlassTheme()
  if (typeof ResizeObserver !== 'function' || typeof document.getAnimations !== 'function') {
    return
  }
  const swap = new ResizeObserver(() => {
    swap.disconnect()
    for (const anim of document.getAnimations()) {
      if (typeof CSSTransition !== 'undefined' && anim instanceof CSSTransition) {
        anim.finish()
      }
    }
  })
  swap.observe(document.documentElement)
}

function resolveSweepGeometry(control: Element): { cx: number; cy: number; radius: number } {
  const vw = Math.max(1, window.innerWidth)
  const vh = Math.max(1, window.innerHeight)
  const rect = control.getBoundingClientRect()
  const hasRect = rect.width > 0 || rect.height > 0
  const cx = hasRect ? rect.left + rect.width * 0.5 : vw * 0.5
  const cy = hasRect ? rect.top + rect.height * 0.5 : vh * 0.5
  const radius = Math.ceil(Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy)))
  return { cx, cy, radius }
}

function clearSweepAttributes(root: HTMLElement): void {
  delete root.dataset.themeSweep
  root.style.removeProperty('--lg-sweep-x')
  root.style.removeProperty('--lg-sweep-y')
  root.style.removeProperty('--lg-sweep-radius')
}

/**
 * Plays a native View Transition radial optical sweep originating from the
 * activated theme control, falling back immediately to `apply()` when View
 * Transitions are unavailable, reduced motion is preferred, or another sweep
 * is already in flight.
 */
export function sweepThemeChange({ nextAppearance, control, apply }: SweepThemeChangeOptions): void {
  if (!canPlayThemeSweep(control)) {
    apply()
    snapGlassTheme()
    return
  }

  const root = document.documentElement
  const { cx, cy, radius } = resolveSweepGeometry(control)
  root.dataset.themeSweep = nextAppearance
  root.style.setProperty('--lg-sweep-x', `${cx.toFixed(1)}px`)
  root.style.setProperty('--lg-sweep-y', `${cy.toFixed(1)}px`)
  root.style.setProperty('--lg-sweep-radius', `${radius}px`)
  sweepInFlight = true

  let applied = false
  const finishSweep = () => {
    sweepInFlight = false
    clearSweepAttributes(root)
  }

  try {
    const transition = document.startViewTransition(() => {
      applied = true
      applyWithFinishedTransitions(apply)
    })

    const ready = transition?.ready
    if (ready && typeof ready.then === 'function') {
      ready
        .then(() => {
          if (typeof root.animate !== 'function') return
          root.animate(
            {
              clipPath: [
                `circle(0px at ${cx.toFixed(1)}px ${cy.toFixed(1)}px)`,
                `circle(${radius}px at ${cx.toFixed(1)}px ${cy.toFixed(1)}px)`,
              ],
            },
            {
              duration: SWEEP_DURATION_MS,
              easing: SWEEP_EASING,
              pseudoElement: '::view-transition-new(root)',
            },
          )
        })
        .catch(() => {
          // Animation skipped or cancelled by browser; theme swap already applied.
        })
    }

    const finished = transition?.finished
    if (finished && typeof finished.finally === 'function') {
      finished.finally(finishSweep)
    } else {
      finishSweep()
    }
  } catch {
    finishSweep()
    if (!applied) {
      apply()
    }
  }
}
