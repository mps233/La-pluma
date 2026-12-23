import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react'
import {
  AnimatePresence,
  LayoutGroup,
  MotionConfig,
  motion,
  useReducedMotion,
  type TargetAndTransition,
} from 'framer-motion'
import {
  SPRING_REFLOW,
  ensureWindowResizeTracker,
  resolveSpringTransition,
  type MotionSpringPreset,
  type SpringPresetName,
} from '@/lib/spring'
import {
  refreshSpringReflowBaselines,
  registerSpringReflowNode,
  triggerSpringReflowCheck,
  updateSpringReflowNode,
} from './resizeState'

export type SpringPresencePreset =
  | 'fadeSlide'
  | 'scaleFade'
  | 'slideUp'
  | 'slideDown'
  | 'slideLeft'
  | 'slideRight'
  | 'inlineLabel'
  | 'collapse'

interface PresenceStates {
  initial: TargetAndTransition
  animate: TargetAndTransition
  exit: TargetAndTransition
  baseStyle?: CSSProperties
}

const PRESENCE_PRESETS: Record<SpringPresencePreset, PresenceStates> = {
  fadeSlide: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
  },
  scaleFade: {
    initial: { opacity: 0, scale: 0.95 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.95 },
  },
  slideUp: {
    initial: { opacity: 0, y: 14, scale: 0.98 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: 14, scale: 0.98 },
  },
  slideDown: {
    initial: { opacity: 0, y: -10, scale: 0.98 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -10, scale: 0.98 },
  },
  slideLeft: {
    initial: { opacity: 0, x: 12 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: 12 },
  },
  slideRight: {
    initial: { opacity: 0, x: -12 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: -12 },
  },
  inlineLabel: {
    initial: { opacity: 0, x: -6, width: 0 },
    animate: { opacity: 1, x: 0, width: 'auto' },
    exit: { opacity: 0, x: -6, width: 0 },
    baseStyle: { display: 'inline-block', overflow: 'hidden', whiteSpace: 'nowrap' },
  },
  collapse: {
    initial: { opacity: 0, height: 0, overflow: 'hidden' },
    animate: { opacity: 1, height: 'auto', transitionEnd: { overflow: 'visible' } },
    exit: { opacity: 0, height: 0, overflow: 'hidden' },
    baseStyle: { flexShrink: 0 },
  },
}

const REDUCED_PRESENCE: PresenceStates = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
}

export interface SpringMotionProviderProps {
  children: ReactNode
  /** Default resize settle debounce in ms for `html[data-window-resizing]`. */
  resizeSettleMs?: number
}

/**
 * Root motion provider configuring Framer Motion with `reducedMotion="user"`
 * and activating the global `html[data-window-resizing="true"]` performance marker.
 */
export function SpringMotionProvider({
  children,
  resizeSettleMs,
}: SpringMotionProviderProps) {
  useEffect(() => ensureWindowResizeTracker(resizeSettleMs), [resizeSettleMs])

  return (
    <MotionConfig reducedMotion="user" transition={SPRING_REFLOW}>
      {children}
    </MotionConfig>
  )
}

export interface SpringLayoutGroupProps {
  id?: string
  inherit?: boolean | 'id'
  children: ReactNode
}

export function SpringLayoutGroup({
  id,
  inherit = true,
  children,
}: SpringLayoutGroupProps) {
  return (
    <LayoutGroup id={id} inherit={inherit}>
      {children}
    </LayoutGroup>
  )
}

export interface SpringPresenceProps {
  show: boolean
  children: ReactNode
  preset?: SpringPresencePreset
  spring?: SpringPresetName | MotionSpringPreset
  mode?: 'sync' | 'popLayout' | 'wait'
  initial?: boolean
  as?: 'div' | 'span' | 'section' | 'aside' | 'nav' | 'header' | 'footer'
  className?: string
  style?: CSSProperties
  id?: string
  role?: string
  'aria-label'?: string
  'aria-hidden'?: boolean
  presenceKey?: string
}

const MOTION_TAGS = {
  div: motion.div,
  span: motion.span,
  section: motion.section,
  aside: motion.aside,
  nav: motion.nav,
  header: motion.header,
  footer: motion.footer,
} as const

/**
 * Spring-physics mount/unmount presence primitive built on `AnimatePresence`.
 * Supports `inlineLabel` (nav label slide+width collapse), `slideUp` (mobile dock),
 * `scaleFade`, `fadeSlide`, `collapse`, and automatic `prefers-reduced-motion` handling.
 */
export function SpringPresence({
  show,
  children,
  preset = 'fadeSlide',
  spring = 'presence',
  mode = 'sync',
  initial = false,
  as = 'div',
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  presenceKey = 'spring-presence',
}: SpringPresenceProps) {
  const reduced = Boolean(useReducedMotion())
  const transition = resolveSpringTransition(spring, reduced)
  const states = reduced ? REDUCED_PRESENCE : PRESENCE_PRESETS[preset]
  const MotionTag = MOTION_TAGS[as]
  const mergedStyle = states.baseStyle ? { ...states.baseStyle, ...style } : style

  return (
    <AnimatePresence initial={initial} mode={mode}>
      {show && (
        <MotionTag
          key={presenceKey}
          id={id}
          role={role}
          aria-label={ariaLabel}
          aria-hidden={ariaHidden}
          className={className}
          style={mergedStyle}
          initial={states.initial}
          animate={states.animate}
          exit={states.exit}
          transition={transition}
        >
          {children}
        </MotionTag>
      )}
    </AnimatePresence>
  )
}

