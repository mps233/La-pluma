import { getResponseErrorMessage } from '@/utils/errorMessage'
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { GlassSegmented } from '@/components/glass'
import { AlertCircle, Check, ChevronDown, ChevronUp, ClipboardList, Filter, FolderOpen, GraduationCap, LoaderCircle, LockKeyhole, Package, RefreshCw, Search, Sparkles, Trash2, UserRoundSearch } from '@/icons'
import { getOperatorList, getOperatorCounts, getAllOperators, getOperBoxData, getTrainingQueue, addToTrainingQueue, removeFromTrainingQueue, updateTrainingQueueOrder, updateTrainingSettings, generateTrainingPlan, applyTrainingPlan, getItemIconUrl } from '../services/api'
import { PageHeader, Button, EmptyState, IconButton, Input, Loading, Select, Switch, CjkText, TruncatedText } from './common'
import { Modal } from './common/Modal'
import { SkeletonGate, TrainingCatalogSkeleton } from '@/components/skeleton'
import { SPRING_SNAPPY, SpringItem, SpringPanelTransition, SpringPresence } from '@/components/motion'
import { keepNumberWithUnit } from '../utils/typography'
import { useSklandStore, useStatusStore, useUIStore } from '@/state'
import MasteryTrainingWorkspace from './training/MasteryTrainingWorkspace'
import {
  TrainingCatalogPagination,
  TrainingOperatorCard,
  TrainingOperatorGrid,
  TrainingQueueItemRow,
  TrainingWorkspaceLayout,
} from './training/TrainingWorkspaceShell'
import { TRAINING_RARITY_OPTIONS, formatProfessionName, resolveProfessionKey } from './training/trainingUtils'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import type { MaterialHierarchyNodeProps, TrainingOperator, TrainingQueueItem, TrainingSettings, TrainingPlan, MaterialNode, TrainingFilters, TrainingPlanMode } from '@/types/components'

const TRAINING_STATUS_OPTIONS: Array<{ value: TrainingFilters['status']; label: string }> = [
  { value: 'trainable', label: '可养成' },
  { value: 'owned', label: '已拥有' },
  { value: 'all', label: '全部' },
]
const PLAN_MODE_OPTIONS = [{ value: 'current', label: '仅当前目标' }, { value: 'all', label: '全部队列' }]
const OPERATOR_RENDER_BATCH_SIZE = 72

type FallbackOperatorRow = Partial<TrainingOperator> & { elite?: number; level?: number; potential?: number; position?: string }
type TrainingStatusCounts = Record<TrainingFilters['status'], number>

const extractOperatorRows = (payload: unknown): FallbackOperatorRow[] => {
  const d = payload as { operators?: FallbackOperatorRow[]; data?: FallbackOperatorRow[] } | FallbackOperatorRow[] | null | undefined
  return Array.isArray(d) ? d : Array.isArray(d?.operators) ? d.operators : Array.isArray(d?.data) ? d.data : []
}

const isStageOpenFlag = (isOpen: boolean | { isOpen: boolean } | undefined): boolean =>
  typeof isOpen === 'object' && isOpen !== null ? isOpen.isOpen !== false : isOpen !== false

const STAGE_OPEN_DAYS: Record<string, string> = {
  'PR-A': '周一/四/五/日',
  'PR-B': '周一/二/五/六',
  'PR-C': '周三/四/六/日',
  'PR-D': '周二/三/六/日',
  'CE-6': '周二/四/六/日',
  'CA-5': '周二/三/五/日',
  'AP-5': '周一/三/五/日',
  'SK-5': '周一/三/五/日',
}

const getStageOpenSchedule = (stage: string): string | null => {
  const upper = stage.toUpperCase()
  if (STAGE_OPEN_DAYS[upper]) return STAGE_OPEN_DAYS[upper]
  const prefix = upper.match(/^(PR-[A-D])/)?.[1]
  return prefix ? (STAGE_OPEN_DAYS[prefix] ?? null) : null
}

const getOpenStagePlan = (p: TrainingPlan): TrainingPlan => ({ ...p, stages: p.openStages ?? p.stages?.filter(s => isStageOpenFlag(s.isOpen)) ?? [] })
const getOpenStageCount = (p: TrainingPlan | null) => !p ? 0 : (p.openStages?.length ?? p.stages?.filter(s => isStageOpenFlag(s.isOpen)).length ?? 0)
const stageMatSummary = (mats: Array<{ name: string; count?: number }> | undefined, fallback: string) =>
  mats?.slice(0, 2).map(m => `${m.name}×${m.count}`).join('、') || fallback

function MaterialHierarchyNode({ node, depth = 0 }: MaterialHierarchyNodeProps) {
  const hasChildren = Boolean(node.children?.length)
  const [failedIconId, setFailedIconId] = useState<string | null>(null)
  const iconFailed = node.iconId !== undefined && failedIconId === String(node.iconId)
  const isRoot = depth === 0
  const Icon = hasChildren ? FolderOpen : Package

  const iconEl = (
    <div className={`flex ${isRoot ? 'h-12 w-12 rounded-xl' : 'h-9 w-9 rounded-lg'} shrink-0 items-center justify-center overflow-hidden surface-panel`}>
      {node.iconId && !iconFailed ? (
        <img src={getItemIconUrl(node.iconId)} alt={node.name} width={isRoot ? 48 : 36} height={isRoot ? 48 : 36} className="maa-item-icon w-full h-full object-cover" onError={() => setFailedIconId(String(node.iconId))} />
      ) : (
        <div className={`${isRoot ? 'default-icon w-10 h-10' : 'fallback-icon w-7 h-7'} rounded-lg bg-[var(--app-accent)] text-white flex items-center justify-center`}>
          <Icon className={isRoot ? 'w-5 h-5 text-white' : 'w-3.5 h-3.5 text-white'} aria-hidden="true" />
        </div>
      )}
    </div>
  )

  const childrenEl = hasChildren && node.children && (
    <div className={`${isRoot ? 'space-y-2' : 'mt-2 space-y-1.5'} border-l border-[var(--app-border)] pl-3`}>
      {node.children.map((child, idx) => <MaterialHierarchyNode key={`${child.id}-${idx}`} node={child} depth={depth + 1} />)}
    </div>
  )

  if (isRoot) {
    return (
      <div className="space-y-3 rounded-xl p-3 surface-soft">
        <div className="rounded-xl p-1">
          <div className="flex items-center gap-4">
            {iconEl}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-2">
                <span className="text-sm font-bold text-primary">{node.name}</span>
                {hasChildren && <span className="px-2 py-0.5 rounded-full text-xs font-medium brand-chip">需合成</span>}
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4 text-xs tabular-nums">
                  <div><span className="text-tertiary">拥有 </span><span className="font-bold text-[var(--app-success-text)]">{node.have}</span></div>
                  <span className="text-tertiary">/</span>
                  <div><span className="text-tertiary">需要 </span><span className="font-bold text-secondary">{node.needed}</span></div>
                </div>
                {node.stillNeeded > 0 ? (
                  <div className="rounded-lg px-3 py-1 text-center brand-chip tabular-nums"><div className="text-xs font-bold">{hasChildren ? '还需合成' : '还需刷'} {node.stillNeeded}</div></div>
                ) : (
                  <div className="px-3 py-1 rounded-lg status-success text-center"><div className="text-xs font-bold">✓ 已集齐</div></div>
                )}
              </div>
            </div>
          </div>
        </div>
        {childrenEl}
      </div>
    )
  }

  return (
    <div className="rounded-lg p-2.5 surface-soft">
      <div className="flex items-center gap-2">
        {iconEl}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between mb-1">
            <TruncatedText className="text-xs font-semibold text-primary" tooltip={node.name} triggerClassName="flex-1 min-w-0">{node.name}</TruncatedText>
            {node.stillNeeded > 0
              ? <span className="rounded px-2 py-0.5 text-xs font-bold brand-chip">-{node.stillNeeded}</span>
              : <span className="px-2 py-0.5 rounded status-success font-bold text-xs">✓</span>}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-tertiary"><span className="font-semibold text-[var(--app-success-text)]">{node.have}</span> / {node.needed}</span>
          </div>
        </div>
      </div>
      {childrenEl}
    </div>
  )
}

