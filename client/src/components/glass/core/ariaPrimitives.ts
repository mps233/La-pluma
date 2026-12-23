import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'

// ============================================================================
// 1. useControllableState
// ============================================================================

export interface UseControllableStateOptions<T> {
  value?: T
  defaultValue: T
  onChange?: (next: T) => void
}

export function useControllableState<T>({
  value,
  defaultValue,
  onChange,
}: UseControllableStateOptions<T>): readonly [T, (next: T | ((prev: T) => T)) => void] {
  const [uncontrolled, setUncontrolled] = useState<T>(defaultValue)
  const isControlled = value !== undefined
  const current = isControlled ? value : uncontrolled

  const currentRef = useRef(current)
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    currentRef.current = current
  }, [current])
  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  const setValue = useCallback(
    (nextOrUpdater: T | ((prev: T) => T)) => {
      const prev = currentRef.current
      const next =
        typeof nextOrUpdater === 'function'
          ? (nextOrUpdater as (prev: T) => T)(prev)
          : nextOrUpdater
      if (!isControlled) {
        setUncontrolled(next)
      }
      if (!Object.is(prev, next)) {
        currentRef.current = next
        onChangeRef.current?.(next)
      }
    },
    [isControlled],
  )

  return [current, setValue] as const
}

// ============================================================================
// 2. useRovingFocus (Radiogroup, Toolbar, Menu, Listbox, Sidebar)
// ============================================================================

export type RovingOrientation = 'horizontal' | 'vertical' | 'both'

export interface UseRovingFocusOptions {
  count: number
  activeIndex: number
  onActiveIndexChange?: (index: number) => void
  orientation?: RovingOrientation
  loop?: boolean
  /** Move active selection along with arrow focus (default true for radiogroups, false for toolbars/menus). */
  activateOnFocus?: boolean
  isDisabled?: (index: number) => boolean
  onTypeahead?: (char: string) => number
}

export interface RovingItemProps {
  ref: (node: HTMLElement | null) => void
  tabIndex: number
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void
  onFocus: () => void
}

export interface UseRovingFocusResult {
  focusedIndex: number
  focusIndex: (index: number) => void
  getItemProps: (index: number) => RovingItemProps
  handleKeyDown: (event: ReactKeyboardEvent<HTMLElement>, index: number) => void
}

function findNextEnabledIndex(
  count: number,
  start: number,
  step: 1 | -1,
  loop: boolean,
  isDisabled?: (index: number) => boolean,
): number {
  if (count <= 0) return -1
  let idx = start
  for (let i = 0; i < count; i += 1) {
    idx += step
    if (loop) {
      idx = ((idx % count) + count) % count
    } else if (idx < 0 || idx >= count) {
      return -1
    }
    if (!isDisabled?.(idx)) return idx
  }
  return -1
}

function findEdgeEnabledIndex(
  count: number,
  fromEnd: boolean,
  isDisabled?: (index: number) => boolean,
): number {
  if (count <= 0) return -1
  if (fromEnd) {
    for (let i = count - 1; i >= 0; i -= 1) {
      if (!isDisabled?.(i)) return i
    }
    return -1
  }
  for (let i = 0; i < count; i += 1) {
    if (!isDisabled?.(i)) return i
  }
  return -1
}

