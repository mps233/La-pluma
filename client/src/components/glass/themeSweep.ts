import { flushSync } from 'react-dom'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'

export type ResolvedTheme = 'light' | 'dark'

/**
 * Matches the upstream Liquid Glass site's theme switch (`src/site/theme.ts`):
 * the page leans in toward the pressed control for 620 ms, the theme swaps
 * inside a View Transition with CSS transitions frozen, and a soft-edged band
 * sweeps down from the top revealing the new theme behind it.
 */
const THEME_TURN = {
  look: 'band' as const,
  gather: 620,
  hold: 1,
  strike: 1,
  snap: 440,
  release: 220,
  run: 2700,
  tight: 28,
  curve: 0.12,
  alpha: 1.1,
  brightness: 1.15,
  dim: 1.15,
  swell: 0.15,
  tones: 0,
  soft: 1.2,
  dusk: 0.09,
}

const THEME_PALETTE: Record<ResolvedTheme, { a: [number, number, number]; b: [number, number, number]; c: [number, number, number]; d: [number, number, number] }> = {
  dark: { a: [0.6845, 0.4668, 0.5485], b: [0.3523, 0.3275, 0.4449], c: [0.5, 0.5, 0.5], d: [0.8777, 0.2144, 0.525] },
  light: { a: [0.2145, 0.5587, 0.8347], b: [0.258, 0.2285, 0.173], c: [0.5, 0.5, 0.5], d: [0.3511, 0.9302, 0.6401] },
}

function canPlayThemeSweep(control: Element | null): control is Element {
  return (
    control !== null &&
    control.isConnected &&
    typeof document !== 'undefined' &&
    !document.hidden &&
    typeof document.startViewTransition === 'function' &&
    typeof window !== 'undefined' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

function applyWithFinishedTransitions(apply: () => void) {
  if (typeof document === 'undefined' || !document.documentElement) {
    apply()
    return
  }
  // The colours swap at once instead of smearing: the transitions the swap starts are finished as
  // soon as they are made, before a frame is drawn. A resize observer's first answer comes in the
  // next frame after its style and layout and before its paint, which is that moment, and the
  // browser then restyles only what was finished. A stylesheet that held every transition off did
  // the same, but taking it away again restyled the whole page a second time, two frames into the
  // turn; and working the new theme's styles out at once, to find its transitions, would do in the
  // middle of the turn's own task what the frame does anyway.
  flushSync(apply)
  const swap = new ResizeObserver(() => {
    swap.disconnect()
    for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish()
  })
  swap.observe(document.documentElement)
}

export interface SweepThemeChangeOptions {
  nextAppearance: ResolvedTheme
  control: Element | null
  apply: () => void
}

/**
 * Plays the Liquid Glass band sweep when switching between light and dark
 * appearance, falling back immediately to `apply()` when sweep cannot play
 * (reduced motion, missing View Transitions / WebGL, or an active sweep).
 */
export function sweepThemeChange({ nextAppearance, control, apply }: SweepThemeChangeOptions) {
  if (!canPlayThemeSweep(control)) {
    apply()
    return
  }

  const { at, keep, above } = sweepFrom(control, 'center')
  const played = sweepPage({
    at,
    keep,
    above,
    from: 'top',
    colors: null,
    tune: { ...THEME_TURN, palette: THEME_PALETTE[nextAppearance] },
    work: Promise.resolve(),
    change: () => applyWithFinishedTransitions(apply),
  })
  if (!played) apply()
}
