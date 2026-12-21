import {
  Children,
  cloneElement,
  forwardRef,
  isValidElement,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react'
import { LoaderCircle } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassElevation, type GlassMaterial } from './GlassSurface'
import type { GlassInteractiveMode } from './core/liquidPhysics'
import './glass-controls.css'

export type GlassButtonSize = 'sm' | 'md' | 'lg' | 'xl'
export type GlassButtonVariant = 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'outline'

export interface GlassButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'color'> {
  children?: ReactNode
  /** Glass look. Default `clear`. */
  material?: GlassMaterial
  /** Interaction physics: `chrome` (1.26x radial swell + bloom) or `card` (default 0.97x compression). */
  interactive?: GlassInteractiveMode
  elevation?: GlassElevation
  meniscus?: boolean
  caustic?: boolean
  optics?: boolean
  size?: GlassButtonSize
  variant?: GlassButtonVariant
  loading?: boolean
  icon?: ReactNode
  iconPosition?: 'start' | 'end'
  /** Optional CSS token tint override (legacy numeric tint accepted for compatibility). */
  tint?: number | string
  /** Retained for call-site compatibility (iOS 27 buttons do not gel-pull). */
  pull?: boolean
  /** Render the glass on a single child element instead of `<button>`. */
  asChild?: boolean
  /** Retained for call-site compatibility. */
  tempo?: 'default' | 'quick'
  className?: string
}

const SIZES: Record<GlassButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-sm [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]',
  xl: 'h-16 gap-2.5 px-8 text-lg [&_svg]:size-5',
}

const VARIANT_CLASSES: Record<GlassButtonVariant, string> = {
  primary: 'bg-[var(--app-accent-action)] text-[var(--app-on-accent)]',
  secondary: 'text-[var(--app-text)]',
  danger: 'bg-[var(--app-danger-action)] text-[var(--app-on-accent)]',
  success: 'bg-[var(--app-success-action)] text-[var(--app-on-accent)]',
  ghost: 'text-[var(--app-text)]',
  outline: 'text-[var(--app-text)]',
}

const FOCUS_OUTLINE =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton(
  {
    children,
    material = 'clear',
    interactive = 'card',
    elevation = 'surface',
    meniscus,
    caustic,
    optics = false,
    size = 'md',
    variant,
    loading = false,
    icon,
    iconPosition = 'end',
    tint,
    pull: _pull,
    asChild = false,
    tempo,
    className = '',
    style,
    disabled = false,
    type = 'button',
    ...rest
  },
  ref,
) {
  void _pull
  const isDisabled = disabled || loading
  const childEl = asChild && isValidElement(children)
    ? (Children.only(children) as ReactElement<{ className?: string; children?: ReactNode }>)
    : null

  const combinedClass = childEl ? `${childEl.props.className ?? ''} ${className}` : className
  const corners = /(^|\s)!?rounded-/.test(combinedClass) ? '' : 'rounded-full'
  const variantClass = variant ? VARIANT_CLASSES[variant] : ''
  const hasOwnBg =
    /(^|\s)!?bg-/.test(`${combinedClass} ${variantClass}`)
    || Boolean(style?.backgroundColor || style?.background)
  const resolvedMaterial: GlassMaterial =
    variant === 'primary' || variant === 'danger' || variant === 'success'
      ? 'prominent'
      : material
  const resolvedTint = typeof tint === 'string' ? tint : undefined
  const defaultText =
    /(^|\s)!?text-/.test(`${combinedClass} ${variantClass}`)
      ? ''
      : resolvedMaterial === 'prominent'
        ? 'text-[var(--app-on-accent)]'
        : 'text-[var(--app-text)]'

  const baseClasses = cn(
    'lg-button',
    corners,
    FOCUS_OUTLINE,
    '[&_svg]:shrink-0',
    SIZES[size],
    defaultText,
    variantClass,
    className,
  )

  const iconNode = loading
    ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
    : icon

  const renderContent = (label: ReactNode) => (
    <>
      {iconNode && iconPosition === 'start' ? (
        <span className="lg-button__icon inline-flex shrink-0 items-center justify-center">{iconNode}</span>
      ) : null}
      {label != null && label !== false ? label : null}
      {iconNode && iconPosition === 'end' ? (
        <span className="lg-button__icon inline-flex shrink-0 items-center justify-center">{iconNode}</span>
      ) : null}
    </>
  )

  if (childEl) {
    return cloneElement(
      childEl,
      {
        ...rest,
        'data-glass-host': '',
        'data-glass-material': resolvedMaterial,
        'data-glass-interactive': interactive,
        'data-glass-elevation': elevation,
        'data-glass-tempo': tempo,
        'data-has-own-bg': hasOwnBg && resolvedMaterial === 'tinted' ? 'true' : undefined,
        style,
        className: cn('lg-surface', baseClasses, childEl.props.className),
      } as Record<string, unknown>,
      <>
        <span className="lg-planes" aria-hidden="true">
          <span className="lg-backdrop" />
          <span className="lg-fresnel-rim" />
          <span className="lg-caustic" />
        </span>
        {renderContent(childEl.props.children)}
      </>,
    )
  }

  return (
    <GlassSurface
      {...rest}
      ref={ref as React.Ref<HTMLElement>}
      as="button"
      type={type}
      disabled={isDisabled}
      aria-busy={loading || rest['aria-busy']}
      material={resolvedMaterial}
      interactive={interactive}
      elevation={elevation}
      meniscus={meniscus}
      caustic={caustic}
      optics={optics}
      tint={resolvedTint}
      style={style}
      data-glass-tempo={tempo}
      data-has-own-bg={hasOwnBg && resolvedMaterial === 'tinted' ? 'true' : undefined}
      className={baseClasses}
    >
      {renderContent(children)}
    </GlassSurface>
  )
})

export default GlassButton