export function useRovingFocus(options: UseRovingFocusOptions): UseRovingFocusResult {
  const {
    count,
    activeIndex,
    onActiveIndexChange,
    orientation = 'horizontal',
    loop = true,
    activateOnFocus = true,
    isDisabled,
    onTypeahead,
  } = options

  const itemsRef = useRef<Array<HTMLElement | null>>([])
  const [internalFocused, setInternalFocused] = useState<number>(activeIndex >= 0 ? activeIndex : 0)

  const fallbackIndex = findEdgeEnabledIndex(count, false, isDisabled)
  const effectiveFocused = (() => {
    if (activeIndex >= 0 && activeIndex < count && !isDisabled?.(activeIndex)) {
      return activateOnFocus ? activeIndex : (internalFocused >= 0 && internalFocused < count && !isDisabled?.(internalFocused) ? internalFocused : activeIndex)
    }
    if (internalFocused >= 0 && internalFocused < count && !isDisabled?.(internalFocused)) {
      return internalFocused
    }
    return fallbackIndex
  })()

  const focusIndex = useCallback(
    (index: number) => {
      if (index < 0 || index >= count || isDisabled?.(index)) return
      setInternalFocused(index)
      if (activateOnFocus) {
        onActiveIndexChange?.(index)
      }
      itemsRef.current[index]?.focus({ preventScroll: true })
    },
    [activateOnFocus, count, isDisabled, onActiveIndexChange],
  )

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>, index: number) => {
      const allowH = orientation === 'horizontal' || orientation === 'both'
      const allowV = orientation === 'vertical' || orientation === 'both'
      let target = -1

      if ((allowH && event.key === 'ArrowRight') || (allowV && event.key === 'ArrowDown')) {
        target = findNextEnabledIndex(count, index, 1, loop, isDisabled)
      } else if ((allowH && event.key === 'ArrowLeft') || (allowV && event.key === 'ArrowUp')) {
        target = findNextEnabledIndex(count, index, -1, loop, isDisabled)
      } else if (event.key === 'Home') {
        target = findEdgeEnabledIndex(count, false, isDisabled)
      } else if (event.key === 'End') {
        target = findEdgeEnabledIndex(count, true, isDisabled)
      } else if (
        onTypeahead
        && event.key.length === 1
        && !event.ctrlKey
        && !event.metaKey
        && !event.altKey
      ) {
        target = onTypeahead(event.key)
      }

      if (target >= 0 && target < count && !isDisabled?.(target)) {
        event.preventDefault()
        focusIndex(target)
      }
    },
    [count, focusIndex, isDisabled, loop, onTypeahead, orientation],
  )

  const getItemProps = useCallback(
    (index: number): RovingItemProps => ({
      ref: (node: HTMLElement | null) => {
        itemsRef.current[index] = node
      },
      tabIndex: index === effectiveFocused ? 0 : -1,
      onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => handleKeyDown(event, index),
      onFocus: () => {
        if (!isDisabled?.(index)) {
          setInternalFocused(index)
        }
      },
    }),
    [effectiveFocused, handleKeyDown, isDisabled],
  )

  return {
    focusedIndex: effectiveFocused,
    focusIndex,
    getItemProps,
    handleKeyDown,
  }
}

// ============================================================================
// 3. useAnchoredOverlay (Viewport-Clamped Positioning + Outside Click + Escape)
// ============================================================================

export type OverlayPlacement = 'bottom' | 'top'
export type OverlayAlign = 'start' | 'center' | 'end'

export interface AnchoredOverlayPosition {
  x: number
  y: number
  placement: OverlayPlacement
  align: OverlayAlign
  availableWidth: number
  availableHeight: number
  transformOrigin: string
}

export interface UseAnchoredOverlayOptions {
  open: boolean
  onOpenChange: (open: boolean) => void
  anchorRef: RefObject<HTMLElement | null>
  floatingRef: RefObject<HTMLElement | null>
  placement?: OverlayPlacement
  align?: OverlayAlign
  offset?: number
  viewportPadding?: number
  closeOnOutsidePress?: boolean
  closeOnEscape?: boolean
  restoreFocusOnClose?: boolean
  /** Synchronously write fixed left/top/transformOrigin to floatingRef inside useLayoutEffect before animation starts. */
  applyToDOM?: boolean
}

export interface UseAnchoredOverlayResult {
  position: AnchoredOverlayPosition
  positionRef: RefObject<AnchoredOverlayPosition>
  updatePosition: () => void
}

const DEFAULT_POSITION: AnchoredOverlayPosition = {
  x: 0,
  y: 0,
  placement: 'bottom',
  align: 'start',
  availableWidth: 320,
  availableHeight: 480,
  transformOrigin: 'top left',
}

