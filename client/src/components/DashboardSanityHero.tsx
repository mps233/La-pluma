import type { ReactNode } from 'react'
import { Check, Clock3, FlaskConical, Sparkles } from '@/icons'
import type { SklandStatus } from '@/types/components'
import type { LiveSanityReading } from '@/utils/sklandSanity'
import { formatRemainingDuration } from '@/utils/format'

interface MiniMeterItem {
  key: string
  label: string
  value: string
  tooltip: string
  percent: number
  tone: 'default' | 'done' | 'warn' | 'accent'
}

interface AlertBadgeItem {
  key: string
  label: string
  value: string
  tooltip: string
  tone: 'warn' | 'accent'
  icon?: ReactNode
}

function formatCompactDuration(secs: number): string {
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
  const recoveryShort = sanity.isFull
    ? '已满'
    : sanity.fullAtLabel || formatCompactDuration(sanity.remainSecs)
  const recoveryTooltip = sanity.isFull
    ? '理智已回满'
    : `${formatRemainingDuration(sanity.remainSecs)}后回满${sanity.fullAtLabel ? `（${sanity.fullAtLabel}）` : ''}`

  return (
    <div className="dashboard-flow-sanity-hero">
      <div className="dashboard-flow-sanity-top">
        <div className="dashboard-flow-sanity-figure">
          <FlaskConical className={`dashboard-flow-sanity-glyph ${tone}`} strokeWidth={2} aria-hidden="true" />
          <span className={`dashboard-flow-sanity-value ${tone}`}>{sanity.current}</span>
          <span className="dashboard-flow-sanity-slash" aria-hidden="true">/</span>
          <span className="dashboard-flow-sanity-max">{sanity.max}</span>
        </div>
        <div className={`dashboard-flow-sanity-clock ${tone}`} title={recoveryTooltip}>
          {sanity.isFull ? (
            <Check className="h-3 w-3 shrink-0" strokeWidth={2.4} aria-hidden="true" />
          ) : (
            <Clock3 className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
          )}
          <span className="tabular-nums">{recoveryShort}</span>
          {!sanity.isFull && sanity.remainSecs > 0 ? (
            <span className="dashboard-flow-sanity-eta tabular-nums">
              {formatCompactDuration(sanity.remainSecs)}
            </span>
          ) : null}
        </div>
      </div>
      <div
        className="dashboard-flow-sanity-bar"
        role="progressbar"
        aria-label="当前理智"
        aria-valuemin={0}
        aria-valuemax={sanity.max}
        aria-valuenow={sanity.current}
        aria-valuetext={`${sanity.current}/${sanity.max}（${recoveryTooltip}）`}
        title={recoveryTooltip}
      >
        <span
          className={`dashboard-flow-sanity-bar-fill ${tone}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  )
}

export function DoctorGaugeStrip({ status }: { status: SklandStatus }) {
  const meters: MiniMeterItem[] = []
  const alerts: AlertBadgeItem[] = []

  if (status.routine && status.routine.dailyTotal > 0) {
    const cur = status.routine.dailyCurrent
    const max = status.routine.dailyTotal
    meters.push({
      key: 'daily',
      label: '日常',
      value: `${cur}/${max}`,
      tooltip: `日常任务 ${cur}/${max}`,
      percent: Math.min(100, Math.max(0, (cur / max) * 100)),
      tone: cur >= max ? 'done' : 'default',
    })
  }
  if (status.routine && status.routine.weeklyTotal > 0) {
    const cur = status.routine.weeklyCurrent
    const max = status.routine.weeklyTotal
    meters.push({
      key: 'weekly',
      label: '周常',
      value: `${cur}/${max}`,
      tooltip: `周常任务 ${cur}/${max}`,
      percent: Math.min(100, Math.max(0, (cur / max) * 100)),
      tone: cur >= max ? 'done' : 'default',
    })
  }
  if (status.campaign && status.campaign.total > 0) {
    const cur = status.campaign.current
    const max = status.campaign.total
    meters.push({
      key: 'campaign',
      label: '剿灭',
      value: `${cur}`,
      tooltip: `本周剿灭 ${cur}/${max}`,
      percent: Math.min(100, Math.max(0, (cur / max) * 100)),
      tone: cur >= max ? 'done' : 'default',
    })
  }
  if (status.building && status.building.laborMax > 0) {
    const cur = status.building.laborCurrent
    const max = status.building.laborMax
    meters.push({
      key: 'labor',
      label: '无人机',
      value: `${cur}/${max}`,
      tooltip: `基建无人机 ${cur}/${max}`,
      percent: Math.min(100, Math.max(0, (cur / max) * 100)),
      tone: cur >= max ? 'warn' : 'default',
    })
  }

  if (status.building && status.building.tiredCount > 0) {
    alerts.push({
      key: 'tired',
      label: '疲劳',
      value: `${status.building.tiredCount}`,
      tooltip: `${status.building.tiredCount} 名基建干员疲劳`,
      tone: 'warn',
    })
  }
  if (status.building && status.building.recruitReady > 0) {
    alerts.push({
      key: 'recruit',
      label: '公招',
      value: `${status.building.recruitReady}`,
      tooltip: `${status.building.recruitReady} 个公开招募可领取`,
      tone: 'accent',
    })
  }
  if (status.training && status.training.remainSecs > 0) {
    const remainShort = formatCompactDuration(status.training.remainSecs)
    alerts.push({
      key: 'training',
      label: status.training.traineeName || '训练',
      value: remainShort,
      tooltip: `训练室 ${status.training.traineeName || '进行中'} · 剩余 ${formatRemainingDuration(status.training.remainSecs)}`,
      tone: 'accent',
      icon: <Sparkles className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />,
    })
  }

  if (meters.length === 0 && alerts.length === 0) return null

  return (
    <div className="dashboard-flow-meters" aria-label="罗德岛实时概览">
      {meters.map(item => (
        <div key={item.key} className="dashboard-flow-meter-item" title={item.tooltip}>
          <div className="dashboard-flow-meter-head">
            <span className="dashboard-flow-meter-label">{item.label}</span>
            <span className={`dashboard-flow-meter-val tabular-nums is-${item.tone}`}>{item.value}</span>
          </div>
          <div className="dashboard-flow-meter-track" aria-hidden="true">
            <span
              className={`dashboard-flow-meter-fill is-${item.tone}`}
              style={{ width: `${item.percent}%` }}
            />
          </div>
        </div>
      ))}
      {alerts.length > 0 && (
        <div className="dashboard-flow-alert-group">
          {alerts.map(item => (
            <div key={item.key} className={`dashboard-flow-alert-item is-${item.tone}`} title={item.tooltip}>
              {item.icon ?? <span className="dashboard-flow-alert-dot" aria-hidden="true" />}
              <span className="dashboard-flow-alert-label">{item.label}</span>
              <strong className="dashboard-flow-alert-val tabular-nums">{item.value}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
