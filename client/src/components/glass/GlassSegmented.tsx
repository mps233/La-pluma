import { useRef, type CSSProperties, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { GlassTabs, type GlassTabOption } from './GlassTabs'

export interface GlassSegmentedOption {
  label: ReactNode
  icon?: ReactNode
}

export interface GlassSegmentedProps {
  options: Array<string | GlassSegmentedOption>
  value: number
  onChange?: (index: number) => void
  size?: 'sm' | 'md'
  /** Stretch across the container on tablet/desktop (e.g. in-column filter strips). Mobile always fills width. */
  fullWidth?: boolean
  className?: string
  style?: CSSProperties
  'aria-label'?: string
}

const SEGMENTED_LIFT_SCALE = { x: 1.39, y: 1.69 }

/** First-party iOS 27 Liquid Glass segmented control backed by GlassTabs + GlassDropletLens. */
export function GlassSegmented({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  className = '',
  style,
  'aria-label': ariaLabel,
}: GlassSegmentedProps) {
  const hostRef = useRef<HTMLSpanElement>(null)

  const tabs: GlassTabOption<string>[] = options.map((option, index) => {
    const key = `seg-${index}`
    if (typeof option === 'string') return { value: key, label: option }
    return { value: key, label: option.label, icon: option.icon }
  })

  const activeValue = value >= 0 && value < options.length ? `seg-${value}` : null

  return (
    <span
      ref={hostRef}
      data-full-width={fullWidth ? 'true' : undefined}
      className={cn('lg-host lg-segmented', className)}
      style={style}
    >
      <GlassTabs
        aria-label={ariaLabel ?? '分段选择'}
        size={size === 'sm' ? 'sm' : 'md'}
        value={activeValue}
        onValueChange={(next: string) => {
          const parsed = Number(next.slice(4))
          if (!Number.isNaN(parsed)) onChange?.(parsed)
        }}
        options={tabs}
        dropletVariant="segmented"
        liftScale={SEGMENTED_LIFT_SCALE}
      />
    </span>
  )
}

export default GlassSegmented
