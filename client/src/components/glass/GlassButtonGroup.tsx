import {
  Children,
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import './glass-controls.css'

export type GlassButtonGroupSize = 'sm' | 'md' | 'lg'
export type GlassButtonGroupOrientation = 'horizontal' | 'vertical'

export interface GlassButtonGroupProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className' | 'color'> {
  children?: ReactNode
  orientation?: GlassButtonGroupOrientation
  size?: GlassButtonGroupSize
  material?: GlassMaterial
  tint?: number | string
  disabled?: boolean
  loop?: boolean
  tempo?: 'default' | 'quick'
  className?: string
}

export interface GlassButtonGroupItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> {
  children?: ReactNode
  asChild?: boolean
  reveal?: string
  className?: string
}

interface GroupContextValue {
  size: GlassButtonGroupSize
  vertical: boolean
  disabled: boolean
  inToolbar: boolean
}

const GroupContext = createContext<GroupContextValue>({
  size: 'md',
  vertical: false,
  disabled: false,
  inToolbar: false,
})

const BODIES: Record<GlassButtonGroupSize, { pad: string; stacked: string }> = {
  sm: { pad: 'p-0.5', stacked: 'rounded-[var(--app-radius-lg)]' },
  md: { pad: 'p-1', stacked: 'rounded-[var(--app-radius-lg)]' },
  lg: { pad: 'p-1', stacked: 'rounded-[var(--app-radius-lg)]' },
}

const RULES: Record<GlassButtonGroupSize, string> = {
  sm: 'h-3.5',
  md: 'h-4',
  lg: 'h-5',
}

const ITEMS: Record<GlassButtonGroupSize, string> = {
  sm: 'h-7 min-w-7 gap-1.5 px-3 text-[13px] [&_svg]:size-3.5',
  md: 'h-8 min-w-8 gap-2 px-3.5 text-sm [&_svg]:size-4',
  lg: 'h-10 min-w-10 gap-2 px-4.5 text-[15px] [&_svg]:size-[18px]',
}

const PADS: Record<GlassButtonGroupSize, number> = { sm: 12, md: 14, lg: 18 }
const GAPS: Record<GlassButtonGroupSize, string> = { sm: '0.375rem', md: '0.5rem', lg: '0.5rem' }
const TOUCH_HOLD_MS = 1200

const ITEM_FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

export const GlassButtonGroup = forwardRef<HTMLDivElement, GlassButtonGroupProps>(
  function GlassButtonGroup(
    {
      children,
      orientation = 'horizontal',
      size = 'md',
      material = 'tinted',
      tint,
      disabled = false,
      loop = true,
      tempo,
      className = '',
      onKeyDown,
      style,
      ...rest
    },
    forwardedRef,
  ) {
    const parentGroup = useContext(GroupContext)
    const nested = parentGroup.inToolbar
    const vertical = orientation === 'vertical'
    const isDisabled = disabled || parentGroup.disabled
    const hostRef = useRef<HTMLDivElement | null>(null)

    const setRef = useCallback(
      (node: HTMLElement | null) => {
        hostRef.current = node as HTMLDivElement | null
        if (typeof forwardedRef === 'function') {
          forwardedRef(node as HTMLDivElement | null)
        } else if (forwardedRef) {
          forwardedRef.current = node as HTMLDivElement | null
        }
      },
      [forwardedRef],
    )

    const handleToolbarKeyDown = useCallback(
      (event: KeyboardEvent<HTMLElement>) => {
        onKeyDown?.(event as KeyboardEvent<HTMLDivElement>)
        if (event.defaultPrevented || nested) return
        const root = hostRef.current
        if (!root) return

        const buttons = Array.from(
          root.querySelectorAll<HTMLElement>('[data-lg-group-item="true"]:not(:disabled):not([aria-disabled="true"])'),
        )
        if (buttons.length === 0) return

        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
        const currentIndex = active ? buttons.indexOf(active) : -1
        if (currentIndex < 0) return

        const nextKey = vertical ? 'ArrowDown' : 'ArrowRight'
        const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft'
        let targetIndex = -1

        if (event.key === nextKey) {
          targetIndex = currentIndex + 1
          if (targetIndex >= buttons.length) targetIndex = loop ? 0 : -1
        } else if (event.key === prevKey) {
          targetIndex = currentIndex - 1
          if (targetIndex < 0) targetIndex = loop ? buttons.length - 1 : -1
        } else if (event.key === 'Home') {
          targetIndex = 0
        } else if (event.key === 'End') {
          targetIndex = buttons.length - 1
        }

        if (targetIndex >= 0 && targetIndex < buttons.length) {
          event.preventDefault()
          buttons[targetIndex]?.focus()
        }
      },
      [loop, nested, onKeyDown, vertical],
    )

    // A group of groups acts as a spaced row/stack of distinct glass bodies.
    const hasNestedGroup = Children.toArray(children).some(
      (child) => isValidElement(child) && child.type === GlassButtonGroup,
    )

    if (hasNestedGroup) {
      return (
        <div
          {...rest}
          ref={setRef}
          role={nested ? 'group' : 'toolbar'}
          aria-orientation={orientation}
          aria-disabled={isDisabled || undefined}
          data-glass-tempo={tempo}
          onKeyDown={handleToolbarKeyDown}
          style={style}
          className={cn(
            'inline-flex shrink-0 gap-2',
            vertical ? 'flex-col items-stretch' : 'items-center',
            className,
          )}
        >
          <GroupContext.Provider value={{ size, vertical, disabled: isDisabled, inToolbar: true }}>
            {children}
          </GroupContext.Provider>
        </div>
      )
    }

    const hasOwnBg =
      /(^|\s)!?bg-/.test(className) || Boolean(style?.backgroundColor || style?.background)
    const corners = /(^|\s)!?rounded-/.test(className)
      ? ''
      : vertical
        ? BODIES[size].stacked
        : 'rounded-full'
    const resolvedTint = typeof tint === 'string' ? tint : undefined

    return (
      <GlassSurface
        {...rest}
        ref={setRef}
        as="div"
        role={nested ? 'group' : 'toolbar'}
        aria-orientation={orientation}
        disabled={isDisabled}
        material={material}
        interactive="none"
        meniscus
        caustic
        tint={resolvedTint}
        style={style}
        data-glass-tempo={tempo}
        data-has-own-bg={hasOwnBg && material === 'tinted' ? 'true' : undefined}
        onKeyDown={handleToolbarKeyDown}
        className={cn(
          'lg-button-group',
          vertical ? 'flex-col items-stretch' : 'items-center',
          corners,
          BODIES[size].pad,
          'text-[var(--app-text)]',
          className,
        )}
      >
        <GroupContext.Provider value={{ size, vertical, disabled: isDisabled, inToolbar: true }}>
          {children}
        </GroupContext.Provider>
      </GlassSurface>
    )
  },
)

