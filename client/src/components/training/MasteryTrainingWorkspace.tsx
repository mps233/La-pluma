import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd'
import { AlertTriangle, Check, ChevronDown, ChevronUp, Crown, GripVertical, GraduationCap, LockKeyhole, Package, Pause, Play, Plus, RotateCcw, Search, Sparkles, Trash2 } from '@/icons'
import { Button, IconButton, Input, Select, Checkbox, Switch, EmptyState, Loading, CjkText } from '../common'
import { ConfirmDialog, Modal } from '../common/Modal'
import { SkeletonGate, TrainingCatalogSkeleton } from '@/components/skeleton'
import { SpringPresence } from '@/components/motion'
import {
  MasteryOperatorList,
  MasteryOperatorRow,
  TrainingCatalogPagination,
  TrainingQueueItemRow,
  TrainingSklandSyncButton,
  TrainingWorkspaceLayout,
} from './TrainingWorkspaceShell'
import { TRAINING_RARITY_OPTIONS, resolveProfessionKey } from './trainingUtils'
import { formatDateTimeCompact } from '../../utils/format'
import { getApiErrorMessage } from '../../utils/errorMessage'
import { notifyTrainingPlanApplied } from '../../utils/trainingPlanSync'
import { useMasteryStore, useSklandStore, useStatusStore } from '@/state'
import { getOperatorAvatarUrl } from '../../services/operatorQuotes'
import {
  addMasteryTargets, applyTrainingPlan, fetchOperatorMaterials, generateTrainingPlan, getMasteryCatalog, getMasteryOperator, getMasteryPreflight, getMasteryStatus,
  pauseMasteryCampaign, removeMasteryTarget, reorderMasteryTargets, resumeMasteryCampaign, retryMasteryTarget,
  updateMasterySettings, updateMasteryTarget, getItemIconUrl,
} from '../../services/api'
import type { MasteryCandidate, MasteryItemPhase, MasteryOperatorDetail, MasteryPreflight, MasteryQueueItem, MasteryQueueStatus, TrainingPlan } from '../../types/components'

interface SkillDraft { selected: boolean; currentLevel: number; targetLevel: number }

const PHASE_LABELS: Record<MasteryItemPhase, string> = {
  queued: '等待执行', starting: '正在启动', running: '执行中', training: '训练中', verifying: '复核中',
  blocked: '受阻', skipped: '已跳过', completed: '已完成', failed: '需复核', interrupted: '已中断',
}
const DISABLED_REASON_LABELS: Record<string, string> = {
  unowned: '未拥有', state_unknown: '状态未识别', not_elite2: '未精二',
  missing_mastery_data: '暂无专精数据', no_skills: '无技能数据', invalid_skill: '技能无效',
}
const CAMPAIGN_LABELS: Record<string, string> = {
  running: '自动执行中', paused: '已暂停', blocked: '待处理', completed: '已完成', interrupted: '待复核',
}
const STATUS_FILTER_OPTIONS = [{ value: 'eligible', label: '可专精' }, { value: 'owned', label: '已拥有' }, { value: 'all', label: '全部' }]
const MASTERY_FILTER_OPTIONS = [
  { value: 'all', label: '全部专精' },
  { value: 'incomplete', label: '未满专' },
  { value: 'unmastered', label: '完全未专' },
  { value: 'mastered', label: '已有专精' },
  { value: 'maxed', label: '已全专三' },
]
const PROBE_INTERVAL_OPTIONS = [{ value: '60', label: '每小时检查' }, { value: '120', label: '每 2 小时检查' }, { value: '360', label: '每 6 小时检查' }]
const BLOCKED_POLICY_OPTIONS = [{ value: 'skip', label: '跳过并继续' }, { value: 'pause', label: '暂停队列' }]
const SWAP_BUFFER_OPTIONS = [
  { value: '5', label: '提前 5 分钟' },
  { value: '10', label: '提前 10 分钟' },
  { value: '15', label: '提前 15 分钟' },
  { value: '20', label: '提前 20 分钟' },
]
const MASTERY_LEVEL_LABELS = ['未专精', '专一', '专二', '专三'] as const
const SKILL_PREVIEW_LEVELS = [
  { level: 0, label: '7级' },
  { level: 1, label: '专一' },
  { level: 2, label: '专二' },
  { level: 3, label: '专三' },
] as const

