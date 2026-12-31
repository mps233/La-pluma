import { useState } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, ChevronDown, ChevronUp, FolderOpen, Package, Pin, Trash2 } from '@/icons'
import { getItemIconUrl } from '@/services/api'
import { keepNumberWithUnit } from '@/utils/typography'
import { Button, CjkText, IconButton, TruncatedText } from '../common'
import { Modal } from '../common/Modal'
import { SPRING_SNAPPY } from '../motion'
import { getStageOpenSchedule, isStageOpenFlag, stageMatSummary } from './trainingUtils'
import type { MaterialHierarchyNodeProps, MaterialNode, TrainingPlan } from '@/types/components'

type PlanStage = NonNullable<TrainingPlan['stages']>[number]

export function MaterialHierarchyNode({ node, depth = 0 }: MaterialHierarchyNodeProps) {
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

export function MaterialGapList({ materials = [], limit = 8, emptyText = '当前没有材料缺口' }: { materials?: MaterialNode[]; limit?: number; emptyText?: string }) {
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

export function TrainingLoadError({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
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

export function TrainingPlanDetailsModal({
  isOpen,
  onClose,
  plan,
}: {
  isOpen: boolean
  onClose: () => void
  plan: TrainingPlan | null
}) {
  const closedStages = plan?.closedStages ?? plan?.stages?.filter(s => !isStageOpenFlag(s.isOpen)) ?? []
  return (
    <Modal isOpen={Boolean(plan) && isOpen} onClose={onClose} title="材料、未开放关卡与计算详情" size="xl">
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
  )
}

export function TrainingProgressWithMissing({
  progress,
  shouldReduceMotion,
  visibleMissing,
  hiddenMissing,
}: {
  progress: number
  shouldReduceMotion: boolean
  visibleMissing: MaterialNode[]
  hiddenMissing: number
}) {
  return (
    <>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full surface-soft">
        <motion.div
          className="h-full rounded-full bg-[var(--app-accent)]"
          initial={shouldReduceMotion ? false : { width: 0 }}
          animate={{ width: `${progress}%` }}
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
    </>
  )
}

export function TrainingQueueMoveButtons({
  name,
  index,
  total,
  disabled,
  onMove,
}: {
  name: string
  index: number
  total: number
  disabled: boolean
  onMove: (delta: -1 | 1) => void
}) {
  return (
    <>
      <IconButton icon={<ChevronUp size={14} strokeWidth={2} />} variant="ghost" size="sm" title="上移" aria-label={`上移${name}`} onClick={() => onMove(-1)} disabled={index === 0 || disabled} />
      <IconButton icon={<ChevronDown size={14} strokeWidth={2} />} variant="ghost" size="sm" title="下移" aria-label={`下移${name}`} onClick={() => onMove(1)} disabled={index === total - 1 || disabled} />
    </>
  )
}

export function TrainingQueueItemActions({
  name,
  isCurrent,
  isPending,
  disabled,
  onPin,
  onRemove,
}: {
  name: string
  isCurrent: boolean
  isPending: boolean
  disabled: boolean
  onPin: () => void
  onRemove: () => void
}) {
  return (
    <div className="flex items-center gap-0.5">
      {!isCurrent && (
        <IconButton
          onClick={onPin}
          disabled={disabled}
          variant="ghost"
          size="sm"
          title="置顶优先刷取"
          aria-label={`置顶${name}`}
          icon={<Pin size={14} strokeWidth={2} aria-hidden="true" />}
        />
      )}
      <IconButton
        onClick={onRemove}
        disabled={disabled}
        variant="ghost"
        size="sm"
        title={isPending ? '正在移除' : '移除'}
        aria-label={isPending ? `正在移除${name}` : `移除${name}`}
        className="text-[var(--app-danger-text)]"
        icon={isPending
          ? <span className="h-3.5 w-3.5 motion-safe:animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
          : <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />}
      />
    </div>
  )
}

export function TrainingPlanPreview({
  plan,
  planFocusName,
  previewStages,
  hiddenStageCount,
  closedStages,
  planMaterialsComplete,
  completeText,
  emptyOpenText,
  generatingPlan = false,
  onOpenDetails,
}: {
  plan: TrainingPlan
  planFocusName: string
  previewStages: PlanStage[]
  hiddenStageCount: number
  closedStages: PlanStage[]
  planMaterialsComplete: boolean
  completeText: string
  emptyOpenText: string
  generatingPlan?: boolean
  onOpenDetails: () => void
}) {
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-semibold text-primary">今日自动刷取 · 优先 {planFocusName}</span>
        <div className="flex shrink-0 items-center gap-2">
          <span className="tabular-nums text-tertiary">
            {generatingPlan ? '更新中…' : keepNumberWithUnit(`约 ${plan.totalSanity || 0} 理智`)}
          </span>
          <button type="button" onClick={onOpenDetails} className="font-medium brand-text hover:underline">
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
        <div className="mt-1.5 text-xs font-medium text-[var(--app-success-text)]">{completeText}</div>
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
        <div className="mt-1.5 text-xs text-tertiary">{emptyOpenText}</div>
      )}
    </div>
  )
}
