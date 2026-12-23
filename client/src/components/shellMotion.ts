import { useEffect, useState } from 'react'
import type { Transition } from 'framer-motion'
import type { SpringConfig } from '@/lib/spring'

/**
 * Spring physics presets aligned with the shared motion contract (#5 / #6).
 * Keep these tuned to velocity-preserving, interruptible physical springs
 * without sluggish overshoot.
 */
export const SHELL_SPRING_CONFIG: SpringConfig = {
  stiffness: 380,
  damping: 34,
}

export const SPRING_SHELL: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 34,
  mass: 0.9,
}

export const SPRING_PRESENCE: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 32,
  mass: 0.75,
}

export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 500,
  damping: 36,
  mass: 0.7,
}

export const SPRING_REDUCED: Transition = {
  duration: 0.01,
}

/**
 * Soft, front-loaded fade (with a micro-scale settle on the navbar title) for
 * workspace-level surface swaps. Base timing mirrors `la-pluma-page-enter` in
 * shell-motion.css so switching pages reads as one gentle dissolve rather
 * than vertical travel.
 */
export const SURFACE_FADE: Transition = {
  duration: 0.22,
  ease: [0.22, 1, 0.36, 1],
}

export const DESKTOP_SHELL_QUERY = '(min-width: 960px)'
export const COMPACT_RAIL_QUERY = '(min-width: 960px) and (max-width: 1023px)'
export const WIDE_NAVBAR_QUERY = '(min-width: 1280px)'

export function matchesMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(query).matches === true
}

export function bindMediaQuery(mq: MediaQueryList, listener: () => void): () => void {
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', listener)
    return () => mq.removeEventListener('change', listener)
  }
  mq.addListener(listener)
  return () => mq.removeListener(listener)
}

/**
 * Subscribes only to discrete matchMedia threshold crossings so continuous
 * window dragging never triggers per-pixel React re-renders.
 */
export function useMediaMatch(query: string): boolean {
  const [matches, setMatches] = useState(() => matchesMedia(query))

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const sync = () => setMatches(mq.matches === true)
    return bindMediaQuery(mq, sync)
  }, [query])

  return matches
}
