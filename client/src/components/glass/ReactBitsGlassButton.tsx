import {
  forwardRef,
  useMemo,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import RBGlassSurface from '@/components/reactbits/GlassSurface'
import './glass-controls.css'

export interface ReactBitsGlassButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> {
  /** Semantic tint token (`var(--app-...)`), color string, or `'auto'` for transparent neutral glass. */
  tint?: string
  /** Override tint opacity (defaults to 0.78 for colored tints, 0.42/0.52 for `'auto'`). */
  tintOpacity?: number
  /** Border radius passed to React Bits GlassSurface (default `25`). */
  borderRadius?: number
  /** Size preset matching GlassButton (`sm` | `md` | `lg`). */
  size?: 'sm' | 'md' | 'lg'
  /** Icon-only button (no horizontal padding). */
  iconOnly?: boolean
  /** Stretch the glass surface to full container width. */
  fullWidth?: boolean
  /** Extra classes for the outer GlassSurface wrapper. */
  surfaceClassName?: string
  /** Optional leading icon. */
  icon?: ReactNode
  /** Busy/loading indicator state (keeps crisp full opacity). */
  loading?: boolean
}

const SIZE_PADDING: Record<NonNullable<ReactBitsGlassButtonProps['size']>, string> = {
  sm: 'px-3 gap-1.5',
  md: 'px-4 gap-2',
  lg: 'px-5 gap-2',
}

function resolveGlassTintToken(tint: string | undefined): string {
  if (!tint || tint === 'auto') return 'auto'
  const match = /^var\(\s*(--[^,\s)]+)/.exec(tint.trim())
  if (!match) return tint
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'auto'
  const resolved = window.getComputedStyle(document.documentElement).getPropertyValue(match[1]).trim()
  return resolved || 'auto'
}

export const ReactBitsGlassButton = forwardRef<HTMLButtonElement, ReactBitsGlassButtonProps>(
  function ReactBitsGlassButton(
    {
      children,
      tint = 'auto',
      tintOpacity,
      borderRadius = 25,
      size = 'md',
      iconOnly = false,
      fullWidth = false,
      surfaceClassName,
      icon,
      loading = false,
      disabled = false,
      type = 'button',
      className,
      style,
      ...rest
    },
    ref,
  ) {
    const resolvedTheme = useResolvedTheme()
    const isDark = resolvedTheme === 'dark'

    const resolvedTint = useMemo(
      () => resolveGlassTintToken(tint),
      // Re-resolve CSS custom properties whenever the active theme flips.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [tint, resolvedTheme],
    )

    const isAuto = resolvedTint === 'auto'
    const effectiveOpacity = tintOpacity ?? (isAuto ? (isDark ? 0.42 : 0.52) : (isDark ? 0.76 : 0.8))
    const isFull = fullWidth || /(^|\s)w-full(\s|$)/.test(className ?? '')

    return (
      <RBGlassSurface
        width={isFull ? '100%' : 'auto'}
        height="auto"
        borderRadius={borderRadius}
        tint={resolvedTint}
        tintOpacity={effectiveOpacity}
        adaptive={false}
        interactive={!disabled && !loading}
        elasticity={0.9}
        intro={false}
        frost={14}
        refraction={0.9}
        depth={14}
        dispersion={0}
        saturation={1.18}
        brightness={1}
        shine={1.08}
        shadow={0.48}
        className={cn(
          'lg-rb-btn',
          isFull && 'is-full-width',
          disabled && !loading && 'is-disabled',
          loading && 'is-loading',
          surfaceClassName,
        )}
      >
        <button
          {...rest}
          ref={ref}
          type={type}
          disabled={disabled}
          style={style}
          data-icon-only={iconOnly ? '' : undefined}
          className={cn(
            'lg-rb-btn-inner',
            `lg-rb-btn-${size}`,
            iconOnly ? 'p-0' : SIZE_PADDING[size],
            className,
          )}
        >
          {icon ? (
            <span className="lg-button__icon inline-flex shrink-0 items-center justify-center" aria-hidden="true">
              {icon}
            </span>
          ) : null}
          {children}
        </button>
      </RBGlassSurface>
    )
  },
)

export default ReactBitsGlassButton
