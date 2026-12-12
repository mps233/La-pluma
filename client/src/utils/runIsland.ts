import { isActiveRunState, type AgentRun, type RunTaskResult } from '@/types/run'
import { formatExecutionModeLabel } from './copilotDifficulty'
import { formatDurationMs } from './format'

function statusOf(r: RunTaskResult): 'success' | 'failed' | 'skipped' | 'stopped' | 'running' | 'pending' {
  const s = r.status, st = typeof r.state === 'string' ? r.state : undefined
  if (s === 'success' || s === 'failed' || s === 'skipped' || s === 'stopped') return s
  if (st === 'succeeded' || st === 'success') return 'success'
  if (st === 'failed' || st === 'skipped' || st === 'stopped') return st
  return s === 'running' || st === 'running' ? 'running' : 'pending'
}

const resultsOf = (run: AgentRun | null): RunTaskResult[] => run?.taskResults ?? run?.progress?.taskResults ?? []

export function runProgressOf(run: AgentRun | null): number {
  if (!run) return 0
  const step = run.progress?.currentStep ?? null, total = run.progress?.totalSteps ?? null
  if (step !== null && total !== null && total > 0) return Math.min(1, Math.max(0, step / total))
  const results = resultsOf(run)
  if (!results.length) return 0
  return results.filter(r => { const st = statusOf(r); return st !== 'pending' && st !== 'running' }).length / results.length
}

export function runStepText(task: string, stage: string, step: number | null, total: number | null, mode?: string | null): string {
  const stageLabel = stage && stage !== task ? stage : ''
  const modeLabel = formatExecutionModeLabel(mode)
  const suffix = [stageLabel, modeLabel].filter(Boolean).join(' · ')
  if (step !== null && total !== null && total > 0) return `第 ${step} / ${total} 项${suffix ? ` · ${suffix}` : ''}`
  return suffix || '自动化任务流程'
}

export function runTaskName(run: AgentRun | null): string {
  const cur = typeof run?.progress?.currentTask === 'string' ? run.progress.currentTask.trim() : ''
  if (cur) return cur
  const stage = typeof run?.progress?.currentStage === 'string' ? run.progress.currentStage.trim() : ''
  if (stage) return stage
  const results = resultsOf(run)
  for (let i = results.length - 1; i >= 0; i -= 1) {
    const name = typeof results[i]?.name === 'string' ? results[i]!.name!.trim() : ''
    if (name) return name
  }
  return '自动化任务'
}

export function runResultSummary(run: AgentRun | null): string {
  const results = resultsOf(run)
  if (!results.length) return ''
  const statuses = results.map(statusOf)
  const ok = statuses.filter(s => s === 'success').length
  if (ok === results.length) return `全部 ${results.length} 项完成`
  const fail = statuses.filter(s => s === 'failed').length
  const skip = statuses.filter(s => s === 'skipped' || s === 'stopped').length
  const parts = [ok > 0 && `成功 ${ok}`, fail > 0 && `失败 ${fail}`, skip > 0 && `跳过 ${skip}`].filter(Boolean)
  return `${parts.join('，')} / ${results.length} 项`
}

export function runFinishedWithin(run: AgentRun | null, now: number, holdMs: number): boolean {
  if (!run || isActiveRunState(run.state) || !run.finishedAt) return false
  const at = Date.parse(run.finishedAt)
  if (!Number.isFinite(at)) return false
  const age = now - at
  return age >= -5_000 && age < holdMs
}

export function formatRunDuration(startedAt?: string | null, finishedAt?: string | null): string | null {
  if (!startedAt || !finishedAt) return null
  const start = Date.parse(startedAt), end = Date.parse(finishedAt)
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? formatDurationMs(end - start) : null
}
