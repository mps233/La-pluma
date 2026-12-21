import {
  Children,
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { GlassSurface } from './GlassSurface'
import { useControllableState, useDialogTrap } from './core/ariaPrimitives'
import { usePopupMorph } from './core/liquidPhysics'
import './glass-overlays.css'

// ============================================================================
// Context
// ============================================================================

interface DialogContextValue {
  open: boolean
  setOpen: (next: boolean) => void
  alert: boolean
  modal: boolean | 'trap-focus'
  dismissible: boolean
  closeOnOutsidePress: boolean
}

const DialogContext = createContext<DialogContextValue | null>(null)

// ============================================================================
// Types
// ============================================================================

export interface GlassDialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  alert?: boolean
  modal?: boolean | 'trap-focus'
  dismissible?: boolean
  closeOnOutsidePress?: boolean
  children?: ReactNode
}

export interface GlassDialogTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children?: ReactNode
  asChild?: boolean
  className?: string
}

export interface GlassDialogContentProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode
  className?: string
  /** Backdrop scrim darkness 0..1 (default 0.3). */
  dim?: number
  /** Optional custom tint override. */
  tint?: number | string
  /** Optional backdrop blur override in px. */
  blur?: number
  /** Enable Chromium progressive SVG SDF refraction. */
  optics?: boolean | Record<string, unknown>
  /** Keep dialog positioned inside its nearest positioned parent instead of portaling to body. */
  inline?: boolean
  /** Initial focus policy: 'auto' focuses [data-autofocus] or first focusable; 'content' focuses the dialog container. */
  initialFocus?: 'auto' | 'content' | RefObject<HTMLElement | null>
}

export interface GlassDialogCloseProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'quiet' | 'solid' | 'destructive'
  action?: () => unknown | Promise<unknown>
  className?: string
}

// ============================================================================
// Root: GlassDialog
// ============================================================================

export function GlassDialog({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  alert = false,
  modal = true,
  dismissible = true,
  closeOnOutsidePress,
  children,
}: GlassDialogProps) {
  const [open, setOpenState] = useControllableState<boolean>({
    value: openProp,
    defaultValue: defaultOpen,
    onChange: onOpenChange,
  })

  const setOpen = useCallback((next: boolean) => setOpenState(next), [setOpenState])

  const resolvedCloseOnOutside = closeOnOutsidePress ?? (!alert && dismissible)

  const ctx = useMemo<DialogContextValue>(
    () => ({
      open,
      setOpen,
      alert,
      modal,
      dismissible,
      closeOnOutsidePress: resolvedCloseOnOutside,
    }),
    [alert, dismissible, modal, open, resolvedCloseOnOutside, setOpen],
  )

  return <DialogContext.Provider value={ctx}>{children}</DialogContext.Provider>
}

// ============================================================================
// Trigger: GlassDialogTrigger
// ============================================================================

export function GlassDialogTrigger({
  children,
  asChild = false,
  className = '',
  onClick,
  type = 'button',
  ...rest
}: GlassDialogTriggerProps) {
  const ctx = useContext(DialogContext)

  const handleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      onClick?.(event)
      if (!event.defaultPrevented) {
        ctx?.setOpen(true)
      }
    },
    [ctx, onClick],
  )

  if (asChild && isValidElement(children)) {
    const child = Children.only(children) as ReactElement<Record<string, unknown>>
    const childClick = child.props.onClick as ((e: MouseEvent<HTMLButtonElement>) => void) | undefined
    return cloneElement(child, {
      ...rest,
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        childClick?.(event)
        handleClick(event)
      },
    })
  }

  return (
    <GlassSurface
      as="button"
      type={type}
      material="regular"
      elevation="surface"
      interactive="card"
      className={cn('lg-dialog-action', className)}
      onClick={handleClick}
      {...rest}
    >
      {children}
    </GlassSurface>
  )
}

// ============================================================================
// Content: GlassDialogContent (R=38px Superellipse Sheet + Focus Trap + Morph)
// ============================================================================

