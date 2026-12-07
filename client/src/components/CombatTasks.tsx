import { useState, useEffect, useEffectEvent, useRef, useCallback, type ReactNode } from 'react'
import '../styles/pages/combat.css'
import { maaApi, searchCopilot, searchParadoxCopilot, type ManualCopilotSetResult, type ScheduleExecutionResultData } from '../services/api'
import { GlassSegmented } from '@/components/glass'
import { Check, ChevronRight, Eye, FileText, Info, List, Play, Puzzle, Search, Settings2, ShieldCheck, Square, StarFilled, X } from '@/icons'
import Icons from './Icons'
import { PageHeader, Button, IconButton, Input, Card, EmptyState, SmoothPanel, TruncatedText, SwipeModePager, Select, Switch } from './common'
import { ConfirmDialog } from './common/Modal'
import StatusMark from './common/StatusMark'
import { keepNumberWithUnit } from '../utils/typography'
import { useStatusStore } from '@/state'
import { useRunStore } from '@/state'
import type { RunTaskResult } from '../types/run'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import CombatExecutionProgress from './CombatExecutionProgress'
import { useCopilotItemFollow } from '../hooks/useCopilotItemFollow'
import { waitForTaskIdle } from '../utils/taskStatus'
import type {
  CombatTask,
  CombatAdvancedOption,
  CombatTaskInputs,
  CombatAdvancedParams,
  AutoFormationConfig,
  FormationMode,
  CopilotSetInfo,
  CopilotSearchResult,
  ParadoxSearchResult,
  CopilotSetItem
} from '@/types/components'
import { useAutomationAvailability } from '../hooks/useBackendStatusMonitor'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import { useTaskRestoreMonitor } from '../hooks/useTaskRestoreMonitor'
import { useOwnedRunActive } from '../hooks/useOwnedRun'
import { createConfigSyncGate } from '../utils/configSync'
import { useUIStore, type CombatCopilotPrefill } from '@/state'

type CopilotSetExecutionMode = 'manual' | 'cli'


interface CopilotContent {
  stage_name?: string
  doc?: { title?: string }
  opers?: Array<{ name?: string }>
  groups?: Array<{ name?: string }>
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
)

const isCopilotContent = (value: unknown): value is CopilotContent => isRecord(value)

const isCopilotSearchResult = (value: unknown): value is CopilotSearchResult => (
  isRecord(value) && Array.isArray(value.copilots)
)

const isParadoxSearchResult = (value: unknown): value is ParadoxSearchResult => (
  isRecord(value) && Array.isArray(value.copilots)
)

const normalizeCopilotSetExecutionMode = (value: unknown): CopilotSetExecutionMode | null => {
  if (value === 'manual' || value === 'cli') return value
  // 旧版本保存的 app（顺序执行）已移除，统一迁移到连续执行。
  if (value === 'app') return 'cli'
  return null
}

type CopilotUriInfo = { id: string; isSet: boolean }

// 当前规范作业集写法是 prts://s<id>；maa://<id>s、prts://<id>s 等旧写法仅做输入兼容。
const parseCopilotUri = (value: string): CopilotUriInfo | null => {
  const trimmed = value.trim()
  const canonicalSet = trimmed.match(/^prts:\/\/s(\d+)$/i)
  if (canonicalSet) return { id: canonicalSet[1]!, isSet: true }
  const canonicalSingle = trimmed.match(/^prts:\/\/(\d+)$/i)
  if (canonicalSingle) return { id: canonicalSingle[1]!, isSet: false }
  const legacySuffix = trimmed.match(/^(?:prts|maa):\/\/(\d+)s$/i)
  if (legacySuffix) return { id: legacySuffix[1]!, isSet: true }
  const legacyMaaPrefix = trimmed.match(/^maa:\/\/s(\d+)$/i)
  if (legacyMaaPrefix) return { id: legacyMaaPrefix[1]!, isSet: true }
  const legacySingle = trimmed.match(/^maa:\/\/(\d+)$/i)
  if (legacySingle) return { id: legacySingle[1]!, isSet: false }
  return null
}

const formatCopilotUri = ({ id, isSet }: CopilotUriInfo): string =>
  isSet ? `prts://s${id}` : `prts://${id}`
type CopilotSetSelections = Record<string, number[]>
type ActivityNavigationContext = {
  setId: string
  state: string
  code: string | null
  name: string | null
  stages: string[]
  specialStages: boolean
  reason: string | null
}
type ActivityNavigationMatch = {
  matched: boolean
  ready: boolean
  autoNavigable: boolean
  context: ActivityNavigationContext | null
}
// MAA's activity resource only provides home navigation for two-segment stage
// codes. EX/S/MO/TR stages live in a separate chapter and must be entered
// manually before the copilot starts.
const AUTO_NAVIGABLE_ACTIVITY_STAGE = /^[A-Z0-9]+-\d+$/i
type CombatMode = 'copilot' | 'ssscopilot' | 'paradoxcopilot'

const combatModeOptions = [
  { id: 'copilot' as const, title: '普通作业', icon: <FileText className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> },
  { id: 'ssscopilot' as const, title: '保全派驻', icon: <ShieldCheck className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> },
  { id: 'paradoxcopilot' as const, title: '悖论模拟', icon: <Puzzle className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> },
] as const

type CombatUserConfig = {
  taskInputs: CombatTaskInputs
  advancedParams: CombatAdvancedParams
  autoFormation: AutoFormationConfig
  copilotSetExecutionMode: CopilotSetExecutionMode
  copilotSetSelections: CopilotSetSelections
}

const COMBAT_CONFIG_SYNC_PENDING_KEY = 'combatConfigSyncPending'
const configSync = createConfigSyncGate()