export const GlassButtonGroupItem = forwardRef<HTMLButtonElement, GlassButtonGroupItemProps>(
  function GlassButtonGroupItem(
    {
      children,
      asChild = false,
      reveal,
      className = '',
      type = 'button',
      disabled = false,
      onPointerEnter,
      onPointerLeave,
      onFocus,
      onBlur,
      style,
      ...rest
    },
    ref,
  ) {
    const { size, disabled: groupDisabled } = useContext(GroupContext)
    const isDisabled = disabled || groupDisabled
    const [revealed, setRevealed] = useState(false)
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => {
      return () => {
        if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current)
      }
    }, [])

    const setRevealState = useCallback((next: boolean, delayMs = 0) => {
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
      if (delayMs > 0) {
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null
          setRevealed(next)
        }, delayMs)
      } else {
        setRevealed(next)
      }
    }, [])

    const opening = reveal !== undefined && !asChild
    const itemClasses = cn('lg-button-group-item', ITEMS[size], ITEM_FOCUS, '[&_svg]:shrink-0', className)

    if (asChild && isValidElement(children)) {
      const child = Children.only(children) as ReactElement<{ className?: string }>
      return cloneElement(child, {
        ...rest,
        'data-lg-group-item': 'true',
        'aria-disabled': isDisabled || undefined,
        style,
        className: cn(itemClasses, child.props.className),
      } as Record<string, unknown>)
    }

    const revealStyle: CSSProperties | undefined = opening
      ? {
          '--lg-reveal-gap': GAPS[size],
          ...style,
          paddingInline: `calc(${PADS[size]}px * max(var(--glass-open, 0), ${revealed ? 1 : 0}))`,
        } as CSSProperties
      : style

    return (
      <button
        {...rest}
        ref={ref}
        type={type}
        disabled={isDisabled}
        data-lg-group-item="true"
        aria-label={rest['aria-label'] ?? reveal}
        style={revealStyle}
        onPointerEnter={(event: PointerEvent<HTMLButtonElement>) => {
          onPointerEnter?.(event)
          if (opening) setRevealState(true)
        }}
        onPointerLeave={(event: PointerEvent<HTMLButtonElement>) => {
          onPointerLeave?.(event)
          if (opening) setRevealState(false, event.pointerType === 'touch' ? TOUCH_HOLD_MS : 0)
        }}
        onFocus={(event: FocusEvent<HTMLButtonElement>) => {
          onFocus?.(event)
          if (opening && event.currentTarget.matches(':focus-visible')) {
            setRevealState(true)
          }
        }}
        onBlur={(event: FocusEvent<HTMLButtonElement>) => {
          onBlur?.(event)
          if (opening) setRevealState(false)
        }}
        className={itemClasses}
      >
        {children}
        {opening ? (
          <span aria-hidden="true" data-shown={revealed ? 'true' : 'false'} className="lg-button-group-reveal">
            <span>{reveal}</span>
          </span>
        ) : null}
      </button>
    )
  },
)

export function GlassButtonGroupSeparator({ className = '' }: { className?: string }) {
  const { size, vertical } = useContext(GroupContext)
  return (
    <span
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      className={cn(
        'lg-button-group-separator',
        vertical ? 'mx-2.5 my-0.5 h-px' : `mx-0.5 ${RULES[size]} w-px`,
        className,
      )}
    />
  )
}

export function GlassButtonGroupText({
  children,
  className = '',
  ...rest
}: { children?: ReactNode; className?: string } & Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'className'>) {
  const { size } = useContext(GroupContext)
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center font-medium opacity-70', ITEMS[size], className)}
      {...rest}
    >
      {children}
    </span>
  )
}

export default GlassButtonGroup
