import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { usePressBloom, type GlassInteractiveMode } from './core/liquidPhysics'
import { registerGlassLightSurface, useOpticsFilter } from './core/opticsEngine'

export type GlassMaterial = 'regular' | 'clear' | 'tinted' | 'prominent'
export type GlassElevation = 'surface' | 'floating' | 'menu' | 'sheet'
export type GlassSurfaceElement = 'div' | 'button' | 'span' | 'nav' | 'section' | 'aside' | 'header' | 'label'

export interface GlassSurfaceProps extends Omit<HTMLAttributes<HTMLElement>, 'color'> {
  as?: GlassSurfaceElement
  material?: GlassMaterial
  interactive?: GlassInteractiveMode
  elevation?: GlassElevation
  /** Show Plane 2 6px curved-edge meniscus refraction annulus. */
  meniscus?: boolean
  /** Show Plane 4 proximity-gated pointer caustic and press bloom. */
  caustic?: boolean
  /** Optional CSS color/token override for Plane 1 tint (`--lg-tint`). */
  tint?: string
  /** Optional custom backdrop blur override in px. */
  blur?: number
  /** Enable Chromium progressive SVG SDF meniscus displacement (strictly no-op on WebKit). */
  optics?: boolean
  /** Button type when `as="button"`. */
  type?: 'button' | 'submit' | 'reset'
  /** Disabled state for interactive surfaces. */
  disabled?: boolean
  children?: ReactNode
}

export const GlassSurface = forwardRef<HTMLElement, GlassSurfaceProps>(function GlassSurface(
  {
    as = 'div',
    material = 'regular',
    interactive = 'none',
    elevation = 'surface',
    meniscus,
    caustic,
    tint,
    blur,
    optics = false,
    disabled = false,
    className,
    style,
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
    onKeyDown,
    onKeyUp,
    onBlur,
    children,
    ...rest
  },
  forwardedRef,
) {
  const internalRef = useRef<HTMLElement | null>(null)

  const setRef = useCallback(
    (node: HTMLElement | null) => {
      internalRef.current = node
      if (typeof forwardedRef === 'function') {
        forwardedRef(node)
      } else if (forwardedRef) {
        forwardedRef.current = node
      }
    },
    [forwardedRef],
  )

  const showMeniscus = meniscus ?? (elevation !== 'surface' || interactive === 'chrome')
  const showCaustic = caustic ?? (interactive !== 'none' || elevation === 'floating' || elevation === 'menu')

  const { pressed, handlers } = usePressBloom(internalRef, {
    mode: interactive,
    disabled,
  })

  useEffect(() => {
    const el = internalRef.current
    if (!el || (!showCaustic && interactive !== 'chrome')) return
    return registerGlassLightSurface(el, { chrome: interactive === 'chrome' })
  }, [interactive, showCaustic])

  useOpticsFilter(internalRef, {
    enabled: optics && showMeniscus,
    kind: 'meniscus',
  })

  const mergedStyle = useMemo<CSSProperties | undefined>(() => {
    if (tint === undefined && blur === undefined) return style
    const next: Record<string, string | number | undefined> = { ...(style as Record<string, string | number | undefined>) }
    if (tint !== undefined) {
      next['--lg-tint'] = tint
    }
    if (blur !== undefined) {
      next['--lg-backdrop-filter'] = blur <= 0 ? 'none' : `blur(${blur}px) saturate(150%) brightness(105%)`
    }
    return next as CSSProperties
  }, [blur, style, tint])

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      handlers.onPointerDown(event)
      onPointerDown?.(event)
    },
    [handlers, onPointerDown],
  )

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      handlers.onPointerUp(event)
      onPointerUp?.(event)
    },
    [handlers, onPointerUp],
  )

  const handlePointerCancel = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      handlers.onPointerCancel(event)
      onPointerCancel?.(event)
    },
    [handlers, onPointerCancel],
  )

  const handlePointerLeave = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      handlers.onPointerLeave(event)
      onPointerLeave?.(event)
    },
    [handlers, onPointerLeave],
  )

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      handlers.onKeyDown(event)
      onKeyDown?.(event)
    },
    [handlers, onKeyDown],
  )

  const handleKeyUp = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      handlers.onKeyUp(event)
      onKeyUp?.(event)
    },
    [handlers, onKeyUp],
  )

  const handleBlur = useCallback(
    (event: React.FocusEvent<HTMLElement>) => {
      handlers.onBlur()
      onBlur?.(event)
    },
    [handlers, onBlur],
  )

  const Tag = as as 'div'
  const extraProps: Record<string, unknown> = { ...rest }
  if (as === 'button') {
    extraProps.disabled = disabled
  } else if (disabled) {
    extraProps['aria-disabled'] = true
  }

  return (
    <Tag
      {...extraProps}
      ref={setRef as React.Ref<HTMLDivElement>}
      data-glass-host=""
      data-glass-material={material}
      data-glass-interactive={interactive}
      data-glass-elevation={elevation}
      data-glass-pressed={pressed ? 'true' : undefined}
      className={cn('lg-surface', className)}
      style={mergedStyle}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleBlur}
    >
      <span className="lg-planes" aria-hidden="true">
        <span className="lg-backdrop" />
        {showMeniscus ? <span className="lg-meniscus" /> : null}
        <span className="lg-fresnel-rim" />
        {showCaustic ? <span className="lg-caustic" /> : null}
      </span>
      {children}
    </Tag>
  )
})

export default GlassSurface
