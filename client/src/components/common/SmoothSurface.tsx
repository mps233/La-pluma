import type { CSSProperties, HTMLAttributes } from 'react'

// Keep in sync with --app-continuous-radius (1rem) in ios-theme.css.
const IOS_CONTINUOUS_RADIUS = 16

let nativeSquircleCache: boolean | null = null

function supportsNativeSquircle(): boolean {
  if (nativeSquircleCache !== null) return nativeSquircleCache
  nativeSquircleCache =
    typeof CSS !== 'undefined'
    && typeof CSS.supports === 'function'
    && CSS.supports('corner-shape', 'squircle')
  return nativeSquircleCache
}

interface SmoothSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  radius?: number
  smoothing?: number
}

/**
 * Pure GPU-native rounded surface. Uses CSS `border-radius` (plus native
 * `corner-shape: squircle` where supported) instead of JS-generated SVG
 * `clip-path: path(...)` masks, eliminating per-frame WebKit mask tessellation
 * and vector-mask VRAM overhead during window resize and sidebar springs.
 */
export default function SmoothSurface({
  children,
  radius = IOS_CONTINUOUS_RADIUS,
  smoothing: _smoothing,
  style,
  ...props
}: SmoothSurfaceProps) {
  const resolvedStyle: CSSProperties = supportsNativeSquircle()
    ? ({ borderRadius: radius, cornerShape: 'squircle', ...style } as CSSProperties)
    : { borderRadius: radius, ...style }

  return (
    <div
      {...props}
      data-slot="smooth-corners"
      style={resolvedStyle}
    >
      {children}
    </div>
  )
}
