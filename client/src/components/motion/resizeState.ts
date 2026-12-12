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
  watchBreakpoints?: boolean
  disabled?: boolean
}

interface TrackedNode {
  el: HTMLElement
  config: SpringConfig
  jumpThreshold: number
  watchBreakpoints: boolean
  disabled: boolean
  scrollHost: HTMLElement | null
  prevLeft: number | null
  prevTop: number | null
  x: number
  y: number
  springX: Spring | null
  springY: Spring | null
  pendingForce: boolean
  needsBaseline: boolean
}

const trackedNodes = new Map<HTMLElement, TrackedNode>()
let coordinatorRaf = 0
let coordinatorTailUntil = 0
let microtaskScheduled = false
let resizeUnsub: (() => void) | null = null
let tierUnsub: (() => void) | null = null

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

function findTrackedParent(el: HTMLElement): TrackedNode | null {
  let cur = el.parentElement
  while (cur) {
    const parentNode = trackedNodes.get(cur)
    if (parentNode) return parentNode
    cur = cur.parentElement
  }
  return null
}

function getAncestorTransformOffset(node: TrackedNode): { ax: number; ay: number; depth: number } {
  let ax = 0
  let ay = 0
  let depth = 0
  let parent = findTrackedParent(node.el)
  while (parent) {
    ax += parent.x
    ay += parent.y
    depth += 1
    parent = findTrackedParent(parent.el)
  }
  return { ax, ay, depth }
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
  const next = `translate3d(${node.x.toFixed(2)}px, ${node.y.toFixed(2)}px, 0)`
  if (node.el.style.transform !== next) {
    node.el.style.transform = next
  }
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

  // Phase 1: Pure READ pass across ALL tracked nodes (1 layout total, zero DOM writes).
  const snapshots: Array<{
    node: TrackedNode
    visible: boolean
    layoutLeft: number
    layoutTop: number
    depth: number
  }> = []

  // Cache scroll offsets per scrollHost so we read scrollLeft/scrollTop once per host.
  const scrollCache = new Map<HTMLElement | null, { scrollLeft: number; scrollTop: number }>()

  for (const node of trackedNodes.values()) {
    if (!node.el.isConnected) continue
    const rect = node.el.getBoundingClientRect()
    if (rect.width <= 0 && rect.height <= 0) {
      snapshots.push({ node, visible: false, layoutLeft: 0, layoutTop: 0, depth: 0 })
      continue
    }
    if (!node.scrollHost || !node.scrollHost.isConnected) {
      node.scrollHost = findScrollHost(node.el)
    }
    let scroll = scrollCache.get(node.scrollHost)
    if (!scroll) {
      scroll = getScrollOffset(node.scrollHost)
      scrollCache.set(node.scrollHost, scroll)
    }
    const { ax, ay, depth } = getAncestorTransformOffset(node)
    snapshots.push({
      node,
      visible: true,
      layoutLeft: rect.left - node.x - ax + scroll.scrollLeft,
      layoutTop: rect.top - node.y - ay + scroll.scrollTop,
      depth,
    })
  }

  // Evaluate ancestors before descendants (React useLayoutEffect registers children
  // before parents, so Map order is bottom-up).
  snapshots.sort((a, b) => a.depth - b.depth)

  // Compute raw layout deltas in Phase 1.5 before any writes, so nested children
  // can subtract their tracked ancestor's delta and avoid double-offsetting.
  const appliedDeltas = new Map<TrackedNode, { dx: number; dy: number }>()
  const pendingWrites: Array<{ node: TrackedNode; dx: number; dy: number }> = []

  for (const snap of snapshots) {
    const { node, visible, layoutLeft, layoutTop } = snap
    if (!visible) {
      node.prevLeft = null
      node.prevTop = null
      node.pendingForce = false
      node.needsBaseline = false
      stopNodeSprings(node)
      continue
    }

    if (node.disabled || reduced || node.needsBaseline) {
      node.prevLeft = layoutLeft
      node.prevTop = layoutTop
      node.pendingForce = false
      node.needsBaseline = false
      if (node.disabled || reduced) stopNodeSprings(node)
      continue
    }

    if (node.prevLeft !== null && node.prevTop !== null) {
      const rawDx = node.prevLeft - layoutLeft
      const rawDy = node.prevTop - layoutTop

      // Subtract any already-scheduled FLIP delta from tracked ancestors so
      // a child card inside a moving column only animates its relative shift.
      let ancestorDx = 0
      let ancestorDy = 0
      let parent = findTrackedParent(node.el)
      while (parent) {
        const pd = appliedDeltas.get(parent)
        if (pd) {
          ancestorDx += pd.dx
          ancestorDy += pd.dy
        }
        parent = findTrackedParent(parent.el)
      }

      const dx = rawDx - ancestorDx
      const dy = rawDy - ancestorDy
      const dist = Math.hypot(dx, dy)
      const isJump = Math.abs(dx) >= node.jumpThreshold || Math.abs(dy) >= node.jumpThreshold
      const shouldFlip = (node.pendingForce && dist >= 2) || isJump

      if (shouldFlip && dist < 4000) {
        appliedDeltas.set(node, { dx, dy })
        pendingWrites.push({ node, dx, dy })
      }
    }

    node.prevLeft = layoutLeft
    node.prevTop = layoutTop
    node.pendingForce = false
  }

  // Phase 2: Pure WRITE pass (only touches elements that actually reflowed).
  for (const { node, dx, dy } of pendingWrites) {
    ensureNodeSprings(node)
    node.springX!.tune(node.config)
    node.springY!.tune(node.config)
    if (Math.abs(dx) >= 0.5) node.springX!.shift(dx)
    if (Math.abs(dy) >= 0.5) node.springY!.shift(dy)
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

/**
 * Coalesces all `useLayoutEffect` registrations and breakpoint/dependency triggers
 * from a single React commit into ONE pre-paint microtask read-then-write pass.
 * Prevents N cards crossing a breakpoint from causing N interleaved forced reflows.
 */
function scheduleBatchedMicrotaskFlush(tailMs = 0) {
  if (tailMs > 0 && typeof performance !== 'undefined') {
    const target = performance.now() + tailMs
    if (target > coordinatorTailUntil) coordinatorTailUntil = target
  }
  if (microtaskScheduled) return
  microtaskScheduled = true
  queueMicrotask(() => {
    microtaskScheduled = false
    if (trackedNodes.size === 0) return
    const now = typeof performance !== 'undefined' ? performance.now() : 0
    runCoordinatorFrame(now)
  })
}

function ensureGlobalSubscriptions() {
  if (typeof window === 'undefined') return
  if (!resizeUnsub) {
    resizeUnsub = subscribeWindowResizing(() => {
      if (isWindowResizing()) {
        scheduleCoordinator(220)
      } else {
        // Sample one tail window after drag settles so late container/media reflows animate cleanly.
        scheduleCoordinator(200)
      }
    })
  }
  if (!tierUnsub) {
    tierUnsub = subscribeViewportTier(() => {
      let hasWatcher = false
      for (const node of trackedNodes.values()) {
        if (node.watchBreakpoints && !node.disabled) {
          node.pendingForce = true
          hasWatcher = true
        }
      }
      if (hasWatcher) {
        scheduleBatchedMicrotaskFlush(180)
      }
    })
  }
}

function cleanupGlobalSubscriptionsIfUnused() {
  if (trackedNodes.size > 0) return
  if (coordinatorRaf) {
    cancelAnimationFrame(coordinatorRaf)
    coordinatorRaf = 0
  }
  coordinatorTailUntil = 0
  microtaskScheduled = false
  resizeUnsub?.()
  resizeUnsub = null
  tierUnsub?.()
  tierUnsub = null
}

export function registerSpringReflowNode(
  el: HTMLElement,
  options: SpringReflowOptions = {},
): () => void {
  const node: TrackedNode = {
    el,
    config: resolveSpringConfig(options.spring),
    jumpThreshold: options.jumpThreshold ?? 36,
    watchBreakpoints: options.watchBreakpoints ?? true,
    disabled: Boolean(options.disabled),
    scrollHost: findScrollHost(el),
    prevLeft: null,
    prevTop: null,
    x: 0,
    y: 0,
    springX: null,
    springY: null,
    pendingForce: false,
    needsBaseline: true,
  }
  trackedNodes.set(el, node)
  ensureGlobalSubscriptions()
  // Batch baseline rect capture across all newly mounted nodes in one microtask
  // before first paint (1 layout total instead of N interleaved reads).
  scheduleBatchedMicrotaskFlush(0)
  return () => {
    stopNodeSprings(node)
    trackedNodes.delete(el)
    cleanupGlobalSubscriptionsIfUnused()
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
  node.watchBreakpoints = options.watchBreakpoints ?? true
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
  // Coalesce all triggers from the current React commit into ONE single
  // read-then-write pass before paint (O(N) instead of O(N²) forced reflows).
  scheduleBatchedMicrotaskFlush(180)
}
