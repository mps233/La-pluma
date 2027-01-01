import { getErrorMessage } from '@/utils/errorMessage'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Activity, Bot, CheckCircle2, ChevronRight, Compass, ElitePhaseIcon, FlaskConical, MasteryPipsIcon, Play, Plus, Puzzle, RefreshCw, ServerOff, ShieldCheck, Sparkles, Swords, Target, WifiOff } from '@/icons'
import { getActivityBannerUrl, getActivityLogoUrl, getItemIconUrl, getMaintenanceStatus, getMasteryStatus, getModuleQueue, getOpenTodayStages, getTodayDrops, getTrainingQueue, maaApi, updateMaintenanceSettings } from '../services/api'
import type { MaintenanceStatus } from '@/types/components'
import { getOperatorAvatarUrl } from '../services/operatorQuotes'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import Icons from './Icons'
import { PageHeader, Card, Button, SmoothPanel, Switch, CjkText, TruncatedText, ActivityIndicator } from './common'
import { DashboardPageSkeleton, DeviceTelemetryStripSkeleton, SkeletonGate } from '@/components/skeleton'
import { GlassActionButton, ReactBitsGlassButton } from '@/components/glass'
import {
  SpringCard,
  SpringLayoutGroup,
  SpringPresence,
  SpringReflow,
  useBreakpointReflowKey,
  useMediaQuery,
} from '@/components/motion'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { useDashboardFlowLayout } from '../hooks/useDashboardFlowLayout'
import { SanityHeroDial, SanityLiquidBackdrop } from './DashboardSanityHero'
import DashboardPreviewEntry from './DashboardPreviewEntry'
import DeviceTelemetryStrip from './DeviceTelemetryStrip'
import { formatActivityCompactBadge, formatActivityEndDate, formatActivitySubtitle, getActivityCardTone } from '../utils/activitySummary'
import { keepNumberWithUnit } from '../utils/typography'
import { formatExecutionModeLabel, resolveRunCurrentMode } from '../utils/copilotDifficulty'
import { formatExecutionSummary, getExecutionLastTask } from '../utils/executionSummary'
import { buildDashboardFeed, extractScheduleEvents, type DashboardFeedTarget } from '../utils/dashboardFeed'
import { masteryActiveItem, masteryStateText } from '../utils/masteryIsland'
import { TRAINING_PLAN_APPLIED_EVENT, getTrainingPlanAppliedRevision } from '../utils/trainingPlanSync'
import { computeLiveSanity, liveSanityFromProjection } from '../utils/sklandSanity'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useMaaSanity } from '../hooks/useMaaSanity'
import { useShallow } from 'zustand/react/shallow'
import { useDashboardStore, useMasteryStore, useRunStore, useSklandStore, useStatusStore, useUIStore, type DashboardBusinessSnapshot, type DropSummaryItem, type TrainingSummaryOperator, type TrainingSummaryTrackData } from '@/state'
import { isActiveRunState } from '@/types/run'
import { probeBackendAvailability } from '../hooks/useBackendStatusMonitor'
import { hasSeenOnboarding, markOnboardingSeen } from '../utils/onboarding'
import { asRecordArray, asStageSummaryArray, firstString, isRecord, isValidActivityCompletion, normalizeActivityCompletion, toOptionalTimestamp } from '../utils/dashboardData'

const OnboardingDialog = lazy(() => import('./OnboardingDialog'))
export const DASHBOARD_REFRESH_INTERVAL_MS = 5 * 60 * 1000
const DASHBOARD_REFLOW_QUERIES = [
  '(min-height: 1080px) and (max-aspect-ratio: 11/10)',
  '(min-height: 1440px) and (max-aspect-ratio: 4/5)',
] as const

const resolveDoctorAvatarCharId = (avatarType?: string, avatarId?: string, secretaryCharId?: string): string | null => {
  if (secretaryCharId && secretaryCharId.startsWith('char_')) return secretaryCharId
  if (avatarId && avatarId.startsWith('char_')) return avatarId
  if (avatarType === 'ASSISTANT' && avatarId) return avatarId
  return null
}

const formatRunningProgress = (step?: number | null, total?: number | null, message?: string | null): string => {
  if (typeof step === 'number' && Number.isFinite(step) && step > 0 && typeof total === 'number' && Number.isFinite(total) && total > 0) {
    return `第 ${Math.trunc(step)} / ${Math.trunc(total)} 步`
  }
  if (typeof message === 'string') {
    const match = message.match(/[（(]\s*(\d+)\s*\/\s*(\d+)\s*[）)]/)
    if (match) return `第 ${match[1]} / ${match[2]} 步`
  }
  return ''
}

const normalizeFlowTaskTitle = (raw: string, compact: boolean): string => {
  let title = raw.trim().replace(/^正在执行[:：]\s*/, '')
  if (/^startup$/i.test(title)) title = '启动游戏'
  if (/^(?:今日流程|定时任务)\s+\S+/.test(title)) title = '今日流程'
  if (compact && title === '自动战斗作业') return '自动战斗'
  return title
}

const extractDropItems = (list: unknown): DropSummaryItem[] | null => {
  if (!Array.isArray(list) || list.length === 0) return null
  return list.slice(0, 4).map(item => {
    const e = isRecord(item) ? item : {}
    const name = firstString(e.name, e.itemName) || '材料'
    const rawCount = Number(e.count)
    const count = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 1
    const iconId = e.iconId != null && String(e.iconId).trim() !== '' ? String(e.iconId).trim() : undefined
    return iconId ? { name, count, iconId } : { name, count }
  })
}

const formatDropItems = (items: DropSummaryItem[] | null): string | null =>
  items && items.length > 0 ? items.map(i => `${i.name}×${i.count}`).join('、') : null

const resolveModuleShortBadge = (mod: Record<string, unknown> | null): string => {
  if (!mod) return '模'
  const typeName2 = firstString(mod.typeName2)
  if (typeName2) return typeName2
  const typeLabel = firstString(mod.typeLabel)
  if (typeLabel) {
    const cleaned = typeLabel.replace(/模组/g, '').trim()
    if (cleaned) return cleaned
  }
  return '模'
}

const ACTIVE_MASTERY_PHASES = new Set(['training', 'running', 'starting', 'verifying', 'executing'])

const buildMasteryTrack = (rawStatus: unknown): TrainingSummaryTrackData => {
  if (!isRecord(rawStatus)) return { count: 0, operators: [], live: false }
  const campaign = isRecord(rawStatus.campaign) ? rawStatus.campaign : null
  const activeItem = isRecord(rawStatus.activeItem) ? rawStatus.activeItem : null
  const activeId = firstString(activeItem?.id)
  const items = asRecordArray(rawStatus.items) ?? []
  const pending = items.filter(i => firstString(i.phase, i.status) !== 'completed')
  const sorted = [...pending].sort((a, b) => {
    const aPhase = firstString(a.phase, a.status)
    const bPhase = firstString(b.phase, b.status)
    const aActive = (aPhase ? ACTIVE_MASTERY_PHASES.has(aPhase) : false) || (Boolean(activeId) && firstString(a.id) === activeId)
    const bActive = (bPhase ? ACTIVE_MASTERY_PHASES.has(bPhase) : false) || (Boolean(activeId) && firstString(b.id) === activeId)
    return Number(bActive) - Number(aActive)
  })
  const operators: TrainingSummaryOperator[] = sorted
    .map((item): TrainingSummaryOperator | null => {
      const name = firstString(item.operatorName, item.name)
      if (!name) return null
      const id = firstString(item.operatorId)
      const phase = firstString(item.phase, item.status)
      const skillIndex = typeof item.skillIndex === 'number' && Number.isFinite(item.skillIndex) ? Math.trunc(item.skillIndex) : null
      const confirmed = typeof item.confirmedLevel === 'number' && Number.isFinite(item.confirmedLevel) ? Math.trunc(item.confirmedLevel) : 0
      const target = typeof item.targetLevel === 'number' && Number.isFinite(item.targetLevel) ? Math.trunc(item.targetLevel) : 3
      const active = (phase ? ACTIVE_MASTERY_PHASES.has(phase) : false) || (Boolean(activeId) && firstString(item.id) === activeId)
      const badge = skillIndex ? `S${skillIndex}` : undefined
      const subtitle = active
        ? `${badge ?? '专精'} · 训练中`
        : `${badge ?? '专精'} · M${confirmed}→M${target}`
      const detail = `${name} · ${skillIndex ? `技能 ${skillIndex}` : '专精'} (M${confirmed}→M${target}${active ? ' · 训练中' : ''})`
      return {
        ...(id ? { id } : {}),
        name,
        ...(badge ? { badge } : {}),
        subtitle,
        currentLevel: Math.max(0, Math.min(3, confirmed)),
        targetLevel: Math.max(1, Math.min(3, target)),
        ...(active ? { active: true } : {}),
        detail,
      }
    })
    .filter((op): op is TrainingSummaryOperator => op !== null)
    .slice(0, 24)
  const live = firstString(campaign?.status) === 'running' || operators.some(op => op.active)
  return { count: pending.length, operators, ...(live ? { live: true } : {}) }
}

