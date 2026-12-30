import { useState, useEffect, useEffectEvent, useMemo, useRef, useCallback, type ReactNode } from 'react'
import '../styles/pages/combat.css'
import { maaApi, searchCopilot, searchParadoxCopilot, type ManualCopilotSetResult, type ScheduleExecutionResultData } from '../services/api'
import { GlassSegmented } from '@/components/glass'
import {
  SpringCard,
  SpringItem,
  SpringLayoutGroup,
  SpringPanelTransition,
  SpringPresence,
  SpringReflow,
} from '@/components/motion'
import { Check, ChevronRight, Eye, FileText, Info, List, Play, Puzzle, Search, Settings2, ShieldCheck, Square, StarFilled, X } from '@/icons'
import Icons from './Icons'
import { PageHeader, Button, IconButton, Input, Card, EmptyState, SmoothPanel, TruncatedText, SwipeModePager, Select, Switch } from './common'
import { ConfirmDialog } from './common/Modal'
import StatusMark from './common/StatusMark'
import { keepNumberWithUnit } from '../utils/typography'
import { useStatusStore, useRunStore, useUIStore, type CombatCopilotPrefill } from '@/state'
import { isActiveRunState, type AgentRun, type RunTaskResult } from '../types/run'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import CombatExecutionProgress from './CombatExecutionProgress'
import { useCopilotItemFollow } from '../hooks/useCopilotItemFollow'
import { waitForTaskIdle } from '../utils/taskStatus'
import type {
  CombatTask, CombatAdvancedOption, CombatTaskInputs, CombatAdvancedParams,
  AutoFormationConfig, FormationMode, CopilotSetInfo, CopilotSearchResult, ParadoxSearchResult, CopilotSetItem,
} from '@/types/components'
import { useAutomationAvailability } from '../hooks/useBackendStatusMonitor'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import { useTaskRestoreMonitor } from '../hooks/useTaskRestoreMonitor'
import { useOwnedRunActive } from '../hooks/useOwnedRun'
import { createConfigSyncGate } from '../utils/configSync'
import {
  aggregateItemRunResults,
  formatDifficultyBadge,
  formatExecutionModeLabel,
  normalizeDifficultyMode,
  resolveCopilotDifficulty,
  resolveRunCurrentMode,
  type AggregatedItemRunResult,
  type CopilotExecutionMode,
} from '../utils/copilotDifficulty'

type CopilotSetExecutionMode = 'manual' | 'cli'
type CopilotUriInfo = { id: string; isSet: boolean }
type CopilotSetSelections = Record<string, number[]>
type CombatMode = 'copilot' | 'ssscopilot' | 'paradoxcopilot'
type ActivityNavigationContext = { setId: string; state: string; code: string | null; name: string | null; stages: string[]; specialStages: boolean; reason: string | null }
type ActivityNavigationMatch = { matched: boolean; ready: boolean; autoNavigable: boolean; context: ActivityNavigationContext | null }
type CombatUserConfig = {
  taskInputs: CombatTaskInputs; advancedParams: CombatAdvancedParams; autoFormation: AutoFormationConfig
  copilotSetExecutionMode: CopilotSetExecutionMode; copilotSetSelections: CopilotSetSelections
}
interface CopilotContent { stage_name?: string; difficulty?: number; doc?: { title?: string; details?: string }; opers?: Array<{ name?: string }>; groups?: Array<{ name?: string }> }

const AUTO_NAVIGABLE_ACTIVITY_STAGE = /^[A-Z0-9]+-\d+$/i
const COPILOT_SET_OPERATION_IDS = new Set(['run_copilot_set', 'run_copilot_set_manual', 'run_current_activity_copilots'])
const NUMERIC_SET_ID_RE = /^\d+$/
const COMBAT_CONFIG_SYNC_PENDING_KEY = 'combatConfigSyncPending'
const configSync = createConfigSyncGate()

const resolveRunSetId = (run: AgentRun | null): string | null => {
  if (!run) return null
  const fromProg = typeof run.progress?.setId === 'string' ? run.progress.setId.trim() : ''
  if (fromProg) return fromProg
  const fromMeta = typeof run.metadata?.setId === 'string' ? run.metadata.setId.trim() : ''
  return fromMeta || null
}

