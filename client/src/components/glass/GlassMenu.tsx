import {
  Children,
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight } from '@/icons'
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

// ============================================================================
// Contexts & Shared Helpers
// ============================================================================

interface MenuContextValue {
  open: boolean
  setOpen: (next: boolean) => void
  triggerRef: RefObject<HTMLElement | null>
  registerTrigger: (node: HTMLElement | null) => void
  menuId: string
  portal: boolean
  restoreFocus: () => void
  focusAdjacentFromTrigger: (direction: 1 | -1) => void
}

const MenuContext = createContext<MenuContextValue | null>(null)

interface RadioGroupContextValue {
  value: string
  onValueChange?: (value: string) => void
}

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null)

const MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemradio"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([disabled]):not([aria-disabled="true"])'

function getMenuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR))
}

function findNextFocusableOutside(trigger: HTMLElement | null, direction: 1 | -1): HTMLElement | null {
  if (!trigger || typeof document === 'undefined' || !document.body) return null
  if (direction < 0) return trigger
  const all = getFocusableElements(document.body).filter((el) => !el.closest('[role="menu"]'))
  const idx = all.indexOf(trigger)
  if (idx >= 0 && idx + 1 < all.length) {
    return all[idx + 1] ?? trigger
  }
  return trigger
}

// ============================================================================
// Types
// ============================================================================

export interface GlassMenuEntry {
  label: ReactNode
  icon?: ReactNode
  checked?: boolean
  destructive?: boolean
  disabled?: boolean
  onSelect?: () => void
}

export interface GlassMenuShorthandProps {
  icon: ReactNode
  items: GlassMenuEntry[]
  'aria-label': string
  /** Optional accessible label for the `[role="menu"]` panel (defaults to `aria-label`). */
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

export interface GlassMenuCompoundProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  portal?: boolean
  tempo?: string
  className?: string
  children: ReactNode
}

export type GlassMenuProps = GlassMenuShorthandProps | GlassMenuCompoundProps

function isShorthandProps(props: GlassMenuProps): props is GlassMenuShorthandProps {
  return 'items' in props && Array.isArray(props.items)
}

const MENU_SIZES: Record<NonNullable<GlassMenuShorthandProps['size']>, string> = {
  sm: '!h-9 !w-9',
  md: '!h-11 !w-11',
  lg: '!h-[3.25rem] !w-[3.25rem]',
}

// ============================================================================
// Root: GlassMenu (supports both Shorthand & Compound APIs)
// ============================================================================

export function GlassMenu(props: GlassMenuProps) {
  if (isShorthandProps(props)) {
    return <GlassMenuShorthand {...props} />
  }
  return <GlassMenuCompound {...props} />
}

function GlassMenuCompound({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  portal = true,
  className = '',
  children,
}: GlassMenuCompoundProps) {
  const [open, setOpenState] = useControllableState<boolean>({
    value: openProp,
    defaultValue: defaultOpen,
    onChange: onOpenChange,
  })
  const triggerRef = useRef<HTMLElement | null>(null)
  const menuId = useId()

  const setOpen = useCallback((next: boolean) => setOpenState(next), [setOpenState])
  const registerTrigger = useCallback((node: HTMLElement | null) => {
    triggerRef.current = node
  }, [])

  const restoreFocus = useCallback(() => {
    requestAnimationFrame(() => {
      const el = triggerRef.current
      if (!el) return
      const target = el.matches('button, a[href], [tabindex]')
        ? el
        : el.querySelector<HTMLElement>('button, a[href], [tabindex]')
      target?.focus({ preventScroll: true })
    })
  }, [])

  const focusAdjacentFromTrigger = useCallback((direction: 1 | -1) => {
    const target = findNextFocusableOutside(triggerRef.current, direction)
    requestAnimationFrame(() => {
      target?.focus({ preventScroll: true })
    })
  }, [])

  const ctx = useMemo<MenuContextValue>(
    () => ({
      open,
      setOpen,
      triggerRef,
      registerTrigger,
      menuId,
      portal,
      restoreFocus,
      focusAdjacentFromTrigger,
    }),
    [focusAdjacentFromTrigger, menuId, open, portal, registerTrigger, restoreFocus, setOpen],
  )

  return (
    <MenuContext.Provider value={ctx}>
      <div className={cn('lg-host lg-menu relative inline-flex', className)}>
        {children}
      </div>
    </MenuContext.Provider>
  )
}

