import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useReducedMotion, type Transition } from 'framer-motion'
import {
  SPRING_REFLOW,
  SPRING_PRESETS,
  createSpring,
  getMediaQuerySnapshot,
  getServerWindowResizeSnapshot,
  getViewportTier,
  getWindowResizeSnapshot,
  isWindowResizing,
  prefersReducedMotion,
  resolveSpringTransition,
  subscribeMediaQuery,
  subscribeViewportTier,
  subscribeWindowResizing,
  type MotionSpringPreset,
  type Spring,
  type SpringConfig,
  type SpringPresetName,
  type ViewportTier,
} from '@/lib/spring'

export function useWindowResizing(settleMs?: number): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeWindowResizing(onStoreChange, settleMs),
    [settleMs],
  )
  return useSyncExternalStore(
    subscribe,
    getWindowResizeSnapshot,
    getServerWindowResizeSnapshot,
  )
}

export function useViewportTier(): ViewportTier {
  return useSyncExternalStore(
    subscribeViewportTier,
    getViewportTier,
    () => 'standard' as ViewportTier,
  )
}

export function useMediaQuery(query: string, defaultValue = false): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeMediaQuery(query, onStoreChange),
    [query],
  )
  const getSnapshot = useCallback(
    () => getMediaQuerySnapshot(query, defaultValue),
    [query, defaultValue],
  )
  return useSyncExternalStore(subscribe, getSnapshot, () => defaultValue)
}

export function useBreakpointReflowKey(queries?: readonly string[]): string {
  const tier = useViewportTier()
  const stableQueries = useMemo(() => (queries ? [...queries] : null), [queries])

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!stableQueries || stableQueries.length === 0) return () => {}
      const unsubs = stableQueries.map(q => subscribeMediaQuery(q, onStoreChange))
      return () => {
        for (const unsub of unsubs) unsub()
      }
    },
    [stableQueries],
  )

  const getSnapshot = useCallback(() => {
    if (!stableQueries || stableQueries.length === 0) return ''
    return stableQueries.map(q => (getMediaQuerySnapshot(q, false) ? '1' : '0')).join('')
  }, [stableQueries])

  const customMask = useSyncExternalStore(subscribe, getSnapshot, () => '')
  return stableQueries && stableQueries.length > 0 ? `${tier}:${customMask}` : tier
}

export function useSpringTransition(
  preset: SpringPresetName | MotionSpringPreset = 'reflow',
): Transition {
  const reduced = Boolean(useReducedMotion())
  return useMemo(() => resolveSpringTransition(preset, reduced), [preset, reduced])
}

// ============================================================================
// Batched GPU-Transform FLIP Coordinator for Breakpoint & State Card Reflows
// ============================================================================

export interface SpringReflowOptions {
  spring?: SpringPresetName | MotionSpringPreset
  jumpThreshold?: number
  disabled?: boolean
}

interface TrackedNode {
  el: HTMLElement
  config: SpringConfig
  jumpThreshold: number
  disabled: boolean
  scrollHost: HTMLElement | null
  prevLeft: number | null
  prevTop: number | null
  x: number
  y: number
  springX: Spring | null
  springY: Spring | null
  pendingForce: boolean
}

const trackedNodes = new Map<HTMLElement, TrackedNode>()
let coordinatorRaf = 0
let coordinatorTailUntil = 0
let resizeUnsub: (() => void) | null = null

function resolveSpringConfig(preset: SpringPresetName | MotionSpringPreset | undefined): SpringConfig {
  if (!preset) return SPRING_REFLOW
  return typeof preset === 'string' ? SPRING_PRESETS[preset] : preset
}

function findScrollHost(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>('.la-pluma-scroll-host')
}

