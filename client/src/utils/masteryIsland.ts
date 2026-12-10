import type { MasteryQueueItem, MasteryQueueStatus } from '../types/components'

export const MASTERY_ACTIVITY_ID = 'la-pluma-mastery'
const ACTIVE_PHASES = new Set(['starting', 'running', 'training', 'verifying'])
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function masteryProgressOf(status: MasteryQueueStatus | null) {
  if (!status) return { value: 0, percent: 0, done: 0, total: 0 }
  let done = 0, total = 0
  for (const item of status.items) {
    if (!item.enabled || item.phase === 'skipped') continue
    const declared = clamp(item.declaredLevel, 0, item.targetLevel)
    const target = clamp(item.targetLevel, 1, 3)
    if (target <= declared) continue
    total += target - declared
    done += clamp(item.confirmedLevel - declared, 0, target - declared)
  }
  return { value: total > 0 ? done / total : 0, percent: total > 0 ? Math.round((done / total) * 100) : 0, done, total }
}

export function masteryActiveItem(status: MasteryQueueStatus | null): MasteryQueueItem | null {
  if (!status) return null
  const active = status.activeItem
  if (active && active.phase !== 'completed' && active.phase !== 'skipped') return active
  return status.items.find(i => i.enabled && (ACTIVE_PHASES.has(i.phase) || i.phase === 'queued' || i.phase === 'blocked')) || null
}

export function masteryTone(status: MasteryQueueStatus | null): 'running' | 'success' | 'warning' | 'paused' | 'neutral' {
  const c = status?.campaign.status
  if (c === 'completed') return 'success'
  if (c === 'blocked' || c === 'interrupted') return 'warning'
  if (c === 'paused') return 'paused'
  return c === 'running' ? 'running' : 'neutral'
}

export function masteryTitle(status: MasteryQueueStatus | null): string {
  const item = masteryActiveItem(status)
  return item ? `${item.operatorName} · ${item.skillName}` : '技能专精'
}

export function masteryStateText(status: MasteryQueueStatus | null): string {
  if (!status) return ''
  const c = status.campaign.status
  if (c === 'paused') return '已暂停'
  if (c === 'interrupted') return '待复核'
  if (c === 'blocked') return '受阻'
  if (c === 'completed') return '已完成'
  const item = masteryActiveItem(status)
  if (!item) return '等待目标'
  const next = item.confirmedLevel + 1
  switch (item.phase) {
    case 'training': return `M${item.startedLevel ?? next} 训练中`
    case 'starting': return `正在启动 M${next}`
    case 'running': return `正在推进 M${next}`
    case 'verifying': return `正在复核 M${next}`
    case 'blocked': return item.blocked?.message || '目标受阻'
    case 'queued': return `等待执行 M${next}`
    case 'completed': return '已完成'
    default: return '等待执行'
  }
}

export function masteryCampaignCounts(status: MasteryQueueStatus | null): string {
  if (!status) return ''
  const { queued, training, blocked, completed } = status.counts
  return `等待 ${queued} · 训练 ${training} · 受阻 ${blocked} · 完成 ${completed}`
}