const buildModuleTrack = (rawData: unknown): TrainingSummaryTrackData => {
  const queue = Array.isArray(rawData) ? asRecordArray(rawData) : isRecord(rawData) ? asRecordArray(rawData.queue) : null
  if (!queue) return { count: 0, operators: [] }
  const operators: TrainingSummaryOperator[] = queue
    .map((item): TrainingSummaryOperator | null => {
      const opMeta = isRecord(item.operator) ? item.operator : null
      const modMeta = isRecord(item.module) ? item.module : null
      const name = firstString(opMeta?.name, item.operatorName, item.name)
      if (!name) return null
      const id = firstString(item.operatorId, opMeta?.id)
      const badge = resolveModuleShortBadge(modMeta)
      const typeLabel = firstString(modMeta?.typeLabel) || `${badge}模组`
      const currentLevel = typeof item.currentLevel === 'number' && Number.isFinite(item.currentLevel) ? Math.trunc(item.currentLevel) : 0
      const targetLevel = typeof item.targetLevel === 'number' && Number.isFinite(item.targetLevel) ? Math.trunc(item.targetLevel) : 3
      const progress = typeof item.progress === 'number' && Number.isFinite(item.progress) ? Math.round(item.progress) : 0
      const ready = item.isComplete === true
      const subtitle = ready ? `${typeLabel} · 已齐` : `${typeLabel} · ${progress}%`
      return {
        ...(id ? { id } : {}),
        name,
        badge,
        subtitle,
        currentLevel: Math.max(0, Math.min(3, currentLevel)),
        targetLevel: Math.max(1, Math.min(3, targetLevel)),
        progress: Math.max(0, Math.min(100, progress)),
        ...(ready ? { ready: true } : {}),
        detail: `${name} · ${typeLabel} (Lv.${currentLevel}→Lv.${targetLevel} · ${progress}%)`,
      }
    })
    .filter((op): op is TrainingSummaryOperator => op !== null)
    .slice(0, 24)
  return { count: queue.length, operators }
}

type TrainingDeckKind = 'elite' | 'mastery' | 'module'

function OperatorDeckCard({ operator, depth }: { operator: TrainingSummaryOperator; depth: number }) {
  const [failed, setFailed] = useState(false)
  const showImage = Boolean(operator.id) && !failed
  const isFront = depth === 0
  return (
    <span
      className={`dashboard-deck-card is-depth-${depth}`}
      aria-hidden={!isFront}
    >
      {showImage ? (
        <img
          src={getOperatorAvatarUrl(operator.id!)}
          alt={isFront ? operator.name : ''}
          width={42}
          height={50}
          loading="lazy"
          decoding="async"
          className="dashboard-summary-avatar"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="dashboard-deck-card-fallback" aria-hidden="true">{operator.name.slice(0, 1)}</span>
      )}
    </span>
  )
}

function OperatorCardDeck({ operators }: { operators: TrainingSummaryOperator[] }) {
  const visible = operators.slice(0, 3)
  if (visible.length === 0) {
    return (
      <span className="dashboard-deck-stack is-empty" aria-hidden="true">
        <span className="dashboard-deck-placeholder">
          <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
        </span>
      </span>
    )
  }
  const sizeClass = visible.length === 1 ? ' is-single' : visible.length === 2 ? ' is-pair' : ''
  return (
    <span className={`dashboard-deck-stack${sizeClass}`}>
      {visible.map((op, depth) => (
        <OperatorDeckCard key={`${op.id ?? op.name}-${op.badge ?? ''}-${depth}`} operator={op} depth={depth} />
      ))}
    </span>
  )
}

function DeckStatusRow({ operator, kind }: { operator: TrainingSummaryOperator; kind: TrainingDeckKind }) {
  if (kind === 'elite') {
    const cur = operator.currentLevel ?? 0
    const tgt = operator.targetLevel ?? 2
    return (
      <span className={`dashboard-deck-status${operator.ready ? ' is-ready' : ''}`}>
        <ElitePhaseIcon phase={cur} size={11} className="dashboard-deck-status-dim" />
        <ChevronRight className="h-2.5 w-2.5 dashboard-deck-status-dim" strokeWidth={2.4} aria-hidden="true" />
        <ElitePhaseIcon phase={tgt} size={12} className="dashboard-deck-status-accent" />
        {operator.ready ? (
          <CheckCircle2 className="h-3 w-3 dashboard-deck-status-ready" strokeWidth={2.2} aria-label="材料已齐" />
        ) : typeof operator.progress === 'number' && operator.progress > 0 ? (
          <span className="dashboard-deck-status-num">{operator.progress}%</span>
        ) : null}
      </span>
    )
  }
  if (kind === 'mastery') {
    return (
      <span className={`dashboard-deck-status${operator.active ? ' is-active' : ''}`}>
        {operator.badge && <span className="dashboard-deck-status-tag">{operator.badge}</span>}
        <MasteryPipsIcon
          confirmed={operator.currentLevel ?? 0}
          target={operator.targetLevel ?? 3}
          training={Boolean(operator.active)}
          size={16}
          className="dashboard-deck-status-accent"
        />
        {operator.active && <span className="dashboard-deck-live-dot" aria-label="训练中" />}
      </span>
    )
  }
  const curLv = operator.currentLevel ?? 0
  const tgtLv = operator.targetLevel ?? 3
  return (
    <span className={`dashboard-deck-status${operator.ready ? ' is-ready' : ''}`}>
      {operator.badge && <span className="dashboard-deck-status-tag is-accent">{operator.badge}</span>}
      <span className="dashboard-deck-stage-pips" aria-hidden="true">
        {[1, 2, 3].map(lv => (
          <span
            key={lv}
            className={`dashboard-deck-stage-pip${lv <= curLv ? ' is-filled' : lv <= tgtLv ? ' is-target' : ''}`}
          />
        ))}
      </span>
      {operator.ready ? (
        <CheckCircle2 className="h-3 w-3 dashboard-deck-status-ready" strokeWidth={2.2} aria-label="材料已齐" />
      ) : typeof operator.progress === 'number' ? (
        <span className="dashboard-deck-status-num">{operator.progress}%</span>
      ) : null}
    </span>
  )
}

function SummaryDropTile({ item }: { item: DropSummaryItem }) {
  const [failed, setFailed] = useState(false)
  const showImage = Boolean(item.iconId) && !failed
  return (
    <span className="dashboard-drop-item-tile" title={`${item.name}×${item.count}`} aria-label={`${item.name}×${item.count}`}>
      {showImage ? (
        <img
          src={getItemIconUrl(item.iconId!)}
          alt={item.name}
          width={40}
          height={40}
          loading="lazy"
          decoding="async"
          className="maa-item-icon dashboard-drop-item-icon"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="dashboard-drop-item-fallback">{item.name.slice(0, 2)}</span>
      )}
      <span className="dashboard-drop-item-badge">×{item.count}</span>
    </span>
  )
}

let dashboardRefreshPromise: Promise<void> | null = null

