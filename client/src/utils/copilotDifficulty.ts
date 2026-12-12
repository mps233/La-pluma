import type { AgentRun, RunTaskResult, RunTaskResultStatus } from '@/types/run'

export type CopilotDifficultyMode = 'normal' | 'raid' | 'both' | 'unknown'
export type CopilotExecutionMode = 'normal' | 'raid'

export interface CopilotDifficultyInfo {
  difficulty: number
  difficultyMode: CopilotDifficultyMode
}

export interface AggregatedItemRunResult {
  status: RunTaskResultStatus
  activeMode: CopilotExecutionMode | null
  completedModes: CopilotExecutionMode[]
  failedModes: CopilotExecutionMode[]
  error?: string
}

const BOTH_CUE_PATTERN = /普通\s*[+/&、，,·与和及]\s*突袭|突袭\s*[+/&、，,·与和及]\s*普通|普突|普通突袭|含突袭|兼容突袭|通吃/
const NO_RAID_CUE_PATTERN = /仅普通|不含突袭|不适用突袭|非突袭|无突袭|不支持突袭/
const RAID_ONLY_CUE_PATTERN = /仅突袭|突袭专用|只打突袭/

export function normalizeDifficultyMode(value: unknown): CopilotDifficultyMode {
  return value === 'normal' || value === 'raid' || value === 'both' ? value : 'unknown'
}

export function normalizeExecutionMode(value: unknown): CopilotExecutionMode | null {
  if (typeof value !== 'string') return null
  const norm = value.trim().toLowerCase()
  if (norm === 'raid') return 'raid'
  if (norm === 'normal') return 'normal'
  return null
}

export function formatExecutionModeLabel(value: unknown): string | null {
  const mode = normalizeExecutionMode(value)
  if (mode === 'raid') return '突袭'
  if (mode === 'normal') return '普通'
  return null
}

export function resolveCopilotDifficulty(
  content: { difficulty?: unknown; doc?: { title?: string; details?: string } } | null | undefined,
  presetFormation = false,
): CopilotDifficultyInfo {
  if (presetFormation) return { difficulty: 1, difficultyMode: 'normal' }
  const raw = typeof content?.difficulty === 'number' && Number.isInteger(content.difficulty)
    ? content.difficulty
    : Number.NaN
  if (raw === 1) return { difficulty: 1, difficultyMode: 'normal' }
  if (raw === 2) return { difficulty: 2, difficultyMode: 'raid' }
  if (raw === 3) return { difficulty: 3, difficultyMode: 'both' }

  const title = typeof content?.doc?.title === 'string' ? content.doc.title.trim() : ''
  const details = typeof content?.doc?.details === 'string' ? content.doc.details.trim() : ''
  const text = `${title} ${details}`.trim()
  if (!text) return { difficulty: 0, difficultyMode: 'unknown' }
  if (BOTH_CUE_PATTERN.test(text)) return { difficulty: 0, difficultyMode: 'both' }
  if (NO_RAID_CUE_PATTERN.test(text)) return { difficulty: 0, difficultyMode: 'normal' }
  if (RAID_ONLY_CUE_PATTERN.test(text)) return { difficulty: 0, difficultyMode: 'raid' }
  if (title.includes('突袭')) {
    return { difficulty: 0, difficultyMode: title.includes('普通') ? 'both' : 'raid' }
  }
  return { difficulty: 0, difficultyMode: 'unknown' }
}

export function formatDifficultyBadge(mode: unknown): { label: string; shortLabel: string; className: string } | null {
  const norm = normalizeDifficultyMode(mode)
  if (norm === 'both') return { label: '普通+突袭', shortLabel: '普+突', className: 'brand-chip' }
  if (norm === 'raid') return { label: '仅突袭', shortLabel: '仅突袭', className: 'status-warning' }
  if (norm === 'normal') return { label: '仅普通', shortLabel: '仅普通', className: 'surface-soft text-secondary' }
  return null
}

export function resolveRunCurrentMode(run: AgentRun | null | undefined): CopilotExecutionMode | null {
  if (!run) return null
  const explicit = normalizeExecutionMode(run.progress?.currentMode)
  if (explicit) return explicit
  const results = run.taskResults ?? run.progress?.taskResults ?? []
  const running = results.find(r => r.status === 'running' || r.state === 'running')
  return normalizeExecutionMode(running?.mode)
}

export function aggregateItemRunResults(entries: RunTaskResult[] | undefined): AggregatedItemRunResult | undefined {
  if (!entries || entries.length === 0) return undefined
  const completedModes: CopilotExecutionMode[] = []
  const failedModes: CopilotExecutionMode[] = []
  let runningEntry: RunTaskResult | undefined
  let failedEntry: RunTaskResult | undefined
  let stoppedEntry: RunTaskResult | undefined
  let hasSuccess = false
  let hasPending = false
  let hasSkipped = false

  for (const entry of entries) {
    const status = entry.status
    const mode = normalizeExecutionMode(entry.mode)
    if (status === 'running') {
      if (!runningEntry) runningEntry = entry
    } else if (status === 'failed') {
      if (!failedEntry) failedEntry = entry
      if (mode && !failedModes.includes(mode)) failedModes.push(mode)
    } else if (status === 'stopped') {
      if (!stoppedEntry) stoppedEntry = entry
    } else if (status === 'success') {
      hasSuccess = true
      if (mode && !completedModes.includes(mode)) completedModes.push(mode)
    } else if (status === 'skipped') {
      hasSkipped = true
    } else {
      hasPending = true
    }
  }

  if (runningEntry) {
    return { status: 'running', activeMode: normalizeExecutionMode(runningEntry.mode), completedModes, failedModes }
  }
  if (failedEntry) {
    return { status: 'failed', activeMode: normalizeExecutionMode(failedEntry.mode), completedModes, failedModes, error: failedEntry.error }
  }
  if (stoppedEntry) {
    return { status: 'stopped', activeMode: normalizeExecutionMode(stoppedEntry.mode), completedModes, failedModes }
  }
  if (!hasPending) {
    if (hasSuccess) return { status: 'success', activeMode: null, completedModes, failedModes }
    if (hasSkipped) return { status: 'skipped', activeMode: null, completedModes, failedModes }
  }
  return { status: 'pending', activeMode: null, completedModes, failedModes }
}
