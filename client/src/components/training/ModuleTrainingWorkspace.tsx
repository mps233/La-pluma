import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Check, ChevronDown, ChevronUp, ClipboardList, Crown, LockKeyhole, Pin, Puzzle, RefreshCw, Search, Trash2, UserRoundSearch } from '@/icons'
import {
  addToModuleQueue,
  fetchOperatorMaterials,
  getModuleOperators,
  getModuleQueue,
  removeFromModuleQueue,
  reorderModuleQueue,
  updateModuleQueueTarget,
  updateModuleSettings,
} from '@/services/api'
import { Button, CjkText, EmptyState, IconButton, Input, Loading, Select, Switch } from '../common'
import { Modal } from '../common/Modal'
import { SkeletonGate, TrainingCatalogSkeleton } from '@/components/skeleton'
import { SPRING_SNAPPY, SpringItem, SpringPresence } from '@/components/motion'
import { keepNumberWithUnit } from '@/utils/typography'
import { notifyTrainingPlanApplied } from '@/utils/trainingPlanSync'
import { useSklandStore, useStatusStore } from '@/state'
import {
  TrainingCatalogPagination,
  TrainingOperatorCard,
  TrainingOperatorGrid,
  TrainingQueueItemRow,
  TrainingWorkspaceLayout,
} from './TrainingWorkspaceShell'
import { TrainingLoadError, TrainingPlanDetailsModal } from './TrainingPlanDisplay'
import {
  TRAINING_RARITY_OPTIONS,
  formatProfessionName,
  getOpenStageCount,
  getOpenStagePlan,
  getStageOpenSchedule,
  isStageOpenFlag,
  resolveProfessionKey,
  stageMatSummary,
} from './trainingUtils'
import type {
  ModuleOperator,
  ModuleOperatorCounts,
  ModuleQueueItem,
  ModuleStateFilter,
  ModuleStatusFilter,
  OperatorModuleInfo,
  TrainingPlan,
  TrainingSettings,
} from '@/types/components'

const MODULE_STATUS_OPTIONS: Array<{ value: ModuleStatusFilter; label: string }> = [
  { value: 'upgradable', label: '已精二' },
  { value: 'owned', label: '已拥有' },
  { value: 'all', label: '全部' },
]

const MODULE_STATE_OPTIONS: Array<{ value: ModuleStateFilter; label: string }> = [
  { value: 'all', label: '全部模组' },
  { value: 'locked', label: '未开模组' },
  { value: 'incomplete', label: '未满级' },
  { value: 'unlocked', label: '已有模组' },
  { value: 'maxed', label: '已全3级' },
]

const MODULE_RENDER_BATCH_SIZE = 72
const LEVEL_LABELS = ['未解锁', 'Lv.1', 'Lv.2', 'Lv.3'] as const

function formatModuleLevel(level: number): string {
  return LEVEL_LABELS[Math.max(0, Math.min(3, level))] ?? `Lv.${level}`
}

function aggregateModuleCost(mod: OperatorModuleInfo, targetLevel: number) {
  let lmd = 0
  const map = new Map<string, { id: string; name: string; count: number }>()
  for (const lvl of mod.levels ?? []) {
    if (lvl.level <= mod.currentLevel || lvl.level > targetLevel) continue
    lmd += lvl.lmd ?? 0
    for (const mat of lvl.materials ?? []) {
      const prev = map.get(mat.id)
      if (prev) prev.count += mat.count
      else map.set(mat.id, { id: mat.id, name: mat.name, count: mat.count })
    }
  }
  return { lmd, materials: Array.from(map.values()) }
}