export function computeAnchoredPosition(
  anchorRect: DOMRect,
  floatingSize: { width: number; height: number },
  viewport: { width: number; height: number },
  options: {
    placement: OverlayPlacement
    align: OverlayAlign
    offset: number
    viewportPadding: number
  },
): AnchoredOverlayPosition {
  const { placement: preferred, align, offset, viewportPadding } = options
  const spaceBelow = Math.max(0, viewport.height - anchorRect.bottom - offset - viewportPadding)
  const spaceAbove = Math.max(0, anchorRect.top - offset - viewportPadding)

  let placement: OverlayPlacement = preferred
  if (preferred === 'bottom' && floatingSize.height > spaceBelow && spaceAbove > spaceBelow) {
    placement = 'top'
  } else if (preferred === 'top' && floatingSize.height > spaceAbove && spaceBelow > spaceAbove) {
    placement = 'bottom'
  }

  const availableHeight = Math.max(80, placement === 'bottom' ? spaceBelow : spaceAbove)
  const availableWidth = Math.max(120, viewport.width - viewportPadding * 2)

  let rawX: number
  if (align === 'end') {
    rawX = anchorRect.right - floatingSize.width
  } else if (align === 'center') {
    rawX = anchorRect.left + (anchorRect.width - floatingSize.width) * 0.5
  } else {
    rawX = anchorRect.left
  }

  const maxX = Math.max(viewportPadding, viewport.width - viewportPadding - floatingSize.width)
  const x = Math.max(viewportPadding, Math.min(maxX, rawX))

  const rawY =
    placement === 'bottom'
      ? anchorRect.bottom + offset
      : anchorRect.top - offset - floatingSize.height
  const maxY = Math.max(viewportPadding, viewport.height - viewportPadding - floatingSize.height)
  const y = Math.max(viewportPadding, Math.min(maxY, rawY))

  const originY = placement === 'bottom' ? 'top' : 'bottom'
  const originX = align === 'end' ? 'right' : align === 'center' ? 'center' : 'left'

  return {
    x,
    y,
    placement,
    align,
    availableWidth,
    availableHeight,
    transformOrigin: `${originY} ${originX}`,
  }
}

function getUnscaledAnchorRect(anchor: HTMLElement): DOMRect {
  const rect = anchor.getBoundingClientRect()
  const layoutW = anchor.offsetWidth
  const layoutH = anchor.offsetHeight
  if (
    layoutW > 0
    && layoutH > 0
    && (Math.abs(rect.width - layoutW) > 0.5 || Math.abs(rect.height - layoutH) > 0.5)
  ) {
    const cx = rect.left + rect.width * 0.5
    const cy = rect.top + rect.height * 0.5
    if (typeof DOMRect === 'function') {
      return new DOMRect(cx - layoutW * 0.5, cy - layoutH * 0.5, layoutW, layoutH)
    }
    return {
      x: cx - layoutW * 0.5,
      y: cy - layoutH * 0.5,
      left: cx - layoutW * 0.5,
      top: cy - layoutH * 0.5,
      right: cx + layoutW * 0.5,
      bottom: cy + layoutH * 0.5,
      width: layoutW,
      height: layoutH,
      toJSON: () => ({}),
    } as DOMRect
  }
  return rect
}

