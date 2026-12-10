import { getResponseErrorMessage } from '@/utils/errorMessage'
import '../styles/pages/training.css'
import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { GlassSegmented } from '@/components/glass'
import { AlertCircle, Check, ClipboardList, Filter, FolderOpen, GraduationCap, Package, Search, Sparkles, Trash2, UserRoundSearch } from '@/icons'
import { getOperatorList, getOperatorCounts, getAllOperators, getOperBoxData, getTrainingQueue, addToTrainingQueue, removeFromTrainingQueue, updateTrainingQueueOrder, updateTrainingSettings, generateTrainingPlan, applyTrainingPlan, getItemIconUrl } from '../services/api'
import { getOperatorAvatarUrl } from '../services/operatorQuotes'
import { PageHeader, Card, SmoothPanel, Button, EmptyState, IconButton, Input, Loading, Select, Switch, CjkText, TruncatedText, SwipeModePager } from './common'
import { Modal } from './common/Modal'
import { Skeleton } from './common/BoneyardSkeleton'
import { isBoneyardBuildMode } from '@/bones/snapshotConfig'
import SmoothCollapse from './common/SmoothCollapse'
import { keepNumberWithUnit } from '../utils/typography'
import { useStatusStore, useUIStore } from '@/state'
import MasteryTrainingWorkspace from './training/MasteryTrainingWorkspace'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import type { MaterialHierarchyNodeProps, TrainingOperator, TrainingQueueItem, TrainingSettings, TrainingPlan, MaterialNode, TrainingFilters, TrainingPlanMode } from '@/types/components'

const TRAINING_STATUS_OPTIONS: Array<{ value: TrainingFilters['status']; label: string; desc: string }> = [
  { value: 'trainable', label: '可养成', desc: '可加入队列' },
  { value: 'owned', label: '已拥有', desc: '全部已拥有' },
  { value: 'all', label: '全部', desc: '全部干员' },
]
const RARITY_OPTIONS = [{ value: '', label: '全部稀有度' }, { value: '6', label: '6 星' }, { value: '5', label: '5 星' }, { value: '4', label: '4 星' }]
const PLAN_MODE_OPTIONS = [{ value: 'current', label: '仅当前目标' }, { value: 'all', label: '全部队列' }]
const OPERATOR_RENDER_BATCH_SIZE = 72

type FallbackOperatorRow = Partial<TrainingOperator> & { elite?: number; level?: number; potential?: number; position?: string }
type TrainingStatusCounts = Record<TrainingFilters['status'], number>

const extractOperatorRows = (payload: unknown): FallbackOperatorRow[] => {
  const d = payload as { operators?: FallbackOperatorRow[]; data?: FallbackOperatorRow[] } | FallbackOperatorRow[] | null | undefined
  return Array.isArray(d) ? d : Array.isArray(d?.operators) ? d.operators : Array.isArray(d?.data) ? d.data : []
}

