import type { ActivitySummary } from '@/state'

const DAY_MS = 24 * 60 * 60 * 1000

export type ActivityCardTone = 'active' | 'urgent' | 'completed' | 'stale' | 'idle'

export function formatActivitySubtitle(summary: ActivitySummary | undefined, now = Date.now()): string {
  if (!summary) return '等待活动数据'
  if (summary.status === 'unavailable') return '活动信息暂时不可用'
  if (!summary.available) return summary.status === 'none' ? '当前没有开放活动' : '等待活动数据'
  const stale = summary.status === 'stale' ? ' · 数据可能已过期' : ''
  const { endTime, completion } = summary
  if (typeof endTime === 'number' && Number.isFinite(endTime)) {
    const rem = endTime - now
    if (rem <= 0) return `活动已结束${stale}`
    return rem < DAY_MS ? `不足 1 天${stale}` : `剩余 ${Math.ceil(rem / DAY_MS)} 天${stale}`
  }
  if (completion?.known === true && typeof completion.totalStages === 'number' && completion.totalStages > 0) {
    const count = Array.isArray(completion.completedStages) ? completion.completedStages.length : 0
    return `已通关 ${Math.min(Math.max(count, 0), completion.totalStages)}/${completion.totalStages} 关${stale}`
  }
  return `活动进行中${stale}`
}

export function getActivityCardTone(summary: ActivitySummary | undefined, now = Date.now()): ActivityCardTone {
  if (!summary || !summary.available) return 'idle'
  if (summary.completion?.complete === true) return 'completed'
  if (summary.status === 'stale') return 'stale'
  if (typeof summary.endTime === 'number' && Number.isFinite(summary.endTime)) {
    const rem = summary.endTime - now
    if (rem <= 0) return 'stale'
    if (rem < DAY_MS) return 'urgent'
  }
  return 'active'
}

export function formatActivityEndDate(endTime: number | undefined, now = Date.now()): string | null {
  if (typeof endTime !== 'number' || !Number.isFinite(endTime) || endTime <= now) return null
  const d = new Date(endTime)
  if (Number.isNaN(d.getTime())) return null
  return `至 ${d.getMonth() + 1}/${d.getDate()}`
}

export function formatActivityCompactBadge(summary: ActivitySummary | undefined, now = Date.now()): string {
  if (!summary) return '等待数据'
  if (summary.status === 'unavailable') return '暂不可用'
  if (!summary.available) return summary.status === 'none' ? '休整期' : '等待数据'
  const { endTime, completion } = summary
  if (typeof endTime === 'number' && Number.isFinite(endTime)) {
    const rem = endTime - now
    if (rem <= 0) return '已结束'
    return rem < DAY_MS ? '不足 1 天' : `剩余 ${Math.ceil(rem / DAY_MS)} 天`
  }
  if (completion?.known === true && typeof completion.totalStages === 'number' && completion.totalStages > 0) {
    const count = Array.isArray(completion.completedStages) ? completion.completedStages.length : 0
    return `已通关 ${Math.min(Math.max(count, 0), completion.totalStages)}/${completion.totalStages} 关`
  }
  return '活动进行中'
}
