import { getErrorMessage } from '@/utils/errorMessage'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Activity, Bot, CalendarDays, CheckCircle2, ChevronRight, FlaskConical, PackageOpen, Play, RefreshCw, ServerOff, Sparkles, Swords, Target, WifiOff } from '@/icons'
import { getItemIconUrl, getOpenTodayStages, getTodayDrops, getTrainingQueue, maaApi } from '../services/api'
import { getOperatorAvatarUrl } from '../services/operatorQuotes'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import Icons from './Icons'
import { PageHeader, Card, Button, SmoothPanel, CjkText, TruncatedText, ActivityIndicator } from './common'
import { DashboardPageSkeleton, DeviceTelemetryStripSkeleton, SkeletonGate } from '@/components/skeleton'
import { GlassActionButton, GlassButton } from '@/components/glass'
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
import DashboardPreviewEntry from './DashboardPreviewEntry'
import DeviceTelemetryStrip from './DeviceTelemetryStrip'
import { formatActivitySubtitle } from '../utils/activitySummary'
import { formatRemainingDuration } from '../utils/format'
import { keepNumberWithUnit } from '../utils/typography'
import { formatExecutionSummary, getExecutionLastTask } from '../utils/executionSummary'
import { masteryActiveItem, masteryStateText } from '../utils/masteryIsland'
import { computeLiveSanity } from '../utils/sklandSanity'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useShallow } from 'zustand/react/shallow'
import { useDashboardStore, useMasteryStore, useSklandStore, useStatusStore, useUIStore, type DashboardBusinessSnapshot, type DropSummaryItem, type TrainingSummaryOperator } from '@/state'
import { probeBackendAvailability } from '../hooks/useBackendStatusMonitor'
import { hasSeenOnboarding, markOnboardingSeen } from '../utils/onboarding'
import type { StatusMessageType } from '../utils/statusMessage'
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

function SummaryOperatorTile({ operator }: { operator: TrainingSummaryOperator }) {
  const [failed, setFailed] = useState(false)
  const showImage = Boolean(operator.id) && !failed
  return (
    <div className="dashboard-training-tile" title={operator.name}>
      <div className="dashboard-training-avatar-wrap">
        {showImage ? (
          <img
            src={getOperatorAvatarUrl(operator.id!)}
            alt={operator.name}
            width={48}
            height={48}
            loading="lazy"
            decoding="async"
            className="dashboard-summary-avatar"
            onError={() => setFailed(true)}
          />
        ) : (
          <span className="dashboard-training-avatar-fallback" aria-hidden="true">{operator.name.slice(0, 1)}</span>
        )}
      </div>
      <span className="dashboard-training-name">{operator.name}</span>
    </div>
  )
}

function SummaryDropTile({ item }: { item: DropSummaryItem }) {
  const [failed, setFailed] = useState(false)
  const showImage = Boolean(item.iconId) && !failed
  return (
    <div className="dashboard-drop-item-tile" title={`${item.name}×${item.count}`} aria-label={`${item.name}×${item.count}`}>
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
    </div>
  )
}

