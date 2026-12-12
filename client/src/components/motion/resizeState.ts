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
// Discrete Batched GPU-Transform FLIP Coordinator (zero continuous rAF polling)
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
  trackedParent: TrackedNode | null
  depth: number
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
let orderedNodes: TrackedNode[] = []
let topologyDirty = false
let microtaskScheduled = false
let baselineRefreshOnly = false
let resizeUnsub: (() => void) | null = null
let tierUnsub: (() => void) | null = null

function resolveSpringConfig(preset: SpringPresetName | MotionSpringPreset | undefined): SpringConfig {
  if (!preset) return SPRING_REFLOW
  return typeof preset === 'string' ? SPRING_PRESETS[preset] : preset
}

function findScrollHost(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>('.la-pluma-scroll-host')
}

function getScrollOrigin(scrollHost: HTMLElement | null): { originLeft: number; originTop: number } {
  if (scrollHost) {
    const hostRect = scrollHost.getBoundingClientRect()
    return {
      originLeft: hostRect.left - scrollHost.scrollLeft,
      originTop: hostRect.top - scrollHost.scrollTop,
    }
  }
  if (typeof window !== 'undefined') {
    return {
      originLeft: -(window.scrollX || 0),
      originTop: -(window.scrollY || 0),
    }
  }
  return { originLeft: 0, originTop: 0 }
}

/**
 * Recomputes cached ancestor links and parent-before-child ordering ONLY when
 * tracked node membership changes, avoiding per-frame DOM parent walks.
 */
function ensureTopology() {
  if (!topologyDirty) return
  topologyDirty = false
  for (const node of trackedNodes.values()) {
    let parent: TrackedNode | null = null
    let cur = node.el.parentElement
    while (cur) {
      const candidate = trackedNodes.get(cur)
      if (candidate) {
        parent = candidate
        break
      }
      cur = cur.parentElement
    }
    node.trackedParent = parent
  }
  for (const node of trackedNodes.values()) {
    let depth = 0
    let p = node.trackedParent
    while (p) {
      depth += 1
      p = p.trackedParent
    }
    node.depth = depth
  }
  orderedNodes = [...trackedNodes.values()].sort((a, b) => a.depth - b.depth)
}

function getAncestorTransformOffset(node: TrackedNode): { ax: number; ay: number } {
  let ax = 0
  let ay = 0
  let parent = node.trackedParent
  while (parent) {
    ax += parent.x
    ay += parent.y
    parent = parent.trackedParent
  }
  return { ax, ay }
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

function isShellCollapsing(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.shellCollapsing === 'true'
}

function runCoordinatorPass(silentBaselineOnly = false) {
  if (trackedNodes.size === 0) return
  ensureTopology()

  const reduced = prefersReducedMotion()
  const suppressFlip = silentBaselineOnly || isShellCollapsing()
  const hasRealLayout = typeof document !== 'undefined' && document.body.offsetWidth > 0

  // Phase 1: Pure READ pass across visible tracked nodes (1 layout total, zero DOM writes).
  const snapshots: Array<{
    node: TrackedNode
    visible: boolean
    layoutLeft: number
    layoutTop: number
  }> = []

  const originCache = new Map<HTMLElement | null, { originLeft: number; originTop: number }>()

  for (const node of orderedNodes) {
    if (!node.el.isConnected) continue
    // Skip nodes inside hidden <Activity mode="hidden"> subtrees BEFORE getBoundingClientRect().
    if (hasRealLayout && node.el.offsetParent === null && node.el.style.position !== 'fixed') {
      snapshots.push({ node, visible: false, layoutLeft: 0, layoutTop: 0 })
      continue
    }
    const rect = node.el.getBoundingClientRect()
    if (rect.width <= 0 && rect.height <= 0) {
      snapshots.push({ node, visible: false, layoutLeft: 0, layoutTop: 0 })
      continue
    }
    if (!node.scrollHost || !node.scrollHost.isConnected) {
      node.scrollHost = findScrollHost(node.el)
    }
    let origin = originCache.get(node.scrollHost)
    if (!origin) {
      origin = getScrollOrigin(node.scrollHost)
      originCache.set(node.scrollHost, origin)
    }
    const { ax, ay } = getAncestorTransformOffset(node)
    snapshots.push({
      node,
      visible: true,
      layoutLeft: rect.left - origin.originLeft - node.x - ax,
      layoutTop: rect.top - origin.originTop - node.y - ay,
    })
  }

  // Phase 1.5: Compute ancestor-relative deltas in parent-before-child order.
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

    if (node.disabled || reduced || node.needsBaseline || suppressFlip) {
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

      let ancestorDx = 0
      let ancestorDy = 0
      let parent = node.trackedParent
      while (parent) {
        const pd = appliedDeltas.get(parent)
        if (pd) {
          ancestorDx += pd.dx
          ancestorDy += pd.dy
        }
        parent = parent.trackedParent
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
}

/**
 * Coalesces all `useLayoutEffect` registrations and discrete breakpoint/dependency
 * triggers from a single commit into ONE pre-paint microtask read-then-write pass.
 */
function scheduleBatchedMicrotaskFlush(silentBaselineOnly = false) {
  if (!silentBaselineOnly) {
    baselineRefreshOnly = false
  } else if (!microtaskScheduled) {
    baselineRefreshOnly = true
  }
  if (microtaskScheduled) return
  microtaskScheduled = true
  queueMicrotask(() => {
    const silent = baselineRefreshOnly
    microtaskScheduled = false
    baselineRefreshOnly = false
    runCoordinatorPass(silent)
  })
}

/**
 * Silently updates cached FLIP baselines without launching springs. Used when
 * another spring (e.g. sidebar `--shell-collapse`) or continuous window drag
 * has already moved cards smoothly to their settled coordinates.
 */
export function refreshSpringReflowBaselines(): void {
  if (trackedNodes.size === 0) return
  scheduleBatchedMicrotaskFlush(true)
}

function ensureGlobalSubscriptions() {
  if (typeof window === 'undefined') return
  if (!resizeUnsub) {
    // Zero continuous rAF polling during live drag: once dragging settles,
    // silently sync baselines so smoothly dragged or sidebar-slid cards never
    // fire a delayed second bounce 140ms after release.
    resizeUnsub = subscribeWindowResizing(() => {
      if (!isWindowResizing()) {
        scheduleBatchedMicrotaskFlush(true)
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
        scheduleBatchedMicrotaskFlush()
      }
    })
  }
}

function cleanupGlobalSubscriptionsIfUnused() {
  if (trackedNodes.size > 0) return
  orderedNodes = []
  topologyDirty = false
  microtaskScheduled = false
  baselineRefreshOnly = false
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
    trackedParent: null,
    depth: 0,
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
  topologyDirty = true
  ensureGlobalSubscriptions()
  scheduleBatchedMicrotaskFlush()
  return () => {
    stopNodeSprings(node)
    trackedNodes.delete(el)
    topologyDirty = true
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
  scheduleBatchedMicrotaskFlush()
}
