import { FlaskConical } from '@/icons'
import type { LiveSanityReading } from '@/utils/sklandSanity'
import { formatRemainingDuration } from '@/utils/format'

function formatCompactEta(secs: number): string {
  if (secs <= 0) return '已满'
  const hours = Math.floor(secs / 3600)
  const mins = Math.ceil((secs % 3600) / 60)
  if (hours > 0 && mins > 0 && mins < 60) return `${hours}h ${mins}m`
  if (hours > 0) return `${hours}h`
  return `${Math.max(1, mins)}m`
}

export function SanityHeroDial({ sanity }: { sanity: LiveSanityReading }) {
  const tone = sanity.isFull ? 'is-full' : sanity.isHigh ? 'is-high' : ''
  const clamped = Math.max(0, Math.min(100, sanity.percent))
  const etaShort = sanity.isFull ? '' : formatCompactEta(sanity.remainSecs)
  const clockLabel = sanity.isFull
    ? '已回满'
    : sanity.fullAtLabel || etaShort
  const recoveryTooltip = sanity.isFull
    ? '理智已回满'
    : `${formatRemainingDuration(sanity.remainSecs)}后回满${sanity.fullAtLabel ? `（${sanity.fullAtLabel}）` : ''}`

  return (
    <div className={`dashboard-flow-sanity-hero ${tone}`} title={recoveryTooltip}>
      <div className="dashboard-flow-sanity-top">
        <div className="dashboard-flow-sanity-reading">
          <FlaskConical className={`dashboard-flow-sanity-glyph ${tone}`} strokeWidth={1.85} aria-hidden="true" />
          <span className={`dashboard-flow-sanity-value ${tone}`}>{sanity.current}</span>
          <span className="dashboard-flow-sanity-max">/{sanity.max}</span>
        </div>

        <div className={`dashboard-flow-sanity-meta tabular-nums ${tone}`}>
          <span className="dashboard-flow-sanity-clock">{clockLabel}</span>
          {!sanity.isFull && sanity.fullAtLabel && etaShort ? (
            <span className="dashboard-flow-sanity-eta">{etaShort}</span>
          ) : null}
        </div>
      </div>

      <div
        className={`dashboard-flow-sanity-meter ${tone}`}
        role="progressbar"
        aria-label="当前理智"
        aria-valuemin={0}
        aria-valuemax={sanity.max}
        aria-valuenow={sanity.current}
        aria-valuetext={`${sanity.current}/${sanity.max}（${recoveryTooltip}）`}
      >
        <div className="dashboard-flow-sanity-track">
          <div className="dashboard-flow-sanity-ticks" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          {clamped > 0 && (
            <div
              className="dashboard-flow-sanity-fill"
              style={{ width: `${clamped.toFixed(1)}%` }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