function getScrollOffset(scrollHost: HTMLElement | null): { scrollLeft: number; scrollTop: number } {
  if (scrollHost) {
    return { scrollLeft: scrollHost.scrollLeft, scrollTop: scrollHost.scrollTop }
  }
  if (typeof window !== 'undefined') {
    return { scrollLeft: window.scrollX || 0, scrollTop: window.scrollY || 0 }
  }
  return { scrollLeft: 0, scrollTop: 0 }
}

function applyNodeTransform(node: TrackedNode) {
  const moving = Math.abs(node.x) >= 0.25 || Math.abs(node.y) >= 0.25
    || Boolean(node.springX?.active) || Boolean(node.springY?.active)
  if (!moving) {
    node.x = 0
    node.y = 0
    if (node.el.style.transform) node.el.style.transform = ''
    if (node.el.dataset.springMoving) delete node.el.dataset.springMoving
    return
  }
  if (!node.el.dataset.springMoving) node.el.dataset.springMoving = 'true'
  node.el.style.transform = `translate3d(${node.x.toFixed(2)}px, ${node.y.toFixed(2)}px, 0)`
}

function ensureNodeSprings(node: TrackedNode) {
  if (!node.springX) {
    node.springX = createSpring(0, node.config, (v, vel) => {
      node.x = Math.abs(v) < 0.2 && Math.abs(vel) < 2 ? 0 : v
      if (node.x === 0) node.springX?.stop()
      applyNodeTransform(node)
    })
  }
  if (!node.springY) {
    node.springY = createSpring(0, node.config, (v, vel) => {
      node.y = Math.abs(v) < 0.2 && Math.abs(vel) < 2 ? 0 : v
      if (node.y === 0) node.springY?.stop()
      applyNodeTransform(node)
    })
  }
}

function stopNodeSprings(node: TrackedNode) {
  node.springX?.stop()
  node.springY?.stop()
  node.x = 0
  node.y = 0
  if (node.el.style.transform) node.el.style.transform = ''
  if (node.el.dataset.springMoving) delete node.el.dataset.springMoving
}

function runCoordinatorFrame(now: number) {
  coordinatorRaf = 0
  if (trackedNodes.size === 0) return

  const reduced = prefersReducedMotion()

  // Phase 1: Pure READ pass (zero DOM writes -> zero layout thrashing).
  const snapshots: Array<{
    node: TrackedNode
    visible: boolean
    layoutLeft: number
    layoutTop: number
  }> = []

  for (const node of trackedNodes.values()) {
    if (!node.el.isConnected) continue
    const rect = node.el.getBoundingClientRect()
    if (rect.width <= 0 && rect.height <= 0) {
      snapshots.push({ node, visible: false, layoutLeft: 0, layoutTop: 0 })
      continue
    }
    if (!node.scrollHost || !node.scrollHost.isConnected) {
      node.scrollHost = findScrollHost(node.el)
    }
    const { scrollLeft, scrollTop } = getScrollOffset(node.scrollHost)
    snapshots.push({
      node,
      visible: true,
      layoutLeft: rect.left - node.x + scrollLeft,
      layoutTop: rect.top - node.y + scrollTop,
    })
  }

  // Phase 2: Evaluate deltas and apply spring FLIP transforms only on real reflows.
  for (const snap of snapshots) {
    const { node, visible, layoutLeft, layoutTop } = snap
    if (!visible) {
      node.prevLeft = null
      node.prevTop = null
      node.pendingForce = false
      stopNodeSprings(node)
      continue
    }

    if (node.disabled || reduced) {
      node.prevLeft = layoutLeft
      node.prevTop = layoutTop
      node.pendingForce = false
      stopNodeSprings(node)
      continue
    }

    if (node.prevLeft !== null && node.prevTop !== null) {
      const dx = node.prevLeft - layoutLeft
      const dy = node.prevTop - layoutTop
      const dist = Math.hypot(dx, dy)
      const isJump = Math.abs(dx) >= node.jumpThreshold || Math.abs(dy) >= node.jumpThreshold
      const shouldFlip = (node.pendingForce && dist >= 2) || isJump

      if (shouldFlip && dist < 4000) {
        ensureNodeSprings(node)
        node.springX!.tune(node.config)
        node.springY!.tune(node.config)
        if (Math.abs(dx) >= 0.5) node.springX!.shift(dx)
        if (Math.abs(dy) >= 0.5) node.springY!.shift(dy)
      }
    }

    node.prevLeft = layoutLeft
    node.prevTop = layoutTop
    node.pendingForce = false
  }

  if (isWindowResizing() || now < coordinatorTailUntil) {
    coordinatorRaf = requestAnimationFrame(runCoordinatorFrame)
  }
}