function refreshDashboardData(force = false): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden && !force) return Promise.resolve()
  if (dashboardRefreshPromise) return force ? dashboardRefreshPromise.then(() => refreshDashboardData()) : dashboardRefreshPromise

  const attemptedAt = Date.now()
  const request = (async () => {
    let snapshot: DashboardBusinessSnapshot | undefined
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return
      const [, actRes, schedRes, trainRes, dropRes, openRes, masteryRes, moduleRes] = await Promise.allSettled([
        probeBackendAvailability({ showChecking: useStatusStore.getState().backendStatus !== 'available' }),
        maaApi.getActivity(), maaApi.getScheduleExecutionStatus(undefined, true), getTrainingQueue(), getTodayDrops(), getOpenTodayStages(),
        getMasteryStatus(), getModuleQueue(),
      ])
      if ([actRes, schedRes, trainRes, dropRes, openRes].every(r => r.status === 'fulfilled' && r.value.success)) {
        const activity = (actRes as PromiseFulfilledResult<Awaited<ReturnType<typeof maaApi.getActivity>>>).value.data
        const execution = (schedRes as PromiseFulfilledResult<Awaited<ReturnType<typeof maaApi.getScheduleExecutionStatus>>>).value.data
        const trainData = (trainRes as PromiseFulfilledResult<Awaited<ReturnType<typeof getTrainingQueue>>>).value.data
        const dropData = (dropRes as PromiseFulfilledResult<Awaited<ReturnType<typeof getTodayDrops>>>).value.data
        const openData = (openRes as PromiseFulfilledResult<Awaited<ReturnType<typeof getOpenTodayStages>>>).value.data
        const masteryData = masteryRes.status === 'fulfilled' && masteryRes.value?.success ? masteryRes.value.data : undefined
        const moduleData = moduleRes.status === 'fulfilled' && moduleRes.value?.success ? moduleRes.value.data : undefined
        const queue = Array.isArray(trainData) ? asRecordArray(trainData) : isRecord(trainData) ? asRecordArray(trainData.queue) : null
        const drops = Array.isArray(dropData) ? asRecordArray(dropData) : isRecord(dropData) ? asRecordArray(dropData.records) : null
        const open = isRecord(openData) ? asStageSummaryArray(openData.open) : null
        const closed = isRecord(openData) ? asStageSummaryArray(openData.closed) : null
        if (!isRecord(activity) || !isRecord(execution) || !isValidActivityCompletion(activity.completion) || !queue || !drops || !open || !closed) return

        const code = firstString(activity.code, activity.id)
        const name = firstString(activity.name, activity.displayName, activity.stageName)
        const rawLastResult = (execution.isRunning && execution.liveResult) || execution.lastResult || execution.result || execution.lastMessage
        snapshot = {
          activitySummary: {
            available: activity.isActive === true || activity.available === true || Boolean(code || name),
            status: typeof activity.status === 'string' ? activity.status as DashboardBusinessSnapshot['activitySummary']['status'] : undefined,
            failure: isRecord(activity.failure) ? firstString(activity.failure.message) : undefined,
            code, name, tip: firstString(activity.tip, activity.description),
            startTime: toOptionalTimestamp(activity.startTime), endTime: toOptionalTimestamp(activity.endTime),
            completion: normalizeActivityCompletion(activity.completion),
          },
          scheduleSummary: (() => {
            const execStep = typeof execution.currentStep === 'number' && Number.isSafeInteger(execution.currentStep) && execution.currentStep >= 0
              ? execution.currentStep + 1
              : undefined
            const execTotal = typeof execution.totalSteps === 'number' && Number.isSafeInteger(execution.totalSteps) && execution.totalSteps > 0
              ? execution.totalSteps
              : undefined
            const events = extractScheduleEvents(rawLastResult)
            return {
              isRunning: execution.isRunning === true || execution.running === true || execution.executing === true,
              currentTask: firstString(execution.taskName, execution.currentTask, isRecord(execution.task) ? execution.task.name : undefined),
              ...(execStep !== undefined ? { currentStep: execStep } : {}),
              ...(execTotal !== undefined ? { totalSteps: execTotal } : {}),
              message: firstString(execution.message, execution.status),
              lastTask: firstString(execution.lastTaskName, execution.lastTask, execution.completedTask) || getExecutionLastTask(rawLastResult),
              lastResult: formatExecutionSummary(rawLastResult),
              ...(events.length > 0 ? { events } : {}),
            }
          })(),
          trainingSummary: (() => {
            const topOperators = queue
              .map((i): TrainingSummaryOperator | null => {
                const operatorName = firstString(i.operatorName, isRecord(i.operator) ? i.operator.name : undefined, i.name, i.nickname)
                if (!operatorName) return null
                const operatorId = firstString(i.operatorId, isRecord(i.operator) ? i.operator.id : undefined, i.id)
                const ready = i.isComplete === true
                const cur = typeof i.currentElite === 'number' && Number.isFinite(i.currentElite) ? Math.max(0, Math.min(2, Math.trunc(i.currentElite))) : 0
                const tgt = typeof i.targetElite === 'number' && Number.isFinite(i.targetElite) ? Math.max(1, Math.min(2, Math.trunc(i.targetElite))) : 2
                const pct = typeof i.progress === 'number' && Number.isFinite(i.progress) ? Math.max(0, Math.min(100, Math.round(i.progress))) : undefined
                const subtitle = ready ? '材料已齐' : pct && pct > 0 ? `材料 ${pct}%` : '精二规划'
                return {
                  ...(operatorId ? { id: operatorId } : {}),
                  name: operatorName,
                  currentLevel: cur,
                  targetLevel: tgt,
                  ...(pct !== undefined ? { progress: pct } : {}),
                  ...(ready ? { ready: true } : {}),
                  detail: `${operatorName} · 精${cur}→精${tgt} · ${subtitle}`,
                }
              })
              .filter((op): op is TrainingSummaryOperator => op !== null)
              .slice(0, 24)
            const masteryTrack = masteryData !== undefined
              ? buildMasteryTrack(masteryData)
              : useDashboardStore.getState().trainingSummary.mastery
            const moduleTrack = moduleData !== undefined
              ? buildModuleTrack(moduleData)
              : useDashboardStore.getState().trainingSummary.modules
            return {
              count: queue.length,
              topNames: topOperators.slice(0, 3).map(op => op.name),
              topOperators,
              ...(masteryTrack ? { mastery: masteryTrack } : {}),
              ...(moduleTrack ? { modules: moduleTrack } : {}),
            }
          })(),
          dropSummary: {
            count: drops.length,
            recent: [...drops].reverse().slice(0, 20).map(r => {
              const itemDetails = extractDropItems(r.drops) ?? extractDropItems(r.items)
              const source = firstString(r.source)
              const mode = firstString(r.mode)
              const timestamp = firstString(r.timestamp)
              const times = typeof r.times === 'number' && Number.isFinite(r.times) && r.times > 0 ? r.times : undefined
              const sanity = typeof r.sanity === 'number' && Number.isFinite(r.sanity) && r.sanity > 0 ? r.sanity : undefined
              const fallbackItems = source === 'copilot' ? '作业通关' : '刷图完成'
              return {
                stage: firstString(r.stageName, r.stageCode, r.stage) || '未知关卡',
                items: formatDropItems(itemDetails) ?? firstString(r.itemName) ?? fallbackItems,
                ...(itemDetails ? { itemDetails } : {}),
                ...(timestamp ? { timestamp } : {}),
                ...(source ? { source } : {}),
                ...(mode ? { mode } : {}),
                ...(times !== undefined ? { times } : {}),
                ...(sanity !== undefined ? { sanity } : {}),
              }
            }),
          },
          openStageSummary: { open, closed },
        }
      }
    } catch (e) { console.error('加载 Dashboard 数据失败:', e) } finally {
      useDashboardStore.getState().finishRefresh(attemptedAt, snapshot)
    }
  })()

  const p = request.finally(() => { dashboardRefreshPromise = null })
  dashboardRefreshPromise = p
  return p
}