export default function ModuleTrainingWorkspace() {
  const shouldReduceMotion = useReducedMotion()
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const sklandStatus = useSklandStore(s => s.status)
  const sklandPending = useSklandStore(s => s.pending)
  const sklandSyncRev = useSklandStore(s => s.lastSyncedRevision)
  const syncSkland = useSklandStore(s => s.sync)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)

  const [operators, setOperators] = useState<ModuleOperator[]>([])
  const [counts, setCounts] = useState<ModuleOperatorCounts>({ upgradable: 0, owned: 0, all: 0 })
  const [hasModuleData, setHasModuleData] = useState(true)
  const [hasSklandEquips, setHasSklandEquips] = useState(true)
  const [operatorsLoading, setOperatorsLoading] = useState(true)
  const [operatorsError, setOperatorsError] = useState<string | null>(null)
  const [refreshingModuleData, setRefreshingModuleData] = useState(false)

  const [queue, setQueue] = useState<ModuleQueueItem[]>([])
  const [settings, setSettings] = useState<TrainingSettings>({ useMedicine: 0, useStone: 0, autoSwitch: true, notifyOnComplete: true, autoRunMission: true })
  const [plan, setPlan] = useState<TrainingPlan | null>(null)
  const [smartStagesSynced, setSmartStagesSynced] = useState(false)
  const [smartStageCount, setSmartStageCount] = useState(0)
  const [queueLoading, setQueueLoading] = useState(true)
  const [queueError, setQueueError] = useState<string | null>(null)
  const [mutatingIds, setMutatingIds] = useState<Set<string>>(new Set())

  const [searchTerm, setSearchTerm] = useState('')
  const [rarity, setRarity] = useState('')
  const [statusFilter, setStatusFilter] = useState<ModuleStatusFilter>('upgradable')
  const [moduleStateFilter, setModuleStateFilter] = useState<ModuleStateFilter>('all')
  const [visibleLimit, setVisibleLimit] = useState(MODULE_RENDER_BATCH_SIZE)

  const [selectedOperatorId, setSelectedOperatorId] = useState<string | null>(null)
  const [targetDrafts, setTargetDrafts] = useState<Record<string, number>>({})
  const [planDetailsOpen, setPlanDetailsOpen] = useState(false)

  const catalogTopRef = useRef<HTMLDivElement>(null)
  const operatorsRequestRef = useRef(0)
  const operatorsAbortRef = useRef<AbortController | null>(null)
  const queueRequestRef = useRef(0)

  const applyQueueResponse = useCallback((data: {
    queue?: ModuleQueueItem[]
    settings?: TrainingSettings
    plan?: TrainingPlan | null
    smartStagesSynced?: boolean
    smartStageCount?: number
  }, notifySync = false) => {
    setQueue(Array.isArray(data.queue) ? data.queue : [])
    if (data.settings) setSettings(data.settings)
    setPlan(data.plan ?? null)
    setSmartStagesSynced(Boolean(data.smartStagesSynced))
    setSmartStageCount(data.smartStageCount ?? 0)
    setQueueError(null)
    if (notifySync) notifyTrainingPlanApplied(data.smartStageCount ?? 0)
  }, [])

  const loadQueue = useCallback(async (showSpinner = false) => {
    const reqId = ++queueRequestRef.current
    if (showSpinner) {
      setQueueLoading(true)
      setQueueError(null)
    }
    try {
      const res = await getModuleQueue()
      if (reqId !== queueRequestRef.current) return
      if (!res.success || !res.data) throw new Error(res.message || res.errorInfo?.message || '模组队列加载失败')
      applyQueueResponse(res.data)
    } catch (e) {
      if (showSpinner && reqId === queueRequestRef.current) {
        setQueueError(e instanceof Error && e.message ? e.message : '模组队列加载失败，请稍后重试')
      }
    } finally {
      if (reqId === queueRequestRef.current) setQueueLoading(false)
    }
  }, [applyQueueResponse])

  const loadOperators = useCallback(async () => {
    const reqId = ++operatorsRequestRef.current
    const ctrl = new AbortController()
    operatorsAbortRef.current?.abort()
    operatorsAbortRef.current = ctrl
    try {
      setOperatorsLoading(true)
      setOperatorsError(null)
      const res = await getModuleOperators({
        rarity: rarity ? parseInt(rarity, 10) : undefined,
        status: statusFilter,
        moduleState: moduleStateFilter,
        search: searchTerm.trim() || undefined,
      }, ctrl.signal)
      if (reqId !== operatorsRequestRef.current || ctrl.signal.aborted) return
      if (!res.success || !res.data) throw new Error(res.message || res.errorInfo?.message || '模组干员列表加载失败')
      setOperators(Array.isArray(res.data.operators) ? res.data.operators : [])
      setCounts(res.data.counts ?? { upgradable: 0, owned: 0, all: 0 })
      setHasModuleData(Boolean(res.data.hasModuleData))
      setHasSklandEquips(Boolean(res.data.hasSklandEquips))
    } catch (e) {
      if (ctrl.signal.aborted || reqId !== operatorsRequestRef.current) return
      setOperatorsError(e instanceof Error && e.message ? e.message : '模组干员列表加载失败')
    } finally {
      if (operatorsAbortRef.current === ctrl) operatorsAbortRef.current = null
      if (reqId === operatorsRequestRef.current) setOperatorsLoading(false)
    }
  }, [rarity, statusFilter, moduleStateFilter, searchTerm])

  useEffect(() => { void loadQueue(true) }, [loadQueue])
  useEffect(() => { void loadOperators() }, [loadOperators])
  useEffect(() => {
    if (sklandSyncRev <= 0) return
    void loadOperators()
    void loadQueue(false)
  }, [sklandSyncRev, loadOperators, loadQueue])
  useEffect(() => { setVisibleLimit(MODULE_RENDER_BATCH_SIZE) }, [rarity, statusFilter, moduleStateFilter, searchTerm])
  useEffect(() => () => { operatorsAbortRef.current?.abort() }, [])

  const queuedByOperator = useMemo(() => {
    const map = new Map<string, ModuleQueueItem[]>()
    for (const item of queue) {
      const list = map.get(item.operatorId)
      if (list) list.push(item)
      else map.set(item.operatorId, [item])
    }
    return map
  }, [queue])

  const queuedByKey = useMemo(() => {
    const map = new Map<string, ModuleQueueItem>()
    for (const item of queue) map.set(item.id, item)
    return map
  }, [queue])

  const selectedOperator = useMemo(
    () => (selectedOperatorId ? operators.find(op => op.id === selectedOperatorId) ?? null : null),
    [operators, selectedOperatorId],
  )

  const openOperatorModal = (op: ModuleOperator) => {
    const drafts: Record<string, number> = {}
    for (const mod of op.modules) {
      const existing = queuedByKey.get(`${op.id}:${mod.id}`)
      drafts[mod.id] = existing ? existing.targetLevel : Math.min(3, Math.max(mod.currentLevel + 1, 3))
    }
    setTargetDrafts(drafts)
    setSelectedOperatorId(op.id)
  }

  const runMutation = async (key: string, fn: () => Promise<void>) => {
    setMutatingIds(prev => new Set(prev).add(key))
    try {
      await fn()
    } finally {
      setMutatingIds(prev => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const handleAddOrUpdateModule = async (op: ModuleOperator, mod: OperatorModuleInfo) => {
    const key = `${op.id}:${mod.id}`
    const targetLevel = Math.max(mod.currentLevel + 1, Math.min(3, targetDrafts[mod.id] ?? 3))
    await runMutation(key, async () => {
      const existing = queuedByKey.get(key)
      const res = existing
        ? await updateModuleQueueTarget(key, targetLevel)
        : await addToModuleQueue({ operatorId: op.id, moduleId: mod.id, targetLevel })
      if (!res.success || !res.data) {
        setStatusMessage(res.message || res.errorInfo?.message || '更新模组队列失败', 'error')
        return
      }
      applyQueueResponse(res.data, true)
      const stageCount = res.data.smartStageCount ?? 0
      setStatusMessage(
        stageCount > 0
          ? `已加入 ${op.name}·${mod.typeLabel}模组（${formatModuleLevel(mod.currentLevel)} → ${formatModuleLevel(targetLevel)}），已自动同步 ${stageCount} 个刷取关卡`
          : `已加入 ${op.name}·${mod.typeLabel}模组（${formatModuleLevel(mod.currentLevel)} → ${formatModuleLevel(targetLevel)}）`,
        'success',
      )
    })
  }

  const handleRemoveQueueItem = async (item: ModuleQueueItem) => {
    await runMutation(item.id, async () => {
      const res = await removeFromModuleQueue(item.id)
      if (!res.success || !res.data) {
        setStatusMessage(res.message || '移除模组目标失败', 'error')
        return
      }
      applyQueueResponse(res.data, true)
      setStatusMessage(`已移除 ${item.operator.name}·${item.module.typeLabel}模组`, 'info')
    })
  }

  const handleMoveQueueItem = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta
    if (targetIdx < 0 || targetIdx >= queue.length) return
    const ids = queue.map(it => it.id)
    const [moved] = ids.splice(index, 1)
    ids.splice(targetIdx, 0, moved)
    await runMutation(moved, async () => {
      const res = await reorderModuleQueue(ids)
      if (!res.success || !res.data) {
        setStatusMessage(res.message || '更新队列顺序失败', 'error')
        return
      }
      applyQueueResponse(res.data, true)
    })
  }

  const handlePinQueueItem = async (index: number) => {
    if (index <= 0 || index >= queue.length) return
    const ids = queue.map(it => it.id)
    const [moved] = ids.splice(index, 1)
    ids.unshift(moved)
    await runMutation(moved, async () => {
      const res = await reorderModuleQueue(ids)
      if (!res.success || !res.data) {
        setStatusMessage(res.message || '置顶失败', 'error')
        return
      }
      applyQueueResponse(res.data, true)
      setStatusMessage('已置顶优先刷取', 'success')
    })
  }

  const handleUpdateSettings = async (next: TrainingSettings) => {
    setSettings(next)
    const res = await updateModuleSettings(next)
    if (!res.success) {
      setStatusMessage(res.message || '保存设置失败', 'error')
      void loadQueue(false)
    }
  }

  const handleFetchModuleData = async () => {
    setRefreshingModuleData(true)
    try {
      const res = await fetchOperatorMaterials()
      if (!res.success) {
        setStatusMessage(res.message || '同步模组静态数据失败', 'error')
        return
      }
      setStatusMessage('模组静态数据已同步', 'success')
      await Promise.all([loadOperators(), loadQueue(false)])
    } finally {
      setRefreshingModuleData(false)
    }
  }

  const statusSelectOptions = useMemo(() => MODULE_STATUS_OPTIONS.map(o => {
    const count = counts[o.value]
    return { value: o.value, label: count > 0 ? `${o.label} (${count})` : o.label }
  }), [counts])

  const activeStatusLabel = MODULE_STATUS_OPTIONS.find(o => o.value === statusFilter)?.label ?? '已精二'
  const isInitialLoading = operatorsLoading && !operators.length
  const visibleOperators = operators.slice(0, visibleLimit)

  const currentTarget = queue[0] ?? null
  const backlogCount = Math.max(queue.length - 1, 0)
  const openStageCount = getOpenStageCount(plan)
  const closedStages = useMemo(() => plan?.closedStages ?? plan?.stages?.filter(s => !isStageOpenFlag(s.isOpen)) ?? [], [plan])
  const todayStages = plan ? getOpenStagePlan(plan).stages ?? [] : []
  const todayRunCount = todayStages.reduce((sum, s) => sum + Number(s.totalTimes ?? 0), 0)
  const previewStages = todayStages.slice(0, 4)
  const hiddenStageCount = Math.max(todayStages.length - previewStages.length, 0)

  const currentMissing = currentTarget?.materials?.filter(m => m.stillNeeded > 0) ?? []
  const currentTrueMissing = currentMissing.filter(m => !m.craftable)
  const currentCraftable = currentMissing.filter(m => m.craftable)
  const planFocusName = currentTarget
    ? `${currentTarget.operator.name}·${currentTarget.module.typeLabel}模组`
    : plan?.focusOperator?.name || '未设置'
  const planMaterialsComplete = Boolean(plan && !plan.stages?.length && !(plan.materialHierarchy?.length))
  const queueMutationPending = mutatingIds.size > 0

  return (
    <>
      <TrainingWorkspaceLayout
        catalogTitleId="module-operator-title"
        catalogTitle="干员模组"
        catalogSubtitle={!hasSklandEquips ? '请先同步森空岛获取模组已解锁状态与等级' : undefined}
        catalogHeaderExtra={(
          <div className="flex flex-wrap items-center gap-2">
            {!hasModuleData && (
              <Button
                variant="primary"
                size="sm"
                loading={refreshingModuleData}
                loadingText="同步中"
                onClick={() => void handleFetchModuleData()}
                icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}
              >
                同步模组表
              </Button>
            )}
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
          </div>
        )}
        catalogCountText={isInitialLoading ? '读取中' : `${operators.length} 名${activeStatusLabel}`}
        filterBarRef={catalogTopRef}
        filterBarClassName="training-filters-mastery"
        filterBar={(
          <>
            <Input
              type="text"
              aria-label="搜索干员或模组名称"
              placeholder="搜索干员或模组"
              value={searchTerm}
              onChange={setSearchTerm}
              icon={<Search size={17} strokeWidth={1.9} aria-hidden="true" />}
              className="min-w-0"
            />
            <Select aria-label="稀有度" value={rarity} onChange={setRarity} options={TRAINING_RARITY_OPTIONS} className="min-w-0" />
            <Select aria-label="干员范围" value={statusFilter} onChange={v => setStatusFilter(v as ModuleStatusFilter)} options={statusSelectOptions} className="min-w-0" />
            <Select aria-label="模组状态" value={moduleStateFilter} onChange={v => setModuleStateFilter(v as ModuleStateFilter)} options={MODULE_STATE_OPTIONS} className="min-w-0" />
          </>
        )}
        catalogContent={(
          <>
            {!hasModuleData && !isInitialLoading && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs status-warning">
                <span>本地尚未生成模组材料表，当前仅展示森空岛已同步模组。点击「同步模组表」即可获取全部解锁任务与 1–3 级材料规划。</span>
                <Button variant="secondary" size="sm" loading={refreshingModuleData} onClick={() => void handleFetchModuleData()}>同步模组表</Button>
              </div>
            )}
            <SkeletonGate loading={isInitialLoading} skeleton={<TrainingCatalogSkeleton />} label="正在读取模组干员">
              {isInitialLoading ? null : operatorsError && !operators.length ? (
                <TrainingLoadError title="模组列表加载失败" description={operatorsError} onRetry={() => void loadOperators()} />
              ) : !operators.length ? (
                <EmptyState
                  compact
                  className="min-h-[260px] py-8"
                  icon={<UserRoundSearch size={21} strokeWidth={1.8} />}
                  title={searchTerm || rarity || moduleStateFilter !== 'all' ? '无匹配干员' : !hasModuleData && !hasSklandEquips ? '暂无模组数据' : '暂无符合条件的干员'}
                  description={!hasModuleData && !hasSklandEquips ? '请先同步森空岛或模组静态表' : ''}
                  action={(
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSearchTerm('')
                        setRarity('')
                        setStatusFilter('all')
                        setModuleStateFilter('all')
                      }}
                    >
                      查看全部干员
                    </Button>
                  )}
                />
              ) : (
                <>
                  <TrainingOperatorGrid dimmed={operatorsLoading}>
                    {visibleOperators.map((op, idx) => {
                      const queuedItems = queuedByOperator.get(op.id) ?? []
                      const isQueued = queuedItems.length > 0
                      const notElite2 = op.owned && (op.disabledReason === 'not_elite2' || op.currentElite < 2)
                      const canSelect = op.owned && !notElite2
                      const allMaxed = canSelect && op.totalModules > 0 && op.maxedCount >= op.totalModules
                      const profKey = resolveProfessionKey(op.profession, op.professionId)
                      return (
                        <TrainingOperatorCard
                          key={op.id}
                          operatorId={op.id}
                          name={op.name}
                          rarity={op.rarity}
                          profession={profKey}
                          professionTitle={formatProfessionName(op.profession)}
                          elitePhase={op.owned ? op.currentElite : null}
                          level={op.owned ? op.currentLevel : null}
                          queued={isQueued}
                          interactive={canSelect}
                          disabled={!canSelect}
                          eager={idx < 24}
                          ariaLabel={notElite2 ? `${op.name}，未精二，无法解锁模组` : `${op.name}，已解锁 ${op.unlockedCount}/${op.totalModules} 个模组`}
                          onClick={() => openOperatorModal(op)}
                          topRight={isQueued ? (
                            <span className="training-op-queue-pill" title={`队列中 ${queuedItems.length} 个模组`}>
                              <Check size={10} strokeWidth={2.8} aria-hidden="true" />
                              {queuedItems.length > 1 ? <span>{queuedItems.length}</span> : null}
                            </span>
                          ) : notElite2 ? (
                            <span className="training-op-lock" title="未精二，无法解锁模组"><LockKeyhole size={12} aria-hidden="true" /></span>
                          ) : allMaxed ? (
                            <span className="training-op-crown" title="所有模组已满3级"><Crown size={14} aria-hidden="true" /></span>
                          ) : !op.owned ? (
                            <span className="training-op-lock" title="未拥有"><LockKeyhole size={12} aria-hidden="true" /></span>
                          ) : undefined}
                          footer={(
                            <span className="mastery-op-skills" aria-label={`模组状态 ${op.unlockedCount}/${op.totalModules}`}>
                              {op.modules.map(mod => {
                                const modQueued = queuedByKey.has(`${op.id}:${mod.id}`)
                                const tileClass = modQueued
                                  ? 'is-queued is-mastered'
                                  : mod.currentLevel >= 3
                                    ? 'is-maxed'
                                    : mod.currentLevel > 0
                                      ? 'is-mastered'
                                      : 'is-unmastered'
                                return (
                                  <span
                                    key={mod.id}
                                    className={`mastery-skill-tile ${tileClass}`}
                                    title={`${mod.typeLabel}模组·${mod.name}：${formatModuleLevel(mod.currentLevel)}`}
                                  >
                                    <span className="text-[10px] font-bold leading-none text-primary tabular-nums">
                                      {mod.typeLabel}{mod.currentLevel > 0 ? mod.currentLevel : ''}
                                    </span>
                                  </span>
                                )
                              })}
                            </span>
                          )}
                        />
                      )
                    })}
                  </TrainingOperatorGrid>
                  <TrainingCatalogPagination
                    visibleCount={visibleOperators.length}
                    totalCount={operators.length}
                    batchSize={MODULE_RENDER_BATCH_SIZE}
                    onLoadMore={() => setVisibleLimit(v => v + MODULE_RENDER_BATCH_SIZE)}
                  />
                </>
              )}
            </SkeletonGate>
          </>
        )}
        queueIcon={<Puzzle size={16} className="brand-text" aria-hidden="true" />}
        queueTitle="模组队列"
        queueBadgeText={plan && openStageCount > 0 ? keepNumberWithUnit(`可刷 ${openStageCount} 关`) : currentTarget?.isComplete ? '可升级' : closedStages.length > 0 ? '等待开放' : queue.length ? `队列 ${queue.length}` : '空闲'}
        queueBadgeClassName={plan && openStageCount > 0 ? 'status-info' : currentTarget?.isComplete ? 'status-success' : closedStages.length > 0 ? 'status-warning' : queue.length ? 'brand-chip' : 'surface-soft text-secondary'}
        queueBody={queueLoading ? (
          <div className="flex min-h-[18rem] flex-1 items-center justify-center px-4 py-8"><Loading text="正在读取模组队列..." /></div>
        ) : queueError ? (
          <div className="p-4">
            <TrainingLoadError title="模组队列加载失败" description={queueError} onRetry={() => void loadQueue(true)} />
          </div>
        ) : (
          <div className="training-queue-body divide-y divide-[var(--app-border)]">
            <div className="shrink-0 px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-tertiary">
                <span>
                  {!queue.length
                    ? '选择干员模组后自动加入每日刷取'
                    : currentTarget?.isComplete
                      ? keepNumberWithUnit(`队列 ${queue.length} · 当前目标材料已齐 · 后续 ${backlogCount} 个`)
                      : keepNumberWithUnit(`队列 ${queue.length} · 缺口 ${currentTrueMissing.length} 种${currentCraftable.length > 0 ? `（${currentCraftable.length} 种可合成）` : ''} · 后续 ${backlogCount} 个`)}
                </span>
                <span className="flex items-center gap-2">
                  {smartStagesSynced && (
                    <span className="rounded-full px-2 py-0.5 text-[11px] font-medium status-success">
                      {smartStageCount > 0 ? keepNumberWithUnit(`已接入 ${smartStageCount} 关`) : '已接入自动刷取'}
                    </span>
                  )}
                  {plan && openStageCount > 0 && (
                    <span className="font-medium brand-text">{keepNumberWithUnit(`可刷 ${openStageCount} 关 · 预计 ${todayRunCount} 次`)}</span>
                  )}
                </span>
              </div>
            </div>

            {!queue.length ? (
              <div className="training-queue-list flex items-center justify-center px-4 py-6">
                <EmptyState
                  compact
                  icon={<ClipboardList size={21} strokeWidth={1.8} />}
                  title="模组队列为空"
                  description="点击左侧干员选择 X/Y 模组与目标等级，自动同步所需关卡与次数"
                  action={<Button variant="secondary" size="sm" onClick={() => catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>去选择干员</Button>}
                />
              </div>
            ) : (
              <div className="training-queue-list app-single-screen-scroll app-scroll-stable max-h-[50vh] overflow-y-auto divide-y divide-[var(--app-border)]">
                {queue.map((item, idx) => {
                  const isCurrent = idx === 0
                  const isPending = mutatingIds.has(item.id)
                  const itemMissing = item.materials?.filter(m => m.stillNeeded > 0) ?? []
                  const itemTrueMissing = itemMissing.filter(m => !m.craftable)
                  const itemCraftable = itemMissing.filter(m => m.craftable)
                  const itemReady = Boolean(item.isComplete) || (itemMissing.length === 0 && (item.lmd?.stillNeeded ?? 0) === 0)
                  const visibleMissing = isCurrent ? [...itemTrueMissing, ...itemCraftable].slice(0, 3) : []
                  const hiddenMissing = Math.max(itemMissing.length - visibleMissing.length, 0)
                  return (
                    <SpringItem key={item.id} layoutDependency={queue.length}>
                      <TrainingQueueItemRow
                        index={idx}
                        active={isCurrent}
                        title={item.operator.name}
                        badges={(
                          <>
                            <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold surface-soft text-secondary">{item.module.typeLabel}模组</span>
                            {isCurrent && <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold brand-chip">优先刷取</span>}
                            {itemReady && <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold status-success">{itemCraftable.length > 0 ? '可合成集齐' : '已集齐'}</span>}
                          </>
                        )}
                        meta={(
                          <>
                            <span className="whitespace-nowrap font-semibold text-secondary">
                              {formatModuleLevel(item.currentLevel)} → {formatModuleLevel(item.targetLevel)}
                            </span>
                            <span className="whitespace-nowrap font-semibold brand-text">{item.progress}%</span>
                            {isCurrent && (
                              itemReady
                                ? <span className="whitespace-nowrap text-[var(--app-success-text)]">{item.currentLevel === 0 ? '材料已齐（需完成解锁任务）' : '材料已集齐'}</span>
                                : <span className="whitespace-nowrap">{keepNumberWithUnit(`缺 ${itemTrueMissing.length} 种材料`)}</span>
                            )}
                          </>
                        )}
                        extra={(
                          <>
                            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full surface-soft">
                              <motion.div
                                className="h-full rounded-full bg-[var(--app-accent)]"
                                initial={shouldReduceMotion ? false : { width: 0 }}
                                animate={{ width: `${item.progress}%` }}
                                transition={shouldReduceMotion ? { duration: 0 } : SPRING_SNAPPY}
                              />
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
                            {item.currentLevel === 0 && item.module.missions.length > 0 && (
                              <div className="mt-2 space-y-1 rounded-lg px-2.5 py-2 text-[11px] surface-soft text-secondary">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-primary">
                                    <span>解锁任务</span>
                                    {item.module.missions.map((ms, mIdx) => ms.jumpStageCode ? (
                                      <span key={ms.id || mIdx} className="rounded-full px-1.5 py-0.5 text-[10px] brand-chip">指定关 {ms.jumpStageCode}</span>
                                    ) : null)}
                                  </div>
                                  {item.missionCompleted ? (
                                    <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold status-success">已完成</span>
                                  ) : settings.autoRunMission !== false ? (
                                    <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold status-info">已接入自动导航</span>
                                  ) : (
                                    <span className="rounded-full px-2 py-0.5 text-[10px] font-medium surface-panel text-tertiary">未开启自动打任务</span>
                                  )}
                                </div>
                                {isCurrent && item.module.missions.map((ms, mIdx) => (
                                  <div key={ms.id || mIdx} className="leading-relaxed text-tertiary">
                                    {mIdx + 1}. {ms.desc}
                                  </div>
                                ))}
                                {!item.missionCompleted && item.missionLastError && (
                                  <div className="text-[11px] text-[var(--app-warning-text)]">上次尝试：{item.missionLastError}</div>
                                )}
                              </div>
                            )}
                          </>
                        )}
                        leftActions={(
                          <>
                            <IconButton icon={<ChevronUp size={14} strokeWidth={2} />} variant="ghost" size="sm" title="上移" aria-label={`上移${item.operator.name}`} onClick={() => void handleMoveQueueItem(idx, -1)} disabled={idx === 0 || queueMutationPending} />
                            <IconButton icon={<ChevronDown size={14} strokeWidth={2} />} variant="ghost" size="sm" title="下移" aria-label={`下移${item.operator.name}`} onClick={() => void handleMoveQueueItem(idx, 1)} disabled={idx === queue.length - 1 || queueMutationPending} />
                          </>
                        )}
                        rightActions={(
                          <div className="flex items-center gap-0.5">
                            {!isCurrent && (
                              <IconButton
                                onClick={() => void handlePinQueueItem(idx)}
                                disabled={queueMutationPending}
                                variant="ghost"
                                size="sm"
                                title="置顶优先刷取"
                                aria-label={`置顶${item.operator.name}`}
                                icon={<Pin size={14} strokeWidth={2} aria-hidden="true" />}
                              />
                            )}
                            <IconButton
                              onClick={() => void handleRemoveQueueItem(item)}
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
                          </div>
                        )}
                      />
                    </SpringItem>
                  )
                })}
              </div>
            )}

            <SpringPresence show={Boolean(plan)} preset="collapse" className="shrink-0">
              {plan && (
                <div className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-semibold text-primary">今日自动刷取 · 优先 {planFocusName}</span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums text-tertiary">{keepNumberWithUnit(`约 ${plan.totalSanity || 0} 理智`)}</span>
                      <button type="button" onClick={() => setPlanDetailsOpen(true)} className="font-medium brand-text hover:underline">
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
                      {currentCraftable.length > 0 ? '仓库素材充足，去加工站合成即可（无需额外刷材料关）' : '常规刷取材料已集齐，可前往游戏内解锁或升级'}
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
                    <div className="mt-1.5 text-xs text-tertiary">今日无需要额外刷取的常规关卡</div>
                  )}
                </div>
              )}
            </SpringPresence>

            <section className="training-settings-panel shrink-0 px-4 py-2.5" aria-labelledby="module-automation-settings-title">
              <div className="flex items-center justify-between gap-2">
                <h3 id="module-automation-settings-title" className="text-sm font-semibold text-primary"><CjkText>自动化设置</CjkText></h3>
                <span className="text-[11px] text-tertiary">日常流程自动导航打解锁任务并刷取所需材料</span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-3">
                <div className="flex min-h-9 items-center justify-between gap-2" title="日常自动化流程中自动导航至指定关卡并抄作业完成未解锁模组任务">
                  <div className="text-xs font-medium text-primary">自动打解锁任务</div>
                  <Switch compact checked={settings.autoRunMission !== false} onChange={v => void handleUpdateSettings({ ...settings, autoRunMission: v })} label="自动打解锁任务" />
                </div>
                <div className="flex min-h-9 items-center justify-between gap-2" title="当前模组达到目标等级后自动移除并推进下一项">
                  <div className="text-xs font-medium text-primary">自动切换</div>
                  <Switch compact checked={settings.autoSwitch} onChange={v => void handleUpdateSettings({ ...settings, autoSwitch: v })} label="自动切换" />
                </div>
                <div className="flex min-h-9 items-center justify-between gap-2" title="模组材料集齐或达到目标等级时通知">
                  <div className="text-xs font-medium text-primary">完成通知</div>
                  <Switch compact checked={settings.notifyOnComplete} onChange={v => void handleUpdateSettings({ ...settings, notifyOnComplete: v })} label="完成通知" />
                </div>
              </div>
            </section>
          </div>
        )}
      />

      <Modal
        isOpen={Boolean(selectedOperator)}
        onClose={() => setSelectedOperatorId(null)}
        title={selectedOperator ? `${selectedOperator.name} · 模组规划` : '模组规划'}
        size="lg"
      >
        {selectedOperator && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs surface-soft">
              <div className="flex flex-wrap items-center gap-2 text-secondary tabular-nums">
                <span className="font-semibold text-primary">{selectedOperator.name}</span>
                <span>{selectedOperator.rarity}★ · {formatProfessionName(selectedOperator.profession)}</span>
                <span>精{selectedOperator.currentElite} Lv.{selectedOperator.currentLevel}</span>
                {selectedOperator.currentFavor > 0 && <span>信赖 {selectedOperator.currentFavor}%</span>}
              </div>
              <span className="text-tertiary">
                已解锁 {selectedOperator.unlockedCount} / {selectedOperator.totalModules}
              </span>
            </div>

            <div className="space-y-3">
              {selectedOperator.modules.map(mod => {
                const key = `${selectedOperator.id}:${mod.id}`
                const existing = queuedByKey.get(key)
                const isMutating = mutatingIds.has(key)
                const maxLvl = mod.levels.length > 0 ? mod.levels[mod.levels.length - 1].level : 3
                const isMaxed = mod.currentLevel >= maxLvl
                const targetLevel = Math.max(mod.currentLevel + 1, Math.min(maxLvl, targetDrafts[mod.id] ?? maxLvl))
                const cost = aggregateModuleCost(mod, targetLevel)
                const levelChoices = [1, 2, 3].filter(l => l > mod.currentLevel && l <= maxLvl)
                const unlockCondText = `精${mod.unlockEvolvePhase} Lv.${mod.unlockLevel}`

                return (
                  <div key={mod.id} className="space-y-3 rounded-2xl p-4 surface-soft">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full px-2 py-0.5 text-xs font-bold brand-chip">{mod.typeLabel}模组</span>
                          <span className="text-sm font-bold text-primary">{mod.name}</span>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${mod.currentLevel >= 3 ? 'status-success' : mod.currentLevel > 0 ? 'status-info' : 'surface-panel text-tertiary'}`}>
                            {formatModuleLevel(mod.currentLevel)}
                          </span>
                          {mod.equipped && <span className="rounded-full px-2 py-0.5 text-xs font-medium status-success">已装备</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-tertiary">
                          <span>解锁前置：{unlockCondText}</span>
                          <span className={mod.unlockReady ? 'text-[var(--app-success-text)]' : 'text-[var(--app-warning-text)]'}>
                            {mod.unlockReady ? '前置练度已达成' : '前置练度未达成'}
                          </span>
                        </div>
                      </div>

                      {!isMaxed ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {levelChoices.length > 1 && (
                            <div className="flex items-center gap-1 rounded-full p-0.5 surface-panel" role="group" aria-label={`${mod.name}目标等级`}>
                              {levelChoices.map(lvl => (
                                <button
                                  key={lvl}
                                  type="button"
                                  onClick={() => setTargetDrafts(prev => ({ ...prev, [mod.id]: lvl }))}
                                  className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${targetLevel === lvl ? 'brand-chip' : 'text-secondary'}`}
                                >
                                  Lv.{lvl}
                                </button>
                              ))}
                            </div>
                          )}
                          <Button
                            type="button"
                            variant={existing ? 'secondary' : 'primary'}
                            size="sm"
                            loading={isMutating}
                            onClick={() => void handleAddOrUpdateModule(selectedOperator, mod)}
                          >
                            {existing ? `更新至 Lv.${targetLevel}` : `加入队列 (Lv.${targetLevel})`}
                          </Button>
                        </div>
                      ) : (
                        <span className="rounded-full px-2.5 py-1 text-xs font-semibold status-success">已满 3 级</span>
                      )}
                    </div>

                    {mod.missions.length > 0 && (
                      <div className="space-y-1.5 rounded-xl p-3 surface-panel">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-primary">解锁任务</span>
                          {mod.locked ? (
                            <span className="text-[11px] text-tertiary">森空岛暂不返回任务中间进度，解锁后自动标为已完成</span>
                          ) : (
                            <span className="font-medium text-[var(--app-success-text)]">已解锁 · 任务已完成</span>
                          )}
                        </div>
                        <ul className="space-y-1 text-xs text-secondary">
                          {mod.missions.map((ms, mIdx) => (
                            <li key={ms.id || mIdx} className="flex items-start justify-between gap-2">
                              <span className="min-w-0 flex-1">
                                <span className="mr-1.5 font-semibold text-tertiary">{mIdx + 1}.</span>
                                {ms.desc}
                              </span>
                              <span className="flex shrink-0 items-center gap-1.5">
                                {ms.jumpStageCode && (
                                  <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold surface-soft text-primary">{ms.jumpStageCode}</span>
                                )}
                                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ms.status === 'completed' ? 'status-success' : 'surface-soft text-tertiary'}`}>
                                  {ms.status === 'completed' ? '已完成' : '待完成'}
                                </span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {!isMaxed && (cost.materials.length > 0 || cost.lmd > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                        <span className="text-tertiary">{formatModuleLevel(mod.currentLevel)} → Lv.{targetLevel} 消耗：</span>
                        {cost.materials.map(m => (
                          <span key={m.id} className="rounded-full px-2 py-0.5 font-medium surface-panel text-secondary">
                            {m.name} ×{m.count}
                          </span>
                        ))}
                        {cost.lmd > 0 && (
                          <span className="rounded-full px-2 py-0.5 font-medium surface-panel text-secondary">
                            龙门币 ×{cost.lmd.toLocaleString()}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </Modal>

      <TrainingPlanDetailsModal isOpen={planDetailsOpen} onClose={() => setPlanDetailsOpen(false)} plan={plan} />
    </>
  )
}