function MaterialGapList({ materials = [], limit = 8, emptyText = '当前没有材料缺口' }: { materials?: MaterialNode[]; limit?: number; emptyText?: string }) {
  const missing = materials.filter(m => m.stillNeeded > 0).sort((a, b) => b.stillNeeded - a.stillNeeded)
  const visible = missing.slice(0, limit)
  const hidden = Math.max(missing.length - visible.length, 0)
  if (!visible.length) return <div className="rounded-xl px-4 py-4 text-sm text-tertiary surface-soft">{emptyText}</div>
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {visible.map(m => (
        <div key={m.id} className="flex min-h-[56px] items-center gap-2.5 rounded-xl px-2.5 py-2 surface-soft">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl surface-panel text-tertiary">
            <Package size={16} strokeWidth={1.8} aria-hidden="true" />
            {m.iconId && <img src={getItemIconUrl(m.iconId)} alt="" width={36} height={36} className="maa-item-icon absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />}
          </div>
          <div className="min-w-0 flex-1">
            <TruncatedText as="div" className="text-sm font-semibold text-primary" tooltip={m.name}>{m.name}</TruncatedText>
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs tabular-nums text-tertiary">
              <span className="whitespace-nowrap">{m.have}/{m.needed}</span>
              <span className="whitespace-nowrap rounded-full px-1.5 py-0.5 font-semibold status-danger">缺 {m.stillNeeded}</span>
            </div>
          </div>
        </div>
      ))}
      {hidden > 0 && <div className="flex min-h-[60px] items-center justify-center rounded-xl px-3 py-2 text-sm font-medium text-tertiary surface-soft">{keepNumberWithUnit(`还有 ${hidden} 种材料`)}</div>}
    </div>
  )
}

function TrainingLoadError({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-4 rounded-xl px-6 py-8 text-center status-danger" role="alert">
      <AlertCircle size={22} strokeWidth={1.9} aria-hidden="true" />
      <div className="max-w-md">
        <h3 className="text-base font-semibold"><CjkText>{title}</CjkText></h3>
        <p className="mt-1 text-sm leading-6">{description}</p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>重新加载</Button>
    </div>
  )
}