export default function Dashboard() {
  useItemIconCacheVersion()
  const setActiveTab = useUIStore(s => s.setActiveTab)
  const setStatisticsTab = useUIStore(s => s.setStatisticsTab)
  const setTrainingMode = useUIStore(s => s.setTrainingMode)
  const setCombatCopilotPrefill = useUIStore(s => s.setCombatCopilotPrefill)
  const { backendStatus, backendMessage, runStatus } = useStatusStore(useShallow(s => ({ backendStatus: s.backendStatus, backendMessage: s.backendMessage, runStatus: s.runStatus })))
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const setStatusActive = useStatusStore(s => s.setActive)
  const isOnline = useOnlineStatus()
  const openDropStatistics = useCallback(() => { setStatisticsTab('drops'); setActiveTab('statistics') }, [setActiveTab, setStatisticsTab])
  const openTrainingMode = useCallback((mode?: 'elite' | 'mastery' | 'module') => {
    if (mode) setTrainingMode(mode)
    setActiveTab('training')
  }, [setActiveTab, setTrainingMode])

  const { hasLoaded, lastUpdate, activitySummary, scheduleSummary, trainingSummary, dropSummary, openStageSummary, deviceStats, temperatureHistory } = useDashboardStore(useShallow(s => ({
    hasLoaded: s.hasLoaded, lastUpdate: s.lastUpdate, activitySummary: s.activitySummary, scheduleSummary: s.scheduleSummary,
    trainingSummary: s.trainingSummary, dropSummary: s.dropSummary, openStageSummary: s.openStageSummary,
    deviceStats: s.deviceStats, temperatureHistory: s.temperatureHistory,
  })))
  const masteryStatus = useMasteryStore(s => s.status)
  const masteryOutcome = useMasteryStore(s => s.lastOutcome)
  const activeRun = useRunStore(s => s.run)
  const lastRun = useRunStore(s => s.lastRun)
  const sklandStatus = useSklandStore(s => s.status)
  const openFeedTarget = useCallback((target: DashboardFeedTarget) => {
    if (target === 'drops') { openDropStatistics(); return }
    if (target === 'training') { openTrainingMode('mastery'); return }
    setActiveTab(target)
  }, [openDropStatistics, openTrainingMode, setActiveTab])
  const feedEntries = useMemo(() => buildDashboardFeed({
    drops: dropSummary.recent,
    schedule: scheduleSummary,
    activeRun,
    lastRun,
    masteryStatus,
    masteryOutcome,
  }), [activeRun, dropSummary.recent, lastRun, masteryOutcome, masteryStatus, scheduleSummary])
  const sklandPending = useSklandStore(s => s.pending)
  const syncSkland = useSklandStore(s => s.sync)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const [sanityClockMs, setSanityClockMs] = useState(() => Date.now())
  const [failedDoctorAvatarId, setFailedDoctorAvatarId] = useState<string | null>(null)
  const [loadedActivityBannerUrl, setLoadedActivityBannerUrl] = useState<string | null>(null)
  const [failedActivityBannerUrl, setFailedActivityBannerUrl] = useState<string | null>(null)
  const [loadedActivityLogoUrl, setLoadedActivityLogoUrl] = useState<string | null>(null)
  const [failedActivityLogoUrl, setFailedActivityLogoUrl] = useState<string | null>(null)
  const activityBannerImgRef = useRef<HTMLImageElement>(null)
  const activityLogoImgRef = useRef<HTMLImageElement>(null)
  const wasOnlineRef = useRef(isOnline)
  const reflowKey = useBreakpointReflowKey(DASHBOARD_REFLOW_QUERIES)
  const isNarrowViewport = useMediaQuery('(max-width: 640px)', false)
  const isWideViewport = !isNarrowViewport
  const { flowGridRef, flowCardRef, flowPreviewRef, flowGridStyle } = useDashboardFlowLayout(hasLoaded)
  const [quickStartLoading, setQuickStartLoading] = useState(false)
  const [activityPreflightLoading, setActivityPreflightLoading] = useState(false)
  const [activityRunStatus, setActivityRunStatus] = useState('')
  const [maintenanceStatus, setMaintenanceStatus] = useState<MaintenanceStatus | null>(null)
  const [maintenanceSaving, setMaintenanceSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void getMaintenanceStatus(undefined, controller.signal).then(res => {
      if (res.success && res.data) setMaintenanceStatus(res.data)
    }).catch(() => {})
    return () => controller.abort()
  }, [])

  const handleToggleMaintenanceDefer = useCallback(async (enabled: boolean) => {
    setMaintenanceSaving(true)
    try {
      const res = await updateMaintenanceSettings(enabled)
      if (res.success) {
        setMaintenanceStatus(prev => (prev ? { ...prev, deferEnabled: enabled } : prev))
      }
    } finally {
      setMaintenanceSaving(false)
    }
  }, [])
  const [deviceStatsSettled, setDeviceStatsSettled] = useState(() => deviceStats !== null)
  const activityBtnRef = useRef<HTMLButtonElement>(null)
  const activityBtnWidthRef = useRef<number | null>(null)
  const [onboardingOpen, setOnboardingOpen] = useState(() => !hasSeenOnboarding())
  const [onboardingLoaded] = useState(onboardingOpen)
  const closeOnboarding = useCallback(() => { markOnboardingSeen(); setOnboardingOpen(false) }, [])

  useLayoutEffect(() => {
    const el = activityBtnRef.current
    if (!el) return
    if (activityPreflightLoading) {
      if (activityBtnWidthRef.current && activityBtnWidthRef.current > 0) {
        el.style.width = `${activityBtnWidthRef.current}px`
      }
      return
    }
    el.style.width = ''
    const w = el.getBoundingClientRect().width
    if (w > 0) activityBtnWidthRef.current = w
  }, [activityPreflightLoading])

  const serviceStatus = isOnline ? backendStatus : 'offline'
  const automationAvailable = serviceStatus === 'available'

  useEffect(() => {
    let disposed = false, inFlight = false
    const isDashboardInactive = () => {
      const host = document.querySelector<HTMLElement>('.la-pluma-content[data-active-tab]')
      return Boolean(host && host.dataset.activeTab !== 'dashboard')
    }
    const loadStats = async () => {
      if (inFlight || document.hidden || isDashboardInactive()) return
      inFlight = true
      try {
        const res = await maaApi.getDeviceStats()
        if (!disposed && res.success && res.data) useDashboardStore.getState().updateDeviceStats(res.data)
      } catch { /* keep last sample */ } finally {
        inFlight = false
        if (!disposed) setDeviceStatsSettled(true)
      }
    }
    void loadStats()
    const timer = window.setInterval(() => void loadStats(), 15_000)
    const onVis = () => { if (!document.hidden && !isDashboardInactive()) void loadStats() }
    document.addEventListener('visibilitychange', onVis)
    return () => { disposed = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [])

  const loadDashboardData = useCallback(() => refreshDashboardData(true), [])
  const lastSeenTrainingRevRef = useRef(getTrainingPlanAppliedRevision())

  useEffect(() => {
    let disposed = false, timer: number | null = null
    const isDashboardInactive = () => {
      const host = document.querySelector<HTMLElement>('.la-pluma-content[data-active-tab]')
      return Boolean(host && host.dataset.activeTab !== 'dashboard')
    }
    const schedule = () => {
      if (disposed) return
      const last = useDashboardStore.getState().lastRefreshAttemptAt
      const delay = Math.max(1000, DASHBOARD_REFRESH_INTERVAL_MS - (last === null ? DASHBOARD_REFRESH_INTERVAL_MS : Date.now() - last))
      timer = window.setTimeout(() => {
        if (document.hidden || isDashboardInactive()) {
          schedule()
          return
        }
        void refreshDashboardData().finally(schedule)
      }, delay)
    }
    const refreshThenSchedule = () => void refreshDashboardData().finally(schedule)
    const cache = useDashboardStore.getState()
    const cachedTopCount = cache.trainingSummary.topOperators?.length ?? 0
    const trainingCacheIncomplete = cache.trainingSummary.count > cachedTopCount && cachedTopCount < 24
    const trainingRevChanged = lastSeenTrainingRevRef.current !== getTrainingPlanAppliedRevision()
    if (trainingRevChanged) lastSeenTrainingRevRef.current = getTrainingPlanAppliedRevision()
    const stale = cache.lastRefreshAttemptAt === null
      || Date.now() - cache.lastRefreshAttemptAt >= DASHBOARD_REFRESH_INTERVAL_MS
      || trainingCacheIncomplete
      || trainingRevChanged
    const onVis = () => {
      if (document.hidden || isDashboardInactive()) return
      if (timer !== null) { window.clearTimeout(timer); timer = null }
      refreshThenSchedule()
    }
    const onTrainingChanged = () => {
      lastSeenTrainingRevRef.current = getTrainingPlanAppliedRevision()
      if (document.hidden || isDashboardInactive()) return
      if (timer !== null) { window.clearTimeout(timer); timer = null }
      refreshThenSchedule()
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener(TRAINING_PLAN_APPLIED_EVENT, onTrainingChanged)
    if (!cache.hasLoaded || stale) refreshThenSchedule()
    else schedule()
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener(TRAINING_PLAN_APPLIED_EVENT, onTrainingChanged)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [])

  const wasRunningRef = useRef(runStatus.isRunning)
  useEffect(() => {
    if (wasRunningRef.current && !runStatus.isRunning) {
      void refreshDashboardData(true)
    }
    wasRunningRef.current = runStatus.isRunning
  }, [runStatus.isRunning])

  useEffect(() => { if (isOnline && !wasOnlineRef.current) void refreshDashboardData(true); wasOnlineRef.current = isOnline }, [isOnline])

  const unavailableText = serviceStatus === 'offline' ? '当前网络已断开，恢复连接后再试。' : '后端服务暂不可用，请重试连接。'

  const runTodayFlow = async (): Promise<boolean> => {
    if (!automationAvailable) { setStatusMessage(unavailableText, 'warning'); return false }
    setQuickStartLoading(true)
    try {
      const cfg = await maaApi.loadUserConfig<{ taskFlow?: unknown[] }>('automation-tasks')
      const flow = Array.isArray(cfg?.data?.taskFlow) ? cfg.data.taskFlow : []
      if (!cfg.success || !flow.length) { setStatusMessage('还没有配置今日流程，先去自动化页保存任务流。', 'warning'); setActiveTab('automation'); return false }
      const res = await maaApi.executeScheduleNow('dashboard-quick-start', flow, false)
      if (res.success) { await loadDashboardData(); return true }
      setStatusMessage(res.message || '今日流程启动失败', 'error')
      return false
    } catch (e) { setStatusMessage(getErrorMessage(e) || '今日流程启动失败', 'error'); return false } finally { setQuickStartLoading(false) }
  }

  const prepareCurrentActivity = async () => {
    if (!automationAvailable) { setStatusMessage(unavailableText, 'warning'); return }
    setActivityPreflightLoading(true); setActivityRunStatus('正在获取当前活动作业集'); setStatusActive(true)
    setStatusMessage('正在获取当前活动作业集…', 'info')
    try {
      const res = await maaApi.getActivityCopilotCandidates()
      const data = res.data as { reason?: string; matchingSet?: { id?: unknown; name?: unknown } | null; matchingSets?: Array<{ id?: unknown; name?: unknown }>; stages?: Array<{ candidates?: unknown[] }> } | undefined
      const match = data?.matchingSet || data?.matchingSets?.[0]
      const setId = match?.id == null ? '' : String(match.id).trim()
      const hasStage = Array.isArray(data?.stages) && data.stages.some(s => Array.isArray(s?.candidates) && s.candidates.length > 0)
      if (!res.success || (!setId && !hasStage)) { setStatusMessage(data?.reason || maaApi.getErrorMessage(res) || '当前活动没有可用的作业集。', 'warning'); return }
      const setName = typeof match?.name === 'string' && match.name ? match.name : null
      setCombatCopilotPrefill({ setId, name: setName, activityName: activitySummary.name || null, fallback: !setId })
      setActiveTab('combat')
      setStatusMessage(setId ? (setName ? `已将「${setName}」填入自动战斗，请点击立即执行。` : '已将当前活动作业集填入自动战斗，请点击立即执行。') : '当前活动没有可用作业集，已准备逐关作业，请点击立即执行。', 'success')
    } catch (e) { setStatusMessage(getErrorMessage(e) || '获取当前活动作业集失败', 'error') } finally {
      setActivityRunStatus(''); setActivityPreflightLoading(false); setStatusActive(false)
    }
  }

  const lastUpdateDate = lastUpdate ? new Date(lastUpdate) : null
  const sklandConfigured = Boolean(sklandStatus?.configured)
  const sanityProjection = useMaaSanity(sklandConfigured)
  const liveSanity = useMemo(() => {
    if (!sklandConfigured) return null
    if (sanityProjection) return liveSanityFromProjection(sanityProjection, sanityClockMs)
    return computeLiveSanity(sklandStatus?.sanity, sanityClockMs)
  }, [sklandConfigured, sanityProjection, sanityClockMs, sklandStatus?.sanity])

  useEffect(() => {
    if (!sklandConfigured || !liveSanity || liveSanity.isFull) return
    const timer = window.setInterval(() => setSanityClockMs(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [sklandConfigured, liveSanity])

  const doctorName = sklandStatus?.nickname || '博士'
  const doctorLevel = sklandStatus?.profile?.level
  const doctorAvatarCharId = sklandConfigured
    ? resolveDoctorAvatarCharId(sklandStatus?.profile?.avatarType, sklandStatus?.profile?.avatarId, sklandStatus?.profile?.secretaryCharId)
    : null
  const showDoctorAvatar = Boolean(doctorAvatarCharId) && failedDoctorAvatarId !== doctorAvatarCharId
  const mainStageLabel = sklandStatus?.profile?.mainStageProgress
    ? sklandStatus.profile.mainStageProgress.replace(/^main_/i, '')
    : null
  const doctorSubMeta = [
    sklandStatus?.channel,
    mainStageLabel || (sklandStatus?.uid ? `#${sklandStatus.uid}` : null),
  ].filter(Boolean).join(' · ')
  const doctorTitleTooltip = [
    doctorName,
    doctorLevel ? `Lv.${doctorLevel}` : null,
    sklandStatus?.channel,
    sklandStatus?.uid ? `UID ${sklandStatus.uid}` : null,
    '点击管理森空岛账号',
  ].filter(Boolean).join(' · ')
  const sklandAccountCount = sklandStatus?.accounts?.length ?? (sklandConfigured ? 1 : 0)

  const handleSyncSkland = async () => {
    if (sklandPending !== null) return
    const ok = await syncSkland()
    if (ok) {
      setSanityClockMs(Date.now())
      setStatusMessage('森空岛状态已同步', 'success')
    }
  }

  const liveRun = activeRun && isActiveRunState(activeRun.state) ? activeRun : null
  const flowIsRunning = scheduleSummary.isRunning || runStatus.isRunning
  const liveStage = typeof liveRun?.progress?.currentStage === 'string' ? liveRun.progress.currentStage.trim() : ''
  const liveModeLabel = liveStage ? formatExecutionModeLabel(resolveRunCurrentMode(liveRun)) : null
  const liveStageTitle = liveStage ? [liveStage, liveModeLabel].filter(Boolean).join(' · ') : ''
  const rawTaskName = liveStageTitle || (typeof liveRun?.progress?.currentTask === 'string' && liveRun.progress.currentTask.trim()) || scheduleSummary.currentTask || runStatus.label || ''
  const liveTaskName = normalizeFlowTaskTitle(rawTaskName, isNarrowViewport)
  const liveStep = typeof liveRun?.progress?.currentStep === 'number' && liveRun.progress.currentStep > 0 ? Math.trunc(liveRun.progress.currentStep) : scheduleSummary.currentStep
  const liveTotal = typeof liveRun?.progress?.totalSteps === 'number' && liveRun.progress.totalSteps > 0 ? Math.trunc(liveRun.progress.totalSteps) : scheduleSummary.totalSteps
  const liveProgressText = formatRunningProgress(liveStep, liveTotal, liveRun?.progress?.message || scheduleSummary.message)
  const masteryRunning = automationAvailable && masteryStatus?.campaign.status === 'running'
  const masteryItem = masteryRunning ? masteryActiveItem(masteryStatus) : null
  const masteryDesc = masteryRunning
    ? (masteryItem
      ? (isNarrowViewport
        ? [masteryItem.operatorName, `M${masteryItem.startedLevel ?? (masteryItem.confirmedLevel + 1)}`].filter(Boolean).join(' · ')
        : [masteryItem.operatorName, masteryItem.skillName, masteryStateText(masteryStatus)].filter(Boolean).join(' · '))
      : masteryStateText(masteryStatus))
    : ''
  const connTitle = serviceStatus === 'offline'
    ? (isNarrowViewport ? '网络离线' : '当前网络离线')
    : serviceStatus === 'unavailable'
      ? (isNarrowViewport ? '服务离线' : '后端服务不可用')
      : (isNarrowViewport ? '检查服务' : '正在检查服务')
  const connDesc = serviceStatus === 'offline'
    ? (isNarrowViewport ? '等待网络恢复' : '恢复网络连接后会自动重新检查服务')
    : serviceStatus === 'unavailable'
      ? (isNarrowViewport ? '请检查服务' : (backendMessage || '确认 La Pluma 服务已启动后重试'))
      : (isNarrowViewport ? '确认状态中' : '正在确认自动化服务状态')
  const flowTitle = !automationAvailable
    ? connTitle
    : activityPreflightLoading
      ? (isNarrowViewport ? '获取作业中' : (activityRunStatus || '正在准备当前活动'))
      : flowIsRunning
        ? (liveTaskName || '流程执行中')
        : quickStartLoading
          ? (isNarrowViewport ? '启动流程中' : '正在启动今日流程')
          : masteryRunning
            ? '自动专精中'
            : '准备就绪'
  const flowDescRaw = !automationAvailable ? connDesc : (activityPreflightLoading || quickStartLoading) ? '' : flowIsRunning ? liveProgressText : masteryRunning ? masteryDesc : ''
  const flowDesc = flowDescRaw ? keepNumberWithUnit(flowDescRaw) : ''
  const flowStatusLabel = serviceStatus === 'offline'
    ? (isNarrowViewport ? '离线' : '网络离线')
    : serviceStatus === 'unavailable'
      ? (isNarrowViewport ? '不可用' : '服务不可用')
      : (serviceStatus === 'checking' || serviceStatus === 'unknown')
        ? '检查中'
        : activityPreflightLoading
          ? '准备中'
          : flowIsRunning
            ? '执行中'
            : quickStartLoading
              ? '启动中'
              : masteryRunning
                ? '专精中'
                : '待命'
  const flowContextLabel = automationAvailable && flowIsRunning ? '当前任务' : (activityPreflightLoading || quickStartLoading) ? '当前操作' : masteryRunning ? '技能专精' : ''
  const showSanityWave = sklandConfigured && liveSanity !== null
  const sanityTileTone = ''
  const masteryActiveOnly = automationAvailable && !flowIsRunning && masteryRunning
  const statusTileTone = [
    automationAvailable && (flowIsRunning || masteryRunning) ? 'is-running' : '',
    masteryActiveOnly ? 'is-mastery' : '',
    serviceStatus === 'offline' ? 'is-warning' : serviceStatus === 'unavailable' ? 'is-danger' : '',
  ].filter(Boolean).join(' ')

  const comp = activitySummary.completion
  const activityCompleted = comp?.complete === true
  const stageProg = comp?.known === true && typeof comp.totalStages === 'number' && Number.isSafeInteger(comp.totalStages) && comp.totalStages > 0
    ? { completed: Math.min(Math.max(activityCompleted ? comp.totalStages : (comp.completedStages?.length ?? 0), 0), comp.totalStages), total: comp.totalStages }
    : null
  const { startTime, endTime } = activitySummary
  const timeProg = activitySummary.available && typeof startTime === 'number' && Number.isFinite(startTime) && typeof endTime === 'number' && Number.isFinite(endTime) && endTime > startTime
    ? { label: '当前活动剩余时间', valueText: formatActivitySubtitle(activitySummary), percent: Math.max(0, Math.min(100, (Math.max(0, endTime - Date.now()) / (endTime - startTime)) * 100)), value: undefined as string | undefined }
    : undefined
  const activityProgress = timeProg ?? (stageProg ? {
    label: '当前活动通关进度', valueText: `已通关 ${stageProg.completed}/${stageProg.total} 关`,
    percent: (stageProg.completed / stageProg.total) * 100, value: stageProg.completed < stageProg.total ? `${stageProg.completed}/${stageProg.total}` : undefined,
  } : undefined)

  const activityTone = getActivityCardTone(activitySummary)
  const activityBadgeText = keepNumberWithUnit(formatActivityCompactBadge(activitySummary))
  const activityEndDate = activitySummary.available ? formatActivityEndDate(activitySummary.endTime) : null
  const activityCleanCode = activitySummary.available && activitySummary.code && /^[A-Z0-9-]{1,6}$/i.test(activitySummary.code.trim())
    ? activitySummary.code.trim().toUpperCase()
    : null
  const activityMetaTag = activitySummary.status === 'stale'
    ? '待刷新'
    : (activityEndDate ?? activityCleanCode)
  const activityBannerUrl = activitySummary.available
    ? getActivityBannerUrl(activitySummary.code, activitySummary.name)
    : null
  const showActivityBanner = Boolean(activityBannerUrl) && failedActivityBannerUrl !== activityBannerUrl
  const activityBannerReady = showActivityBanner && loadedActivityBannerUrl === activityBannerUrl
  const activityLogoUrl = activitySummary.available
    ? getActivityLogoUrl(activitySummary.code, activitySummary.name)
    : null
  const showActivityLogo = Boolean(activityLogoUrl) && failedActivityLogoUrl !== activityLogoUrl
  const activityLogoReady = showActivityLogo && loadedActivityLogoUrl === activityLogoUrl

  useEffect(() => {
    const img = activityBannerImgRef.current
    if (activityBannerUrl && img && img.complete && img.naturalWidth > 0) {
      setLoadedActivityBannerUrl(activityBannerUrl)
    }
  }, [activityBannerUrl])

  useEffect(() => {
    const img = activityLogoImgRef.current
    if (activityLogoUrl && img && img.complete && img.naturalWidth > 0) {
      setLoadedActivityLogoUrl(activityLogoUrl)
    }
  }, [activityLogoUrl])

  const activityMetric = {
    label: '当前活动',
    value: activitySummary.available ? (activitySummary.name || activitySummary.code || '进行中') : '暂无活动',
    sub: keepNumberWithUnit(formatActivitySubtitle(activitySummary)),
    progress: activityProgress,
  }

  const dashboardContent = (
    <SpringLayoutGroup id="dashboard-workspace">
      <div className="app-page dashboard-page" data-page="dashboard">
        <div className="app-stack-section">
          <PageHeader
            title="控制台" mobileLayout="inline"
            actions={<div className="dashboard-page-actions flex w-full items-center gap-2 sm:w-auto"><div className="dashboard-status-slot min-w-0 flex-1 sm:flex-none"><FloatingStatusIndicator className="dashboard-status-indicator w-full sm:w-auto" textClassName="truncate whitespace-nowrap" /></div></div>}
          />
          {onboardingLoaded && <Suspense fallback={null}><OnboardingDialog isOpen={onboardingOpen} onClose={closeOnboarding} /></Suspense>}

          <SpringPresence show={serviceStatus === 'offline' || serviceStatus === 'unavailable'} preset="collapse" spring="collapse" presenceKey="dashboard-connection-alert">
            <SmoothPanel cornerSize="compact" className="dashboard-connection-alert" surfaceClassName={`app-info-card flex min-w-0 flex-wrap items-center gap-4 ${serviceStatus === 'offline' ? 'status-warning' : 'status-danger'}`} role="alert">
              {serviceStatus === 'offline' ? <WifiOff className="h-5 w-5 shrink-0" aria-hidden="true" /> : <ServerOff className="h-5 w-5 shrink-0" aria-hidden="true" />}
              <div className="min-w-0 flex-1"><div className="text-sm font-semibold">{connTitle}</div><div className="mt-0.5 text-xs opacity-80">{connDesc}</div></div>
              {serviceStatus === 'unavailable' && <Button onClick={() => loadDashboardData()} variant="secondary" size="sm" liquid icon={<Icons.RefreshCw />}>重试连接</Button>}
            </SmoothPanel>
          </SpringPresence>

          <SpringPresence show={activitySummary.status === 'unavailable' || activitySummary.status === 'stale'} preset="collapse" spring="collapse" presenceKey="dashboard-activity-alert">
            <div className={`flex flex-wrap items-center justify-between gap-4 rounded-xl px-3 py-2 text-sm ${activitySummary.status === 'stale' ? 'status-warning' : 'status-danger'}`} role="status">
              <span>{activitySummary.status === 'stale' ? '活动信息可能已过期，正在使用上次成功读取的数据。' : activitySummary.failure || '活动信息暂时不可用，请检查 MAA 活动数据或网络。'}</span>
              <Button type="button" variant="secondary" size="sm" liquid onClick={() => void loadDashboardData()}>重试</Button>
            </div>
          </SpringPresence>

          <SpringPresence show={Boolean(maintenanceStatus?.current && (maintenanceStatus.active || maintenanceStatus.upcoming))} preset="collapse" spring="collapse" presenceKey="dashboard-maintenance-alert">
            {maintenanceStatus?.current && (
              <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs ${maintenanceStatus.active ? 'status-warning' : 'surface-soft text-secondary'}`} role="status">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 font-semibold text-primary">
                    <span>{maintenanceStatus.active ? '停服维护进行中' : '即将停服维护'}</span>
                    <span className="truncate font-normal opacity-90">{maintenanceStatus.current.title}</span>
                  </div>
                  <div className="tabular-nums opacity-85">
                    维护时间：{new Date(maintenanceStatus.current.startAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                    {' – '}
                    {new Date(maintenanceStatus.current.endAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                    {maintenanceStatus.deferredSchedules && maintenanceStatus.deferredSchedules.length > 0
                      ? ` · 已延后 ${maintenanceStatus.deferredSchedules.length} 个定时任务待维护后补跑`
                      : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs font-medium text-primary">维护期自动避让</span>
                  <Switch
                    compact
                    checked={maintenanceStatus.deferEnabled}
                    disabled={maintenanceSaving}
                    onChange={v => void handleToggleMaintenanceDefer(v)}
                    label="维护期自动避让"
                  />
                </div>
              </div>
            )}
          </SpringPresence>

          <div className="dashboard-bento-main">
            <div ref={flowGridRef} className="dashboard-flow-layout" style={flowGridStyle}>
              <SpringCard ref={flowCardRef} className="min-w-0" layoutDependency={reflowKey}>
                <div className={`dashboard-flow-glow-shell status-border-beam ${quickStartLoading || activityPreflightLoading || flowIsRunning ? 'is-active' : ''}`} aria-busy={quickStartLoading || activityPreflightLoading || flowIsRunning}>
                  <div className="dashboard-flow-card dashboard-flow-bento">
                    <div className="dashboard-bento-top-row">
                      <Card smoothCorners padding="none" className={`dashboard-bento-tile dashboard-bento-hero-tile dashboard-bento-sanity-tile ${sanityTileTone}`}>
                        {showSanityWave && liveSanity && (
                          <SanityLiquidBackdrop sanity={liveSanity} />
                        )}
                        <div className="dashboard-bento-hero-content">
                          <div className="dashboard-bento-hero-top">
                            {sklandConfigured ? (
                              <button
                                type="button"
                                className="dashboard-flow-doctor-trigger"
                                onClick={() => setSklandModalOpen(true)}
                                title={doctorTitleTooltip}
                              >
                                <span className="dashboard-flow-doctor-avatar" aria-hidden="true">
                                  {showDoctorAvatar && doctorAvatarCharId ? (
                                    <img
                                      src={getOperatorAvatarUrl(doctorAvatarCharId)}
                                      alt=""
                                      width={44}
                                      height={44}
                                      decoding="async"
                                      className="h-full w-full object-cover"
                                      onError={() => setFailedDoctorAvatarId(doctorAvatarCharId)}
                                    />
                                  ) : (
                                    <span className="dashboard-flow-doctor-initial">{doctorName.slice(0, 1)}</span>
                                  )}
                                </span>
                                <span className="min-w-0 flex-1 text-left">
                                  <span className="flex items-baseline gap-1.5">
                                    <h2 className="dashboard-flow-title truncate text-primary">{doctorName}</h2>
                                    {doctorLevel ? (
                                      <span className="dashboard-flow-doctor-lv tabular-nums">Lv.{doctorLevel}</span>
                                    ) : null}
                                    {sklandAccountCount > 1 ? (
                                      <span className="dashboard-flow-doctor-multi tabular-nums">×{sklandAccountCount}</span>
                                    ) : null}
                                  </span>
                                  {doctorSubMeta && (
                                    <div className="dashboard-flow-subtitle truncate tabular-nums">
                                      {doctorSubMeta}
                                    </div>
                                  )}
                                </span>
                              </button>
                            ) : (
                              <div className="flex min-w-0 items-center gap-2.5">
                                <div className="dashboard-flow-mark" aria-hidden="true"><FlaskConical className="h-4 w-4" strokeWidth={2} /></div>
                                <div className="min-w-0">
                                  <h2 className="dashboard-flow-title truncate text-primary">森空岛</h2>
                                  <div className="dashboard-flow-subtitle truncate">未绑定账号</div>
                                </div>
                              </div>
                            )}
                            {sklandConfigured && (
                              <ReactBitsGlassButton
                                type="button"
                                tint="auto"
                                borderRadius={25}
                                iconOnly
                                className="dashboard-flow-sync-btn"
                                onClick={() => void handleSyncSkland()}
                                disabled={sklandPending !== null}
                                aria-label="同步森空岛状态"
                                title="同步森空岛理智与状态"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5${sklandPending === 'sync' ? ' motion-safe:animate-spin' : ''}`}
                                  strokeWidth={2}
                                  aria-hidden="true"
                                />
                              </ReactBitsGlassButton>
                            )}
                          </div>

                          <div className="dashboard-bento-hero-body">
                            {showSanityWave && liveSanity ? (
                              <SanityHeroDial sanity={liveSanity} status={sklandStatus} />
                            ) : (
                              <div className="dashboard-bento-skland-empty">
                                <ReactBitsGlassButton
                                  type="button"
                                  tint="auto"
                                  borderRadius={25}
                                  size="sm"
                                  className="dashboard-flow-bind-link"
                                  onClick={() => setSklandModalOpen(true)}
                                >
                                  <span>绑定森空岛</span>
                                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                                </ReactBitsGlassButton>
                              </div>
                            )}
                          </div>
                        </div>
                      </Card>

                      <Card smoothCorners padding="none" className={`dashboard-bento-tile dashboard-bento-hero-tile dashboard-bento-status-tile ${statusTileTone}`}>
                        <div className={`dashboard-bento-hero-content dashboard-flow-command ${statusTileTone}`}>
                          <div className="dashboard-bento-hero-top">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className={`dashboard-flow-command-icon ${statusTileTone}`} aria-hidden="true">
                                {serviceStatus === 'offline' ? <WifiOff className="h-3.5 w-3.5" strokeWidth={2} /> : serviceStatus === 'unavailable' ? <ServerOff className="h-3.5 w-3.5" strokeWidth={2} /> : flowIsRunning ? <Activity className="h-3.5 w-3.5" strokeWidth={2.1} /> : masteryRunning ? <Sparkles className="h-3.5 w-3.5" strokeWidth={2} /> : <Play className="h-3 w-3" strokeWidth={2.2} />}
                              </span>
                              {flowContextLabel ? (
                                <span className="dashboard-flow-context-badge dashboard-bento-status-label text-xs font-medium">{flowContextLabel}</span>
                              ) : (
                                <span className="dashboard-bento-status-label truncate text-xs font-medium text-secondary">今日流程</span>
                              )}
                            </div>
                            <div className={`dashboard-flow-status ${automationAvailable && (flowIsRunning || masteryRunning) ? 'is-running' : ''} ${masteryActiveOnly ? 'is-mastery' : ''} ${automationAvailable && (activityPreflightLoading || quickStartLoading) ? 'is-checking' : ''} ${serviceStatus === 'offline' ? 'status-warning' : serviceStatus === 'unavailable' ? 'status-danger' : ''}`}>
                              <span className="dashboard-flow-status-dot" />{flowStatusLabel}
                            </div>
                          </div>

                          <div className="dashboard-bento-status-body">
                            <div className="app-hero-title truncate font-semibold tracking-[-0.035em] text-primary"><CjkText>{flowTitle}</CjkText></div>
                            {flowDesc ? (
                              <TruncatedText as="div" className="dashboard-flow-command-desc min-w-0 truncate tabular-nums text-secondary" tooltip={flowDesc}>{flowDesc}</TruncatedText>
                            ) : !flowIsRunning && lastUpdateDate ? (
                              <div className="dashboard-bento-status-meta tabular-nums">
                                更新于 {lastUpdateDate.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </Card>
                    </div>

                    <div className="dashboard-bento-bottom-row">
                      <SpringReflow className="dashboard-flow-metric min-w-0 h-full" data-flow-metric="activity" layoutDependency={reflowKey}>
                        <Card smoothCorners padding="none" className={`dashboard-bento-tile dashboard-bento-activity-tile is-${activityTone}${activityBannerReady ? ' has-banner' : ''} h-full`}>
                          {showActivityBanner && activityBannerUrl && (
                            <div className={`dashboard-bento-activity-backdrop${activityBannerReady ? ' is-loaded' : ''}`} aria-hidden="true">
                              <img
                                ref={activityBannerImgRef}
                                src={activityBannerUrl}
                                alt=""
                                decoding="async"
                                className="dashboard-bento-activity-backdrop-img"
                                onLoad={() => setLoadedActivityBannerUrl(activityBannerUrl)}
                                onError={() => setFailedActivityBannerUrl(activityBannerUrl)}
                              />
                              <div className="dashboard-bento-activity-backdrop-scrim" />
                            </div>
                          )}
                          <div className="dashboard-bento-activity-watermark" aria-hidden="true">
                            {activityTone === 'completed' ? (
                              <ShieldCheck className="h-full w-full" />
                            ) : activityTone === 'idle' ? (
                              <Compass className="h-full w-full" />
                            ) : (
                              <Target className="h-full w-full" />
                            )}
                          </div>
                          <div className="dashboard-bento-tile-inner">
                            <span className="sr-only">{activityMetric.label}</span>
                            <div className="dashboard-bento-tile-head">
                              <span
                                className={`dashboard-bento-activity-pill is-${activityTone}`}
                                title={activityMetric.sub}
                              >
                                <span className="dashboard-bento-activity-dot" aria-hidden="true" />
                                <span className="truncate tabular-nums">{activityBadgeText}</span>
                              </span>
                              {activityMetaTag && (
                                <span className="dashboard-bento-activity-meta shrink-0 tabular-nums">
                                  {activityMetaTag}
                                </span>
                              )}
                            </div>

                            <div className="dashboard-bento-activity-body">
                              {showActivityLogo && activityLogoUrl && (
                                <div
                                  className={`dashboard-bento-activity-logo-wrap${activityLogoReady ? ' is-loaded' : ''}`}
                                  title={activityMetric.value}
                                >
                                  <img
                                    ref={activityLogoImgRef}
                                    src={activityLogoUrl}
                                    alt={activityMetric.value}
                                    decoding="async"
                                    className="dashboard-bento-activity-logo-img"
                                    onLoad={() => setLoadedActivityLogoUrl(activityLogoUrl)}
                                    onError={() => setFailedActivityLogoUrl(activityLogoUrl)}
                                  />
                                </div>
                              )}
                              <TruncatedText as="div" className={`dashboard-bento-activity-title ${activitySummary.available ? 'text-primary' : 'text-secondary'}${activityLogoReady ? ' has-logo' : ''}`} tooltip={activityMetric.value}>
                                {activityMetric.value}
                              </TruncatedText>
                              {activityMetric.progress ? (
                                <div
                                  className={`dashboard-bento-activity-edge is-${activityTone}`}
                                  role="progressbar"
                                  aria-label={activityMetric.progress.label}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-valuenow={Math.round(activityMetric.progress.percent)}
                                  aria-valuetext={activityMetric.progress.valueText}
                                >
                                  <div
                                    className="dashboard-bento-activity-edge-fill"
                                    style={{ width: `${Math.max(4, Math.min(100, activityMetric.progress.percent)).toFixed(1)}%` }}
                                  >
                                    <span className="dashboard-bento-activity-edge-spark" aria-hidden="true" />
                                  </div>
                                </div>
                              ) : !activitySummary.available ? (
                                <div className="dashboard-bento-activity-subcopy">
                                  {activitySummary.status === 'unavailable' ? '请检查活动数据或网络' : '长草期可刷取常规材料'}
                                </div>
                              ) : null}
                            </div>

                            <div className="dashboard-bento-tile-foot">
                              {activitySummary.available ? (
                                <ReactBitsGlassButton
                                  ref={activityBtnRef}
                                  onClick={prepareCurrentActivity}
                                  size="md"
                                  tint="auto"
                                  borderRadius={25}
                                  fullWidth
                                  loading={activityPreflightLoading}
                                  style={{ height: isNarrowViewport ? 36 : 38 }}
                                  disabled={quickStartLoading || activityPreflightLoading || flowIsRunning || !automationAvailable}
                                  aria-busy={activityPreflightLoading || undefined}
                                  data-status-key={activityPreflightLoading ? 'running' : 'ready'}
                                  className={`lg-host lg-button dashboard-flow-activity-action dashboard-flow-action-button is-${activityTone} w-full justify-center whitespace-nowrap ${activityCompleted ? 'is-completed' : ''}`}
                                  title={activityCompleted ? '重新准备当前活动作业（不会立即开战）' : '获取当前活动作业集并填入自动战斗页'}
                                  aria-label={activityCompleted ? '重新执行当前活动' : '打当前活动'}
                                  icon={activityPreflightLoading ? undefined : activityCompleted ? <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} /> : <Target className="h-3.5 w-3.5" strokeWidth={2} />}
                                >
                                  {activityPreflightLoading ? (
                                    <span className="inline-flex items-center justify-center"><ActivityIndicator size="sm" /><span className="sr-only">准备中</span></span>
                                  ) : activityCompleted ? (<><span className="dashboard-flow-activity-completed-label">活动已通关</span><span className="dashboard-flow-activity-run-label">打当前活动</span></>) : '打当前活动'}
                                </ReactBitsGlassButton>
                              ) : (
                                <ReactBitsGlassButton
                                  onClick={() => setActiveTab('combat')}
                                  size="md"
                                  tint="auto"
                                  borderRadius={25}
                                  fullWidth
                                  style={{ height: isNarrowViewport ? 36 : 38 }}
                                  className="lg-host lg-button dashboard-flow-activity-action dashboard-flow-action-button is-idle w-full justify-center whitespace-nowrap"
                                  icon={<Swords className="h-3.5 w-3.5" strokeWidth={2} />}
                                >
                                  前往作业
                                </ReactBitsGlassButton>
                              )}
                            </div>
                          </div>
                        </Card>
                      </SpringReflow>

                      <div className={`dashboard-bento-launch-shell status-border-beam min-w-0 h-full ${quickStartLoading || flowIsRunning ? 'is-active' : ''}`}>
                        <Card smoothCorners padding="none" className="dashboard-bento-tile dashboard-bento-launch-tile h-full">
                          <div className="dashboard-bento-tile-inner">
                            <div className="dashboard-bento-launch-top">
                              {openStageSummary.open.length > 0 ? (
                                <div className="dashboard-bento-stages" aria-label="今日开放关卡">
                                  <div className="dashboard-bento-tile-head">
                                    <span className="inline-flex min-w-0 items-center gap-1.5">
                                      <span className="dashboard-flow-rail-dot" aria-hidden="true" />
                                      <span className="truncate text-xs font-medium text-secondary">今日开放</span>
                                    </span>
                                  </div>
                                  <div className="dashboard-bento-stage-pills">
                                    {openStageSummary.open.map(item => (
                                      <span
                                        key={item.stage}
                                        className="dashboard-bento-stage-pill"
                                        title={`${item.stage} · ${item.name}`}
                                      >
                                        <strong className="tabular-nums">{item.stage}</strong>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : (
                                <div className="dashboard-bento-tile-head">
                                  <span className="inline-flex min-w-0 items-center gap-1.5">
                                    <span className="dashboard-flow-rail-dot" aria-hidden="true" />
                                    <span className="truncate text-xs font-medium text-secondary">今日流程</span>
                                  </span>
                                  {lastUpdateDate && (
                                    <span className="dashboard-bento-tile-meta tabular-nums">
                                      {lastUpdateDate.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="dashboard-bento-launch-foot">
                              <SpringPresence show={isWideViewport} preset="scaleFade" spring="presence" className="dashboard-flow-dock-links" presenceKey="dashboard-flow-shortcuts">
                                <div className="dashboard-flow-shortcuts" aria-label="快捷入口">
                                  {([{ label: '自动化', tab: 'automation', Icon: Bot }, { label: '作业', tab: 'combat', Icon: Swords }, { label: '养成', tab: 'training', Icon: Target }] as const).map(({ label, tab, Icon }) => (
                                    <ReactBitsGlassButton
                                      key={tab}
                                      type="button"
                                      tint="auto"
                                      borderRadius={25}
                                      iconOnly
                                      onClick={() => setActiveTab(tab)}
                                      className="dashboard-flow-shortcut-btn"
                                      aria-label={`打开${label}`}
                                      title={label}
                                    >
                                      <Icon className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
                                    </ReactBitsGlassButton>
                                  ))}
                                </div>
                              </SpringPresence>

                              <GlassActionButton
                                onAction={async () => { if (!await runTodayFlow()) throw new Error('今日流程未启动') }}
                                onActionError={() => {}}
                                material="prominent"
                                tint="var(--app-glass-prominent-bg)"
                                size="md"
                                style={{
                                  height: isNarrowViewport ? 36 : 38,
                                  paddingLeft: 0,
                                  paddingRight: isNarrowViewport ? 45 : 48,
                                  color: 'var(--app-on-accent)',
                                }}
                                disabled={quickStartLoading || activityPreflightLoading || flowIsRunning || !automationAvailable}
                                data-status-key={quickStartLoading ? 'starting' : flowIsRunning ? 'running' : 'ready'}
                                className="dashboard-flow-primary-action dashboard-flow-action-button justify-center whitespace-nowrap"
                                title={flowIsRunning ? '今日流程正在运行' : '立即执行今日流程'}
                                pendingLabel="启动中"
                                successLabel="已启动"
                                resetAfter={2400}
                              >
                                {flowIsRunning ? '正在运行' : '开始今日流程'}
                              </GlassActionButton>
                            </div>
                          </div>
                        </Card>
                      </div>
                    </div>
                  </div>
                </div>
              </SpringCard>
              <SpringCard ref={flowPreviewRef} className="dashboard-flow-preview-slot min-w-0" layoutDependency={reflowKey}><DashboardPreviewEntry /></SpringCard>
            </div>

            <SpringPresence show={Boolean(deviceStats) || !deviceStatsSettled} preset="collapse" spring="collapse" className="dashboard-device-slot" presenceKey="dashboard-device-slot">
              <SkeletonGate
                loading={!deviceStats && !deviceStatsSettled}
                skeleton={<DeviceTelemetryStripSkeleton />}
                label="正在加载设备状态"
              >
                {deviceStats ? (
                  <DeviceTelemetryStrip stats={deviceStats} temperatureHistory={temperatureHistory} />
                ) : null}
              </SkeletonGate>
            </SpringPresence>
          </div>

          <div className="dashboard-summary-grid">
            {(() => {
              const eliteOperators: TrainingSummaryOperator[] = trainingSummary.topOperators?.length
                ? trainingSummary.topOperators
                : trainingSummary.topNames.map(name => ({ name, badge: '精二', subtitle: '精二规划', detail: `${name} · 精二规划` }))
              const masteryTrack: TrainingSummaryTrackData = masteryStatus
                ? buildMasteryTrack(masteryStatus)
                : (trainingSummary.mastery ?? { count: 0, operators: [], live: false })
              const moduleTrack: TrainingSummaryTrackData = trainingSummary.modules ?? { count: 0, operators: [] }
              const tracks = [
                { key: 'elite' as const, label: '精英化', icon: <ElitePhaseIcon phase={2} size={13} />, toneClass: 'is-elite', count: trainingSummary.count, operators: eliteOperators, live: false },
                { key: 'mastery' as const, label: '专精', icon: <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />, toneClass: 'is-mastery', count: masteryTrack.count, operators: masteryTrack.operators, live: Boolean(masteryTrack.live) },
                { key: 'module' as const, label: '模组', icon: <Puzzle className="h-3.5 w-3.5" strokeWidth={2} />, toneClass: 'is-module', count: moduleTrack.count, operators: moduleTrack.operators, live: false },
              ]
              const totalTrainingCount = tracks.reduce((sum, track) => sum + track.count, 0)
              return (
                <SpringCard className="min-w-0 h-full" layoutDependency={reflowKey}>
                  <Card smoothCorners padding="none" className="dashboard-summary-card dashboard-training-card h-full is-training">
                    <div className="dashboard-summary-header">
                      <div className="dashboard-summary-heading">
                        <span className="dashboard-summary-icon" aria-hidden="true"><Target className="h-6 w-6" strokeWidth={1.8} /></span>
                        <div className="app-card-title min-w-0 text-base font-bold text-primary">养成摘要</div>
                        {totalTrainingCount > 0 && (
                          <span className="dashboard-feed-count">{totalTrainingCount} 项</span>
                        )}
                      </div>
                      <ReactBitsGlassButton
                        onClick={() => openTrainingMode()}
                        icon={<ChevronRight className="h-4 w-4" />}
                        tint="auto"
                        borderRadius={25}
                        size="sm"
                        iconOnly
                        title="打开养成"
                        aria-label="打开养成"
                        className="lg-host lg-button p-0 dashboard-summary-action text-[var(--app-text)]"
                      />
                    </div>
                    <div className="dashboard-summary-body">
                      {totalTrainingCount > 0 ? (
                        <div className="dashboard-deck-grid" role="list" aria-label="养成队列卡牌堆叠摘要">
                          {tracks.map(track => {
                            const lead = track.operators[0]
                            return (
                              <button
                                key={track.key}
                                type="button"
                                onClick={() => openTrainingMode(track.key)}
                                title={lead?.detail || `${track.label}：暂无目标`}
                                className={`dashboard-deck-col ${track.toneClass}${track.count === 0 ? ' is-empty' : ''}${track.live ? ' is-live' : ''}`}
                                aria-label={`${track.label} ${track.count} 项`}
                              >
                                <span className="dashboard-deck-col-head">
                                  <span className="dashboard-deck-col-title">
                                    <span className="dashboard-deck-col-icon" aria-hidden="true">{track.icon}</span>
                                    <span className="dashboard-deck-col-label">{track.label}</span>
                                    {track.live && <span className="dashboard-deck-live-dot" aria-hidden="true" />}
                                  </span>
                                  <span className="dashboard-deck-col-count">{track.count}</span>
                                </span>
                                <span className="dashboard-deck-col-body">
                                  <span className="dashboard-deck-visual-row">
                                    <OperatorCardDeck operators={track.operators} />
                                    {track.count > 1 && (
                                      <span className="dashboard-deck-more-pill">+{track.count - 1}</span>
                                    )}
                                  </span>
                                  <span className="dashboard-deck-col-info">
                                    {lead ? (
                                      <>
                                        <span className="dashboard-training-name">{lead.name}</span>
                                        <DeckStatusRow operator={lead} kind={track.key} />
                                      </>
                                    ) : (
                                      <span className="dashboard-deck-col-empty">暂无目标</span>
                                    )}
                                  </span>
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <>
                          <div className="dashboard-summary-statline">
                            <div className="dashboard-summary-stat-col">
                              <div className="dashboard-summary-number">0</div>
                              <div className="dashboard-summary-number-label">培养目标</div>
                            </div>
                            <div className="dashboard-summary-copy">
                              <div className="text-sm font-semibold text-primary">暂无目标</div>
                            </div>
                          </div>
                          <div className="dashboard-summary-footer is-action">
                            <ReactBitsGlassButton type="button" tint="auto" borderRadius={25} size="sm" onClick={() => openTrainingMode()} className="dashboard-summary-link min-h-11">
                              添加培养目标<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </ReactBitsGlassButton>
                          </div>
                        </>
                      )}
                    </div>
                  </Card>
                </SpringCard>
              )
            })()}
            <SpringCard className="min-w-0 h-full" layoutDependency={reflowKey}>
              <Card smoothCorners padding="none" className="dashboard-summary-card dashboard-activity-feed-card h-full is-drops">
                <div className="dashboard-summary-header">
                  <div className="dashboard-summary-heading">
                    <span className="dashboard-summary-icon" aria-hidden="true"><Activity className="h-6 w-6" strokeWidth={1.8} /></span>
                    <div className="app-card-title min-w-0 text-base font-bold text-primary">今日动态</div>
                    {feedEntries.length > 0 && (
                      <span className="dashboard-feed-count">{feedEntries.length} 条</span>
                    )}
                  </div>
                  <ReactBitsGlassButton
                    onClick={openDropStatistics}
                    icon={<ChevronRight className="h-4 w-4" />}
                    tint="auto"
                    borderRadius={25}
                    size="sm"
                    iconOnly
                    title="打开掉落记录"
                    aria-label="打开掉落记录"
                    className="lg-host lg-button p-0 dashboard-summary-action text-[var(--app-text)]"
                  />
                </div>
                <div className="dashboard-summary-body">
                  {feedEntries.length > 0 ? (
                    <div className="dashboard-feed-scroll app-single-screen-scroll" role="log" aria-label="今日重要动态">
                      {feedEntries.map(entry => (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => openFeedTarget(entry.target)}
                          className={`dashboard-feed-row${entry.live ? ' is-live' : ''}${entry.tone === 'mastery' ? ' is-mastery' : ''}`}
                        >
                          <span className="dashboard-feed-time">
                            {entry.live ? (
                              <>
                                <span className="dashboard-feed-live-dot" aria-hidden="true" />
                                <span>实时</span>
                              </>
                            ) : entry.timeLabel ? (
                              entry.timeLabel
                            ) : (
                              '今日'
                            )}
                          </span>
                          <span className={`dashboard-feed-badge is-${entry.tone}`}>{entry.badge}</span>
                          <span className={`dashboard-feed-main${entry.itemDetails && entry.itemDetails.length > 0 ? ' has-drops' : ''}`}>
                            <TruncatedText as="span" className="dashboard-feed-title" triggerClassName="inline-flex flex-none min-w-0" tooltip={entry.title}>{entry.title}</TruncatedText>
                            {entry.modeBadge && <span className="dashboard-feed-mode">{entry.modeBadge}</span>}
                            {entry.itemDetails && entry.itemDetails.length > 0 ? (
                              <span className="dashboard-drop-item-list">
                                {entry.itemDetails.map((item, j) => (
                                  <SummaryDropTile key={`${item.name}-${j}`} item={item} />
                                ))}
                                {entry.meta && <span className="dashboard-feed-meta">{entry.meta}</span>}
                              </span>
                            ) : entry.detail ? (
                              <TruncatedText as="span" className="dashboard-feed-detail" tooltip={entry.detail}>{entry.detail}</TruncatedText>
                            ) : null}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div className="dashboard-summary-statline">
                        <div className="dashboard-summary-stat-col">
                          <div className="dashboard-summary-number">0</div>
                          <div className="dashboard-summary-number-label">今日动态</div>
                        </div>
                        <div className="dashboard-summary-copy">
                          <div className="text-sm font-semibold text-primary">暂无重要动态</div>
                        </div>
                      </div>
                      <div className="dashboard-summary-footer is-action">
                        <ReactBitsGlassButton type="button" tint="auto" borderRadius={25} size="sm" onClick={openDropStatistics} className="dashboard-summary-link min-h-11">查看掉落数据<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /></ReactBitsGlassButton>
                      </div>
                    </>
                  )}
                </div>
              </Card>
            </SpringCard>
          </div>
        </div>
      </div>
    </SpringLayoutGroup>
  )

  return (
    <SkeletonGate
      loading={!hasLoaded}
      skeleton={<DashboardPageSkeleton />}
      className="min-w-0"
      label="正在加载控制台"
    >
      {hasLoaded ? dashboardContent : null}
    </SkeletonGate>
  )
}