function scheduleCoordinator(tailMs = 0) {
  if (typeof requestAnimationFrame !== 'function' || trackedNodes.size === 0) return
  if (tailMs > 0) {
    const target = performance.now() + tailMs
    if (target > coordinatorTailUntil) coordinatorTailUntil = target
  }
  if (!coordinatorRaf) {
    coordinatorRaf = requestAnimationFrame(runCoordinatorFrame)
  }
}

function ensureResizeSubscription() {
  if (resizeUnsub || typeof window === 'undefined') return
  resizeUnsub = subscribeWindowResizing(() => {
    if (isWindowResizing()) {
      scheduleCoordinator(220)
    } else {
      // Sample one tail window after drag settles so late container/media reflows animate cleanly.
      scheduleCoordinator(200)
    }
  })
}

function cleanupResizeSubscriptionIfUnused() {
  if (trackedNodes.size > 0) return
  if (coordinatorRaf) {
    cancelAnimationFrame(coordinatorRaf)
    coordinatorRaf = 0
  }
  coordinatorTailUntil = 0
  resizeUnsub?.()
  resizeUnsub = null
}

export function registerSpringReflowNode(
  el: HTMLElement,
  options: SpringReflowOptions = {},
): () => void {
  const node: TrackedNode = {
    el,
    config: resolveSpringConfig(options.spring),
    jumpThreshold: options.jumpThreshold ?? 36,
    disabled: Boolean(options.disabled),
    scrollHost: findScrollHost(el),
    prevLeft: null,
    prevTop: null,
    x: 0,
    y: 0,
    springX: null,
    springY: null,
    pendingForce: false,
  }
  trackedNodes.set(el, node)
  ensureResizeSubscription()
  // Capture baseline position synchronously when layout is available so the very
  // first breakpoint crossing or state change already has a valid "First" rect.
  const rect = el.getBoundingClientRect()
  if (rect.width > 0 || rect.height > 0) {
    const { scrollLeft, scrollTop } = getScrollOffset(node.scrollHost)
    node.prevLeft = rect.left + scrollLeft
    node.prevTop = rect.top + scrollTop
  }
  return () => {
    stopNodeSprings(node)
    trackedNodes.delete(el)
    cleanupResizeSubscriptionIfUnused()
  }
}

export function updateSpringReflowNode(
  el: HTMLElement,
  options: SpringReflowOptions = {},
): void {
  const node = trackedNodes.get(el)
  if (!node) return
  node.config = resolveSpringConfig(options.spring)
  node.jumpThreshold = options.jumpThreshold ?? 36
  node.disabled = Boolean(options.disabled)
  if (node.disabled) stopNodeSprings(node)
}

export function triggerSpringReflowCheck(el?: HTMLElement, force = true): void {
  if (el) {
    const node = trackedNodes.get(el)
    if (node) node.pendingForce = force
  } else {
    for (const node of trackedNodes.values()) node.pendingForce = force
  }
  // Evaluate synchronously before browser paint (when called from useLayoutEffect)
  // so the FLIP inverse translate3d lands with zero 1-frame flash, then keep
  // sampling briefly for any follow-up layout settle.
  if (typeof performance !== 'undefined') {
    runCoordinatorFrame(performance.now())
  }
  scheduleCoordinator(180)
}