function SummaryCard({ kind, icon, title, actionLabel, onAction, count, countLabel, stateTitle, hasFooterList, footer, layoutDependency }: {
  kind: string; icon: ReactNode; title: string; actionLabel: string; onAction: () => void
  count: number; countLabel: string; stateTitle?: string; hasFooterList: boolean; footer: ReactNode
  layoutDependency?: unknown
}) {
  return (
    <SpringCard className="min-w-0 h-full" layoutDependency={layoutDependency}>
      <Card smoothCorners padding="none" className={`dashboard-summary-card h-full ${kind}`}>
        <div className="dashboard-summary-header">
          <div className="dashboard-summary-heading">
            <span className="dashboard-summary-icon" aria-hidden="true">{icon}</span>
            <div className="app-card-title min-w-0 text-base font-bold text-primary">{title}</div>
          </div>
          <GlassButton onClick={onAction} icon={<ChevronRight className="h-4 w-4" />} material="tinted" size="sm" title={actionLabel} aria-label={actionLabel} className="lg-host lg-button p-0 dashboard-summary-action bg-[var(--app-surface-muted)] text-[var(--app-text)]" style={{ width: 36, height: 36, padding: 0 }} />
        </div>
        <div className="dashboard-summary-body">
          <div className="dashboard-summary-statline">
            <div className="dashboard-summary-stat-col">
              <div className={`dashboard-summary-number ${count > 0 ? 'is-nonzero' : ''}`}>{count}</div>
              <div className="dashboard-summary-number-label">{countLabel}</div>
            </div>
            <div className="dashboard-summary-copy">
              {hasFooterList ? footer : stateTitle ? <div className="text-sm font-semibold text-primary">{stateTitle}</div> : null}
            </div>
          </div>
          {!hasFooterList && <div className="dashboard-summary-footer is-action">{footer}</div>}
        </div>
      </Card>
    </SpringCard>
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
      const [, actRes, schedRes, trainRes, dropRes, openRes] = await Promise.allSettled([
        probeBackendAvailability({ showChecking: useStatusStore.getState().backendStatus !== 'available' }),
        maaApi.getActivity(), maaApi.getScheduleExecutionStatus(), getTrainingQueue(), getTodayDrops(), getOpenTodayStages(),
      ])
      if ([actRes, schedRes, trainRes, dropRes, openRes].every(r => r.status === 'fulfilled' && r.value.success)) {
        const activity = (actRes as PromiseFulfilledResult<Awaited<ReturnType<typeof maaApi.getActivity>>>).value.data
        const execution = (schedRes as PromiseFulfilledResult<Awaited<ReturnType<typeof maaApi.getScheduleExecutionStatus>>>).value.data
        const trainData = (trainRes as PromiseFulfilledResult<Awaited<ReturnType<typeof getTrainingQueue>>>).value.data
        const dropData = (dropRes as PromiseFulfilledResult<Awaited<ReturnType<typeof getTodayDrops>>>).value.data
        const openData = (openRes as PromiseFulfilledResult<Awaited<ReturnType<typeof getOpenTodayStages>>>).value.data
        const queue = Array.isArray(trainData) ? asRecordArray(trainData) : isRecord(trainData) ? asRecordArray(trainData.queue) : null
        const drops = Array.isArray(dropData) ? asRecordArray(dropData) : isRecord(dropData) ? asRecordArray(dropData.records) : null
        const open = isRecord(openData) ? asStageSummaryArray(openData.open) : null
        const closed = isRecord(openData) ? asStageSummaryArray(openData.closed) : null
        if (!isRecord(activity) || !isRecord(execution) || !isValidActivityCompletion(activity.completion) || !queue || !drops || !open || !closed) return

        const code = firstString(activity.code, activity.id)
        const name = firstString(activity.name, activity.displayName, activity.stageName)
        const rawLastResult = execution.lastResult || execution.result || execution.lastMessage
        snapshot = {
          activitySummary: {
            available: activity.isActive === true || activity.available === true || Boolean(code || name),
            status: typeof activity.status === 'string' ? activity.status as DashboardBusinessSnapshot['activitySummary']['status'] : undefined,
            failure: isRecord(activity.failure) ? firstString(activity.failure.message) : undefined,
            code, name, tip: firstString(activity.tip, activity.description),
            startTime: toOptionalTimestamp(activity.startTime), endTime: toOptionalTimestamp(activity.endTime),
            completion: normalizeActivityCompletion(activity.completion),
          },
          scheduleSummary: {
            isRunning: execution.isRunning === true || execution.running === true || execution.executing === true,
            currentTask: firstString(execution.taskName, execution.currentTask, isRecord(execution.task) ? execution.task.name : undefined),
            message: firstString(execution.message, execution.status),
            lastTask: firstString(execution.lastTaskName, execution.lastTask, execution.completedTask) || getExecutionLastTask(rawLastResult),
            lastResult: formatExecutionSummary(rawLastResult),
          },
          trainingSummary: (() => {
            const topOperators = queue
              .map(i => {
                const operatorName = firstString(i.operatorName, isRecord(i.operator) ? i.operator.name : undefined, i.name, i.nickname)
                if (!operatorName) return null
                const operatorId = firstString(i.operatorId, isRecord(i.operator) ? i.operator.id : undefined, i.id)
                return operatorId ? { id: operatorId, name: operatorName } : { name: operatorName }
              })
              .filter((op): op is TrainingSummaryOperator => op !== null)
              .slice(0, 4)
            return {
              count: queue.length,
              topNames: topOperators.slice(0, 3).map(op => op.name),
              topOperators,
            }
          })(),
          dropSummary: {
            count: drops.length,
            recent: [...drops].reverse().slice(0, 3).map(r => {
              const itemDetails = extractDropItems(r.drops) ?? extractDropItems(r.items)
              return {
                stage: firstString(r.stageName, r.stageCode, r.stage) || '未知关卡',
                items: formatDropItems(itemDetails) ?? firstString(r.itemName) ?? '暂无材料明细',
                ...(itemDetails ? { itemDetails } : {}),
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
  const setCombatCopilotPrefill = useUIStore(s => s.setCombatCopilotPrefill)
  const { backendStatus, backendMessage, runStatus } = useStatusStore(useShallow(s => ({ backendStatus: s.backendStatus, backendMessage: s.backendMessage, runStatus: s.runStatus })))
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const setStatusActive = useStatusStore(s => s.setActive)
  const isOnline = useOnlineStatus()
  const openDropStatistics = useCallback(() => { setStatisticsTab('drops'); setActiveTab('statistics') }, [setActiveTab, setStatisticsTab])

  const { hasLoaded, lastUpdate, activitySummary, scheduleSummary, trainingSummary, dropSummary, openStageSummary, deviceStats, temperatureHistory } = useDashboardStore(useShallow(s => ({
    hasLoaded: s.hasLoaded, lastUpdate: s.lastUpdate, activitySummary: s.activitySummary, scheduleSummary: s.scheduleSummary,
    trainingSummary: s.trainingSummary, dropSummary: s.dropSummary, openStageSummary: s.openStageSummary,
    deviceStats: s.deviceStats, temperatureHistory: s.temperatureHistory,
  })))
  const masteryStatus = useMasteryStore(s => s.status)
  const sklandStatus = useSklandStore(s => s.status)
  const sklandPending = useSklandStore(s => s.pending)
  const syncSkland = useSklandStore(s => s.sync)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const [sanityClockMs, setSanityClockMs] = useState(() => Date.now())
  const [failedDoctorAvatarId, setFailedDoctorAvatarId] = useState<string | null>(null)
  const wasOnlineRef = useRef(isOnline)
  const reflowKey = useBreakpointReflowKey(DASHBOARD_REFLOW_QUERIES)
  const isNarrowViewport = useMediaQuery('(max-width: 640px)', false)
  const isWideViewport = !isNarrowViewport
  const { flowGridRef, flowCardRef, flowPreviewRef, flowGridStyle } = useDashboardFlowLayout(hasLoaded)
  const [quickStartLoading, setQuickStartLoading] = useState(false)
  const [activityPreflightLoading, setActivityPreflightLoading] = useState(false)
  const [activityRunStatus, setActivityRunStatus] = useState('')
  const [quickStartMessage, setQuickStartMessage] = useState('')
  const [quickStartMessageType, setQuickStartMessageType] = useState<StatusMessageType>('default')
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
  const setFeedback = (msg: string, type: StatusMessageType, alsoGlobal = false) => {
    setQuickStartMessage(msg); setQuickStartMessageType(type)
    if (alsoGlobal) setStatusMessage(msg, type)
  }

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
    const stale = cache.lastRefreshAttemptAt === null || Date.now() - cache.lastRefreshAttemptAt >= DASHBOARD_REFRESH_INTERVAL_MS
    const onVis = () => {
      if (document.hidden || isDashboardInactive()) return
      if (timer !== null) { window.clearTimeout(timer); timer = null }
      refreshThenSchedule()
    }
    document.addEventListener('visibilitychange', onVis)
    if (!cache.hasLoaded || stale) refreshThenSchedule()
    else schedule()
    return () => { disposed = true; document.removeEventListener('visibilitychange', onVis); if (timer !== null) window.clearTimeout(timer) }
  }, [])

  useEffect(() => { if (isOnline && !wasOnlineRef.current) void refreshDashboardData(true); wasOnlineRef.current = isOnline }, [isOnline])

  const unavailableText = serviceStatus === 'offline' ? '当前网络已断开，恢复连接后再试。' : '后端服务暂不可用，请重试连接。'

  const runTodayFlow = async (): Promise<boolean> => {
    if (!automationAvailable) { setFeedback(unavailableText, 'warning'); return false }
    setQuickStartLoading(true); setFeedback('', 'info')
    try {
      const cfg = await maaApi.loadUserConfig<{ taskFlow?: unknown[] }>('automation-tasks')
      const flow = Array.isArray(cfg?.data?.taskFlow) ? cfg.data.taskFlow : []
      if (!cfg.success || !flow.length) { setFeedback('还没有配置今日流程，先去自动化页保存任务流。', 'warning'); setActiveTab('automation'); return false }
      const res = await maaApi.executeScheduleNow('dashboard-quick-start', flow, false)
      if (res.success) { setFeedback(res.message || '今日流程已开始执行', 'success'); await loadDashboardData(); return true }
      setFeedback(res.message || '今日流程启动失败', 'error')
      return false
    } catch (e) { setFeedback(getErrorMessage(e) || '今日流程启动失败', 'error'); return false } finally { setQuickStartLoading(false) }
  }

  const prepareCurrentActivity = async () => {
    if (!automationAvailable) { setFeedback(unavailableText, 'warning', true); return }
    setActivityPreflightLoading(true); setActivityRunStatus('正在获取当前活动作业集'); setStatusActive(true)
    setFeedback('正在获取当前活动作业集…', 'info', true)
    try {
      const res = await maaApi.getActivityCopilotCandidates()
      const data = res.data as { reason?: string; matchingSet?: { id?: unknown; name?: unknown } | null; matchingSets?: Array<{ id?: unknown; name?: unknown }>; stages?: Array<{ candidates?: unknown[] }> } | undefined
      const match = data?.matchingSet || data?.matchingSets?.[0]
      const setId = match?.id == null ? '' : String(match.id).trim()
      const hasStage = Array.isArray(data?.stages) && data.stages.some(s => Array.isArray(s?.candidates) && s.candidates.length > 0)
      if (!res.success || (!setId && !hasStage)) { setFeedback(data?.reason || maaApi.getErrorMessage(res) || '当前活动没有可用的作业集。', 'warning', true); return }
      const setName = typeof match?.name === 'string' && match.name ? match.name : null
      setCombatCopilotPrefill({ setId, name: setName, activityName: activitySummary.name || null, fallback: !setId })
      setActiveTab('combat')
      setFeedback(setId ? (setName ? `已将「${setName}」填入自动战斗，请点击立即执行。` : '已将当前活动作业集填入自动战斗，请点击立即执行。') : '当前活动没有可用作业集，已准备逐关作业，请点击立即执行。', 'success', true)
    } catch (e) { setFeedback(getErrorMessage(e) || '获取当前活动作业集失败', 'error', true) } finally {
      setActivityRunStatus(''); setActivityPreflightLoading(false); setStatusActive(false)
    }
  }

  const lastUpdateDate = lastUpdate ? new Date(lastUpdate) : null
  const sklandConfigured = Boolean(sklandStatus?.configured)
  const liveSanity = useMemo(
    () => (sklandConfigured ? computeLiveSanity(sklandStatus?.sanity, sanityClockMs) : null),
    [sklandConfigured, sklandStatus?.sanity, sanityClockMs],
  )

  useEffect(() => {
    if (!sklandConfigured || !liveSanity || liveSanity.isFull) return
    const timer = window.setInterval(() => setSanityClockMs(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [sklandConfigured, liveSanity])

  const doctorTelemetry = useMemo(() => {
    if (!sklandConfigured || !sklandStatus) return [] as Array<{ key: string; label: string; value: string; tone?: 'done' | 'warn' | 'accent' }>
    const items: Array<{ key: string; label: string; value: string; tone?: 'done' | 'warn' | 'accent' }> = []
    if (sklandStatus.routine && sklandStatus.routine.dailyTotal > 0) {
      items.push({
        key: 'daily',
        label: '日常',
        value: `${sklandStatus.routine.dailyCurrent}/${sklandStatus.routine.dailyTotal}`,
        tone: sklandStatus.routine.dailyCurrent >= sklandStatus.routine.dailyTotal ? 'done' : undefined,
      })
    }
    if (sklandStatus.routine && sklandStatus.routine.weeklyTotal > 0) {
      items.push({
        key: 'weekly',
        label: '周常',
        value: `${sklandStatus.routine.weeklyCurrent}/${sklandStatus.routine.weeklyTotal}`,
        tone: sklandStatus.routine.weeklyCurrent >= sklandStatus.routine.weeklyTotal ? 'done' : undefined,
      })
    }
    if (sklandStatus.campaign && sklandStatus.campaign.total > 0) {
      items.push({
        key: 'campaign',
        label: '剿灭',
        value: `${sklandStatus.campaign.current}/${sklandStatus.campaign.total}`,
        tone: sklandStatus.campaign.current >= sklandStatus.campaign.total ? 'done' : undefined,
      })
    }
    if (sklandStatus.building && sklandStatus.building.laborMax > 0) {
      items.push({
        key: 'labor',
        label: '无人机',
        value: `${sklandStatus.building.laborCurrent}/${sklandStatus.building.laborMax}`,
        tone: sklandStatus.building.laborCurrent >= sklandStatus.building.laborMax ? 'warn' : undefined,
      })
    }
    if (sklandStatus.building && sklandStatus.building.tiredCount > 0) {
      items.push({ key: 'tired', label: '疲劳', value: `${sklandStatus.building.tiredCount}`, tone: 'warn' })
    }
    if (sklandStatus.building && sklandStatus.building.recruitReady > 0) {
      items.push({ key: 'recruit', label: '公招可领', value: `${sklandStatus.building.recruitReady}`, tone: 'accent' })
    }
    if (sklandStatus.training && sklandStatus.training.remainSecs > 0) {
      items.push({
        key: 'training',
        label: sklandStatus.training.traineeName ? `训练室 ${sklandStatus.training.traineeName}` : '训练室',
        value: formatRemainingDuration(sklandStatus.training.remainSecs),
        tone: 'accent',
      })
    }
    return items
  }, [sklandConfigured, sklandStatus])

  const doctorName = sklandStatus?.nickname || '博士'
  const doctorLevel = sklandStatus?.profile?.level
  const doctorAvatarCharId = sklandConfigured
    ? resolveDoctorAvatarCharId(sklandStatus?.profile?.avatarType, sklandStatus?.profile?.avatarId, sklandStatus?.profile?.secretaryCharId)
    : null
  const showDoctorAvatar = Boolean(doctorAvatarCharId) && failedDoctorAvatarId !== doctorAvatarCharId
  const doctorSubMeta = [
    sklandStatus?.channel,
    sklandStatus?.uid ? `UID ${sklandStatus.uid}` : null,
    sklandStatus?.profile?.mainStageProgress ? `主线 ${sklandStatus.profile.mainStageProgress}` : null,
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

  const flowIsRunning = scheduleSummary.isRunning || runStatus.isRunning
  const masteryRunning = automationAvailable && masteryStatus?.campaign.status === 'running'
  const masteryItem = masteryRunning ? masteryActiveItem(masteryStatus) : null
  const masteryDesc = masteryRunning ? (masteryItem ? [masteryItem.operatorName, masteryItem.skillName, masteryStateText(masteryStatus)].filter(Boolean).join(' · ') : masteryStateText(masteryStatus)) : ''
  const connTitle = serviceStatus === 'offline' ? '当前网络离线' : serviceStatus === 'unavailable' ? '后端服务不可用' : '正在检查服务'
  const connDesc = serviceStatus === 'offline' ? '恢复网络连接后会自动重新检查服务' : serviceStatus === 'unavailable' ? (backendMessage || '确认 La Pluma 服务已启动后重试') : '正在确认自动化服务状态'
  const flowTitle = !automationAvailable ? connTitle : activityPreflightLoading ? (activityRunStatus || '正在准备当前活动') : flowIsRunning ? (scheduleSummary.currentTask || '流程执行中') : quickStartLoading ? '正在启动今日流程' : masteryRunning ? '自动专精中' : '准备就绪'
  const flowDescRaw = !automationAvailable ? connDesc : (activityPreflightLoading || quickStartLoading) ? '' : flowIsRunning ? (scheduleSummary.message || '') : masteryRunning ? masteryDesc : (scheduleSummary.message || '')
  const flowDesc = flowDescRaw ? keepNumberWithUnit(flowDescRaw) : ''
  const flowStatusLabel = serviceStatus === 'offline' ? '网络离线' : serviceStatus === 'unavailable' ? '服务不可用' : (serviceStatus === 'checking' || serviceStatus === 'unknown') ? '检查中' : activityPreflightLoading ? '准备中' : flowIsRunning ? '执行中' : quickStartLoading ? '启动中' : masteryRunning ? '专精中' : '待命'
  const flowContextLabel = automationAvailable && flowIsRunning ? '当前任务' : (activityPreflightLoading || quickStartLoading) ? '当前操作' : masteryRunning ? '技能专精' : ''
  const showSanityHero = sklandConfigured && automationAvailable && !flowIsRunning && !masteryRunning && !quickStartLoading && !activityPreflightLoading && liveSanity !== null
  const sanityTone = liveSanity?.isFull ? 'is-full' : liveSanity?.isHigh ? 'is-high' : ''
  const sanityRecoveryText = !liveSanity
    ? ''
    : liveSanity.isFull
      ? '理智已回满'
      : `${formatRemainingDuration(liveSanity.remainSecs)}后回满${liveSanity.fullAtLabel ? ` · ${liveSanity.fullAtLabel}` : ''}`
  const heroTone = [
    automationAvailable && (flowIsRunning || masteryRunning) ? 'is-running' : '',
    serviceStatus === 'offline' ? 'is-warning' : serviceStatus === 'unavailable' ? 'is-danger' : '',
    showSanityHero && liveSanity?.isFull ? 'is-danger' : showSanityHero && liveSanity?.isHigh ? 'is-warning' : '',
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

  const metrics = [
    { id: 'activity', label: '当前活动', value: activitySummary.available ? (activitySummary.name || activitySummary.code || '进行中') : '暂无活动', sub: keepNumberWithUnit(formatActivitySubtitle(activitySummary)), Icon: CalendarDays, progress: activityProgress },
    { id: 'training', label: '养成目标', value: keepNumberWithUnit(`${trainingSummary.count} 项`), sub: trainingSummary.topNames.length > 0 ? trainingSummary.topNames.join('、') : '尚未添加目标', Icon: Target, progress: undefined },
    { id: 'drops', label: '今日掉落', value: keepNumberWithUnit(`${dropSummary.count} 条`), sub: dropSummary.recent[0]?.items || '暂无记录', Icon: PackageOpen, progress: undefined },
  ] as const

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
              {serviceStatus === 'unavailable' && <Button onClick={() => loadDashboardData()} variant="secondary" size="sm" icon={<Icons.RefreshCw />}>重试连接</Button>}
            </SmoothPanel>
          </SpringPresence>

          <SpringPresence show={activitySummary.status === 'unavailable' || activitySummary.status === 'stale'} preset="collapse" spring="collapse" presenceKey="dashboard-activity-alert">
            <div className={`flex flex-wrap items-center justify-between gap-4 rounded-xl px-3 py-2 text-sm ${activitySummary.status === 'stale' ? 'status-warning' : 'status-danger'}`} role="status">
              <span>{activitySummary.status === 'stale' ? '活动信息可能已过期，正在使用上次成功读取的数据。' : activitySummary.failure || '活动信息暂时不可用，请检查 MAA 活动数据或网络。'}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadDashboardData()}>重试</Button>
            </div>
          </SpringPresence>

          <div className="dashboard-bento-main">
            <div ref={flowGridRef} className="dashboard-flow-layout" style={flowGridStyle}>
              <SpringCard ref={flowCardRef} className="min-w-0" layoutDependency={reflowKey}>
                <div className={`dashboard-flow-glow-shell status-border-beam ${quickStartLoading || activityPreflightLoading || flowIsRunning ? 'is-active' : ''}`} aria-busy={quickStartLoading || activityPreflightLoading || flowIsRunning}>
                  <Card smoothCorners padding="none" className="dashboard-flow-card">
                    <div className={`dashboard-flow-hero ${heroTone}`}>
                      <div className="dashboard-flow-header">
                        {sklandConfigured ? (
                          <button
                            type="button"
                            className="dashboard-flow-doctor-trigger"
                            onClick={() => setSklandModalOpen(true)}
                            title="管理或切换森空岛账号"
                          >
                            <span className="dashboard-flow-doctor-avatar" aria-hidden="true">
                              {showDoctorAvatar && doctorAvatarCharId ? (
                                <img
                                  src={getOperatorAvatarUrl(doctorAvatarCharId)}
                                  alt=""
                                  width={40}
                                  height={40}
                                  decoding="async"
                                  className="h-full w-full object-cover"
                                  onError={() => setFailedDoctorAvatarId(doctorAvatarCharId)}
                                />
                              ) : (
                                <span className="dashboard-flow-doctor-initial">{doctorName.slice(0, 1)}</span>
                              )}
                            </span>
                            <span className="min-w-0 flex-1 text-left">
                              <span className="flex items-baseline gap-2">
                                <h2 className="dashboard-flow-title truncate text-primary">{doctorName}</h2>
                                {doctorLevel ? (
                                  <span className="dashboard-flow-doctor-lv tabular-nums">Lv.{doctorLevel}</span>
                                ) : null}
                                {sklandAccountCount > 1 ? (
                                  <span className="dashboard-flow-doctor-multi tabular-nums">· {sklandAccountCount} 账号</span>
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
                          <div className="flex min-w-0 items-center gap-3">
                            <div className={`dashboard-flow-mark ${heroTone}`} aria-hidden="true"><Activity className="h-6 w-6" strokeWidth={2} /></div>
                            <div className="min-w-0">
                              <h2 className="dashboard-flow-title truncate text-primary">今日流程</h2>
                              <div className="dashboard-flow-subtitle flex items-center gap-1.5 truncate tabular-nums">
                                {lastUpdateDate && (
                                  <span>最近同步 {lastUpdateDate.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                                )}
                                {lastUpdateDate && <span aria-hidden="true">·</span>}
                                <button
                                  type="button"
                                  className="dashboard-flow-bind-link"
                                  onClick={() => setSklandModalOpen(true)}
                                >
                                  <span>关联森空岛</span>
                                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                        <div className="dashboard-flow-meta flex shrink-0 items-center gap-1.5">
                          {sklandConfigured && (
                            <button
                              type="button"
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
                            </button>
                          )}
                          <div className={`dashboard-flow-status ${automationAvailable && (flowIsRunning || masteryRunning) ? 'is-running' : ''} ${automationAvailable && (activityPreflightLoading || quickStartLoading) ? 'is-checking' : ''} ${serviceStatus === 'offline' ? 'status-warning' : serviceStatus === 'unavailable' ? 'status-danger' : ''}`}>
                            <span className="dashboard-flow-status-dot" />{flowStatusLabel}
                          </div>
                        </div>
                      </div>

                      <div className={`dashboard-flow-command ${heroTone}`}>
                        {showSanityHero && liveSanity ? (
                          <div className="dashboard-flow-copy is-sanity-hero min-w-0">
                            <div className="dashboard-flow-sanity-eyebrow">
                              <FlaskConical className={`dashboard-flow-sanity-icon ${sanityTone}`} strokeWidth={2} aria-hidden="true" />
                              <span className="text-xs font-semibold text-secondary">理智</span>
                              <span className="text-tertiary" aria-hidden="true">·</span>
                              <span className={`dashboard-flow-sanity-recovery ${sanityTone}`}>{sanityRecoveryText}</span>
                            </div>
                            <div className="dashboard-flow-sanity-figure">
                              <span className={`dashboard-flow-sanity-value ${sanityTone}`}>{liveSanity.current}</span>
                              <span className="dashboard-flow-sanity-slash" aria-hidden="true">/</span>
                              <span className="dashboard-flow-sanity-max">{liveSanity.max}</span>
                            </div>
                            <div
                              className="dashboard-flow-sanity-track"
                              role="progressbar"
                              aria-label="当前理智"
                              aria-valuemin={0}
                              aria-valuemax={liveSanity.max}
                              aria-valuenow={liveSanity.current}
                              aria-valuetext={`${liveSanity.current}/${liveSanity.max}（${sanityRecoveryText}）`}
                            >
                              <span
                                className={`dashboard-flow-sanity-fill ${sanityTone}`}
                                style={{ width: `${liveSanity.percent}%` }}
                              />
                            </div>
                            {doctorTelemetry.length > 0 && (
                              <div className="dashboard-flow-telemetry-line">
                                {doctorTelemetry.map((item, idx) => (
                                  <span key={item.key} className="dashboard-flow-telemetry-item">
                                    {idx > 0 && <span className="dashboard-flow-telemetry-sep" aria-hidden="true">·</span>}
                                    <span className={`dashboard-flow-telemetry-entry${item.tone ? ` is-${item.tone}` : ''}`}>
                                      <span>{item.label}</span>
                                      <strong className="tabular-nums">{item.value}</strong>
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="dashboard-flow-copy min-w-0">
                            {flowContextLabel && (
                              <div className="dashboard-flow-context-slot">
                                <div className="dashboard-flow-context-badge text-xs font-medium">{flowContextLabel}</div>
                              </div>
                            )}
                            <div className="app-hero-title truncate text-[1.75rem] font-bold tracking-[-0.035em] text-primary"><CjkText>{flowTitle}</CjkText></div>
                            {flowDesc && (
                              <div className="dashboard-flow-description mt-1.5 flex min-w-0 items-center gap-1.5">
                                <span className={`dashboard-flow-command-icon ${heroTone}`} aria-hidden="true">
                                  {serviceStatus === 'offline' ? <WifiOff className="h-3.5 w-3.5" strokeWidth={2} /> : serviceStatus === 'unavailable' ? <ServerOff className="h-3.5 w-3.5" strokeWidth={2} /> : flowIsRunning ? <Activity className="h-3.5 w-3.5" strokeWidth={2.1} /> : masteryRunning ? <Sparkles className="h-3.5 w-3.5" strokeWidth={2} /> : <Play className="h-3 w-3" strokeWidth={2.2} />}
                                </span>
                                <TruncatedText as="div" className="dashboard-flow-command-desc min-w-0 flex-1 text-[13px] text-secondary" tooltip={flowDesc}>{flowDesc}</TruncatedText>
                              </div>
                            )}
                            {sklandConfigured && liveSanity && (
                              <div className="dashboard-flow-inline-sanity">
                                <FlaskConical className={`h-3 w-3 shrink-0 ${sanityTone === 'is-full' ? 'text-[var(--app-danger-text)]' : sanityTone === 'is-high' ? 'text-[var(--app-warning-text)]' : 'text-[var(--app-accent-strong)]'}`} aria-hidden="true" />
                                <span className="tabular-nums font-semibold text-primary">{liveSanity.current}/{liveSanity.max}</span>
                                <span className="text-tertiary" aria-hidden="true">·</span>
                                <span className={`truncate ${sanityTone === 'is-full' ? 'text-[var(--app-danger-text)]' : 'text-secondary'}`}>{sanityRecoveryText}</span>
                              </div>
                            )}
                          </div>
                        )}
                        <div className="dashboard-flow-actions">
                          <SpringPresence show={activitySummary.available && isWideViewport} preset="scaleFade" spring="snappy" className="flex min-w-0" presenceKey="dashboard-activity-action">
                            <GlassButton
                              ref={activityBtnRef}
                              onClick={prepareCurrentActivity} size="md" material="tinted" style={{ height: 44 }}
                              disabled={quickStartLoading || activityPreflightLoading || flowIsRunning || !automationAvailable}
                              aria-busy={activityPreflightLoading || undefined} data-status-key={activityPreflightLoading ? 'running' : 'ready'}
                              className={`lg-host lg-button dashboard-flow-activity-action dashboard-flow-action-button justify-center whitespace-nowrap bg-[var(--app-surface-muted)] text-[var(--app-text)] ${activityCompleted ? 'is-completed' : ''}`}
                              title={activityCompleted ? '重新准备当前活动作业（不会立即开战）' : '获取当前活动作业集并填入自动战斗页'}
                              aria-label={activityCompleted ? '重新执行当前活动' : '打当前活动'} iconPosition="start"
                              icon={activityPreflightLoading ? undefined : activityCompleted ? <CheckCircle2 className="h-4 w-4" strokeWidth={2} /> : <Target className="h-4 w-4" strokeWidth={2} />}
                            >
                              {activityPreflightLoading ? (
                                <span className="inline-flex items-center justify-center"><ActivityIndicator size="sm" /><span className="sr-only">准备中</span></span>
                              ) : activityCompleted ? (<><span className="dashboard-flow-activity-completed-label">活动已通关</span><span className="dashboard-flow-activity-run-label">打当前活动</span></>) : '打当前活动'}
                            </GlassButton>
                          </SpringPresence>
                          <GlassActionButton
                            onAction={async () => { if (!await runTodayFlow()) throw new Error('今日流程未启动') }}
                            onActionError={() => {}} material="tinted" size="md"
                            style={{ height: 44, paddingLeft: 10, paddingRight: 65, backgroundColor: 'var(--app-accent-action)', color: 'var(--app-on-accent)' }}
                            disabled={quickStartLoading || activityPreflightLoading || flowIsRunning || !automationAvailable}
                            data-status-key={quickStartLoading ? 'starting' : flowIsRunning ? 'running' : 'ready'}
                            className="dashboard-flow-primary-action dashboard-flow-action-button justify-center whitespace-nowrap"
                            title={flowIsRunning ? '今日流程正在运行' : '立即执行今日流程'} pendingLabel="启动中" successLabel="已启动" resetAfter={2400}
                          >
                            {flowIsRunning ? '正在运行' : '开始今日流程'}
                          </GlassActionButton>
                        </div>
                      </div>
                    </div>

                    <SpringPresence show={Boolean(quickStartMessage)} preset="collapse" spring="collapse" presenceKey="dashboard-flow-feedback">
                      <div className={`dashboard-flow-message is-${quickStartMessageType} text-xs`} data-dashboard-flow-feedback>
                        <span className="dashboard-flow-message-dot" aria-hidden="true" /><span className="min-w-0 flex-1">{quickStartMessage}</span>
                      </div>
                    </SpringPresence>

                    <div className="dashboard-flow-metrics">
                      {metrics.map(({ id, label, value, sub, Icon, progress }) => {
                        const metricBody = (
                          <>
                            <div className="dashboard-flow-metric-head">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <Icon className="h-3.5 w-3.5 shrink-0 text-tertiary" strokeWidth={1.9} />
                                <span className="truncate text-[11.5px] font-medium text-secondary">{label}</span>
                              </div>
                              {id === 'activity' && activitySummary.available && (
                                <button
                                  type="button"
                                  onClick={prepareCurrentActivity}
                                  disabled={quickStartLoading || activityPreflightLoading || flowIsRunning || !automationAvailable}
                                  aria-busy={activityPreflightLoading || undefined}
                                  aria-label={activityCompleted ? '重新准备当前活动' : '开打当前活动'}
                                  title={activityCompleted ? '重新准备当前活动作业（不会立即开战）' : '获取当前活动作业集并填入自动战斗页'}
                                  className={`dashboard-flow-metric-action ${activityCompleted ? 'is-completed' : ''}`}
                                >
                                  {activityPreflightLoading ? (
                                    <ActivityIndicator size="sm" />
                                  ) : activityCompleted ? (
                                    <>
                                      <CheckCircle2 className="h-3 w-3" strokeWidth={2.1} aria-hidden="true" />
                                      <span>已通关</span>
                                    </>
                                  ) : (
                                    <>
                                      <span>开打</span>
                                      <ChevronRight className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                            <TruncatedText as="div" className="dashboard-flow-metric-value mt-2 tabular-nums text-primary" tooltip={value}>{value}</TruncatedText>
                            <TruncatedText as="div" className="mt-1 text-xs text-secondary" tooltip={sub}>{sub}</TruncatedText>
                            {progress && (
                              <div className="dashboard-flow-metric-progress">
                                {progress.value && <span className="dashboard-flow-metric-progress-value">{progress.value}</span>}
                                <div className="dashboard-flow-metric-progress-track" role="progressbar" aria-label={progress.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.percent)} aria-valuetext={progress.valueText}>
                                  <span style={{ width: `${progress.percent}%` }} />
                                </div>
                              </div>
                            )}
                          </>
                        )
                        if (id === 'drops') {
                          return (
                            <SpringPresence key={label} show={isWideViewport} preset="scaleFade" spring="presence" className="dashboard-flow-metric min-w-0" presenceKey="dashboard-metric-drops">
                              {metricBody}
                            </SpringPresence>
                          )
                        }
                        return (
                          <SpringReflow key={label} className="dashboard-flow-metric" data-flow-metric={id} layoutDependency={reflowKey}>
                            {metricBody}
                          </SpringReflow>
                        )
                      })}
                    </div>

                    <SpringPresence show={isWideViewport} preset="collapse" spring="collapse" presenceKey="dashboard-flow-stages">
                      <div className="dashboard-flow-stages">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-2"><span className="dashboard-flow-rail-dot" /><span className="text-xs font-semibold text-primary">今日开放关卡</span></div>
                          <span className="text-[11px] text-secondary">{keepNumberWithUnit(`${openStageSummary.open.length} 个日常本`)}</span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {openStageSummary.open.length > 0
                            ? openStageSummary.open.map(item => <span key={item.stage} className="surface-soft rounded-lg px-2.5 py-1 text-xs font-medium text-primary">{item.stage} · {item.name}</span>)
                            : <span className="rounded-lg px-2.5 py-1 surface-soft text-secondary text-xs">等待开放关卡数据</span>}
                        </div>
                      </div>
                    </SpringPresence>

                    <SpringPresence show={isWideViewport} preset="collapse" spring="collapse" className="mt-auto shrink-0" presenceKey="dashboard-flow-shortcuts">
                      <div className="dashboard-flow-shortcuts" aria-label="快捷入口">
                        {([{ label: '自动化', tab: 'automation', Icon: Bot }, { label: '作业', tab: 'combat', Icon: Swords }, { label: '养成', tab: 'training', Icon: Target }] as const).map(({ label, tab, Icon }) => (
                          <button key={tab} type="button" onClick={() => setActiveTab(tab)} className="dashboard-flow-shortcut" aria-label={`打开${label}`}>
                            <span className="dashboard-flow-shortcut-icon" aria-hidden="true"><Icon className="h-3.5 w-3.5" strokeWidth={1.8} /></span>
                            <span className="truncate">{label}</span>
                            <ChevronRight className="dashboard-flow-shortcut-arrow" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    </SpringPresence>
                  </Card>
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
              const trainingOperators: TrainingSummaryOperator[] = trainingSummary.topOperators?.length
                ? trainingSummary.topOperators
                : trainingSummary.topNames.map(name => ({ name }))
              return (
                <SummaryCard
                  kind="is-training" icon={<Target className="h-6 w-6" strokeWidth={1.8} />} title="养成摘要"
                  actionLabel="打开养成" onAction={() => setActiveTab('training')} count={trainingSummary.count} countLabel="培养目标"
                  stateTitle={trainingSummary.count > 0 ? undefined : '暂无目标'}
                  hasFooterList={trainingOperators.length > 0}
                  layoutDependency={reflowKey}
                  footer={trainingOperators.length > 0
                    ? (
                      <div className="dashboard-training-list">
                        {trainingOperators.map((op, idx) => (
                          <SummaryOperatorTile key={op.id ?? `${op.name}-${idx}`} operator={op} />
                        ))}
                      </div>
                    )
                    : <button type="button" onClick={() => setActiveTab('training')} className="dashboard-summary-link min-h-11">添加培养目标<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /></button>}
                />
              )
            })()}
            <SummaryCard
              kind="is-drops" icon={<PackageOpen className="h-6 w-6" strokeWidth={1.8} />} title="今日掉落摘要"
              actionLabel="打开掉落记录" onAction={openDropStatistics} count={dropSummary.count} countLabel="掉落记录"
              stateTitle={dropSummary.count > 0 ? undefined : '暂无掉落'}
              hasFooterList={dropSummary.count > 0}
              layoutDependency={reflowKey}
              footer={dropSummary.count > 0
                ? (
                  <div className="dashboard-drop-list">
                    {dropSummary.recent.map((r, i) => (
                      <div key={`${r.stage}-${i}`} className="dashboard-drop-row">
                        <span className="dashboard-drop-stage">{r.stage}</span>
                        {r.itemDetails && r.itemDetails.length > 0 ? (
                          <div className="dashboard-drop-item-list">
                            {r.itemDetails.map((item, j) => (
                              <SummaryDropTile key={`${item.name}-${j}`} item={item} />
                            ))}
                          </div>
                        ) : (
                          <TruncatedText as="span" className="dashboard-drop-items" tooltip={r.items}>{r.items}</TruncatedText>
                        )}
                      </div>
                    ))}
                  </div>
                )
                : <button type="button" onClick={openDropStatistics} className="dashboard-summary-link min-h-11">查看掉落数据<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /></button>}
            />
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
