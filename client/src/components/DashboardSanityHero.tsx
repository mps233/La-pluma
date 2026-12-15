import { FlaskConical } from '@/icons'
import type { LiveSanityReading } from '@/utils/sklandSanity'
import { formatRemainingDuration } from '@/utils/format'

function formatCompactEta(secs: number): string {
  if (secs <= 0) return '已满'
  const hours = Math.floor(secs / 3600)
  const mins = Math.ceil((secs % 3600) / 60)
  if (hours > 0 && mins > 0 && mins < 60) return `${hours}h${mins}m`
  if (hours > 0) return `${hours}h`
  return `${Math.max(1, mins)}m`
}

export function SanityHeroDial({ sanity }: { sanity: LiveSanityReading }) {
  const tone = sanity.isFull ? 'is-full' : sanity.isHigh ? 'is-high' : ''
  const clamped = Math.max(0, Math.min(100, sanity.percent))
  const clockLabel = sanity.isFull
    ? '已满'
    : sanity.fullAtLabel || formatCompactEta(sanity.remainSecs)
  const recoveryTooltip = sanity.isFull
    ? '理智已回满'
    : `${formatRemainingDuration(sanity.remainSecs)}后回满${sanity.fullAtLabel ? `（${sanity.fullAtLabel}）` : ''}`

  return (
    <div className={`dashboard-flow-sanity-tile ${tone}`} title={recoveryTooltip}>
      <div className="dashboard-flow-tile-head">
        <div className="flex min-w-0 items-center gap-1.5">
          <FlaskConical className={`dashboard-flow-sanity-glyph ${tone}`} strokeWidth={1.9} aria-hidden="true" />
          <span className="truncate text-xs font-medium text-secondary">理智</span>
        </div>
        <span className={`dashboard-flow-tile-meta tabular-nums ${tone}`}>
          {clockLabel}
        </span>
      </div>

      <div className="dashboard-flow-sanity-reading">
        <span className={`dashboard-flow-sanity-value ${tone}`}>{sanity.current}</span>
        <span className="dashboard-flow-sanity-max">/{sanity.max}</span>
      </div>

      <div
        className={`dashboard-flow-meter ${tone}`}
        role="progressbar"
        aria-label="当前理智"
        aria-valuemin={0}
        aria-valuemax={sanity.max}
        aria-valuenow={sanity.current}
        aria-valuetext={`${sanity.current}/${sanity.max}（${recoveryTooltip}）`}
      >
        <div className="dashboard-flow-meter-track">
          <div className="dashboard-flow-meter-ticks" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          {clamped > 0 && (
            <div
              className="dashboard-flow-meter-fill"
              style={{ width: `${clamped.toFixed(1)}%` }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