function GlassMenuShorthand({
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
}: GlassMenuShorthandProps) {
  const [open, setOpenState] = useControllableState<boolean>({
    value: openProp,
    defaultValue: defaultOpen,
    onChange: onOpenChange,
  })
  const triggerRef = useRef<HTMLElement | null>(null)
  const menuId = useId()

  const setOpen = useCallback((next: boolean) => setOpenState(next), [setOpenState])
  const registerTrigger = useCallback((node: HTMLElement | null) => {
    triggerRef.current = node
  }, [])

  const restoreFocus = useCallback(() => {
    requestAnimationFrame(() => {
      const el = triggerRef.current
      if (!el) return
      const target = el.matches('button, a[href], [tabindex]')
        ? el
        : el.querySelector<HTMLElement>('button, a[href], [tabindex]')
      target?.focus({ preventScroll: true })
    })
  }, [])

  const focusAdjacentFromTrigger = useCallback((direction: 1 | -1) => {
    const target = findNextFocusableOutside(triggerRef.current, direction)
    requestAnimationFrame(() => {
      target?.focus({ preventScroll: true })
    })
  }, [])

  const ctx = useMemo<MenuContextValue>(
    () => ({
      open,
      setOpen,
      triggerRef,
      registerTrigger,
      menuId,
      portal,
      restoreFocus,
      focusAdjacentFromTrigger,
    }),
    [focusAdjacentFromTrigger, menuId, open, portal, registerTrigger, restoreFocus, setOpen],
  )

  return (
    <MenuContext.Provider value={ctx}>
      <div className={cn('lg-host lg-menu relative inline-flex', className)}>
        <GlassMenuTrigger
          aria-label={ariaLabel}
          interactive={interactive}
          material={material}
          data-icon-only=""
          data-glass-plain={plainTrigger ? '' : undefined}
          className={cn(
            'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-40',
            triggerClassName ? `${MENU_SIZES[size]} ${triggerClassName}` : '!px-0',
          )}
        >
          <span className="inline-flex items-center justify-center">{icon}</span>
        </GlassMenuTrigger>
        <GlassMenuContent
          align={align}
          side={side}
          sideOffset={10}
          portal={portal}
          aria-label={menuLabel ?? ariaLabel}
          className={cn('la-pluma-plain-menu-content min-w-[15.625rem]', menuClassName)}
        >
          {items.map((item, idx) => {
            const isRadio = typeof item.checked === 'boolean'
            return (
              <GlassMenuItem
                key={idx}
                role={isRadio ? 'menuitemradio' : 'menuitem'}
                aria-checked={isRadio ? item.checked : undefined}
                destructive={item.destructive}
                disabled={item.disabled}
                onSelect={item.onSelect}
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
              </GlassMenuItem>
            )
          })}
        </GlassMenuContent>
      </div>
    </MenuContext.Provider>
  )
}

// ============================================================================
// Trigger: GlassMenuTrigger
// ============================================================================

export interface GlassMenuTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children?: ReactNode
  asChild?: boolean
  interactive?: GlassInteractiveMode
  material?: GlassMaterial
}

export const GlassMenuTrigger = forwardRef<HTMLButtonElement, GlassMenuTriggerProps>(function GlassMenuTrigger(
  {
    children,
    asChild = false,
    interactive = 'chrome',
    material = 'regular',
    className,
    onClick,
    onKeyDown,
    type = 'button',
    ...rest
  },
  forwardedRef,
) {
  const ctx = useContext(MenuContext)

  const setRef = useCallback(
    (node: HTMLElement | null) => {
      ctx?.registerTrigger(node)
      if (typeof forwardedRef === 'function') {
        forwardedRef(node as HTMLButtonElement | null)
      } else if (forwardedRef) {
        forwardedRef.current = node as HTMLButtonElement | null
      }
    },
    [ctx, forwardedRef],
  )

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      onClick?.(event)
      if (!event.defaultPrevented && ctx) {
        ctx.setOpen(!ctx.open)
      }
    },
    [ctx, onClick],
  )

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event)
      if (event.defaultPrevented || !ctx) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (!ctx.open) ctx.setOpen(true)
      }
    },
    [ctx, onKeyDown],
  )

  const triggerAria = {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': ctx ? ctx.open : false,
    'aria-controls': ctx?.open ? ctx.menuId : undefined,
  }

  if (asChild && isValidElement(children)) {
    const child = Children.only(children) as ReactElement<Record<string, unknown>>
    const childOnClick = child.props.onClick as ((e: ReactMouseEvent<HTMLButtonElement>) => void) | undefined
    const childOnKeyDown = child.props.onKeyDown as ((e: ReactKeyboardEvent<HTMLButtonElement>) => void) | undefined
    return (
      <span ref={setRef} className="inline-flex">
        {cloneElement(child, {
          ...rest,
          ...triggerAria,
          className: cn('lg-button', child.props.className as string | undefined, className),
          onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
            childOnClick?.(event)
            handleClick(event)
          },
          onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
            childOnKeyDown?.(event)
            handleKeyDown(event)
          },
        })}
      </span>
    )
  }

  return (
    <GlassSurface
      ref={setRef}
      as="button"
      type={type}
      material={material}
      elevation="floating"
      interactive={interactive}
      meniscus
      optics
      {...triggerAria}
      className={cn('lg-button', className)}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      {children}
    </GlassSurface>
  )
})

