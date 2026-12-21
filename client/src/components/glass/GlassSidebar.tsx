import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from 'react'
import { PanelLeftClose, PanelLeftOpen } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface } from './GlassSurface'
import { useControllableState } from './core/ariaPrimitives'
import './glass-overlays.css'

export type SidebarState = 'expanded' | 'collapsed'
export type SidebarCollapsible = 'icon' | 'offcanvas' | 'none'
export type SidebarSide = 'start' | 'end'

export interface SidebarContextValue {
  open: boolean
  setOpen: (next: boolean | ((prev: boolean) => boolean)) => void
  toggleSidebar: () => void
  state: SidebarState
  isMobile: boolean
}

const SidebarContext = createContext<SidebarContextValue | null>(null)

interface SidebarSelectionContextValue {
  value?: string
  onValueChange?: (value: string) => void
  collapsible: SidebarCollapsible
}

const SidebarSelectionContext = createContext<SidebarSelectionContextValue>({
  collapsible: 'icon',
})

// eslint-disable-next-line react-refresh/only-export-components -- sidebar hook co-located with SidebarProvider
export function useSidebar(): SidebarContextValue {
  const ctx = useContext(SidebarContext)
  if (!ctx) {
    throw new Error('useSidebar must be used within a SidebarProvider')
  }
  return ctx
}

export interface SidebarProviderProps extends HTMLAttributes<HTMLDivElement> {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** Keyboard shortcut key (with Cmd/Ctrl) to toggle sidebar, or `false` to disable. */
  shortcut?: string | false
  /** Reserved for compatibility with responsive shells. */
  breakpoint?: number
  children?: ReactNode
}

export const SidebarProvider = forwardRef<HTMLDivElement, SidebarProviderProps>(function SidebarProvider(
  {
    open: openProp,
    defaultOpen = true,
    onOpenChange,
    shortcut = 'b',
    breakpoint: _breakpoint,
    className,
    children,
    ...rest
  },
  ref,
) {
  const [open, setOpen] = useControllableState<boolean>({
    value: openProp,
    defaultValue: defaultOpen,
    onChange: onOpenChange,
  })

  const toggleSidebar = useCallback(() => {
    setOpen((prev) => !prev)
  }, [setOpen])

  useEffect(() => {
    if (shortcut === false || typeof window === 'undefined') return
    const key = shortcut.toLowerCase()
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === key) {
        event.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [shortcut, toggleSidebar])

  const state: SidebarState = open ? 'expanded' : 'collapsed'

  const ctx = useMemo<SidebarContextValue>(
    () => ({
      open,
      setOpen,
      toggleSidebar,
      state,
      isMobile: false,
    }),
    [open, setOpen, state, toggleSidebar],
  )

  return (
    <SidebarContext.Provider value={ctx}>
      <div
        ref={ref}
        data-state={state}
        className={cn('lg-sidebar-wrapper', className)}
        {...rest}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  )
})

export interface SidebarProps extends HTMLAttributes<HTMLElement> {
  side?: SidebarSide
  collapsible?: SidebarCollapsible
  value?: string
  onValueChange?: (value: string) => void
  children?: ReactNode
}

export const Sidebar = forwardRef<HTMLElement, SidebarProps>(function Sidebar(
  {
    side = 'start',
    collapsible = 'icon',
    value,
    onValueChange,
    className,
    children,
    ...rest
  },
  ref,
) {
  const { state } = useSidebar()

  const selectionCtx = useMemo<SidebarSelectionContextValue>(
    () => ({ value, onValueChange, collapsible }),
    [collapsible, onValueChange, value],
  )

  return (
    <div
      className="lg-sidebar"
      data-state={state}
      data-collapsible={collapsible}
      data-side={side}
    >
      <SidebarSelectionContext.Provider value={selectionCtx}>
        <GlassSurface
          ref={ref}
          as="aside"
          material="regular"
          elevation="surface"
          interactive="none"
          meniscus={false}
          caustic={false}
          className={cn('lg-sidebar-panel lg-glass', className)}
          {...rest}
        >
          {children}
        </GlassSurface>
      </SidebarSelectionContext.Provider>
    </div>
  )
})

export const SidebarInset = forwardRef<HTMLElement, HTMLAttributes<HTMLElement>>(function SidebarInset(
  { className, ...rest },
  ref,
) {
  return <main ref={ref} className={cn('lg-sidebar-inset', className)} {...rest} />
})

export const SidebarRail = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function SidebarRail(
  { className, onClick, 'aria-label': ariaLabel = '切换侧栏', ...rest },
  ref,
) {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      aria-label={ariaLabel}
      className={cn('lg-sidebar-rail', className)}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) toggleSidebar()
      }}
      {...rest}
    />
  )
})

