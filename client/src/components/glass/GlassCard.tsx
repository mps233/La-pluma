import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassElevation, type GlassMaterial } from './GlassSurface'
import type { GlassInteractiveMode } from './core/liquidPhysics'

export interface GlassCardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'color'> {
  material?: GlassMaterial
  /** Retained for call-site compatibility (native CSS compositor updates live over video/scroll). */
  live?: boolean
  blur?: number
  tint?: number | string
  interactive?: GlassInteractiveMode
  elevation?: GlassElevation
  meniscus?: boolean
  optics?: boolean
  children?: ReactNode
}

export const GlassCard = forwardRef<HTMLDivElement, GlassCardProps>(function GlassCard(
  {
    material = 'regular',
    live = false,
    blur,
    tint,
    interactive = 'none',
    elevation = 'surface',
    meniscus = true,
    optics = false,
    className,
    children,
    ...rest
  },
  ref,
) {
  const resolvedTint = typeof tint === 'string' ? tint : undefined

  return (
    <GlassSurface
      {...rest}
      ref={ref as React.Ref<HTMLElement>}
      as="div"
      material={material}
      interactive={interactive}
      elevation={elevation}
      meniscus={meniscus}
      optics={optics}
      blur={blur}
      tint={resolvedTint}
      data-material={material}
      data-live={live ? 'true' : undefined}
      className={cn('lg-card', className)}
    >
      {children}
    </GlassSurface>
  )
})

export default GlassCard