function SingleCopilotSummary({
  info,
  compact = false,
}: {
  info: Pick<CopilotSetInfo, 'id' | 'name' | 'stage' | 'operators'>
  compact?: boolean
}) {
  const operators = (info.operators || '')
    .split('、')
    .map(operator => operator.trim())
    .filter(Boolean)

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-surface-muted)] px-2.5 py-1 text-[11px] font-semibold text-secondary">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--app-accent)]" aria-hidden="true" />
          单个作业
        </span>
        <span className="font-mono text-[11px] text-tertiary">prts://{info.id}</span>
      </div>
      <p className={`${compact ? 'text-sm' : 'text-base'} break-words font-semibold leading-6 text-primary`}>{info.name}</p>
      <div className={`grid gap-2 text-xs ${compact ? '' : 'border-t border-[var(--app-border)] pt-3'}`}>
        {info.stage && (
          <div className="flex items-start gap-2">
            <span className="w-8 shrink-0 text-tertiary">关卡</span>
            <span className="min-w-0 break-words font-medium text-secondary">{info.stage}</span>
          </div>
        )}
        {operators.length > 0 && (
          <div className="flex items-start gap-2">
            <span className="w-8 shrink-0 text-tertiary">干员</span>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {operators.map((operator, index) => (
                <span key={`${operator}-${index}`} className="rounded-md bg-[var(--app-surface-muted)] px-1.5 py-0.5 text-[11px] text-secondary">
                  {operator}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function splitOperatorNames(value?: string): string[] {
  return (value || '')
    .split(/[、,，]/)
    .map(name => name.trim())
    .filter(name => Boolean(name) && name !== '未知')
}

function CopilotMetricGrid({ items }: { items: Array<{ label: string; value: ReactNode; tone?: 'success' }> }) {
  return (
    <div className="combat-info-metrics">
      {items.map(item => (
        <div key={item.label} className="combat-info-metric">
          <span className="combat-info-metric-label">{item.label}</span>
          <span className={`combat-info-metric-value${item.tone === 'success' ? ' is-success' : ''}`}>{item.value}</span>
        </div>
      ))}
    </div>
  )
}

function CopilotOperatorChips({ operators }: { operators: string[] }) {
  if (operators.length === 0) return null

  return (
    <div className="combat-info-operators">
      <span className="combat-info-metric-label">干员</span>
      <div className="combat-info-operator-chips">
        {operators.slice(0, 12).map((operator, index) => (
          <span key={`${operator}-${index}`} className="combat-info-operator-chip">{operator}</span>
        ))}
        {operators.length > 12 && (
          <span className="combat-info-operator-chip is-more">+{operators.length - 12}</span>
        )}
      </div>
    </div>
  )
}

export default function CombatTasks() {
  const [isSubmitting, setIsSubmitting] = useState(false)
  // A manual set waits for the user between items, so the page treats a
  // waiting run as idle and offers the continue action instead.
  const runIsActive = useOwnedRunActive({
    operationIds: ['run_copilot_set', 'run_copilot_set_manual', 'run_current_activity_copilots'],
    taskTypes: ['combat'],
    waitingIsIdle: true,
  })
  const isRunning = isSubmitting || runIsActive
  const [isStopping, setIsStopping] = useState(false)
  const [isResettingProgress, setIsResettingProgress] = useState(false)
  const [resetProgressDialogOpen, setResetProgressDialogOpen] = useState(false)
  const stopRequestInFlightRef = useRef(false)
  const stopRequestedRef = useRef(false)
  const executionGenerationRef = useRef(0)
  const stopWaitControllerRef = useRef<AbortController | null>(null)
  const setStatusMessage = useStatusStore(state => state.setMessage)
  const clearStatusMessage = useStatusStore(state => state.clearMessage)
  const setIsActiveStatus = useStatusStore(state => state.setActive)
  const { isAvailable: automationAvailable, unavailableMessage } = useAutomationAvailability()
  const [taskInputs, setTaskInputs] = useState<CombatTaskInputs>({})
  const [copilotSetInfo, setCopilotSetInfo] = useState<CopilotSetInfo | null>(null)
  const currentRun = useRunStore(state => state.run)
  const [isLoadingSet, setIsLoadingSet] = useState(false)
  const [advancedParams, setAdvancedParams] = useState<CombatAdvancedParams>({
    copilot: { ignoreRequirements: true, loopTimes: '1', raid: 'normal', allowOneMissingOperator: true },
    ssscopilot: { loopTimes: '1' }
  })
  const [autoFormation, setAutoFormation] = useState<AutoFormationConfig>({ copilot: 'auto' })
  const [copilotSetExecutionMode, setCopilotSetExecutionMode] = useState<CopilotSetExecutionMode>('cli')
  const [configLoaded, setConfigLoaded] = useState(false)
  const [configSyncError, setConfigSyncError] = useState<string | null>(null)
  const [isRetryingConfigSave, setIsRetryingConfigSave] = useState(false)
  const configRevisionRef = useRef(0)
  const skippedInitialConfigSaveRef = useRef(false)
  const lastQueuedConfigFingerprintRef = useRef<string | null>(null)
  const configHydratedRef = useRef(false)
  const previewRequestRef = useRef(0)
  const activityNavigationRequestRef = useRef(0)
  const activityNavigationInFlightRef = useRef<{ setId: string; promise: Promise<ActivityNavigationContext | null> } | null>(null)
  const copilotSearchRequestRef = useRef(0)
  const paradoxSearchRequestRef = useRef(0)

  // 作业集执行控制
  const [waitingForNextCopilot, setWaitingForNextCopilot] = useState(false)
  const [currentCopilotTask, setCurrentCopilotTask] = useState<CombatTask | null>(null)
  const [copilotSetResults, setCopilotSetResults] = useState<{ index: number; success: boolean; error?: string }[]>([])
  const [manualRunId, setManualRunId] = useState<string | null>(null)

  // 作业集任务选择状态（记录选中的索引）
  const [selectedCopilotIndexes, setSelectedCopilotIndexes] = useState<Set<number>>(new Set())
  const [copilotSetSelections, setCopilotSetSelections] = useState<CopilotSetSelections>({})
  const [activityPrefillSetId, setActivityPrefillSetId] = useState<string | null>(null)
  const [activityFallback, setActivityFallback] = useState(false)
  const [activityNavigationContext, setActivityNavigationContext] = useState<ActivityNavigationContext | null>(null)
  const runTaskResults = currentRun?.taskResults ?? currentRun?.progress?.taskResults ?? []
  const runSetId = currentRun?.progress?.setId ?? null
  const runBelongsToSet = Boolean(currentRun && copilotSetInfo && (
    runSetId === copilotSetInfo.id
    || (!runSetId
      && currentRun.operationId === 'run_current_activity_copilots'
      && activityPrefillSetId === copilotSetInfo.id)
  ))
  const runResultByItem = new Map<number, RunTaskResult>()
  if (runBelongsToSet) {
    for (const result of runTaskResults) {
      if (typeof result.itemIndex === 'number') runResultByItem.set(result.itemIndex, result)
    }
  }
  const runCurrentItemIndex = runBelongsToSet
    ? (runTaskResults.find(result => result.status === 'running')?.itemIndex ?? null)
    : null
  useEffect(() => {
    if (!copilotSetInfo?.id || !currentRun) return
    if (currentRun.operationId !== 'run_copilot_set_manual' || currentRun.state !== 'waiting') return
    const runSetId = typeof currentRun.progress?.setId === 'string' ? currentRun.progress.setId : null
    if (runSetId && runSetId !== copilotSetInfo.id) return
    if (manualRunId === currentRun.runId && waitingForNextCopilot) return

    const task = tasks.find(item => item.id === 'copilot')
    if (!task) return
    const progress = currentRun.progress || {}
    const nextItemIndex = typeof progress.nextItemIndex === 'number' && Number.isInteger(progress.nextItemIndex)
      ? progress.nextItemIndex
      : null
    const selectedIndexes = Array.isArray(progress.selectedIndexes)
      ? progress.selectedIndexes.filter((value): value is number => Number.isInteger(value))
      : []
    const results = (currentRun.taskResults ?? [])
      .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
      .map(value => {
        const index = Number(value.itemIndex)
        const status = typeof value.status === 'string' ? value.status : ''
        return {
          index,
          success: status === 'success',
          ...(typeof value.error === 'string' ? { error: value.error } : {})
        }
      })
      .filter(entry => Number.isInteger(entry.index) && entry.index >= 0)
    const completed = new Set(results.filter(entry => entry.success).map(entry => entry.index))
    const pendingSelected = selectedIndexes.filter(index => !completed.has(index))
    if (pendingSelected.length > 0) applySelectedCopilotIndexes(new Set(pendingSelected), copilotSetInfo.id)
    setCopilotSetResults(results)
    setManualRunId(currentRun.runId)
    setCurrentCopilotTask(task)
    setIsSubmitting(false)
    setIsActiveStatus(false)
    setWaitingForNextCopilot(true)
    if (nextItemIndex !== null) {
      setCopilotSetInfo(prev => prev ? { ...prev, currentIndex: nextItemIndex } : prev)
    }
    setStatusMessage('已恢复等待中的手动作业集，请确认游戏已进入下一关后继续', 'info')
    // tasks is derived from the current flow; waiting restore only depends on the run identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copilotSetInfo?.id, currentRun?.runId, currentRun?.state])

  const effectiveCurrentIndex = runCurrentItemIndex ?? copilotSetInfo?.currentIndex ?? 0
  const copilotListRef = useCopilotItemFollow({
    currentIndex: runBelongsToSet ? runCurrentItemIndex : (isRunning ? effectiveCurrentIndex : null),
    enabled: copilotSetInfo?.type === 'set' && Boolean(copilotSetInfo.copilots?.length)
  })

  const focusCopilotListItem = (index: number) => {
    const list = copilotListRef.current
    const row = list?.querySelector<HTMLElement>(`[data-copilot-item-index="${index}"]`)
    if (!list || !row) return
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    list.scrollTo({
      top: list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top
        - (list.clientHeight - row.offsetHeight) / 2,
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
  }
  const runBattle = runBelongsToSet ? currentRun?.progress?.battle ?? null : null
  const validRunBattle = runBattle
    && Number.isFinite(runBattle.kills)
    && Number.isFinite(runBattle.total)
    && runBattle.total > 0
    && runBattle.kills >= 0
    && runBattle.kills <= runBattle.total
    ? runBattle
    : null
  const handledCombatPrefillRef = useRef<CombatCopilotPrefill | null>(null)
  const combatCopilotPrefill = useUIStore(state => state.combatCopilotPrefill)
  const setCombatCopilotPrefill = useUIStore(state => state.setCombatCopilotPrefill)
  const activeTab = useUIStore(state => state.activeTab)
  const theme = useUIStore(state => state.theme)

  // 悖论模拟搜索相关状态
  const [paradoxSearchName, setParadoxSearchName] = useState('')
  const [paradoxSearchResult, setParadoxSearchResult] = useState<ParadoxSearchResult | null>(null)
  const [isSearchingParadox, setIsSearchingParadox] = useState(false)

  const beginExecution = () => {
    stopWaitControllerRef.current?.abort()
    stopWaitControllerRef.current = null
    stopRequestedRef.current = false
    stopRequestInFlightRef.current = false
    setIsStopping(false)
    setIsSubmitting(true)
    setIsActiveStatus(true)
    executionGenerationRef.current += 1
    return executionGenerationRef.current
  }

  const isCurrentExecution = (generation: number) =>
    executionGenerationRef.current === generation && !stopRequestedRef.current

  // 普通关卡搜索相关状态
  const [copilotSearchResult, setCopilotSearchResult] = useState<CopilotSearchResult | null>(null)
  const [isSearchingCopilot, setIsSearchingCopilot] = useState(false)
  const copilotSearchInputRef = useRef<HTMLInputElement | null>(null)
  const [activeCombatMode, setActiveCombatMode] = useState<CombatMode>('copilot')
  const activeCombatModeIndex = Math.max(
    0,
    combatModeOptions.findIndex(option => option.id === activeCombatMode),
  )
  const combatTrack = useSwipeModeTrack({
    count: combatModeOptions.length,
    index: activeCombatModeIndex,
    onChange: (nextIndex) => {
      const nextMode = combatModeOptions[nextIndex]?.id
      if (nextMode) setActiveCombatMode(nextMode)
    },
  })

  useEffect(() => {
    // Activity retains state while hidden, so clear loading left behind by
    // requests invalidated during the previous cleanup when effects resume.
    setIsLoadingSet(false)
    setIsSearchingCopilot(false)
    setIsSearchingParadox(false)

    return () => {
      executionGenerationRef.current += 1
      previewRequestRef.current += 1
      copilotSearchRequestRef.current += 1
      paradoxSearchRequestRef.current += 1
      stopWaitControllerRef.current?.abort()
    }
  }, [])

  const normalizeFormationMode = (value: AutoFormationConfig[string] | undefined): FormationMode => {
    if (value === true) return 'on'
    if (value === false) return 'off'
    if (value === 'on' || value === 'off' || value === 'auto') return value
    return 'auto'
  }

  const getFormationMode = (taskId: string): FormationMode => normalizeFormationMode(autoFormation[taskId])

  const normalizeRaidValue = useCallback((value: unknown): 'normal' | 'raid' | 'both' => {
    if (value === '1' || value === 'raid') return 'raid'
    if (value === '2' || value === 'both') return 'both'
    return 'normal'
  }, [])

  const normalizeAdvancedConfig = useCallback((advanced: CombatAdvancedParams): CombatAdvancedParams => ({
    ...advanced,
    copilot: {
      ...advanced.copilot,
      raid: normalizeRaidValue(advanced.copilot?.raid),
      allowOneMissingOperator: advanced.copilot?.allowOneMissingOperator !== false
    }
  }), [normalizeRaidValue])

  const syncConfig = useCallback((
    config: CombatUserConfig,
    revision: number,
    syncToken: string,
    announceSuccess = false,
  ) => configSync.enqueue(async () => {
    if (
      revision !== configRevisionRef.current
      || !configSync.isCurrent(COMBAT_CONFIG_SYNC_PENDING_KEY, syncToken)
    ) return false

    try {
      const result = await maaApi.saveUserConfig('combat-tasks', config)
      if (!result.success) throw new Error(maaApi.getErrorMessage(result))
      if (
        revision !== configRevisionRef.current
        || !configSync.isCurrent(COMBAT_CONFIG_SYNC_PENDING_KEY, syncToken)
      ) return false

      configSync.clearPending(COMBAT_CONFIG_SYNC_PENDING_KEY)
      setConfigSyncError(null)
      if (announceSuccess) setStatusMessage('自动战斗配置已同步', 'success')
      return true
    } catch (error) {
      if (
        revision !== configRevisionRef.current
        || !configSync.isCurrent(COMBAT_CONFIG_SYNC_PENDING_KEY, syncToken)
      ) return false

      const detail = error instanceof Error && error.message ? error.message : '暂时无法连接服务器'
      setConfigSyncError(`配置已保存在此设备，但尚未同步到服务器：${detail}`)
      return false
    }
  }), [setStatusMessage])

  const shouldAppendFormation = (taskId: string, forceForSplitSet = false): boolean => {
    if (taskId !== 'copilot') return false
    const mode = getFormationMode(taskId)
    if (mode === 'on') return true
    if (mode === 'off') return false
    return forceForSplitSet
  }

  const getSelectedCopilotIndexes = (): number[] => {
    if (!copilotSetInfo?.copilots?.length) return []
    return copilotSetInfo.copilots
      .map((_, index) => index)
      .filter(index => selectedCopilotIndexes.has(index))
  }

  // A plain copilot set can still use the activity runner when every selected
  // stage belongs to the current activity. The runner restarts the game and
  // navigates to the selected stage before Copilot starts.
  const matchActivityNavigationFor = (
    context: ActivityNavigationContext | null,
    indexes: number[]
  ): ActivityNavigationMatch => {
    if (copilotSetInfo?.type !== 'set' || !context || context.setId !== copilotSetInfo.id) {
      return { matched: false, ready: false, autoNavigable: false, context: null }
    }
    if (indexes.length === 0 || context.stages.length === 0) {
      return { matched: false, ready: context.state === 'ready', autoNavigable: false, context }
    }
    const stages = new Set(context.stages.map(stage => stage.toUpperCase()))
    const activityPrefix = context.code ? `${context.code.toUpperCase()}-` : ''
    let matched = true
    let autoNavigable = true
    for (const index of indexes) {
      const stage = copilotSetInfo.copilots?.[index]?.stage?.trim()
      if (!stage) {
        matched = false
        autoNavigable = false
        continue
      }
      const upper = stage.toUpperCase()
      if (!stages.has(upper) && !(activityPrefix && upper.startsWith(activityPrefix))) {
        matched = false
      }
      if (!AUTO_NAVIGABLE_ACTIVITY_STAGE.test(stage) && !context.specialStages) {
        autoNavigable = false
      }
    }
    return { matched, ready: context.state === 'ready', autoNavigable, context }
  }

  const matchActivityNavigation = (indexes: number[]): ActivityNavigationMatch =>
    matchActivityNavigationFor(activityNavigationContext, indexes)

  const stagesAreAutoNavigable = (indexes: number[]): boolean => {
    if (indexes.length === 0) return false
    const context = activityNavigationContext?.setId === copilotSetInfo?.id ? activityNavigationContext : null
    return indexes.every(index => {
      const stage = copilotSetInfo?.copilots?.[index]?.stage?.trim()
      if (!stage) return false
      return AUTO_NAVIGABLE_ACTIVITY_STAGE.test(stage) || Boolean(context?.specialStages)
    })
  }

  const isActivityPrefilledSet = Boolean(activityPrefillSetId && copilotSetInfo?.id === activityPrefillSetId)
  const selectedIndexesForActivityNavigation = getSelectedCopilotIndexes()
  const activityNavigationMatch = matchActivityNavigation(selectedIndexesForActivityNavigation)
  const selectedStagesAutoNavigable = stagesAreAutoNavigable(selectedIndexesForActivityNavigation)
  const showUnsupportedStageHint = selectedIndexesForActivityNavigation.length > 0 && !selectedStagesAutoNavigable
  const canAutoNavigateActivity = activityNavigationMatch.matched
    && activityNavigationMatch.ready
    && activityNavigationMatch.autoNavigable

  const serializeSelectedCopilotIndexes = (indexes: Set<number>): number[] =>
    [...indexes].filter(Number.isInteger).sort((a, b) => a - b)

  const applySelectedCopilotIndexes = (indexes: Set<number>, setId = copilotSetInfo?.id) => {
    const normalized = new Set(serializeSelectedCopilotIndexes(indexes))
    setSelectedCopilotIndexes(normalized)
    if (!setId) return
    setCopilotSetSelections(prev => ({
      ...prev,
      [setId]: serializeSelectedCopilotIndexes(normalized)
    }))
  }

  const restoreSelectedCopilots = (setId: string, copilots: CopilotSetItem[]) => {
    const savedIndexes = copilotSetSelections[setId]
    const raid = normalizeRaidValue(advancedParams.copilot?.raid)
    const pendingIndexes = copilots
      .map((copilot, index) => {
        const requiredModes: Array<'normal' | 'raid'> = copilot.presetFormation
          ? ['normal']
          : raid === 'both'
            ? ['normal', 'raid']
            : [raid === 'raid' ? 'raid' : 'normal']
        return requiredModes.every(mode => copilot.completedModes?.includes(mode)) ? -1 : index
      })
      .filter(index => index >= 0)
    const indexes = Array.isArray(savedIndexes)
      ? savedIndexes.filter(index => Number.isInteger(index) && pendingIndexes.includes(index))
      : pendingIndexes
    applySelectedCopilotIndexes(new Set(indexes), setId)
  }

  const resetCopilotSetProgress = async () => {
    if (!copilotSetInfo?.copilots?.length) return false
    if (isResettingProgress) return false

    setIsResettingProgress(true)
    try {
      const result = await maaApi.resetCopilotSetProgress(copilotSetInfo.id)
      if (!result.success) {
        throw new Error(maaApi.getErrorMessage(result))
      }
      applySelectedCopilotIndexes(new Set(copilotSetInfo.copilots.map((_, index) => index)), copilotSetInfo.id)
      setCopilotSetResults([])
      setCopilotSetInfo(prev => prev ? { ...prev, currentIndex: 0 } : prev)
      setStatusMessage('已重置作业集进度，将从第一关开始', 'success')
      return true
    } catch (error) {
      setStatusMessage(`重置失败: ${(error as Error).message}`, 'error')
      return false
    } finally {
      setIsResettingProgress(false)
    }
  }

  useTaskRestoreMonitor({
    taskType: 'combat',
    setRunning: setIsSubmitting,
    setActiveStatus: setIsActiveStatus,
    setStatusMessage,
    unreachableWarning: '暂时无法确认作业状态，将继续重试；需要时可手动终止',
  })

  // 页面加载时从服务器或 localStorage 加载配置
  useEffect(() => {
    let cancelled = false

    const cleanup = () => {
      cancelled = true
    }

    if (configHydratedRef.current) return cleanup

    const loadLocalConfig = () => {
      let restored = false
      const restoreJson = <T,>(key: string, apply: (value: T) => void) => {
        const stored = localStorage.getItem(key)
        if (!stored) return
        try {
          apply(JSON.parse(stored) as T)
          restored = true
        } catch {
          localStorage.removeItem(key)
        }
      }

      restoreJson<CombatTaskInputs>('combatTaskInputs', setTaskInputs)
      restoreJson<CombatAdvancedParams>('combatAdvancedParams', value => setAdvancedParams(normalizeAdvancedConfig(value)))
      restoreJson<AutoFormationConfig>('combatAutoFormation', setAutoFormation)
      restoreJson<CopilotSetSelections>('combatCopilotSetSelections', setCopilotSetSelections)

      const migratedSetMode = normalizeCopilotSetExecutionMode(localStorage.getItem('combatCopilotSetExecutionMode'))
      if (migratedSetMode) {
        setCopilotSetExecutionMode(migratedSetMode)
        localStorage.setItem('combatCopilotSetExecutionMode', migratedSetMode)
        restored = true
      }
      return restored
    }

    // A failed or interrupted save leaves a durable local draft. Never replace it
    // with an older server copy on the next mount.
    const hasPendingLocalDraft = configSync.pendingToken(COMBAT_CONFIG_SYNC_PENDING_KEY) !== null
    if (hasPendingLocalDraft) {
      if (loadLocalConfig()) {
        configHydratedRef.current = true
        setConfigSyncError('上次更改已保存在此设备，但尚未同步到服务器。')
        setConfigLoaded(true)
        return cleanup
      }
      configSync.clearPending(COMBAT_CONFIG_SYNC_PENDING_KEY)
    }

    // 加载保存的配置 - 优先从服务器加载
    const loadConfig = async () => {
      try {
        const serverConfig = await maaApi.loadUserConfig<CombatUserConfig>('combat-tasks')
        if (cancelled) return
        if (serverConfig.success && serverConfig.data) {
          const {
            taskInputs: inputs,
            advancedParams: advanced,
            autoFormation: formation,
            copilotSetExecutionMode: savedSetMode,
            copilotSetSelections: savedSelections
          } = serverConfig.data
          if (inputs) {
            setTaskInputs(inputs)
            localStorage.setItem('combatTaskInputs', JSON.stringify(inputs))
          }
          if (advanced) {
            const normalizedAdvanced = normalizeAdvancedConfig(advanced)
            setAdvancedParams(normalizedAdvanced)
            localStorage.setItem('combatAdvancedParams', JSON.stringify(normalizedAdvanced))
          }
          if (formation) {
            setAutoFormation(formation)
            localStorage.setItem('combatAutoFormation', JSON.stringify(formation))
          }
          const migratedSetMode = normalizeCopilotSetExecutionMode(savedSetMode)
          if (migratedSetMode) {
            setCopilotSetExecutionMode(migratedSetMode)
            localStorage.setItem('combatCopilotSetExecutionMode', migratedSetMode)
          }
          if (savedSelections && typeof savedSelections === 'object') {
            setCopilotSetSelections(savedSelections)
            localStorage.setItem('combatCopilotSetSelections', JSON.stringify(savedSelections))
          }
          return
        }
      } catch {
        if (cancelled) return
        // 服务器加载失败，静默处理
      }

      if (cancelled) return

      // 服务器加载失败，从 localStorage 加载
      loadLocalConfig()
    }

    void loadConfig()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          configHydratedRef.current = true
          setConfigLoaded(true)
        }
      })

    return cleanup
  }, [normalizeAdvancedConfig, setStatusMessage])

  // 自动保存配置
  useEffect(() => {
    if (!configLoaded) return

    const config: CombatUserConfig = {
      taskInputs,
      advancedParams,
      autoFormation,
      copilotSetExecutionMode,
      copilotSetSelections,
    }
    const fingerprint = JSON.stringify(config)

    if (!skippedInitialConfigSaveRef.current) {
      skippedInitialConfigSaveRef.current = true
      lastQueuedConfigFingerprintRef.current = fingerprint
      return
    }

    if (lastQueuedConfigFingerprintRef.current === fingerprint) return

    const revision = configRevisionRef.current + 1
    configRevisionRef.current = revision
    const syncToken = configSync.nextToken()

    localStorage.setItem('combatTaskInputs', JSON.stringify(taskInputs))
    localStorage.setItem('combatAdvancedParams', JSON.stringify(advancedParams))
    localStorage.setItem('combatAutoFormation', JSON.stringify(autoFormation))
    localStorage.setItem('combatCopilotSetExecutionMode', copilotSetExecutionMode)
    localStorage.setItem('combatCopilotSetSelections', JSON.stringify(copilotSetSelections))
    configSync.markPending(COMBAT_CONFIG_SYNC_PENDING_KEY, syncToken)

    const saveTimer = window.setTimeout(() => {
      lastQueuedConfigFingerprintRef.current = fingerprint
      void syncConfig(config, revision, syncToken)
    }, 300)

    return () => window.clearTimeout(saveTimer)
  }, [advancedParams, autoFormation, configLoaded, copilotSetExecutionMode, copilotSetSelections, syncConfig, taskInputs])

  const handleRetryConfigSave = async () => {
    if (isRetryingConfigSave) return
    const revision = configRevisionRef.current
    const syncToken = configSync.pendingToken(COMBAT_CONFIG_SYNC_PENDING_KEY) ?? configSync.nextToken()
    configSync.markPending(COMBAT_CONFIG_SYNC_PENDING_KEY, syncToken)
    setIsRetryingConfigSave(true)
    try {
      await syncConfig({
        taskInputs,
        advancedParams,
        autoFormation,
        copilotSetExecutionMode,
        copilotSetSelections,
      }, revision, syncToken, true)
    } finally {
      setIsRetryingConfigSave(false)
    }
  }

  const tasks: CombatTask[] = [
    {
      id: 'copilot',
      name: '自动战斗作业',
      command: 'copilot',
      placeholder: 'prts://1234、作业站链接或本地文件路径',
      icon: <Icons.Document />,
      hasAdvanced: true,
      description: '支持单作业、作业集、作业站链接与循环次数'
    },
    {
      id: 'ssscopilot',
      name: '保全派驻',
      command: 'ssscopilot',
      placeholder: 'prts://1234 或本地文件路径',
      icon: <Icons.Shield />,
      hasAdvanced: true,
      description: '保全派驻作业入口，一次只能执行一份作业'
    },
    {
      id: 'paradoxcopilot',
      name: '悖论模拟',
      command: 'paradoxcopilot',
      placeholder: 'prts://1234 或本地文件路径',
      icon: <Icons.Puzzle />,
      hasAdvanced: false,
      description: '悖论模拟独立作业入口，可按干员搜索推荐作业并单独诊断'
    },
  ]

  const getAdvancedOptions = (taskId: string): CombatAdvancedOption[] => {
    const options: Record<string, CombatAdvancedOption[]> = {
      copilot: [
        { key: 'ignoreRequirements', label: '忽略等级/技能要求', type: 'checkbox', param: '--ignore-requirements', helper: '精英化要求仍会校验' },
        { key: 'loopTimes', label: '循环次数', type: 'number', param: '--loop-times', placeholder: '1' },
        { key: 'formationIndex', label: '编队选择', type: 'select', param: '--formation-index', options: [
          { value: '', label: '当前编队' },
          { value: '1', label: '编队 1' },
          { value: '2', label: '编队 2' },
          { value: '3', label: '编队 3' },
          { value: '4', label: '编队 4' },
        ]},
        { key: 'addTrust', label: '按信赖值填充空位', type: 'checkbox', param: '--add-trust' },
        { key: 'useSanityPotion', label: '理智不足时使用理智药', type: 'checkbox', param: '--use-sanity-potion' },
        { key: 'supportUsage', label: '助战使用模式', type: 'select', param: '--support-unit-usage', options: [
          { value: '0', label: '不使用助战' },
          { value: '1', label: '缺一个时使用' },
          { value: '2', label: '使用指定助战' },
          { value: '3', label: '使用随机助战' },
        ]},
        { key: 'supportName', label: '助战干员名称', type: 'text', param: '--support-unit-name', placeholder: '干员名称' },
        { key: 'allowOneMissingOperator', label: '缺 1\u00A0名干员时允许助战补位', type: 'checkbox', param: '', helper: '活动作业会跳过缺 2\u00A0名及以上干员的候选；缺 1\u00A0名时需把上方助战模式设为“缺一个时使用”或指定缺失干员。' },
        { key: 'userAdditional', label: '追加干员', type: 'text', param: '', placeholder: '干员名:技能，逗号分隔', helper: '仅自动编队生效；技能填 1-3，留空使用默认' },
      ],
      ssscopilot: [
        { key: 'loopTimes', label: '循环次数', type: 'number', param: '--loop-times', placeholder: '1' },
      ],
    }
    return options[taskId] || []
  }

  const normalizeCopilotInput = (input: string): string => {
    return input
      .split(/\n+/)
      .map(line => line.trim())
      .filter(Boolean)
      .map(item => {
        const parsedUri = parseCopilotUri(item)
        if (parsedUri) return formatCopilotUri(parsedUri)
        if (!/^https?:\/\//i.test(item)) return item

        try {
          const url = new URL(item)
          const idMatch = `${url.pathname} ${url.search}`.match(/(\d+)(s?)(?!.*\d)/)
          const looksLikeSet = /set|collection|合集|作业集/i.test(url.pathname + url.search)
          if (idMatch) {
            return formatCopilotUri({
              id: idMatch[1]!,
              isSet: looksLikeSet || idMatch[2] === 's'
            })
          }
        } catch {
          // URL 解析失败时保留原始输入，交给 maa-cli 报错
        }

        return item
      })
      .join(' ')
  }

  const splitCopilotInputToArgs = (input: string): string[] => {
    const normalized = normalizeCopilotInput(input)
    return normalized
      ? (normalized.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [])
          .map(arg => arg.replace(/^("|')|("|')$/g, ''))
          .filter(Boolean)
          .map(arg => {
            const parsedUri = parseCopilotUri(arg)
            return parsedUri ? formatCopilotUri(parsedUri) : arg
          })
      : []
  }


  const isCopilotLinkInput = (value: string): boolean => {
    const firstToken = splitCopilotInputToArgs(value)[0] || ''
    if (parseCopilotUri(firstToken)) return true
    return /^https?:\/\//i.test(firstToken) || /^(?:\/|~\/|[A-Za-z]:[\\/])/.test(firstToken)
  }

  const appendCommandOptions = (args: string[], task: CombatTask, forceFormationForSplitSet = false): string[] => {
    const nextArgs = [...args]
    if (shouldAppendFormation(task.id, forceFormationForSplitSet)) {
      nextArgs.push('--formation')
    }

    const advanced = advancedParams[task.id] || {}
    const raidValue = normalizeRaidValue(advanced.raid)
    if (task.id === 'copilot' && raidValue !== 'normal') {
      nextArgs.push('--raid', raidValue)
    }

    getAdvancedOptions(task.id).forEach(option => {
      const value = advanced[option.key]
      if (!option.param || value === undefined || value === '' || value === false) return
      if (option.type === 'checkbox' && value === true) {
        nextArgs.push(option.param)
      } else if (option.type !== 'checkbox') {
        nextArgs.push(option.param, String(value))
      }
    })

    return nextArgs
  }

  const buildCommandArgs = (task: CombatTask): string[] => {
    const args = splitCopilotInputToArgs(taskInputs[task.id] || '')

    return appendCommandOptions(args, task)
  }

  const buildCopilotSetCliArgs = (task: CombatTask): string[] => {
    const selectedIndexes = getSelectedCopilotIndexes()
    const totalCount = copilotSetInfo?.copilots?.length || 0
    if (copilotSetInfo?.type === 'set' && copilotSetInfo.copilots && selectedIndexes.length > 0 && selectedIndexes.length < totalCount) {
      const selectedArgs = selectedIndexes
        .map(index => copilotSetInfo.copilots?.[index])
        .filter((copilot): copilot is CopilotSetItem => !!copilot)
        .map(copilot => `prts://${copilot.id}`)
      return appendCommandOptions(selectedArgs, task)
    }

    return buildCommandArgs(task)
  }

  // 交给 maa-cli 原生作业集/多 URI 流程执行
  const startCopilotSetWithCli = async (task: CombatTask, generation: number) => {
    const selectedIndexes = getSelectedCopilotIndexes()
    if (!selectedIndexes.length) {
      setStatusMessage('请至少选择一个作业')
      return
    }

    setIsSubmitting(true)
    setWaitingForNextCopilot(false)
    setCopilotSetResults([])
    setCurrentCopilotTask(task)
    setCopilotSetInfo(prev => prev ? { ...prev, currentIndex: selectedIndexes[0] ?? 0 } : prev)
    setStatusMessage('正在连续执行作业集')
    let stageTimer: number | null = null
    const pollStage = async () => {
      if (document.hidden) return
      try {
        const status = await maaApi.getTaskStatus()
        if (!isCurrentExecution(generation)) return
        const stage = status.data?.currentStage
        if (!stage) return
        const normalizedStage = stage.trim()
        const stageIndex = copilotSetInfo?.copilots?.findIndex(copilot => (
          copilot.stage?.trim() === normalizedStage
          || copilot.name?.trim() === normalizedStage
        )) ?? -1
        if (stageIndex !== -1) {
          setCopilotSetInfo(prev => (
            prev && prev.currentIndex !== stageIndex
              ? { ...prev, currentIndex: stageIndex }
              : prev
          ))
        }
        const step = status.data?.currentStep
        const total = status.data?.totalSteps
        const stageLabel = `${stage}${typeof step === 'number' && typeof total === 'number' && step >= 0 && total > 0 ? `（${step}/${total}）` : ''}`
        setStatusMessage(`正在执行 ${stageLabel}`)
      } catch {
        // Keep the previous status while the task query is temporarily unavailable.
      }
    }
    stageTimer = window.setInterval(() => void pollStage(), 2000)

    try {
      const raid = normalizeRaidValue(advancedParams.copilot?.raid)
      let activityMatch = matchActivityNavigation(selectedIndexes)
      if (!isActivityPrefilledSet && copilotSetInfo?.type === 'set' && !activityMatch.context) {
        const activityContext = await ensureActivityNavigationContext(copilotSetInfo.id)
        activityMatch = matchActivityNavigationFor(activityContext, selectedIndexes)
      }
      const useActivityNavigation = (isActivityPrefilledSet && stagesAreAutoNavigable(selectedIndexes))
        || (activityMatch.matched && activityMatch.ready && activityMatch.autoNavigable)
      const executionOptions = {
        ignoreRequirements: advancedParams.copilot?.ignoreRequirements,
        loopTimes: advancedParams.copilot?.loopTimes,
        useSanityPotion: useActivityNavigation ? true : advancedParams.copilot?.useSanityPotion,
        ...(useActivityNavigation ? { nativeDelegation: false } : {}),
        addTrust: advancedParams.copilot?.addTrust,
        formationIndex: advancedParams.copilot?.formationIndex,
        supportUsage: advancedParams.copilot?.supportUsage,
        supportName: advancedParams.copilot?.supportName,
        userAdditional: advancedParams.copilot?.userAdditional,
        formationMode: getFormationMode(task.id)
      }
      const result = copilotSetInfo?.type === 'set'
        ? useActivityNavigation
          ? await maaApi.runActivitySet(copilotSetInfo.id, {
              raid,
              selectedIndexes,
              options: executionOptions
            })
          : await maaApi.executeCopilotSetPlan(copilotSetInfo.id, {
              raid,
              selectedIndexes,
              options: executionOptions
            })
        : await maaApi.executePredefinedTaskArgs(task.command, buildCopilotSetCliArgs(task), null, null, task.name, 'combat', true)

      if (!isCurrentExecution(generation)) return
      if (result.success) {
        const executionData = result.data as ScheduleExecutionResultData | undefined
        const pendingEntries = executionData?.pending
        const pendingIndexes = new Set<number>((pendingEntries || []).map(entry => entry.itemIndex))
        applySelectedCopilotIndexes(pendingIndexes, copilotSetInfo?.id)
        const substitutions = executionData?.substitutions || []
        const skipped = executionData?.skipped || []
        if (skipped.length > 0) {
          setStatusMessage(keepNumberWithUnit(`作业集执行完成；${skipped.length} 关没有兼容作业，已跳过`), 'warning')
        } else if (substitutions.length > 0) {
          setStatusMessage(keepNumberWithUnit(`作业集执行完成；已自动替换 ${substitutions.length} 关作业`), 'success')
        } else {
          setStatusMessage(pendingIndexes.size ? keepNumberWithUnit(`作业集已完成部分关卡，剩余 ${pendingIndexes.size} 个待执行`) : '作业集执行完成')
        }
      } else {
        setStatusMessage(`作业集执行失败: ${maaApi.getErrorMessage(result)}`)
      }
    } catch (error) {
      if (!isCurrentExecution(generation)) return
      setStatusMessage(`网络错误: ${(error as Error).message}`)
    } finally {
      if (stageTimer !== null) window.clearInterval(stageTimer)
      finishCopilotSet(generation)
    }
  }

  // 手动作业集由服务端持有 Run；每个条目完成后 Run 进入 waiting。
  const buildManualCopilotOptions = (): Record<string, unknown> => {
    const isActivityPrefill = Boolean(activityPrefillSetId && copilotSetInfo?.id === activityPrefillSetId)
    return {
      ignoreRequirements: advancedParams.copilot?.ignoreRequirements,
      loopTimes: advancedParams.copilot?.loopTimes,
      useSanityPotion: isActivityPrefill ? true : advancedParams.copilot?.useSanityPotion,
      addTrust: advancedParams.copilot?.addTrust,
      formationIndex: advancedParams.copilot?.formationIndex,
      supportUsage: advancedParams.copilot?.supportUsage,
      supportName: advancedParams.copilot?.supportName,
      userAdditional: advancedParams.copilot?.userAdditional,
      formationMode: getFormationMode('copilot')
    }
  }

  const applyManualSetResult = (
    data: ManualCopilotSetResult,
    task: CombatTask,
    generation: number
  ) => {
    if (!isCurrentExecution(generation)) return
    setManualRunId(data.runId)
    setIsSubmitting(false)
    setIsActiveStatus(false)
    setCurrentCopilotTask(task)

    const results = (Array.isArray(data.taskResults) ? data.taskResults : [])
      .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
      .map(value => {
        const index = Number(value.itemIndex)
        const status = typeof value.status === 'string' ? value.status : ''
        return {
          index,
          success: status === 'success',
          ...(typeof value.error === 'string' ? { error: value.error } : {})
        }
      })
      .filter(entry => Number.isInteger(entry.index) && entry.index >= 0)
    if (results.length > 0) {
      setCopilotSetResults(results)
      const completed = new Set(results.filter(entry => entry.success).map(entry => entry.index))
      const remaining = new Set([...selectedCopilotIndexes].filter(index => !completed.has(index)))
      if (remaining.size !== selectedCopilotIndexes.size) {
        applySelectedCopilotIndexes(remaining, copilotSetInfo?.id || '')
      }
    }

    if (data.nextItemIndex !== null && Number.isInteger(data.nextItemIndex)) {
      setCopilotSetInfo(prev => prev ? { ...prev, currentIndex: data.nextItemIndex as number } : prev)
    }

    if (data.finished) {
      setWaitingForNextCopilot(false)
      setStatusMessage(data.message || '作业集执行完成', data.stopped ? 'warning' : 'success')
      finishCopilotSet(generation)
      return
    }

    setWaitingForNextCopilot(data.waitingForNext)
    if (data.waitingForNext) {
      setStatusMessage(`${data.message || '已开始下一关'}，请确认游戏已进入下一关界面后点击“开始下一关”`, 'info')
    }
  }

  const startCopilotSetManually = async (task: CombatTask, generation: number) => {
    if (!copilotSetInfo?.copilots || copilotSetInfo.copilots.length === 0) {
      setStatusMessage('作业集为空')
      return
    }
    const selectedIndexes = [...selectedCopilotIndexes]
    if (selectedIndexes.length === 0) {
      setStatusMessage('请至少选择一个作业')
      return
    }

    setIsSubmitting(true)
    setIsActiveStatus(true)
    setWaitingForNextCopilot(false)
    setCopilotSetResults([])
    setCurrentCopilotTask(task)

    try {
      const result = await maaApi.startManualCopilotSet(copilotSetInfo.id, {
        raid: normalizeRaidValue(advancedParams.copilot?.raid),
        selectedIndexes,
        options: buildManualCopilotOptions()
      })
      if (!isCurrentExecution(generation)) return
      if (!result.success) throw new Error(maaApi.getErrorMessage(result))
      const data = result.data
      if (!data) throw new Error('手动作业集未返回运行状态')
      applyManualSetResult(data, task, generation)
    } catch (error) {
      if (!isCurrentExecution(generation)) return
      setStatusMessage(`作业集执行失败: ${error instanceof Error ? error.message : '未知错误'}`, 'error')
      finishCopilotSet(generation)
    }
  }

  const startCopilotSet = async (task: CombatTask, generation: number) => {
    if (copilotSetExecutionMode === 'manual') {
      await startCopilotSetManually(task, generation)
      return
    }
    await startCopilotSetWithCli(task, generation)
  }

  const handleStartNextCopilot = async () => {
    if (!automationAvailable) {
      setStatusMessage(unavailableMessage, 'error')
      return
    }
    if (!currentCopilotTask) return
    const runId = manualRunId
      ?? (currentRun?.operationId === 'run_copilot_set_manual' ? currentRun.runId : null)
    if (!runId) {
      setStatusMessage('没有可继续的手动作业集', 'warning')
      finishCopilotSet()
      return
    }

    setWaitingForNextCopilot(false)
    setIsSubmitting(true)
    setIsActiveStatus(true)
    const generation = beginExecution()
    try {
      const result = await maaApi.continueManualCopilotSet(runId, buildManualCopilotOptions())
      if (!isCurrentExecution(generation)) return
      if (!result.success) throw new Error(maaApi.getErrorMessage(result))
      const data = result.data
      if (!data) throw new Error('手动作业集未返回运行状态')
      applyManualSetResult(data, currentCopilotTask, generation)
    } catch (error) {
      if (!isCurrentExecution(generation)) return
      setStatusMessage(`继续手动作业集失败: ${error instanceof Error ? error.message : '未知错误'}`, 'error')
      finishCopilotSet(generation)
    }
  }

  // 完成作业集执行
  const finishCopilotSet = (generation?: number) => {
    if (generation !== undefined && executionGenerationRef.current !== generation) return
    stopRequestedRef.current = false
    setIsSubmitting(false)
    setIsActiveStatus(false)
    setWaitingForNextCopilot(false)
    setCurrentCopilotTask(null)
    setManualRunId(null)
    setCopilotSetInfo(prev => prev ? { ...prev, currentIndex: 0 } : null)
  }

  // 取消作业集执行
  const handleCancelCopilotSet = async () => {
    const successCount = copilotSetResults.filter(r => r.success).length
    const failCount = copilotSetResults.length - successCount
    const runId = manualRunId
      ?? (currentRun?.operationId === 'run_copilot_set_manual' ? currentRun.runId : null)
    if (runId) {
      await maaApi.stopTask(runId).catch(() => undefined)
    }

    if (successCount === 0) {
      setStatusMessage('作业集已取消，所有作业执行失败')
    } else {
      setStatusMessage(keepNumberWithUnit(`作业集已取消: ${successCount} 个成功，${failCount} 个失败`))
    }

    executionGenerationRef.current += 1
    stopRequestedRef.current = true
    finishCopilotSet()
  }

  const handleStopTask = async () => {
    if (!isRunning || stopRequestInFlightRef.current) return

    const activeGeneration = executionGenerationRef.current
    let operationGeneration = activeGeneration
    let waitController: AbortController | null = null
    stopRequestedRef.current = true
    stopRequestInFlightRef.current = true
    setIsStopping(true)
    setStatusMessage('正在终止自动战斗...', 'warning')

    try {
      const result = await maaApi.stopTask(currentRun?.runId ?? null)
      if (executionGenerationRef.current !== activeGeneration) return
      const taskStopped = Boolean(result.data?.task?.success)
      if (!result.success || !taskStopped) {
        throw new Error(result.data?.task?.message || result.message || '当前任务未能终止')
      }

      executionGenerationRef.current += 1
      operationGeneration = executionGenerationRef.current
      stopWaitControllerRef.current?.abort()
      waitController = new AbortController()
      stopWaitControllerRef.current = waitController
      const confirmedIdle = await waitForTaskIdle(maaApi.getTaskStatus.bind(maaApi), { signal: waitController.signal })
      if (waitController.signal.aborted || executionGenerationRef.current !== operationGeneration) return
      if (!confirmedIdle) {
        throw new Error('终止请求已发送，但尚未确认任务停止')
      }

      stopRequestedRef.current = false
      setIsSubmitting(false)
      setIsActiveStatus(false)
      setWaitingForNextCopilot(false)
      setCurrentCopilotTask(null)
      setStatusMessage('自动战斗已终止', 'warning')
    } catch (error) {
      if (waitController?.signal.aborted || executionGenerationRef.current !== operationGeneration) return
      stopRequestedRef.current = false
      setStatusMessage(`终止失败: ${(error as Error).message}`, 'error')
    } finally {
      if (stopWaitControllerRef.current === waitController) stopWaitControllerRef.current = null
      if (executionGenerationRef.current === operationGeneration) {
        stopRequestInFlightRef.current = false
        setIsStopping(false)
      }
    }
  }

  const startActivityFallback = async (task: CombatTask, generation: number) => {
    setIsSubmitting(true)
    setWaitingForNextCopilot(false)
    setCopilotSetResults([])
    setCurrentCopilotTask(task)
    setStatusMessage('正在执行当前活动逐关作业')
    let stageTimer: number | null = null
    const pollStage = async () => {
      if (document.hidden) return
      try {
        const status = await maaApi.getTaskStatus()
        if (!isCurrentExecution(generation)) return
        const stage = status.data?.currentStage
        if (!stage) return
        const step = status.data?.currentStep
        const total = status.data?.totalSteps
        const stageLabel = `${stage}${typeof step === 'number' && typeof total === 'number' && step >= 0 && total > 0 ? `（${step}/${total}）` : ''}`
        setStatusMessage(`正在执行 ${stageLabel}`)
      } catch {
        // Keep the previous status while the task query is temporarily unavailable.
      }
    }
    stageTimer = window.setInterval(() => void pollStage(), 2000)
    try {
      const result = await maaApi.runActivityFallback({
        options: { useSanityPotion: true }
      })
      if (!isCurrentExecution(generation)) return
      if (result.success) {
        setStatusMessage('当前活动逐关作业执行完成')
      } else {
        setStatusMessage(`当前活动逐关作业执行失败: ${maaApi.getErrorMessage(result)}`)
      }
    } catch (error) {
      if (!isCurrentExecution(generation)) return
      setStatusMessage(`网络错误: ${(error as Error).message}`)
    } finally {
      if (stageTimer !== null) window.clearInterval(stageTimer)
      finishCopilotSet(generation)
    }
  }

  const handleExecute = async (task: CombatTask) => {
    if (!automationAvailable) {
      setStatusMessage(unavailableMessage, 'error')
      return
    }

    if (task.id === 'copilot' && activityFallback) {
      const generation = beginExecution()
      await startActivityFallback(task, generation)
      return
    }

    // 验证输入
    const inputValue = taskInputs[task.id] || ''
    if (task.id === 'copilot' || task.id === 'paradoxcopilot' || task.id === 'ssscopilot') {
      // copilot 任务需要输入作业 URI
      if (!inputValue.trim()) {
        setStatusMessage('请输入作业链接')
        return
      }
    }

    if (task.id === 'ssscopilot') {
      const args = splitCopilotInputToArgs(inputValue)
      if (args.length !== 1) {
        setStatusMessage('保全派驻一次只能执行一个 SSS 作业 URI')
        return
      }
    }

    if (task.id === 'copilot' && !copilotSetInfo) {
      const firstArg = splitCopilotInputToArgs(inputValue)[0] || ''
      if (parseCopilotUri(firstArg)?.isSet) {
        await handlePreviewCopilotSetWithInput(inputValue)
        setStatusMessage('已恢复作业集进度，请确认待执行关卡后再次执行')
        return
      }
    }

    // 检查是否是作业集模式
    if (task.id === 'copilot' && copilotSetInfo?.type === 'set' && copilotSetInfo.copilots && copilotSetInfo.copilots.length > 0) {
      // 作业集模式：开始执行第一个作业
      const generation = beginExecution()
      await startCopilotSet(task, generation)
    } else {
      // 单个作业模式
      const generation = beginExecution()
      setStatusMessage(`正在执行: ${task.name}`)

      try {
        const args = buildCommandArgs(task)
        const result = await maaApi.executePredefinedTaskArgs(task.command, args, null, null, task.name, 'combat', true)

        if (!isCurrentExecution(generation)) return
        if (result.success) {
          setStatusMessage(`${task.name} 执行成功`, 'success')
        } else {
          setStatusMessage(`执行失败: ${maaApi.getErrorMessage(result)}`, 'error')
        }
      } catch (error) {
        if (!isCurrentExecution(generation)) return
        setStatusMessage(`网络错误: ${(error as Error).message}`, 'error')
      } finally {
        if (isCurrentExecution(generation)) {
          stopRequestedRef.current = false
          setIsSubmitting(false)
          setIsActiveStatus(false)
          stopRequestInFlightRef.current = false
          setIsStopping(false)
        }
      }
    }
  }

  const handleInputChange = (taskId: string, value: string) => {
    setTaskInputs(current => ({ ...current, [taskId]: value }))
    if (taskId === 'copilot') {
      setActivityPrefillSetId(null)
      setActivityFallback(false)
      setCopilotSearchResult(null)
      previewRequestRef.current += 1
      copilotSearchRequestRef.current += 1
      setIsLoadingSet(false)
      setIsSearchingCopilot(false)
      setCopilotSetInfo(null)
      if (!isRunning) {
        clearStatusMessage()
      }
    }
  }

  const handleAdvancedChange = (taskId: string, key: string, value: string | number | boolean) => {
    setAdvancedParams({
      ...advancedParams,
      [taskId]: {
        ...(advancedParams[taskId] || {}),
        [key]: value
      }
    })
  }

  const extractStageDisplay = (title: unknown, stageName: unknown): string | undefined => {
    const titleValue = typeof title === 'string' ? title : ''
    const match = titleValue.match(/(?:[A-Z]{1,4}-[A-Z]{1,3}-\d+|[A-Z]{1,4}-\d+|\d+-\d+)/i)
    if (match?.[0]) return match[0].toUpperCase()
    return typeof stageName === 'string' && stageName ? stageName : undefined
  }

  // 从作业内容中提取干员列表（包含固定干员和干员组）
  const extractOperators = (content: CopilotContent): string => {
    const opers = content.opers?.map(op => op.name) || []
    const groups = content.groups?.map(g => `[${g.name}]`) || []
    const allOpers = [...opers, ...groups]
    return allOpers.length > 0 ? allOpers.join('、') : '未知'
  }

  // 获取单个作业详情
  const unwrapApiPayload = (response: unknown): Record<string, unknown> | null => {
    if (!isRecord(response)) return null
    if (response.success === true && isRecord(response.data)) return response.data
    return response
  }

  const getCopilotContent = (response: unknown): CopilotContent | null => {
    const payload = unwrapApiPayload(response)
    const data = isRecord(payload?.data) ? payload.data : null
    if (payload?.status_code !== 200 || typeof data?.content !== 'string') return null
    try {
      const content: unknown = JSON.parse(data.content)
      return isCopilotContent(content) ? content : null
    } catch {
      return null
    }
  }

  const getCopilotSetIds = (response: unknown): number[] => {
    const payload = unwrapApiPayload(response)
    const data = isRecord(payload?.data) ? payload.data : null
    const rawIds = data?.copilot_ids
    return Array.isArray(rawIds) ? rawIds.map(id => Number(id)).filter(Number.isFinite) : []
  }

  const fetchCopilotDetail = async (copilotId: number): Promise<CopilotSetItem | null> => {
    try {
      const response = await maaApi.getCopilotInfo(String(copilotId))
      const content = getCopilotContent(response)
      if (content) {
        return {
          id: copilotId,
          name: content.doc?.title || '未命名作业',
          stage: content.stage_name,
          operators: extractOperators(content),
          uri: `prts://${copilotId}`
        }
      }
    } catch {
      // 忽略单个作业获取失败
    }
    return { id: copilotId, uri: `prts://${copilotId}` }
  }

  // 获取作业集详情（包含所有作业列表）
  const fetchCopilotSetDetails = async (setId: string): Promise<CopilotSetItem[]> => {
    try {
      const planResponse = await maaApi.getCopilotSetPlan(setId, normalizeRaidValue(advancedParams.copilot?.raid))
      const plan = unwrapApiPayload(planResponse)
      const items = Array.isArray(plan?.items) ? plan.items : []
      if (items.length > 0) {
        const entries = Array.isArray(plan?.entries) ? plan.entries.filter(isRecord) : []
        return items.flatMap((item, itemIndex): CopilotSetItem[] => {
          if (!isRecord(item)) return []
          return [{
            id: Number(item.id),
            name: typeof item.stage === 'string' && item.stage ? item.stage : `作业 #${String(item.id)}`,
            stage: typeof item.stage === 'string' ? item.stage : undefined,
            stageId: typeof item.stageId === 'string' ? item.stageId : undefined,
            presetFormation: Boolean(item.presetFormation),
            supportsRaid: item.supportsRaid !== false,
            completedModes: entries
              .filter(entry => entry.itemIndex === itemIndex && entry.completed)
              .map(entry => entry.mode as 'normal' | 'raid'),
            uri: `prts://${String(item.id)}`
          }]
        })
      }
      const data = await maaApi.getCopilotSet(setId)
      const copilotIds = getCopilotSetIds(data)
      if (copilotIds.length > 0) {
        // 并行获取所有作业详情
        const details = await Promise.all(copilotIds.map(id => fetchCopilotDetail(id)))
        return details.filter((item): item is CopilotSetItem => item !== null)
      }
    } catch {
      // 忽略错误
    }
    return []
  }

  // Read the current activity's stages and MAA navigation readiness. A failed
  // probe must not block the set preview; it only disables auto navigation.
  const fetchActivityNavigationContext = async (setId: string): Promise<ActivityNavigationContext | null> => {
    try {
      const result = await maaApi.getActivityPreflight()
      const data = result.success ? result.data : undefined
      const stages = Array.isArray(data?.activity?.stages)
        ? data.activity.stages.filter((stage): stage is string => typeof stage === 'string')
        : []
      return {
        setId,
        state: typeof data?.state === 'string' ? data.state : 'blocked',
        code: typeof data?.activity?.code === 'string' ? data.activity.code : null,
        name: typeof data?.activity?.name === 'string' ? data.activity.name : null,
        stages,
        specialStages: data?.navigation?.specialStages === true,
        reason: typeof data?.reason === 'string' ? data.reason : null
      }
    } catch {
      return null
    }
  }

  // Refresh in the background so the set preview is never blocked by activity
  // detection. A newer set load discards the stale response.
  const loadActivityNavigationContext = async (setId: string) => {
    const requestId = ++activityNavigationRequestRef.current
    const promise = fetchActivityNavigationContext(setId)
    activityNavigationInFlightRef.current = { setId, promise }
    const context = await promise
    if (activityNavigationRequestRef.current !== requestId) return
    activityNavigationInFlightRef.current = null
    setActivityNavigationContext(context)
  }

  // Resolve on demand for the execution click when the background refresh has
  // not finished yet, so a fast click still gets automatic navigation.
  const ensureActivityNavigationContext = async (setId: string): Promise<ActivityNavigationContext | null> => {
    if (activityNavigationContext?.setId === setId) return activityNavigationContext
    const inFlight = activityNavigationInFlightRef.current
    if (inFlight?.setId === setId) return inFlight.promise
    const context = await fetchActivityNavigationContext(setId)
    if (context) setActivityNavigationContext(context)
    return context
  }

  const applyCopilotUri = async (uri: string, options: { ignorePreviewGuard?: boolean } = {}) => {
    const normalizedUri = normalizeCopilotInput(uri).trim()
    setTaskInputs(prev => ({ ...prev, copilot: normalizedUri }))
    setCopilotSearchResult(null)
    setCopilotSetInfo(null)
    await handlePreviewCopilotSetWithInput(normalizedUri, options)
  }

  const handlePreviewCopilotSetWithInput = async (
    rawValue?: string,
    options: { ignorePreviewGuard?: boolean } = {}
  ) => {
    const requestId = ++previewRequestRef.current
    const isCurrentRequest = () => options.ignorePreviewGuard === true || previewRequestRef.current === requestId
    const rawInput = rawValue ?? (taskInputs['copilot'] || '')
    const firstToken = splitCopilotInputToArgs(rawInput)[0] || ''
    const parsedUri = parseCopilotUri(firstToken)

    if (!parsedUri) {
      setStatusMessage('请输入有效的作业 URI / 作业站链接（如: prts://26766 或 prts://s56593）')
      return
    }

    const copilotId = parsedUri.id
    const hasS = parsedUri.isSet
    setIsLoadingSet(true)
    setStatusMessage('正在获取作业信息...')

    try {
      if (hasS) {
        const copilots = await fetchCopilotSetDetails(copilotId)
        if (!isCurrentRequest()) return
        if (copilots.length > 0) {
          setCopilotSetInfo({
            type: 'set',
            id: copilotId,
            name: keepNumberWithUnit(`作业集 (${copilots.length} 个作业)`),
            note: '包含多个关卡，将按顺序执行',
            copilots,
            currentIndex: 0
          })
          restoreSelectedCopilots(copilotId, copilots)
          void loadActivityNavigationContext(copilotId)
          setStatusMessage(keepNumberWithUnit(`已加载作业集：${copilots.length} 个作业`))
        } else {
          setStatusMessage('作业集不存在或为空')
        }
      } else {
        const copilotData = await maaApi.getCopilotInfo(copilotId)
        if (!isCurrentRequest()) return
        const content = getCopilotContent(copilotData)
        if (content) {
          setCopilotSetInfo({
            type: 'single',
            id: copilotId,
            name: content.doc?.title || '未命名作业',
            stage: extractStageDisplay(content.doc?.title, content.stage_name),
            operators: extractOperators(content)
          })
          setStatusMessage(`已加载作业：${content.doc?.title || content.stage_name}`)
        } else {
          setStatusMessage('作业不存在')
        }
      }

    } catch (error) {
      if (isCurrentRequest()) setStatusMessage(`网络错误: ${(error as Error).message}`)
    } finally {
      if (isCurrentRequest()) setIsLoadingSet(false)
    }
  }

  const applyPrefillCopilotUri = useEffectEvent((uri: string) => {
    void applyCopilotUri(uri, { ignorePreviewGuard: true })
  })

  useEffect(() => {
    if (activeTab !== 'combat' || !configLoaded || !combatCopilotPrefill) return
    if (handledCombatPrefillRef.current === combatCopilotPrefill) return
    handledCombatPrefillRef.current = combatCopilotPrefill
    setCombatCopilotPrefill(null)
    if (combatCopilotPrefill.fallback) {
      setActivityFallback(true)
      setActivityPrefillSetId(null)
      setCopilotSetInfo(null)
      setTaskInputs(current => ({ ...current, copilot: '' }))
      setStatusMessage('当前活动没有可用作业集，已准备逐关作业，请点击立即执行。', 'warning')
      return
    }
    setActivityFallback(false)
    setActivityPrefillSetId(combatCopilotPrefill.setId)
    applyPrefillCopilotUri(`prts://s${combatCopilotPrefill.setId}`)
  }, [activeTab, combatCopilotPrefill, configLoaded, setCombatCopilotPrefill, setStatusMessage])

  const handleSearchParadox = async () => {
    if (isSearchingParadox) return
    if (!paradoxSearchName.trim()) {
      setStatusMessage('请输入干员名字')
      return
    }

    const requestId = ++paradoxSearchRequestRef.current
    const query = paradoxSearchName.trim()
    setIsSearchingParadox(true)
    setStatusMessage('正在搜索作业...')
    setParadoxSearchResult(null)

    try {
      const result = await searchParadoxCopilot(query)
      if (paradoxSearchRequestRef.current !== requestId) return

      // 适配新的响应格式：数据在 result.data 中
      const data: unknown = result.data || result

      if (result.success && isParadoxSearchResult(data) && data.copilots.length > 0) {
        setParadoxSearchResult(data)
        setStatusMessage(`找到 ${data.copilots.length} 个作业`)

        // 自动填充推荐作业
        const recommendedUri = data.recommended?.uri
        if (recommendedUri) {
          setTaskInputs(current => ({ ...current, paradoxcopilot: recommendedUri }))
        }
      } else {
        const errorMessage = isRecord(data) && typeof data.error === 'string' ? data.error : ''
        setStatusMessage(result.message || errorMessage || '未找到作业')
        setParadoxSearchResult(null)
      }
    } catch (error) {
      if (paradoxSearchRequestRef.current !== requestId) return
      setStatusMessage(`搜索失败: ${(error as Error).message}`)
      setParadoxSearchResult(null)
    } finally {
      if (paradoxSearchRequestRef.current === requestId) setIsSearchingParadox(false)
    }
  }

  // 搜索普通关卡作业
  const handleSearchCopilot = async (queryOverride?: string) => {
    if (isSearchingCopilot) return
    const query = (queryOverride ?? '').trim()
    if (!query) {
      setStatusMessage('请输入关卡名称')
      return
    }

    const requestId = ++copilotSearchRequestRef.current
    setIsSearchingCopilot(true)
    setStatusMessage('正在搜索作业...')
    setCopilotSearchResult(null)

    try {
      const result = await searchCopilot(query)
      if (copilotSearchRequestRef.current !== requestId) return

      // 适配新的响应格式：数据在 result.data 中
      const data: unknown = result.data || result

      if (result.success && isCopilotSearchResult(data) && data.copilots.length > 0) {
        setCopilotSearchResult(data)
        setStatusMessage(`找到 ${data.copilots.length} 个作业，请选择要使用的作业`)
      } else {
        const errorMessage = isRecord(data) && typeof data.error === 'string' ? data.error : ''
        setStatusMessage(result.message || errorMessage || '未找到作业')
        setCopilotSearchResult(null)
      }
    } catch (error) {
      if (copilotSearchRequestRef.current !== requestId) return
      setStatusMessage(`搜索失败: ${(error as Error).message}`)
      setCopilotSearchResult(null)
    } finally {
      if (copilotSearchRequestRef.current === requestId) setIsSearchingCopilot(false)
    }
  }

  const handleParadoxSearchNameChange = (value: string) => {
    paradoxSearchRequestRef.current += 1
    setIsSearchingParadox(false)
    setParadoxSearchName(value)
  }

  const handleCopilotSubmit = () => {
    const value = taskInputs.copilot || ''
    if (!value.trim() || isLoadingSet || isSearchingCopilot) return
    if (isCopilotLinkInput(value)) {
      void handlePreviewCopilotSetWithInput(value)
    } else {
      void handleSearchCopilot(value)
    }
  }

  const formatFormationLabel = (mode: FormationMode): string => {
    switch (mode) {
      case 'on':
        return '自动编队'
      case 'off':
        return '保留当前'
      default:
        return '自动决定'
    }
  }

  const formatRaidLabel = (value: unknown): string => {
    const raid = normalizeRaidValue(value)
    if (raid === 'raid') return '突袭模式'
    if (raid === 'both') return '普通+突袭'
    return '普通模式'
  }

  const formatSupportUsageLabel = (value: unknown): string => {
    switch (String(value || '0')) {
      case '1':
        return '缺一个时使用'
      case '2':
        return '指定助战'
      case '3':
        return '随机助战'
      default:
        return '不使用助战'
    }
  }

  const renderCopilotSettingsPanel = (task: CombatTask) => {
    const options = getAdvancedOptions(task.id)
    const advanced = advancedParams[task.id] || {}
    const optionByKey = new Map(options.map(option => [option.key, option]))
    const loopOption = optionByKey.get('loopTimes')
    const formationIndexOption = optionByKey.get('formationIndex')
    const supportUsageOption = optionByKey.get('supportUsage')
    const supportNameOption = optionByKey.get('supportName')
    const userAdditionalOption = optionByKey.get('userAdditional')
    const toggleOptions = options.filter(option => option.type === 'checkbox')
    const loopDisplay = String(advanced.loopTimes || '1').trim() || '1'

    const renderFieldControl = (option: CombatAdvancedOption | undefined) => {
      if (!option) return null
      const controlId = `combat-${task.id}-${option.key}`
      if (option.type === 'select' && option.options) {
        return (
          <div key={option.key} className="combat-field min-w-0">
            <label htmlFor={controlId} className="combat-field-label">{option.label}</label>
            <Select
              id={controlId}
              name={`maa-${task.id}-${option.key}`}
              value={(advanced[option.key] as string) || (option.options[0]?.value || '')}
              onChange={(value) => handleAdvancedChange(task.id, option.key, value)}
              options={option.options.map(opt => ({ value: opt.value, label: opt.label }))}
              className="min-w-0"
            />
          </div>
        )
      }
      return (
        <div key={option.key} className="combat-field min-w-0">
          <label htmlFor={controlId} className="combat-field-label">{option.label}</label>
          <Input
            id={controlId}
            type={option.type === 'number' ? 'number' : 'text'}
            name={`maa-${task.id}-${option.key}`}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={(advanced[option.key] as string) || ''}
            onChange={(next) => handleAdvancedChange(task.id, option.key, next)}
            placeholder={option.placeholder}
            clearable={option.type !== 'number'}
            clearLabel={`清空${option.label}`}
            className="w-full min-w-0"
          />
        </div>
      )
    }

    return (
      <SmoothPanel className="combat-settings-panel" surfaceClassName="combat-panel-surface">
        <div className="combat-panel-heading">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="combat-info-icon" aria-hidden="true">
              <Settings2 size={15} strokeWidth={1.9} />
            </span>
            <h5 className="combat-info-title">执行设置</h5>
            <span className="hidden truncate text-xs text-tertiary sm:inline">编队、模式、助战与运行开关</span>
          </div>
          <span className="combat-info-kind">
            {formatRaidLabel(advanced.raid)} · {keepNumberWithUnit(`${loopDisplay} 次`)}
          </span>
        </div>

        <div className="combat-settings-body app-single-screen-scroll">
          {/* 策略与编队参数（3 列网格） */}
          <section className="combat-settings-group" aria-label="策略与编队">
            <div className="combat-settings-grid-3">
              <div className="combat-field min-w-0">
                <label htmlFor="combat-copilot-formation" className="combat-field-label">编队</label>
                <Select
                  id="combat-copilot-formation"
                  name="maa-copilot-formation"
                  value={getFormationMode(task.id)}
                  onChange={(value) => setAutoFormation({ ...autoFormation, [task.id]: value as FormationMode })}
                  options={[
                    { value: 'auto', label: '自动决定' },
                    { value: 'on', label: '自动编队' },
                    { value: 'off', label: '保留当前编队' },
                  ]}
                  className="min-w-0"
                />
              </div>

              <div className="combat-field min-w-0">
                <label htmlFor="combat-copilot-raid" className="combat-field-label">模式</label>
                <Select
                  id="combat-copilot-raid"
                  name="maa-copilot-raid"
                  value={normalizeRaidValue(advanced.raid)}
                  onChange={(value) => handleAdvancedChange(task.id, 'raid', value)}
                  options={[
                    { value: 'normal', label: '普通模式' },
                    { value: 'raid', label: '突袭模式' },
                    { value: 'both', label: '普通+突袭' },
                  ]}
                  className="min-w-0"
                />
              </div>

              <div className="combat-field min-w-0">
                <label htmlFor="combat-copilot-set-mode" className="combat-field-label">作业集</label>
                <Select
                  id="combat-copilot-set-mode"
                  name="maa-copilot-set-mode"
                  value={copilotSetExecutionMode}
                  onChange={(value) => setCopilotSetExecutionMode(value as CopilotSetExecutionMode)}
                  options={[
                    { value: 'cli', label: '连续执行' },
                    { value: 'manual', label: '手动逐关' },
                  ]}
                  className="min-w-0"
                />
              </div>

              {renderFieldControl(loopOption)}
              {renderFieldControl(formationIndexOption)}
              {renderFieldControl(supportUsageOption)}
            </div>

            <div className="combat-settings-grid mt-2.5">
              {renderFieldControl(supportNameOption)}
              {renderFieldControl(userAdditionalOption)}
            </div>

            <p className="combat-settings-hint">
              {copilotSetExecutionMode === 'manual'
                ? '每关完成后暂停，请先在游戏中进入下一关界面，再点击“开始下一关”。'
                : showUnsupportedStageHint
                  ? '所选关卡属于 EX/特殊关卡，MAA 导航资源不支持自动进入；请先手动进入活动关卡地图，再点“立即执行”。'
                  : canAutoNavigateActivity
                    ? `已匹配当前活动${activityNavigationMatch.context?.name ? `「${activityNavigationMatch.context.name}」` : ''}的关卡；执行时会先重启游戏，再自动进入活动并选中关卡。`
                    : activityNavigationMatch.matched
                      ? (activityNavigationMatch.context?.reason || '这些关卡属于当前活动，但未找到自动导航资源；执行前请先手动进入活动关卡地图。')
                      : '作业集拆分执行时“自动决定”会启用自动编队；需要逐关确认时可切换为手动逐关。'}
            </p>
          </section>

          {/* 运行开关（2×2 网格） */}
          {toggleOptions.length > 0 && (
            <section className="combat-settings-group" aria-label="运行开关">
              <div className="combat-toggle-grid">
                {toggleOptions.map(option => {
                  const controlId = `combat-${task.id}-${option.key}`
                  const shortHelper = option.key === 'allowOneMissingOperator'
                    ? '活动缺 1 人时需配合上方助战模式'
                    : option.key === 'addTrust'
                      ? '自动补入未满信赖的干员'
                      : option.key === 'useSanityPotion'
                        ? '理智不足时自动使用理智药'
                        : option.helper
                  return (
                    <div key={option.key} className="combat-toggle-card">
                      <div className="min-w-0 flex-1">
                        <label htmlFor={controlId} className="block cursor-pointer text-xs font-medium text-primary">
                          {option.label}
                        </label>
                        {shortHelper && (
                          <p className="mt-0.5 truncate text-[11px] leading-4 text-tertiary" title={option.helper || shortHelper}>
                            {shortHelper}
                          </p>
                        )}
                      </div>
                      <Switch
                        id={controlId}
                        label={option.label}
                        checked={Boolean(advanced[option.key])}
                        onChange={(checked) => handleAdvancedChange(task.id, option.key, checked)}
                        compact
                      />
                    </div>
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
    const advanced = advancedParams.copilot || {}
    const loopDisplay = String(advanced.loopTimes || '1').trim() || '1'
    const isSet = copilotSetInfo?.type === 'set' && Boolean(copilotSetInfo.copilots?.length)
    const setCopilots = isSet ? copilotSetInfo!.copilots! : []
    const currentIndex = effectiveCurrentIndex
    const currentSetCopilot = isSet ? (setCopilots[currentIndex] || setCopilots[0]) : null
    const headerMeta = copilotSetInfo
      ? (copilotSetInfo.type === 'set'
        ? `prts://s${copilotSetInfo.id}${copilotSetInfo.note ? ` · ${copilotSetInfo.note}` : ''}`
        : `prts://${copilotSetInfo.id}`)
      : null

    return (
      <aside className="combat-info-column" aria-label="作业信息">
        <SmoothPanel
          className="combat-info-panel"
          surfaceClassName="combat-info-surface"
        >
          <div className="combat-info-header">
            <span className="combat-info-icon" aria-hidden="true">
              <Info size={15} strokeWidth={1.9} />
            </span>
            <h5 className="combat-info-title">作业信息</h5>
            {copilotSetInfo ? (
              <span className={`combat-info-kind${copilotSetInfo.type === 'set' ? ' is-set' : ''}`}>
                {copilotSetInfo.type === 'set' ? '作业集' : '单个作业'}
              </span>
            ) : (
              <span className="combat-info-kind">等待预览</span>
            )}
            {copilotSetInfo ? (
              <div className="ml-auto flex min-w-0 items-center gap-1.5">
                {headerMeta && (
                  <span className="combat-info-footer-meta hidden sm:inline font-mono">{headerMeta}</span>
                )}
                {currentSetCopilot && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0 text-xs"
                    onClick={() => focusCopilotListItem(currentIndex)}
                  >
                    定位
                  </Button>
                )}
                <Button
                  onClick={() => setCopilotSetInfo(null)}
                  variant="ghost"
                  size="sm"
                  className="shrink-0 text-xs"
                >
                  清除预览
                </Button>
              </div>
            ) : (
              <span className="ml-auto hidden truncate text-xs text-tertiary md:inline">
                预览作业后展示关卡进度与干员信息
              </span>
            )}
          </div>

          <div className="combat-info-body app-single-screen-scroll">
            {copilotSetInfo ? (
              isSet ? (
                (() => {
                  const total = setCopilots.length
                  const selectedCount = selectedCopilotIndexes.size
                  const completed = copilotSetResults.filter(r => r.success && selectedCopilotIndexes.has(r.index)).length
                  const operators = splitOperatorNames(currentSetCopilot?.operators)
                  const currentStage = currentSetCopilot?.stage || (currentSetCopilot ? `第 ${currentIndex + 1} 关` : '—')

                  return (
                    <div className="combat-info-stack">
                      <div className="combat-info-summary-row">
                        <CopilotMetricGrid items={[
                          { label: '作业数', value: total },
                          { label: '已选', value: `${selectedCount}/${total}` },
                          { label: '已完成', value: completed, tone: completed > 0 ? 'success' : undefined },
                          { label: '当前关卡', value: currentStage },
                        ]} />

                        {currentSetCopilot && (
                          <div className="combat-info-next-inline">
                            <span className="combat-info-metric-label">{isRunning ? '当前作业' : '下一作业'}</span>
                            <div className="combat-info-next-inline-value">
                              <span className="truncate font-semibold text-primary">
                                {currentSetCopilot.name || `作业 #${currentSetCopilot.id}`}
                              </span>
                              <span className="combat-info-uri shrink-0 text-[11px] text-tertiary">
                                prts://{currentSetCopilot.id}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      <CopilotOperatorChips operators={operators} />
                    </div>
                  )
                })()
              ) : (
                (() => {
                  const operators = splitOperatorNames(copilotSetInfo.operators)

                  return (
                    <div className="combat-info-stack">
                      <div className="combat-info-copilot-name truncate" title={copilotSetInfo.name}>{copilotSetInfo.name}</div>
                      <CopilotMetricGrid items={[
                        { label: '关卡', value: copilotSetInfo.stage || '—' },
                        { label: '干员', value: operators.length },
                        { label: '作业编号', value: `#${copilotSetInfo.id}` },
                        { label: '状态', value: '已加载' },
                      ]} />

                      <CopilotOperatorChips operators={operators} />
                    </div>
                  )
                })()
              )
            ) : (
              <div className="combat-info-idle-metrics">
                <div className="combat-overview-tile">
                  <span className="combat-info-metric-label">编队策略</span>
                  <span className="combat-info-metric-value">{formatFormationLabel(getFormationMode('copilot'))}</span>
                </div>
                <div className="combat-overview-tile">
                  <span className="combat-info-metric-label">作战模式</span>
                  <span className="combat-info-metric-value">{formatRaidLabel(advanced.raid)}</span>
                </div>
                <div className="combat-overview-tile">
                  <span className="combat-info-metric-label">循环次数</span>
                  <span className="combat-info-metric-value">{keepNumberWithUnit(`${loopDisplay} 次`)}</span>
                </div>
                <div className="combat-overview-tile">
                  <span className="combat-info-metric-label">助战策略</span>
                  <span className="combat-info-metric-value">{formatSupportUsageLabel(advanced.supportUsage)}</span>
                </div>
              </div>
            )}
          </div>
        </SmoothPanel>
      </aside>
    )
  }

  const renderCopilotPanel = () => (
    <div className="combat-mode-shell-body">
      {tasks.filter(task => task.id === 'copilot').map((task) => {
        const hasSet = copilotSetInfo?.type === 'set' && Boolean(copilotSetInfo.copilots?.length)
        const setList = hasSet ? copilotSetInfo!.copilots! : []
        const total = setList.length
        const pendingCount = selectedCopilotIndexes.size
        const completedCount = total - pendingCount
        const failedCount = copilotSetResults.filter(result => !result.success).length
        const nextIndex = hasSet ? setList.findIndex((_, idx) => selectedCopilotIndexes.has(idx)) : -1

        return (
          <div key={task.id} className="combat-mode-frame">
            {/* 顶部统一命令栏：标题 + 搜索/链接输入 + 立即执行 */}
            <Card smoothCorners padding="none" className="combat-task-card combat-command-card">
              <div className="combat-task-heading combat-command-bar flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="flex min-w-0 shrink-0 items-center gap-3">
                  <div className="combat-task-icon">
                    {task.icon}
                  </div>
                  <div className="min-w-0">
                    <TruncatedText as="h4" tooltip={task.name} className="text-base font-semibold text-primary">{task.name}</TruncatedText>
                    <p className="truncate text-xs text-tertiary">单作业 · 作业集 · 关卡搜索</p>
                  </div>
                </div>

                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <label htmlFor="combat-copilot-uri" className="sr-only">作业链接、本地路径或关卡名</label>
                  <Input
                    ref={copilotSearchInputRef}
                    id="combat-copilot-uri"
                    type="text"
                    name="maa-copilot-uri"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    inputMode="text"
                    placeholder="输入作业链接，或输入关卡名搜索"
                    clearLabel="清空作业链接或关卡名"
                    value={taskInputs[task.id] || ''}
                    onChange={(next) => handleInputChange(task.id, next)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
                      e.preventDefault()
                      handleCopilotSubmit()
                    }}
                    className="min-w-0 flex-1"
                    inputClassName="font-mono"
                  />
                  <Button
                    onClick={handleCopilotSubmit}
                    disabled={isLoadingSet || isSearchingCopilot || !taskInputs[task.id]?.trim()}
                    loading={isCopilotLinkInput(taskInputs[task.id] || '') ? isLoadingSet : isSearchingCopilot}
                    loadingText={isCopilotLinkInput(taskInputs[task.id] || '') ? '预览中' : '搜索中'}
                    variant="secondary"
                    size="md"
                    className="shrink-0 px-3.5"
                    aria-label={isCopilotLinkInput(taskInputs[task.id] || '') ? '预览作业' : '搜索关卡作业'}
                    icon={
                      !isLoadingSet && !isSearchingCopilot && (
                        isCopilotLinkInput(taskInputs[task.id] || '') ? (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Search className="h-4 w-4" strokeWidth={2} />
                        )
                      )
                    }
                  >
                    {!isLoadingSet && !isSearchingCopilot && (isCopilotLinkInput(taskInputs[task.id] || '') ? '预览' : '搜索')}
                  </Button>
                </div>

                {isRunning ? (
                  <Button
                    onClick={handleStopTask}
                    disabled={isStopping}
                    loading={isStopping}
                    loadingText="正在终止"
                    variant="danger"
                    size="md"
                    icon={!isStopping ? <Square size={14} fill="currentColor" aria-hidden="true" /> : undefined}
                    className="combat-task-run-button min-h-11 px-4 text-sm sm:px-5"
                  >
                    终止执行
                  </Button>
                ) : (
                  <Button
                    onClick={() => handleExecute(task)}
                    disabled={!automationAvailable || waitingForNextCopilot}
                    title={!automationAvailable ? unavailableMessage : waitingForNextCopilot ? '请先继续或取消当前作业集' : undefined}
                    variant="primary"
                    size="md"
                    icon={<Play size={15} fill="currentColor" aria-hidden="true" />}
                    className="combat-task-run-button min-h-11 px-4 text-sm sm:px-5"
                  >
                    立即执行
                  </Button>
                )}
              </div>

              {activityFallback && (
                <div role="status" className="status-warning mx-4 mb-3 flex min-h-11 items-center rounded-lg px-3 py-2 text-sm leading-5">
                  当前活动没有匹配的作业集，点击“立即执行”将按活动关卡逐关运行。
                </div>
              )}
            </Card>

            {/* 下方双列：左窄高作业队列轨 + 右宽信息与设置区 */}
            <div className="combat-mode-panels">
              {/* 左列：紧凑全高作业列表 / 搜索结果 / 单作业详情 */}
              <div className="combat-rail-column">
                <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                  <div className="combat-panel-heading">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="combat-info-icon" aria-hidden="true">
                        <List size={15} strokeWidth={1.9} />
                      </span>
                      <div className="min-w-0">
                        <h5 className="combat-info-title">
                          {copilotSearchResult?.copilots ? '搜索结果' : '作业列表'}
                        </h5>
                        {hasSet && !copilotSearchResult?.copilots && (
                          <p className="combat-panel-subtitle truncate">
                            {copilotSetResults.length > 0
                              ? keepNumberWithUnit(`本次已执行 ${copilotSetResults.length} 个`)
                              : keepNumberWithUnit(`共 ${total} 个作业`)}
                            {' · '}
                            {nextIndex >= 0 ? keepNumberWithUnit(`下次第 ${nextIndex + 1} 关`) : '已完成'}
                          </p>
                        )}
                      </div>
                    </div>

                    {copilotSearchResult?.copilots ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="shrink-0 text-xs"
                        onClick={() => setCopilotSearchResult(null)}
                      >
                        关闭
                      </Button>
                    ) : hasSet && !isRunning ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setResetProgressDialogOpen(true)}
                          disabled={isResettingProgress}
                          className="combat-list-action-btn text-xs text-secondary transition-colors hover:text-[var(--app-accent)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isResettingProgress ? '重置中' : '重置进度'}
                        </button>
                        <span className="h-3 w-px bg-[var(--app-border)]" />
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedCopilotIndexes.size === total) {
                              applySelectedCopilotIndexes(new Set(), copilotSetInfo!.id)
                            } else {
                              applySelectedCopilotIndexes(new Set(setList.map((_, idx) => idx)), copilotSetInfo!.id)
                            }
                          }}
                          className="combat-list-action-btn text-xs brand-text transition-colors hover:underline"
                        >
                          {selectedCopilotIndexes.size === total ? '清空待执行' : '全选待执行'}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="combat-job-list-section flex min-h-0 flex-1 flex-col">
                    {/* 搜索结果视图 */}
                    {copilotSearchResult && copilotSearchResult.copilots ? (
                      <div className="flex min-h-0 flex-1 flex-col">
                        <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                          <h6 id="combat-copilot-search-heading" className="text-xs font-semibold text-secondary">搜索结果</h6>
                          <span id="combat-copilot-search-count" className="shrink-0 whitespace-nowrap text-xs tabular-nums text-tertiary">
                            {copilotSearchResult.copilots.length} 个作业 · 点击预览
                          </span>
                        </div>
                        <p id="combat-copilot-search-hint" className="sr-only">选择结果后将预览作业</p>
                        <div className="combat-search-results-shell flex min-h-0 flex-1 flex-col">
                          <div
                            className="combat-search-results-scroll min-h-0 flex-1"
                            role="group"
                            aria-labelledby="combat-copilot-search-heading"
                            aria-describedby="combat-copilot-search-count combat-copilot-search-hint"
                          >
                            {copilotSearchResult.copilots.map((copilot, idx) => {
                              const resultTitle = copilot.title?.trim() || copilot.uri
                              const isRecommended = copilotSearchResult.recommended
                                ? copilot.uri === copilotSearchResult.recommended.uri
                                : idx === 0
                              return (
                                <button
                                  key={copilot.id}
                                  type="button"
                                  onClick={(event) => {
                                    const keyboardActivated = event.detail === 0
                                    setCopilotSearchResult(null)
                                    void applyCopilotUri(copilot.uri)
                                    if (keyboardActivated) {
                                      copilotSearchInputRef.current?.focus({ preventScroll: true })
                                    }
                                  }}
                                  className="group flex w-full shrink-0 items-start gap-2.5 rounded-[var(--app-radius-md)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--app-surface-muted)] active:bg-[var(--app-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] motion-reduce:transition-none"
                                >
                                  <span className="flex min-w-0 flex-1 flex-col">
                                    <span className="break-words text-sm font-semibold leading-5 text-primary">{resultTitle}</span>
                                    <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                      <span className="break-all font-mono text-[11px] leading-4 text-tertiary">{copilot.uri}</span>
                                      {isRecommended && (
                                        <span className="whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-4 brand-chip">推荐</span>
                                      )}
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
                        {/* 紧凑进度条 */}
                        <div className="mb-2.5 flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-md px-1.5 py-0.5 brand-chip">待 {pendingCount}</span>
                              <span className="rounded-md border border-[var(--app-border)] px-1.5 py-0.5 text-secondary">完成 {completedCount}</span>
                              {failedCount > 0 && (
                                <span className="rounded-md px-1.5 py-0.5 status-danger">失败 {failedCount}</span>
                              )}
                            </div>
                            <span className="tabular-nums text-tertiary">
                              {total > 0 ? Math.round((completedCount / total) * 100) : 0}%
                            </span>
                          </div>
                          <div className="h-1 overflow-hidden rounded-full bg-[var(--app-surface-muted)]">
                            <div
                              className="h-full bg-[var(--app-accent)] transition-all duration-300"
                              style={{ width: `${total > 0 ? (completedCount / total) * 100 : 0}%` }}
                            />
                          </div>
                        </div>

                        <CombatExecutionProgress run={runBelongsToSet ? currentRun : null} visible={runBelongsToSet} />

                        {/* 手动逐关提示卡 */}
                        {(() => {
                          const currentCopilot = setList[effectiveCurrentIndex] ?? null
                          return waitingForNextCopilot && currentCopilot && (
                            <div className="mb-2.5 rounded-lg border border-[var(--app-accent)] bg-[var(--app-accent-soft)] p-3">
                              <div className="mb-1.5 flex items-center justify-between">
                                <div className="flex items-center space-x-2">
                                  <span className="rounded px-2 py-0.5 text-xs font-medium brand-action">下一关</span>
                                  <span className="text-xs brand-text">第 {effectiveCurrentIndex + 1} / {total} 关</span>
                                </div>
                                <span className="font-mono text-xs brand-text">prts://{currentCopilot.id}</span>
                              </div>
                              <p className="text-sm font-medium text-primary">{currentCopilot.name || `作业 #${currentCopilot.id}`}</p>
                              <div className="mt-2.5 border-t border-[var(--app-border)] pt-2.5">
                                <p className="mb-2 text-xs brand-text">请在游戏中进入下一关界面后点击继续</p>
                                <div className="flex space-x-2">
                                  <Button
                                    onClick={handleStartNextCopilot}
                                    disabled={!automationAvailable}
                                    title={!automationAvailable ? unavailableMessage : undefined}
                                    variant="primary"
                                    size="md"
                                    fullWidth
                                  >
                                    开始下一关
                                  </Button>
                                  <Button onClick={handleCancelCopilotSet} variant="secondary" size="md">取消</Button>
                                </div>
                              </div>
                            </div>
                          )
                        })()}

                        {/* 紧凑纵向作业清单 */}
                        <div ref={copilotListRef} className="combat-job-list-scroll app-single-screen-scroll min-h-0 flex-1 divide-y divide-[var(--app-border)] overflow-hidden overflow-y-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-solid)]">
                          {setList.map((copilot, idx) => {
                            const runEntry = runResultByItem.get(idx)
                            const runEntryStatus = runEntry?.status
                            const hasRunEntry = Boolean(runEntry)
                            const isRunCurrent = runEntryStatus === 'running'
                            const isRunSuccess = runEntryStatus === 'success'
                            const isRunFailed = runEntryStatus === 'failed'
                            const isRunStopped = runEntryStatus === 'stopped'
                            const isRunSkipped = runEntryStatus === 'skipped'
                            const localCompleted = copilotSetResults.some(r => r.index === idx)
                            const localSuccess = copilotSetResults.find(r => r.index === idx)?.success
                            const isCompleted = hasRunEntry
                              ? (isRunSuccess || isRunFailed || isRunStopped || isRunSkipped)
                              : localCompleted
                            const isSuccess = hasRunEntry ? isRunSuccess : localSuccess
                            const isCurrent = hasRunEntry
                              ? isRunCurrent
                              : (effectiveCurrentIndex === idx && isRunning)
                            const isSelected = selectedCopilotIndexes.has(idx)
                            const isPersistedDone = !isSelected && !isCompleted
                            const isPastCurrent = !hasRunEntry
                              && isRunning
                              && copilotSetExecutionMode !== 'manual'
                              && isSelected
                              && effectiveCurrentIndex > idx
                            const isRunQuiet = isRunSkipped || isRunStopped
                            const battle = isRunCurrent ? validRunBattle : null
                            const statusLabel = hasRunEntry
                              ? (isRunCurrent
                                ? '执行中'
                                : isRunSuccess
                                  ? '已完成'
                                  : isRunFailed
                                    ? '待重试'
                                    : isRunStopped
                                      ? '已终止'
                                      : isRunSkipped
                                        ? '已完成/跳过'
                                        : '待执行')
                              : isCurrent
                                ? '执行中'
                                : isCompleted
                                  ? (isSuccess ? '已完成' : '待重试')
                                  : isPastCurrent
                                    ? '已完成'
                                    : isPersistedDone
                                      ? '已完成/跳过'
                                      : '待执行'
                            const statusMarkStatus = hasRunEntry
                              ? (isRunCurrent
                                ? 'running'
                                : isRunSuccess
                                  ? 'done'
                                  : isRunFailed
                                    ? 'failed'
                                    : isRunStopped
                                      ? 'cancelled'
                                      : isRunSkipped
                                        ? 'done'
                                        : 'pending')
                              : isCurrent
                                ? 'running'
                                : isCompleted
                                  ? (isSuccess ? 'done' : 'failed')
                                  : isPastCurrent
                                    ? 'done'
                                    : isPersistedDone
                                      ? 'done'
                                      : 'pending'
                            const statusMarkColor = hasRunEntry
                              ? (isRunCurrent
                                ? 'var(--app-accent)'
                                : isRunFailed
                                  ? 'var(--app-danger)'
                                  : isRunStopped
                                    ? 'var(--app-warning-text)'
                                    : isRunSuccess || isRunSkipped
                                      ? 'var(--app-text-soft)'
                                      : isSelected
                                        ? 'var(--app-accent)'
                                        : 'var(--app-text-muted)')
                              : isCurrent
                                ? 'var(--app-accent)'
                                : isCompleted && !isSuccess
                                  ? 'var(--app-danger)'
                                  : isPastCurrent
                                    ? 'var(--app-text-soft)'
                                    : isSelected
                                      ? 'var(--app-accent)'
                                      : isPersistedDone
                                        ? 'var(--app-text-soft)'
                                        : 'var(--app-text-muted)'

                            const displayTitle = copilot.name?.trim() || copilot.stage?.trim() || `作业 #${copilot.id}`
                            const distinctStage = copilot.stage?.trim() && copilot.stage.trim() !== displayTitle
                              ? copilot.stage.trim()
                              : null

                            const handleToggleSelect = () => {
                              const newSet = new Set(selectedCopilotIndexes)
                              if (newSet.has(idx)) {
                                newSet.delete(idx)
                              } else {
                                newSet.add(idx)
                              }
                              applySelectedCopilotIndexes(newSet, copilotSetInfo!.id)
                            }

                            return (
                              <div key={`${copilot.id}-${idx}`} data-copilot-index={idx} data-copilot-item-index={idx} className={`combat-job-row flex items-center justify-between gap-2 px-1.5 text-xs transition-colors ${
                                isCurrent ? 'bg-[var(--app-accent-soft)]' :
                                isCompleted && !isRunQuiet ? (isSuccess ? 'bg-[color-mix(in_srgb,var(--app-success)_10%,transparent)]' : 'bg-[color-mix(in_srgb,var(--app-danger)_10%,transparent)]') :
                                isPersistedDone || isRunQuiet ? 'bg-[var(--app-surface-muted)] opacity-70' :
                                'hover:bg-[var(--app-surface-muted)]'
                              }`}>
                                <div className="flex min-w-0 flex-1 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={handleToggleSelect}
                                    disabled={isRunning}
                                    aria-pressed={isSelected}
                                    aria-label={`${isSelected ? '取消选择' : '选择'}第 ${idx + 1} 个作业`}
                                    className={`combat-job-check flex shrink-0 items-center justify-center rounded-lg transition-colors ${isRunning ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-[var(--app-accent-soft)]'}`}
                                  >
                                    <span className={`flex h-4 w-4 items-center justify-center rounded border ${
                                        isSelected
                                          ? 'border-[var(--app-accent)] bg-[var(--app-accent)] text-white'
                                          : 'border-[var(--app-border-strong)] bg-[var(--app-surface-solid)]'
                                      }`}>
                                      {isSelected && (
                                        <Check className="w-3 h-3" aria-hidden="true" />
                                      )}
                                    </span>
                                  </button>
                                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                    {distinctStage && (
                                      <span className="shrink-0 rounded bg-[var(--app-surface-muted)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-secondary">
                                        {distinctStage}
                                      </span>
                                    )}
                                    <TruncatedText
                                      as="span"
                                      className="font-medium text-primary"
                                      triggerClassName="flex-1 min-w-0"
                                      tooltip={displayTitle}
                                    >
                                      {displayTitle}
                                    </TruncatedText>
                                    {copilot.presetFormation && (
                                      <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] brand-chip">预设编队</span>
                                    )}
                                    {copilot.completedModes?.map(mode => (
                                      <span key={mode} className="shrink-0 rounded px-1.5 py-0.5 text-[10px] status-success">
                                        {mode === 'raid' ? '突袭完成' : '普通完成'}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-2 pr-1">
                                  <StatusMark
                                    status={statusMarkStatus}
                                    label={battle ? `执行中 · ${battle.kills}/${battle.total}` : statusLabel}
                                    progress={battle ? battle.kills / battle.total : undefined}
                                    size={14}
                                    fontSize={11}
                                    strokeWidth={2}
                                    color={statusMarkColor}
                                    doneColor={isRunSkipped || isRunStopped || (isPersistedDone && !hasRunEntry)
                                      ? 'var(--app-text-soft)'
                                      : 'var(--app-success)'}
                                    errorColor="var(--app-danger)"
                                    className="shrink-0"
                                  />
                                  <span className="hidden font-mono text-[11px] text-tertiary xl:inline">prts://{copilot.id}</span>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </>
                    ) : copilotSetInfo?.type === 'single' ? (
                      <div className="app-single-screen-scroll flex flex-1 flex-col justify-between gap-4 py-1">
                        <SingleCopilotSummary info={copilotSetInfo} />
                        <div className="combat-format-list" aria-label="快速切换方式">
                          <div className="combat-format-row">
                            <span className="combat-format-title">切换作业集</span>
                            <span className="combat-format-desc font-mono">prts://s编号</span>
                          </div>
                          <div className="combat-format-row">
                            <span className="combat-format-title">按关卡搜索</span>
                            <span className="combat-format-desc">顶部输入关卡名</span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="combat-empty-guide flex flex-1 flex-col justify-between gap-4 py-2">
                        <EmptyState
                          compact
                          className="combat-job-empty flex-1"
                          icon={<FileText size={24} strokeWidth={1.7} />}
                          title="等待作业"
                          description="在顶部输入链接即可预览，本地作业可直接执行。"
                        />
                        <div className="combat-format-list" aria-label="支持的输入方式">
                          <div className="combat-format-row">
                            <span className="combat-format-title">单作业链接</span>
                            <span className="combat-format-desc font-mono">maa:// · prts://</span>
                          </div>
                          <div className="combat-format-row">
                            <span className="combat-format-title">作业集链接</span>
                            <span className="combat-format-desc font-mono">prts://s编号</span>
                          </div>
                          <div className="combat-format-row">
                            <span className="combat-format-title">关卡名搜索</span>
                            <span className="combat-format-desc">1-7 · EX-8</span>
                          </div>
                          <div className="combat-format-row">
                            <span className="combat-format-title">本地 JSON</span>
                            <span className="combat-format-desc">填绝对路径</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </SmoothPanel>
              </div>

              {/* 右列：宽版作业信息 + 宽版 3 列执行设置 */}
              <div className="combat-workspace-column">
                {renderCopilotInfoPanel()}
                {renderCopilotSettingsPanel(task)}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )

  const renderSpecialPanel = (mode: CombatMode) => (
    <div className="combat-mode-shell-body">
      {tasks.filter(task => task.id === mode && task.id !== 'copilot').map((task) => {
        const taskUris = splitCopilotInputToArgs(taskInputs[task.id] || '')
        const isParadox = task.id === 'paradoxcopilot'
        const isSss = task.id === 'ssscopilot'
        const recommendedParadox = paradoxSearchResult?.copilots?.[0]
        const sssLoopOption = isSss ? getAdvancedOptions(task.id).find(option => option.key === 'loopTimes') : undefined
        const sssLoopValue = String(advancedParams.ssscopilot?.loopTimes || '1').trim() || '1'
        const sssReadyState = taskUris.length === 0
          ? { label: '待填写', tone: undefined as 'success' | 'danger' | undefined }
          : taskUris.length === 1
            ? { label: '已就绪', tone: 'success' as const }
            : { label: '超出上限', tone: 'danger' as const }

        const handleRemoveParadoxUri = (removeIndex: number) => {
          const next = taskUris.filter((_, idx) => idx !== removeIndex).join('\n')
          handleInputChange(task.id, next)
        }

        return (
          <div key={task.id} className="combat-mode-frame">
            {/* 顶部统一命令栏 */}
            <Card smoothCorners padding="none" className="combat-task-card combat-command-card">
              <div className="combat-task-heading combat-command-bar flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 shrink-0 items-center gap-3">
                  <div className="combat-task-icon">
                    {task.icon}
                  </div>
                  <div className="min-w-0">
                    <TruncatedText as="h4" tooltip={task.name} className="text-base font-semibold text-primary">{task.name}</TruncatedText>
                    <p className="truncate text-xs text-tertiary">{task.description}</p>
                  </div>
                </div>

                {isParadox && (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <label htmlFor="combat-paradox-operator" className="sr-only">搜索悖论模拟干员</label>
                    <Input
                      id="combat-paradox-operator"
                      type="text"
                      name="maa-paradox-operator"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="输入干员名搜索（如古米、能天使）"
                      clearLabel="清空干员搜索"
                      value={paradoxSearchName}
                      onChange={(next) => handleParadoxSearchNameChange(next)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229 || isSearchingParadox || !paradoxSearchName.trim()) return
                        e.preventDefault()
                        void handleSearchParadox()
                      }}
                      className="min-w-0 flex-1"
                    />
                    <Button
                      onClick={handleSearchParadox}
                      disabled={isSearchingParadox || !paradoxSearchName.trim()}
                      loading={isSearchingParadox}
                      variant="secondary"
                      size="md"
                      className="shrink-0 px-3.5"
                      icon={!isSearchingParadox ? <Search className="h-4 w-4" strokeWidth={2} /> : undefined}
                    >
                      {!isSearchingParadox && '搜索'}
                    </Button>
                  </div>
                )}

                {isRunning ? (
                  <Button
                    onClick={handleStopTask}
                    disabled={isStopping}
                    loading={isStopping}
                    loadingText="正在终止"
                    variant="danger"
                    size="md"
                    icon={!isStopping ? <Square size={14} fill="currentColor" aria-hidden="true" /> : undefined}
                    className="combat-task-run-button min-h-11 px-4 text-sm sm:px-5"
                  >
                    终止执行
                  </Button>
                ) : (
                  <Button
                    onClick={() => handleExecute(task)}
                    disabled={!automationAvailable || waitingForNextCopilot}
                    title={!automationAvailable ? unavailableMessage : waitingForNextCopilot ? '请先继续或取消当前作业集' : undefined}
                    variant="primary"
                    size="md"
                    icon={<Play size={15} fill="currentColor" aria-hidden="true" />}
                    className="combat-task-run-button min-h-11 px-4 text-sm sm:px-5"
                  >
                    立即执行
                  </Button>
                )}
              </div>
            </Card>

            {/* 下方双列：左窄轨（概览 / 干员搜索结果）+ 右宽区（作业输入与配置） */}
            <div className="combat-mode-panels">
              <div className="combat-rail-column">
                {isParadox ? (
                  <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                    <div className="combat-panel-heading">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="combat-info-icon" aria-hidden="true">
                          <Search size={15} strokeWidth={1.9} />
                        </span>
                        <h5 className="combat-info-title">干员搜索结果</h5>
                      </div>
                      <span className="combat-info-kind">
                        {paradoxSearchResult?.copilots
                          ? keepNumberWithUnit(`${paradoxSearchResult.copilots.length} 个`)
                          : task.command}
                      </span>
                    </div>

                    <div className="combat-settings-body app-single-screen-scroll flex flex-1 flex-col">
                      {paradoxSearchResult && paradoxSearchResult.copilots ? (
                        <div className="flex min-h-0 flex-1 flex-col gap-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium brand-text">{paradoxSearchResult.operator}</span>
                            <span className="text-tertiary">{paradoxSearchResult.copilots.length} 个作业 · 点击填入</span>
                          </div>
                          <div className="divide-y divide-[var(--app-border)] overflow-hidden rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-solid)]">
                            {paradoxSearchResult.copilots.slice(0, 14).map((copilot, idx) => {
                              const stars = Math.min(5, Math.max(1, Math.ceil(copilot.hotScore)))
                              return (
                                <button
                                  key={copilot.id}
                                  type="button"
                                  onClick={() => {
                                    setTaskInputs({ ...taskInputs, paradoxcopilot: copilot.uri })
                                  }}
                                  className="min-h-11 w-full px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--app-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
                                >
                                  <div className="flex min-w-0 items-center justify-between gap-2">
                                    <span className="truncate font-mono brand-text">{copilot.uri}</span>
                                    {idx === 0 && (
                                      <span className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium brand-chip">推荐</span>
                                    )}
                                  </div>
                                  <div className="mt-1 flex items-center space-x-2 text-secondary">
                                    <span>浏览 {copilot.views.toLocaleString()}</span>
                                    <span>/</span>
                                    <div className="flex items-center">
                                      {[...Array(stars)].map((_, i) => (
                                        <StarFilled key={i} className="h-3 w-3 brand-text" aria-hidden="true" />
                                      ))}
                                    </div>
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      ) : (
                        <EmptyState
                          compact
                          className="flex-1"
                          icon={<Search size={22} strokeWidth={1.7} />}
                          title="搜索干员作业"
                          description="在顶部输入干员名即可检索热门悖论模拟作业并一键填入。"
                        />
                      )}
                    </div>

                    <div className="combat-panel-footer-meta">
                      <span className="text-tertiary">命令 <span className="font-mono brand-text">{task.command}</span></span>
                      <span className="truncate text-secondary">
                        {recommendedParadox
                          ? `推荐 ${recommendedParadox.uri}`
                          : `输入 ${taskUris.length ? `${taskUris.length} 项` : '待填写'}`}
                      </span>
                    </div>
                  </SmoothPanel>
                ) : (
                  <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                    <div className="combat-panel-heading">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="combat-info-icon" aria-hidden="true">
                          <Info size={15} strokeWidth={1.9} />
                        </span>
                        <h5 className="combat-info-title">执行概览</h5>
                      </div>
                      <span className="combat-info-kind font-mono">{task.command}</span>
                    </div>

                    <div className="combat-settings-body app-single-screen-scroll">
                      <div className="combat-overview-grid">
                        <div className="combat-overview-tile">
                          <span className="combat-info-metric-label">作业数量</span>
                          <span className={`combat-info-metric-value${taskUris.length > 1 ? ' is-danger' : ''}`}>
                            {taskUris.length} / 1
                          </span>
                        </div>
                        <div className="combat-overview-tile">
                          <span className="combat-info-metric-label">循环次数</span>
                          <span className="combat-info-metric-value">{keepNumberWithUnit(`${sssLoopValue} 次`)}</span>
                        </div>
                        <div className="combat-overview-tile">
                          <span className="combat-info-metric-label">当前状态</span>
                          <span className={`combat-info-metric-value${sssReadyState.tone === 'success' ? ' is-success' : sssReadyState.tone === 'danger' ? ' is-danger' : ''}`}>
                            {sssReadyState.label}
                          </span>
                        </div>
                        <div className="combat-overview-tile">
                          <span className="combat-info-metric-label">执行命令</span>
                          <span className="combat-info-metric-value font-mono">{task.command}</span>
                        </div>
                      </div>

                      <div className="combat-settings-group">
                        <h6 className="mb-2 text-xs font-semibold text-secondary">使用说明</h6>
                        <div className="combat-toggle-list">
                          <div className="combat-guide-row">
                            <span className="text-xs font-medium text-primary">单次仅支持一个 URI</span>
                            <p className="mt-0.5 text-xs leading-5 text-tertiary">保全派驻每次执行 1 份 SSS 作业，输入多行时会自动提示校验。</p>
                          </div>
                          <div className="combat-guide-row">
                            <span className="text-xs font-medium text-primary">支持多种作业来源</span>
                            <p className="mt-0.5 text-xs leading-5 text-tertiary">支持 maa://、prts:// 链接、作业站网址或本机 JSON 文件路径。</p>
                          </div>
                          <div className="combat-guide-row">
                            <span className="text-xs font-medium text-primary">支持多轮连续刷取</span>
                            <p className="mt-0.5 text-xs leading-5 text-tertiary">在右侧底部填写循环次数即可自动连续执行多轮保全派驻。</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </SmoothPanel>
                )}
              </div>

              {/* 右列：作业输入与设置 / 已识别队列 */}
              <div className="combat-workspace-column">
                <SmoothPanel className="combat-settings-panel" surfaceClassName="combat-panel-surface">
                  <div className="combat-panel-heading">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="combat-info-icon" aria-hidden="true">
                        <FileText size={15} strokeWidth={1.9} />
                      </span>
                      <h5 className="combat-info-title">作业输入</h5>
                    </div>
                    <div className="flex items-center gap-2">
                      {taskUris.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleInputChange(task.id, '')}
                          className="text-xs"
                        >
                          清空
                        </Button>
                      )}
                      <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] ${isSss && taskUris.length > 1 ? 'status-danger' : 'brand-chip'}`}>
                        {isSss ? `${taskUris.length}/1 URI` : `${taskUris.length} 个 URI`}
                      </span>
                    </div>
                  </div>

                  <div className="combat-special-body flex min-h-0 flex-1 flex-col">
                    <div className={`combat-special-editor flex flex-col ${isSss ? 'min-h-0 flex-1' : 'shrink-0'}`}>
                      <label htmlFor={`combat-${task.id}-uris`} className="sr-only">
                        {task.name}作业链接或本地路径
                      </label>
                      <textarea
                        id={`combat-${task.id}-uris`}
                        name={`maa-${task.id}-uris`}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder={
                          isSss
                            ? `${task.placeholder}\n一次只支持一个 SSS 作业 URI`
                            : `${task.placeholder}\n支持多行，每行一个作业 URI`
                        }
                        value={taskInputs[task.id] || ''}
                        onChange={(e) => handleInputChange(task.id, e.target.value)}
                        rows={isSss ? 6 : 4}
                        className={`app-native-control w-full resize-none rounded-lg px-4 py-3 font-mono text-sm font-medium text-primary control-surface focus-visible:outline-none ${isSss ? 'min-h-36 flex-1' : ''}`}
                      />
                      {isSss && taskUris.length > 1 && (
                        <div className="mt-2.5 rounded-lg border border-transparent px-3 py-2 text-xs status-danger">
                          保全派驻当前只会执行一个 SSS 作业 URI。
                        </div>
                      )}
                    </div>

                    {isSss && sssLoopOption && (
                      <div className="combat-special-footer-bar">
                        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_10rem] sm:items-center">
                          <div className="min-w-0">
                            <label htmlFor={`combat-${task.id}-${sssLoopOption.key}`} className="block text-sm font-medium text-primary">
                              {sssLoopOption.label}
                            </label>
                            <p className="mt-0.5 text-xs text-tertiary">连续刷取轮数，默认执行 1 轮。</p>
                          </div>
                          <Input
                            id={`combat-${task.id}-${sssLoopOption.key}`}
                            type="number"
                            name={`maa-${task.id}-${sssLoopOption.key}`}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            value={(advancedParams[task.id]?.loopTimes as string) || ''}
                            onChange={(next) => handleAdvancedChange(task.id, 'loopTimes', next)}
                            placeholder={sssLoopOption.placeholder}
                            clearable={false}
                            className="w-full min-w-0"
                          />
                        </div>
                      </div>
                    )}

                    {isParadox && (
                      <div className="combat-paradox-queue flex min-h-0 flex-1 flex-col">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <h5 className="flex items-center gap-2 text-sm font-semibold text-primary">
                            <List className="h-4 w-4 brand-text" aria-hidden="true" />
                            <span>已识别队列</span>
                          </h5>
                          <span className="text-xs tabular-nums text-tertiary">{keepNumberWithUnit(`${taskUris.length} 项`)}</span>
                        </div>
                        {taskUris.length > 0 ? (
                          <div className="app-single-screen-scroll min-h-0 flex-1 divide-y divide-[var(--app-border)] overflow-y-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-solid)]">
                            {taskUris.map((uri, idx) => (
                              <div key={`${uri}-${idx}`} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="shrink-0 font-mono text-tertiary">#{idx + 1}</span>
                                  <span className="truncate font-mono text-primary" title={uri}>{uri}</span>
                                </div>
                                <IconButton
                                  icon={<X className="h-3.5 w-3.5" aria-hidden="true" />}
                                  onClick={() => handleRemoveParadoxUri(idx)}
                                  variant="ghost"
                                  size="sm"
                                  title="移除此作业"
                                  aria-label={`移除第 ${idx + 1} 个作业`}
                                />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <EmptyState
                            compact
                            className="flex-1"
                            icon={<Puzzle size={22} strokeWidth={1.7} />}
                            title="等待作业输入"
                            description="每行填写一个作业 URI，或在顶部搜索干员后从左侧结果一键填入。"
                          />
                        )}
                      </div>
                    )}
                  </div>
                </SmoothPanel>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <>
      <div className="app-page combat-page ios-workspace-page" data-workbench-tasks {...combatTrack.handlers}>
        <div className="app-stack-section">
          <PageHeader
            title="自动战斗"
            subtitle="支持单作业、作业集、保全派驻、悖论模拟与链接识别"
            mobileLayout="inline"
            actions={<FloatingStatusIndicator />}
          />

          {configSyncError && (
            <div
              role="alert"
              className="status-warning flex min-h-11 flex-wrap items-center justify-between gap-4 rounded-lg px-3 py-2 text-sm leading-5"
            >
              <span className="min-w-0 flex-1">{configSyncError}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                loading={isRetryingConfigSave}
                loadingText="同步中"
                onClick={() => void handleRetryConfigSave()}
                className="min-h-11 shrink-0"
              >
                重新同步
              </Button>
            </div>
          )}

          <div
            className="combat-mode-shell"
            data-theme={theme === 'system' ? undefined : theme}
          >
            <GlassSegmented
              options={combatModeOptions.map(({ title, icon }) => ({ label: title, icon }))}
              value={activeCombatModeIndex}
              onChange={(index) => {
                if (combatTrack.isAnimating()) return
                const nextMode = combatModeOptions[index]?.id
                if (nextMode) setActiveCombatMode(nextMode)
              }}
              aria-label="作业类型"
              className="combat-mode-segmented"
            />
          </div>

          <div className="combat-workspace-layout" data-combat-mode={activeCombatMode}>
            <div className="combat-workspace-main">
              <SwipeModePager track={combatTrack} index={activeCombatModeIndex} className="combat-mode-pager">
                {combatModeOptions.map(option => (
                  <div key={option.id} className="combat-mode-slide-body">
                    {option.id === 'copilot' ? renderCopilotPanel() : renderSpecialPanel(option.id)}
                  </div>
                ))}
              </SwipeModePager>
            </div>
          </div>
        </div>
      </div>
      <ConfirmDialog
        isOpen={resetProgressDialogOpen}
        onClose={() => setResetProgressDialogOpen(false)}
        onConfirm={resetCopilotSetProgress}
        title="重置作业集进度？"
        message="已记录的通关进度会被清除，下次将从第一关重新开始。"
        confirmText="确认重置"
        variant="danger"
      />
    </>
  )
}
