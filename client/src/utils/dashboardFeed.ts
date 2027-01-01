import type {
  DashboardFeedTone,
  DropSummaryItem,
  DropSummaryRecord,
  MasteryOutcome,
  ScheduleEventSummary,
} from '@/state'
import type { MasteryQueueStatus } from '@/types/components'
import { isActiveRunState, type AgentRun } from '@/types/run'
import { formatExecutionActionSummary } from './executionSummary'
import { masteryActiveItem, masteryStateText } from './masteryIsland'
import { runResultSummary, runTaskName } from './runIsland'

export type DashboardFeedTarget = 'drops' | 'combat' | 'automation' | 'training' | 'roguelike'

export interface DashboardFeedEntry {
  id: string
  badge: string
  tone: DashboardFeedTone
  title: string
  modeBadge?: string
  detail?: string
  meta?: string
  itemDetails?: DropSummaryItem[]
  timeLabel?: string
  sortAt?: number
  live?: boolean
  target: DashboardFeedTarget
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const nonEmptyStr = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

export function formatFeedTime(timestamp?: string | number | null): { label?: string; ms?: number } {
  if (timestamp == null || timestamp === '') return {}
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp)
  if (!Number.isFinite(ms) || ms <= 0) return {}
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return { label: `${hh}:${mm}`, ms }
}

const ACTION_META: Record<string, { badge: string; label: string }> = {
  recruit: { badge: '公招', label: '公开招募' },
  infrast: { badge: '基建', label: '基建换班' },
  mall: { badge: '信用', label: '信用收支' },
  award: { badge: '奖励', label: '领取奖励' },
  fight: { badge: '作战', label: '理智作战' },
}

export function extractScheduleEvents(lastResult: unknown): ScheduleEventSummary[] {
  if (!isRec(lastResult)) return []
  const events: ScheduleEventSummary[] = []
  const finishedByTask = new Map<string, string>()

  if (Array.isArray(lastResult.taskResults)) {
    for (const item of lastResult.taskResults) {
      if (!isRec(item)) continue
      const name = nonEmptyStr(item.name) ?? nonEmptyStr(item.id)
      const finishedAt = nonEmptyStr(item.finishedAt) ?? nonEmptyStr(item.startedAt)
      if (name && finishedAt) finishedByTask.set(name, finishedAt)
    }
  }

  if (Array.isArray(lastResult.errors)) {
    for (let i = 0; i < lastResult.errors.length && events.length < 12; i++) {
      const err = lastResult.errors[i]
      if (!isRec(err)) continue
      const msg = nonEmptyStr(err.error)
      if (!msg) continue
      const task = nonEmptyStr(err.task) ?? '流程任务'
      events.push({
        id: `sched-err-${i}`,
        badge: '异常',
        title: task,
        detail: msg,
        tone: 'danger',
        ...(finishedByTask.get(task) ? { timestamp: finishedByTask.get(task) } : {}),
      })
    }
  }

  if (Array.isArray(lastResult.actions)) {
    const grouped = new Map<string, Rec[]>()
    for (const raw of lastResult.actions) {
      if (!isRec(raw)) continue
      const kind = nonEmptyStr(raw.action) ?? 'other'
      const status = nonEmptyStr(raw.status) ?? 'success'
      // Successful fight drops are already captured with richer item icons in drops/today.
      if (kind === 'fight' && status !== 'failed' && raw.sanityDepleted !== true) continue
      const bucket = grouped.get(kind) ?? []
      bucket.push(raw)
      grouped.set(kind, bucket)
    }

    for (const [kind, list] of grouped) {
      if (events.length >= 12) break
      const summary = formatExecutionActionSummary(list)
      if (!summary) continue
      const meta = ACTION_META[kind] ?? { badge: '流程', label: '自动化任务' }
      const hasFail = list.some(a => a.status === 'failed')
      const allSkipped = list.every(a => a.status === 'skipped')
      const hasWarn = list.some(a => a.sanityDepleted === true || a.noMoney === true)
      const tone: DashboardFeedTone = hasFail ? 'danger' : (allSkipped || hasWarn) ? 'warning' : 'success'
      const [head, ...rest] = summary.split(' · ')
      const firstTaskName = list.map(a => nonEmptyStr(a.task)).find(Boolean)
      const ts = firstTaskName ? finishedByTask.get(firstTaskName) : undefined
      events.push({
        id: `sched-action-${kind}`,
        badge: meta.badge,
        title: head || meta.label,
        ...(rest.length > 0 ? { detail: rest.join(' · ') } : {}),
        tone,
        ...(ts ? { timestamp: ts } : {}),
      })
    }
  }

  return events.slice(0, 12)
}

