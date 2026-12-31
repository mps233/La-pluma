import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Check } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import {
  getFocusableElements,
  useAnchoredOverlay,
  useControllableState,
  type OverlayAlign,
  type OverlayPlacement,
} from './core/ariaPrimitives'
import { syncScrollEdgeCues, usePopupMorph, type GlassInteractiveMode } from './core/liquidPhysics'
import './glass-overlays.css'

const MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemradio"]:not([disabled]):not([aria-disabled="true"])'

function getMenuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR))
}

function findNextFocusableOutside(trigger: HTMLElement | null, direction: 1 | -1): HTMLElement | null {
  if (!trigger || typeof document === 'undefined' || !document.body) return null
  if (direction < 0) return trigger
  const all = getFocusableElements(document.body).filter((el) => !el.closest('[role="menu"]'))
  const idx = all.indexOf(trigger)
  return idx >= 0 && idx + 1 < all.length ? (all[idx + 1] ?? trigger) : trigger
}

export interface GlassMenuEntry {
  label: ReactNode
  icon?: ReactNode
  checked?: boolean
  destructive?: boolean
  disabled?: boolean
  onSelect?: () => void
}

export interface GlassMenuProps {
  icon: ReactNode
  items: GlassMenuEntry[]
  'aria-label': string
  menuLabel?: string
  align?: OverlayAlign
  side?: OverlayPlacement
  size?: 'sm' | 'md' | 'lg'
  interactive?: GlassInteractiveMode
  material?: GlassMaterial
  plainTrigger?: boolean
  portal?: boolean
  className?: string
  menuClassName?: string
  triggerClassName?: string
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

const MENU_SIZES: Record<NonNullable<GlassMenuProps['size']>, string> = {
  sm: '!h-9 !w-9',
  md: '!h-11 !w-11',
  lg: '!h-[3.25rem] !w-[3.25rem]',
}

export function GlassMenu({
  icon,
  items,
  'aria-label': ariaLabel,
  menuLabel,
  align = 'end',
  side = 'bottom',
  size = 'md',
  interactive = 'chrome',
  material = 'regular',
  plainTrigger = false,
  portal = false,
  className = '',
  menuClassName = '',
  triggerClassName = '',
  open: openProp,
  defaultOpen = false,
  onOpenChange,
}: GlassMenuProps) {
  const [open, setOpen] = useControllableState<boolean>({
    value: openProp,
    defaultValue: defaultOpen,
    onChange: onOpenChange,
  })
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()
  const sideOffset = 10

  const restoreFocus = useCallback(() => {
    requestAnimationFrame(() => {
      triggerRef.current?.focus({ preventScroll: true })
    })
  }, [])

  const { position, positionRef } = useAnchoredOverlay({
    open,
    onOpenChange: setOpen,
    anchorRef: triggerRef,
    floatingRef: panelRef,
    placement: side,
    align,
    offset: sideOffset,
    closeOnOutsidePress: true,
    closeOnEscape: true,
    restoreFocusOnClose: true,
    applyToDOM: portal,
  })

  const resolveMorphOrigin = useCallback(
    (pos: { placement: OverlayPlacement; transformOrigin: string }) =>
      align === 'end'
        ? `calc(100% - 31px) ${pos.placement === 'top' ? '100%' : '0%'}`
        : pos.transformOrigin,
    [align],
  )
  const morphOrigin = resolveMorphOrigin(position)
  const getAnchorOrigin = useCallback(
    () => resolveMorphOrigin(positionRef.current),
    [positionRef, resolveMorphOrigin],
  )

  const { mounted, phase } = usePopupMorph(open, {
    panelRef,
    contentRef,
    anchorOrigin: morphOrigin,
    getAnchorOrigin,
  })

  useEffect(() => {
    if (!open || !mounted) return
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current
      if (!panel) return
      syncScrollEdgeCues(contentRef.current)
      const checkedItem = panel.querySelector<HTMLElement>(
        '[aria-checked="true"]:not([disabled]):not([aria-disabled="true"])',
      )
      const target = checkedItem ?? getMenuItems(panel)[0] ?? panel
      target.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [mounted, open])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const handleDocKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      event.preventDefault()
      setOpen(false)
      const target = findNextFocusableOutside(triggerRef.current, event.shiftKey ? -1 : 1)
      requestAnimationFrame(() => target?.focus({ preventScroll: true }))
    }
    document.addEventListener('keydown', handleDocKeyDown)
    return () => document.removeEventListener('keydown', handleDocKeyDown)
  }, [open, setOpen])

  const handleTriggerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (!open) setOpen(true)
      }
    },
    [open, setOpen],
  )

  const handlePanelKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const menuItems = getMenuItems(panelRef.current)
    if (menuItems.length === 0) return

    const currentIdx = menuItems.indexOf(document.activeElement as HTMLElement)
    let nextIdx: number | null = null
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % menuItems.length
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIdx = currentIdx < 0 ? menuItems.length - 1 : (currentIdx - 1 + menuItems.length) % menuItems.length
    } else if (event.key === 'Home') {
      nextIdx = 0
    } else if (event.key === 'End') {
      nextIdx = menuItems.length - 1
    }
    if (nextIdx !== null) {
      event.preventDefault()
      menuItems[nextIdx]?.focus({ preventScroll: true })
    }
  }, [])

  const handleItemClick = useCallback(
    (item: GlassMenuEntry, event: ReactMouseEvent<HTMLButtonElement>) => {
      if (item.disabled) {
        event.preventDefault()
        return
      }
      item.onSelect?.()
      setOpen(false)
      restoreFocus()
    },
    [restoreFocus, setOpen],
  )

  const positionStyle: CSSProperties = portal
    ? { left: `${Math.round(position.x)}px`, top: `${Math.round(position.y)}px` }
    : ({ '--lg-overlay-offset': `${sideOffset}px` } as CSSProperties)

  const panelNode = mounted ? (
    <GlassSurface
      ref={panelRef}
      as="div"
      id={menuId}
      role={open ? 'menu' : undefined}
      aria-label={menuLabel ?? ariaLabel}
      aria-hidden={!open || undefined}
      tabIndex={-1}
      material="regular"
      elevation="menu"
      interactive="none"
      meniscus
      optics
      data-phase={phase}
      data-placement={position.placement}
      data-align={align}
      className={cn(
        'lg-popup lg-menu-panel la-pluma-plain-menu-content min-w-[15.625rem] text-[15px]',
        portal ? 'lg-menu-panel-portal' : 'lg-menu-panel-inline',
        !open && 'pointer-events-none',
        menuClassName,
      )}
      style={positionStyle}
      onKeyDown={handlePanelKeyDown}
    >
      <div
        ref={contentRef}
        className="lg-popup-inner lg-menu-scroll flex w-full flex-col gap-0.5 px-2.5 py-2.5"
        onScroll={(event) => syncScrollEdgeCues(event.currentTarget)}
      >
        {items.map((item, idx) => {
          const isRadio = typeof item.checked === 'boolean'
          return (
            <button
              key={idx}
              type="button"
              role={isRadio ? 'menuitemradio' : 'menuitem'}
              aria-checked={isRadio ? item.checked : undefined}
              disabled={item.disabled}
              tabIndex={-1}
              data-glass-item=""
              data-destructive={item.destructive ? 'true' : undefined}
              className="lg-menu-row"
              onClick={(event) => handleItemClick(item, event)}
            >
              <span className="inline-flex w-full items-center gap-3.5">
                {item.icon}
                <span>{item.label}</span>
                {isRadio ? (
                  <span aria-hidden="true" className="ml-auto inline-flex items-center pl-2 text-[var(--app-accent-strong)]">
                    {item.checked ? <Check size={14} strokeWidth={2.3} aria-hidden="true" /> : null}
                  </span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
    </GlassSurface>
  ) : null

  return (
    <div className={cn('lg-host lg-menu relative inline-flex', className)}>
      <GlassSurface
        ref={triggerRef}
        as="button"
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        material={material}
        elevation="floating"
        interactive={interactive}
        meniscus
        optics
        data-icon-only=""
        data-glass-plain={plainTrigger ? '' : undefined}
        className={cn(
          'lg-button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-40',
          triggerClassName ? `${MENU_SIZES[size]} ${triggerClassName}` : '!px-0',
        )}
        onClick={() => setOpen(!open)}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="inline-flex items-center justify-center">{icon}</span>
      </GlassSurface>
      {portal && panelNode && typeof document !== 'undefined' && document.body
        ? createPortal(panelNode, document.body)
        : panelNode}
    </div>
  )
}

export default GlassMenu