// ============================================================================
// Content: GlassMenuContent (Asymmetric 483ms/333ms Morph + Anchored Overlay)
// ============================================================================

export interface GlassMenuContentProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode
  side?: OverlayPlacement
  align?: OverlayAlign
  sideOffset?: number
  portal?: boolean
}

export function GlassMenuContent({
  children,
  side = 'bottom',
  align = 'start',
  sideOffset = 8,
  portal: portalProp,
  className = '',
  style,
  onKeyDown,
  ...rest
}: GlassMenuContentProps) {
  const ctx = useContext(MenuContext)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  const open = ctx?.open ?? false
  const usePortal = portalProp ?? ctx?.portal ?? true

  const handleOpenChange = useCallback(
    (next: boolean) => {
      ctx?.setOpen(next)
    },
    [ctx],
  )

  const fallbackAnchorRef = useRef<HTMLElement | null>(null)
  const { position, positionRef } = useAnchoredOverlay({
    open,
    onOpenChange: handleOpenChange,
    anchorRef: ctx?.triggerRef ?? fallbackAnchorRef,
    floatingRef: panelRef,
    placement: side,
    align,
    offset: sideOffset,
    closeOnOutsidePress: true,
    closeOnEscape: true,
    restoreFocusOnClose: true,
    applyToDOM: usePortal,
  })

  const resolveMorphOrigin = useCallback(
    (pos: { placement: OverlayPlacement; transformOrigin: string }) =>
      align === 'end'
        ? `calc(100% - 31px) ${pos.placement === 'top' ? '100%' : '0%'}`
        : pos.transformOrigin,
    [align],
  )
  const morphOrigin = resolveMorphOrigin(position)
  const getAnchorOrigin = useCallback(() => resolveMorphOrigin(positionRef.current), [positionRef, resolveMorphOrigin])

  const { mounted, phase } = usePopupMorph(open, {
    panelRef,
    contentRef,
    anchorOrigin: morphOrigin,
    getAnchorOrigin,
  })

  // Focus active checked radio item or first enabled item when menu opens.
  useEffect(() => {
    if (!open || !mounted) return
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current
      if (!panel) return
      syncScrollEdgeCues(contentRef.current)
      const checkedItem = panel.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled]):not([aria-disabled="true"])')
      const items = getMenuItems(panel)
      const target = checkedItem ?? items[0] ?? panel
      target.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [mounted, open])

  // Handle document-level Tab while open so tabbing closes the menu cleanly.
  useEffect(() => {
    if (!open || !ctx || typeof document === 'undefined') return
    const handleDocKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      event.preventDefault()
      ctx.setOpen(false)
      ctx.focusAdjacentFromTrigger(event.shiftKey ? -1 : 1)
    }
    document.addEventListener('keydown', handleDocKeyDown)
    return () => document.removeEventListener('keydown', handleDocKeyDown)
  }, [ctx, open])

  const handlePanelKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event)
      if (event.defaultPrevented) return
      const items = getMenuItems(panelRef.current)
      if (items.length === 0) return

      const currentIdx = items.indexOf(document.activeElement as HTMLElement)
      let nextIdx: number | null = null

      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        nextIdx = currentIdx < 0 ? items.length - 1 : (currentIdx - 1 + items.length) % items.length
      } else if (event.key === 'Home') {
        nextIdx = 0
      } else if (event.key === 'End') {
        nextIdx = items.length - 1
      }

      if (nextIdx !== null) {
        event.preventDefault()
        items[nextIdx]?.focus({ preventScroll: true })
      }
    },
    [onKeyDown],
  )

  if (!mounted) return null

  const positionStyle: CSSProperties = usePortal
    ? {
        left: `${Math.round(position.x)}px`,
        top: `${Math.round(position.y)}px`,
        ...style,
      }
    : {
        '--lg-overlay-offset': `${sideOffset}px`,
        ...style,
      } as CSSProperties

  const panelNode = (
    <GlassSurface
      ref={panelRef}
      as="div"
      id={ctx?.menuId}
      role={open ? 'menu' : undefined}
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
        'lg-popup lg-menu-panel min-w-44 text-[15px]',
        usePortal ? 'lg-menu-panel-portal' : 'lg-menu-panel-inline',
        !open && 'pointer-events-none',
        className,
      )}
      style={positionStyle}
      onKeyDown={handlePanelKeyDown}
      {...rest}
    >
      <div
        ref={contentRef}
        className="lg-popup-inner lg-menu-scroll flex w-full flex-col gap-0.5 px-2.5 py-2.5"
        onScroll={(event) => syncScrollEdgeCues(event.currentTarget)}
      >
        {children}
      </div>
    </GlassSurface>
  )

  if (usePortal && typeof document !== 'undefined' && document.body) {
    return createPortal(panelNode, document.body)
  }
  return panelNode
}