const getOpenStagePlan = (p: TrainingPlan): TrainingPlan => ({ ...p, stages: p.openStages ?? p.stages?.filter(s => s.isOpen !== false) ?? [] })
const getOpenStageCount = (p: TrainingPlan | null) => !p ? 0 : (p.openStages?.length ?? p.stages?.filter(s => s.isOpen !== false).length ?? 0)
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

  const [operators, setOperators] = useState<TrainingOperator[]>([])
  const [queue, setQueue] = useState<TrainingQueueItem[]>([])
  const [settings, setSettings] = useState<TrainingSettings>({ useMedicine: 0, useStone: 0, autoSwitch: true, notifyOnComplete: true })
  const [plan, setPlan] = useState<TrainingPlan | null>(null)
  const [planDetailsOpen, setPlanDetailsOpen] = useState(false)
  const [generatingPlan, setGeneratingPlan] = useState(false)
  const [applyingPlan, setApplyingPlan] = useState(false)
  const [operatorsLoading, setOperatorsLoading] = useState(true)
  const [operatorsError, setOperatorsError] = useState<string | null>(null)
  const [queueLoading, setQueueLoading] = useState(true)
  const [queueError, setQueueError] = useState<string | null>(null)
  const [statusCountsLoading, setStatusCountsLoading] = useState(false)
  const [trainingStatusCounts, setTrainingStatusCounts] = useState<TrainingStatusCounts>({ trainable: 0, owned: 0, all: 0 })
  const [filters, setFilters] = useState<TrainingFilters>({ rarity: '', status: 'trainable', needsElite2: true })
  const [searchTerm, setSearchTerm] = useState('')
  const [planMode, setPlanMode] = useState<TrainingPlanMode>('current')
  const [loadedImages, setLoadedImages] = useState<Record<string, boolean>>({})
  const [visibleOperatorLimit, setVisibleOperatorLimit] = useState(OPERATOR_RENDER_BATCH_SIZE)
  const [pendingOperatorIds, setPendingOperatorIds] = useState<Set<string>>(new Set())
  const [recentlyRemoved, setRecentlyRemoved] = useState<{ item: TrainingQueueItem; index: number } | null>(null)

  const operatorsRequestRef = useRef(0)
  const statusCountsRequestRef = useRef(0)
  const operatorsAbortRef = useRef<AbortController | null>(null)
  const statusCountsAbortRef = useRef<AbortController | null>(null)
  const trainingStatusShellRef = useRef<HTMLDivElement>(null)
  const settingsRequestRef = useRef(0)
  const queueRequestRef = useRef(0)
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

  const trainingStatusIndex = Math.max(0, TRAINING_STATUS_OPTIONS.findIndex(o => o.value === filters.status))
  const trainingTrack = useSwipeModeTrack({
    count: TRAINING_STATUS_OPTIONS.length,
    index: trainingStatusIndex,
    onChange: i => { const opt = TRAINING_STATUS_OPTIONS[i]; if (opt) handleTrainingStatusChange(opt.value) },
    extraIgnoreSelector: '.training-status-shell',
  })

  const loadTrainingStatusCounts = useCallback(async () => {
    const reqId = ++statusCountsRequestRef.current
    const ctrl = new AbortController()
    statusCountsAbortRef.current?.abort()
    statusCountsAbortRef.current = ctrl
    setStatusCountsLoading(true)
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
      if (reqId === statusCountsRequestRef.current) setStatusCountsLoading(false)
    }
  }, [filters.rarity])

  useEffect(() => { setVisibleOperatorLimit(OPERATOR_RENDER_BATCH_SIZE) }, [filters.status, filters.rarity, filters.needsElite2, searchTerm])

  useEffect(() => {
    trainingStatusShellRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach((el, i) => {
      const opt = TRAINING_STATUS_OPTIONS[i]
      if (!opt) return
      const count = statusCountsLoading && trainingStatusCounts[opt.value] === 0 ? '数量读取中' : `${trainingStatusCounts[opt.value]} 名`
      el.setAttribute('aria-label', `${opt.label}，${count}`)
    })
  }, [statusCountsLoading, trainingStatusCounts])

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

  const handleAddToQueue = (operator: TrainingOperator) => void withQueueMutation(operator.id, async () => {
    setRecentlyRemoved(null)
    try {
      setStatusMessage('正在添加干员...')
      const res = await addToTrainingQueue({ operatorId: operator.id, currentElite: operator.currentElite ?? 0, targetElite: operator.targetElite ?? 2 })
      if (!res.success) { setStatusMessage('添加失败', 'error'); return }
      const qData = await loadQueue()
      if (!qData) {
        setPlan(null)
        setQueue(c => c.some(i => i.operatorId === operator.id) ? c : [...c, {
          operatorId: operator.id, operator: { name: operator.name, rarity: operator.rarity, profession: operator.profession },
          currentElite: operator.currentElite ?? 0, targetElite: operator.targetElite ?? 2, materials: [], progress: 0,
        }])
        setStatusMessage(`${operator.name} 已添加，但队列刷新失败，请稍后重试`, 'warning')
        return
      }
      if (qData.queue?.[0]?.operatorId !== operator.id) { setPlan(null); setStatusMessage(`${operator.name} 已加入队列，将在当前目标完成后处理`, 'success'); return }
      setStatusMessage('正在生成刷取计划...')
      try {
        const pRes = await generateTrainingPlan({ mode: 'current' })
        if (!pRes.success || !pRes.data) { setPlan(null); setStatusMessage('生成计划失败', 'error'); return }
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
      } catch { setPlan(null); setStatusMessage('生成计划失败', 'error') }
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
        const qData = await loadQueue()
        setPlan(null)
        if (removed) setRecentlyRemoved({ item: removed, index: idx })
        if (!qData) { setQueue(c => c.filter(i => i.operatorId !== operatorId)); setStatusMessage('已移除，但队列刷新失败，请稍后重试', 'warning') }
        else setStatusMessage('已从养成队列移除', 'success')
      } catch { setStatusMessage('删除失败', 'error') }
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

  const handleGeneratePlan = async () => {
    if (!queue.length) { setStatusMessage('养成队列为空，请先添加干员', 'error'); return }
    try {
      setGeneratingPlan(true); setStatusMessage('生成中...')
      const res = await generateTrainingPlan({ mode: planMode })
      if (res.success && res.data) { setPlan(res.data); setStatusMessage('刷取计划生成成功！', 'success') }
    } catch (e) { setStatusMessage(getResponseErrorMessage(e) || '生成计划失败', 'error') }
    finally { setGeneratingPlan(false) }
  }

  const handleApplyPlan = async () => {
    if (!plan) return
    const todayPlan = getOpenStagePlan(plan)
    if (!todayPlan.stages?.length) { setStatusMessage('今天没有可加入流程的开放关卡', 'error'); return }
    try {
      setApplyingPlan(true); setStatusMessage('应用中...')
      const res = await applyTrainingPlan({ plan: todayPlan, settings })
      if (res.success) {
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
  const filteredOperators = normalizedSearch ? operators.filter(o => o.name.toLowerCase().includes(normalizedSearch)) : operators
  const operatorsByStatus: Record<TrainingFilters['status'], TrainingOperator[]> = {
    trainable: filteredOperators.filter(o => o.canTrain),
    owned: filteredOperators.filter(o => o.owned),
    all: filteredOperators,
  }
  const getEmptyCopy = (status: TrainingFilters['status']) => {
    if (normalizedSearch || filters.rarity) return { title: '没有找到符合条件的干员', description: '换个名称、稀有度或状态筛选再试。' }
    if (status === 'trainable') return { title: '没有可养成干员', description: '当前没有可直接加入队列的干员，可以切到“已拥有”或“全部”查看其他状态。' }
    if (status === 'owned') return { title: '还没有已拥有干员', description: '请先在“数据统计”页面识别干员，或切到“全部”查看完整干员列表。' }
    return { title: '没有干员数据', description: '全量干员数据暂不可用，请先更新资源或稍后重试。' }
  }

  const openStageCount = getOpenStageCount(plan)
  const currentTarget = queue[0] ?? null
  const backlogCount = Math.max(queue.length - 1, 0)
  const todayStages = plan ? getOpenStagePlan(plan).stages ?? [] : []
  const todayRunCount = todayStages.reduce((sum, s) => sum + Number(s.totalTimes ?? 0), 0)
  const currentMissing = currentTarget?.materials?.filter(m => m.stillNeeded > 0) ?? []
  const currentMissingPreview = currentMissing.slice(0, 3).map(m => m.name).join('、')
  const currentProgress = currentTarget?.progress ?? 0
  const planFocusName = plan?.focusOperator?.name || plan?.operators?.[0]?.name || currentTarget?.operator.name || '未设置'
  const upcomingQueue = currentTarget ? queue.slice(1) : queue
  const previewStages = todayStages.slice(0, 5)
  const hiddenStageCount = Math.max(todayStages.length - previewStages.length, 0)
  const queueMutationPending = pendingOperatorIds.size > 0
  const markImageLoaded = (id: string) => setLoadedImages(p => p[id] ? p : { ...p, [id]: true })

  const renderOperatorList = (status: TrainingFilters['status']) => {
    const isBoneyardBuild = isBoneyardBuildMode()
    const isInitialLoading = operatorsLoading && !operators.length
    if (!isBoneyardBuild && !isInitialLoading && operatorsError && !operators.length) return <TrainingLoadError title="干员列表加载失败" description={operatorsError} onRetry={() => void loadOperators()} />
    const list = operatorsByStatus[status]
    if (!isBoneyardBuild && !isInitialLoading && !list.length) return <EmptyState compact className="min-h-[260px] py-8" icon={<UserRoundSearch size={21} strokeWidth={1.8} />} {...getEmptyCopy(status)} />
    const visible = list.slice(0, visibleOperatorLimit)
    const hidden = Math.max(list.length - visible.length, 0)
    const fixtureGrid = (
      <div className="training-operator-grid grid grid-cols-3 overflow-hidden rounded-xl surface-soft sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-5">
        {Array.from({ length: 12 }, (_, idx) => (
          <div key={idx} className="training-operator-item relative overflow-hidden p-2.5">
            <div className="relative mb-2.5 aspect-square w-full overflow-hidden rounded-xl surface-panel" />
            <div className="space-y-2 text-center">
              <div className="truncate text-sm font-semibold text-primary">干员名称</div>
              <div className="flex min-h-5 items-center justify-center text-xs tabular-nums">
                <span className="whitespace-nowrap rounded-full px-2 py-0.5 surface-panel text-secondary">精1 · 60 级</span>
              </div>
              <Button variant="primary" size="sm" fullWidth>添加</Button>
            </div>
          </div>
        ))}
      </div>
    )
    return (
      <div className={`training-operator-scroll app-single-screen-scroll app-scroll-stable min-h-[260px] lg:min-h-0 transition-opacity ${operatorsLoading && operators.length ? 'opacity-60' : ''}`}>
        {isInitialLoading && <span role="status" className="sr-only">正在读取干员...</span>}
        <Skeleton name="training-operators" loading={isInitialLoading} fixture={fixtureGrid}>
          {isInitialLoading ? null : (
            <>
              <div className="training-operator-grid grid grid-cols-3 overflow-hidden rounded-xl surface-soft sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-5">
                {visible.map((op, idx) => {
                  const isInQueue = queue.some(q => q.operatorId === op.id)
                  const imgLoaded = loadedImages[op.id] || false
                  const isOwned = op.owned !== false
                  const canAdd = Boolean(op.canTrain) && !isInQueue
                  const actionLabel = isInQueue ? '已添加' : !isOwned ? '未拥有' : !op.hasMaterialData ? '暂无数据' : op.disabledReason === 'already_elite2' ? '已完成' : '添加'
                  return (
                    <div key={op.id} className={`training-operator-item relative overflow-hidden p-2.5 ${!isOwned ? 'opacity-75' : ''}`}>
                      <div className="relative mb-2.5 aspect-square w-full overflow-hidden rounded-xl surface-panel">
                        {op.id ? (
                          <>
                            {!imgLoaded && <div className="absolute inset-0 surface-soft" aria-hidden="true" />}
                            <img
                              src={getOperatorAvatarUrl(op.id)} alt={op.name} width={96} height={96} loading={idx < 12 ? 'eager' : 'lazy'} decoding="async"
                              className={`h-full w-full object-cover transition-opacity duration-200 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`}
                              onLoad={() => markImageLoaded(op.id)}
                              onError={e => { (e.target as HTMLImageElement).style.display = 'none'; markImageLoaded(op.id) }}
                            />
                            {!canAdd && imgLoaded && <div className={`absolute inset-0 ${isOwned ? 'bg-[var(--app-surface)]/25' : 'bg-[var(--app-surface)]/50'}`} />}
                          </>
                        ) : <div className="absolute inset-0 flex items-center justify-center text-tertiary">无头像</div>}
                        {op.rarity !== undefined && op.rarity > 0 && (
                          <div className="absolute right-2 top-2 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums surface-panel brand-text">{op.rarity}★</div>
                        )}
                      </div>
                      <div className="space-y-2 text-center">
                        <div className="truncate text-sm font-semibold text-primary" title={op.name}>{op.name || '未知干员'}</div>
                        <div className="flex min-h-5 flex-wrap items-center justify-center gap-1 text-xs tabular-nums">
                          {isOwned && op.currentElite !== undefined && (
                            <span className="whitespace-nowrap rounded-full px-2 py-0.5 surface-panel text-secondary">
                              {keepNumberWithUnit(`精${op.currentElite}${op.currentLevel ? ` · ${op.currentLevel} 级` : ''}`)}
                            </span>
                          )}
                        </div>
                        <Button onClick={() => handleAddToQueue(op)} disabled={!canAdd || (queueMutationPending && !pendingOperatorIds.has(op.id))} loading={pendingOperatorIds.has(op.id)} loadingText="添加中" variant={canAdd ? 'primary' : 'secondary'} size="sm" fullWidth>{actionLabel}</Button>
                      </div>
                    </div>
                  )
                })}
              </div>
              {hidden > 0 && (
                <div className="flex flex-col items-center gap-2 py-3">
                  <Button onClick={() => setVisibleOperatorLimit(l => l + OPERATOR_RENDER_BATCH_SIZE)} variant="secondary" size="md" className="min-w-36">继续显示 {Math.min(OPERATOR_RENDER_BATCH_SIZE, hidden)} 个</Button>
                  <div className="text-xs tabular-nums text-tertiary">已显示 {visible.length} / {list.length}</div>
                </div>
              )}
            </>
          )}
        </Skeleton>
      </div>
    )
  }

  return (
    <div className="app-page ios-workspace-page ios-borderless-cards" data-page="training">
      <div className="app-stack-section">
        <PageHeader title="养成" subtitle={trainingMode === 'mastery' ? '规划干员技能专精与自动训练队列' : '整理干员目标、材料缺口与今日刷取流程'} mobileLayout="inline" actions={<FloatingStatusIndicator />} />

        <div className="training-mode-row flex min-h-10 flex-wrap items-center justify-between gap-3">
          <div className="training-mode-shell">
            <GlassSegmented
              options={[{ label: '精英化', icon: <GraduationCap size={14} strokeWidth={1.9} aria-hidden="true" /> }, { label: '技能专精', icon: <Sparkles size={14} strokeWidth={1.9} aria-hidden="true" /> }]}
              value={trainingMode === 'mastery' ? 1 : 0}
              onChange={i => setTrainingMode(i === 0 ? 'elite' : 'mastery')}
              aria-label="养成方式"
            />
          </div>
          {trainingMode === 'elite' && (
            <div className="rounded-full px-3 py-1 text-xs font-medium tabular-nums text-tertiary surface-soft">{keepNumberWithUnit(`队列 ${queue.length} · 今日计划 ${openStageCount} 个关卡`)}</div>
          )}
        </div>

        {trainingMode === 'elite' && (
          <div className="training-elite-grid grid grid-cols-1 items-start gap-[var(--app-space-section)]">
            <section className="training-operator-column flex min-w-0 flex-col gap-[var(--app-space-section)] app-swipe-surface" {...trainingTrack.handlers}>
              <div className="training-operator-heading flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between lg:hidden">
                <div>
                  <h2 className="text-lg font-semibold text-primary"><CjkText>添加干员</CjkText></h2>
                  <p className="text-sm text-secondary">筛选并加入养成队列</p>
                </div>
              </div>
              <div className="training-operator-body flex min-h-0 flex-1 flex-col gap-3">
                <div className="training-operator-filters flex shrink-0 flex-col gap-3">
                  <div className="training-status-shell" ref={trainingStatusShellRef}>
                    <GlassSegmented
                      fullWidth
                      options={TRAINING_STATUS_OPTIONS.map(o => ({
                        label: o.label,
                        icon: <span className="training-status-count" aria-hidden="true">{statusCountsLoading && trainingStatusCounts[o.value] === 0 ? '-' : trainingStatusCounts[o.value]}</span>,
                      }))}
                      value={trainingStatusIndex}
                      onChange={i => { if (!trainingTrack.isAnimating() && TRAINING_STATUS_OPTIONS[i]) handleTrainingStatusChange(TRAINING_STATUS_OPTIONS[i].value) }}
                      aria-label="干员范围"
                      className="training-status-segmented"
                    />
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
                    <Input type="text" aria-label="搜索干员名称" placeholder="搜索干员" value={searchTerm} onChange={setSearchTerm} icon={<Search size={17} strokeWidth={1.9} aria-hidden="true" />} className="col-span-2 min-w-0 sm:col-span-1" />
                    <Select aria-label="稀有度" value={filters.rarity} onChange={r => setFilters({ ...filters, rarity: r })} options={RARITY_OPTIONS} className="min-w-0" />
                    <Button type="button" variant={filters.needsElite2 ? 'primary' : 'secondary'} size="md" onClick={() => setFilters({ ...filters, needsElite2: !filters.needsElite2 })} aria-pressed={filters.needsElite2} icon={<Filter size={15} strokeWidth={1.9} aria-hidden="true" />} className="whitespace-nowrap">未精二</Button>
                  </div>
                </div>
                <SwipeModePager track={trainingTrack} index={trainingStatusIndex} className="training-operator-pager">
                  {TRAINING_STATUS_OPTIONS.map(o => renderOperatorList(o.value))}
                </SwipeModePager>
              </div>
            </section>

            <aside className="training-support-column flex min-w-0 flex-col gap-[var(--app-space-section)]">
              {queueLoading ? (
                <SmoothPanel className="training-queue-loading" surfaceClassName="px-6 py-12"><Loading text="正在读取养成队列..." /></SmoothPanel>
              ) : (
                <>
                  <SmoothCollapse open={Boolean(currentTarget)} className="shrink-0">
                    {currentTarget && (
                      <Card smoothCorners padding="none" className="training-current-card">
                        <div className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold brand-chip">当前目标</span>
                            <TruncatedText as="h3" className="min-w-0 flex-1 text-lg font-semibold text-primary" tooltip={currentTarget.operator.name} triggerClassName="flex-1 min-w-0">{currentTarget.operator.name}</TruncatedText>
                            <span className="rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums surface-soft brand-text">{currentTarget.operator.rarity}★</span>
                          </div>
                          <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                            <div className="h-2 overflow-hidden rounded-full surface-soft">
                              <motion.div className="h-full rounded-full bg-[var(--app-accent)]" initial={shouldReduceMotion ? false : { width: 0 }} animate={{ width: `${currentProgress}%` }} transition={{ duration: shouldReduceMotion ? 0 : 0.6, ease: 'easeOut' }} />
                            </div>
                            <div className="min-w-[4ch] text-right text-sm font-bold tabular-nums brand-text">{currentProgress}%</div>
                          </div>
                          <div className="mt-3 grid grid-cols-3 border-y border-[var(--app-border)]">
                            {[
                              ['阶段', `精${currentTarget.currentElite} → 精${currentTarget.targetElite}`],
                              ['缺口', keepNumberWithUnit(`${currentMissing.length} 种`)],
                              ['后续', keepNumberWithUnit(`${backlogCount} 个`)],
                            ].map(([k, v], i) => (
                              <div key={k} className={`min-w-0 ${i ? 'border-l border-[var(--app-border)] ' : ''}px-2 py-2 text-center`}>
                                <div className="text-xs font-medium text-tertiary">{k}</div>
                                <div className="mt-0.5 whitespace-nowrap text-sm font-semibold tabular-nums text-primary">{v}</div>
                              </div>
                            ))}
                          </div>
                          <div className="mt-2.5 text-xs leading-5 text-secondary">{currentMissingPreview ? `优先补：${currentMissingPreview}` : '当前目标材料已接近完成'}</div>
                          <div className="mt-2.5"><MaterialGapList materials={currentMissing} limit={3} emptyText="当前目标材料已集齐" /></div>
                          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(7.75rem,1fr)_auto]">
                            <Select aria-label="计划范围" value={planMode} onChange={m => setPlanMode(m as TrainingPlanMode)} options={PLAN_MODE_OPTIONS} className="min-w-[7.75rem]" />
                            <Button onClick={handleGeneratePlan} disabled={generatingPlan} loading={generatingPlan} loadingText="生成中" variant="primary" size="md" className="shrink-0 whitespace-nowrap" icon={<Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />}>生成计划</Button>
                          </div>
                        </div>
                      </Card>
                    )}
                  </SmoothCollapse>

                  <SmoothPanel cornerSize="compact" className="training-settings-panel">
                    <section className="w-full px-4 py-2.5" aria-labelledby="training-automation-settings-title">
                      <h3 id="training-automation-settings-title" className="flex min-h-11 items-center text-sm font-semibold text-primary"><CjkText>自动化设置</CjkText></h3>
                      <div className="divide-y divide-[var(--app-border)]">
                        {[
                          { key: 'autoSwitch' as const, label: '自动切换', desc: '当前目标完成后继续下一个' },
                          { key: 'notifyOnComplete' as const, label: '完成通知', desc: '养成目标完成后发送通知' },
                        ].map(row => (
                          <div key={row.key} className="flex min-h-12 items-center justify-between gap-4 py-2">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-primary">{row.label}</div>
                              <p className="mt-0.5 text-xs text-tertiary">{row.desc}</p>
                            </div>
                            <Switch compact checked={settings[row.key]} onChange={v => handleUpdateSettings({ ...settings, [row.key]: v })} label={row.label} />
                          </div>
                        ))}
                      </div>
                    </section>
                  </SmoothPanel>

                  {queueError ? (
                    <TrainingLoadError title="养成队列加载失败" description={queueError} onRetry={() => void loadQueue(true)} />
                  ) : !queue.length ? (
                    <SmoothPanel className="training-queue-empty" surfaceClassName="px-4 py-6">
                      <EmptyState compact icon={<ClipboardList size={20} strokeWidth={1.8} />} title="养成队列还是空的" description="从干员列表添加目标后，这里会显示后续顺序" />
                    </SmoothPanel>
                  ) : (
                    <Card smoothCorners padding="none" className="training-queue-card">
                      <div className="flex shrink-0 items-center justify-between border-b border-[var(--app-border)] px-4 py-2.5">
                        <h3 className="text-sm font-bold text-primary"><CjkText>后续队列</CjkText></h3>
                        <span className="text-xs tabular-nums text-tertiary">{keepNumberWithUnit(`${upcomingQueue.length} 个待处理`)}</span>
                      </div>
                      {!upcomingQueue.length ? (
                        <div className="px-4 py-4 text-sm text-secondary">当前只有一个养成目标。</div>
                      ) : (
                        <div className="training-queue-scroll app-single-screen-scroll app-scroll-stable divide-y divide-[var(--app-border)]">
                          {upcomingQueue.map((item, idx) => (
                            <div key={item.operatorId} className="px-4 py-2.5 transition-colors hover:bg-[var(--app-surface-muted)]">
                              <div className="flex items-center gap-3">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tabular-nums surface-soft text-secondary">#{idx + 2}</div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <TruncatedText as="h3" className="text-sm font-bold text-primary" tooltip={item.operator.name} triggerClassName="flex-1 min-w-0">{item.operator.name}</TruncatedText>
                                    <span className="rounded-full px-2 py-0.5 text-xs font-bold tabular-nums brand-chip">{item.operator.rarity}★</span>
                                  </div>
                                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full surface-soft">
                                    <motion.div className="h-full rounded-full bg-[var(--app-accent)]" initial={shouldReduceMotion ? false : { width: 0 }} animate={{ width: `${item.progress}%` }} transition={{ duration: shouldReduceMotion ? 0 : 0.6, ease: 'easeOut' }} />
                                  </div>
                                </div>
                                <span className="w-10 text-right text-xs font-semibold tabular-nums brand-text">{item.progress}%</span>
                                <IconButton
                                  onClick={() => handleRemoveFromQueue(item.operatorId)} disabled={queueMutationPending} variant="ghost" size="sm"
                                  title={pendingOperatorIds.has(item.operatorId) ? '正在移除' : '移除'}
                                  aria-label={pendingOperatorIds.has(item.operatorId) ? `正在移除${item.operator.name}` : `移除${item.operator.name}`}
                                  className="text-[var(--app-danger-text)]"
                                  icon={pendingOperatorIds.has(item.operatorId)
                                    ? <span className="h-4 w-4 motion-safe:animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
                                    : <Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  )}
                </>
              )}
            </aside>

            <aside className="training-plan-column flex min-w-0 flex-col gap-[var(--app-space-section)]" aria-label="今日刷取计划">
              {!plan ? (
                <SmoothPanel className="training-plan-empty" surfaceClassName="flex h-full items-center justify-center px-4 py-6">
                  <EmptyState compact icon={<Sparkles size={20} strokeWidth={1.8} />} title="还没有刷取计划" description="添加养成目标后生成计划，即可查看今日推荐关卡" />
                </SmoothPanel>
              ) : (
                <>
                  <Card smoothCorners padding="none" className="training-plan-summary-card">
                    <div className="px-4 py-3.5">
                      <div className="flex flex-col gap-3">
                        <div>
                          <div className="text-xs font-semibold uppercase brand-text">今日流程</div>
                          <h3 className="mt-1 text-base font-semibold text-primary"><CjkText>{planFocusName}</CjkText></h3>
                          <div className="mt-1 text-xs leading-5 tabular-nums text-secondary">{keepNumberWithUnit(`可刷 ${openStageCount} 个关卡 · 预计 ${todayRunCount} 次 · 完整计划约 ${plan.totalSanity || 0} 理智`)}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button onClick={handleApplyPlan} disabled={applyingPlan || openStageCount === 0} loading={applyingPlan} loadingText="应用中" variant="success" size="sm" icon={<Check size={15} strokeWidth={2.2} aria-hidden="true" />}>加入今日流程</Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setPlanDetailsOpen(true)}>材料与完整详情</Button>
                        </div>
                      </div>
                    </div>
                  </Card>

                  <Card smoothCorners padding="none" className="training-stage-preview-card">
                    <div className="flex shrink-0 items-center justify-between border-b border-[var(--app-border)] px-4 py-2.5">
                      <h3 className="text-sm font-semibold text-primary"><CjkText>今日推荐刷图</CjkText></h3>
                      <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums brand-chip">{keepNumberWithUnit(`${previewStages.length} 个优先`)}</span>
                    </div>
                    {previewStages.length ? (
                      <div className="training-stage-scroll app-single-screen-scroll app-scroll-stable divide-y divide-[var(--app-border)]">
                        {previewStages.map((stage, idx) => {
                          const summary = stageMatSummary(stage.materials, '今日可直接推进')
                          return (
                            <div key={`${stage.stage}-${idx}`} className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--app-surface-muted)]">
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-semibold tabular-nums surface-soft text-secondary">{idx + 1}</div>
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-primary">{stage.stage}</div>
                                  <TruncatedText as="div" className="mt-0.5 text-xs text-secondary" tooltip={summary}>{summary}</TruncatedText>
                                </div>
                              </div>
                              <div className="shrink-0 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums brand-chip">×{stage.totalTimes || 0}</div>
                            </div>
                          )
                        })}
                        {hiddenStageCount > 0 && (
                          <div className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs text-secondary">
                            <span>{keepNumberWithUnit(`还有 ${hiddenStageCount} 个关卡`)}</span>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setPlanDetailsOpen(true)}>查看全部</Button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="px-4 py-6 text-sm text-secondary">今天没有可直接推进的养成关卡。</div>
                    )}
                  </Card>
                </>
              )}
            </aside>
          </div>
        )}

        <Modal isOpen={Boolean(plan) && planDetailsOpen} onClose={() => setPlanDetailsOpen(false)} title="材料、未开放关卡与计算详情" size="xl">
          {plan && (
            <div className="space-y-5">
              {Boolean(plan.warnings?.length) && (
                <div className="rounded-2xl p-4 status-warning">
                  <h4 className="mb-2 text-sm font-semibold"><CjkText>注意事项</CjkText></h4>
                  <ul className="space-y-1 text-sm">{plan.warnings?.map((w, i) => <li key={i}>• {w}</li>)}</ul>
                </div>
              )}
              {Boolean(plan.closedStages?.length) && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-primary"><CjkText>今日未开放</CjkText></h3>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {plan.closedStages?.map((s, idx) => (
                      <div key={`${s.stage}-${idx}`} className="rounded-xl px-3 py-2.5 surface-soft">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <div className="text-sm font-bold text-primary">{s.stage}</div>
                            <div className="mt-1 text-xs text-tertiary">{stageMatSummary(s.materials, '等待开放后再推进')}</div>
                          </div>
                          <div className="text-xs font-semibold text-[var(--app-danger-text)]">未开放</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {Boolean(plan.materialHierarchy?.length) && (
                <>
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-primary"><CjkText>材料缺口</CjkText></h3>
                    <MaterialGapList materials={plan.materialHierarchy} limit={8} emptyText="计划内材料已集齐" />
                  </div>
                  <div className="space-y-4">
                    <h3 className="text-base font-bold text-primary"><CjkText>材料需求</CjkText></h3>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {plan.materialHierarchy?.map((h, i) => <MaterialHierarchyNode key={`${h.id}-${i}`} node={h} />)}
                    </div>
                  </div>
                </>
              )}
              {Boolean(plan.stages?.length) && (
                <div className="space-y-4">
                  <h3 className="text-base font-bold text-primary"><CjkText>完整关卡列表</CjkText></h3>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {plan.stages?.map((s, idx) => (
                      <div key={`${s.stage}-${idx}`} className="relative overflow-hidden rounded-xl p-4 surface-soft">
                        <div className="mb-3 flex items-center justify-between">
                          <div className="flex items-center gap-4">
                            <div className={`rounded-full px-3 py-1.5 text-sm font-semibold ${s.isOpen !== false ? 'brand-chip' : 'status-danger'}`}>{s.stage}</div>
                            {s.isOpen === false && <div className="text-xs font-medium text-[var(--app-danger-text)]">未开放</div>}
                          </div>
                          <div className="rounded-full px-3 py-1.5 text-sm font-semibold brand-chip">×{s.totalTimes || 0}</div>
                        </div>
                        {Boolean(s.materials?.length) && (
                          <div className="flex flex-wrap gap-2">
                            {s.materials?.map((m, i) => <div key={i} className="rounded-full px-3 py-1.5 text-xs font-medium surface-panel text-secondary">{m.name} ×{m.count}</div>)}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Modal>

        {trainingMode === 'mastery' && <MasteryTrainingWorkspace />}
      </div>

      {recentlyRemoved && createPortal(
        <div className="fixed bottom-24 left-1/2 z-[var(--app-z-toast)] flex min-h-11 w-[min(92vw,28rem)] -translate-x-1/2 items-center justify-between gap-4 rounded-xl border border-[var(--app-border-strong)] bg-[var(--app-surface-solid)] px-4 py-3 text-sm shadow-lg" role="status" aria-live="polite">
          <TruncatedText className="min-w-0 text-primary" tooltip={`已移除 ${recentlyRemoved.item.operator.name}`} triggerClassName="flex-1 min-w-0">已移除 {recentlyRemoved.item.operator.name}</TruncatedText>
          <Button type="button" variant="ghost" size="sm" onClick={handleUndoRemove} disabled={queueMutationPending} className="shrink-0">撤销</Button>
        </div>,
        document.body,
      )}
    </div>
  )
}