function MasteryRangeSlider({
  skillIndex,
  currentLevel,
  targetLevel,
  onChange,
}: {
  skillIndex: number
  currentLevel: number
  targetLevel: number
  onChange: (nextCurrent: number, nextTarget: number, targetChanged: boolean) => void
}) {
  const railRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef<'current' | 'target' | null>(null)

  const stopFromClientX = (clientX: number) => {
    const rect = railRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return Math.round(ratio * 3)
  }

  const applyStop = (thumb: 'current' | 'target', stop: number) => {
    if (thumb === 'current') {
      const clamped = Math.max(0, Math.min(stop, targetLevel - 1))
      if (clamped !== currentLevel) onChange(clamped, targetLevel, false)
    } else {
      const clamped = Math.min(3, Math.max(stop, currentLevel + 1))
      if (clamped !== targetLevel) onChange(currentLevel, clamped, true)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const stop = stopFromClientX(e.clientX)
    const distCur = Math.abs(stop - currentLevel)
    const distTgt = Math.abs(stop - targetLevel)
    const chosen: 'current' | 'target' = distCur <= distTgt ? 'current' : 'target'
    draggingRef.current = chosen
    e.currentTarget.setPointerCapture?.(e.pointerId)
    applyStop(chosen, stop)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    applyStop(draggingRef.current, stopFromClientX(e.clientX))
  }

  const handlePointerUp = () => {
    draggingRef.current = null
  }

  const curPct = (currentLevel / 3) * 100
  const tgtPct = (targetLevel / 3) * 100

  return (
    <div className="space-y-1.5 select-none">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-secondary">专精区间</span>
        <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums brand-chip">
          {SKILL_PREVIEW_LEVELS[currentLevel]?.label ?? `M${currentLevel}`} → {SKILL_PREVIEW_LEVELS[targetLevel]?.label ?? `M${targetLevel}`}
        </span>
      </div>
      <div
        ref={railRef}
        role="group"
        aria-label={`技能 ${skillIndex} 专精区间滑条`}
        className="relative mx-2.5 flex h-7 cursor-pointer items-center touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="h-1.5 w-full rounded-full surface-panel" />
        <div
          className="absolute h-1.5 rounded-full bg-[var(--app-accent)] transition-all duration-150"
          style={{ left: `${curPct}%`, width: `${Math.max(0, tgtPct - curPct)}%` }}
        />
        {[0, 1, 2, 3].map(idx => {
          const inRange = idx >= currentLevel && idx <= targetLevel
          return (
            <span
              key={idx}
              className={`pointer-events-none absolute h-2 w-2 -translate-x-1/2 rounded-full ${inRange ? 'bg-[var(--app-accent)]' : 'bg-current opacity-20'}`}
              style={{ left: `${(idx / 3) * 100}%` }}
            />
          )
        })}
        <span
          aria-label={`当前等级 ${SKILL_PREVIEW_LEVELS[currentLevel]?.label}`}
          className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 rounded-full border-2 border-[var(--app-accent)] bg-[var(--app-surface-solid)] shadow-sm transition-all duration-150"
          style={{ left: `${curPct}%` }}
        />
        <span
          aria-label={`目标等级 ${SKILL_PREVIEW_LEVELS[targetLevel]?.label}`}
          className="pointer-events-none absolute flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-[var(--app-accent)] shadow-sm transition-all duration-150"
          style={{ left: `${tgtPct}%` }}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--app-surface-solid)]" />
        </span>
      </div>
      <div className="grid grid-cols-4 text-[11px]">
        {SKILL_PREVIEW_LEVELS.map(stop => {
          const isCur = stop.level === currentLevel
          const isTgt = stop.level === targetLevel
          return (
            <button
              key={stop.level}
              type="button"
              onClick={() => {
                if (stop.level < currentLevel) onChange(stop.level, targetLevel, false)
                else if (stop.level > targetLevel) onChange(currentLevel, stop.level, true)
                else if (stop.level > currentLevel && stop.level < targetLevel) {
                  if (stop.level - currentLevel <= targetLevel - stop.level) onChange(stop.level, targetLevel, false)
                  else onChange(currentLevel, stop.level, true)
                }
              }}
              className={`cursor-pointer py-0.5 transition-colors ${stop.level === 0 ? 'text-left' : stop.level === 3 ? 'text-right' : 'text-center'} ${isTgt ? 'font-semibold brand-text' : isCur ? 'font-semibold text-primary' : 'text-tertiary hover:text-primary'}`}
            >
              {stop.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
const SP_TYPE_LABELS: Record<string, string> = {
  auto: '自动回复',
  attack: '攻击回复',
  hit: '受击回复',
  passive: '被动',
}
const SKILL_TYPE_LABELS: Record<string, string> = {
  manual: '手动触发',
  auto: '自动触发',
  passive: '被动',
}

function formatSkillDuration(duration: number): string {
  if (duration < 0) return '持续无限'
  if (duration === 0) return '瞬发'
  return `持续 ${Number.isInteger(duration) ? duration : duration.toFixed(1)}s`
}

function primarySkillIconUrl(skill: { iconId?: string | null; skillId: string }): string {
  const key = encodeURIComponent(skill.iconId || skill.skillId)
  return `https://web.hycdn.cn/arknights/game/assets/char_skill/skill_icon_${key}.png`
}

function fallbackSkillIconUrl(skill: { iconId?: string | null; skillId: string }): string {
  const key = encodeURIComponent(skill.iconId || skill.skillId)
  return `https://torappu.prts.wiki/assets/skill_icon/skill_icon_${key}.png`
}

function MasteryPips({ level, size = 12 }: { level: number; size?: number }) {
  const clamped = Math.max(0, Math.min(3, Math.floor(level)))
  const dot = Math.max(3, Math.round(size * 0.31))
  const lit = 'bg-current'
  const dim = 'bg-current opacity-20'
  return (
    <span
      aria-hidden="true"
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
    >
      <span
        className={`absolute rounded-full ${clamped >= 1 ? lit : dim}`}
        style={{ width: dot, height: dot, left: '50%', top: 0, transform: 'translateX(-50%)' }}
      />
      <span
        className={`absolute rounded-full ${clamped >= 2 ? lit : dim}`}
        style={{ width: dot, height: dot, left: 0, bottom: 0 }}
      />
      <span
        className={`absolute rounded-full ${clamped >= 3 ? lit : dim}`}
        style={{ width: dot, height: dot, right: 0, bottom: 0 }}
      />
    </span>
  )
}

function resolveSkillMastery(skill: { skillId: string; currentMastery?: number | null }, knownLevels: Map<string, number>): number | undefined {
  if (typeof skill.currentMastery === 'number') return Math.max(0, Math.min(3, skill.currentMastery))
  return knownLevels.get(skill.skillId)
}

const phaseTone = (p: MasteryItemPhase) =>
  p === 'completed' ? 'status-success'
    : p === 'blocked' || p === 'failed' ? 'status-warning'
      : p === 'training' || p === 'running' || p === 'starting' || p === 'verifying' ? 'status-info'
        : 'surface-soft text-secondary'

const itemProgress = (item: MasteryQueueItem) => [
  item.levelVerified ? `M${item.confirmedLevel}` : `≤M${item.confirmedLevel}`,
  item.startedLevel && item.startedLevel > item.confirmedLevel ? `M${item.startedLevel} 训练中` : null,
  `M${item.targetLevel}`,
].filter(Boolean).join(' → ')

const ageLabel = (days: number | null) => days === null ? null : days <= 0 ? '今天' : `${days} 天前`

const isStageOpenFlag = (isOpen: boolean | { isOpen: boolean } | undefined): boolean =>
  typeof isOpen === 'object' && isOpen !== null ? isOpen.isOpen !== false : isOpen !== false

function formatRemainDuration(secs: number): string {
  const safe = Math.max(0, Math.floor(secs))
  const hours = Math.floor(safe / 3600)
  const mins = Math.ceil((safe % 3600) / 60)
  if (hours > 0 && mins > 0) return `${hours}小时${mins}分`
  if (hours > 0) return `${hours}小时`
  return `${Math.max(1, mins)}分`
}

function aggregateRangeMaterials(
  levels: MasteryOperatorDetail['skills'][number]['levels'],
  fromLevel: number,
  toLevel: number,
): Array<{ id: string; name: string; iconId: string; have: number; needed: number; stillNeeded: number; craftable?: boolean }> {
  const inRange = levels.filter(l => l.level > fromLevel && l.level <= toLevel)
  if (inRange.length === 1) {
    return inRange[0]?.materialNodes || []
  }
  const byId = new Map<string, { id: string; name: string; iconId: string; have: number; needed: number; stillNeeded: number; craftable?: boolean }>()
  for (const lvl of inRange) {
    for (const node of lvl.materialNodes || []) {
      const prev = byId.get(node.id)
      if (prev) {
        prev.needed += node.needed
        prev.stillNeeded = Math.max(0, prev.needed - prev.have)
        prev.craftable = Boolean(prev.craftable && node.craftable)
      } else {
        byId.set(node.id, { ...node })
      }
    }
  }
  return [...byId.values()]
}

function MaterialPreview({ nodes }: { nodes: Array<{ id: string; name: string; iconId: string; have: number; needed: number; stillNeeded: number; craftable?: boolean }> }) {
  if (!nodes.length) return <div className="text-xs text-tertiary">这一级没有材料数据</div>
  return (
    <div className="flex flex-wrap gap-1.5">
      {nodes.map(n => (
        <div key={n.id} className="flex min-h-8 items-center gap-1.5 rounded-lg px-2 py-1 surface-panel" title={`${n.name} ${n.have}/${n.needed}${n.craftable ? '（可从下级材料合成）' : ''}`}>
          <span className="relative flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded surface-soft text-tertiary">
            <Package size={11} aria-hidden="true" />
            <img src={getItemIconUrl(n.iconId)} alt="" width={20} height={20} className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />
          </span>
          <span className="max-w-28 truncate text-xs text-secondary">{n.name}</span>
          <span className={`text-xs font-semibold tabular-nums ${n.stillNeeded > 0 ? (n.craftable ? 'brand-text' : 'text-[var(--app-danger-text)]') : 'text-[var(--app-success-text)]'}`}>
            {n.stillNeeded > 0 ? (n.craftable ? '可合成' : `缺 ${n.stillNeeded}`) : '齐'}
          </span>
        </div>
      ))}
    </div>
  )
}

function FreshnessNote({ dataFreshness }: { dataFreshness: MasteryOperatorDetail['dataFreshness'] }) {
  const operbox = ageLabel(dataFreshness.operbox.ageDays)
  const depot = ageLabel(dataFreshness.depot.ageDays)
  if (!operbox && !depot) return null
  const stale = Math.max(dataFreshness.operbox.ageDays ?? 0, dataFreshness.depot.ageDays ?? 0) >= 2
  return (
    <div className={`mt-0.5 truncate text-xs ${stale ? 'text-[var(--app-warning-text)]' : 'text-tertiary'}`}>
      {[operbox && `干员 ${operbox}`, depot && `仓库 ${depot}`].filter(Boolean).join(' · ')}
      {stale ? ' · 缺口可能有变' : ''}
    </div>
  )
}

function buildDrafts(detail: MasteryOperatorDetail, queuedItems: MasteryQueueItem[], knownLevels: Map<string, number>) {
  const queuedBySkill = new Map(queuedItems.map(i => [i.skillIndex, i]))
  const firstAvail = detail.skills.find(s => !queuedBySkill.has(s.index) && resolveSkillMastery(s, knownLevels) !== 3)
  const drafts: Record<number, SkillDraft> = {}
  for (const s of detail.skills) {
    const existing = queuedBySkill.get(s.index)
    const known = resolveSkillMastery(s, knownLevels)
    drafts[s.index] = {
      selected: s.index === firstAvail?.index,
      currentLevel: Math.min(existing ? existing.confirmedLevel : (known ?? 0), 2),
      targetLevel: 3,
    }
  }
  return drafts
}

function MasteryTargetModal({
  isOpen, candidate, detail, loading, submitting, error, queuedKeys, queuedItems, knownLevels, autoFarmEnabled, onClose, onSubmit, onRemoveQueued,
}: {
  isOpen: boolean
  candidate: MasteryCandidate | null
  detail: MasteryOperatorDetail | null
  loading: boolean
  submitting: boolean
  error: string | null
  queuedKeys: Set<string>
  queuedItems: MasteryQueueItem[]
  knownLevels: Map<string, number>
  autoFarmEnabled: boolean
  onClose: () => void
  onSubmit: (items: Array<{ operatorId: string; skillIndex: number; targetLevel: number; declaredLevel: number }>) => void
  onRemoveQueued: (item: MasteryQueueItem) => Promise<void>
}) {
  const [draftState, setDraftState] = useState<{ detailId: string; drafts: Record<number, SkillDraft> } | null>(null)
  const [previewLevels, setPreviewLevels] = useState<Record<string, number>>({})
  const [farmPlan, setFarmPlan] = useState<{ key: string; plan: TrainingPlan } | null>(null)
  const [farmLoading, setFarmLoading] = useState(false)
  const [farmApplying, setFarmApplying] = useState(false)
  const [farmNotice, setFarmNotice] = useState<string | null>(null)
  const queuedBySkill = new Map(queuedItems.map(i => [i.skillIndex, i]))
  const drafts = detail
    ? (draftState?.detailId === detail.id ? draftState.drafts : buildDrafts(detail, queuedItems, knownLevels))
    : {}
  const updateDraft = (skillIndex: number, next: SkillDraft) => {
    if (!detail) return
    setDraftState({ detailId: detail.id, drafts: { ...drafts, [skillIndex]: next } })
    setFarmNotice(null)
  }
  const isQueued = (idx: number) => detail ? queuedKeys.has(`${detail.id}:${idx}`) : false
  const selectedSkills = detail
    ? detail.skills.filter(s => drafts[s.index]?.selected && !isQueued(s.index) && resolveSkillMastery(s, knownLevels) !== 3)
    : []
  const selectedMissingMaterials = (() => {
    const totals = new Map<string, { id: string; name: string; count: number }>()
    for (const s of selectedSkills) {
      const d = drafts[s.index]
      if (!d) continue
      const nodes = aggregateRangeMaterials(s.levels, d.currentLevel, d.targetLevel)
      for (const n of nodes) {
        if (n.stillNeeded <= 0 || n.craftable) continue
        const prev = totals.get(n.id)
        if (prev) prev.count += n.needed
        else totals.set(n.id, { id: n.id, name: n.name, count: n.needed })
      }
    }
    return [...totals.values()]
  })()
  const farmKey = `${detail?.id ?? ''}:${selectedSkills.map(s => `${s.index}:${drafts[s.index]?.currentLevel}-${drafts[s.index]?.targetLevel}`).join(',')}`
  const activeFarmPlan = farmPlan?.key === farmKey ? farmPlan.plan : null
  const activeFarmOpenStages = activeFarmPlan ? (activeFarmPlan.openStages ?? activeFarmPlan.stages?.filter(st => isStageOpenFlag(st.isOpen)) ?? []) : []

  const handleComputeMasteryFarm = async () => {
    if (!detail || !selectedMissingMaterials.length) return
    setFarmLoading(true)
    setFarmNotice(null)
    try {
      const res = await generateTrainingPlan({
        materials: selectedMissingMaterials,
        label: `${detail.name} 专精`,
      })
      if (!res?.success || !res.data) {
        setFarmNotice('计算专精刷取关卡失败')
        return
      }
      setFarmPlan({ key: farmKey, plan: res.data })
    } catch (e) {
      setFarmNotice(getApiErrorMessage(e))
    } finally {
      setFarmLoading(false)
    }
  }

  const handleApplyMasteryFarm = async () => {
    if (!activeFarmPlan || !activeFarmOpenStages.length) return
    setFarmApplying(true)
    setFarmNotice(null)
    try {
      const res = await applyTrainingPlan({
        plan: { ...activeFarmPlan, stages: activeFarmOpenStages },
        merge: true,
      })
      if (res?.success) {
        setFarmNotice(`已追加 ${activeFarmOpenStages.length} 个刷取关卡到每日作战流程`)
        notifyTrainingPlanApplied(res.data?.stageCount ?? activeFarmOpenStages.length)
      } else {
        setFarmNotice(res?.message || '加入每日作战失败')
      }
    } catch (e) {
      setFarmNotice(getApiErrorMessage(e))
    } finally {
      setFarmApplying(false)
    }
  }
  const canSubmit = !loading && Boolean(candidate && detail) && selectedSkills.length > 0 && selectedSkills.every(s => {
    const d = drafts[s.index]
    return Boolean(d && d.targetLevel > d.currentLevel)
  })

  const submit = () => {
    if (!canSubmit || !candidate) return
    const items = selectedSkills.flatMap(s => {
      const d = drafts[s.index]
      return d ? [{ operatorId: candidate.id, skillIndex: s.index, targetLevel: d.targetLevel, declaredLevel: d.currentLevel }] : []
    })
    if (items.length) onSubmit(items)
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="设置专精目标"
      size="md"
      footer={(
        <>
          <Button variant="secondary" size="md" onClick={onClose} disabled={submitting}>取消</Button>
          <Button
            variant="primary"
            size="md"
            onClick={submit}
            disabled={!canSubmit || submitting}
            loading={submitting}
            loadingText="加入中"
            icon={<Plus size={15} strokeWidth={1.9} aria-hidden="true" />}
          >
            加入专精队列{selectedSkills.length > 0 ? ` (${selectedSkills.length})` : ''}
          </Button>
        </>
      )}
    >
      {loading ? (
        <div className="flex min-h-48 items-center justify-center">
          <Loading text="正在读取技能和材料..." />
        </div>
      ) : detail && candidate ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl surface-soft text-tertiary">
              <GraduationCap size={18} aria-hidden="true" />
              <img src={getOperatorAvatarUrl(detail.id)} alt="" width={44} height={44} className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-base font-semibold text-primary">{detail.name}</span>
                <span className="shrink-0 text-xs text-tertiary">{detail.profession} · {detail.rarity}★ · 精二</span>
              </div>
              <FreshnessNote dataFreshness={detail.dataFreshness} />
            </div>
          </div>

          <p className="text-xs leading-4 text-tertiary">
            当前等级仅作材料估算，实际以游戏内为准。
          </p>

          <div className="space-y-3">
            {detail.skills.map(skill => {
              const draft = drafts[skill.index] || { selected: false, currentLevel: 0, targetLevel: 3 }
              const nextLevel = skill.levels.find(l => l.level === draft.currentLevel + 1) || null
              const queuedItem = queuedBySkill.get(skill.index)
              const knownLevel = resolveSkillMastery(skill, knownLevels)
              const alreadyQueued = isQueued(skill.index)
              const maxed = knownLevel === 3
              const showControls = draft.selected && !alreadyQueued && !maxed
              const levelDetails = skill.levelDetails || []
              const previewKey = `${detail.id}:${skill.index}`
              const defaultPreview = maxed ? 3 : (draft.selected ? draft.targetLevel : 3)
              const activePreviewLvl = previewLevels[previewKey] ?? defaultPreview
              const activeDetail = levelDetails.find(d => d.masteryLevel === activePreviewLvl)
                || levelDetails[levelDetails.length - 1]
                || null
              const spLabel = skill.spType ? SP_TYPE_LABELS[skill.spType] : ''
              const typeLabel = skill.skillType ? SKILL_TYPE_LABELS[skill.skillType] : ''
              return (
                <div
                  key={skill.index}
                  className={`rounded-2xl border px-3.5 py-3 surface-soft transition-colors ${showControls ? 'border-[var(--app-accent)]' : 'border-[var(--app-border)]'} ${alreadyQueued ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {skill.iconUrl && (
                        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--app-border)] surface-panel text-tertiary">
                          <Sparkles size={15} aria-hidden="true" />
                          <img
                            src={skill.iconUrl}
                            alt=""
                            width={40}
                            height={40}
                            className="absolute inset-0 h-full w-full object-cover"
                            onError={e => {
                              const el = e.currentTarget
                              if (!el.dataset.fb) {
                                el.dataset.fb = '1'
                                el.src = fallbackSkillIconUrl(skill)
                              } else {
                                el.style.display = 'none'
                              }
                            }}
                          />
                        </span>
                      )}
                      <div className="min-w-0">
                        <Checkbox
                          label={`技能 ${skill.index} · ${skill.name}`}
                          checked={draft.selected}
                          disabled={alreadyQueued || maxed}
                          className="min-w-0"
                          onChange={checked => updateDraft(skill.index, { ...draft, selected: checked })}
                        />
                        {(spLabel || typeLabel) && (
                          <div className="mt-0.5 pl-6 text-[11px] text-tertiary">
                            {[spLabel, typeLabel].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {knownLevel !== undefined && (
                        <span className={knownLevel === 3 ? 'text-[var(--app-warning-text)]' : knownLevel > 0 ? 'brand-text' : 'text-tertiary'}>
                          <MasteryPips level={knownLevel} size={13} />
                        </span>
                      )}
                      {queuedItem ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`text-xs ${queuedItem.phase === 'completed' ? 'inline-flex items-center rounded-full px-2 py-0.5 font-medium status-success' : 'text-tertiary'}`}>
                            {queuedItem.phase === 'completed' ? `已完成 M${queuedItem.confirmedLevel}` : `${PHASE_LABELS[queuedItem.phase]} · M${queuedItem.confirmedLevel}→M${queuedItem.targetLevel}`}
                          </span>
                          {!['starting', 'running', 'verifying'].includes(queuedItem.phase) && (
                            <button
                              type="button"
                              onClick={() => void onRemoveQueued(queuedItem)}
                              disabled={submitting}
                              className="text-xs font-medium text-[var(--app-danger-text)] hover:underline disabled:opacity-50"
                            >
                              取消排队
                            </button>
                          )}
                        </span>
                      ) : knownLevel !== undefined ? (
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${knownLevel === 3 ? 'status-warning' : knownLevel > 0 ? 'brand-chip' : 'text-tertiary'}`}>
                          {knownLevel === 3 ? '专三 · 已满' : knownLevel > 0 ? `已${MASTERY_LEVEL_LABELS[knownLevel]} (M${knownLevel})` : '未专精'}
                        </span>
                      ) : (
                        <span className="text-xs text-tertiary">未同步</span>
                      )}
                    </div>
                  </div>
                  {activeDetail && (
                    <div className="mt-2.5 space-y-2">
                      {levelDetails.length > 1 && (
                        <div className="grid grid-cols-4 gap-1 rounded-xl surface-panel p-0.5" role="group" aria-label={`技能 ${skill.index} 等级预览`}>
                          {SKILL_PREVIEW_LEVELS.filter(t => levelDetails.some(d => d.masteryLevel === t.level)).map(t => (
                            <button
                              key={t.level}
                              type="button"
                              onClick={() => setPreviewLevels(prev => ({ ...prev, [previewKey]: t.level }))}
                              className={`rounded-lg py-1 text-xs font-medium transition-colors ${activeDetail.masteryLevel === t.level ? 'brand-chip' : 'text-tertiary hover:text-primary'}`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tertiary tabular-nums">
                        {skill.spType !== 'passive' && activeDetail.spCost > 0 && (
                          <span>
                            {activeDetail.initSp > 0 ? `初始 ${activeDetail.initSp} · 消耗 ${activeDetail.spCost}` : `消耗 ${activeDetail.spCost}`}
                          </span>
                        )}
                        {activeDetail.maxChargeTime && activeDetail.maxChargeTime > 1 && (
                          <span>充能 ×{activeDetail.maxChargeTime}</span>
                        )}
                        {skill.skillType !== 'passive' && (
                          <span>{formatSkillDuration(activeDetail.duration)}</span>
                        )}
                      </div>
                      {activeDetail.description && (
                        <p className="whitespace-pre-line text-xs leading-relaxed text-primary/85">
                          {activeDetail.description}
                        </p>
                      )}
                    </div>
                  )}
                  <SpringPresence show={showControls} preset="collapse">
                    <div className="mt-3 space-y-3 border-t border-[var(--app-border)] pt-3">
                      <MasteryRangeSlider
                        skillIndex={skill.index}
                        currentLevel={draft.currentLevel}
                        targetLevel={draft.targetLevel}
                        onChange={(nextCurrent, nextTarget, targetChanged) => {
                          updateDraft(skill.index, { ...draft, currentLevel: nextCurrent, targetLevel: nextTarget })
                          if (targetChanged) {
                            setPreviewLevels(prev => ({ ...prev, [previewKey]: nextTarget }))
                          }
                        }}
                      />
                      <div>
                        {(() => {
                          const rangeNodes = aggregateRangeMaterials(skill.levels, draft.currentLevel, draft.targetLevel)
                          const multiLevel = draft.targetLevel > draft.currentLevel + 1
                          return (
                            <>
                              <div className="mb-1.5 text-xs text-tertiary">
                                {multiLevel
                                  ? `M${draft.currentLevel} → M${draft.targetLevel} 累计材料`
                                  : nextLevel ? `M${draft.currentLevel} → M${nextLevel.level} 本级材料` : '当前等级已满'}
                              </div>
                              <MaterialPreview nodes={rangeNodes} />
                            </>
                          )
                        })()}
                      </div>
                    </div>
                  </SpringPresence>
                </div>
              )
            })}
          </div>

          {selectedMissingMaterials.length > 0 && (
            <div className="rounded-2xl px-3.5 py-3 surface-soft space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-secondary">
                  {autoFarmEnabled
                    ? '存在材料缺口，加入队列后将自动加入每日作战并在集齐后继续专精'
                    : '所选专精存在材料缺口，可手动安排刷取关卡'}
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => void handleComputeMasteryFarm()} loading={farmLoading} loadingText="计算中">
                    {activeFarmPlan ? '重新计算关卡' : '查看刷取关卡'}
                  </Button>
                  {!autoFarmEnabled && activeFarmOpenStages.length > 0 && (
                    <Button variant="primary" size="sm" onClick={() => void handleApplyMasteryFarm()} loading={farmApplying} loadingText="加入中">
                      追加到每日作战
                    </Button>
                  )}
                </div>
              </div>
              {activeFarmPlan && (
                <div className="space-y-1.5">
                  {activeFarmOpenStages.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activeFarmOpenStages.slice(0, 6).map((st, idx) => (
                        <span
                          key={`${st.stage}-${idx}`}
                          className="rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums brand-chip"
                          title={st.isActivity ? `当前开放活动${st.activityName ? `「${st.activityName}」` : ''}` : undefined}
                        >
                          {st.stage} ×{st.totalTimes || 0}{st.isActivity ? ' · 活动' : ''}
                        </span>
                      ))}
                    </div>
                  ) : !activeFarmPlan.warnings?.length ? (
                    <div className="text-xs text-tertiary">所需材料均可由仓库下级材料直接合成，无需刷关</div>
                  ) : null}
                  {Boolean(activeFarmPlan.warnings?.length) && (
                    <div className="space-y-0.5 text-xs text-[var(--app-warning-text)]">
                      {activeFarmPlan.warnings?.map((w, i) => <div key={i}>• {w}</div>)}
                    </div>
                  )}
                </div>
              )}
              {farmNotice && <div className="text-xs brand-text">{farmNotice}</div>}
            </div>
          )}

          <SpringPresence show={Boolean(error)} preset="collapse">
            {error && <div className="rounded-xl px-3.5 py-2.5 text-sm status-danger">{error}</div>}
          </SpringPresence>
        </div>
      ) : error ? (
        <div className="rounded-xl px-4 py-4 text-sm status-danger">{error}</div>
      ) : null}
    </Modal>
  )
}

export default function MasteryTrainingWorkspace() {
  const [preflight, setPreflight] = useState<MasteryPreflight | null>(null)
  const [preflightError, setPreflightError] = useState<string | null>(null)
  const [preflightLoading, setPreflightLoading] = useState(true)
  const [status, setStatus] = useState<MasteryQueueStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<MasteryCandidate[]>([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [syncingMasteryData, setSyncingMasteryData] = useState(false)
  const [search, setSearch] = useState('')
  const [rarity, setRarity] = useState('')
  const [statusFilter, setStatusFilter] = useState<'eligible' | 'owned' | 'all'>('eligible')
  const [masteryFilter, setMasteryFilter] = useState<'all' | 'incomplete' | 'unmastered' | 'mastered' | 'maxed'>('all')
  const [visibleCount, setVisibleCount] = useState(48)
  const [candidateOpen, setCandidateOpen] = useState(false)
  const [selectedCandidate, setSelectedCandidate] = useState<MasteryCandidate | null>(null)
  const [detail, setDetail] = useState<MasteryOperatorDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [addSubmitting, setAddSubmitting] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  const [actionPending, setActionPending] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<MasteryQueueItem | null>(null)
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const sklandStatus = useSklandStore(s => s.status)
  const sklandSnapshot = useSklandStore(s => s.snapshot)
  const sklandPending = useSklandStore(s => s.pending)
  const sklandSyncRev = useSklandStore(s => s.lastSyncedRevision)
  const loadSkland = useSklandStore(s => s.load)
  const syncSkland = useSklandStore(s => s.sync)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const requestRef = useRef(0)
  const catalogRequestRef = useRef(0)
  const catalogTopRef = useRef<HTMLDivElement | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      const res = await getMasteryStatus()
      if (!res.success || !res.data) { setStatusError(res.message || '专精状态加载失败'); return }
      setStatus(res.data)
      useMasteryStore.getState().applyStatus(res.data)
      setStatusError(null)
    } catch (e) { setStatusError(getApiErrorMessage(e)) }
    finally { setStatusLoading(false) }
  }, [])

  const loadCatalog = useCallback(async () => {
    const reqId = ++catalogRequestRef.current
    setCatalogLoading(true)
    try {
      const res = await getMasteryCatalog({ search: search.trim() || undefined, rarity: rarity ? Number(rarity) : null, status: statusFilter, limit: 500 })
      if (reqId !== catalogRequestRef.current) return
      if (!res.success || !res.data) { setCatalogError(res.message || res.errorInfo?.message || res.error || '可专精干员加载失败'); setCatalog([]); return }
      setCatalog(res.data.operators || [])
      setCatalogError(null)
    } catch (e) {
      if (reqId === catalogRequestRef.current) setCatalogError(getApiErrorMessage(e))
    } finally {
      if (reqId === catalogRequestRef.current) setCatalogLoading(false)
    }
  }, [search, rarity, statusFilter])

  useEffect(() => { void loadSkland(true) }, [loadSkland])
  useEffect(() => {
    if (sklandSyncRev > 0) {
      void loadCatalog()
      void loadStatus()
    }
  }, [sklandSyncRev, loadCatalog, loadStatus])

  useEffect(() => {
    let active = true
    void getMasteryPreflight()
      .then(res => {
        if (!active) return
        if (!res.success || !res.data) setPreflightError(res.message || '专精预检失败')
        else setPreflight(res.data)
      })
      .catch(e => { if (active) setPreflightError(getApiErrorMessage(e)) })
      .finally(() => { if (active) setPreflightLoading(false) })
    void loadStatus()
    return () => { active = false }
  }, [loadStatus])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadCatalog() }, search ? 250 : 0)
    return () => window.clearTimeout(timer)
  }, [loadCatalog, search])

  const pollStatus = status?.campaign.status || 'idle'
  useEffect(() => {
    if (!['running', 'paused', 'blocked', 'interrupted'].includes(pollStatus)) return
    const timer = window.setInterval(() => { void loadStatus() }, pollStatus === 'running' ? 5000 : 15000)
    return () => window.clearInterval(timer)
  }, [pollStatus, loadStatus])

  const openCandidate = async (candidate: MasteryCandidate) => {
    if (!candidate.eligible) return
    setCandidateOpen(true); setSelectedCandidate(candidate); setDetail(null); setDetailError(null); setAddError(null); setDetailLoading(true)
    const reqId = ++requestRef.current
    try {
      const res = await getMasteryOperator(candidate.id, 0)
      if (reqId !== requestRef.current) return
      if (!res.success || !res.data) { setDetailError(res.message || '干员技能加载失败'); return }
      setDetail(res.data)
    } catch (e) {
      if (reqId === requestRef.current) setDetailError(getApiErrorMessage(e))
    } finally {
      if (reqId === requestRef.current) setDetailLoading(false)
    }
  }

  const closeCandidate = () => {
    if (addSubmitting) return
    setCandidateOpen(false)
  }

  const submitTargets = async (items: Array<{ operatorId: string; skillIndex: number; targetLevel: number; declaredLevel: number }>) => {
    setAddSubmitting(true); setAddError(null)
    try {
      const res = await addMasteryTargets(items)
      if (!res.success) { setAddError(res.message || '加入专精队列失败'); return }
      setCandidateOpen(false)
      await loadStatus()
    } catch (e) { setAddError(getApiErrorMessage(e)) }
    finally { setAddSubmitting(false) }
  }

  const runAction = async (key: string, action: () => Promise<{ success: boolean; message?: string }>) => {
    setActionPending(key); setActionError(null)
    try {
      const res = await action()
      if (!res.success) { setActionError(res.message || '操作失败'); return }
      await loadStatus()
    } catch (e) { setActionError(getApiErrorMessage(e)) }
    finally { setActionPending(null) }
  }

  const queueItems = useMemo(() => [...(status?.items || [])].sort((a, b) => a.order - b.order), [status])

  const moveItem = async (item: MasteryQueueItem, dir: -1 | 1) => {
    const idx = queueItems.findIndex(c => c.id === item.id)
    const swapIdx = idx + dir
    if (idx < 0 || swapIdx < 0 || swapIdx >= queueItems.length) return
    const next = [...queueItems]
    const [a, b] = [next[idx], next[swapIdx]]
    if (!a || !b) return
    next[idx] = b; next[swapIdx] = a
    await runAction(`order:${item.id}`, () => reorderMasteryTargets(next.map(c => c.id)))
  }

  const handleQueueDragEnd = (res: DropResult) => {
    if (!res.destination || res.destination.index === res.source.index) return
    const next = [...queueItems]
    const [moved] = next.splice(res.source.index, 1)
    if (!moved) return
    next.splice(res.destination.index, 0, moved)
    void runAction('order:drag', () => reorderMasteryTargets(next.map(c => c.id)))
  }

  const queuedKeys = useMemo(() => new Set((status?.items || []).map(i => `${i.operatorId}:${i.skillIndex}`)), [status])
  const queuedByOperator = useMemo(() => {
    const map = new Map<string, MasteryQueueItem[]>()
    for (const i of status?.items || []) {
      const list = map.get(i.operatorId)
      if (list) list.push(i)
      else map.set(i.operatorId, [i])
    }
    return map
  }, [status])
  const knownMastery = useMemo(() => {
    const map = new Map<string, Map<string, number>>()
    for (const c of sklandSnapshot?.characters || []) map.set(c.id, new Map(c.skills.map(s => [s.id, s.level])))
    return map
  }, [sklandSnapshot])

  const filteredCatalog = useMemo(() => {
    if (masteryFilter === 'all') return catalog
    return catalog.filter(c => {
      const snap = knownMastery.get(c.id)
      const levels = (c.skills && c.skills.length > 0)
        ? c.skills.map(s => (typeof s.currentMastery === 'number' ? s.currentMastery : snap?.get(s.skillId))).filter((v): v is number => typeof v === 'number')
        : (snap ? [...snap.values()] : [])
      if (levels.length === 0) return masteryFilter === 'incomplete'
      const allMaxed = levels.every(v => v >= 3)
      const anyMastered = levels.some(v => v > 0)
      switch (masteryFilter) {
        case 'incomplete': return !allMaxed
        case 'unmastered': return !anyMastered
        case 'mastered': return anyMastered
        case 'maxed': return allMaxed
      }
    })
  }, [catalog, knownMastery, masteryFilter])

  const campaignStatus = pollStatus
  const canResume = campaignStatus === 'paused' || campaignStatus === 'blocked'
  const canStart = Boolean(status && queueItems.some(i => i.enabled && i.phase !== 'completed' && i.phase !== 'skipped'))
  const startBlocked = Boolean(preflightError) || (preflight !== null && !preflight.supported)
  const startBlockedReason = preflightError || (preflight !== null && !preflight.supported ? (preflight.runtime?.reason || preflight.masteryData?.error || '专精运行前检查未通过') : null)
  const attentionCount = queueItems.filter(i => i.phase === 'blocked' || i.phase === 'failed' || i.phase === 'interrupted').length
  const completedItems = useMemo(() => queueItems.filter(i => i.phase === 'completed'), [queueItems])
  const retryableBlockedItems = useMemo(
    () => queueItems.filter(i => (i.phase === 'blocked' || i.phase === 'failed' || i.phase === 'interrupted') && i.blocked?.retryable !== false),
    [queueItems],
  )
  const waitingCount = queueItems.filter(i => i.enabled && i.phase === 'queued').length
  const runningCount = queueItems.filter(i => i.phase === 'starting' || i.phase === 'running' || i.phase === 'verifying').length
  const liveTraining = sklandSnapshot?.training ?? null
  const autoFarmEnabled = status?.campaign.settings.autoFarmMaterials !== false
  const halfOffSwapEnabled = status?.campaign.settings.halfOffSwapEnabled === true
  const halfOffSwapBuffer = status?.campaign.settings.halfOffSwapBufferMinutes || 10
  const supportSwap = status?.supportSwap ?? null
  const autoFarm = status?.autoFarm ?? null
  const hasAutoFarmBanner = Boolean(
    autoFarm && autoFarm.enabled && (autoFarm.syncedStages.length > 0 || autoFarm.closedStages.length > 0 || autoFarm.warnings.length > 0),
  )

  const handleClearCompleted = () => void runAction('clear:completed', async () => {
    for (const item of completedItems) {
      const res = await removeMasteryTarget(item.id)
      if (!res.success) return res
    }
    setStatusMessage(`已清理 ${completedItems.length} 项已完成的专精目标`, 'success')
    return { success: true }
  })

  const handleRetryAllBlocked = () => void runAction('retry:all', async () => {
    for (const item of retryableBlockedItems) {
      const res = await retryMasteryTarget(item.id)
      if (!res.success) return res
    }
    setStatusMessage(`已重试 ${retryableBlockedItems.length} 项受阻专精目标`, 'success')
    return { success: true }
  })

  const handleFarmBlockedItem = (item: MasteryQueueItem) => void runAction(`farm:${item.id}`, async () => {
    const opRes = await getMasteryOperator(item.operatorId, item.confirmedLevel)
    if (!opRes.success || !opRes.data) return { success: false, message: opRes.message || '读取专精材料失败' }
    const skill = opRes.data.skills.find(s => s.index === item.skillIndex)
    if (!skill) return { success: false, message: '未找到对应技能材料数据' }
    const nodes = aggregateRangeMaterials(skill.levels, item.confirmedLevel, item.targetLevel)
    const missing = nodes.filter(n => n.stillNeeded > 0 && !n.craftable).map(n => ({ id: n.id, name: n.name, count: n.needed }))
    if (!missing.length) {
      setStatusMessage(`${item.operatorName} · ${item.skillName} 材料已齐或可直接合成，请重试该项`, 'info')
      return { success: true }
    }
    const planRes = await generateTrainingPlan({ materials: missing, label: `${item.operatorName} · ${item.skillName}` })
    if (!planRes.success || !planRes.data) return { success: false, message: planRes.message || '计算刷取关卡失败' }
    const openStages = planRes.data.openStages ?? planRes.data.stages?.filter(s => isStageOpenFlag(s.isOpen)) ?? []
    if (!openStages.length) {
      setStatusMessage(planRes.data.warnings?.[0] || '当前没有可刷取的开放关卡', 'warning')
      return { success: true }
    }
    const applyRes = await applyTrainingPlan({ plan: { ...planRes.data, stages: openStages }, merge: true })
    if (applyRes.success) {
      notifyTrainingPlanApplied(applyRes.data?.stageCount ?? openStages.length)
      setStatusMessage(`已为 ${item.operatorName} 追加 ${openStages.length} 个刷取关卡到每日作战`, 'success')
    }
    return applyRes
  })

  return (
    <>
      <TrainingWorkspaceLayout
        catalogTitleId="mastery-operator-title"
        catalogTitle="添加专精目标"
        catalogHeaderExtra={(
          <TrainingSklandSyncButton
            configured={sklandStatus?.configured}
            pending={sklandPending}
            onSync={() => { void syncSkland() }}
            onOpenModal={() => setSklandModalOpen(true)}
          />
        )}
        catalogCountText={catalogLoading ? '读取中' : `${filteredCatalog.length} 名可专精`}
        filterBarRef={catalogTopRef}
        filterBar={(
          <>
            <Input type="text" aria-label="搜索干员名称" placeholder="搜索干员" value={search} onChange={v => { setSearch(v); setVisibleCount(48) }} icon={<Search size={17} strokeWidth={1.9} aria-hidden="true" />} className="min-w-0" />
            <Select aria-label="稀有度" value={rarity} onChange={v => { setRarity(v); setVisibleCount(48) }} options={TRAINING_RARITY_OPTIONS} />
            <Select aria-label="干员范围" value={statusFilter} onChange={v => { setStatusFilter(v as 'eligible' | 'owned' | 'all'); setVisibleCount(48) }} options={STATUS_FILTER_OPTIONS} />
            <Select aria-label="专精进度" value={masteryFilter} onChange={v => { setMasteryFilter(v as 'all' | 'incomplete' | 'unmastered' | 'mastered' | 'maxed'); setVisibleCount(48) }} options={MASTERY_FILTER_OPTIONS} />
          </>
        )}
        catalogContent={(
          <>
            {catalogLoading && !catalog.length && <span className="sr-only">正在读取可专精干员...</span>}
            <SkeletonGate
              loading={catalogLoading && !catalog.length}
              skeleton={<TrainingCatalogSkeleton />}
              label="正在读取可专精干员"
            >
              {catalogLoading && !catalog.length ? null : catalogError && !catalog.length ? (
                <div className="rounded-xl px-4 py-4 text-sm status-danger">
                  <div className="flex items-center gap-2"><AlertTriangle size={16} aria-hidden="true" />{catalogError}</div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      loading={syncingMasteryData}
                      loadingText="同步中…"
                      onClick={async () => {
                        setSyncingMasteryData(true)
                        try {
                          const res = await fetchOperatorMaterials()
                          if (!res.success) {
                            setStatusMessage(res.message || res.errorInfo?.message || res.error || '同步专精数据失败', 'error')
                            return
                          }
                          setStatusMessage('游戏静态数据已同步', 'success')
                          await Promise.all([loadCatalog(), loadStatus()])
                        } catch (e) {
                          setStatusMessage(getApiErrorMessage(e), 'error')
                        } finally {
                          setSyncingMasteryData(false)
                        }
                      }}
                    >
                      同步游戏数据
                    </Button>
                    <Button variant="secondary" size="sm" disabled={syncingMasteryData} onClick={() => void loadCatalog()}>重新加载</Button>
                  </div>
                </div>
              ) : !filteredCatalog.length ? (
                <EmptyState
                  compact
                  icon={<GraduationCap size={21} strokeWidth={1.8} />}
                  title="暂无符合条件的干员"
                  description={statusFilter === 'eligible' && masteryFilter === 'all' ? '仅已精二干员可专精' : undefined}
                  action={(
                    <Button variant="secondary" size="sm" onClick={() => { setSearch(''); setRarity(''); setStatusFilter('all'); setMasteryFilter('all'); setVisibleCount(48) }}>
                      {search || rarity || statusFilter !== 'eligible' || masteryFilter !== 'all' ? '清除筛选' : '查看全部干员'}
                    </Button>
                  )}
                />
              ) : (
                <MasteryOperatorList dimmed={catalogLoading}>
                  {filteredCatalog.slice(0, visibleCount).map((c, idx) => {
                    const items = queuedByOperator.get(c.id) || []
                    const snap = knownMastery.get(c.id)
                    const resolvedSkills = (c.skills && c.skills.length > 0)
                      ? c.skills.map(s => ({
                        index: s.index,
                        skillId: s.skillId,
                        iconId: s.iconId,
                        name: s.name,
                        level: typeof s.currentMastery === 'number' ? s.currentMastery : snap?.get(s.skillId),
                      }))
                      : (snap ? [...snap.entries()].map(([skillId, level], i) => ({
                        index: i + 1,
                        skillId,
                        iconId: null,
                        name: `技能 ${i + 1}`,
                        level,
                      })) : [])
                    const knownSkillLevels = resolvedSkills.map(s => s.level).filter((v): v is number => typeof v === 'number')
                    const hasKnown = knownSkillLevels.length > 0
                    const allMaxed = hasKnown && knownSkillLevels.length === resolvedSkills.length && knownSkillLevels.every(l => l >= 3)
                    const disabledLabel = DISABLED_REASON_LABELS[c.disabledReason || ''] || '不可专精'
                    const profKey = resolveProfessionKey(c.profession, c.professionId)
                    const activeQueuedItems = items.filter(i => i.phase !== 'completed')
                    const queuedSkillIndexes = new Set(activeQueuedItems.map(i => i.skillIndex))
                    const hasQueued = activeQueuedItems.length > 0
                    const elitePhase = c.owned ? Math.max(0, Math.min(2, Math.floor(c.currentElite || 0))) : null
                    const topRight = hasQueued ? (
                      <span
                        className="training-op-queue-pill"
                        title={`已在专精队列 (${activeQueuedItems.map(i => `技能 ${i.skillIndex} M${i.confirmedLevel}→M${i.targetLevel}`).join('，')})`}
                      >
                        <Check size={10} strokeWidth={2.8} aria-hidden="true" />
                        {activeQueuedItems.length > 1 ? <span>{activeQueuedItems.length}</span> : null}
                      </span>
                    ) : allMaxed ? (
                      <span className="training-op-crown" title="全专三">
                        <Crown size={13} aria-hidden="true" />
                      </span>
                    ) : !c.eligible ? (
                      <span className="training-op-lock" title={disabledLabel}>
                        <LockKeyhole size={11} aria-hidden="true" />
                      </span>
                    ) : null
                    const slotCount = Math.max(3, resolvedSkills.length)
                    const footer = !c.eligible ? (
                      <span className="mastery-op-unavailable" title={disabledLabel}>
                        <span>{disabledLabel}</span>
                      </span>
                    ) : (
                      <span className="mastery-op-skills">
                        {Array.from({ length: slotCount }, (_, slotIdx) => {
                          const sk = resolvedSkills[slotIdx]
                          if (!sk) {
                            return <span key={`empty-${slotIdx}`} className="mastery-skill-tile is-empty" aria-hidden="true" />
                          }
                          const lv = sk.level ?? 0
                          const skillQueued = queuedSkillIndexes.has(sk.index)
                          const tileTone = lv === 3 ? 'is-maxed' : lv > 0 ? 'is-mastered' : 'is-unmastered'
                          const skillTitle = `技能 ${sk.index} · ${sk.name}：${sk.level !== undefined ? MASTERY_LEVEL_LABELS[lv] : '未同步'}${skillQueued ? '（队列中）' : ''}`
                          return (
                            <span
                              key={sk.index}
                              className={`mastery-skill-tile ${tileTone}${skillQueued ? ' is-queued' : ''}`}
                              title={skillTitle}
                            >
                              <Sparkles size={12} className="text-tertiary" aria-hidden="true" />
                              <img
                                src={primarySkillIconUrl(sk)}
                                alt=""
                                width={36}
                                height={36}
                                decoding="async"
                                loading={idx < 12 ? 'eager' : 'lazy'}
                                className="mastery-skill-img"
                                onError={e => {
                                  const img = e.currentTarget
                                  if (img.dataset.fallbackApplied) { img.style.display = 'none'; return }
                                  img.dataset.fallbackApplied = '1'
                                  img.src = fallbackSkillIconUrl(sk)
                                }}
                              />
                              <span className="mastery-skill-pips">
                                <MasteryPips level={lv} size={9} />
                              </span>
                            </span>
                          )
                        })}
                      </span>
                    )
                    return (
                      <MasteryOperatorRow
                        key={c.id}
                        operatorId={c.id}
                        name={c.name}
                        rarity={c.rarity}
                        profession={profKey}
                        professionTitle={c.profession}
                        elitePhase={elitePhase}
                        level={c.owned && typeof c.currentLevel === 'number' ? c.currentLevel : null}
                        topRight={topRight}
                        footer={footer}
                        queued={hasQueued}
                        interactive={c.eligible}
                        disabled={!c.eligible}
                        eager={idx < 12}
                        ariaLabel={`${c.name}${c.eligible ? '，添加专精目标' : `，${disabledLabel}`}`}
                        onClick={() => void openCandidate(c)}
                      />
                    )
                  })}
                </MasteryOperatorList>
              )}
            </SkeletonGate>
            <TrainingCatalogPagination visibleCount={visibleCount} totalCount={filteredCatalog.length} batchSize={48} onLoadMore={() => setVisibleCount(n => n + 48)} />
          </>
        )}
        queueIcon={<Sparkles size={16} className="brand-text" aria-hidden="true" />}
        queueTitle="自动专精"
        queueBadgeText={CAMPAIGN_LABELS[campaignStatus] || '空闲'}
        queueBadgeClassName={campaignStatus === 'running' ? 'status-info' : campaignStatus === 'blocked' ? 'status-warning' : campaignStatus === 'completed' ? 'status-success' : 'surface-soft text-secondary'}
        queueBanner={(
          <SpringPresence show={startBlocked || preflightLoading} preset="collapse" className="shrink-0">
            {startBlocked ? (
              <div className="border-b border-[var(--app-border)] px-4 py-3 text-xs leading-5 status-warning">{startBlockedReason}</div>
            ) : preflightLoading ? (
              <div className="border-b border-[var(--app-border)] px-4 py-3 text-xs leading-5 text-tertiary">正在检查运行环境...</div>
            ) : null}
          </SpringPresence>
        )}
        queueBody={statusLoading ? (
          <div className="flex min-h-[18rem] flex-1 items-center justify-center px-4 py-8"><Loading text="正在读取专精队列..." /></div>
        ) : statusError ? (
          <div className="px-4 py-4 text-sm status-danger">
            <div className="flex items-center gap-2"><AlertTriangle size={16} aria-hidden="true" />{statusError}</div>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => void loadStatus()}>重新加载</Button>
          </div>
        ) : (
          <div className="training-queue-body divide-y divide-[var(--app-border)]">
            <div className="shrink-0 space-y-1.5 px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-tertiary">
                <span>等待 {waitingCount} · 执行 {runningCount} · 训练 {status?.counts.training || 0} · 需处理 {attentionCount} · 完成 {status?.counts.completed || 0}</span>
                <span className="flex items-center gap-2">
                  {status?.scheduler?.lastTickAt && <span>检查 {formatDateTimeCompact(status.scheduler.lastTickAt)}</span>}
                  {status?.scheduler?.lastTickError && <span className="status-warning" title={status.scheduler.lastTickError}>上次检查失败</span>}
                </span>
              </div>
              {(liveTraining || completedItems.length > 0 || retryableBlockedItems.length > 1) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  {liveTraining ? (
                    <span className="tabular-nums text-secondary">
                      {liveTraining.traineeId
                        ? liveTraining.remainSecs <= 0
                          ? `训练室：${liveTraining.traineeName || liveTraining.traineeId} 已完成待收取`
                          : `训练室：${liveTraining.traineeName || liveTraining.traineeId} 训练中 · 剩 ${formatRemainDuration(liveTraining.remainSecs)}`
                        : '训练室：空闲'}
                    </span>
                  ) : <span />}
                  <span className="flex items-center gap-2">
                    {retryableBlockedItems.length > 1 && (
                      <button
                        type="button"
                        onClick={handleRetryAllBlocked}
                        disabled={actionPending !== null}
                        className="font-medium brand-text hover:underline disabled:opacity-50"
                      >
                        全部重试 ({retryableBlockedItems.length})
                      </button>
                    )}
                    {completedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearCompleted}
                        disabled={actionPending !== null}
                        className="font-medium text-tertiary hover:text-primary disabled:opacity-50"
                      >
                        清理已完成 ({completedItems.length})
                      </button>
                    )}
                  </span>
                </div>
              )}
              {hasAutoFarmBanner && autoFarm && (
                <div className="space-y-1 text-xs">
                  {autoFarm.syncedStages.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-secondary">
                      <span className="font-medium brand-text">自动补刷已接入每日作战</span>
                      <span className="tabular-nums">
                        {autoFarm.syncedStages.map(st => `${st.stage} ×${st.times}${st.isActivity ? ' · 活动' : ''}`).join('、')}
                      </span>
                    </div>
                  )}
                  {autoFarm.closedStages.length > 0 && (
                    <div className="text-tertiary tabular-nums">
                      今日未开放（开放后自动加入）：{autoFarm.closedStages.map(st => `${st.stage} ×${st.times}`).join('、')}
                    </div>
                  )}
                  {autoFarm.warnings.map((w, i) => (
                    <div key={i} className="text-[var(--app-warning-text)]">{w}</div>
                  ))}
                </div>
              )}
            </div>

            {!queueItems.length ? (
              <div className="training-queue-list flex items-center justify-center px-4 py-6">
                <EmptyState
                  compact
                  icon={<GraduationCap size={21} strokeWidth={1.8} />}
                  title="专精队列为空"
                  action={<Button variant="secondary" size="sm" onClick={() => catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>去选择干员</Button>}
                />
              </div>
            ) : (
              <div className="training-queue-list app-single-screen-scroll app-scroll-stable max-h-[50vh] overflow-y-auto">
                <DragDropContext onDragEnd={handleQueueDragEnd}>
                  <Droppable droppableId="mastery-queue">
                    {provided => (
                      <div ref={provided.innerRef} {...provided.droppableProps} className="divide-y divide-[var(--app-border)]">
                        {queueItems.map((item, index) => {
                          const isActive = status?.activeItem?.id === item.id
                          const stepBusy = ['starting', 'running', 'verifying'].includes(item.phase)
                          const moveLocked = stepBusy || item.phase === 'training'
                          const canRetry = (item.phase === 'blocked' || item.phase === 'failed' || item.phase === 'interrupted') && item.blocked?.retryable !== false
                          const label = `${item.operatorName} · ${item.skillName}`
                          return (
                            <Draggable key={item.id} draggableId={item.id} index={index} isDragDisabled={moveLocked || actionPending !== null}>
                              {(dragProvided, snap) => (
                                <TrainingQueueItemRow
                                  containerRef={dragProvided.innerRef}
                                  containerProps={dragProvided.draggableProps}
                                  index={index}
                                  active={isActive}
                                  dragging={snap.isDragging}
                                  title={label}
                                  badges={(
                                    <>
                                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${phaseTone(item.phase)}`}>{PHASE_LABELS[item.phase]}</span>
                                      {!item.enabled && <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold surface-soft text-tertiary">已暂停</span>}
                                    </>
                                  )}
                                  meta={(
                                    <>
                                      <span className="whitespace-nowrap font-semibold text-secondary">{itemProgress(item)}</span>
                                      {item.startedLevel && <span className="whitespace-nowrap">已开始 M{item.startedLevel}</span>}
                                      {item.nextProbeAt && item.phase === 'training' && <span className="whitespace-nowrap">下次检查 {formatDateTimeCompact(item.nextProbeAt)}</span>}
                                      {item.nextProbeAt && item.phase === 'queued' && <span className="whitespace-nowrap">预计接棒 {formatDateTimeCompact(item.nextProbeAt)}</span>}
                                    </>
                                  )}
                                  extra={item.blocked?.message ? (
                                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs leading-5 status-warning">
                                      <span>{item.blocked.message}</span>
                                      {item.blocked.code === 'AGENT_MASTERY_RESOURCE_INSUFFICIENT' && !autoFarmEnabled && (
                                        <button
                                          type="button"
                                          onClick={() => handleFarmBlockedItem(item)}
                                          disabled={actionPending !== null}
                                          className="shrink-0 font-semibold brand-text hover:underline disabled:opacity-50"
                                        >
                                          {actionPending === `farm:${item.id}` ? '计算中...' : '追加刷取关卡'}
                                        </button>
                                      )}
                                    </div>
                                  ) : null}
                                  leftActions={(
                                    <>
                                      <span
                                        {...dragProvided.dragHandleProps}
                                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg text-tertiary transition-colors hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] ${moveLocked || actionPending !== null ? 'cursor-not-allowed opacity-40' : 'cursor-grab active:cursor-grabbing'}`}
                                        title="拖动排序" aria-label={`拖动排序 ${label}`} aria-disabled={moveLocked || actionPending !== null}
                                      >
                                        <GripVertical size={14} strokeWidth={2} aria-hidden="true" />
                                      </span>
                                      <IconButton icon={<ChevronUp size={14} strokeWidth={2} />} variant="ghost" size="sm" title="上移" aria-label={`上移 ${label}`} onClick={() => void moveItem(item, -1)} disabled={index === 0 || actionPending !== null || moveLocked} />
                                      <IconButton icon={<ChevronDown size={14} strokeWidth={2} />} variant="ghost" size="sm" title="下移" aria-label={`下移 ${label}`} onClick={() => void moveItem(item, 1)} disabled={index === queueItems.length - 1 || actionPending !== null || moveLocked} />
                                    </>
                                  )}
                                  rightActions={(
                                    <>
                                      <IconButton icon={item.enabled ? <Pause size={14} strokeWidth={1.9} /> : <Play size={14} strokeWidth={1.9} />} variant="ghost" size="sm" title={item.enabled ? '暂停该目标' : '重新启用'} aria-label={`${item.enabled ? '暂停' : '重新启用'} ${label}`} onClick={() => void runAction(`toggle:${item.id}`, () => updateMasteryTarget(item.id, { enabled: !item.enabled }))} disabled={actionPending !== null || stepBusy} />
                                      {canRetry && (
                                        <IconButton icon={<RotateCcw size={14} strokeWidth={1.9} />} variant="ghost" size="sm" title={item.phase === 'interrupted' ? '继续该目标' : '重试'} aria-label={`${item.phase === 'interrupted' ? '继续' : '重试'} ${label}`} onClick={() => void runAction(`retry:${item.id}`, () => retryMasteryTarget(item.id))} disabled={actionPending !== null} />
                                      )}
                                      <IconButton
                                        icon={<Trash2 size={14} strokeWidth={1.9} />}
                                        variant="ghost"
                                        size="sm"
                                        title="移除"
                                        aria-label={`移除 ${label}`}
                                        onClick={() => {
                                          if (item.phase === 'completed') {
                                            void runAction(`remove:${item.id}`, () => removeMasteryTarget(item.id))
                                          } else {
                                            setRemoveTarget(item)
                                          }
                                        }}
                                        disabled={actionPending !== null || stepBusy}
                                      />
                                    </>
                                  )}
                                />
                              )}
                            </Draggable>
                          )
                        })}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </DragDropContext>
              </div>
            )}

            <div className="shrink-0 px-4 py-2.5">
              <h3 className="text-sm font-semibold text-primary"><CjkText>执行设置</CjkText></h3>
              <div className="mt-2 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Select aria-label="检查间隔" value={String(status?.campaign.settings.probeIntervalMinutes || 60)} onChange={v => void runAction('settings:interval', () => updateMasterySettings({ probeIntervalMinutes: Number(v) as 60 | 120 | 360 }))} options={PROBE_INTERVAL_OPTIONS} disabled={actionPending !== null} />
                  <Select aria-label="目标受阻时" value={status?.campaign.settings.onItemBlocked || 'skip'} onChange={v => void runAction('settings:blocked', () => updateMasterySettings({ onItemBlocked: v as 'skip' | 'pause' }))} options={BLOCKED_POLICY_OPTIONS} disabled={actionPending !== null} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex min-h-9 items-center justify-between gap-2">
                    <div className="text-xs font-medium text-primary">运行前启动游戏</div>
                    <Switch compact checked={status?.campaign.settings.autoStartGame !== false} onChange={v => void runAction('settings:start-game', () => updateMasterySettings({ autoStartGame: v }))} label="运行前启动游戏" />
                  </div>
                  <div className="flex min-h-9 items-center justify-between gap-2" title="单次专精步骤完成后自动关闭游戏客户端">
                    <div className="text-xs font-medium text-primary">完成后关闭游戏</div>
                    <Switch compact checked={status?.campaign.settings.autoCloseGame !== false} onChange={v => void runAction('settings:close-game', () => updateMasterySettings({ autoCloseGame: v }))} label="完成后关闭游戏" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex min-h-9 items-center justify-between gap-2">
                    <div className="text-xs font-medium text-primary">完成通知</div>
                    <Switch compact checked={status?.campaign.settings.notifyOnComplete !== false} onChange={v => void runAction('settings:notify', () => updateMasterySettings({ notifyOnComplete: v }))} label="完成通知" />
                  </div>
                  <div className="flex min-h-9 items-center justify-between gap-2">
                    <div className="text-xs font-medium text-primary">受阻通知</div>
                    <Switch compact checked={status?.campaign.settings.notifyOnBlocked !== false} onChange={v => void runAction('settings:notify-blocked', () => updateMasterySettings({ notifyOnBlocked: v }))} label="受阻通知" />
                  </div>
                </div>
                <div className="flex min-h-9 items-center justify-between gap-2" title="缺料时自动把对应关卡同步到每日作战，材料集齐后自动解除阻塞继续专精">
                  <div className="text-xs font-medium text-primary">缺料自动补刷并续跑专精</div>
                  <Switch compact checked={autoFarmEnabled} onChange={v => void runAction('settings:auto-farm', () => updateMasterySettings({ autoFarmMaterials: v }))} label="缺料自动补刷并续跑专精" />
                </div>
                <div className="space-y-1.5">
                  <div className="flex min-h-9 items-center justify-between gap-2" title="专精有后续阶段时，按剩余时间与中枢阿斯卡纶加成自动在最后 5 小时换入艾丽妮触发下阶段时间减半">
                    <div className="text-xs font-medium text-primary">艾丽妮减半换人协作</div>
                    <Switch compact checked={halfOffSwapEnabled} onChange={v => void runAction('settings:half-off', () => updateMasterySettings({ halfOffSwapEnabled: v }))} label="艾丽妮减半换人协作" />
                  </div>
                  {halfOffSwapEnabled && (
                    <div className="space-y-1.5 pl-0.5">
                      <Select
                        aria-label="减半换人缓冲时间"
                        value={String(halfOffSwapBuffer)}
                        onChange={v => void runAction('settings:half-off-buffer', () => updateMasterySettings({ halfOffSwapBufferMinutes: Number(v) }))}
                        options={SWAP_BUFFER_OPTIONS}
                        disabled={actionPending !== null}
                      />
                      {supportSwap && supportSwap.message && (
                        <div className="surface-soft rounded-[var(--app-radius-md)] px-2.5 py-1.5 text-[11px] leading-4 text-secondary">
                          <span className="font-medium text-primary">
                            {supportSwap.ascalonActive ? '阿斯卡纶中枢加成已生效 · ' : ''}
                          </span>
                          {supportSwap.message}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0 px-4 py-2.5">
              <SpringPresence show={Boolean(actionError)} preset="collapse">
                {actionError && <div className="mb-3 rounded-xl px-3 py-2 text-xs status-danger">{actionError}</div>}
              </SpringPresence>
              {(campaignStatus === 'running' || (canResume && canStart)) && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {campaignStatus === 'running' ? (
                    <Button variant="secondary" size="md" liquid onClick={() => void runAction('pause', pauseMasteryCampaign)} loading={actionPending === 'pause'} loadingText="暂停中" icon={<Pause size={15} strokeWidth={1.9} aria-hidden="true" />} disabled={actionPending !== null}>暂停托管</Button>
                  ) : (
                    <Button variant="primary" size="md" liquid onClick={() => void runAction('start', resumeMasteryCampaign)} loading={actionPending === 'start'} loadingText="恢复中" icon={<Play size={15} strokeWidth={1.9} aria-hidden="true" />} disabled={actionPending !== null || startBlocked || preflightLoading}>
                      恢复托管
                    </Button>
                  )}
                </div>
              )}
              <p className="text-xs leading-5 text-tertiary">
                已默认开启全自动托管：缺料自动同步到每日作战，集齐后自动继续专精，关闭页面不影响执行。
              </p>
            </div>
          </div>
        )}
      />

      <MasteryTargetModal
        isOpen={candidateOpen}
        candidate={selectedCandidate}
        detail={detail}
        loading={detailLoading}
        submitting={addSubmitting}
        error={detailError || addError}
        queuedKeys={queuedKeys}
        queuedItems={selectedCandidate ? (queuedByOperator.get(selectedCandidate.id) || []) : []}
        knownLevels={selectedCandidate ? (knownMastery.get(selectedCandidate.id) || new Map()) : new Map()}
        autoFarmEnabled={autoFarmEnabled}
        onClose={closeCandidate}
        onSubmit={items => void submitTargets(items)}
        onRemoveQueued={async item => {
          await runAction(`remove:${item.id}`, () => removeMasteryTarget(item.id))
        }}
      />

      <ConfirmDialog
        isOpen={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return
          const target = removeTarget
          setRemoveTarget(null)
          await runAction(`remove:${target.id}`, () => removeMasteryTarget(target.id))
        }}
        title="移除专精目标"
        message={removeTarget ? `将从队列移除「${removeTarget.operatorName} · ${removeTarget.skillName}」，已确认的专精等级会一起清空，重新添加需要重新设置当前等级。` : ''}
        confirmText="移除目标"
        variant="danger"
      />
    </>
  )
}
