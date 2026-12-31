import { useEffect, useRef } from 'react'
import {
  CampaignIcon,
  Check,
  Clock3,
  DailyMissionIcon,
  DroneIcon,
  FlaskConical,
  GraduationCap,
  WeeklyMissionIcon,
  type IconComponent,
} from '@/icons'
import type { SklandStatus } from '@/types/components'
import type { LiveSanityReading } from '@/utils/sklandSanity'
import { formatRemainingDuration } from '@/utils/format'
import { joinAmbientClock, leaveAmbientClock } from '@/utils/ambientClock'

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
  Icon: IconComponent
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
      Icon: DailyMissionIcon,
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
      Icon: WeeklyMissionIcon,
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
      Icon: CampaignIcon,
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
      Icon: DroneIcon,
      value: `${cur}`,
      tooltip: `基建无人机 ${cur}/${max}${extra.length ? ` · ${extra.join(' · ')}` : ''}`,
      tone: status.building.tiredCount > 0 || cur >= max ? 'warn' : status.building.recruitReady > 0 ? 'accent' : undefined,
    })
  } else if (status.training && status.training.remainSecs > 0) {
    items.push({
      key: 'training',
      Icon: GraduationCap,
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
  // Keep the animated wave crest visible below the top identity row even near/at cap.
  const visualHeight = clamped <= 0 ? 0 : clamped >= 100 ? 78 : Math.max(16, Math.min(74, 14 + clamped * 0.6))
  const recoveryTooltip = sanity.isFull
    ? '理智已回满'
    : `${formatRemainingDuration(sanity.remainSecs)}后回满${sanity.fullAtLabel ? `（${sanity.fullAtLabel}）` : ''}`
  const backRef = useRef<HTMLSpanElement>(null)
  const frontRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (visualHeight <= 0 || typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const client = {
      frame: (now: number) => {
        const front = frontRef.current
        const back = backRef.current
        if (front) {
          const x = -((now / 7500) % 1) * 180
          front.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`
        }
        if (back) {
          const x = -240 + ((now / 12000) % 1) * 240
          back.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`
        }
      },
    }
    joinAmbientClock(client)
    return () => leaveAmbientClock(client)
  }, [visualHeight])

  return (
    <div
      className={`dashboard-sanity-liquid ${tone}`}
      data-glass-static="true"
      role="progressbar"
      aria-label="当前理智"
      aria-valuemin={0}
      aria-valuemax={sanity.max}
      aria-valuenow={sanity.current}
      aria-valuetext={`${sanity.current}/${sanity.max}（${recoveryTooltip}）`}
    >
      {visualHeight > 0 && (
        <div
          className="dashboard-sanity-liquid-fill"
          style={{ height: `${visualHeight.toFixed(1)}%` }}
        >
          <span ref={backRef} className="dashboard-sanity-wave dashboard-sanity-wave-back" aria-hidden="true" />
          <span ref={frontRef} className="dashboard-sanity-wave dashboard-sanity-wave-front" aria-hidden="true" />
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
      <div className="dashboard-bento-sanity-row">
        <div className="dashboard-bento-sanity-primary">
          <FlaskConical className={`dashboard-flow-sanity-glyph ${tone}`} strokeWidth={1.85} aria-hidden="true" />
          <div className="dashboard-flow-sanity-reading">
            <span className={`dashboard-flow-sanity-value ${tone}`}>{sanity.current}</span>
            <span className="dashboard-flow-sanity-max">/{sanity.max}</span>
          </div>
        </div>
        <span className={`dashboard-bento-sanity-eta tabular-nums ${tone}`}>
          {sanity.isFull ? (
            <Check className="dashboard-bento-sanity-eta-icon" strokeWidth={2.4} aria-hidden="true" />
          ) : (
            <Clock3 className="dashboard-bento-sanity-eta-icon" strokeWidth={2} aria-hidden="true" />
          )}
          <span>{clockLabel}</span>
        </span>
      </div>

      {microStats.length > 0 && (
        <div className="dashboard-bento-micro-stats tabular-nums" aria-label="罗德岛进度">
          {microStats.map(({ key, Icon, value, tooltip, tone: itemTone }) => (
            <span
              key={key}
              className={`dashboard-bento-micro-item${itemTone ? ` is-${itemTone}` : ''}`}
              title={tooltip}
              aria-label={tooltip}
            >
              <Icon className={`dashboard-bento-micro-icon${itemTone ? ` is-${itemTone}` : ''}`} aria-hidden="true" />
              <span className={`dashboard-bento-micro-val${itemTone ? ` is-${itemTone}` : ''}`}>{value}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
