/**
 * Shared spring-physics motion primitives and resize-performance hooks.
 * Kept out of `components/common/index.ts` so entry chunks stay lean and
 * `designGuardBoundary.test.ts` remains clean.
 */

export {
  SPRING_SHELL,
  SPRING_REFLOW,
  SPRING_PRESENCE,
  SPRING_SNAPPY,
  SPRING_COLLAPSE,
  SPRING_REDUCED,
  SPRING_PRESETS,
  VIEWPORT_BREAKPOINTS,
  createSpring,
  springFrom,
  resolveSpringTransition,
  prefersReducedMotion,
  isWindowResizing,
  ensureWindowResizeTracker,
  subscribeWindowResizing,
  getViewportTier,
  subscribeViewportTier,
  subscribeMediaQuery,
  getMediaQuerySnapshot,
  type Spring,
  type SpringConfig,
  type MotionSpringPreset,
  type ReducedMotionTransition,
  type SpringTransition,
  type SpringPresetName,
  type ViewportTier,
} from '@/lib/spring'

export {
  useWindowResizing,
  useViewportTier,
  useMediaQuery,
  useBreakpointReflowKey,
  useSpringTransition,
  registerSpringReflowNode,
  updateSpringReflowNode,
  triggerSpringReflowCheck,
  refreshSpringReflowBaselines,
  type SpringReflowOptions,
} from './resizeState'

export {
  SpringMotionProvider,
  SpringLayoutGroup,
  SpringPresence,
  SpringPanelTransition,
  SpringReflow,
  SpringCard,
  SpringItem,
  type SpringMotionProviderProps,
  type SpringLayoutGroupProps,
  type SpringPresenceProps,
  type SpringPresencePreset,
  type SpringPanelTransitionProps,
  type SpringReflowProps,
} from './SpringMotion'
