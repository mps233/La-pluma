import { forwardRef, useCallback, useRef, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useOpticsFilter } from './core/opticsEngine'

export type GlassDropletVariant = 'recessed' | 'segmented' | 'solid'

export interface GlassDropletLensProps extends HTMLAttributes<HTMLDivElement> {
  /** Resting pill appearance: 'recessed' (TabBar), 'segmented' (Picker), or 'solid' (Switch thumb). */
  variant?: GlassDropletVariant
  /** Optional counter-translated DOM mirror rendered inside the 1.21x magnifying lens. */
  mirror?: ReactNode
  /** Dimensions of the mirrored parent track so the magnified mirror aligns cleanly. */
  mirrorSize?: { width: number; height: number }
  /** Enable Chromium SVG 0.82:1.00:1.18 chromatic displacement filter (no-op on WebKit). */
  optics?: boolean
  'data-glass-highlight'?: string
  'data-glass-thumb'?: string
}

export const GlassDropletLens = forwardRef<HTMLDivElement, GlassDropletLensProps>(
  function GlassDropletLens(
    {
      variant = 'solid',
      mirror,
      mirrorSize,
      optics = true,
      className,
      children,
      ...rest
    },
    forwardedRef,
  ) {
    const internalRef = useRef<HTMLDivElement | null>(null)

    const setRef = useCallback(
      (node: HTMLDivElement | null) => {
        internalRef.current = node
        if (typeof forwardedRef === 'function') {
          forwardedRef(node)
        } else if (forwardedRef) {
          forwardedRef.current = node
        }
      },
      [forwardedRef],
    )

    useOpticsFilter(internalRef, {
      enabled: optics,
      kind: 'droplet',
    })

    const mirrorStyle: CSSProperties | undefined = mirrorSize
      ? { width: mirrorSize.width, height: mirrorSize.height }
      : undefined

    return (
      <div
        {...rest}
        ref={setRef}
        aria-hidden="true"
        data-droplet-variant={variant}
        className={cn('lg-droplet', className)}
      >
        <span className="lg-droplet-rest" />
        <span className="lg-droplet-lens" />
        {mirror != null ? (
          <div className="lg-droplet-mirror" style={mirrorStyle}>
            {mirror}
          </div>
        ) : null}
        <span className="lg-droplet-dispersion" />
        <span className="lg-droplet-frost" />
        <span className="lg-droplet-rim" />
        {children}
      </div>
    )
  },
)

export default GlassDropletLens