const buildCopilotSetInfoFromRun = (run: AgentRun, setId: string, results: RunTaskResult[]): CopilotSetInfo | null => {
  const byItem = new Map<number, { copilotId: number; stage: string; modes: Set<'normal' | 'raid'> }>()
  for (const r of results) {
    if (typeof r.itemIndex !== 'number' || !Number.isInteger(r.itemIndex)) continue
    const existing = byItem.get(r.itemIndex)
    const copilotId = typeof r.copilotId === 'number' && Number.isFinite(r.copilotId) ? r.copilotId : 0
    const stage = typeof r.stage === 'string' && r.stage.trim() ? r.stage.trim() : (typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '')
    const mode = r.mode === 'raid' ? 'raid' : r.mode === 'normal' ? 'normal' : null
    if (existing) {
      if (!existing.copilotId && copilotId) existing.copilotId = copilotId
      if (!existing.stage && stage) existing.stage = stage
      if (mode) existing.modes.add(mode)
    } else {
      const modes = new Set<'normal' | 'raid'>()
      if (mode) modes.add(mode)
      byItem.set(r.itemIndex, { copilotId, stage, modes })
    }
  }
  if (!byItem.size) return null
  const maxIndex = Math.max(...byItem.keys())
  const copilots: CopilotSetItem[] = Array.from({ length: maxIndex + 1 }, (_, idx) => {
    const entry = byItem.get(idx)
    const id = entry?.copilotId ?? 0
    const stage = entry?.stage || undefined
    const difficultyMode = entry?.modes.has('normal') && entry.modes.has('raid')
      ? 'both'
      : entry?.modes.has('raid')
        ? 'raid'
        : entry?.modes.has('normal')
          ? 'normal'
          : undefined
    return {
      id,
      name: stage || (id ? `作业 #${id}` : `第 ${idx + 1} 关`),
      stage,
      difficultyMode,
      uri: id ? `prts://${id}` : undefined,
    }
  })
  const progName = typeof run.progress?.name === 'string' ? run.progress.name.trim() : ''
  return {
    type: 'set',
    id: setId,
    name: progName || keepNumberWithUnit(`作业集 (${copilots.length} 个作业)`),
    copilots,
    currentIndex: 0,
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isSearchResult = (v: unknown): v is CopilotSearchResult & ParadoxSearchResult => isRecord(v) && Array.isArray(v.copilots)
const normalizeSetMode = (v: unknown): CopilotSetExecutionMode | null => v === 'manual' || v === 'cli' ? v : v === 'app' ? 'cli' : null
const normalizeFormationMode = (v: AutoFormationConfig[string] | undefined): FormationMode => v === true ? 'on' : v === false ? 'off' : (v === 'on' || v === 'off' || v === 'auto' ? v : 'auto')
const normalizeRaidValue = (v: unknown): 'normal' | 'raid' | 'both' => v === '1' || v === 'raid' ? 'raid' : v === '2' || v === 'both' ? 'both' : 'normal'
const normalizeAdvancedConfig = (adv: CombatAdvancedParams): CombatAdvancedParams => ({
  ...adv,
  copilot: { ...adv.copilot, raid: normalizeRaidValue(adv.copilot?.raid), allowOneMissingOperator: adv.copilot?.allowOneMissingOperator !== false },
})

const parseCopilotUri = (value: string): CopilotUriInfo | null => {
  const s = value.trim()
  let m = s.match(/^(?:prts|maa):\/\/s(\d+)$/i)
  if (m) return { id: m[1]!, isSet: true }
  m = s.match(/^(?:prts|maa):\/\/(\d+)s$/i)
  if (m) return { id: m[1]!, isSet: true }
  m = s.match(/^(?:prts|maa):\/\/(\d+)$/i)
  return m ? { id: m[1]!, isSet: false } : null
}
const formatCopilotUri = ({ id, isSet }: CopilotUriInfo) => isSet ? `prts://s${id}` : `prts://${id}`

const normalizeCopilotInput = (input: string) =>
  input.split(/\n+/).map(l => l.trim()).filter(Boolean).map(item => {
    const parsed = parseCopilotUri(item)
    if (parsed) return formatCopilotUri(parsed)
    if (!/^https?:\/\//i.test(item)) return item
    try {
      const url = new URL(item)
      const m = `${url.pathname} ${url.search}`.match(/(\d+)(s?)(?!.*\d)/)
      if (m) return formatCopilotUri({ id: m[1]!, isSet: /set|collection|合集|作业集/i.test(url.pathname + url.search) || m[2] === 's' })
    } catch { /* fallback to raw */ }
    return item
  }).join(' ')

const splitCopilotInputToArgs = (input: string) => {
  const norm = normalizeCopilotInput(input)
  return norm ? (norm.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [])
    .map(a => a.replace(/^("|')|("|')$/g, '')).filter(Boolean)
    .map(a => { const p = parseCopilotUri(a); return p ? formatCopilotUri(p) : a }) : []
}

const isCopilotLinkInput = (v: string) => {
  const first = splitCopilotInputToArgs(v)[0] || ''
  return Boolean(parseCopilotUri(first)) || /^https?:\/\//i.test(first) || /^(?:\/|~\/|[A-Za-z]:[\\/])/.test(first)
}

const serializeIndexes = (set: Set<number>) => [...set].filter(Number.isInteger).sort((a, b) => a - b)
const splitOperatorNames = (v?: string) => (v || '').split(/[、,，]/).map(n => n.trim()).filter(n => Boolean(n) && n !== '未知')
const extractStageDisplay = (title: unknown, stageName: unknown) => {
  const m = (typeof title === 'string' ? title : '').match(/(?:[A-Z]{1,4}-[A-Z]{1,3}-\d+|[A-Z]{1,4}-\d+|\d+-\d+)/i)
  return m?.[0] ? m[0].toUpperCase() : (typeof stageName === 'string' && stageName ? stageName : undefined)
}
const extractOperators = (c: CopilotContent) => {
  const all = [...(c.opers?.map(o => o.name) || []), ...(c.groups?.map(g => `[${g.name}]`) || [])]
  return all.length ? all.join('、') : '未知'
}
const unwrapApiPayload = (r: unknown): Record<string, unknown> | null => !isRecord(r) ? null : (r.success === true && isRecord(r.data) ? r.data : r)
const getCopilotContent = (r: unknown): CopilotContent | null => {
  const p = unwrapApiPayload(r)
  const d = isRecord(p?.data) ? p.data : null
  if (p?.status_code !== 200 || typeof d?.content !== 'string') return null
  try { const c: unknown = JSON.parse(d.content); return isRecord(c) ? (c as CopilotContent) : null } catch { return null }
}
const getCopilotSetIds = (r: unknown) => {
  const d = unwrapApiPayload(r)?.data
  return isRecord(d) && Array.isArray(d.copilot_ids) ? d.copilot_ids.map(Number).filter(Number.isFinite) : []
}
const parseRunTaskResults = (raw: unknown) =>
  (Array.isArray(raw) ? raw : []).filter(isRecord).map(v => ({
    index: Number(v.itemIndex),
    success: v.status === 'success',
    ...(typeof v.error === 'string' ? { error: v.error } : {}),
  })).filter(e => Number.isInteger(e.index) && e.index >= 0)

const COMBAT_MODE_OPTIONS = [
  { id: 'copilot' as const, title: '普通作业', icon: <FileText className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> },
  { id: 'ssscopilot' as const, title: '保全派驻', icon: <ShieldCheck className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> },
  { id: 'paradoxcopilot' as const, title: '悖论模拟', icon: <Puzzle className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> },
] as const

const COMBAT_TASKS: CombatTask[] = [
  { id: 'copilot', name: '自动战斗作业', command: 'copilot', placeholder: 'prts://1234、作业站链接或本地文件路径', icon: <Icons.Document />, hasAdvanced: true, description: '' },
  { id: 'ssscopilot', name: '保全派驻', command: 'ssscopilot', placeholder: 'prts://1234 或本地文件路径', icon: <Icons.Shield />, hasAdvanced: true, description: '' },
  { id: 'paradoxcopilot', name: '悖论模拟', command: 'paradoxcopilot', placeholder: 'prts://1234 或本地文件路径', icon: <Icons.Puzzle />, hasAdvanced: false, description: '' },
]

const ADVANCED_OPTIONS: Record<string, CombatAdvancedOption[]> = {
  copilot: [
    { key: 'ignoreRequirements', label: '忽略等级/技能要求', type: 'checkbox', param: '--ignore-requirements', helper: '精英化要求仍会校验' },
    { key: 'loopTimes', label: '循环次数', type: 'number', param: '--loop-times', placeholder: '1' },
    { key: 'formationIndex', label: '编队选择', type: 'select', param: '--formation-index', options: [{ value: '', label: '当前编队' }, ...[1, 2, 3, 4].map(n => ({ value: String(n), label: `编队 ${n}` }))] },
    { key: 'addTrust', label: '按信赖值填充空位', type: 'checkbox', param: '--add-trust' },
    { key: 'useSanityPotion', label: '理智不足时使用理智药', type: 'checkbox', param: '--use-sanity-potion' },
    { key: 'supportUsage', label: '助战使用模式', type: 'select', param: '--support-unit-usage', options: [{ value: '0', label: '不使用助战' }, { value: '1', label: '缺一个时使用' }, { value: '2', label: '使用指定助战' }, { value: '3', label: '使用随机助战' }] },
    { key: 'supportName', label: '助战干员名称', type: 'text', param: '--support-unit-name', placeholder: '干员名称' },
    { key: 'allowOneMissingOperator', label: '缺 1\u00A0名干员时允许助战补位', type: 'checkbox', param: '', helper: '活动作业会跳过缺 2\u00A0名及以上干员的候选；缺 1\u00A0名时需把上方助战模式设为“缺一个时使用”或指定缺失干员。' },
    { key: 'userAdditional', label: '追加干员', type: 'text', param: '', placeholder: '干员名:技能，逗号分隔', helper: '仅自动编队生效；技能填 1-3，留空使用默认' },
  ],
  ssscopilot: [{ key: 'loopTimes', label: '循环次数', type: 'number', param: '--loop-times', placeholder: '1' }],
}

const FORMATION_OPTIONS = [{ value: 'auto', label: '自动决定' }, { value: 'on', label: '自动编队' }, { value: 'off', label: '保留当前编队' }]
const RAID_OPTIONS = [{ value: 'normal', label: '普通模式' }, { value: 'raid', label: '突袭模式' }, { value: 'both', label: '普通+突袭' }]
const SET_MODE_OPTIONS = [{ value: 'cli', label: '连续执行' }, { value: 'manual', label: '手动逐关' }]
const TOGGLE_SHORT_HELPERS: Record<string, string> = {
  allowOneMissingOperator: '需配合上方助战模式',
}
const EMPTY_FORMAT_ROWS = [
  { title: '单作业链接', desc: 'maa:// · prts://', mono: true },
  { title: '作业集链接', desc: 'prts://s编号', mono: true },
  { title: '关卡名搜索', desc: '1-7 · EX-8', mono: false },
  { title: '本地 JSON', desc: '填绝对路径', mono: false },
]

const formatFormationLabel = (m: FormationMode) => m === 'on' ? '自动编队' : m === 'off' ? '保留当前' : '自动决定'
const formatRaidLabel = (v: unknown) => { const r = normalizeRaidValue(v); return r === 'raid' ? '突袭模式' : r === 'both' ? '普通+突袭' : '普通模式' }
const formatSupportUsageLabel = (v: unknown) => ({ '1': '缺一个时使用', '2': '指定助战', '3': '随机助战' }[String(v || '0')] || '不使用助战')

function SingleCopilotSummary({ info, compact = false }: { info: Pick<CopilotSetInfo, 'id' | 'name' | 'stage' | 'operators' | 'difficultyMode'>; compact?: boolean }) {
  const ops = (info.operators || '').split('、').map(o => o.trim()).filter(Boolean)
  const diffBadge = formatDifficultyBadge(info.difficultyMode)
  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-surface-muted)] px-2.5 py-1 text-[11px] font-semibold text-secondary">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--app-accent)]" aria-hidden="true" />单个作业
          </span>
          {diffBadge && (
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ${diffBadge.className}`}>
              {diffBadge.label}
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] text-tertiary">prts://{info.id}</span>
      </div>
      <p className={`${compact ? 'text-sm' : 'text-base'} break-words font-semibold leading-6 text-primary`}>{info.name}</p>
      <div className={`grid gap-2 text-xs ${compact ? '' : 'border-t border-[var(--app-border)] pt-3'}`}>
        {info.stage && (
          <div className="flex items-start gap-2"><span className="w-8 shrink-0 text-tertiary">关卡</span><span className="min-w-0 break-words font-medium text-secondary">{info.stage}</span></div>
        )}
        {ops.length > 0 && (
          <div className="flex items-start gap-2">
            <span className="w-8 shrink-0 text-tertiary">干员</span>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {ops.map((o, i) => <span key={`${o}-${i}`} className="rounded-md bg-[var(--app-surface-muted)] px-1.5 py-0.5 text-[11px] text-secondary">{o}</span>)}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function CopilotMetricGrid({ items }: { items: Array<{ label: string; value: ReactNode; tone?: 'success' }> }) {
  return (
    <div className="combat-info-metrics">
      {items.map(i => (
        <SpringItem key={i.label} className="combat-info-metric">
          <span className="combat-info-metric-label">{i.label}</span>
          <span className={`combat-info-metric-value${i.tone === 'success' ? ' is-success' : ''}`}>{i.value}</span>
        </SpringItem>
      ))}
    </div>
  )
}

function CopilotOperatorChips({ operators }: { operators: string[] }) {
  if (!operators.length) return null
  return (
    <div className="combat-info-operators">
      <span className="combat-info-metric-label">干员</span>
      <div className="combat-info-operator-chips">
        {operators.slice(0, 12).map((o, i) => <span key={`${o}-${i}`} className="combat-info-operator-chip">{o}</span>)}
        {operators.length > 12 && <span className="combat-info-operator-chip is-more">+{operators.length - 12}</span>}
      </div>
    </div>
  )
}

function resolveRowVisuals(
  runEntry: AggregatedItemRunResult | undefined,
  localResult: { success: boolean } | undefined,
  isSelected: boolean,
  isRunning: boolean,
  isCurrentIdx: boolean,
  isPastCurrent: boolean,
  fallbackMode: CopilotExecutionMode | null = null,
  hasPersistedCompletion = false,
) {
  const hasRun = Boolean(runEntry)
  const st = runEntry?.status
  const isRunQuiet = st === 'skipped' || st === 'stopped'
  const isCompleted = hasRun ? (st === 'success' || st === 'failed' || st === 'stopped' || st === 'skipped') : Boolean(localResult)
  const isSuccess = hasRun ? st === 'success' : localResult?.success
  const isCurrent = hasRun ? st === 'running' : (isCurrentIdx && isRunning)
  const isPersistedDone = !isSelected && !isCompleted
  const activeMode = isCurrent ? (runEntry?.activeMode ?? fallbackMode) : null
  const modePrefix = activeMode === 'raid' ? '突袭' : activeMode === 'normal' ? '普通' : ''

  const runningLabel = modePrefix ? `${modePrefix}执行中` : '执行中'
  const persistedLabel = hasPersistedCompletion ? '已完成' : '已跳过'
  const label = hasRun
    ? (st === 'running' ? runningLabel : st === 'success' ? '已完成' : st === 'failed' ? '待重试' : st === 'stopped' ? '已终止' : st === 'skipped' ? '已跳过' : '待执行')
    : isCurrent ? runningLabel : isCompleted ? (isSuccess ? '已完成' : '待重试') : isPastCurrent ? '已完成' : isPersistedDone ? persistedLabel : '待执行'

  const markStatus: 'running' | 'done' | 'failed' | 'cancelled' | 'pending' = hasRun
    ? (st === 'running' ? 'running' : st === 'success' || st === 'skipped' ? 'done' : st === 'failed' ? 'failed' : st === 'stopped' ? 'cancelled' : 'pending')
    : isCurrent ? 'running' : isCompleted ? (isSuccess ? 'done' : 'failed') : (isPastCurrent || isPersistedDone) ? 'done' : 'pending'

  const color = hasRun
    ? (st === 'running' ? (activeMode === 'raid' ? 'var(--app-warning-text)' : 'var(--app-accent)') : st === 'failed' ? 'var(--app-danger)' : st === 'stopped' ? 'var(--app-warning-text)' : st === 'success' || st === 'skipped' ? 'var(--app-text-soft)' : isSelected ? 'var(--app-accent)' : 'var(--app-text-muted)')
    : isCurrent ? (activeMode === 'raid' ? 'var(--app-warning-text)' : 'var(--app-accent)') : isCompleted && !isSuccess ? 'var(--app-danger)' : isPastCurrent ? 'var(--app-text-soft)' : isSelected ? 'var(--app-accent)' : 'var(--app-text-muted)'

  const doneColor = isRunQuiet || (isPersistedDone && !hasRun && !hasPersistedCompletion) ? 'var(--app-text-soft)' : 'var(--app-success)'
  const rowBg = isCurrent
    ? (activeMode === 'raid' ? 'is-running is-raid' : 'is-running')
    : isCompleted && !isRunQuiet
      ? (isSuccess ? 'hover:bg-[var(--app-surface-muted)]/60' : 'is-failed')
      : isPersistedDone || isRunQuiet
        ? 'opacity-75 hover:opacity-100'
        : 'hover:bg-[var(--app-surface-muted)]/60'

  return { isRunCurrent: st === 'running', activeMode, isDone: markStatus === 'done', label, markStatus, color, doneColor, rowBg }
}

export default function CombatTasks() {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const runIsActive = useOwnedRunActive({ operationIds: ['run_copilot_set', 'run_copilot_set_manual', 'run_current_activity_copilots'], taskTypes: ['combat'], waitingIsIdle: true })
  const isRunning = isSubmitting || runIsActive
  const [isStopping, setIsStopping] = useState(false)
  const [isResettingProgress, setIsResettingProgress] = useState(false)
  const [resetProgressDialogOpen, setResetProgressDialogOpen] = useState(false)
  const stopInFlightRef = useRef(false)
  const stopRequestedRef = useRef(false)
  const execGenRef = useRef(0)
  const stopWaitCtrlRef = useRef<AbortController | null>(null)
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const clearStatusMessage = useStatusStore(s => s.clearMessage)
  const setIsActiveStatus = useStatusStore(s => s.setActive)
  const { isAvailable: automationAvailable, unavailableMessage } = useAutomationAvailability()
  const [taskInputs, setTaskInputs] = useState<CombatTaskInputs>({})
  const [copilotSetInfo, setCopilotSetInfo] = useState<CopilotSetInfo | null>(null)
  const currentRun = useRunStore(s => s.run)
  const [isLoadingSet, setIsLoadingSet] = useState(false)
  const [advancedParams, setAdvancedParams] = useState<CombatAdvancedParams>({
    copilot: { ignoreRequirements: true, loopTimes: '1', raid: 'normal', allowOneMissingOperator: true },
    ssscopilot: { loopTimes: '1' },
  })
  const [autoFormation, setAutoFormation] = useState<AutoFormationConfig>({ copilot: 'auto' })
  const [copilotSetExecutionMode, setCopilotSetExecutionMode] = useState<CopilotSetExecutionMode>('cli')
  const [configLoaded, setConfigLoaded] = useState(false)
  const [configSyncError, setConfigSyncError] = useState<string | null>(null)
  const [isRetryingConfigSave, setIsRetryingConfigSave] = useState(false)
  const configRevRef = useRef(0)
  const skippedInitialSaveRef = useRef(false)
  const lastQueuedFingerprintRef = useRef<string | null>(null)
  const configHydratedRef = useRef(false)
  const previewReqRef = useRef(0)
  const activityNavReqRef = useRef(0)
  const activityNavInFlightRef = useRef<{ setId: string; promise: Promise<ActivityNavigationContext | null> } | null>(null)
  const copilotSearchReqRef = useRef(0)
  const paradoxSearchReqRef = useRef(0)

  const [waitingForNextCopilot, setWaitingForNextCopilot] = useState(false)
  const [currentCopilotTask, setCurrentCopilotTask] = useState<CombatTask | null>(null)
  const [copilotSetResults, setCopilotSetResults] = useState<{ index: number; success: boolean; error?: string }[]>([])
  const [manualRunId, setManualRunId] = useState<string | null>(null)
  const [selectedCopilotIndexes, setSelectedCopilotIndexes] = useState<Set<number>>(new Set())
  const [copilotSetSelections, setCopilotSetSelections] = useState<CopilotSetSelections>({})
  const [activityPrefillSetId, setActivityPrefillSetId] = useState<string | null>(null)
  const [activityFallback, setActivityFallback] = useState(false)
  const [activityNavigationContext, setActivityNavigationContext] = useState<ActivityNavigationContext | null>(null)
  const [paradoxSearchName, setParadoxSearchName] = useState('')
  const [paradoxSearchResult, setParadoxSearchResult] = useState<ParadoxSearchResult | null>(null)
  const [isSearchingParadox, setIsSearchingParadox] = useState(false)
  const [copilotSearchResult, setCopilotSearchResult] = useState<CopilotSearchResult | null>(null)
  const [isSearchingCopilot, setIsSearchingCopilot] = useState(false)
  const copilotSearchInputRef = useRef<HTMLInputElement | null>(null)
  const [activeCombatMode, setActiveCombatMode] = useState<CombatMode>('copilot')
  const handledCombatPrefillRef = useRef<CombatCopilotPrefill | null>(null)
  const autoHydratedRunKeyRef = useRef<string | null>(null)
  const combatCopilotPrefill = useUIStore(s => s.combatCopilotPrefill)
  const setCombatCopilotPrefill = useUIStore(s => s.setCombatCopilotPrefill)
  const activeTab = useUIStore(s => s.activeTab)
  const theme = useUIStore(s => s.theme)

  const runTaskResults = useMemo(
    () => currentRun?.taskResults ?? currentRun?.progress?.taskResults ?? [],
    [currentRun?.progress?.taskResults, currentRun?.taskResults],
  )
  const runSetId = resolveRunSetId(currentRun)
  const runBelongsToSet = Boolean(currentRun && copilotSetInfo && (
    runSetId === copilotSetInfo.id || (!runSetId && currentRun.operationId === 'run_current_activity_copilots' && activityPrefillSetId === copilotSetInfo.id)
  ))
  const runBelongsToSingle = Boolean(currentRun && isRunning && copilotSetInfo?.type === 'single' && !runSetId)
  const runResultsByItem = new Map<number, RunTaskResult[]>()
  if (runBelongsToSet) {
    for (const r of runTaskResults) {
      if (typeof r.itemIndex === 'number') {
        const list = runResultsByItem.get(r.itemIndex)
        if (list) list.push(r)
        else runResultsByItem.set(r.itemIndex, [r])
      }
    }
  }
  const runResultByItem = new Map<number, AggregatedItemRunResult>()
  for (const [idx, entries] of runResultsByItem) {
    const agg = aggregateItemRunResults(entries)
    if (agg) runResultByItem.set(idx, agg)
  }
  const runCurrentMode = resolveRunCurrentMode(currentRun)
  const runCurrentItemIndex = runBelongsToSet
    ? (runTaskResults.find(r => r.status === 'running' && typeof r.itemIndex === 'number')?.itemIndex ?? null)
    : null

  const applySelectedCopilotIndexes = (indexes: Set<number>, setId = copilotSetInfo?.id) => {
    const norm = new Set(serializeIndexes(indexes))
    setSelectedCopilotIndexes(norm)
    if (setId) setCopilotSetSelections(p => ({ ...p, [setId]: serializeIndexes(norm) }))
  }

  useEffect(() => {
    if (!copilotSetInfo?.id || !currentRun) return
    if (currentRun.operationId !== 'run_copilot_set_manual' || currentRun.state !== 'waiting') return
    const rSetId = typeof currentRun.progress?.setId === 'string' ? currentRun.progress.setId : null
    if (rSetId && rSetId !== copilotSetInfo.id) return
    if (manualRunId === currentRun.runId && waitingForNextCopilot) return
    const task = COMBAT_TASKS.find(i => i.id === 'copilot')
    if (!task) return
    const prog = currentRun.progress || {}
    const nextIdx = typeof prog.nextItemIndex === 'number' && Number.isInteger(prog.nextItemIndex) ? prog.nextItemIndex : null
    const selIndexes = Array.isArray(prog.selectedIndexes) ? prog.selectedIndexes.filter((v): v is number => Number.isInteger(v)) : []
    const results = parseRunTaskResults(currentRun.taskResults)
    const completed = new Set(results.filter(e => e.success).map(e => e.index))
    const pendingSel = selIndexes.filter(i => !completed.has(i))
    if (pendingSel.length) applySelectedCopilotIndexes(new Set(pendingSel), copilotSetInfo.id)
    setCopilotSetResults(results)
    setManualRunId(currentRun.runId)
    setCurrentCopilotTask(task)
    setIsSubmitting(false); setIsActiveStatus(false); setWaitingForNextCopilot(true)
    if (nextIdx !== null) setCopilotSetInfo(p => p ? { ...p, currentIndex: nextIdx } : p)
    setStatusMessage('已恢复等待中的手动作业集，请确认游戏已进入下一关后继续', 'info')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copilotSetInfo?.id, currentRun?.runId, currentRun?.state])

  const effectiveCurrentIndex = runCurrentItemIndex ?? copilotSetInfo?.currentIndex ?? 0
  const copilotListRef = useCopilotItemFollow({
    currentIndex: runBelongsToSet ? runCurrentItemIndex : (isRunning ? effectiveCurrentIndex : null),
    enabled: copilotSetInfo?.type === 'set' && Boolean(copilotSetInfo.copilots?.length),
  })

  const focusCopilotListItem = (index: number) => {
    const list = copilotListRef.current
    const row = list?.querySelector<HTMLElement>(`[data-copilot-item-index="${index}"]`)
    if (!list || !row) return
    list.scrollTo({
      top: list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - row.offsetHeight) / 2,
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  }

  const beginExecution = () => {
    stopWaitCtrlRef.current?.abort(); stopWaitCtrlRef.current = null
    stopRequestedRef.current = false; stopInFlightRef.current = false
    setIsStopping(false); setIsSubmitting(true); setIsActiveStatus(true)
    return ++execGenRef.current
  }
  const isCurrentExecution = (gen: number) => execGenRef.current === gen && !stopRequestedRef.current

  const activeCombatModeIndex = Math.max(0, COMBAT_MODE_OPTIONS.findIndex(o => o.id === activeCombatMode))
  const combatTrack = useSwipeModeTrack({
    count: COMBAT_MODE_OPTIONS.length,
    index: activeCombatModeIndex,
    onChange: i => { const m = COMBAT_MODE_OPTIONS[i]?.id; if (m) setActiveCombatMode(m) },
  })

  useEffect(() => {
    setIsLoadingSet(false); setIsSearchingCopilot(false); setIsSearchingParadox(false)
    return () => {
      execGenRef.current += 1; previewReqRef.current += 1; copilotSearchReqRef.current += 1; paradoxSearchReqRef.current += 1
      stopWaitCtrlRef.current?.abort()
    }
  }, [])

  const getFormationMode = (taskId: string) => normalizeFormationMode(autoFormation[taskId])

  const syncConfig = useCallback((config: CombatUserConfig, rev: number, token: string, announce = false) =>
    configSync.enqueue(async () => {
      const stale = () => rev !== configRevRef.current || !configSync.isCurrent(COMBAT_CONFIG_SYNC_PENDING_KEY, token)
      if (stale()) return false
      try {
        const res = await maaApi.saveUserConfig('combat-tasks', config)
        if (!res.success) throw new Error(maaApi.getErrorMessage(res))
        if (stale()) return false
        configSync.clearPending(COMBAT_CONFIG_SYNC_PENDING_KEY)
        setConfigSyncError(null)
        if (announce) setStatusMessage('自动战斗配置已同步', 'success')
        return true
      } catch (e) {
        if (stale()) return false
        setConfigSyncError(`配置已保存在此设备，但尚未同步到服务器：${e instanceof Error && e.message ? e.message : '暂时无法连接服务器'}`)
        return false
      }
    }), [setStatusMessage])

  const getSelectedCopilotIndexes = () =>
    copilotSetInfo?.copilots?.map((_, i) => i).filter(i => selectedCopilotIndexes.has(i)) ?? []

  const matchActivityNavigationFor = (ctx: ActivityNavigationContext | null, indexes: number[]): ActivityNavigationMatch => {
    if (copilotSetInfo?.type !== 'set' || !ctx || ctx.setId !== copilotSetInfo.id) return { matched: false, ready: false, autoNavigable: false, context: null }
    if (!indexes.length || !ctx.stages.length) return { matched: false, ready: ctx.state === 'ready', autoNavigable: false, context: ctx }
    const stages = new Set(ctx.stages.map(s => s.toUpperCase()))
    const prefix = ctx.code ? `${ctx.code.toUpperCase()}-` : ''
    let matched = true, autoNavigable = true
    for (const idx of indexes) {
      const st = copilotSetInfo.copilots?.[idx]?.stage?.trim()
      if (!st) { matched = false; autoNavigable = false; continue }
      const up = st.toUpperCase()
      if (!stages.has(up) && !(prefix && up.startsWith(prefix))) matched = false
      if (!AUTO_NAVIGABLE_ACTIVITY_STAGE.test(st) && !ctx.specialStages) autoNavigable = false
    }
    return { matched, ready: ctx.state === 'ready', autoNavigable, context: ctx }
  }

  const stagesAreAutoNavigable = (indexes: number[]) => {
    if (!indexes.length) return false
    const ctx = activityNavigationContext?.setId === copilotSetInfo?.id ? activityNavigationContext : null
    return indexes.every(i => {
      const st = copilotSetInfo?.copilots?.[i]?.stage?.trim()
      return Boolean(st) && (AUTO_NAVIGABLE_ACTIVITY_STAGE.test(st!) || Boolean(ctx?.specialStages))
    })
  }

  const isActivityPrefilledSet = Boolean(activityPrefillSetId && copilotSetInfo?.id === activityPrefillSetId)
  const selectedIndexesForNav = getSelectedCopilotIndexes()
  const activityNavigationMatch = matchActivityNavigationFor(activityNavigationContext, selectedIndexesForNav)
  const showUnsupportedStageHint = selectedIndexesForNav.length > 0 && !stagesAreAutoNavigable(selectedIndexesForNav)
  const canAutoNavigateActivity = activityNavigationMatch.matched && activityNavigationMatch.ready && activityNavigationMatch.autoNavigable

  const restoreSelectedCopilots = (setId: string, copilots: CopilotSetItem[]) => {
    const saved = copilotSetSelections[setId]
    const raid = normalizeRaidValue(advancedParams.copilot?.raid)
    const pending = copilots.map((c, idx) => {
      const req: Array<'normal' | 'raid'> = c.presetFormation ? ['normal'] : raid === 'both' ? ['normal', 'raid'] : [raid === 'raid' ? 'raid' : 'normal']
      return req.every(m => c.completedModes?.includes(m)) ? -1 : idx
    }).filter(i => i >= 0)
    const indexes = Array.isArray(saved) ? saved.filter(i => Number.isInteger(i) && pending.includes(i)) : pending
    applySelectedCopilotIndexes(new Set(indexes), setId)
  }

  const resetCopilotSetProgress = async () => {
    if (!copilotSetInfo?.copilots?.length || isResettingProgress) return false
    setIsResettingProgress(true)
    try {
      const res = await maaApi.resetCopilotSetProgress(copilotSetInfo.id)
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      applySelectedCopilotIndexes(new Set(copilotSetInfo.copilots.map((_, i) => i)), copilotSetInfo.id)
      setCopilotSetResults([])
      setCopilotSetInfo(p => p ? { ...p, currentIndex: 0 } : p)
      setStatusMessage('已重置作业集进度，将从第一关开始', 'success')
      return true
    } catch (e) { setStatusMessage(`重置失败: ${(e as Error).message}`, 'error'); return false }
    finally { setIsResettingProgress(false) }
  }

  useTaskRestoreMonitor({
    taskType: 'combat', setRunning: setIsSubmitting, setActiveStatus: setIsActiveStatus, setStatusMessage,
    unreachableWarning: '暂时无法确认作业状态，将继续重试；需要时可手动终止',
  })

  useEffect(() => {
    let cancelled = false
    if (configHydratedRef.current) return () => { cancelled = true }

    const loadLocal = () => {
      let restored = false
      const read = <T,>(k: string, fn: (v: T) => void) => {
        const s = localStorage.getItem(k)
        if (!s) return
        try { fn(JSON.parse(s) as T); restored = true } catch { localStorage.removeItem(k) }
      }
      read<CombatTaskInputs>('combatTaskInputs', setTaskInputs)
      read<CombatAdvancedParams>('combatAdvancedParams', v => setAdvancedParams(normalizeAdvancedConfig(v)))
      read<AutoFormationConfig>('combatAutoFormation', setAutoFormation)
      read<CopilotSetSelections>('combatCopilotSetSelections', setCopilotSetSelections)
      const mode = normalizeSetMode(localStorage.getItem('combatCopilotSetExecutionMode'))
      if (mode) { setCopilotSetExecutionMode(mode); localStorage.setItem('combatCopilotSetExecutionMode', mode); restored = true }
      return restored
    }

    if (configSync.pendingToken(COMBAT_CONFIG_SYNC_PENDING_KEY) !== null) {
      if (loadLocal()) {
        configHydratedRef.current = true
        setConfigSyncError('上次更改已保存在此设备，但尚未同步到服务器。')
        setConfigLoaded(true)
        return () => { cancelled = true }
      }
      configSync.clearPending(COMBAT_CONFIG_SYNC_PENDING_KEY)
    }

    void (async () => {
      try {
        const res = await maaApi.loadUserConfig<CombatUserConfig>('combat-tasks')
        if (cancelled) return
        if (res.success && res.data) {
          const d = res.data
          if (d.taskInputs) { setTaskInputs(d.taskInputs); localStorage.setItem('combatTaskInputs', JSON.stringify(d.taskInputs)) }
          if (d.advancedParams) { const n = normalizeAdvancedConfig(d.advancedParams); setAdvancedParams(n); localStorage.setItem('combatAdvancedParams', JSON.stringify(n)) }
          if (d.autoFormation) { setAutoFormation(d.autoFormation); localStorage.setItem('combatAutoFormation', JSON.stringify(d.autoFormation)) }
          const m = normalizeSetMode(d.copilotSetExecutionMode)
          if (m) { setCopilotSetExecutionMode(m); localStorage.setItem('combatCopilotSetExecutionMode', m) }
          if (d.copilotSetSelections && typeof d.copilotSetSelections === 'object') {
            setCopilotSetSelections(d.copilotSetSelections); localStorage.setItem('combatCopilotSetSelections', JSON.stringify(d.copilotSetSelections))
          }
          return
        }
      } catch { if (cancelled) return }
      if (!cancelled) loadLocal()
    })().catch(() => undefined).finally(() => { if (!cancelled) { configHydratedRef.current = true; setConfigLoaded(true) } })

    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!configLoaded) return
    const cfg: CombatUserConfig = { taskInputs, advancedParams, autoFormation, copilotSetExecutionMode, copilotSetSelections }
    const fp = JSON.stringify(cfg)
    if (!skippedInitialSaveRef.current) { skippedInitialSaveRef.current = true; lastQueuedFingerprintRef.current = fp; return }
    if (lastQueuedFingerprintRef.current === fp) return
    const rev = ++configRevRef.current
    const token = configSync.nextToken()
    localStorage.setItem('combatTaskInputs', JSON.stringify(taskInputs))
    localStorage.setItem('combatAdvancedParams', JSON.stringify(advancedParams))
    localStorage.setItem('combatAutoFormation', JSON.stringify(autoFormation))
    localStorage.setItem('combatCopilotSetExecutionMode', copilotSetExecutionMode)
    localStorage.setItem('combatCopilotSetSelections', JSON.stringify(copilotSetSelections))
    configSync.markPending(COMBAT_CONFIG_SYNC_PENDING_KEY, token)
    const timer = window.setTimeout(() => { lastQueuedFingerprintRef.current = fp; void syncConfig(cfg, rev, token) }, 300)
    return () => window.clearTimeout(timer)
  }, [advancedParams, autoFormation, configLoaded, copilotSetExecutionMode, copilotSetSelections, syncConfig, taskInputs])

  const handleRetryConfigSave = async () => {
    if (isRetryingConfigSave) return
    const token = configSync.pendingToken(COMBAT_CONFIG_SYNC_PENDING_KEY) ?? configSync.nextToken()
    configSync.markPending(COMBAT_CONFIG_SYNC_PENDING_KEY, token)
    setIsRetryingConfigSave(true)
    try { await syncConfig({ taskInputs, advancedParams, autoFormation, copilotSetExecutionMode, copilotSetSelections }, configRevRef.current, token, true) }
    finally { setIsRetryingConfigSave(false) }
  }

  const appendCommandOptions = (args: string[], task: CombatTask) => {
    const next = [...args]
    if (task.id === 'copilot' && getFormationMode(task.id) === 'on') next.push('--formation')
    const adv = advancedParams[task.id] || {}
    const raid = normalizeRaidValue(adv.raid)
    if (task.id === 'copilot' && raid !== 'normal') next.push('--raid', raid)
    for (const opt of ADVANCED_OPTIONS[task.id] || []) {
      const val = adv[opt.key]
      if (!opt.param || val === undefined || val === '' || val === false) continue
      if (opt.type === 'checkbox') { if (val === true) next.push(opt.param) }
      else next.push(opt.param, String(val))
    }
    return next
  }

  const buildCommandArgs = (task: CombatTask) => appendCommandOptions(splitCopilotInputToArgs(taskInputs[task.id] || ''), task)

  const buildCopilotSetCliArgs = (task: CombatTask) => {
    const sel = getSelectedCopilotIndexes()
    const total = copilotSetInfo?.copilots?.length || 0
    if (copilotSetInfo?.type === 'set' && copilotSetInfo.copilots && sel.length > 0 && sel.length < total) {
      return appendCommandOptions(sel.map(i => copilotSetInfo.copilots?.[i]).filter((c): c is CopilotSetItem => Boolean(c)).map(c => `prts://${c.id}`), task)
    }
    return buildCommandArgs(task)
  }

  const buildCopilotOptions = (forceSanityPotion: boolean, extra?: Record<string, unknown>) => ({
    ignoreRequirements: advancedParams.copilot?.ignoreRequirements,
    loopTimes: advancedParams.copilot?.loopTimes,
    useSanityPotion: forceSanityPotion ? true : advancedParams.copilot?.useSanityPotion,
    addTrust: advancedParams.copilot?.addTrust,
    formationIndex: advancedParams.copilot?.formationIndex,
    supportUsage: advancedParams.copilot?.supportUsage,
    supportName: advancedParams.copilot?.supportName,
    userAdditional: advancedParams.copilot?.userAdditional,
    formationMode: getFormationMode('copilot'),
    ...extra,
  })

  const startStagePolling = (gen: number, matchSet: boolean) => window.setInterval(() => {
    if (document.hidden) return
    void maaApi.getTaskStatus().then(st => {
      if (!isCurrentExecution(gen)) return
      const stage = st.data?.currentStage
      if (!stage) return
      if (matchSet) {
        const norm = stage.trim()
        const idx = copilotSetInfo?.copilots?.findIndex(c => c.stage?.trim() === norm || c.name?.trim() === norm) ?? -1
        if (idx !== -1) setCopilotSetInfo(p => p && p.currentIndex !== idx ? { ...p, currentIndex: idx } : p)
      }
      const step = st.data?.currentStep, total = st.data?.totalSteps
      const modeLabel = formatExecutionModeLabel(st.data?.currentMode)
      const modeSuffix = modeLabel ? ` · ${modeLabel}` : ''
      const suffix = typeof step === 'number' && typeof total === 'number' && step >= 0 && total > 0 ? `（${step}/${total}）` : ''
      setStatusMessage(`正在执行 ${stage}${modeSuffix}${suffix}`)
    }).catch(() => undefined)
  }, 2000)

  const finishCopilotSet = (gen?: number) => {
    if (gen !== undefined && execGenRef.current !== gen) return
    stopRequestedRef.current = false
    setIsSubmitting(false); setIsActiveStatus(false); setWaitingForNextCopilot(false)
    setCurrentCopilotTask(null); setManualRunId(null)
    setCopilotSetInfo(p => p ? { ...p, currentIndex: 0 } : null)
  }

  const startCopilotSetWithCli = async (task: CombatTask, gen: number) => {
    const sel = getSelectedCopilotIndexes()
    if (!sel.length) { setStatusMessage('请至少选择一个作业'); return }
    setIsSubmitting(true); setWaitingForNextCopilot(false); setCopilotSetResults([]); setCurrentCopilotTask(task)
    setCopilotSetInfo(p => p ? { ...p, currentIndex: sel[0] ?? 0 } : p)
    setStatusMessage('正在连续执行作业集')
    const timer = startStagePolling(gen, true)
    try {
      const raid = normalizeRaidValue(advancedParams.copilot?.raid)
      let navMatch = matchActivityNavigationFor(activityNavigationContext, sel)
      if (!isActivityPrefilledSet && copilotSetInfo?.type === 'set' && !navMatch.context) {
        navMatch = matchActivityNavigationFor(await ensureActivityNavigationContext(copilotSetInfo.id), sel)
      }
      const useActNav = (isActivityPrefilledSet && stagesAreAutoNavigable(sel)) || (navMatch.matched && navMatch.ready && navMatch.autoNavigable)
      const options = buildCopilotOptions(useActNav, useActNav ? { nativeDelegation: false } : undefined)
      const res = copilotSetInfo?.type === 'set'
        ? (useActNav ? await maaApi.runActivitySet(copilotSetInfo.id, { raid, selectedIndexes: sel, options })
          : await maaApi.executeCopilotSetPlan(copilotSetInfo.id, { raid, selectedIndexes: sel, options }))
        : await maaApi.executePredefinedTaskArgs(task.command, buildCopilotSetCliArgs(task), null, null, task.name, 'combat', true)
      if (!isCurrentExecution(gen)) return
      if (res.success) {
        const d = res.data as ScheduleExecutionResultData | undefined
        const pending = new Set<number>((d?.pending || []).map(e => e.itemIndex))
        applySelectedCopilotIndexes(pending, copilotSetInfo?.id)
        const skipped = d?.skipped || [], subs = d?.substitutions || []
        if (skipped.length) setStatusMessage(keepNumberWithUnit(`作业集执行完成；${skipped.length} 关没有兼容作业，已跳过`), 'warning')
        else if (subs.length) setStatusMessage(keepNumberWithUnit(`作业集执行完成；已自动替换 ${subs.length} 关作业`), 'success')
        else setStatusMessage(pending.size ? keepNumberWithUnit(`作业集已完成部分关卡，剩余 ${pending.size} 个待执行`) : '作业集执行完成')
      } else setStatusMessage(`作业集执行失败: ${maaApi.getErrorMessage(res)}`)
    } catch (e) {
      if (isCurrentExecution(gen)) setStatusMessage(`网络错误: ${(e as Error).message}`)
    } finally {
      window.clearInterval(timer)
      finishCopilotSet(gen)
    }
  }

  const applyManualSetResult = (data: ManualCopilotSetResult, task: CombatTask, gen: number) => {
    if (!isCurrentExecution(gen)) return
    setManualRunId(data.runId); setIsSubmitting(false); setIsActiveStatus(false); setCurrentCopilotTask(task)
    const results = parseRunTaskResults(data.taskResults)
    if (results.length) {
      setCopilotSetResults(results)
      const done = new Set(results.filter(e => e.success).map(e => e.index))
      const rem = new Set([...selectedCopilotIndexes].filter(i => !done.has(i)))
      if (rem.size !== selectedCopilotIndexes.size) applySelectedCopilotIndexes(rem, copilotSetInfo?.id || '')
    }
    if (data.nextItemIndex !== null && Number.isInteger(data.nextItemIndex)) {
      setCopilotSetInfo(p => p ? { ...p, currentIndex: data.nextItemIndex as number } : p)
    }
    if (data.finished) {
      setWaitingForNextCopilot(false)
      setStatusMessage(data.message || '作业集执行完成', data.stopped ? 'warning' : 'success')
      finishCopilotSet(gen)
      return
    }
    setWaitingForNextCopilot(data.waitingForNext)
    if (data.waitingForNext) setStatusMessage(`${data.message || '已开始下一关'}，请确认游戏已进入下一关界面后点击“开始下一关”`, 'info')
  }

  const startCopilotSetManually = async (task: CombatTask, gen: number) => {
    if (!copilotSetInfo?.copilots?.length) { setStatusMessage('作业集为空'); return }
    const sel = [...selectedCopilotIndexes]
    if (!sel.length) { setStatusMessage('请至少选择一个作业'); return }
    setIsSubmitting(true); setIsActiveStatus(true); setWaitingForNextCopilot(false); setCopilotSetResults([]); setCurrentCopilotTask(task)
    try {
      const res = await maaApi.startManualCopilotSet(copilotSetInfo.id, {
        raid: normalizeRaidValue(advancedParams.copilot?.raid), selectedIndexes: sel, options: buildCopilotOptions(isActivityPrefilledSet),
      })
      if (!isCurrentExecution(gen)) return
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      if (!res.data) throw new Error('手动作业集未返回运行状态')
      applyManualSetResult(res.data, task, gen)
    } catch (e) {
      if (!isCurrentExecution(gen)) return
      setStatusMessage(`作业集执行失败: ${e instanceof Error ? e.message : '未知错误'}`, 'error')
      finishCopilotSet(gen)
    }
  }

  const handleStartNextCopilot = async () => {
    if (!automationAvailable) { setStatusMessage(unavailableMessage, 'error'); return }
    if (!currentCopilotTask) return
    const runId = manualRunId ?? (currentRun?.operationId === 'run_copilot_set_manual' ? currentRun.runId : null)
    if (!runId) { setStatusMessage('没有可继续的手动作业集', 'warning'); finishCopilotSet(); return }
    setWaitingForNextCopilot(false)
    const gen = beginExecution()
    try {
      const res = await maaApi.continueManualCopilotSet(runId, buildCopilotOptions(isActivityPrefilledSet))
      if (!isCurrentExecution(gen)) return
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      if (!res.data) throw new Error('手动作业集未返回运行状态')
      applyManualSetResult(res.data, currentCopilotTask, gen)
    } catch (e) {
      if (!isCurrentExecution(gen)) return
      setStatusMessage(`继续手动作业集失败: ${e instanceof Error ? e.message : '未知错误'}`, 'error')
      finishCopilotSet(gen)
    }
  }

  const handleCancelCopilotSet = async () => {
    const ok = copilotSetResults.filter(r => r.success).length
    const runId = manualRunId ?? (currentRun?.operationId === 'run_copilot_set_manual' ? currentRun.runId : null)
    if (runId) await maaApi.stopTask(runId).catch(() => undefined)
    setStatusMessage(ok === 0 ? '作业集已取消，所有作业执行失败' : keepNumberWithUnit(`作业集已取消: ${ok} 个成功，${copilotSetResults.length - ok} 个失败`))
    execGenRef.current += 1; stopRequestedRef.current = true
    finishCopilotSet()
  }

  const handleStopTask = async () => {
    if (!isRunning || stopInFlightRef.current) return
    const activeGen = execGenRef.current
    let opGen = activeGen
    let ctrl: AbortController | null = null
    stopRequestedRef.current = true; stopInFlightRef.current = true
    setIsStopping(true); setStatusMessage('正在终止自动战斗...', 'warning')
    try {
      const res = await maaApi.stopTask(currentRun?.runId ?? null)
      if (execGenRef.current !== activeGen) return
      if (!res.success || !res.data?.task?.success) throw new Error(res.data?.task?.message || res.message || '当前任务未能终止')
      opGen = ++execGenRef.current
      stopWaitCtrlRef.current?.abort()
      ctrl = new AbortController()
      stopWaitCtrlRef.current = ctrl
      const idle = await waitForTaskIdle(maaApi.getTaskStatus.bind(maaApi), { signal: ctrl.signal })
      if (ctrl.signal.aborted || execGenRef.current !== opGen) return
      if (!idle) throw new Error('终止请求已发送，但尚未确认任务停止')
      stopRequestedRef.current = false
      setIsSubmitting(false); setIsActiveStatus(false); setWaitingForNextCopilot(false); setCurrentCopilotTask(null)
      setStatusMessage('自动战斗已终止', 'warning')
    } catch (e) {
      if (ctrl?.signal.aborted || execGenRef.current !== opGen) return
      stopRequestedRef.current = false
      setStatusMessage(`终止失败: ${(e as Error).message}`, 'error')
    } finally {
      if (stopWaitCtrlRef.current === ctrl) stopWaitCtrlRef.current = null
      if (execGenRef.current === opGen) { stopInFlightRef.current = false; setIsStopping(false) }
    }
  }

  const startActivityFallback = async (task: CombatTask, gen: number) => {
    setIsSubmitting(true); setWaitingForNextCopilot(false); setCopilotSetResults([]); setCurrentCopilotTask(task)
    setStatusMessage('正在执行当前活动逐关作业')
    const timer = startStagePolling(gen, false)
    try {
      const res = await maaApi.runActivityFallback({ options: { useSanityPotion: true } })
      if (!isCurrentExecution(gen)) return
      setStatusMessage(res.success ? '当前活动逐关作业执行完成' : `当前活动逐关作业执行失败: ${maaApi.getErrorMessage(res)}`)
    } catch (e) {
      if (isCurrentExecution(gen)) setStatusMessage(`网络错误: ${(e as Error).message}`)
    } finally { window.clearInterval(timer); finishCopilotSet(gen) }
  }

  const handleExecute = async (task: CombatTask) => {
    if (!automationAvailable) { setStatusMessage(unavailableMessage, 'error'); return }
    if (task.id === 'copilot' && activityFallback) { await startActivityFallback(task, beginExecution()); return }
    const inputValue = taskInputs[task.id] || ''
    if (!inputValue.trim()) { setStatusMessage('请输入作业链接'); return }
    if (task.id === 'ssscopilot' && splitCopilotInputToArgs(inputValue).length !== 1) {
      setStatusMessage('保全派驻一次只能执行一个 SSS 作业 URI'); return
    }
    if (task.id === 'copilot' && !copilotSetInfo && parseCopilotUri(splitCopilotInputToArgs(inputValue)[0] || '')?.isSet) {
      await handlePreviewCopilotSetWithInput(inputValue)
      setStatusMessage('已恢复作业集进度，请确认待执行关卡后再次执行')
      return
    }
    if (task.id === 'copilot' && copilotSetInfo?.type === 'set' && copilotSetInfo.copilots?.length) {
      const gen = beginExecution()
      await (copilotSetExecutionMode === 'manual' ? startCopilotSetManually(task, gen) : startCopilotSetWithCli(task, gen))
      return
    }
    const gen = beginExecution()
    setStatusMessage(`正在执行: ${task.name}`)
    try {
      const res = await maaApi.executePredefinedTaskArgs(task.command, buildCommandArgs(task), null, null, task.name, 'combat', true)
      if (!isCurrentExecution(gen)) return
      setStatusMessage(res.success ? `${task.name} 执行成功` : `执行失败: ${maaApi.getErrorMessage(res)}`, res.success ? 'success' : 'error')
    } catch (e) {
      if (isCurrentExecution(gen)) setStatusMessage(`网络错误: ${(e as Error).message}`, 'error')
    } finally {
      if (isCurrentExecution(gen)) { stopRequestedRef.current = false; setIsSubmitting(false); setIsActiveStatus(false); stopInFlightRef.current = false; setIsStopping(false) }
    }
  }

  const handleInputChange = (taskId: string, value: string) => {
    setTaskInputs(c => ({ ...c, [taskId]: value }))
    if (taskId === 'copilot') {
      setActivityPrefillSetId(null); setActivityFallback(false); setCopilotSearchResult(null)
      previewReqRef.current += 1; copilotSearchReqRef.current += 1
      setIsLoadingSet(false); setIsSearchingCopilot(false); setCopilotSetInfo(null)
      if (!isRunning) clearStatusMessage()
    }
  }

  const handleAdvancedChange = (taskId: string, key: string, value: string | number | boolean) =>
    setAdvancedParams(c => ({ ...c, [taskId]: { ...(c[taskId] || {}), [key]: value } }))

  const fetchCopilotDetail = async (id: number): Promise<CopilotSetItem> => {
    try {
      const content = getCopilotContent(await maaApi.getCopilotInfo(String(id)))
      if (content) {
        const diff = resolveCopilotDifficulty(content)
        return { id, name: content.doc?.title || '未命名作业', stage: content.stage_name, operators: extractOperators(content), difficulty: diff.difficulty, difficultyMode: diff.difficultyMode, uri: `prts://${id}` }
      }
    } catch { /* fallback */ }
    return { id, uri: `prts://${id}` }
  }

  const fetchCopilotSetDetails = async (setId: string): Promise<CopilotSetItem[]> => {
    try {
      const plan = unwrapApiPayload(await maaApi.getCopilotSetPlan(setId, normalizeRaidValue(advancedParams.copilot?.raid)))
      const items = Array.isArray(plan?.items) ? plan.items : []
      if (items.length) {
        const entries = Array.isArray(plan?.entries) ? plan.entries.filter(isRecord) : []
        return items.flatMap((it, i): CopilotSetItem[] => !isRecord(it) ? [] : [{
          id: Number(it.id),
          name: typeof it.stage === 'string' && it.stage ? it.stage : `作业 #${String(it.id)}`,
          stage: typeof it.stage === 'string' ? it.stage : undefined,
          stageId: typeof it.stageId === 'string' ? it.stageId : undefined,
          presetFormation: Boolean(it.presetFormation),
          supportsRaid: it.supportsRaid !== false,
          difficulty: typeof it.difficulty === 'number' ? it.difficulty : undefined,
          difficultyMode: normalizeDifficultyMode(it.difficultyMode),
          completedModes: entries.filter(e => e.itemIndex === i && e.completed).map(e => e.mode as 'normal' | 'raid'),
          uri: `prts://${String(it.id)}`,
        }])
      }
      const ids = getCopilotSetIds(await maaApi.getCopilotSet(setId))
      if (ids.length) return await Promise.all(ids.map(fetchCopilotDetail))
    } catch { /* ignore */ }
    return []
  }

  const fetchActivityNavigationContext = async (setId: string): Promise<ActivityNavigationContext | null> => {
    try {
      const res = await maaApi.getActivityPreflight()
      const d = res.success ? res.data : undefined
      return {
        setId,
        state: typeof d?.state === 'string' ? d.state : 'blocked',
        code: typeof d?.activity?.code === 'string' ? d.activity.code : null,
        name: typeof d?.activity?.name === 'string' ? d.activity.name : null,
        stages: Array.isArray(d?.activity?.stages) ? d.activity.stages.filter((s): s is string => typeof s === 'string') : [],
        specialStages: d?.navigation?.specialStages === true,
        reason: typeof d?.reason === 'string' ? d.reason : null,
      }
    } catch { return null }
  }

  const loadActivityNavigationContext = async (setId: string) => {
    const reqId = ++activityNavReqRef.current
    const promise = fetchActivityNavigationContext(setId)
    activityNavInFlightRef.current = { setId, promise }
    const ctx = await promise
    if (activityNavReqRef.current !== reqId) return
    activityNavInFlightRef.current = null
    setActivityNavigationContext(ctx)
  }

  const ensureActivityNavigationContext = async (setId: string) => {
    if (activityNavigationContext?.setId === setId) return activityNavigationContext
    if (activityNavInFlightRef.current?.setId === setId) return activityNavInFlightRef.current.promise
    const ctx = await fetchActivityNavigationContext(setId)
    if (ctx) setActivityNavigationContext(ctx)
    return ctx
  }

  const handlePreviewCopilotSetWithInput = async (
    rawValue?: string,
    opts: { ignorePreviewGuard?: boolean; silent?: boolean; runSelectedIndexes?: number[] } = {},
  ): Promise<boolean> => {
    const reqId = ++previewReqRef.current
    const isCur = () => opts.ignorePreviewGuard === true || previewReqRef.current === reqId
    const parsed = parseCopilotUri(splitCopilotInputToArgs(rawValue ?? (taskInputs.copilot || ''))[0] || '')
    if (!parsed) {
      if (!opts.silent) setStatusMessage('请输入有效的作业 URI / 作业站链接（如: prts://26766 或 prts://s56593）')
      return false
    }
    setIsLoadingSet(true)
    if (!opts.silent) setStatusMessage('正在获取作业信息...')
    try {
      if (parsed.isSet) {
        const copilots = await fetchCopilotSetDetails(parsed.id)
        if (!isCur()) return false
        if (copilots.length) {
          setCopilotSetInfo({ type: 'set', id: parsed.id, name: keepNumberWithUnit(`作业集 (${copilots.length} 个作业)`), copilots, currentIndex: 0 })
          if (opts.silent) {
            if (opts.runSelectedIndexes && opts.runSelectedIndexes.length > 0) {
              setSelectedCopilotIndexes(new Set(opts.runSelectedIndexes))
            } else {
              const saved = copilotSetSelections[parsed.id]
              const raid = normalizeRaidValue(advancedParams.copilot?.raid)
              const pending = copilots.map((c, idx) => {
                const req: Array<'normal' | 'raid'> = c.presetFormation ? ['normal'] : raid === 'both' ? ['normal', 'raid'] : [raid === 'raid' ? 'raid' : 'normal']
                return req.every(m => c.completedModes?.includes(m)) ? -1 : idx
              }).filter(i => i >= 0)
              const indexes = Array.isArray(saved) ? saved.filter(i => Number.isInteger(i) && pending.includes(i)) : pending
              setSelectedCopilotIndexes(new Set(serializeIndexes(new Set(indexes))))
            }
          } else {
            restoreSelectedCopilots(parsed.id, copilots)
          }
          void loadActivityNavigationContext(parsed.id)
          if (!opts.silent) setStatusMessage(keepNumberWithUnit(`已加载作业集：${copilots.length} 个作业`))
          return true
        }
        if (!opts.silent) setStatusMessage('作业集不存在或为空')
        return false
      } else {
        const content = getCopilotContent(await maaApi.getCopilotInfo(parsed.id))
        if (!isCur()) return false
        if (content) {
          const diff = resolveCopilotDifficulty(content)
          setCopilotSetInfo({ type: 'single', id: parsed.id, name: content.doc?.title || '未命名作业', stage: extractStageDisplay(content.doc?.title, content.stage_name), operators: extractOperators(content), difficulty: diff.difficulty, difficultyMode: diff.difficultyMode })
          if (!opts.silent) setStatusMessage(`已加载作业：${content.doc?.title || content.stage_name}`)
          return true
        }
        if (!opts.silent) setStatusMessage('作业不存在')
        return false
      }
    } catch (e) {
      if (isCur() && !opts.silent) setStatusMessage(`网络错误: ${(e as Error).message}`)
      return false
    } finally { if (isCur()) setIsLoadingSet(false) }
  }

  const hydrateActiveRunSet = useEffectEvent(async (run: AgentRun, setId: string, results: RunTaskResult[]) => {
    const progSelected = Array.isArray(run.progress?.selectedIndexes)
      ? run.progress.selectedIndexes.filter((v): v is number => typeof v === 'number' && Number.isInteger(v))
      : []
    const resultSelected = [...new Set(results.map(r => r.itemIndex).filter((v): v is number => typeof v === 'number' && Number.isInteger(v)))].sort((a, b) => a - b)
    const runSelectedIndexes = progSelected.length > 0 ? progSelected : resultSelected

    if (NUMERIC_SET_ID_RE.test(setId)) {
      const targetUri = `prts://s${setId}`
      const currentParsed = parseCopilotUri(splitCopilotInputToArgs(taskInputs.copilot || '')[0] || '')
      if (!currentParsed || !currentParsed.isSet || currentParsed.id !== setId) {
        setTaskInputs(prev => ({ ...prev, copilot: targetUri }))
      }
      if (run.operationId === 'run_current_activity_copilots') {
        setActivityPrefillSetId(setId)
      }
      const loaded = await handlePreviewCopilotSetWithInput(targetUri, {
        ignorePreviewGuard: true,
        silent: true,
        runSelectedIndexes,
      })
      if (loaded) return
    }

    const synthesized = buildCopilotSetInfoFromRun(run, setId, results)
    if (synthesized) {
      setCopilotSetInfo(synthesized)
      setSelectedCopilotIndexes(new Set(runSelectedIndexes.length > 0 ? runSelectedIndexes : synthesized.copilots?.map((_, i) => i) ?? []))
    }
  })

  useEffect(() => {
    if (!currentRun || !isActiveRunState(currentRun.state) || !COPILOT_SET_OPERATION_IDS.has(currentRun.operationId)) {
      autoHydratedRunKeyRef.current = null
      return
    }
    if (!runSetId) return
    if (copilotSetInfo?.type === 'set' && copilotSetInfo.id === runSetId) return
    const key = `${currentRun.runId}:${runSetId}:${NUMERIC_SET_ID_RE.test(runSetId) ? 'num' : runTaskResults.length}`
    if (autoHydratedRunKeyRef.current === key) return
    if (!NUMERIC_SET_ID_RE.test(runSetId) && runTaskResults.length === 0) return
    autoHydratedRunKeyRef.current = key
    void hydrateActiveRunSet(currentRun, runSetId, runTaskResults)
  }, [copilotSetInfo?.id, copilotSetInfo?.type, currentRun, runSetId, runTaskResults])

  const applyCopilotUri = async (uri: string, opts: { ignorePreviewGuard?: boolean } = {}) => {
    const norm = normalizeCopilotInput(uri).trim()
    setTaskInputs(p => ({ ...p, copilot: norm }))
    setCopilotSearchResult(null); setCopilotSetInfo(null)
    await handlePreviewCopilotSetWithInput(norm, opts)
  }

  const applyPrefillCopilotUri = useEffectEvent((uri: string) => { void applyCopilotUri(uri, { ignorePreviewGuard: true }) })

  useEffect(() => {
    if (activeTab !== 'combat' || !configLoaded || !combatCopilotPrefill || handledCombatPrefillRef.current === combatCopilotPrefill) return
    handledCombatPrefillRef.current = combatCopilotPrefill
    setCombatCopilotPrefill(null)
    if (combatCopilotPrefill.fallback) {
      setActivityFallback(true); setActivityPrefillSetId(null); setCopilotSetInfo(null)
      setTaskInputs(c => ({ ...c, copilot: '' }))
      setStatusMessage('当前活动没有可用作业集，已准备逐关作业，请点击立即执行。', 'warning')
      return
    }
    setActivityFallback(false); setActivityPrefillSetId(combatCopilotPrefill.setId)
    applyPrefillCopilotUri(`prts://s${combatCopilotPrefill.setId}`)
  }, [activeTab, combatCopilotPrefill, configLoaded, setCombatCopilotPrefill, setStatusMessage])

  const handleSearchParadox = async () => {
    if (isSearchingParadox) return
    const q = paradoxSearchName.trim()
    if (!q) { setStatusMessage('请输入干员名字'); return }
    const reqId = ++paradoxSearchReqRef.current
    setIsSearchingParadox(true); setStatusMessage('正在搜索作业...')
    try {
      const res = await searchParadoxCopilot(q)
      if (paradoxSearchReqRef.current !== reqId) return
      const d: unknown = res.data || res
      if (res.success && isSearchResult(d) && d.copilots.length) {
        setParadoxSearchResult(d); setStatusMessage(`找到 ${d.copilots.length} 个作业`)
        if (d.recommended?.uri) setTaskInputs(c => ({ ...c, paradoxcopilot: d.recommended!.uri }))
      } else {
        setStatusMessage(res.message || (isRecord(d) && typeof d.error === 'string' ? d.error : '') || '未找到作业')
        setParadoxSearchResult(null)
      }
    } catch (e) { if (paradoxSearchReqRef.current === reqId) { setStatusMessage(`搜索失败: ${(e as Error).message}`); setParadoxSearchResult(null) } }
    finally { if (paradoxSearchReqRef.current === reqId) setIsSearchingParadox(false) }
  }

  const handleSearchCopilot = async (queryOverride?: string) => {
    if (isSearchingCopilot) return
    const q = (queryOverride ?? '').trim()
    if (!q) { setStatusMessage('请输入关卡名称'); return }
    const reqId = ++copilotSearchReqRef.current
    setIsSearchingCopilot(true); setStatusMessage('正在搜索作业...')
    try {
      const res = await searchCopilot(q)
      if (copilotSearchReqRef.current !== reqId) return
      const d: unknown = res.data || res
      if (res.success && isSearchResult(d) && d.copilots.length) {
        setCopilotSearchResult(d); setStatusMessage(`找到 ${d.copilots.length} 个作业，请选择要使用的作业`)
      } else {
        setStatusMessage(res.message || (isRecord(d) && typeof d.error === 'string' ? d.error : '') || '未找到作业')
        setCopilotSearchResult(null)
      }
    } catch (e) { if (copilotSearchReqRef.current === reqId) { setStatusMessage(`搜索失败: ${(e as Error).message}`); setCopilotSearchResult(null) } }
    finally { if (copilotSearchReqRef.current === reqId) setIsSearchingCopilot(false) }
  }

  const handleCopilotSubmit = () => {
    const v = taskInputs.copilot || ''
    if (!v.trim() || isLoadingSet || isSearchingCopilot) return
    if (isCopilotLinkInput(v)) void handlePreviewCopilotSetWithInput(v)
    else void handleSearchCopilot(v)
  }

  const renderActionButton = (task: CombatTask) => isRunning ? (
    <Button onClick={handleStopTask} disabled={isStopping} loading={isStopping} loadingText="正在终止" variant="danger" size="md" liquid icon={!isStopping ? <Square size={14} fill="currentColor" aria-hidden="true" /> : undefined} className="combat-task-run-button min-h-11 px-4 text-sm sm:px-5">终止执行</Button>
  ) : (
    <Button onClick={() => handleExecute(task)} disabled={!automationAvailable || waitingForNextCopilot} title={!automationAvailable ? unavailableMessage : waitingForNextCopilot ? '请先继续或取消当前作业集' : undefined} variant="primary" size="md" liquid icon={<Play size={15} fill="currentColor" aria-hidden="true" />} className="combat-task-run-button min-h-11 px-4 text-sm sm:px-5">立即执行</Button>
  )

  const renderCopilotSettingsPanel = (task: CombatTask) => {
    const options = ADVANCED_OPTIONS[task.id] || []
    const adv = advancedParams[task.id] || {}
    const byKey = new Map(options.map(o => [o.key, o]))
    const toggles = options.filter(o => o.type === 'checkbox')
    const loopDisplay = String(adv.loopTimes || '1').trim() || '1'

    const renderField = (opt: CombatAdvancedOption | undefined) => {
      if (!opt) return null
      const id = `combat-${task.id}-${opt.key}`
      return (
        <SpringItem key={opt.key} className="combat-field min-w-0">
          <label htmlFor={id} className="combat-field-label">{opt.label}</label>
          {opt.type === 'select' && opt.options ? (
            <Select id={id} name={`maa-${task.id}-${opt.key}`} value={(adv[opt.key] as string) || (opt.options[0]?.value || '')} onChange={v => handleAdvancedChange(task.id, opt.key, v)} options={opt.options} className="min-w-0" />
          ) : (
            <Input
              id={id} type={opt.type === 'number' ? 'number' : 'text'} name={`maa-${task.id}-${opt.key}`}
              autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
              value={(adv[opt.key] as string) || ''} onChange={v => handleAdvancedChange(task.id, opt.key, v)}
              placeholder={opt.placeholder} clearable={opt.type !== 'number'} clearLabel={`清空${opt.label}`} className="w-full min-w-0"
            />
          )}
        </SpringItem>
      )
    }

    const hintText = copilotSetExecutionMode === 'manual'
      ? '每关完成后暂停，进入下一关后手动继续'
      : showUnsupportedStageHint
        ? 'EX/特殊关卡无法自动进入，请先手动打开活动地图'
        : canAutoNavigateActivity
          ? `已匹配活动${activityNavigationMatch.context?.name ? `「${activityNavigationMatch.context.name}」` : ''}，将自动重启并进入关卡`
          : activityNavigationMatch.matched
            ? (activityNavigationMatch.context?.reason || '无自动导航资源，执行前请先手动进入活动地图')
            : '作业集模式下“自动决定”将启用自动编队'

    return (
      <SmoothPanel className="combat-settings-panel" surfaceClassName="combat-panel-surface">
        <div className="combat-panel-heading">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="combat-info-icon" aria-hidden="true"><Settings2 size={15} strokeWidth={1.9} /></span>
            <h5 className="combat-info-title">执行设置</h5>
          </div>
          <span className="combat-info-kind">{formatRaidLabel(adv.raid)} · {keepNumberWithUnit(`${loopDisplay} 次`)}</span>
        </div>
        <div className="combat-settings-body app-single-screen-scroll">
          <section className="combat-settings-group" aria-label="策略与编队">
            <div className="combat-settings-grid-3">
              <SpringItem className="combat-field min-w-0">
                <label htmlFor="combat-copilot-formation" className="combat-field-label">编队</label>
                <Select id="combat-copilot-formation" name="maa-copilot-formation" value={getFormationMode(task.id)} onChange={v => setAutoFormation({ ...autoFormation, [task.id]: v as FormationMode })} options={FORMATION_OPTIONS} className="min-w-0" />
              </SpringItem>
              <SpringItem className="combat-field min-w-0">
                <label htmlFor="combat-copilot-raid" className="combat-field-label">模式</label>
                <Select id="combat-copilot-raid" name="maa-copilot-raid" value={normalizeRaidValue(adv.raid)} onChange={v => handleAdvancedChange(task.id, 'raid', v)} options={RAID_OPTIONS} className="min-w-0" />
              </SpringItem>
              <SpringItem className="combat-field min-w-0">
                <label htmlFor="combat-copilot-set-mode" className="combat-field-label">作业集</label>
                <Select id="combat-copilot-set-mode" name="maa-copilot-set-mode" value={copilotSetExecutionMode} onChange={v => setCopilotSetExecutionMode(v as CopilotSetExecutionMode)} options={SET_MODE_OPTIONS} className="min-w-0" />
              </SpringItem>
              {renderField(byKey.get('loopTimes'))}
              {renderField(byKey.get('formationIndex'))}
              {renderField(byKey.get('supportUsage'))}
            </div>
            <div className="combat-settings-grid mt-2.5">
              {renderField(byKey.get('supportName'))}
              {renderField(byKey.get('userAdditional'))}
            </div>
            <p className="combat-settings-hint">{hintText}</p>
          </section>

          {toggles.length > 0 && (
            <section className="combat-settings-group" aria-label="运行开关">
              <div className="combat-toggle-grid">
                {toggles.map(opt => {
                  const id = `combat-${task.id}-${opt.key}`
                  const helper = TOGGLE_SHORT_HELPERS[opt.key] || opt.helper
                  return (
                    <SpringCard key={opt.key} className="combat-toggle-card">
                      <div className="min-w-0 flex-1">
                        <label htmlFor={id} className="block cursor-pointer text-xs font-medium text-primary">{opt.label}</label>
                        {helper && <p className="mt-0.5 truncate text-[11px] leading-4 text-tertiary" title={opt.helper || helper}>{helper}</p>}
                      </div>
                      <Switch id={id} label={opt.label} checked={Boolean(adv[opt.key])} onChange={v => handleAdvancedChange(task.id, opt.key, v)} compact />
                    </SpringCard>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      </SmoothPanel>
    )
  }

  const renderCopilotInfoPanel = () => {
    if (activeCombatMode !== 'copilot') return null
    const adv = advancedParams.copilot || {}
    const loopDisplay = String(adv.loopTimes || '1').trim() || '1'
    const isSet = copilotSetInfo?.type === 'set' && Boolean(copilotSetInfo.copilots?.length)
    const setList = isSet ? copilotSetInfo!.copilots! : []
    const curSetItem = isSet ? (setList[effectiveCurrentIndex] || setList[0]) : null
    const headerMeta = copilotSetInfo
      ? (copilotSetInfo.type === 'set' ? `${NUMERIC_SET_ID_RE.test(copilotSetInfo.id) ? `prts://s${copilotSetInfo.id}` : '当前活动组合'}${copilotSetInfo.note ? ` · ${copilotSetInfo.note}` : ''}` : `prts://${copilotSetInfo.id}`)
      : null

    return (
      <aside className="combat-info-column" aria-label="作业信息">
        <SmoothPanel className="combat-info-panel" surfaceClassName="combat-info-surface">
          <div className="combat-info-header">
            <span className="combat-info-icon" aria-hidden="true"><Info size={15} strokeWidth={1.9} /></span>
            <h5 className="combat-info-title">作业信息</h5>
            <span className={`combat-info-kind${copilotSetInfo?.type === 'set' ? ' is-set' : ''}`}>
              {copilotSetInfo ? (copilotSetInfo.type === 'set' ? '作业集' : '单个作业') : '等待预览'}
            </span>
            {copilotSetInfo && (
              <div className="ml-auto flex min-w-0 items-center gap-1.5">
                {headerMeta && <span className="combat-info-footer-meta hidden sm:inline font-mono">{headerMeta}</span>}
                {curSetItem && <Button variant="ghost" size="sm" className="shrink-0 text-xs" onClick={() => focusCopilotListItem(effectiveCurrentIndex)}>定位</Button>}
                <Button onClick={() => setCopilotSetInfo(null)} variant="ghost" size="sm" className="shrink-0 text-xs">清除预览</Button>
              </div>
            )}
          </div>

          <div className="combat-info-body app-single-screen-scroll">
            <SpringPanelTransition panelKey={copilotSetInfo ? `${copilotSetInfo.type}-${copilotSetInfo.id}` : 'idle'} className="min-w-0">
              {copilotSetInfo ? (isSet ? (() => {
                const completed = copilotSetResults.filter(r => r.success && selectedCopilotIndexes.has(r.index)).length
                const ops = splitOperatorNames(curSetItem?.operators)
                return (
                  <div className="combat-info-stack">
                    <div className="combat-info-summary-row">
                      <SpringReflow className="min-w-0">
                        <CopilotMetricGrid items={[
                          { label: '作业数', value: setList.length },
                          { label: '已选', value: `${selectedCopilotIndexes.size}/${setList.length}` },
                          { label: '已完成', value: completed, tone: completed > 0 ? 'success' : undefined },
                          { label: '当前关卡', value: curSetItem?.stage || (curSetItem ? `第 ${effectiveCurrentIndex + 1} 关` : '—') },
                        ]} />
                      </SpringReflow>
                      {curSetItem && (
                        <SpringReflow className="combat-info-next-inline">
                          <span className="combat-info-metric-label">{isRunning ? '当前作业' : '下一作业'}</span>
                          <div className="combat-info-next-inline-value">
                            <span className="truncate font-semibold text-primary">{curSetItem.name || `作业 #${curSetItem.id}`}</span>
                            <span className="combat-info-uri shrink-0 text-[11px] text-tertiary">prts://{curSetItem.id}</span>
                          </div>
                        </SpringReflow>
                      )}
                    </div>
                    <CopilotOperatorChips operators={ops} />
                  </div>
                )
              })() : (() => {
                const ops = splitOperatorNames(copilotSetInfo.operators)
                return (
                  <div className="combat-info-stack">
                    <div className="combat-info-copilot-name truncate" title={copilotSetInfo.name}>{copilotSetInfo.name}</div>
                    <CopilotMetricGrid items={[
                      { label: '关卡', value: copilotSetInfo.stage || '—' },
                      { label: '干员', value: ops.length },
                      { label: '作业编号', value: `#${copilotSetInfo.id}` },
                      { label: '状态', value: '已加载' },
                    ]} />
                    <CopilotOperatorChips operators={ops} />
                  </div>
                )
              })()) : (
                <div className="combat-info-idle-metrics">
                  {[
                    ['编队策略', formatFormationLabel(getFormationMode('copilot'))],
                    ['作战模式', formatRaidLabel(adv.raid)],
                    ['循环次数', keepNumberWithUnit(`${loopDisplay} 次`)],
                    ['助战策略', formatSupportUsageLabel(adv.supportUsage)],
                  ].map(([k, v]) => (
                    <SpringCard key={k} className="combat-overview-tile">
                      <span className="combat-info-metric-label">{k}</span>
                      <span className="combat-info-metric-value">{v}</span>
                    </SpringCard>
                  ))}
                </div>
              )}
            </SpringPanelTransition>
          </div>
        </SmoothPanel>
      </aside>
    )
  }

  const renderCopilotPanel = () => {
    const task = COMBAT_TASKS[0]!
    const hasSet = copilotSetInfo?.type === 'set' && Boolean(copilotSetInfo.copilots?.length)
    const setList = hasSet ? copilotSetInfo!.copilots! : []
    const total = setList.length
    const hasLiveRunResults = runBelongsToSet && runResultByItem.size > 0
    const completedCount = hasLiveRunResults
      ? setList.filter((_, i) => {
        const agg = runResultByItem.get(i)
        if (agg) return agg.status === 'success' || agg.status === 'skipped'
        return !selectedCopilotIndexes.has(i)
      }).length
      : total - selectedCopilotIndexes.size
    const failedCount = hasLiveRunResults
      ? setList.filter((_, i) => runResultByItem.get(i)?.status === 'failed').length
      : copilotSetResults.filter(r => !r.success).length
    const pendingCount = hasLiveRunResults
      ? Math.max(total - completedCount - failedCount, 0)
      : selectedCopilotIndexes.size
    const nextIndex = hasSet ? setList.findIndex((_, i) => selectedCopilotIndexes.has(i)) : -1
    const isLink = isCopilotLinkInput(taskInputs.copilot || '')
    const curCopilot = setList[effectiveCurrentIndex] ?? null

    return (
      <div className="combat-mode-shell-body">
        <div className="combat-mode-frame">
          <Card smoothCorners padding="none" className="combat-task-card combat-command-card">
            <div className="combat-task-heading combat-command-bar flex flex-col gap-3 lg:flex-row lg:items-center">
              <div className="flex min-w-0 shrink-0 items-center gap-3">
                <div className="combat-task-icon">{task.icon}</div>
                <TruncatedText as="h4" tooltip={task.name} className="min-w-0 text-base font-semibold text-primary">{task.name}</TruncatedText>
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <label htmlFor="combat-copilot-uri" className="sr-only">作业链接、本地路径或关卡名</label>
                <Input
                  ref={copilotSearchInputRef} id="combat-copilot-uri" type="text" name="maa-copilot-uri"
                  autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} inputMode="text"
                  placeholder="输入作业链接，或输入关卡名搜索" clearLabel="清空作业链接或关卡名"
                  value={taskInputs.copilot || ''} onChange={v => handleInputChange('copilot', v)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); handleCopilotSubmit() } }}
                  className="min-w-0 flex-1" inputClassName="font-mono"
                />
                <Button
                  onClick={handleCopilotSubmit}
                  disabled={isLoadingSet || isSearchingCopilot || !taskInputs.copilot?.trim()}
                  loading={isLink ? isLoadingSet : isSearchingCopilot}
                  loadingText={isLink ? '预览中' : '搜索中'}
                  variant="secondary" size="md" className="shrink-0 px-3.5"
                  aria-label={isLink ? '预览作业' : '搜索关卡作业'}
                  icon={isLink ? <Eye className="w-4 h-4" aria-hidden="true" /> : <Search className="h-4 w-4" strokeWidth={2} />}
                >
                  {isLink ? '预览' : '搜索'}
                </Button>
              </div>
              {renderActionButton(task)}
            </div>
            <SpringPresence show={activityFallback} preset="collapse" spring="collapse" presenceKey="combat-activity-fallback" className="shrink-0">
              <div role="status" className="status-warning mx-4 mb-3 flex min-h-11 items-center rounded-lg px-3 py-2 text-sm leading-5">
                当前活动没有匹配的作业集，点击“立即执行”将按活动关卡逐关运行。
              </div>
            </SpringPresence>
          </Card>

          <SpringLayoutGroup id="combat-copilot-panels">
            <div className="combat-mode-panels">
              <SpringReflow className="combat-rail-column">
                <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                  <div className="combat-panel-heading">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="combat-info-icon" aria-hidden="true"><List size={15} strokeWidth={1.9} /></span>
                      <div className="min-w-0">
                        <h5 className="combat-info-title">{copilotSearchResult?.copilots ? '搜索结果' : '作业列表'}</h5>
                        {hasSet && !copilotSearchResult?.copilots && (
                          <p className="combat-panel-subtitle truncate">
                            {copilotSetResults.length ? keepNumberWithUnit(`本次已执行 ${copilotSetResults.length} 个`) : keepNumberWithUnit(`共 ${total} 个作业`)}
                            {' · '}{nextIndex >= 0 ? keepNumberWithUnit(`下次第 ${nextIndex + 1} 关`) : '已完成'}
                          </p>
                        )}
                      </div>
                    </div>
                    {copilotSearchResult?.copilots ? (
                      <Button variant="ghost" size="sm" className="shrink-0 text-xs" onClick={() => setCopilotSearchResult(null)}>关闭</Button>
                    ) : hasSet ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button type="button" onClick={() => setResetProgressDialogOpen(true)} disabled={isRunning || isResettingProgress} className="combat-list-action-btn min-w-[3.75rem] justify-center text-xs text-secondary transition-colors hover:text-[var(--app-accent)] disabled:cursor-not-allowed disabled:opacity-50">
                          {isResettingProgress ? '重置中' : '重置进度'}
                        </button>
                        <span className="h-3 w-px bg-[var(--app-border)]" />
                        <button type="button" disabled={isRunning} onClick={() => applySelectedCopilotIndexes(selectedCopilotIndexes.size === total ? new Set() : new Set(setList.map((_, i) => i)), copilotSetInfo!.id)} className="combat-list-action-btn text-xs brand-text transition-colors hover:underline disabled:cursor-not-allowed disabled:opacity-50">
                          {selectedCopilotIndexes.size === total ? '清空待执行' : '全选待执行'}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="combat-job-list-section flex min-h-0 flex-1 flex-col">
                    <SpringPanelTransition
                      panelKey={copilotSearchResult?.copilots ? 'search' : hasSet ? `set-${copilotSetInfo!.id}` : copilotSetInfo?.type === 'single' ? `single-${copilotSetInfo.id}` : 'empty'}
                      className="flex min-h-0 flex-1 flex-col"
                    >
                      {copilotSearchResult?.copilots ? (
                        <div className="flex min-h-0 flex-1 flex-col">
                          <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                            <h6 id="combat-copilot-search-heading" className="text-xs font-semibold text-secondary">搜索结果</h6>
                            <span id="combat-copilot-search-count" className="shrink-0 whitespace-nowrap text-xs tabular-nums text-tertiary">{copilotSearchResult.copilots.length} 个作业</span>
                          </div>
                          <p id="combat-copilot-search-hint" className="sr-only">选择结果后将预览作业</p>
                          <div className="combat-search-results-shell flex min-h-0 flex-1 flex-col">
                            <div className="combat-search-results-scroll min-h-0 flex-1" role="group" aria-labelledby="combat-copilot-search-heading" aria-describedby="combat-copilot-search-count combat-copilot-search-hint">
                              {copilotSearchResult.copilots.map((c, idx) => {
                                const isRec = copilotSearchResult.recommended ? c.uri === copilotSearchResult.recommended.uri : idx === 0
                                const diffBadge = formatDifficultyBadge(c.difficultyMode)
                                return (
                                  <button
                                    key={c.id} type="button"
                                    onClick={e => { setCopilotSearchResult(null); void applyCopilotUri(c.uri); if (e.detail === 0) copilotSearchInputRef.current?.focus({ preventScroll: true }) }}
                                    className="group flex w-full shrink-0 items-start gap-2.5 rounded-[var(--app-radius-md)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--app-surface-muted)] active:bg-[var(--app-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] motion-reduce:transition-none"
                                  >
                                    <span className="flex min-w-0 flex-1 flex-col">
                                      <span className="break-words text-sm font-semibold leading-5 text-primary">{c.title?.trim() || c.uri}</span>
                                      <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                        <span className="break-all font-mono text-[11px] leading-4 text-tertiary">{c.uri}</span>
                                        {diffBadge && <span className={`whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-4 ${diffBadge.className}`}>{diffBadge.label}</span>}
                                        {isRec && <span className="whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-4 brand-chip">推荐</span>}
                                      </span>
                                    </span>
                                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-tertiary transition-colors group-hover:text-secondary motion-reduce:transition-none" aria-hidden="true" />
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      ) : hasSet ? (
                        <>
                          <div className="mb-3 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                                <span className="rounded-full px-2.5 py-0.5 font-semibold brand-chip">待 {pendingCount}</span>
                                <span className="rounded-full px-2.5 py-0.5 font-medium surface-soft text-secondary">完成 {completedCount}</span>
                                {failedCount > 0 && <span className="rounded-full px-2.5 py-0.5 font-semibold status-danger">失败 {failedCount}</span>}
                              </div>
                              <span className="min-w-[3.5ch] text-right font-semibold tabular-nums text-tertiary">{total ? Math.round((completedCount / total) * 100) : 0}%</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--app-surface-muted)]">
                              <div className="h-full rounded-full bg-[var(--app-accent)] transition-all duration-300" style={{ width: `${total ? (completedCount / total) * 100 : 0}%` }} />
                            </div>
                          </div>

                          <CombatExecutionProgress run={runBelongsToSet ? currentRun : null} visible={runBelongsToSet} />

                          <SpringPresence show={Boolean(waitingForNextCopilot && curCopilot)} preset="collapse" spring="collapse" presenceKey="combat-waiting-next" className="shrink-0">
                            {curCopilot && (
                              <div className="mb-2.5 rounded-xl border border-[var(--app-accent)] bg-[var(--app-accent-soft)] p-3">
                                <div className="mb-1.5 flex items-center justify-between">
                                  <div className="flex items-center space-x-2">
                                    <span className="rounded-full px-2 py-0.5 text-xs font-medium brand-chip">下一关</span>
                                    <span className="text-xs tabular-nums brand-text">第 {effectiveCurrentIndex + 1} / {total} 关</span>
                                  </div>
                                  <span className="font-mono text-xs brand-text">prts://{curCopilot.id}</span>
                                </div>
                                <p className="text-sm font-medium text-primary">{curCopilot.name || `作业 #${curCopilot.id}`}</p>
                                <div className="mt-2.5 border-t border-[var(--app-border)] pt-2.5">
                                  <p className="mb-2 text-xs brand-text">请在游戏中进入下一关界面后点击继续</p>
                                  <div className="flex space-x-2">
                                    <Button onClick={handleStartNextCopilot} disabled={!automationAvailable} title={!automationAvailable ? unavailableMessage : undefined} variant="primary" size="md" liquid fullWidth>开始下一关</Button>
                                    <Button onClick={handleCancelCopilotSet} variant="secondary" size="md">取消</Button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </SpringPresence>

                          <div ref={copilotListRef} className="combat-job-list-scroll app-scroll-stable app-single-screen-scroll min-h-0 flex-1 divide-y divide-[var(--app-border)] overflow-hidden overflow-y-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-solid)]">
                            {setList.map((copilot, idx) => {
                              const runEntry = runResultByItem.get(idx)
                              const isSelected = selectedCopilotIndexes.has(idx)
                              const isPastCurrent = !runEntry && isRunning && copilotSetExecutionMode !== 'manual' && isSelected && effectiveCurrentIndex > idx
                              const completedModes: CopilotExecutionMode[] = [...new Set([...(copilot.completedModes ?? []), ...(runEntry?.completedModes ?? [])])]
                              const vis = resolveRowVisuals(
                                runEntry,
                                copilotSetResults.find(r => r.index === idx),
                                isSelected,
                                isRunning,
                                effectiveCurrentIndex === idx,
                                isPastCurrent,
                                effectiveCurrentIndex === idx ? runCurrentMode : null,
                                completedModes.length > 0,
                              )
                              const title = copilot.name?.trim() || copilot.stage?.trim() || `作业 #${copilot.id}`
                              const stage = copilot.stage?.trim() && copilot.stage.trim() !== title ? copilot.stage.trim() : null
                              const diffBadge = !copilot.presetFormation ? formatDifficultyBadge(copilot.difficultyMode) : null
                              const completedSummary = completedModes.includes('normal') && completedModes.includes('raid')
                                ? '普/突完成'
                                : completedModes.includes('raid')
                                  ? '突袭完成'
                                  : completedModes.includes('normal')
                                    ? '普通完成'
                                    : null
                              return (
                                <div key={`${copilot.id}-${idx}`} data-copilot-index={idx} data-copilot-item-index={idx} className={`combat-job-row flex items-center justify-between gap-2.5 px-2.5 text-xs transition-colors ${vis.rowBg}`}>
                                  <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <button
                                      type="button" disabled={isRunning} aria-pressed={isSelected}
                                      aria-label={`${isSelected ? '取消选择' : '选择'}第 ${idx + 1} 个作业`}
                                      onClick={() => { const s = new Set(selectedCopilotIndexes); if (s.has(idx)) s.delete(idx); else s.add(idx); applySelectedCopilotIndexes(s, copilotSetInfo!.id) }}
                                      className={`combat-job-check flex shrink-0 items-center justify-center rounded-lg transition-colors ${isRunning ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-[var(--app-accent-soft)]'}`}
                                    >
                                      <span className={`flex h-4 w-4 items-center justify-center rounded-md border transition-colors ${isSelected ? 'border-[var(--app-accent)] bg-[var(--app-accent)] text-white' : 'border-[var(--app-border-strong)] bg-[var(--app-surface-solid)]'}`}>
                                        {isSelected && <Check className="h-3 w-3" aria-hidden="true" />}
                                      </span>
                                    </button>
                                    <div className="flex min-w-0 flex-1 flex-col justify-center">
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        {stage && <span className="shrink-0 rounded-md bg-[var(--app-surface-muted)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-secondary">{stage}</span>}
                                        <TruncatedText as="span" className={`text-[13px] font-semibold leading-tight tracking-tight ${vis.isDone ? 'text-secondary' : 'text-primary'}`} triggerClassName="min-w-0 flex-1" tooltip={title}>{title}</TruncatedText>
                                        {copilot.presetFormation && <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold brand-chip">预设编队</span>}
                                      </div>
                                      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-4 tabular-nums text-tertiary">
                                        <span className="shrink-0 font-mono">prts://{copilot.id}</span>
                                        {diffBadge && (
                                          <span className="shrink-0 text-tertiary" title={diffBadge.label}>· {diffBadge.shortLabel}</span>
                                        )}
                                        {completedSummary && (
                                          <span className="truncate font-medium text-[var(--app-success-text)]">· {completedSummary}</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center pr-0.5">
                                    <StatusMark
                                      status={vis.markStatus} strike={false}
                                      label={vis.label}
                                      size={14} fontSize={12} strokeWidth={2}
                                      color={vis.color} doneColor={vis.doneColor} errorColor="var(--app-danger)" className="shrink-0 whitespace-nowrap"
                                    />
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </>
                      ) : copilotSetInfo?.type === 'single' ? (
                        <div className="app-single-screen-scroll flex flex-1 flex-col gap-4 py-1">
                          <div>
                            <CombatExecutionProgress run={runBelongsToSingle ? currentRun : null} visible={runBelongsToSingle} />
                            <SingleCopilotSummary info={copilotSetInfo} />
                          </div>
                        </div>
                      ) : (
                        <div className="combat-empty-guide flex flex-1 flex-col justify-between gap-4 py-2">
                          <EmptyState compact className="combat-job-empty flex-1" icon={<FileText size={24} strokeWidth={1.7} />} title="等待作业" />
                          <div className="combat-format-list" aria-label="支持的输入方式">
                            {EMPTY_FORMAT_ROWS.map(r => (
                              <div key={r.title} className="combat-format-row">
                                <span className="combat-format-title">{r.title}</span>
                                <span className={`combat-format-desc${r.mono ? ' font-mono' : ''}`}>{r.desc}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </SpringPanelTransition>
                  </div>
                </SmoothPanel>
              </SpringReflow>
              <SpringReflow className="combat-workspace-column">
                {renderCopilotInfoPanel()}
                {renderCopilotSettingsPanel(task)}
              </SpringReflow>
            </div>
          </SpringLayoutGroup>
        </div>
      </div>
    )
  }

  const renderSpecialPanel = (mode: CombatMode) => {
    const task = COMBAT_TASKS.find(t => t.id === mode && t.id !== 'copilot')
    if (!task) return null
    const uris = splitCopilotInputToArgs(taskInputs[task.id] || '')
    const isParadox = task.id === 'paradoxcopilot'
    const isSss = task.id === 'ssscopilot'
    const recParadox = paradoxSearchResult?.copilots?.[0]
    const sssLoopOpt = isSss ? ADVANCED_OPTIONS.ssscopilot?.[0] : undefined
    const sssLoopVal = String(advancedParams.ssscopilot?.loopTimes || '1').trim() || '1'
    const sssState = !uris.length ? { label: '待填写', cls: '' } : uris.length === 1 ? { label: '已就绪', cls: ' is-success' } : { label: '超出上限', cls: ' is-danger' }

    return (
      <div className="combat-mode-shell-body">
        <div className="combat-mode-frame">
          <Card smoothCorners padding="none" className="combat-task-card combat-command-card">
            <div className="combat-task-heading combat-command-bar flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 shrink-0 items-center gap-3">
                <div className="combat-task-icon">{task.icon}</div>
                <TruncatedText as="h4" tooltip={task.name} className="min-w-0 text-base font-semibold text-primary">{task.name}</TruncatedText>
              </div>
              {isParadox && (
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <label htmlFor="combat-paradox-operator" className="sr-only">搜索悖论模拟干员</label>
                  <Input
                    id="combat-paradox-operator" type="text" name="maa-paradox-operator"
                    autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                    placeholder="输入干员名搜索（如古米、能天使）" clearLabel="清空干员搜索"
                    value={paradoxSearchName} onChange={v => { paradoxSearchReqRef.current += 1; setIsSearchingParadox(false); setParadoxSearchName(v) }}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !isSearchingParadox && paradoxSearchName.trim()) { e.preventDefault(); void handleSearchParadox() } }}
                    className="min-w-0 flex-1"
                  />
                  <Button onClick={handleSearchParadox} disabled={isSearchingParadox || !paradoxSearchName.trim()} loading={isSearchingParadox} loadingText="搜索中" variant="secondary" size="md" className="shrink-0 px-3.5" icon={<Search className="h-4 w-4" strokeWidth={2} />}>
                    搜索
                  </Button>
                </div>
              )}
              {renderActionButton(task)}
            </div>
          </Card>

          <SpringLayoutGroup id={`combat-${mode}-panels`}>
            <div className="combat-mode-panels">
              <SpringReflow className="combat-rail-column">
                {isParadox ? (
                  <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                    <div className="combat-panel-heading">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="combat-info-icon" aria-hidden="true"><Search size={15} strokeWidth={1.9} /></span>
                        <h5 className="combat-info-title">干员搜索结果</h5>
                      </div>
                      <span className="combat-info-kind">{paradoxSearchResult?.copilots ? keepNumberWithUnit(`${paradoxSearchResult.copilots.length} 个`) : task.command}</span>
                    </div>
                    <div className="combat-settings-body app-single-screen-scroll flex flex-1 flex-col">
                      <SpringPanelTransition panelKey={paradoxSearchResult?.copilots ? `paradox-${paradoxSearchResult.operator}` : 'paradox-empty'} className="flex min-h-0 flex-1 flex-col">
                        {paradoxSearchResult?.copilots ? (
                          <div className="flex min-h-0 flex-1 flex-col gap-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium brand-text">{paradoxSearchResult.operator}</span>
                              <span className="text-tertiary">{paradoxSearchResult.copilots.length} 个作业</span>
                            </div>
                            <div className="divide-y divide-[var(--app-border)] overflow-hidden rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-solid)]">
                              {paradoxSearchResult.copilots.slice(0, 14).map((c, idx) => (
                                <button
                                  key={c.id} type="button" onClick={() => setTaskInputs({ ...taskInputs, paradoxcopilot: c.uri })}
                                  className="min-h-11 w-full px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--app-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
                                >
                                  <div className="flex min-w-0 items-center justify-between gap-2">
                                    <span className="truncate font-mono brand-text">{c.uri}</span>
                                    {idx === 0 && <span className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium brand-chip">推荐</span>}
                                  </div>
                                  <div className="mt-1 flex items-center space-x-2 text-secondary">
                                    <span>浏览 {c.views.toLocaleString()}</span><span>/</span>
                                    <div className="flex items-center">
                                      {Array.from({ length: Math.min(5, Math.max(1, Math.ceil(c.hotScore))) }, (_, i) => <StarFilled key={i} className="h-3 w-3 brand-text" aria-hidden="true" />)}
                                    </div>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : <EmptyState compact className="flex-1" icon={<Search size={22} strokeWidth={1.7} />} title="搜索干员作业" />}
                      </SpringPanelTransition>
                    </div>
                    <div className="combat-panel-footer-meta">
                      <span className="text-tertiary">命令 <span className="font-mono brand-text">{task.command}</span></span>
                      <span className="truncate text-secondary">{recParadox ? `推荐 ${recParadox.uri}` : `输入 ${uris.length ? `${uris.length} 项` : '待填写'}`}</span>
                    </div>
                  </SmoothPanel>
                ) : (
                  <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                    <div className="combat-panel-heading">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="combat-info-icon" aria-hidden="true"><Info size={15} strokeWidth={1.9} /></span>
                        <h5 className="combat-info-title">执行概览</h5>
                      </div>
                      <span className="combat-info-kind font-mono">{task.command}</span>
                    </div>
                    <div className="combat-settings-body app-single-screen-scroll">
                      <div className="combat-overview-grid">
                        <SpringCard className="combat-overview-tile"><span className="combat-info-metric-label">作业数量</span><span className={`combat-info-metric-value${uris.length > 1 ? ' is-danger' : ''}`}>{uris.length} / 1</span></SpringCard>
                        <SpringCard className="combat-overview-tile"><span className="combat-info-metric-label">循环次数</span><span className="combat-info-metric-value">{keepNumberWithUnit(`${sssLoopVal} 次`)}</span></SpringCard>
                        <SpringCard className="combat-overview-tile"><span className="combat-info-metric-label">当前状态</span><span className={`combat-info-metric-value${sssState.cls}`}>{sssState.label}</span></SpringCard>
                        <SpringCard className="combat-overview-tile"><span className="combat-info-metric-label">执行命令</span><span className="combat-info-metric-value font-mono">{task.command}</span></SpringCard>
                      </div>
                    </div>
                  </SmoothPanel>
                )}
              </SpringReflow>

              <SpringReflow className="combat-workspace-column">
                <SmoothPanel className="combat-settings-panel" surfaceClassName="combat-panel-surface">
                  <div className="combat-panel-heading">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="combat-info-icon" aria-hidden="true"><FileText size={15} strokeWidth={1.9} /></span>
                      <h5 className="combat-info-title">作业输入</h5>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="ghost" size="sm" disabled={uris.length === 0} onClick={() => handleInputChange(task.id, '')} className="text-xs">清空</Button>
                      <span className={`min-w-[4.5rem] shrink-0 rounded-md px-2 py-0.5 text-center text-[11px] tabular-nums ${isSss && uris.length > 1 ? 'status-danger' : 'brand-chip'}`}>
                        {isSss ? `${uris.length}/1 URI` : `${uris.length} 个 URI`}
                      </span>
                    </div>
                  </div>

                  <div className="combat-special-body flex min-h-0 flex-1 flex-col">
                    <div className={`combat-special-editor flex flex-col ${isSss ? 'min-h-0 flex-1' : 'shrink-0'}`}>
                      <label htmlFor={`combat-${task.id}-uris`} className="sr-only">{task.name}作业链接或本地路径</label>
                      <textarea
                        id={`combat-${task.id}-uris`} name={`maa-${task.id}-uris`}
                        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                        placeholder={isSss ? `${task.placeholder}\n一次只支持一个 SSS 作业 URI` : `${task.placeholder}\n支持多行，每行一个作业 URI`}
                        value={taskInputs[task.id] || ''} onChange={e => handleInputChange(task.id, e.target.value)}
                        rows={isSss ? 6 : 4}
                        className={`app-native-control app-scroll-stable w-full resize-none rounded-lg px-4 py-3 font-mono text-sm font-medium text-primary control-surface focus-visible:outline-none ${isSss ? 'min-h-36 flex-1' : ''}`}
                      />
                      <SpringPresence show={isSss && uris.length > 1} preset="collapse" spring="collapse" presenceKey="combat-sss-limit" className="shrink-0">
                        <div className="mt-2.5 rounded-lg border border-transparent px-3 py-2 text-xs status-danger">保全派驻当前只会执行一个 SSS 作业 URI。</div>
                      </SpringPresence>
                    </div>

                    {isSss && sssLoopOpt && (
                      <div className="combat-special-footer-bar">
                        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_10rem] sm:items-center">
                          <label htmlFor={`combat-${task.id}-${sssLoopOpt.key}`} className="block min-w-0 text-sm font-medium text-primary">{sssLoopOpt.label}</label>
                          <Input
                            id={`combat-${task.id}-${sssLoopOpt.key}`} type="number" name={`maa-${task.id}-${sssLoopOpt.key}`}
                            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                            value={(advancedParams[task.id]?.loopTimes as string) || ''} onChange={v => handleAdvancedChange(task.id, 'loopTimes', v)}
                            placeholder={sssLoopOpt.placeholder} clearable={false} className="w-full min-w-0"
                          />
                        </div>
                      </div>
                    )}

                    {isParadox && (
                      <div className="combat-paradox-queue flex min-h-0 flex-1 flex-col">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <h5 className="flex items-center gap-2 text-sm font-semibold text-primary"><List className="h-4 w-4 brand-text" aria-hidden="true" /><span>已识别队列</span></h5>
                          <span className="text-xs tabular-nums text-tertiary">{keepNumberWithUnit(`${uris.length} 项`)}</span>
                        </div>
                        <SpringPanelTransition panelKey={uris.length ? 'paradox-queue' : 'paradox-queue-empty'} className="flex min-h-0 flex-1 flex-col">
                          {uris.length ? (
                            <div className="app-scroll-stable app-single-screen-scroll min-h-0 flex-1 divide-y divide-[var(--app-border)] overflow-y-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-solid)]">
                              {uris.map((uri, idx) => (
                                <div key={`${uri}-${idx}`} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <span className="inline-block min-w-[3ch] shrink-0 font-mono tabular-nums text-tertiary">#{idx + 1}</span>
                                    <span className="truncate font-mono text-primary" title={uri}>{uri}</span>
                                  </div>
                                  <IconButton icon={<X className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => handleInputChange(task.id, uris.filter((_, i) => i !== idx).join('\n'))} variant="ghost" size="sm" title="移除此作业" aria-label={`移除第 ${idx + 1} 个作业`} />
                                </div>
                              ))}
                            </div>
                          ) : <EmptyState compact className="flex-1" icon={<Puzzle size={22} strokeWidth={1.7} />} title="等待作业输入" />}
                        </SpringPanelTransition>
                      </div>
                    )}
                  </div>
                </SmoothPanel>
              </SpringReflow>
            </div>
          </SpringLayoutGroup>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="app-page combat-page ios-workspace-page" data-workbench-tasks {...combatTrack.handlers}>
        <div className="app-stack-section">
          <PageHeader title="自动战斗" mobileLayout="inline" actions={<FloatingStatusIndicator />} />

          <SpringPresence show={Boolean(configSyncError)} preset="collapse" spring="collapse" presenceKey="combat-config-sync-error" className="shrink-0">
            <div role="alert" className="status-warning flex min-h-11 flex-wrap items-center justify-between gap-4 rounded-lg px-3 py-2 text-sm leading-5">
              <span className="min-w-0 flex-1">{configSyncError}</span>
              <Button type="button" variant="ghost" size="sm" loading={isRetryingConfigSave} loadingText="同步中" onClick={() => void handleRetryConfigSave()} className="min-h-11 shrink-0">重新同步</Button>
            </div>
          </SpringPresence>

          <div className="combat-mode-shell" data-theme={theme === 'system' ? undefined : theme}>
            <GlassSegmented
              options={COMBAT_MODE_OPTIONS.map(({ title, icon }) => ({ label: title, icon }))}
              value={activeCombatModeIndex}
              onChange={i => { if (!combatTrack.isAnimating() && COMBAT_MODE_OPTIONS[i]) setActiveCombatMode(COMBAT_MODE_OPTIONS[i].id) }}
              aria-label="作业类型" className="combat-mode-segmented"
            />
          </div>

          <div className="combat-workspace-layout" data-combat-mode={activeCombatMode}>
            <div className="combat-workspace-main">
              <SwipeModePager track={combatTrack} index={activeCombatModeIndex} className="combat-mode-pager">
                {COMBAT_MODE_OPTIONS.map(o => (
                  <div key={o.id} className="combat-mode-slide-body">{o.id === 'copilot' ? renderCopilotPanel() : renderSpecialPanel(o.id)}</div>
                ))}
              </SwipeModePager>
            </div>
          </div>
        </div>
      </div>
      <ConfirmDialog isOpen={resetProgressDialogOpen} onClose={() => setResetProgressDialogOpen(false)} onConfirm={resetCopilotSetProgress} title="重置作业集进度？" message="已记录的通关进度会被清除，下次将从第一关重新开始。" confirmText="确认重置" variant="danger" />
    </>
  )
}
