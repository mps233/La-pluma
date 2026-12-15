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

      <div className="dashboard-flow-tile-main dashboard-flow-sanity-reading">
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

interface StatCell {
  key: string
  label: string
  primary: string
  secondary?: string
  note?: string
  tooltip: string
  tone?: 'done' | 'warn' | 'accent'
}

export function DoctorQuickStats({ status }: { status: SklandStatus }) {
  const cells: StatCell[] = []

  if (status.routine && status.routine.dailyTotal > 0) {
    const cur = status.routine.dailyCurrent
    const max = status.routine.dailyTotal
    cells.push({
      key: 'daily',
      label: '日常',
      primary: `${cur}`,
      secondary: `/${max}`,
      tooltip: `日常任务 ${cur}/${max}`,
      tone: cur >= max ? 'done' : undefined,
    })
  }
  if (status.routine && status.routine.weeklyTotal > 0) {
    const cur = status.routine.weeklyCurrent
    const max = status.routine.weeklyTotal
    cells.push({
      key: 'weekly',
      label: '周常',
      primary: `${cur}`,
      secondary: `/${max}`,
      tooltip: `周常任务 ${cur}/${max}`,
      tone: cur >= max ? 'done' : undefined,
    })
  }
  if (status.campaign && status.campaign.total > 0) {
    const cur = status.campaign.current
    const max = status.campaign.total
    cells.push({
      key: 'campaign',
      label: '剿灭',
      primary: `${cur}`,
      secondary: `/${max}`,
      tooltip: `本周剿灭 ${cur}/${max}`,
      tone: cur >= max ? 'done' : undefined,
    })
  }
  if (status.building && status.building.laborMax > 0) {
    const cur = status.building.laborCurrent
    const max = status.building.laborMax
    const notes: string[] = []
    if (status.building.tiredCount > 0) notes.push(`疲劳 ${status.building.tiredCount}`)
    if (status.building.recruitReady > 0) notes.push(`公招 ${status.building.recruitReady}`)
    cells.push({
      key: 'labor',
      label: '无人机',
      primary: `${cur}`,
      secondary: `/${max}`,
      note: notes.join(' · ') || undefined,
      tooltip: `基建无人机 ${cur}/${max}${notes.length ? ` · ${notes.join(' · ')}` : ''}`,
      tone: status.building.tiredCount > 0 || cur >= max ? 'warn' : status.building.recruitReady > 0 ? 'accent' : undefined,
    })
  } else if (status.training && status.training.remainSecs > 0) {
    cells.push({
      key: 'training',
      label: '训练室',
      primary: status.training.traineeName || '进行中',
      note: formatCompactEta(status.training.remainSecs),
      tooltip: `训练室 ${status.training.traineeName || '进行中'} · 剩余 ${formatRemainingDuration(status.training.remainSecs)}`,
      tone: 'accent',
    })
  }

  if (cells.length === 0) return null

  return (
    <div className="dashboard-flow-stats" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }} aria-label="罗德岛进度">
      {cells.map(cell => (
        <div key={cell.key} className="dashboard-flow-stat-cell" title={cell.tooltip}>
          <div className="dashboard-flow-stat-head">
            <span className="dashboard-flow-stat-label">{cell.label}</span>
            {cell.note ? (
              <span className={`dashboard-flow-stat-note tabular-nums${cell.tone ? ` is-${cell.tone}` : ''}`}>
                {cell.note}
              </span>
            ) : null}
          </div>
          <div className={`dashboard-flow-stat-value tabular-nums${cell.tone ? ` is-${cell.tone}` : ''}`}>
            <span>{cell.primary}</span>
            {cell.secondary ? <span className="dashboard-flow-stat-sub">{cell.secondary}</span> : null}
          </div>
        </div>
      ))}
    </div>
  )
}