export interface SpringPanelTransitionProps {
  panelKey: string
  children: ReactNode
  spring?: SpringPresetName | MotionSpringPreset
  className?: string
  style?: CSSProperties
  initial?: boolean
}

interface SpringPanelItemProps {
  animateEnter: boolean
  className?: string
  style?: CSSProperties
  children: ReactNode
}

function SpringPanelItem({
  animateEnter,
  className = '',
  style,
  children,
}: SpringPanelItemProps) {
  const [entering, setEntering] = useState(animateEnter)

  useEffect(() => {
    if (!entering) return
    const timer = window.setTimeout(() => setEntering(false), 220)
    return () => window.clearTimeout(timer)
  }, [entering])

  const enterClass = entering ? 'spring-panel-enter' : ''

  return (
    <div
      className={`${enterClass}${enterClass && className ? ' ' : ''}${className}`.trim() || undefined}
      style={style}
      onAnimationEnd={event => {
        if (event.target !== event.currentTarget || event.animationName !== 'spring-panel-enter') return
        setEntering(false)
        refreshSpringReflowBaselines()
      }}
    >
      {children}
    </div>
  )
}

/**
 * Smooth opacity cross-fade when switching between workspace panels or tabs.
 * Respects `initial = false` so first page mount never plays a panel entrance,
 * mounts the next panel immediately on switch (zero exit-wait stall), and drops
 * its one-shot CSS class after settling so React Activity reconnects leave
 * already-shown panels at rest.
 */
export function SpringPanelTransition({
  panelKey,
  children,
  className,
  style,
  initial = false,
}: SpringPanelTransitionProps) {
  const reduced = Boolean(useReducedMotion())
  const [hasSwitched, setHasSwitched] = useState(false)
  const [lastKey, setLastKey] = useState(panelKey)
  if (lastKey !== panelKey) {
    setLastKey(panelKey)
    setHasSwitched(true)
  }
  const animateEnter = !reduced && (initial || hasSwitched)

  return (
    <SpringPanelItem
      key={panelKey}
      animateEnter={animateEnter}
      className={className}
      style={style}
    >
      {children}
    </SpringPanelItem>
  )
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return
  if (typeof ref === 'function') {
    ref(value)
  } else {
    ;(ref as { current: T | null }).current = value
  }
}

export interface SpringReflowProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'li'
  spring?: SpringPresetName | MotionSpringPreset
  /** Trigger a spring FLIP check whenever this value changes (e.g. sidebar state, filter, count). */
  layoutDependency?: unknown
  /** Single-frame px jump threshold for automatic breakpoint/container-query FLIP (default 36). */
  jumpThreshold?: number
  /** Subscribe to discrete viewport breakpoint tier crossings (default true). */
  watchBreakpoints?: boolean
  /** Disable FLIP animation while keeping the wrapper element. */
  disabled?: boolean
  ref?: Ref<HTMLElement>
}

/**
 * Zero-drag-lag, GPU-transform spring FLIP wrapper for cards and responsive panels.
 *
 * - During continuous window dragging within the same column layout, applies ZERO transforms
 *   so cards resize 1:1 with the cursor at 60/120fps without rubber-banding.
 * - The instant a responsive breakpoint, container query, or `layoutDependency` moves the
 *   element to a new slot (e.g. 4-col <-> 2-col or stacking), flies it smoothly into place
 *   with real damped, velocity-preserving, interruptible spring physics.
 */
export function SpringReflow({
  as = 'div',
  spring = 'reflow',
  layoutDependency,
  jumpThreshold = 36,
  watchBreakpoints = true,
  disabled = false,
  className = '',
  ref,
  children,
  ...rest
}: SpringReflowProps) {
  const localRef = useRef<HTMLElement | null>(null)
  const prevDepRef = useRef(layoutDependency)
  const hasMountedRef = useRef(false)

  const setMergedRef = useCallback(
    (node: HTMLElement | null) => {
      localRef.current = node
      assignRef(ref, node)
    },
    [ref],
  )

  useLayoutEffect(() => {
    const el = localRef.current
    if (!el) return
    return registerSpringReflowNode(el, { spring, jumpThreshold, watchBreakpoints, disabled })
    // Intentionally register/unregister on mount; option updates are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const el = localRef.current
    if (!el) return
    updateSpringReflowNode(el, { spring, jumpThreshold, watchBreakpoints, disabled })
  }, [spring, jumpThreshold, watchBreakpoints, disabled])

  useLayoutEffect(() => {
    const el = localRef.current
    if (!hasMountedRef.current) {
      hasMountedRef.current = true
      prevDepRef.current = layoutDependency
      return
    }
    const depChanged = !Object.is(prevDepRef.current, layoutDependency)
    prevDepRef.current = layoutDependency
    if (depChanged && el && !disabled) {
      triggerSpringReflowCheck(el, true)
    }
  }, [layoutDependency, disabled])

  const mergedClassName = className ? `spring-reflow-item ${className}` : 'spring-reflow-item'
  const Tag = as

  return (
    <Tag {...rest} ref={setMergedRef as never} className={mergedClassName}>
      {children}
    </Tag>
  )
}

export function SpringCard(props: SpringReflowProps) {
  return <SpringReflow {...props} />
}

export function SpringItem(props: SpringReflowProps) {
  return <SpringReflow {...props} />
}