export function useAnchoredOverlay(options: UseAnchoredOverlayOptions): UseAnchoredOverlayResult {
  const {
    open,
    onOpenChange,
    anchorRef,
    floatingRef,
    placement = 'bottom',
    align = 'start',
    offset = 8,
    viewportPadding = 8,
    closeOnOutsidePress = true,
    closeOnEscape = true,
    restoreFocusOnClose = true,
    applyToDOM = false,
  } = options

  const [position, setPosition] = useState<AnchoredOverlayPosition>(() => {
    const originY = placement === 'bottom' ? 'top' : 'bottom'
    const originX = align === 'end' ? 'right' : align === 'center' ? 'center' : 'left'
    return {
      ...DEFAULT_POSITION,
      placement,
      align,
      transformOrigin: `${originY} ${originX}`,
    }
  })
  const positionRef = useRef<AnchoredOverlayPosition>(position)
  const onOpenChangeRef = useRef(onOpenChange)
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return
    const anchor = anchorRef.current
    const floating = floatingRef.current
    if (!anchor) return
    if (floating?.hasAttribute('data-morphing')) return

    const anchorRect = getUnscaledAnchorRect(anchor)
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const spaceBelow = Math.max(0, viewport.height - anchorRect.bottom - offset - viewportPadding)
    const spaceAbove = Math.max(0, anchorRect.top - offset - viewportPadding)
    const prelimAvailableWidth = Math.max(120, viewport.width - viewportPadding * 2)
    const prelimAvailableHeight = Math.max(80, placement === 'bottom' ? Math.max(spaceBelow, spaceAbove) : Math.max(spaceAbove, spaceBelow))

    if (floating) {
      floating.style.setProperty('--available-width', `${Math.round(prelimAvailableWidth)}px`)
      floating.style.setProperty('--available-height', `${Math.round(prelimAvailableHeight)}px`)
    }

    const measureFloating = () => {
      const floatingRect = floating?.getBoundingClientRect()
      return {
        width: floating?.offsetWidth || floatingRect?.width || anchorRect.width || 256,
        height: floating?.offsetHeight || floatingRect?.height || 260,
      }
    }

    let next = computeAnchoredPosition(
      anchorRect,
      measureFloating(),
      viewport,
      { placement, align, offset, viewportPadding },
    )

    if (floating) {
      floating.style.setProperty('--available-width', `${Math.round(next.availableWidth)}px`)
      floating.style.setProperty('--available-height', `${Math.round(next.availableHeight)}px`)
      // Re-compute synchronously if clamping --available-height changed the panel's layout height
      // (prevents top-flipped popups from spawning too high on Frame 0 before ResizeObserver runs).
      if (Math.abs(next.availableHeight - prelimAvailableHeight) > 1) {
        next = computeAnchoredPosition(
          anchorRect,
          measureFloating(),
          viewport,
          { placement, align, offset, viewportPadding },
        )
      }
      if (applyToDOM) {
        floating.style.left = `${Math.round(next.x)}px`
        floating.style.top = `${Math.round(next.y)}px`
        floating.style.setProperty('transform-origin', next.transformOrigin)
        floating.style.removeProperty('visibility')
      }
    }

    positionRef.current = next
    setPosition((prev) =>
      prev.x === next.x
      && prev.y === next.y
      && prev.placement === next.placement
      && prev.availableWidth === next.availableWidth
      && prev.availableHeight === next.availableHeight
      && prev.transformOrigin === next.transformOrigin
        ? prev
        : next,
    )
  }, [align, anchorRef, applyToDOM, floatingRef, offset, placement, viewportPadding])

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return
    updatePosition()
    const raf = requestAnimationFrame(updatePosition)
    window.addEventListener('resize', updatePosition, { passive: true })
    window.addEventListener('scroll', updatePosition, { capture: true, passive: true })

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(updatePosition)
      if (anchorRef.current) ro.observe(anchorRef.current)
      if (floatingRef.current) ro.observe(floatingRef.current)
    }

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, { capture: true })
      ro?.disconnect()
    }
  }, [anchorRef, floatingRef, open, updatePosition])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return

    const handlePointerDown = (event: PointerEvent) => {
      if (!closeOnOutsidePress) return
      const target = event.target as Node | null
      const path = typeof event.composedPath === 'function' ? event.composedPath() : []
      const anchor = anchorRef.current
      const floating = floatingRef.current
      if (anchor && (anchor.contains(target) || path.includes(anchor))) return
      if (floating && (floating.contains(target) || path.includes(floating))) return
      onOpenChangeRef.current(false)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!closeOnEscape || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onOpenChangeRef.current(false)
      if (restoreFocusOnClose) {
        anchorRef.current?.focus()
      }
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [anchorRef, closeOnEscape, closeOnOutsidePress, floatingRef, open, restoreFocusOnClose])

  return { position, positionRef, updatePosition }
}