export const SidebarTrigger = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function SidebarTrigger({ className, children, onClick, 'aria-label': ariaLabel, ...rest }, ref) {
    const { open, toggleSidebar } = useSidebar()
    return (
      <button
        ref={ref}
        type="button"
        aria-expanded={open}
        aria-label={ariaLabel ?? (open ? '收起侧栏' : '展开侧栏')}
        className={cn('lg-sidebar-trigger', className)}
        onClick={(event) => {
          onClick?.(event)
          if (!event.defaultPrevented) toggleSidebar()
        }}
        {...rest}
      >
        {children ?? (open ? <PanelLeftClose size={16} aria-hidden="true" /> : <PanelLeftOpen size={16} aria-hidden="true" />)}
      </button>
    )
  },
)

export const SidebarHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function SidebarHeader(
  { className, ...rest },
  ref,
) {
  return <div ref={ref} className={cn('lg-sidebar-header', className)} {...rest} />
})

export const SidebarContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function SidebarContent(
  { className, ...rest },
  ref,
) {
  return <div ref={ref} className={cn('lg-sidebar-content', className)} {...rest} />
})

export const SidebarFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function SidebarFooter(
  { className, ...rest },
  ref,
) {
  return <div ref={ref} className={cn('lg-sidebar-footer', className)} {...rest} />
})

export const SidebarGroup = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function SidebarGroup(
  { className, ...rest },
  ref,
) {
  return <div ref={ref} className={cn('lg-sidebar-group', className)} {...rest} />
})

export const SidebarGroupLabel = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function SidebarGroupLabel(
  { className, ...rest },
  ref,
) {
  return <div ref={ref} className={cn('lg-sidebar-group-label', className)} {...rest} />
})

export const SidebarGroupContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function SidebarGroupContent({ className, ...rest }, ref) {
    return <div ref={ref} className={cn('lg-sidebar-group-content', className)} {...rest} />
  },
)

export const SidebarMenu = forwardRef<HTMLUListElement, HTMLAttributes<HTMLUListElement>>(function SidebarMenu(
  { className, ...rest },
  ref,
) {
  return <ul ref={ref} className={cn('lg-sidebar-menu', className)} {...rest} />
})

export const SidebarMenuItem = forwardRef<HTMLLIElement, HTMLAttributes<HTMLLIElement>>(function SidebarMenuItem(
  { className, ...rest },
  ref,
) {
  return <li ref={ref} className={cn('lg-sidebar-menu-item', className)} {...rest} />
})

export interface SidebarMenuButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  value?: string
  isActive?: boolean
  tooltip?: string
  size?: 'sm' | 'default' | 'lg'
}

export const SidebarMenuButton = forwardRef<HTMLButtonElement, SidebarMenuButtonProps>(function SidebarMenuButton(
  {
    value,
    isActive: isActiveProp,
    tooltip,
    size = 'default',
    type = 'button',
    className,
    onClick,
    children,
    ...rest
  },
  ref,
) {
  const { state } = useSidebar()
  const selection = useContext(SidebarSelectionContext)
  const isActive = isActiveProp ?? (value !== undefined && selection.value === value)

  return (
    <button
      ref={ref}
      type={type}
      value={value}
      data-size={size}
      data-active={isActive ? '' : undefined}
      data-tooltip={state === 'collapsed' && tooltip ? tooltip : undefined}
      aria-current={isActive ? 'page' : undefined}
      className={cn('lg-sidebar-menu-button', className)}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented && value !== undefined) {
          selection.onValueChange?.(value)
        }
      }}
      {...rest}
    >
      {children}
    </button>
  )
})

export default Sidebar