export default function OperatorTraining() {
  useItemIconCacheVersion()
  const shouldReduceMotion = useReducedMotion()
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const trainingMode = useUIStore(s => s.trainingMode)
  const setTrainingMode = useUIStore(s => s.setTrainingMode)
  const sklandStatus = useSklandStore(s => s.status)
  const sklandPending = useSklandStore(s => s.pending)
  const sklandSyncRev = useSklandStore(s => s.lastSyncedRevision)
  const loadSkland = useSklandStore(s => s.load)
  const syncSkland = useSklandStore(s => s.sync)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)

  const [operators, setOperators] = useState<TrainingOperator[]>([])
  const [queue, setQueue] = useState<TrainingQueueItem[]>([])
  const [settings, setSettings] = useState<TrainingSettings>({ useMedicine: 0, useStone: 0, autoSwitch: true, notifyOnComplete: true })
  const [smartStagesSynced, setSmartStagesSynced] = useState(false)
  const [smartStageCount, setSmartStageCount] = useState(0)
  const [plan, setPlan] = useState<TrainingPlan | null>(null)
  const [planDetailsOpen, setPlanDetailsOpen] = useState(false)
  const [generatingPlan, setGeneratingPlan] = useState(false)
  const [applyingPlan, setApplyingPlan] = useState(false)
  const [operatorsLoading, setOperatorsLoading] = useState(true)
  const [operatorsError, setOperatorsError] = useState<string | null>(null)
  const [queueLoading, setQueueLoading] = useState(true)
  const [queueError, setQueueError] = useState<string | null>(null)
  const [trainingStatusCounts, setTrainingStatusCounts] = useState<TrainingStatusCounts>({ trainable: 0, owned: 0, all: 0 })
  const [filters, setFilters] = useState<TrainingFilters>({ rarity: '', status: 'trainable', needsElite2: true })
  const [searchTerm, setSearchTerm] = useState('')
  const [planMode, setPlanMode] = useState<TrainingPlanMode>('current')
  const [visibleOperatorLimit, setVisibleOperatorLimit] = useState(OPERATOR_RENDER_BATCH_SIZE)
  const [pendingOperatorIds, setPendingOperatorIds] = useState<Set<string>>(new Set())
  const [recentlyRemoved, setRecentlyRemoved] = useState<{ item: TrainingQueueItem; index: number } | null>(null)

  const catalogTopRef = useRef<HTMLDivElement>(null)
  const operatorsRequestRef = useRef(0)
  const statusCountsRequestRef = useRef(0)
  const operatorsAbortRef = useRef<AbortController | null>(null)
  const statusCountsAbortRef = useRef<AbortController | null>(null)
  const settingsRequestRef = useRef(0)
  const queueRequestRef = useRef(0)
  const planRequestRef = useRef(0)
  const lastComputedPlanKeyRef = useRef<string | null>(null)
  const settingsWriteQueueRef = useRef<Promise<void>>(Promise.resolve())
  const persistedSettingsRef = useRef(settings)
  const queueMutationInFlightRef = useRef(false)

  useEffect(() => {
    if (!recentlyRemoved) return undefined
    const timer = window.setTimeout(() => setRecentlyRemoved(null), 8_000)
    return () => window.clearTimeout(timer)
  }, [recentlyRemoved])

  const handleTrainingStatusChange = (status: TrainingFilters['status']) =>
    setFilters(c => ({ ...c, status, needsElite2: status === 'all' ? false : c.needsElite2 }))

  const loadTrainingStatusCounts = useCallback(async () => {
    const reqId = ++statusCountsRequestRef.current
    const ctrl = new AbortController()
    statusCountsAbortRef.current?.abort()
    statusCountsAbortRef.current = ctrl
    try {
      const res = await getOperatorCounts({ rarity: filters.rarity ? parseInt(filters.rarity) : undefined }, ctrl.signal)
      if (reqId !== statusCountsRequestRef.current) return
      if (!res.success || !res.data) throw new Error(res.message || '养成状态计数加载失败')
      const counts = res.data
      setTrainingStatusCounts(p => ({ trainable: counts.trainable, owned: counts.owned, all: counts.all > 0 ? counts.all : p.all }))
    } catch {
      if (ctrl.signal.aborted) return
    } finally {
      if (statusCountsAbortRef.current === ctrl) statusCountsAbortRef.current = null
    }
  }, [filters.rarity])

  useEffect(() => { setVisibleOperatorLimit(OPERATOR_RENDER_BATCH_SIZE) }, [filters.status, filters.rarity, filters.needsElite2, searchTerm])

  const loadQueue = useCallback(async (syncSettings = false) => {
    const reqId = ++queueRequestRef.current
    const settingsRev = settingsRequestRef.current
    if (syncSettings) { setQueueLoading(true); setQueueError(null) }
    try {
      const res = await getTrainingQueue()
      if (reqId !== queueRequestRef.current) return null
      if (!res.success) throw new Error(res.message || res.errorInfo?.message || res.error || '养成队列加载失败')
      if (!Array.isArray(res.data?.queue)) throw new Error('养成队列数据格式不正确')
      setQueue(res.data.queue)
      setQueueError(null)
      setSmartStagesSynced(Boolean(res.data.smartStagesSynced))
      setSmartStageCount(res.data.smartStageCount ?? 0)
      if (syncSettings && res.data.activePlanMode) {
        setPlanMode(res.data.activePlanMode)
      }
      if (syncSettings && settingsRev === settingsRequestRef.current && res.data.settings) {
        persistedSettingsRef.current = res.data.settings
        setSettings(res.data.settings)
      }
      return res.data
    } catch (e) {
      if (syncSettings && reqId === queueRequestRef.current) setQueueError(e instanceof Error && e.message ? e.message : '养成队列加载失败，请稍后重试')
      return null
    } finally {
      if (reqId === queueRequestRef.current) setQueueLoading(false)
    }
  }, [])

  useEffect(() => { void loadQueue(true) }, [loadQueue])
  useEffect(() => { void loadSkland(true) }, [loadSkland])

  const loadOperators = useCallback(async () => {
    const reqId = ++operatorsRequestRef.current
    const ctrl = new AbortController()
    operatorsAbortRef.current?.abort()
    operatorsAbortRef.current = ctrl
    try {
      setOperatorsLoading(true); setOperatorsError(null)
      const rarityNum = filters.rarity ? parseInt(filters.rarity) : undefined
      const res = await getOperatorList({ needsElite2: filters.needsElite2, status: 'all', rarity: rarityNum }, ctrl.signal)
      if (reqId !== operatorsRequestRef.current || ctrl.signal.aborted) return
      if (!res.success) throw new Error(res.message || res.errorInfo?.message || res.error || '干员列表加载失败')
      let next: TrainingOperator[] = Array.isArray(res.data) ? res.data : res.data?.operators ?? []
      if (!next.length) {
        const [allRes, boxRes] = await Promise.all([getAllOperators(), getOperBoxData()])
        if (!allRes.success) throw new Error(allRes.message || allRes.errorInfo?.message || allRes.error || '完整干员列表加载失败')
        if (reqId !== operatorsRequestRef.current) return
        const ownedMap = new Map(extractOperatorRows(boxRes.success ? boxRes.data : null).map(o => [o.id, o]))
        next = extractOperatorRows(allRes.data)
          .filter(o => !rarityNum || o.rarity === rarityNum)
          .map(o => {
            const own = ownedMap.get(o.id)
            const owned = Boolean(own)
            const disabledReason = owned ? 'missing_material_data' : 'unowned'
            return {
              id: o.id || '', name: own?.name || o.name || '未知干员', rarity: own?.rarity ?? o.rarity ?? 0,
              profession: o.profession || own?.profession || '未知', currentElite: owned ? (own?.elite || 0) : 0,
              currentLevel: owned ? (own?.level || 1) : 0, targetElite: 2, owned, potential: owned ? (own?.potential || 1) : 0,
              hasMaterialData: false, canTrain: false, disabledReason, trainingStatus: disabledReason,
            }
          })
        if (filters.needsElite2) next = next.filter(o => !(o.owned && o.currentElite >= 2))
      }
      if (reqId === operatorsRequestRef.current) setOperators(next)
    } catch (e) {
      if (ctrl.signal.aborted) return
      if (reqId === operatorsRequestRef.current) { setOperators([]); setOperatorsError(e instanceof Error && e.message ? e.message : '干员列表加载失败，请稍后重试') }
    } finally {
      if (operatorsAbortRef.current === ctrl) operatorsAbortRef.current = null
      if (reqId === operatorsRequestRef.current) setOperatorsLoading(false)
    }
  }, [filters.needsElite2, filters.rarity])

  useEffect(() => { void loadOperators() }, [loadOperators])
  useEffect(() => { void loadTrainingStatusCounts() }, [loadTrainingStatusCounts])
  useEffect(() => {
    if (sklandSyncRev <= 0) return
    void loadOperators()
    void loadTrainingStatusCounts()
    void loadQueue(false)
  }, [sklandSyncRev, loadOperators, loadTrainingStatusCounts, loadQueue])
  useEffect(() => () => { operatorsAbortRef.current?.abort(); statusCountsAbortRef.current?.abort() }, [])

  const withQueueMutation = async (operatorId: string, fn: () => Promise<void>, quietBusy = false) => {
    if (queueMutationInFlightRef.current) { if (!quietBusy) setStatusMessage('养成队列正在更新，请稍候'); return }
    queueMutationInFlightRef.current = true
    setPendingOperatorIds(c => new Set(c).add(operatorId))
    try { await fn() } finally {
      queueMutationInFlightRef.current = false
      setPendingOperatorIds(c => { const n = new Set(c); n.delete(operatorId); return n })
    }
  }

  const queueSignature = useMemo(() => queue.map(i => i.operatorId).join(','), [queue])

  useEffect(() => {
    if (!queueSignature) {
      planRequestRef.current += 1
      lastComputedPlanKeyRef.current = null
      setPlan(null)
      setGeneratingPlan(false)
      return
    }
    const planKey = `${queueSignature}|${planMode}|${sklandSyncRev}`
    if (lastComputedPlanKeyRef.current === planKey) return
    const reqId = ++planRequestRef.current
    setGeneratingPlan(true)
    void (async () => {
      try {
        const res = await generateTrainingPlan({ mode: planMode })
        if (reqId !== planRequestRef.current) return
        if (res?.success && res.data) {
          lastComputedPlanKeyRef.current = planKey
          setPlan(res.data)
        }
      } catch {
        // Keep previous plan if silent recalculation fails
      } finally {
        if (reqId === planRequestRef.current) setGeneratingPlan(false)
      }
    })()
  }, [queueSignature, planMode, sklandSyncRev])

  const handleAddToQueue = (operator: TrainingOperator) => void withQueueMutation(operator.id, async () => {
    setRecentlyRemoved(null)
    try {
      setStatusMessage('正在添加干员...')
      const res = await addToTrainingQueue({ operatorId: operator.id, currentElite: operator.currentElite ?? 0, targetElite: operator.targetElite ?? 2 })
      if (!res.success) { setStatusMessage('添加失败', 'error'); return }
      const qData = await loadQueue()
      if (!qData) {
        lastComputedPlanKeyRef.current = null
        setPlan(null)
        setQueue(c => c.some(i => i.operatorId === operator.id) ? c : [...c, {
          operatorId: operator.id, operator: { name: operator.name, rarity: operator.rarity, profession: operator.profession },
          currentElite: operator.currentElite ?? 0, targetElite: operator.targetElite ?? 2, materials: [], progress: 0,
        }])
        setStatusMessage(`${operator.name} 已添加，但队列刷新失败，请稍后重试`, 'warning')
        return
      }
      if (qData.queue?.[0]?.operatorId !== operator.id) {
        lastComputedPlanKeyRef.current = null
        setStatusMessage(`${operator.name} 已加入队列，将在当前目标完成后处理`, 'success')
        return
      }
      setStatusMessage('正在计算刷取路线...')
      try {
        const reqId = ++planRequestRef.current
        const pRes = await generateTrainingPlan({ mode: planMode })
        if (reqId !== planRequestRef.current) return
        if (!pRes?.success || !pRes.data) { setPlan(null); setStatusMessage('计算刷取路线失败', 'error'); return }
        const nextSig = (qData.queue ?? []).map(i => i.operatorId).join(',')
        lastComputedPlanKeyRef.current = `${nextSig}|${planMode}|${sklandSyncRev}`
        setPlan(pRes.data)
        const todayPlan = getOpenStagePlan(pRes.data)
        if (!todayPlan.stages?.length) { setStatusMessage('今天没有可直接加入流程的开放关卡', 'warning'); return }
        setStatusMessage('正在应用到作战任务...')
        try {
          const aRes = await applyTrainingPlan({ plan: todayPlan, settings })
          if (aRes.success) {
            window.dispatchEvent(new CustomEvent('training-plan-applied', { detail: { stageCount: aRes.data?.stageCount ?? todayPlan.stages.length } }))
            setStatusMessage('刷取计划已应用到作战任务！', 'success')
          } else setStatusMessage('应用失败', 'error')
        } catch { setStatusMessage('应用失败', 'error') }
      } catch { setPlan(null); setStatusMessage('计算刷取路线失败', 'error') }
    } catch { setStatusMessage('添加失败', 'error') }
  })

  const handleRemoveFromQueue = (operatorId: string) => {
    const idx = queue.findIndex(i => i.operatorId === operatorId)
    const removed = idx >= 0 ? queue[idx] ?? null : null
    void withQueueMutation(operatorId, async () => {
      try {
        setStatusMessage('正在删除...')
        const res = await removeFromTrainingQueue(operatorId)
        if (!res.success) { setStatusMessage('删除失败', 'error'); return }
        lastComputedPlanKeyRef.current = null
        const qData = await loadQueue()
        if (removed) setRecentlyRemoved({ item: removed, index: idx })
        if (!qData) { setQueue(c => c.filter(i => i.operatorId !== operatorId)); setStatusMessage('已移除，但队列刷新失败，请稍后重试', 'warning') }
        else setStatusMessage('已从养成队列移除', 'success')
      } catch { setStatusMessage('删除失败', 'error') }
    })
  }

  const handleMoveQueueItem = (index: number, delta: -1 | 1) => {
    const swapIdx = index + delta
    if (swapIdx < 0 || swapIdx >= queue.length) return
    const item = queue[index]
    if (!item) return
    const next = [...queue]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(swapIdx, 0, moved)
    void withQueueMutation(item.operatorId, async () => {
      try {
        const res = await updateTrainingQueueOrder(next.map(i => i.operatorId))
        if (!res.success) { setStatusMessage('排序更新失败', 'error'); return }
        lastComputedPlanKeyRef.current = null
        const qData = await loadQueue()
        if (!qData) { setQueue(next); setStatusMessage('排序已更新，但队列刷新失败，请稍后重试', 'warning') }
      } catch { setStatusMessage('排序更新失败', 'error') }
    })
  }

  const handleUndoRemove = () => {
    const snap = recentlyRemoved
    if (!snap) return
    void withQueueMutation(snap.item.operatorId, async () => {
      let added = false
      try {
        const res = await addToTrainingQueue({ operatorId: snap.item.operatorId, currentElite: snap.item.currentElite, targetElite: snap.item.targetElite })
        if (!res.success) throw new Error('恢复失败')
        added = true
        const restored = queue.filter(i => i.operatorId !== snap.item.operatorId)
        restored.splice(Math.min(snap.index, restored.length), 0, snap.item)
        const orderRes = await updateTrainingQueueOrder(restored.map(i => i.operatorId))
        if (!orderRes.success) throw new Error('顺序恢复失败')
        lastComputedPlanKeyRef.current = null
        const qData = await loadQueue()
        setRecentlyRemoved(null)
        if (!qData) { setQueue(restored); setStatusMessage(`${snap.item.operator.name} 已恢复，但队列刷新失败`, 'warning') }
        else setStatusMessage(`${snap.item.operator.name} 已恢复到养成队列`, 'success')
      } catch {
        if (added) {
          const qData = await loadQueue()
          if (!qData) setQueue(c => c.some(i => i.operatorId === snap.item.operatorId) ? c : [...c, snap.item])
          setRecentlyRemoved(null)
          setStatusMessage('干员已恢复，但原队列顺序恢复失败', 'error')
        } else setStatusMessage('撤销失败，请重新添加干员', 'error')
      }
    }, true)
  }

  const handleApplyPlan = async () => {
    if (!queue.length) return
    try {
      setApplyingPlan(true); setStatusMessage('应用中...')
      let targetPlan = plan
      if (!targetPlan) {
        const pRes = await generateTrainingPlan({ mode: planMode })
        if (!pRes?.success || !pRes.data) {
          setStatusMessage('计算刷取路线失败', 'error')
          return
        }
        targetPlan = pRes.data
        setPlan(targetPlan)
      }
      const todayPlan = getOpenStagePlan(targetPlan)
      if (!todayPlan.stages?.length) { setStatusMessage('今天没有可加入流程的开放关卡', 'error'); return }
      const res = await applyTrainingPlan({ plan: todayPlan, settings })
      if (res.success) {
        setSmartStagesSynced(true)
        setSmartStageCount(res.data?.stageCount ?? todayPlan.stages.length)
        setStatusMessage('养成计划已应用到作战任务流程！', 'success')
        window.dispatchEvent(new CustomEvent('training-plan-applied', { detail: { stageCount: res.data?.stageCount ?? todayPlan.stages.length } }))
      }
    } catch (e) { setStatusMessage(getResponseErrorMessage(e) || '应用失败', 'error') }
    finally { setApplyingPlan(false) }
  }

  const handleUpdateSettings = (next: TrainingSettings) => {
    const reqId = ++settingsRequestRef.current
    setSettings(next)
    settingsWriteQueueRef.current = settingsWriteQueueRef.current.then(async () => {
      try {
        const res = await updateTrainingSettings(next)
        if (res.success) {
          const saved = res.data ?? next
          persistedSettingsRef.current = saved
          if (reqId === settingsRequestRef.current) setSettings(saved)
          return
        }
      } catch { /* restore below */ }
      if (reqId === settingsRequestRef.current) { setSettings(persistedSettingsRef.current); setStatusMessage('设置保存失败，已恢复原设置', 'error') }
    })
  }

  const normalizedSearch = searchTerm.trim().toLowerCase()
  const filteredOperators = useMemo(
    () => normalizedSearch ? operators.filter(o => o.name.toLowerCase().includes(normalizedSearch)) : operators,
    [normalizedSearch, operators],
  )
  const activeOperators = useMemo(() => {
    if (filters.status === 'trainable') return filteredOperators.filter(o => o.canTrain)
    if (filters.status === 'owned') return filteredOperators.filter(o => o.owned)
    return filteredOperators
  }, [filteredOperators, filters.status])

  const statusSelectOptions = useMemo(() => TRAINING_STATUS_OPTIONS.map(o => {
    const count = trainingStatusCounts[o.value]
    return { value: o.value, label: count > 0 ? `${o.label} (${count})` : o.label }
  }), [trainingStatusCounts])

  const activeStatusLabel = TRAINING_STATUS_OPTIONS.find(o => o.value === filters.status)?.label ?? '可养成'
  const queuedIds = useMemo(() => new Set(queue.map(q => q.operatorId)), [queue])

  const getEmptyCopy = (status: TrainingFilters['status']) => {
    if (normalizedSearch || filters.rarity) return { title: '无匹配干员', description: '' }
    if (status === 'trainable') return { title: '暂无可养成干员', description: '' }
    if (status === 'owned') return { title: '暂无已拥有干员', description: '请先在「数据」页识别干员' }
    return { title: '暂无干员数据', description: '请先更新资源后重试' }
  }

  const openStageCount = getOpenStageCount(plan)
  const closedStages = useMemo(() => plan?.closedStages ?? plan?.stages?.filter(s => !isStageOpenFlag(s.isOpen)) ?? [], [plan])
  const currentTarget = queue[0] ?? null
  const backlogCount = Math.max(queue.length - 1, 0)
  const todayStages = plan ? getOpenStagePlan(plan).stages ?? [] : []
  const todayRunCount = todayStages.reduce((sum, s) => sum + Number(s.totalTimes ?? 0), 0)
  const currentMissing = currentTarget?.materials?.filter(m => m.stillNeeded > 0) ?? []
  const currentTrueMissing = currentMissing.filter(m => !m.craftable)
  const currentCraftable = currentMissing.filter(m => m.craftable)
  const planFocusName = plan?.focusOperator?.name || plan?.operators?.[0]?.name || currentTarget?.operator.name || '未设置'
  const planMaterialsComplete = Boolean(plan && !plan.stages?.length && !(plan.materialHierarchy?.length)) || Boolean(currentTarget?.isComplete && planMode === 'current')
  const previewStages = todayStages.slice(0, 4)
  const hiddenStageCount = Math.max(todayStages.length - previewStages.length, 0)
  const queueMutationPending = pendingOperatorIds.size > 0
  const isInitialOperatorsLoading = operatorsLoading && !operators.length

  return (
    <div className="app-page ios-workspace-page ios-borderless-cards" data-page="training">
      <div className="app-stack-section">
        <PageHeader title="养成" mobileLayout="inline" actions={<FloatingStatusIndicator />} />

        <div className="training-mode-row flex min-h-10 flex-wrap items-center justify-between gap-3">
          <div className="training-mode-shell">
            <GlassSegmented
              options={[{ label: '精英化', icon: <GraduationCap size={14} strokeWidth={1.9} aria-hidden="true" /> }, { label: '技能专精', icon: <Sparkles size={14} strokeWidth={1.9} aria-hidden="true" /> }]}
              value={trainingMode === 'mastery' ? 1 : 0}
              onChange={i => setTrainingMode(i === 0 ? 'elite' : 'mastery')}
              aria-label="养成方式"
            />
          </div>
        </div>

        <SpringPanelTransition panelKey={trainingMode} className="flex min-h-0 flex-1 flex-col">
        {trainingMode === 'elite' ? (
          <TrainingWorkspaceLayout
            catalogTitleId="elite-operator-title"
            catalogTitle="添加养成目标"
            catalogHeaderExtra={(
              <Button
                variant="secondary"
                size="sm"
                loading={sklandPending === 'sync'}
                loadingText="同步中"
                disabled={sklandPending !== null}
                onClick={() => {
                  if (sklandStatus?.configured) void syncSkland()
                  else setSklandModalOpen(true)
                }}
                icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}
              >
                {sklandStatus?.configured ? '同步森空岛' : '森空岛'}
              </Button>
            )}
            catalogCountText={isInitialOperatorsLoading ? '读取中' : `${activeOperators.length} 名${activeStatusLabel}`}
            filterBarRef={catalogTopRef}
            filterBarClassName="training-filters-elite"
            filterBar={(
              <>
                <Input type="text" aria-label="搜索干员名称" placeholder="搜索干员" value={searchTerm} onChange={setSearchTerm} icon={<Search size={17} strokeWidth={1.9} aria-hidden="true" />} className="min-w-0" />
                <Select aria-label="稀有度" value={filters.rarity} onChange={r => setFilters({ ...filters, rarity: r })} options={TRAINING_RARITY_OPTIONS} className="min-w-0" />
                <Select aria-label="干员范围" value={filters.status} onChange={v => handleTrainingStatusChange(v as TrainingFilters['status'])} options={statusSelectOptions} className="min-w-0" />
                <Button type="button" variant={filters.needsElite2 ? 'primary' : 'secondary'} size="md" onClick={() => setFilters({ ...filters, needsElite2: !filters.needsElite2 })} aria-pressed={filters.needsElite2} icon={<Filter size={15} strokeWidth={1.9} aria-hidden="true" />} className="whitespace-nowrap">未精二</Button>
              </>
            )}
            catalogContent={(
              <>
                {isInitialOperatorsLoading && <span role="status" className="sr-only">正在读取干员...</span>}
                <SkeletonGate loading={isInitialOperatorsLoading} skeleton={<TrainingCatalogSkeleton />} label="正在读取干员">
                  {isInitialOperatorsLoading ? null : operatorsError && !operators.length ? (
                    <TrainingLoadError title="干员列表加载失败" description={operatorsError} onRetry={() => void loadOperators()} />
                  ) : !activeOperators.length ? (
                    <EmptyState
                      compact
                      className="min-h-[260px] py-8"
                      icon={<UserRoundSearch size={21} strokeWidth={1.8} />}
                      {...getEmptyCopy(filters.status)}
                      action={(
                        <Button variant="secondary" size="sm" onClick={() => { setSearchTerm(''); setFilters({ rarity: '', status: 'all', needsElite2: false }) }}>
                          {normalizedSearch || filters.rarity || filters.status !== 'trainable' ? '清除筛选' : '查看全部干员'}
                        </Button>
                      )}
                    />
                  ) : (
                    <TrainingOperatorGrid dimmed={operatorsLoading && operators.length > 0}>
                      {activeOperators.slice(0, visibleOperatorLimit).map((op, idx) => {
                        const isInQueue = queuedIds.has(op.id)
                        const isPending = pendingOperatorIds.has(op.id)
                        const isOwned = op.owned !== false
                        const canAdd = Boolean(op.canTrain) && !isInQueue
                        const canToggle = canAdd || isInQueue
                        const elitePhase = isOwned && typeof op.currentElite === 'number'
                          ? Math.max(0, Math.min(2, Math.floor(op.currentElite)))
                          : null
                        const profKey = resolveProfessionKey(op.profession)
                        const profLabel = formatProfessionName(op.profession)
                        const statusLabel = isPending ? '添加中...' : isInQueue ? '取消排队' : !isOwned ? '未拥有' : !op.hasMaterialData ? '暂无数据' : op.disabledReason === 'already_elite2' ? '已精二' : '不可养成'
                        const topRight = isPending ? (
                          <span className="training-op-queue-pill" title="添加中">
                            <LoaderCircle size={10} className="motion-safe:animate-spin" aria-hidden="true" />
                          </span>
                        ) : isInQueue ? (
                          <span className="training-op-queue-pill" title="点击取消排队">
                            <Check size={10} strokeWidth={2.8} aria-hidden="true" />
                          </span>
                        ) : !canToggle ? (
                          <span className="training-op-lock" title={statusLabel}>
                            <LockKeyhole size={11} aria-hidden="true" />
                          </span>
                        ) : null
                        return (
                          <TrainingOperatorCard
                            key={op.id}
                            operatorId={op.id}
                            name={op.name || '未知干员'}
                            rarity={op.rarity}
                            profession={profKey}
                            professionTitle={profLabel}
                            elitePhase={elitePhase}
                            level={isOwned && typeof op.currentLevel === 'number' ? op.currentLevel : null}
                            showStars
                            topRight={topRight}
                            queued={isInQueue}
                            interactive={canToggle}
                            disabled={!canToggle || (queueMutationPending && !isPending) || isPending}
                            eager={idx < 12}
                            ariaLabel={`${op.name || '未知干员'}，${canAdd ? '加入养成队列' : statusLabel}`}
                            onClick={() => {
                              if (isInQueue) handleRemoveFromQueue(op.id)
                              else handleAddToQueue(op)
                            }}
                          />
                        )
                      })}
                    </TrainingOperatorGrid>
                  )}
                </SkeletonGate>
                <TrainingCatalogPagination
                  visibleCount={Math.min(visibleOperatorLimit, activeOperators.length)}
                  totalCount={activeOperators.length}
                  batchSize={OPERATOR_RENDER_BATCH_SIZE}
                  onLoadMore={() => setVisibleOperatorLimit(l => l + OPERATOR_RENDER_BATCH_SIZE)}
                />
              </>
            )}
            queueIcon={<GraduationCap size={16} className="brand-text" aria-hidden="true" />}
            queueTitle="精英化队列"
            queueBadgeText={plan && openStageCount > 0 ? keepNumberWithUnit(`可刷 ${openStageCount} 关`) : currentTarget?.isComplete ? '可晋升' : closedStages.length > 0 ? '等待开放' : queue.length ? `队列 ${queue.length}` : '空闲'}
            queueBadgeClassName={plan && openStageCount > 0 ? 'status-info' : currentTarget?.isComplete ? 'status-success' : closedStages.length > 0 ? 'status-warning' : queue.length ? 'brand-chip' : 'surface-soft text-secondary'}
            queueBody={queueLoading ? (
              <div className="flex min-h-[18rem] flex-1 items-center justify-center px-4 py-8"><Loading text="正在读取养成队列..." /></div>
            ) : queueError ? (
              <div className="p-4">
                <TrainingLoadError title="养成队列加载失败" description={queueError} onRetry={() => void loadQueue(true)} />
              </div>
            ) : (
              <div className="training-queue-body divide-y divide-[var(--app-border)]">
                <div className="shrink-0 px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-tertiary">
                    <span>
                      {currentTarget?.isComplete
                        ? keepNumberWithUnit(`队列 ${queue.length} · 当前目标材料已齐 · 后续 ${backlogCount} 个`)
                        : keepNumberWithUnit(`队列 ${queue.length} · 缺口 ${currentTrueMissing.length} 种${currentCraftable.length > 0 ? `（${currentCraftable.length} 种可合成）` : ''} · 后续 ${backlogCount} 个`)}
                    </span>
                    <span className="flex items-center gap-2">
                      {smartStagesSynced && (
                        <span className="rounded-full px-2 py-0.5 text-[11px] font-medium status-success">
                          {smartStageCount > 0 ? keepNumberWithUnit(`已接入 ${smartStageCount} 关`) : '已接入自动切换'}
                        </span>
                      )}
                      {plan && openStageCount > 0 && <span className="font-medium brand-text">{keepNumberWithUnit(`可刷 ${openStageCount} 关 · 预计 ${todayRunCount} 次`)}</span>}
                    </span>
                  </div>
                </div>

                {!queue.length ? (
                  <div className="training-queue-list flex items-center justify-center px-4 py-6">
                    <EmptyState
                      compact
                      icon={<ClipboardList size={21} strokeWidth={1.8} />}
                      title="养成队列为空"
                      action={<Button variant="secondary" size="sm" onClick={() => catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>去选择干员</Button>}
                    />
                  </div>
                ) : (
                  <div className="training-queue-list app-single-screen-scroll app-scroll-stable max-h-[50vh] overflow-y-auto divide-y divide-[var(--app-border)]">
                    {queue.map((item, idx) => {
                      const isCurrent = idx === 0
                      const isPending = pendingOperatorIds.has(item.operatorId)
                      const itemMissing = isCurrent ? currentMissing : (item.materials?.filter(m => m.stillNeeded > 0) ?? [])
                      const itemTrueMissing = itemMissing.filter(m => !m.craftable)
                      const itemCraftable = itemMissing.filter(m => m.craftable)
                      const itemReady = Boolean(item.isComplete) || itemMissing.length === 0
                      const visibleMissing = isCurrent ? [...itemTrueMissing, ...itemCraftable].slice(0, 3) : []
                      const hiddenMissing = Math.max(itemMissing.length - visibleMissing.length, 0)
                      return (
                        <SpringItem key={item.operatorId} layoutDependency={queue.length}>
                          <TrainingQueueItemRow
                            index={idx}
                            active={isCurrent}
                            title={item.operator.name}
                            badges={(
                              <>
                                {isCurrent && <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold brand-chip">当前目标</span>}
                                {itemReady && <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold status-success">{itemCraftable.length > 0 ? '可合成集齐' : '已集齐'}</span>}
                                <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums surface-soft text-secondary">{item.operator.rarity}★</span>
                              </>
                            )}
                            meta={(
                              <>
                                <span className="whitespace-nowrap font-semibold text-secondary">精{item.currentElite} → 精{item.targetElite}</span>
                                <span className="whitespace-nowrap font-semibold brand-text">{item.progress}%</span>
                                {isCurrent && (
                                  itemReady
                                    ? <span className="whitespace-nowrap text-[var(--app-success-text)]">{itemCraftable.length > 0 ? '可合成晋升' : '材料已集齐'}</span>
                                    : <span className="whitespace-nowrap">{keepNumberWithUnit(`缺 ${itemTrueMissing.length} 种材料`)}</span>
                                )}
                              </>
                            )}
                            extra={(
                              <>
                                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full surface-soft">
                                  <motion.div className="h-full rounded-full bg-[var(--app-accent)]" initial={shouldReduceMotion ? false : { width: 0 }} animate={{ width: `${item.progress}%` }} transition={shouldReduceMotion ? { duration: 0 } : SPRING_SNAPPY} />
                                </div>
                                {visibleMissing.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {visibleMissing.map(m => (
                                      <span key={m.id} className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums surface-panel text-secondary">
                                        {m.name}{' '}
                                        {m.craftable
                                          ? <span className="font-semibold brand-text">可合成 {m.stillNeeded}</span>
                                          : <span className="font-semibold text-[var(--app-danger-text)]">-{m.stillNeeded}</span>}
                                      </span>
                                    ))}
                                    {hiddenMissing > 0 && <span className="rounded-full px-2 py-0.5 text-[11px] tabular-nums surface-soft text-tertiary">+{hiddenMissing}</span>}
                                  </div>
                                )}
                              </>
                            )}
                            leftActions={(
                              <>
                                <IconButton icon={<ChevronUp size={14} strokeWidth={2} />} variant="ghost" size="sm" title="上移" aria-label={`上移${item.operator.name}`} onClick={() => handleMoveQueueItem(idx, -1)} disabled={idx === 0 || queueMutationPending} />
                                <IconButton icon={<ChevronDown size={14} strokeWidth={2} />} variant="ghost" size="sm" title="下移" aria-label={`下移${item.operator.name}`} onClick={() => handleMoveQueueItem(idx, 1)} disabled={idx === queue.length - 1 || queueMutationPending} />
                              </>
                            )}
                            rightActions={(
                              <IconButton
                                onClick={() => handleRemoveFromQueue(item.operatorId)}
                                disabled={queueMutationPending}
                                variant="ghost"
                                size="sm"
                                title={isPending ? '正在移除' : '移除'}
                                aria-label={isPending ? `正在移除${item.operator.name}` : `移除${item.operator.name}`}
                                className="text-[var(--app-danger-text)]"
                                icon={isPending
                                  ? <span className="h-3.5 w-3.5 motion-safe:animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
                                  : <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />}
                              />
                            )}
                          />
                        </SpringItem>
                      )
                    })}
                  </div>
                )}

                <SpringPresence show={Boolean(plan) || (generatingPlan && queue.length > 0)} preset="collapse" className="shrink-0">
                  {plan ? (
                    <div className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold text-primary">今日推荐 · {planFocusName}</span>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="tabular-nums text-tertiary">
                            {generatingPlan ? '更新中…' : keepNumberWithUnit(`约 ${plan.totalSanity || 0} 理智`)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPlanDetailsOpen(true)}
                            className="font-medium brand-text hover:underline"
                          >
                            材料详情
                          </button>
                        </div>
                      </div>
                      {previewStages.length > 0 ? (
                        <div className="mt-2 space-y-1.5">
                          <div className="flex flex-wrap gap-1.5">
                            {previewStages.map((stage, idx) => (
                              <span
                                key={`${stage.stage}-${idx}`}
                                className="rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums brand-chip"
                                title={stage.isActivity ? `当前开放活动${stage.activityName ? `「${stage.activityName}」` : ''} · ${stageMatSummary(stage.materials, '高掉率活动关')}` : stageMatSummary(stage.materials, '今日可直接推进')}
                              >
                                {stage.stage} ×{stage.totalTimes || 0}{stage.isActivity ? ' · 活动' : ''}
                              </span>
                            ))}
                            {hiddenStageCount > 0 && (
                              <span className="rounded-full px-2 py-0.5 text-xs tabular-nums surface-soft text-tertiary">+{hiddenStageCount} 关</span>
                            )}
                          </div>
                          {Boolean(plan.warnings?.length) && (
                            <div className="text-xs text-[var(--app-warning-text)]">{plan.warnings?.[0]}</div>
                          )}
                        </div>
                      ) : planMaterialsComplete ? (
                        <div className="mt-1.5 text-xs font-medium text-[var(--app-success-text)]">
                          材料已集齐{currentCraftable.length > 0 ? '（加工站合成即可晋升）' : '，可直接前往游戏晋升'}
                        </div>
                      ) : closedStages.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {closedStages.slice(0, 3).map((stage, idx) => {
                            const openDays = getStageOpenSchedule(stage.stage)
                            return (
                              <span key={`${stage.stage}-${idx}`} className="rounded-full px-2 py-0.5 text-xs font-medium status-warning">
                                {stage.stage} 今日未开放{openDays ? `（${openDays}）` : ''}
                              </span>
                            )
                          })}
                        </div>
                      ) : plan.warnings?.length ? (
                        <div className="mt-1.5 text-xs text-[var(--app-warning-text)]">{plan.warnings[0]}</div>
                      ) : (
                        <div className="mt-1.5 text-xs text-tertiary">今日无开放关卡</div>
                      )}
                    </div>
                  ) : generatingPlan && queue.length > 0 ? (
                    <div className="px-4 py-2.5 text-xs text-tertiary">正在计算今日推荐关卡…</div>
                  ) : null}
                </SpringPresence>

                <section className="training-settings-panel shrink-0 px-4 py-2.5" aria-labelledby="training-automation-settings-title">
                  <h3 id="training-automation-settings-title" className="text-sm font-semibold text-primary"><CjkText>自动化设置</CjkText></h3>
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <div className="flex min-h-9 items-center justify-between gap-2" title="当前目标完成后继续下一个">
                      <div className="text-xs font-medium text-primary">自动切换</div>
                      <Switch compact checked={settings.autoSwitch} onChange={v => handleUpdateSettings({ ...settings, autoSwitch: v })} label="自动切换" />
                    </div>
                    <div className="flex min-h-9 items-center justify-between gap-2" title="养成目标完成后发送通知">
                      <div className="text-xs font-medium text-primary">完成通知</div>
                      <Switch compact checked={settings.notifyOnComplete} onChange={v => handleUpdateSettings({ ...settings, notifyOnComplete: v })} label="完成通知" />
                    </div>
                  </div>
                </section>

                <div className="shrink-0 px-4 py-2.5">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                    <Select aria-label="计划范围" value={planMode} onChange={m => setPlanMode(m as TrainingPlanMode)} options={PLAN_MODE_OPTIONS} className="min-w-0" />
                    <Button
                      onClick={handleApplyPlan}
                      disabled={applyingPlan || generatingPlan || !queue.length || openStageCount === 0}
                      loading={applyingPlan}
                      loadingText="应用中"
                      variant="primary"
                      size="md"
                      className="shrink-0 whitespace-nowrap"
                      icon={<Check size={15} strokeWidth={2.2} aria-hidden="true" />}
                    >
                      加入今日流程
                    </Button>
                  </div>
                </div>
              </div>
            )}
          />
        ) : (
          <MasteryTrainingWorkspace />
        )}
        </SpringPanelTransition>

        <Modal isOpen={Boolean(plan) && planDetailsOpen} onClose={() => setPlanDetailsOpen(false)} title="材料、未开放关卡与计算详情" size="xl">
          {plan && (
            <div className="space-y-5">
              {Boolean(plan.warnings?.length) && (
                <div className="rounded-2xl p-4 status-warning">
                  <h4 className="mb-2 text-sm font-semibold"><CjkText>注意事项</CjkText></h4>
                  <ul className="space-y-1 text-sm">{plan.warnings?.map((w, i) => <li key={i}>• {w}</li>)}</ul>
                </div>
              )}
              {Boolean(closedStages.length) && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-primary"><CjkText>今日未开放</CjkText></h3>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {closedStages.map((s, idx) => {
                      const openDays = getStageOpenSchedule(s.stage)
                      return (
                        <div key={`${s.stage}-${idx}`} className="rounded-xl px-3 py-2.5 surface-soft">
                          <div className="flex items-center justify-between gap-4">
                            <div>
                              <div className="text-sm font-bold text-primary">{s.stage}</div>
                              <div className="mt-1 text-xs text-tertiary">{stageMatSummary(s.materials, '等待开放后再推进')}</div>
                            </div>
                            <div className="text-right text-xs font-semibold text-[var(--app-danger-text)]">
                              <div>未开放</div>
                              {openDays && <div className="mt-0.5 font-normal text-tertiary">{openDays}</div>}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
              {plan.synthesisTree?.length ? (
                <div className="space-y-4">
                  <h3 className="text-base font-bold text-primary"><CjkText>材料合成拆解</CjkText></h3>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {plan.synthesisTree?.map((h, i) => <MaterialHierarchyNode key={`${h.id}-${i}`} node={h} />)}
                  </div>
                </div>
              ) : plan.materialHierarchy?.length ? (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-primary"><CjkText>材料缺口</CjkText></h3>
                  <MaterialGapList materials={plan.materialHierarchy} limit={12} emptyText="计划内材料已集齐" />
                </div>
              ) : null}
              {Boolean(plan.stages?.length) && (
                <div className="space-y-4">
                  <h3 className="text-base font-bold text-primary"><CjkText>完整关卡列表</CjkText></h3>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {plan.stages?.map((s, idx) => {
                      const open = isStageOpenFlag(s.isOpen)
                      const openDays = !open ? getStageOpenSchedule(s.stage) : null
                      return (
                        <div key={`${s.stage}-${idx}`} className="relative overflow-hidden rounded-xl p-4 surface-soft">
                          <div className="mb-3 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className={`rounded-full px-3 py-1.5 text-sm font-semibold ${open ? 'brand-chip' : 'status-danger'}`}>{s.stage}</div>
                              {!open && <div className="text-xs font-medium text-[var(--app-danger-text)]">未开放{openDays ? ` · ${openDays}` : ''}</div>}
                            </div>
                            <div className="rounded-full px-3 py-1.5 text-sm font-semibold brand-chip">×{s.totalTimes || 0}</div>
                          </div>
                          {Boolean(s.materials?.length) && (
                            <div className="flex flex-wrap gap-2">
                              {s.materials?.map((m, i) => <div key={i} className="rounded-full px-3 py-1.5 text-xs font-medium surface-panel text-secondary">{m.name} ×{m.count}</div>)}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </Modal>
      </div>

      {typeof document !== 'undefined' && createPortal(
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[var(--app-z-toast)] w-[min(92vw,28rem)] -translate-x-1/2">
          <SpringPresence show={Boolean(recentlyRemoved)} preset="slideUp">
            {recentlyRemoved && (
              <div className="pointer-events-auto flex min-h-11 items-center justify-between gap-4 rounded-xl border border-[var(--app-border-strong)] bg-[var(--app-surface-solid)] px-4 py-3 text-sm shadow-lg" role="status" aria-live="polite">
                <TruncatedText className="min-w-0 text-primary" tooltip={`已移除 ${recentlyRemoved.item.operator.name}`} triggerClassName="flex-1 min-w-0">已移除 {recentlyRemoved.item.operator.name}</TruncatedText>
                <Button type="button" variant="ghost" size="sm" onClick={handleUndoRemove} disabled={queueMutationPending} className="shrink-0">撤销</Button>
              </div>
            )}
          </SpringPresence>
        </div>,
        document.body,
      )}
    </div>
  )
}