export function GlassDialogContent({
  children,
  className = '',
  dim = 0.3,
  tint,
  blur,
  optics = true,
  inline = false,
  initialFocus = 'auto',
  role: roleProp,
  style,
  ...rest
}: GlassDialogContentProps) {
  const ctx = useContext(DialogContext)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  const open = ctx?.open ?? false
  const alert = ctx?.alert ?? false
  const modal = ctx?.modal ?? true
  const dismissible = ctx?.dismissible ?? true
  const closeOnOutsidePress = ctx?.closeOnOutsidePress ?? (!alert && dismissible)

  const { mounted, phase } = usePopupMorph(open, {
    panelRef,
    contentRef,
    anchorOrigin: 'center center',
  })

  const resolvedInitialFocus = useMemo(() => {
    if (initialFocus === 'content') return panelRef
    if (initialFocus && typeof initialFocus === 'object' && 'current' in initialFocus) return initialFocus
    return undefined
  }, [initialFocus])

  const handleDismiss = useCallback(() => {
    if (!dismissible) return
    ctx?.setOpen(false)
  }, [ctx, dismissible])

  const { handleBackdropPointerDown } = useDialogTrap({
    open: open && mounted,
    containerRef: panelRef,
    initialFocus: resolvedInitialFocus,
    dismissible,
    closeOnOutsidePress,
    onDismiss: handleDismiss,
  })

  if (!mounted) return null

  const widthClass = alert
    ? 'w-[min(20rem,calc(100%-2rem))]'
    : 'w-[min(28rem,calc(100%-2rem))]'

  const dimPct = `${Math.round(Math.max(0, Math.min(1, dim)) * 100)}%`
  const resolvedTint = typeof tint === 'string' ? tint : undefined

  const dialogNode = (
    <div
      className="lg-dialog-root"
      data-inline={inline ? 'true' : undefined}
      onPointerDown={handleBackdropPointerDown}
    >
      {modal !== false && dim > 0 ? (
        <div
          aria-hidden="true"
          data-slot={alert ? 'alert-dialog-backdrop' : 'dialog-backdrop'}
          data-phase={phase}
          className="lg-dialog-backdrop"
          style={{ '--lg-dialog-dim': dimPct } as CSSProperties}
          onPointerDown={handleBackdropPointerDown}
        />
      ) : null}

      <GlassSurface
        ref={panelRef}
        as="div"
        role={open ? (roleProp ?? (alert ? 'alertdialog' : 'dialog')) : undefined}
        aria-modal={open && modal !== false ? 'true' : undefined}
        aria-hidden={!open || undefined}
        tabIndex={-1}
        material="regular"
        elevation="sheet"
        interactive="none"
        meniscus
        optics={Boolean(optics)}
        tint={resolvedTint}
        blur={blur}
        data-open={open ? '' : undefined}
        data-phase={phase}
        className={cn('lg-popup lg-dialog-panel', widthClass, !open && 'pointer-events-none', className)}
        style={style}
        {...rest}
      >
        <div ref={contentRef} className="lg-popup-inner flex min-h-0 flex-1 flex-col gap-4">
          {children}
        </div>
      </GlassSurface>
    </div>
  )

  if (!inline && typeof document !== 'undefined' && document.body) {
    return createPortal(dialogNode, document.body)
  }
  return dialogNode
}

// ============================================================================
// Structural Dialog Parts
// ============================================================================

export function GlassDialogIcon({ className = '', ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        '-mb-1 flex size-12 shrink-0 items-center justify-center rounded-full bg-[var(--app-surface-muted)] [&_svg]:size-6 [&_svg]:shrink-0',
        className,
      )}
      {...rest}
    />
  )
}

export function GlassDialogTitle({ className = '', ...rest }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn('text-[17px] leading-[22px] font-semibold text-pretty text-[var(--app-text)]', className)}
      {...rest}
    />
  )
}

export function GlassDialogDescription({ className = '', ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn('-mt-2.5 text-[15px] leading-5 text-pretty text-[var(--app-text-muted)]', className)}
      {...rest}
    />
  )
}

export function GlassDialogFooter({
  className = '',
  stack,
  children,
  ...rest
}: { className?: string; stack?: boolean } & HTMLAttributes<HTMLDivElement>) {
  const stacked = stack ?? Children.toArray(children).length > 2
  const layout = stacked ? 'flex-col-reverse' : 'flex-wrap-reverse *:grow *:basis-[calc(50%-5px)]'
  return (
    <div className={cn('-mx-1 mt-1 flex gap-2.5', layout, className)} {...rest}>
      {children}
    </div>
  )
}

export const GlassDialogClose = forwardRef<HTMLButtonElement, GlassDialogCloseProps>(function GlassDialogClose(
  { variant = 'quiet', className = '', type = 'button', action, disabled, onClick, ...rest },
  ref,
) {
  const ctx = useContext(DialogContext)
  const [pending, setPending] = useState(false)

  const handleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      if (disabled || pending) {
        event.preventDefault()
        return
      }
      onClick?.(event)
      if (event.defaultPrevented || type === 'submit') return

      if (action) {
        setPending(true)
        Promise.resolve(action())
          .then(() => {
            ctx?.setOpen(false)
          })
          .finally(() => setPending(false))
        return
      }
      ctx?.setOpen(false)
    },
    [action, ctx, disabled, onClick, pending, type],
  )

  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || pending}
      data-variant={variant}
      data-pending={pending ? '' : undefined}
      className={cn('lg-dialog-action', className)}
      onClick={handleClick}
      {...rest}
    />
  )
})

export default GlassDialog