// ============================================================================
// 4. useDialogTrap (Focus Trap, [data-autofocus], Escape & Cmd+., Inert, Restore)
// ============================================================================

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const inertCounts = new WeakMap<Element, number>()

function isElementFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false
  if (el.closest('[inert]')) return false
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
  return true
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isElementFocusable)
}

function findBodyTopAncestor(el: HTMLElement): Element | null {
  let current: Element | null = el
  while (current && current.parentElement && current.parentElement !== document.body) {
    current = current.parentElement
  }
  return current?.parentElement === document.body ? current : null
}

function acquireInertSiblings(container: HTMLElement): () => void {
  if (typeof document === 'undefined' || !document.body) return () => {}
  const topAncestor = findBodyTopAncestor(container)
  const marked: Element[] = []

  for (const child of Array.from(document.body.children)) {
    if (child === topAncestor || child.id === 'lg-optics-defs') continue
    if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue
    const prevCount = inertCounts.get(child) ?? 0
    if (prevCount === 0 && child.hasAttribute('inert')) {
      // Preserve pre-existing inert elements without taking ownership.
      continue
    }
    inertCounts.set(child, prevCount + 1)
    child.setAttribute('inert', '')
    marked.push(child)
  }

  return () => {
    for (const child of marked) {
      const nextCount = (inertCounts.get(child) ?? 1) - 1
      if (nextCount <= 0) {
        inertCounts.delete(child)
        child.removeAttribute('inert')
      } else {
        inertCounts.set(child, nextCount)
      }
    }
  }
}

export interface UseDialogTrapOptions {
  open: boolean
  containerRef: RefObject<HTMLElement | null>
  initialFocus?: RefObject<HTMLElement | null>
  dismissible?: boolean
  closeOnOutsidePress?: boolean
  onDismiss?: () => void
}

export interface UseDialogTrapResult {
  handleBackdropPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
}

export function useDialogTrap(options: UseDialogTrapOptions): UseDialogTrapResult {
  const {
    open,
    containerRef,
    initialFocus,
    dismissible = true,
    closeOnOutsidePress = true,
    onDismiss,
  } = options

  const onDismissRef = useRef(onDismiss)
  useEffect(() => {
    onDismissRef.current = onDismiss
  }, [onDismiss])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const container = containerRef.current
    if (!container) return

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const releaseInert = acquireInertSiblings(container)

    // Initial focus priority: initialFocus -> [data-autofocus] -> first focusable -> container
    const autofocusTarget =
      initialFocus?.current
      ?? container.querySelector<HTMLElement>('[data-autofocus]')
      ?? getFocusableElements(container)[0]
      ?? container

    if (autofocusTarget === container && !container.hasAttribute('tabindex')) {
      container.setAttribute('tabindex', '-1')
    }
    autofocusTarget.focus({ preventScroll: true })

    const handleKeyDown = (event: KeyboardEvent) => {
      // Escape or macOS Cmd+.
      const isDismissKey = event.key === 'Escape' || (event.metaKey && event.key === '.')
      if (isDismissKey) {
        event.preventDefault()
        event.stopPropagation()
        if (dismissible) {
          onDismissRef.current?.()
        }
        return
      }

      if (event.key !== 'Tab') return
      const focusables = getFocusableElements(container)
      if (focusables.length === 0) {
        event.preventDefault()
        container.focus()
        return
      }

      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      const active = document.activeElement

      if (event.shiftKey) {
        if (active === first || !container.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !container.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      releaseInert()
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true })
      }
    }
  }, [containerRef, dismissible, initialFocus, open])

  const handleBackdropPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!dismissible || !closeOnOutsidePress) return
      if (event.target === event.currentTarget) {
        onDismissRef.current?.()
      }
    },
    [closeOnOutsidePress, dismissible],
  )

  return { handleBackdropPointerDown }
}