// ============================================================================
// Menu Items & Structural Parts
// ============================================================================

export interface GlassMenuItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onSelect'> {
  destructive?: boolean
  closeOnSelect?: boolean
  onSelect?: () => void
}

export const GlassMenuItem = forwardRef<HTMLButtonElement, GlassMenuItemProps>(function GlassMenuItem(
  {
    destructive = false,
    closeOnSelect = true,
    disabled = false,
    role = 'menuitem',
    onSelect,
    onClick,
    className = '',
    children,
    ...rest
  },
  ref,
) {
  const ctx = useContext(MenuContext)

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (disabled) {
        event.preventDefault()
        return
      }
      onClick?.(event)
      if (event.defaultPrevented) return
      onSelect?.()
      if (closeOnSelect && ctx) {
        ctx.setOpen(false)
        ctx.restoreFocus()
      }
    },
    [closeOnSelect, ctx, disabled, onClick, onSelect],
  )

  return (
    <button
      ref={ref}
      type="button"
      role={role}
      disabled={disabled}
      tabIndex={-1}
      data-glass-item=""
      data-destructive={destructive ? 'true' : undefined}
      className={cn('lg-menu-row', className)}
      onClick={handleClick}
      {...rest}
    >
      {children}
    </button>
  )
})

export interface GlassMenuCheckboxItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  value?: string
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  closeOnSelect?: boolean
  showIndicator?: boolean
}

export const GlassMenuCheckboxItem = forwardRef<HTMLButtonElement, GlassMenuCheckboxItemProps>(
  function GlassMenuCheckboxItem(
    {
      checked: checkedProp,
      defaultChecked = false,
      onCheckedChange,
      closeOnSelect = false,
      showIndicator = true,
      disabled = false,
      className = '',
      children,
      onClick,
      ...rest
    },
    ref,
  ) {
    const ctx = useContext(MenuContext)
    const [checked, setChecked] = useControllableState<boolean>({
      value: checkedProp,
      defaultValue: defaultChecked,
      onChange: onCheckedChange,
    })

    const handleClick = useCallback(
      (event: ReactMouseEvent<HTMLButtonElement>) => {
        if (disabled) {
          event.preventDefault()
          return
        }
        onClick?.(event)
        if (event.defaultPrevented) return
        setChecked(!checked)
        if (closeOnSelect && ctx) {
          ctx.setOpen(false)
          ctx.restoreFocus()
        }
      },
      [checked, closeOnSelect, ctx, disabled, onClick, setChecked],
    )

    return (
      <button
        ref={ref}
        type="button"
        role="menuitemcheckbox"
        aria-checked={checked}
        disabled={disabled}
        tabIndex={-1}
        data-glass-item=""
        className={cn('lg-menu-row', className)}
        onClick={handleClick}
        {...rest}
      >
        {children}
        {showIndicator ? (
          <span aria-hidden="true" className="ml-auto inline-flex items-center pl-3 text-[var(--app-accent-strong)]">
            {checked ? <Check size={14} strokeWidth={2.3} aria-hidden="true" /> : null}
          </span>
        ) : null}
      </button>
    )
  },
)

export interface GlassMenuRadioGroupProps extends HTMLAttributes<HTMLDivElement> {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}

