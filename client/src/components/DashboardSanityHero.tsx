import { FlaskConical } from '@/icons'
import type { SklandStatus } from '@/types/components'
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

interface MicroStat {
  key: string
  short: string
  value: string
  tooltip: string
  tone?: 'done' | 'warn' | 'accent'
}

function collectMicroStats(status?: SklandStatus | null): MicroStat[] {
  if (!status) return []
  const items: MicroStat[] = []
  if (status.routine && status.routine.dailyTotal > 0) {
    const cur = status.routine.dailyCurrent
    const max = status.routine.dailyTotal
    items.push({
      key: 'daily',
      short: '日',
      value: `${cur}/${max}`,
      tooltip: `日常任务 ${cur}/${max}`,
      tone: cur >= max ? 'done' : undefined,
    })
  }
  if (status.routine && status.routine.weeklyTotal > 0) {
    const cur = status.routine.weeklyCurrent
    const max = status.routine.weeklyTotal
    items.push({
      key: 'weekly',
      short: '周',
      value: `${cur}/${max}`,
      tooltip: `周常任务 ${cur}/${max}`,
      tone: cur >= max ? 'done' : undefined,
    })
  }
  if (status.campaign && status.campaign.total > 0) {
    const cur = status.campaign.current
    const max = status.campaign.total
    items.push({
      key: 'campaign',
      short: '剿',
      value: `${cur}`,
      tooltip: `本周剿灭 ${cur}/${max}`,
      tone: cur >= max ? 'done' : undefined,
    })
  }
  if (status.building && status.building.laborMax > 0) {
    const cur = status.building.laborCurrent
    const max = status.building.laborMax
    const extra: string[] = []
    if (status.building.tiredCount > 0) extra.push(`疲劳 ${status.building.tiredCount}`)
    if (status.building.recruitReady > 0) extra.push(`公招 ${status.building.recruitReady}`)
    items.push({
      key: 'labor',
      short: '机',
      value: `${cur}`,
      tooltip: `基建无人机 ${cur}/${max}${extra.length ? ` · ${extra.join(' · ')}` : ''}`,
      tone: status.building.tiredCount > 0 || cur >= max ? 'warn' : status.building.recruitReady > 0 ? 'accent' : undefined,
    })
  } else if (status.training && status.training.remainSecs > 0) {
    items.push({
      key: 'training',
      short: '训',
      value: formatCompactEta(status.training.remainSecs),
      tooltip: `训练室 ${status.training.traineeName || '进行中'} · 剩余 ${formatRemainingDuration(status.training.remainSecs)}`,
      tone: 'accent',
    })
  }
  return items
}

export function SanityLiquidBackdrop({ sanity }: { sanity: LiveSanityReading }) {
  const tone = sanity.isFull ? 'is-full' : sanity.isHigh ? 'is-high' : ''
  const clamped = Math.max(0, Math.min(100, sanity.percent))
  // Keep a small visible water pool floor when sanity > 0 so the wave sits naturally above the bottom rim.
  const visualHeight = clamped <= 0 ? 0 : clamped >= 100 ? 100 : Math.max(12, Math.min(92, clamped))
  const recoveryTooltip = sanity.isFull
    ? '理智已回满'
    : `${formatRemainingDuration(sanity.remainSecs)}后回满${sanity.fullAtLabel ? `（${sanity.fullAtLabel}）` : ''}`

  return (
    <div
      className={`dashboard-sanity-liquid ${tone}`}
      role="progressbar"
      aria-label="当前理智"
      aria-valuemin={0}
      aria-valuemax={sanity.max}
      aria-valuenow={sanity.current}
      aria-valuetext={`${sanity.current}/${sanity.max}（${recoveryTooltip}）`}
    >
      {visualHeight > 0 && (
        <div
          className={`dashboard-sanity-liquid-fill${clamped >= 99.5 ? ' is-capped' : ''}`}
          style={{ height: `${visualHeight.toFixed(1)}%` }}
        >
          <span className="dashboard-sanity-wave dashboard-sanity-wave-back" aria-hidden="true" />
          <span className="dashboard-sanity-wave dashboard-sanity-wave-front" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}

export function SanityHeroDial({
  sanity,
  status,
}: {
  sanity: LiveSanityReading
  status?: SklandStatus | null
}) {
  const tone = sanity.isFull ? 'is-full' : sanity.isHigh ? 'is-high' : ''
  const clockLabel = sanity.isFull
    ? '已满'
    : sanity.fullAtLabel || formatCompactEta(sanity.remainSecs)
  const recoveryTooltip = sanity.isFull
    ? '理智已回满'
    : `${formatRemainingDuration(sanity.remainSecs)}后回满${sanity.fullAtLabel ? `（${sanity.fullAtLabel}）` : ''}`
  const microStats = collectMicroStats(status)

  return (
    <div className={`dashboard-bento-sanity ${tone}`} title={recoveryTooltip}>
      <div className="dashboard-bento-sanity-primary">
        <FlaskConical className={`dashboard-flow-sanity-glyph ${tone}`} strokeWidth={1.85} aria-hidden="true" />
        <div className="dashboard-flow-sanity-reading">
          <span className={`dashboard-flow-sanity-value ${tone}`}>{sanity.current}</span>
          <span className="dashboard-flow-sanity-max">/{sanity.max}</span>
        </div>
      </div>

      <div className="dashboard-bento-sanity-aside">
        <span className={`dashboard-bento-sanity-eta tabular-nums ${tone}`}>
          {clockLabel}
        </span>
        {microStats.length > 0 && (
          <div className="dashboard-bento-micro-stats tabular-nums" aria-label="罗德岛进度">
            {microStats.map((item, idx) => (
              <span key={item.key} className="dashboard-bento-micro-item" title={item.tooltip}>
                {idx > 0 && <span className="dashboard-bento-micro-sep" aria-hidden="true">·</span>}
                <span className="dashboard-bento-micro-key">{item.short}</span>
                <span className={`dashboard-bento-micro-val${item.tone ? ` is-${item.tone}` : ''}`}>{item.value}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
