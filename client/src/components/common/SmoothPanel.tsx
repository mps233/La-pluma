import type { HTMLAttributes, Ref } from 'react'
import SmoothSurface from './SmoothSurface'

// Keep in sync with --app-continuous-radius (16px) in ios-theme.css.
const PANEL_RADII = {
  panel: 16,
  compact: 16,
} as const

interface SmoothPanelProps extends HTMLAttributes<HTMLDivElement> {
  cornerSize?: keyof typeof PANEL_RADII
  surfaceClassName?: string
  ref?: Ref<HTMLDivElement>
}

/**
 * Continuous-corner panel with an unclipped shell for shadows and motion.
 */
export default function SmoothPanel({
  children,
  className = '',
  cornerSize = 'panel',
  surfaceClassName = '',
  ref,
  ...props
}: SmoothPanelProps) {
  return (
    <div
      ref={ref}
      {...props}
      className={`smooth-panel-shell smooth-panel-${cornerSize} surface-panel ${className}`}
      data-smooth-corners="true"
    >
      <SmoothSurface
        radius={PANEL_RADII[cornerSize]}
        className={`smooth-panel-surface ${surfaceClassName}`}
      >
        {children}
      </SmoothSurface>
    </div>
  )
}
