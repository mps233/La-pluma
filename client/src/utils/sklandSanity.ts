import type { SklandSanity } from '@/types/components'
import type { SanityProjection } from './maaSanity'

const SANITY_RECOVERY_SECONDS = 360

export interface LiveSanityReading {
  current: number
  max: number
  percent: number
  remainSecs: number
  isFull: boolean
  isHigh: boolean
  fullAtLabel: string | null
}

function formatClockTarget(targetMs: number, nowMs: number): string {
  const target = new Date(targetMs)
  const now = new Date(nowMs)
  const hhmm = target.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const sameDay = target.getFullYear() === now.getFullYear()
    && target.getMonth() === now.getMonth()
    && target.getDate() === now.getDate()
  return sameDay ? hhmm : `明日 ${hhmm}`
}

export function computeLiveSanity(sanity: SklandSanity | null | undefined, nowMs: number): LiveSanityReading | null {
  if (!sanity || !Number.isFinite(sanity.max) || sanity.max <= 0) return null
  const max = Math.max(1, Math.round(sanity.max))
  const reportedCurrent = Math.max(0, Math.round(sanity.current))

  let current = reportedCurrent
  let remainSecs = 0

  if (reportedCurrent >= max) {
    current = reportedCurrent
    remainSecs = 0
  } else if (typeof sanity.completeRecoveryTime === 'number' && sanity.completeRecoveryTime > 0) {
    const nowSec = nowMs / 1000
    remainSecs = Math.max(0, Math.round(sanity.completeRecoveryTime - nowSec))
    const missing = remainSecs <= 0 ? 0 : Math.ceil(remainSecs / SANITY_RECOVERY_SECONDS)
    current = Math.min(max, Math.max(reportedCurrent, max - missing))
  } else if (sanity.reportAt) {
    const reportedMs = Date.parse(sanity.reportAt)
    if (Number.isFinite(reportedMs)) {
      const elapsedSecs = Math.max(0, Math.floor((nowMs - reportedMs) / 1000))
      const recovered = Math.floor(elapsedSecs / SANITY_RECOVERY_SECONDS)
      current = Math.min(max, reportedCurrent + recovered)
      remainSecs = current >= max
        ? 0
        : Math.max(0, (max - current) * SANITY_RECOVERY_SECONDS - (elapsedSecs % SANITY_RECOVERY_SECONDS))
    } else {
      remainSecs = Math.max(0, (max - reportedCurrent) * SANITY_RECOVERY_SECONDS)
    }
  } else {
    remainSecs = Math.max(0, (max - reportedCurrent) * SANITY_RECOVERY_SECONDS)
  }

  const percent = Math.max(0, Math.min(100, (current / max) * 100))
  const isFull = current >= max
  const isHigh = !isFull && percent >= 85
  const fullAtLabel = !isFull && remainSecs > 0 ? formatClockTarget(nowMs + remainSecs * 1000, nowMs) : null

  return { current, max, percent, remainSecs, isFull, isHigh, fullAtLabel }
}

/**
 * Adapts a MAA-driven sanity projection to the live reading shape used by the
 * Dashboard hero card so both surfaces render the same value and recovery ETA.
 */
export function liveSanityFromProjection(projection: SanityProjection, nowMs: number): LiveSanityReading {
  const max = Math.max(1, Math.round(projection.max))
  const current = Math.max(0, Math.round(projection.value))
  const remainSecs = Math.max(0, Math.round(projection.timeToFull / 1000))
  const percent = Math.max(0, Math.min(100, (current / max) * 100))
  const isFull = current >= max
  const isHigh = !isFull && percent >= 85
  const fullAtLabel = !isFull && remainSecs > 0 ? formatClockTarget(nowMs + remainSecs * 1000, nowMs) : null
  return { current, max, percent, remainSecs, isFull, isHigh, fullAtLabel }
}