function formatRunTarget(run: AgentRun): DashboardFeedTarget {
  if (run.kind === 'copilot') return 'combat'
  if (run.kind === 'roguelike') return 'roguelike'
  return 'automation'
}

function formatDropMeta(record: DropSummaryRecord): string | undefined {
  const parts: string[] = []
  if (typeof record.times === 'number' && record.times > 1) parts.push(`${Math.trunc(record.times)} 次`)
  if (typeof record.sanity === 'number' && record.sanity > 0) parts.push(`${Math.round(record.sanity)} 理智`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

export interface DashboardFeedInput {
  drops: DropSummaryRecord[]
  schedule: {
    isRunning: boolean
    currentTask?: string
    currentStep?: number
    totalSteps?: number
    message?: string
    lastTask?: string
    lastResult?: string
    events?: ScheduleEventSummary[]
  }
  activeRun: AgentRun | null
  lastRun: AgentRun | null
  masteryStatus: MasteryQueueStatus | null
  masteryOutcome: MasteryOutcome | null
}

export function buildDashboardFeed(input: DashboardFeedInput): DashboardFeedEntry[] {
  const liveEntries: DashboardFeedEntry[] = []
  const timedEntries: DashboardFeedEntry[] = []
  const summaryEntries: DashboardFeedEntry[] = []

  // 1. Live active operations (pinned to top) — always prefer the 2s live Run
  //    over Dashboard's 5-minute scheduleSummary snapshot so step numbers stay
  //    100% synchronized with the top status bar, hero card, and Automation page.
  if (input.activeRun && isActiveRunState(input.activeRun.state)) {
    const stage = nonEmptyStr(input.activeRun.progress?.currentStage)
    const task = runTaskName(input.activeRun)
    const step = input.activeRun.progress?.currentStep
    const total = input.activeRun.progress?.totalSteps
    const stepText = typeof step === 'number' && step > 0 && typeof total === 'number' && total > 0
      ? `第 ${Math.trunc(step)}/${Math.trunc(total)} 步`
      : undefined
    const rawMsg = nonEmptyStr(input.activeRun.progress?.message)
    const redundantMsg = rawMsg && stepText && rawMsg.includes(`(${Math.trunc(step!)}/${Math.trunc(total!)})`) && (!task || rawMsg.includes(task))
    const detail = [stepText, redundantMsg ? undefined : rawMsg].filter(Boolean).join(' · ') || '任务执行中'
    liveEntries.push({
      id: `live-run-${input.activeRun.runId}`,
      badge: input.activeRun.kind === 'copilot' ? '作业' : '运行',
      tone: 'info',
      title: stage && stage !== task ? `${stage} · ${task}` : (stage || task),
      detail,
      live: true,
      target: formatRunTarget(input.activeRun),
    })
  } else if (input.schedule.isRunning) {
    const stepText = input.schedule.currentStep && input.schedule.totalSteps
      ? `第 ${input.schedule.currentStep}/${input.schedule.totalSteps} 步`
      : undefined
    liveEntries.push({
      id: 'live-schedule',
      badge: '运行',
      tone: 'info',
      title: input.schedule.currentTask || '今日流程',
      detail: [stepText, input.schedule.message].filter(Boolean).join(' · ') || '正在执行自动化流程',
      live: true,
      target: 'automation',
    })
  }

  if (input.masteryStatus?.campaign.status === 'running') {
    const item = masteryActiveItem(input.masteryStatus)
    liveEntries.push({
      id: 'live-mastery',
      badge: '专精',
      tone: 'mastery',
      title: item ? `${item.operatorName} · ${item.skillName}` : '技能专精队列',
      detail: masteryStateText(input.masteryStatus),
      live: true,
      target: 'training',
    })
  }

  // 2. Recent mastery completion / block outcome
  if (input.masteryOutcome && input.masteryOutcome.at > 0) {
    const t = formatFeedTime(input.masteryOutcome.at)
    const isCompleted = input.masteryOutcome.status === 'completed'
    timedEntries.push({
      id: `mastery-outcome-${input.masteryOutcome.at}`,
      badge: '专精',
      tone: isCompleted ? 'success' : 'warning',
      title: isCompleted ? '专精队列已完成' : input.masteryOutcome.status === 'interrupted' ? '专精状态待复核' : '专精队列受阻',
      ...(input.masteryOutcome.message ? { detail: input.masteryOutcome.message } : {}),
      timeLabel: t.label,
      sortAt: t.ms,
      target: 'training',
    })
  }

  // 3. Today's drops & copilot clears (most important persistent records)
  input.drops.forEach((r, idx) => {
    const t = formatFeedTime(r.timestamp)
    const meta = formatDropMeta(r)
    if (r.source === 'copilot') {
      const detailParts = ['作业通关']
      if (meta) detailParts.push(meta)
      timedEntries.push({
        id: `drop-${idx}-${r.stage}`,
        badge: '作业',
        tone: 'success',
        title: r.stage,
        ...(r.mode === 'raid' ? { modeBadge: '突袭' } : {}),
        detail: detailParts.join(' · '),
        timeLabel: t.label,
        sortAt: t.ms,
        target: 'combat',
      })
      return
    }

    const hasItems = Boolean(r.itemDetails && r.itemDetails.length > 0)
    const fallbackDetail = r.items && r.items !== '暂无材料明细'
      ? r.items
      : meta
        ? `刷图完成 · ${meta}`
        : '刷图完成'
    timedEntries.push({
      id: `drop-${idx}-${r.stage}`,
      badge: '掉落',
      tone: 'accent',
      title: r.stage,
      ...(hasItems ? { itemDetails: r.itemDetails, ...(meta ? { meta } : {}) } : { detail: fallbackDetail }),
      timeLabel: t.label,
      sortAt: t.ms,
      target: 'drops',
    })
  })

  // 4. Recent completed/failed non-idle run (for failures/stops or non-drop tasks like roguelike)
  if (input.lastRun && !isActiveRunState(input.lastRun.state)) {
    const isFailure = input.lastRun.state === 'failed'
    const isStopped = input.lastRun.state === 'stopped'
    const showRun = isFailure || isStopped || input.lastRun.kind === 'roguelike'
    if (showRun) {
      const t = formatFeedTime(input.lastRun.finishedAt ?? input.lastRun.startedAt)
      const task = runTaskName(input.lastRun)
      const errMsg = typeof input.lastRun.error?.message === 'string' ? input.lastRun.error.message.trim() : ''
      const summary = runResultSummary(input.lastRun)
      timedEntries.push({
        id: `last-run-${input.lastRun.runId}`,
        badge: isFailure ? '异常' : isStopped ? '已停止' : input.lastRun.kind === 'roguelike' ? '肉鸽' : '任务',
        tone: isFailure ? 'danger' : isStopped ? 'warning' : 'success',
        title: task,
        detail: errMsg || summary || (isFailure ? '执行失败' : isStopped ? '已手动停止' : '已完成'),
        timeLabel: t.label,
        sortAt: t.ms,
        target: formatRunTarget(input.lastRun),
      })
    }
  }

  // 5. Structured schedule execution results (recruit / infrast / mall / award / errors)
  if (input.schedule.events && input.schedule.events.length > 0) {
    for (const ev of input.schedule.events) {
      const t = formatFeedTime(ev.timestamp)
      const entry: DashboardFeedEntry = {
        id: ev.id,
        badge: ev.badge,
        tone: ev.tone,
        title: ev.title,
        ...(ev.detail ? { detail: ev.detail } : {}),
        timeLabel: t.label,
        sortAt: t.ms,
        target: 'automation',
      }
      if (t.ms) timedEntries.push(entry)
      else summaryEntries.push(entry)
    }
  } else if (input.schedule.lastResult) {
    summaryEntries.push({
      id: 'sched-last-summary',
      badge: '流程',
      tone: 'success',
      title: input.schedule.lastTask || '今日流程',
      detail: input.schedule.lastResult,
      target: 'automation',
    })
  }

  // Keep original relative order for entries sharing the same/missing timestamp,
  // while sorting entries with explicit timestamps newest-first.
  const indexed = timedEntries.map((entry, idx) => ({ entry, idx }))
  indexed.sort((a, b) => {
    const ta = a.entry.sortAt ?? 0
    const tb = b.entry.sortAt ?? 0
    if (ta !== tb) return tb - ta
    return a.idx - b.idx
  })

  return [...liveEntries, ...indexed.map(x => x.entry), ...summaryEntries].slice(0, 24)
}