export function GlassMenuRadioGroup({
  value: valueProp,
  defaultValue = '',
  onValueChange,
  className = '',
  children,
  ...rest
}: GlassMenuRadioGroupProps) {
  const [value, setValue] = useControllableState<string>({
    value: valueProp,
    defaultValue,
    onChange: onValueChange,
  })

  const ctx = useMemo<RadioGroupContextValue>(
    () => ({ value, onValueChange: setValue }),
    [setValue, value],
  )

  return (
    <RadioGroupContext.Provider value={ctx}>
      <div role="group" className={cn('flex flex-col', className)} {...rest}>
        {children}
      </div>
    </RadioGroupContext.Provider>
  )
}

export interface GlassMenuRadioItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  value: string
  closeOnSelect?: boolean
  showIndicator?: boolean
}

export const GlassMenuRadioItem = forwardRef<HTMLButtonElement, GlassMenuRadioItemProps>(function GlassMenuRadioItem(
  {
    value,
    closeOnSelect = true,
    showIndicator = true,
    disabled = false,
    className = '',
    children,
    onClick,
    ...rest
  },
  ref,
) {
  const menuCtx = useContext(MenuContext)
  const radioCtx = useContext(RadioGroupContext)
  const checked = radioCtx ? radioCtx.value === value : false

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (disabled) {
        event.preventDefault()
        return
      }
      onClick?.(event)
      if (event.defaultPrevented) return
      radioCtx?.onValueChange?.(value)
      if (closeOnSelect && menuCtx) {
        menuCtx.setOpen(false)
        menuCtx.restoreFocus()
      }
    },
    [closeOnSelect, disabled, menuCtx, onClick, radioCtx, value],
  )

  return (
    <button
      ref={ref}
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      disabled={disabled}
      tabIndex={-1}
      data-glass-item=""
      className={cn('lg-menu-row', className)}
      onClick={handleClick}
      {...rest}
    >
      {children}
      {showIndicator ? (
        <span aria-hidden="true" className="ml-auto inline-flex items-center pl-3 text-[var(--app-accent-strong)]">
          {checked ? <Check size={14} strokeWidth={2.3} aria-hidden="true" /> : null}
        </span>
      ) : null}
    </button>
  )
})

export function GlassMenuGroup({ className = '', ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div role="group" className={cn('flex flex-col', className)} {...rest} />
}

export function GlassMenuLabel({ className = '', ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('lg-menu-label', className)} {...rest} />
}

export function GlassMenuShortcut({ className = '', ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('ml-auto pl-6 text-[13px] font-normal tracking-wide opacity-50', className)} {...rest} />
}

export function GlassMenuSeparator({ className = '' }: { className?: string }) {
  return <div role="separator" className={cn('lg-menu-separator', className)} />
}

// Submenu primitives (lightweight self-contained implementation)
interface SubMenuContextValue {
  open: boolean
  setOpen: (next: boolean) => void
}
const SubMenuContext = createContext<SubMenuContextValue | null>(null)

export function GlassMenuSub({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  children,
}: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: ReactNode
}) {
  const [open, setOpenState] = useControllableState<boolean>({
    value: openProp,
    defaultValue: defaultOpen,
    onChange: onOpenChange,
  })
  const setOpen = useCallback((next: boolean) => setOpenState(next), [setOpenState])
  const ctx = useMemo(() => ({ open, setOpen }), [open, setOpen])
  return (
    <SubMenuContext.Provider value={ctx}>
      <div className="relative">{children}</div>
    </SubMenuContext.Provider>
  )
}

export interface GlassMenuSubTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children?: ReactNode
}

export function GlassMenuSubTrigger({ children, className = '', onClick, ...rest }: GlassMenuSubTriggerProps) {
  const sub = useContext(SubMenuContext)
  const [, setHovered] = useState(false)
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={sub?.open ?? false}
      tabIndex={-1}
      data-glass-item=""
      className={cn('lg-menu-row', className)}
      onPointerEnter={() => {
        setHovered(true)
        sub?.setOpen(true)
      }}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) sub?.setOpen(!sub.open)
      }}
      {...rest}
    >
      {children}
      <ChevronRight size={14} className="ml-auto opacity-55" aria-hidden="true" />
    </button>
  )
}

export function GlassMenuSubContent({ children, className = '', ...rest }: HTMLAttributes<HTMLDivElement>) {
  const sub = useContext(SubMenuContext)
  if (!sub?.open) return null
  return (
    <GlassSurface
      as="div"
      role="menu"
      material="regular"
      elevation="menu"
      interactive="none"
      meniscus
      className={cn('lg-menu-panel absolute top-0 left-[calc(100%+0.375rem)] min-w-44 p-1.5 text-[15px]', className)}
      {...rest}
    >
      <div className="flex flex-col">{children}</div>
    </GlassSurface>
  )
}

export default GlassMenu
