import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import './skeleton.css'

export interface SkelBarProps {
  width?: number | string
  height?: number | string
  className?: string
  style?: CSSProperties
}

export function SkelBar({ width = '100%', height = '0.75rem', className = '', style }: SkelBarProps) {
  return (
    <span
      aria-hidden="true"
      className={`skel-surface skel-bar ${className}`.trim()}
      style={{ width, height, ...style }}
    />
  )
}

export interface SkelBlockProps {
  width?: number | string
  height?: number | string
  radius?: 'xs' | 'sm' | 'md' | 'lg' | 'pill'
  className?: string
  style?: CSSProperties
}

export function SkelBlock({
  width = '100%',
  height = '4rem',
  radius = 'md',
  className = '',
  style,
}: SkelBlockProps) {
  return (
    <div
      aria-hidden="true"
      data-radius={radius}
      className={`skel-surface skel-block ${className}`.trim()}
      style={{ width, height, ...style }}
    />
  )
}

export interface SkelCircleProps {
  size?: number | string
  className?: string
  style?: CSSProperties
}

export function SkelCircle({ size = '2rem', className = '', style }: SkelCircleProps) {
  return (
    <span
      aria-hidden="true"
      className={`skel-surface skel-circle ${className}`.trim()}
      style={{ width: size, height: size, ...style }}
    />
  )
}

export interface SkelPillProps {
  width?: number | string
  height?: number | string
  className?: string
  style?: CSSProperties
}

export function SkelPill({ width = '5rem', height = '1.75rem', className = '', style }: SkelPillProps) {
  return (
    <span
      aria-hidden="true"
      className={`skel-surface skel-pill ${className}`.trim()}
      style={{ width, height, ...style }}
    />
  )
}

export interface SkeletonGateProps {
  loading: boolean
  skeleton: ReactNode
  children: ReactNode
  className?: string
  fill?: boolean
  shrink?: boolean
  label?: string
}

/**
 * Transitions cleanly from a card-aligned skeleton to live content.
 * Preserves flex-fill (`fill`) and flex-shrink (`shrink`) layout contracts and
 * adds zero extra wrappers when already loaded from initial render.
 */
export function SkeletonGate({
  loading,
  skeleton,
  children,
  className = '',
  fill = false,
  shrink = false,
  label = '正在加载',
}: SkeletonGateProps) {
  const [prevLoading, setPrevLoading] = useState(loading)
  const [hasRevealed, setHasRevealed] = useState(false)
  const [revealAnimating, setRevealAnimating] = useState(false)

  if (prevLoading !== loading) {
    setPrevLoading(loading)
    if (prevLoading && !loading) {
      setHasRevealed(true)
      setRevealAnimating(true)
    }
  }

  useEffect(() => {
    if (!revealAnimating) return
    // Drop the one-shot reveal class once it settles so a hidden workspace
    // (Activity display toggles) does not replay it from opacity 0 on return.
    const timer = window.setTimeout(() => setRevealAnimating(false), 260)
    return () => window.clearTimeout(timer)
  }, [revealAnimating])

  const modeClass = fill ? 'skel-fill' : shrink ? 'skel-shrink' : ''
  const hostClass = `skel-host ${modeClass} ${className}`.trim()

  if (loading) {
    return (
      <div className={hostClass} role="status" aria-busy="true" aria-label={label}>
        {skeleton}
      </div>
    )
  }

  if (!hasRevealed && !fill && !shrink && !className) {
    return <>{children}</>
  }

  return (
    <div
      className={`${hostClass}${revealAnimating ? ' skel-content-reveal' : ''}`.trim()}
      onAnimationEnd={event => {
        if (event.target === event.currentTarget) setRevealAnimating(false)
      }}
    >
      {children}
    </div>
  )
}
