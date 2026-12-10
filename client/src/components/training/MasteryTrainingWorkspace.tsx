import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd'
import { AlertTriangle, ChevronDown, ChevronUp, GripVertical, GraduationCap, Package, Pause, Play, Plus, RotateCcw, RefreshCw, Search, Sparkles, Square, Trash2 } from '@/icons'
import { Card, Button, IconButton, Input, Select, Checkbox, Switch, EmptyState, Loading, CjkText, TruncatedText } from '../common'
import { ConfirmDialog, Modal } from '../common/Modal'
import { Skeleton } from '../common/BoneyardSkeleton'
import SmoothCollapse from '../common/SmoothCollapse'
import { formatDateTimeCompact, formatRemainingDuration } from '../../utils/format'
import { getApiErrorMessage } from '../../utils/errorMessage'
import { useMasteryStore } from '@/state'
import { getOperatorAvatarUrl } from '../../services/operatorQuotes'
import {
  addMasteryTargets, getMasteryCatalog, getMasteryOperator, getMasteryPreflight, getMasteryStatus,
  pauseMasteryCampaign, removeMasteryTarget, reorderMasteryTargets, resumeMasteryCampaign, retryMasteryTarget,
  startMasteryCampaign, stopMasteryCampaign, updateMasterySettings, updateMasteryTarget,
  clearSklandCredentials, getSklandSnapshot, getSklandStatus, loginSkland, saveSklandCredentials, syncSkland, getItemIconUrl,
} from '../../services/api'
import type { MasteryCandidate, MasteryItemPhase, MasteryOperatorDetail, MasteryPreflight, MasteryQueueItem, MasteryQueueStatus, SklandSnapshot, SklandStatus } from '../../types/components'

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
const RARITY_OPTIONS = [{ value: '', label: '全部稀有度' }, { value: '6', label: '6 星' }, { value: '5', label: '5 星' }, { value: '4', label: '4 星' }]
const STATUS_FILTER_OPTIONS = [{ value: 'eligible', label: '可专精' }, { value: 'owned', label: '已拥有' }, { value: 'all', label: '全部' }]
const PROBE_INTERVAL_OPTIONS = [{ value: '60', label: '每小时检查' }, { value: '120', label: '每 2 小时检查' }, { value: '360', label: '每 6 小时检查' }]
const BLOCKED_POLICY_OPTIONS = [{ value: 'skip', label: '跳过并继续' }, { value: 'pause', label: '暂停队列' }]
const CURRENT_LEVEL_OPTIONS = [0, 1, 2].map(l => ({ value: String(l), label: `当前 M${l}` }))
const CRED_INPUT_PROPS = {
  type: 'password' as const, autoComplete: 'new-password', autoCorrect: 'off', autoCapitalize: 'none', spellCheck: false,
  'data-1p-ignore': '', 'data-lpignore': 'true', 'data-form-type': 'other',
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

function MaterialPreview({ nodes }: { nodes: Array<{ id: string; name: string; iconId: string; have: number; needed: number; stillNeeded: number }> }) {
  if (!nodes.length) return <div className="text-xs text-tertiary">这一级没有材料数据</div>
  return (
    <div className="flex flex-wrap gap-1.5">
      {nodes.map(n => (
        <div key={n.id} className="flex min-h-8 items-center gap-1.5 rounded-lg px-2 py-1 surface-panel" title={`${n.name} ${n.have}/${n.needed}`}>
          <span className="relative flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded surface-soft text-tertiary">
            <Package size={11} aria-hidden="true" />
            <img src={getItemIconUrl(n.iconId)} alt="" width={20} height={20} className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />
          </span>
          <span className="max-w-28 truncate text-xs text-secondary">{n.name}</span>
          <span className={`text-xs font-semibold tabular-nums ${n.stillNeeded > 0 ? 'text-[var(--app-danger-text)]' : 'text-[var(--app-success-text)]'}`}>
            {n.stillNeeded > 0 ? `缺 ${n.stillNeeded}` : '齐'}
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
  const firstAvail = detail.skills.find(s => !queuedBySkill.has(s.index) && knownLevels.get(s.skillId) !== 3)
  const drafts: Record<number, SkillDraft> = {}
  for (const s of detail.skills) {
    const existing = queuedBySkill.get(s.index)
    drafts[s.index] = {
      selected: s.index === firstAvail?.index,
      currentLevel: Math.min(existing ? existing.confirmedLevel : (knownLevels.get(s.skillId) ?? 0), 2),
      targetLevel: 3,
    }
  }
  return drafts
}

function MasteryTargetModal({
  isOpen, candidate, detail, loading, submitting, error, queuedKeys, queuedItems, knownLevels, onClose, onSubmit,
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
  onClose: () => void
  onSubmit: (items: Array<{ operatorId: string; skillIndex: number; targetLevel: number; declaredLevel: number }>) => void
}) {
  const [draftState, setDraftState] = useState<{ detailId: string; drafts: Record<number, SkillDraft> } | null>(null)
  const queuedBySkill = new Map(queuedItems.map(i => [i.skillIndex, i]))
  const drafts = detail
    ? (draftState?.detailId === detail.id ? draftState.drafts : buildDrafts(detail, queuedItems, knownLevels))
    : {}
  const updateDraft = (skillIndex: number, next: SkillDraft) => {
    if (!detail) return
    setDraftState({ detailId: detail.id, drafts: { ...drafts, [skillIndex]: next } })
  }
  const isQueued = (idx: number) => detail ? queuedKeys.has(`${detail.id}:${idx}`) : false
  const selectedSkills = detail
    ? detail.skills.filter(s => drafts[s.index]?.selected && !isQueued(s.index) && knownLevels.get(s.skillId) !== 3)
    : []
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
            当前等级仅用于估算材料，实际专精等级以游戏内训练室为准。
          </p>

          <div className="space-y-2">
            {detail.skills.map(skill => {
              const draft = drafts[skill.index] || { selected: false, currentLevel: 0, targetLevel: 3 }
              const nextLevel = skill.levels.find(l => l.level === draft.currentLevel + 1) || null
              const targetOptions = [1, 2, 3].filter(l => l > draft.currentLevel).map(l => ({ value: String(l), label: `M${l}` }))
              const queuedItem = queuedBySkill.get(skill.index)
              const knownLevel = knownLevels.get(skill.skillId)
              const alreadyQueued = isQueued(skill.index)
              const maxed = knownLevel === 3
              const showControls = draft.selected && !alreadyQueued && !maxed
              return (
                <div key={skill.index} className={`rounded-2xl border border-[var(--app-border)] surface-soft px-3 py-2.5 ${alreadyQueued ? 'opacity-60' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <Checkbox
                      label={`技能 ${skill.index} · ${skill.name}`}
                      checked={draft.selected}
                      disabled={alreadyQueued || maxed}
                      className="min-w-0"
                      onChange={checked => updateDraft(skill.index, { ...draft, selected: checked })}
                    />
                    {queuedItem ? (
                      <span className={`shrink-0 text-xs ${queuedItem.phase === 'completed' ? 'inline-flex items-center rounded-full px-2 py-0.5 font-medium status-success' : 'text-tertiary'}`}>
                        {queuedItem.phase === 'completed' ? `已完成 M${queuedItem.confirmedLevel}` : `${PHASE_LABELS[queuedItem.phase]} · M${queuedItem.confirmedLevel}→M${queuedItem.targetLevel}`}
                      </span>
                    ) : knownLevel !== undefined ? (
                      <span className={`shrink-0 text-xs ${knownLevel > 0 ? 'inline-flex items-center rounded-full px-2 py-0.5 font-medium status-success' : 'text-tertiary'}`}>{knownLevel > 0 ? `已专精 M${knownLevel}` : '未专精'}</span>
                    ) : (
                      <span className="shrink-0 text-xs text-tertiary">未记录</span>
                    )}
                  </div>
                  <SmoothCollapse open={showControls}>
                    <div className="mt-2.5 space-y-2.5 border-t border-[var(--app-border)] pt-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <Select
                          aria-label={`技能 ${skill.index} 当前等级`}
                          value={String(draft.currentLevel)}
                          onChange={v => {
                            const currentLevel = Number(v)
                            updateDraft(skill.index, { ...draft, currentLevel, targetLevel: Math.max(currentLevel + 1, Math.min(draft.targetLevel, 3)) })
                          }}
                          options={CURRENT_LEVEL_OPTIONS}
                          className="w-full"
                        />
                        <Select
                          aria-label={`技能 ${skill.index} 目标等级`}
                          value={String(draft.targetLevel)}
                          onChange={v => updateDraft(skill.index, { ...draft, targetLevel: Number(v) })}
                          options={targetOptions}
                          className="w-full"
                          disabled={!draft.selected || alreadyQueued || maxed}
                        />
                      </div>
                      <div>
                        <div className="mb-1.5 text-xs text-tertiary">{nextLevel ? `M${draft.currentLevel} → M${nextLevel.level} 本级材料` : '当前等级已满'}</div>
                        <MaterialPreview nodes={nextLevel?.materialNodes || []} />
                      </div>
                    </div>
                  </SmoothCollapse>
                </div>
              )
            })}
          </div>

          <SmoothCollapse open={Boolean(error)}>
            {error && <div className="rounded-xl px-3.5 py-2.5 text-sm status-danger">{error}</div>}
          </SmoothCollapse>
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
  const [search, setSearch] = useState('')
  const [rarity, setRarity] = useState('')
  const [statusFilter, setStatusFilter] = useState<'eligible' | 'owned' | 'all'>('eligible')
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
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<MasteryQueueItem | null>(null)
  const [sklandOpen, setSklandOpen] = useState(false)
  const [sklandClearOpen, setSklandClearOpen] = useState(false)
  const [sklandStatus, setSklandStatus] = useState<SklandStatus | null>(null)
  const [sklandSnapshot, setSklandSnapshot] = useState<SklandSnapshot | null>(null)
  const [sklandCred, setSklandCred] = useState('')
  const [sklandToken, setSklandToken] = useState('')
  const [sklandUid, setSklandUid] = useState('')
  const [sklandAccount, setSklandAccount] = useState('')
  const [sklandPassword, setSklandPassword] = useState('')
  const [sklandPending, setSklandPending] = useState<string | null>(null)
  const [sklandError, setSklandError] = useState<string | null>(null)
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
      if (!res.success || !res.data) { setCatalogError(res.message || '可专精干员加载失败'); setCatalog([]); return }
      setCatalog(res.data.operators || [])
      setCatalogError(null)
    } catch (e) {
      if (reqId === catalogRequestRef.current) setCatalogError(getApiErrorMessage(e))
    } finally {
      if (reqId === catalogRequestRef.current) setCatalogLoading(false)
    }
  }, [search, rarity, statusFilter])

  const loadSkland = useCallback(async (withSnapshot: boolean) => {
    try {
      const res = await getSklandStatus()
      if (res.success && res.data) setSklandStatus(res.data)
      if (!withSnapshot) return
      const snap = await getSklandSnapshot()
      if (snap.success && snap.data) setSklandSnapshot(snap.data.available ? snap.data.snapshot : null)
    } catch { /* optional data source */ }
  }, [])

  const runSklandOp = async (key: string, fn: () => Promise<void>, onFinally?: () => void) => {
    setSklandPending(key)
    setSklandError(null)
    try { await fn() } catch (e) { setSklandError(getApiErrorMessage(e)) }
    finally { setSklandPending(null); onFinally?.() }
  }

  const syncSklandData = () => runSklandOp('sync', async () => {
    const res = await syncSkland()
    if (!res.success) { setSklandError(res.message || '森空岛同步失败'); return }
    setSklandStatus(res.data || null)
    await loadSkland(true)
  })

  const saveSkland = (withSync: boolean) => {
    if (!sklandCred.trim() || !sklandToken.trim()) { setSklandError('cred 和 token 都必须填写'); return }
    void runSklandOp(withSync ? 'save-sync' : 'save', async () => {
      const res = await saveSklandCredentials(sklandCred.trim(), sklandToken.trim(), sklandUid.trim() || undefined)
      if (!res.success) { setSklandError(res.message || '森空岛凭证保存失败'); return }
      setSklandStatus(res.data || null); setSklandCred(''); setSklandToken(''); setSklandUid('')
      if (withSync) {
        const s = await syncSkland()
        if (!s.success) { setSklandError(s.message || '森空岛同步失败'); return }
        setSklandStatus(s.data || null)
      }
      await loadSkland(true)
    })
  }

  const loginSklandAccount = () => {
    if (!sklandAccount.trim() || !sklandPassword) { setSklandError('手机号和密码都必须填写'); return }
    void runSklandOp('login', async () => {
      const res = await loginSkland(sklandAccount.trim(), sklandPassword, sklandUid.trim() || undefined)
      if (!res.success) { setSklandError(res.message || '森空岛登录失败'); return }
      setSklandStatus(res.data || null); setSklandAccount(''); setSklandPassword('')
      const s = await syncSkland()
      if (!s.success) { setSklandError(s.message || '登录成功，但同步失败'); return }
      setSklandStatus(s.data || null)
      await loadSkland(true)
    })
  }

  const clearSkland = () => runSklandOp('clear', async () => {
    const res = await clearSklandCredentials()
    if (!res.success) { setSklandError(res.message || '森空岛凭证清除失败'); return }
    setSklandStatus({ configured: false, characterCount: 0 })
    setSklandSnapshot(null)
  }, () => setSklandClearOpen(false))

  useEffect(() => { void loadSkland(true) }, [loadSkland])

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

  const campaignStatus = pollStatus
  const canResume = campaignStatus === 'paused' || campaignStatus === 'blocked' || campaignStatus === 'interrupted'
  const canStart = Boolean(status && queueItems.some(i => i.enabled && i.phase !== 'completed' && i.phase !== 'skipped'))
  const startBlocked = Boolean(preflightError) || (preflight !== null && !preflight.supported)
  const startBlockedReason = preflightError || (preflight !== null && !preflight.supported ? (preflight.runtime?.reason || preflight.masteryData?.error || '专精运行前检查未通过') : null)
  const attentionCount = queueItems.filter(i => i.phase === 'blocked' || i.phase === 'failed' || i.phase === 'interrupted').length
  const waitingCount = queueItems.filter(i => i.enabled && i.phase === 'queued').length
  const runningCount = queueItems.filter(i => i.phase === 'starting' || i.phase === 'running' || i.phase === 'verifying').length

  return (
    <>
      <div className="mastery-workspace-grid grid grid-cols-1 items-start gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1fr)_minmax(17.5rem,21rem)] xl:grid-cols-[minmax(0,1fr)_minmax(21rem,25rem)]">
        <section className="mastery-operator-column flex min-w-0 flex-col gap-[var(--app-space-section)]" aria-labelledby="mastery-operator-title">
          <div className="mastery-operator-header flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2 id="mastery-operator-title" className="text-base font-semibold text-primary"><CjkText>添加专精目标</CjkText></h2>
              <p className="text-xs text-secondary">选择已精二干员，设置技能和专精等级</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => { setSklandOpen(true); setSklandError(null); void loadSkland(true) }} icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}>森空岛</Button>
              <div className="min-w-[6.5rem] rounded-full px-3 py-1 text-center text-xs font-medium tabular-nums text-tertiary surface-soft">
                {catalogLoading ? '读取中' : `${catalog.length} 名可专精`}
              </div>
            </div>
          </div>

          <div ref={catalogTopRef} className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_8.5rem_7.5rem]">
            <Input type="text" aria-label="搜索干员名称" placeholder="搜索干员" value={search} onChange={v => { setSearch(v); setVisibleCount(48) }} icon={<Search size={17} strokeWidth={1.9} aria-hidden="true" />} className="col-span-2 min-w-0 sm:col-span-1" />
            <Select aria-label="稀有度" value={rarity} onChange={v => { setRarity(v); setVisibleCount(48) }} options={RARITY_OPTIONS} />
            <Select aria-label="干员范围" value={statusFilter} onChange={v => { setStatusFilter(v as 'eligible' | 'owned' | 'all'); setVisibleCount(48) }} options={STATUS_FILTER_OPTIONS} />
          </div>

          <div className="mastery-catalog-scroll app-single-screen-scroll app-scroll-stable">
            {catalogLoading && !catalog.length && <span className="sr-only">正在读取可专精干员...</span>}
            <Skeleton
              name="mastery-catalog"
              loading={catalogLoading && !catalog.length}
              fixture={(
                <div className="grid grid-cols-3 gap-2.5 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                  {Array.from({ length: 9 }, (_, idx) => (
                    <div key={idx} className="flex min-h-36 flex-col items-center rounded-2xl p-2.5 text-center surface-panel sm:min-h-44 sm:p-3">
                      <span className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl surface-soft sm:h-16 sm:w-16 sm:rounded-2xl" />
                      <span className="mt-2 w-full truncate text-[13px] font-semibold text-primary sm:mt-3 sm:text-sm">干员名称</span>
                      <span className="mt-0.5 text-[11px] tabular-nums text-tertiary sm:mt-1 sm:text-xs">医疗 · 6★</span>
                      <span className="mt-1.5 max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums brand-chip sm:mt-2 sm:px-2 sm:text-xs">精二 · 3 技能</span>
                    </div>
                  ))}
                </div>
              )}
            >
              {catalogLoading && !catalog.length ? null : catalogError && !catalog.length ? (
                <div className="rounded-xl px-4 py-4 text-sm status-danger">
                  <div className="flex items-center gap-2"><AlertTriangle size={16} aria-hidden="true" />{catalogError}</div>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={() => void loadCatalog()}>重新加载</Button>
                </div>
              ) : !catalog.length ? (
                <EmptyState
                  compact
                  icon={<GraduationCap size={21} strokeWidth={1.8} />}
                  title="没有找到可专精干员"
                  description={statusFilter === 'eligible' ? '专精需要精二，可先查看全部干员确认进度' : '当前搜索或筛选没有结果'}
                  action={(
                    <Button variant="secondary" size="sm" onClick={() => { setSearch(''); setRarity(''); setStatusFilter('all'); setVisibleCount(48) }}>
                      {search || rarity || statusFilter !== 'eligible' ? '清除筛选' : '查看全部干员'}
                    </Button>
                  )}
                />
              ) : (
                <div className={`grid grid-cols-3 gap-2.5 transition-opacity sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 ${catalogLoading ? 'opacity-60' : ''}`}>
                  {catalog.slice(0, visibleCount).map(c => {
                    const items = queuedByOperator.get(c.id) || []
                    const snap = knownMastery.get(c.id)
                    const snapVals = snap ? [...snap.values()] : []
                    const disabledLabel = DISABLED_REASON_LABELS[c.disabledReason || ''] || '不可专精'
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`group flex min-h-36 flex-col items-center rounded-2xl p-2.5 text-center transition-colors sm:min-h-44 sm:p-3 ${c.eligible ? 'surface-panel hover:bg-[var(--app-surface-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]' : 'surface-soft opacity-70'}`}
                        onClick={() => void openCandidate(c)}
                        disabled={!c.eligible}
                        aria-label={`${c.name}${c.eligible ? '，添加专精目标' : `，${disabledLabel}`}`}
                      >
                        <span className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl surface-soft sm:h-16 sm:w-16 sm:rounded-2xl">
                          <GraduationCap size={22} className="text-tertiary" aria-hidden="true" />
                          <img src={getOperatorAvatarUrl(c.id)} alt="" width={64} height={64} decoding="async" className="absolute inset-0 h-full w-full object-cover" loading="lazy" onError={e => { e.currentTarget.style.display = 'none' }} />
                        </span>
                        <span className="mt-2 w-full truncate text-[13px] font-semibold text-primary sm:mt-3 sm:text-sm">{c.name}</span>
                        <span className="mt-0.5 text-[11px] tabular-nums text-tertiary sm:mt-1 sm:text-xs">{c.profession} · {c.rarity}★</span>
                        <span className={`mt-1.5 max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums sm:mt-2 sm:px-2 sm:text-xs ${c.eligible ? 'brand-chip' : 'surface-panel text-tertiary'}`}>
                          {c.eligible ? (items.length ? `队列 ${items.length} · ${c.skillCount} 技能` : `精二 · ${c.skillCount} 技能`) : disabledLabel}
                        </span>
                        {snap && snap.size > 0 && (
                          <span className="mt-1 w-full truncate text-[11px] tabular-nums text-tertiary sm:text-xs">专精 {snapVals.filter(l => l > 0).length}/{snap.size} · 最高 M{Math.max(...snapVals)}</span>
                        )}
                        {items.length > 0 && (
                          <span className="mt-1.5 flex w-full flex-wrap justify-center gap-1 sm:mt-2">
                            {items.map(item => (
                              <span key={item.id} className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums sm:text-xs ${item.phase === 'completed' ? 'status-success' : 'surface-soft text-secondary'}`} title={`技能 ${item.skillIndex} · ${item.skillName}`}>
                                {item.phase === 'completed' ? `技能 ${item.skillIndex} · M${item.confirmedLevel}` : `技能 ${item.skillIndex} · M${item.confirmedLevel}→M${item.targetLevel}`}
                              </span>
                            ))}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </Skeleton>
            {catalog.length > visibleCount && (
              <div className="flex flex-col items-center gap-2 py-3">
                <Button variant="secondary" size="md" className="min-w-36" onClick={() => setVisibleCount(n => n + 48)}>继续显示 {Math.min(48, catalog.length - visibleCount)} 个</Button>
                <div className="text-xs tabular-nums text-tertiary">已显示 {visibleCount} / {catalog.length}</div>
              </div>
            )}
          </div>
        </section>

        <aside className="mastery-queue-column min-w-0">
          <Card smoothCorners padding="none" className="mastery-queue-card">
            <div className="flex items-center justify-between border-b border-[var(--app-border)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="brand-text" aria-hidden="true" />
                <h2 className="text-sm font-bold text-primary"><CjkText>自动专精</CjkText></h2>
              </div>
              <span className={`min-w-[4.5rem] rounded-full px-2.5 py-1 text-center text-xs font-semibold ${campaignStatus === 'running' ? 'status-info' : campaignStatus === 'blocked' ? 'status-warning' : campaignStatus === 'completed' ? 'status-success' : 'surface-soft text-secondary'}`}>
                {CAMPAIGN_LABELS[campaignStatus] || '空闲'}
              </span>
            </div>

            <SmoothCollapse open={startBlocked || preflightLoading} className="shrink-0">
              {startBlocked ? (
                <div className="border-b border-[var(--app-border)] px-4 py-3 text-xs leading-5 status-warning">{startBlockedReason}</div>
              ) : preflightLoading ? (
                <div className="border-b border-[var(--app-border)] px-4 py-3 text-xs leading-5 text-tertiary">正在检查运行环境...</div>
              ) : null}
            </SmoothCollapse>

            {statusLoading ? (
              <div className="flex min-h-[18rem] flex-1 items-center justify-center px-4 py-8"><Loading text="正在读取专精队列..." /></div>
            ) : statusError ? (
              <div className="px-4 py-4 text-sm status-danger">
                <div className="flex items-center gap-2"><AlertTriangle size={16} aria-hidden="true" />{statusError}</div>
                <Button variant="secondary" size="sm" className="mt-3" onClick={() => void loadStatus()}>重新加载</Button>
              </div>
            ) : (
              <div className="mastery-queue-body divide-y divide-[var(--app-border)]">
                <div className="shrink-0 px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-tertiary">
                    <span>等待 {waitingCount} · 执行 {runningCount} · 训练 {status?.counts.training || 0} · 需处理 {attentionCount} · 完成 {status?.counts.completed || 0}</span>
                    <span className="flex items-center gap-2">
                      {status?.scheduler?.lastTickAt && <span>检查 {formatDateTimeCompact(status.scheduler.lastTickAt)}</span>}
                      {status?.scheduler?.lastTickError && <span className="status-warning" title={status.scheduler.lastTickError}>上次检查失败</span>}
                    </span>
                  </div>
                </div>

                {!queueItems.length ? (
                  <div className="mastery-queue-list flex items-center justify-center px-4 py-6">
                    <EmptyState
                      compact
                      icon={<GraduationCap size={21} strokeWidth={1.8} />}
                      title="还没有专精目标"
                      description="从左侧选择干员，设置技能和目标等级后加入队列"
                      action={<Button variant="secondary" size="sm" onClick={() => catalogTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>去选择干员</Button>}
                    />
                  </div>
                ) : (
                  <div className="mastery-queue-list app-single-screen-scroll app-scroll-stable max-h-[50vh] overflow-y-auto">
                    <DragDropContext onDragEnd={handleQueueDragEnd}>
                      <Droppable droppableId="mastery-queue">
                        {provided => (
                          <div ref={provided.innerRef} {...provided.droppableProps}>
                            {queueItems.map((item, index) => {
                              const isActive = status?.activeItem?.id === item.id
                              const stepBusy = ['starting', 'running', 'verifying'].includes(item.phase)
                              const moveLocked = stepBusy || item.phase === 'training'
                              const canRetry = (item.phase === 'blocked' || item.phase === 'failed' || item.phase === 'interrupted') && item.blocked?.retryable !== false
                              const label = `${item.operatorName} · ${item.skillName}`
                              return (
                                <Draggable key={item.id} draggableId={item.id} index={index} isDragDisabled={moveLocked || actionPending !== null}>
                                  {(dragProvided, snap) => (
                                    <div ref={dragProvided.innerRef} {...dragProvided.draggableProps} className={`px-4 py-3 ${isActive ? 'bg-[var(--app-surface-muted)]' : ''}${snap.isDragging ? ' shadow-lg' : ''}`}>
                                      <div className="flex items-start gap-4">
                                        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tabular-nums ${isActive ? 'brand-chip' : 'surface-soft text-secondary'}`}>{index + 1}</div>
                                        <div className="min-w-0 flex-1">
                                          <div className="flex flex-wrap items-center gap-2">
                                            <TruncatedText as="span" className="min-w-0 text-sm font-bold text-primary" tooltip={label} triggerClassName="min-w-0">{label}</TruncatedText>
                                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${phaseTone(item.phase)}`}>{PHASE_LABELS[item.phase]}</span>
                                            {!item.enabled && <span className="rounded-full px-2 py-0.5 text-xs font-semibold surface-soft text-tertiary">已暂停</span>}
                                          </div>
                                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-tertiary">
                                            <span className="font-semibold text-secondary">{itemProgress(item)}</span>
                                            {item.startedLevel && <span>已开始 M{item.startedLevel}</span>}
                                            {item.nextProbeAt && item.phase === 'training' && <span>下次检查 {formatDateTimeCompact(item.nextProbeAt)}</span>}
                                          </div>
                                          {item.blocked?.message && <div className="mt-2 text-xs leading-5 status-warning">{item.blocked.message}</div>}
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1">
                                          <span
                                            {...dragProvided.dragHandleProps}
                                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-tertiary transition-colors hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] ${moveLocked || actionPending !== null ? 'cursor-not-allowed opacity-40' : 'cursor-grab active:cursor-grabbing'}`}
                                            title="拖动排序" aria-label={`拖动排序 ${label}`} aria-disabled={moveLocked || actionPending !== null}
                                          >
                                            <GripVertical size={15} strokeWidth={2} aria-hidden="true" />
                                          </span>
                                          <IconButton icon={<ChevronUp size={15} strokeWidth={2} />} variant="ghost" size="sm" title="上移" aria-label={`上移 ${label}`} onClick={() => void moveItem(item, -1)} disabled={index === 0 || actionPending !== null || moveLocked} />
                                          <IconButton icon={<ChevronDown size={15} strokeWidth={2} />} variant="ghost" size="sm" title="下移" aria-label={`下移 ${label}`} onClick={() => void moveItem(item, 1)} disabled={index === queueItems.length - 1 || actionPending !== null || moveLocked} />
                                          <IconButton icon={item.enabled ? <Pause size={15} strokeWidth={1.9} /> : <Play size={15} strokeWidth={1.9} />} variant="ghost" size="sm" title={item.enabled ? '暂停该目标' : '重新启用'} aria-label={`${item.enabled ? '暂停' : '重新启用'} ${label}`} onClick={() => void runAction(`toggle:${item.id}`, () => updateMasteryTarget(item.id, { enabled: !item.enabled }))} disabled={actionPending !== null || stepBusy} />
                                          {canRetry ? (
                                            <IconButton icon={<RotateCcw size={15} strokeWidth={1.9} />} variant="ghost" size="sm" title={item.phase === 'interrupted' ? '继续该目标' : '重试'} aria-label={`${item.phase === 'interrupted' ? '继续' : '重试'} ${label}`} onClick={() => void runAction(`retry:${item.id}`, () => retryMasteryTarget(item.id))} disabled={actionPending !== null} />
                                          ) : (
                                            <span className="app-glass-icon-button-sm inline-block shrink-0" aria-hidden="true" />
                                          )}
                                          <IconButton icon={<Trash2 size={15} strokeWidth={1.9} />} variant="ghost" size="sm" title="移除" aria-label={`移除 ${label}`} onClick={() => setRemoveTarget(item)} disabled={actionPending !== null || stepBusy} />
                                        </div>
                                      </div>
                                    </div>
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
                    <div className="flex min-h-9 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-primary">运行前启动游戏</div>
                        <p className="text-[11px] text-tertiary">游戏未运行时自动拉起</p>
                      </div>
                      <Switch compact checked={status?.campaign.settings.autoStartGame !== false} onChange={v => void runAction('settings:start-game', () => updateMasterySettings({ autoStartGame: v }))} label="运行前启动游戏" />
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
                  </div>
                </div>

                <div className="shrink-0 px-4 py-2.5">
                  <SmoothCollapse open={Boolean(actionError)}>
                    {actionError && <div className="mb-3 rounded-xl px-3 py-2 text-xs status-danger">{actionError}</div>}
                  </SmoothCollapse>
                  <div className="flex flex-wrap gap-2">
                    {campaignStatus === 'running' ? (
                      <>
                        <Button variant="secondary" size="md" onClick={() => void runAction('pause', pauseMasteryCampaign)} loading={actionPending === 'pause'} loadingText="暂停中" icon={<Pause size={15} strokeWidth={1.9} aria-hidden="true" />} disabled={actionPending !== null}>暂停</Button>
                        <Button variant="danger" size="md" onClick={() => setStopConfirmOpen(true)} loading={actionPending === 'stop'} loadingText="停止中" icon={<Square size={15} strokeWidth={1.9} aria-hidden="true" />} disabled={actionPending !== null}>停止</Button>
                      </>
                    ) : (
                      <Button variant="primary" size="md" onClick={() => void runAction('start', canResume ? resumeMasteryCampaign : () => startMasteryCampaign())} loading={actionPending === 'start'} loadingText="启动中" icon={<Play size={15} strokeWidth={1.9} aria-hidden="true" />} disabled={actionPending !== null || !canStart || startBlocked || preflightLoading}>
                        {canResume ? '继续执行' : '开始专精队列'}
                      </Button>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-5 text-tertiary">
                    自动执行只负责发起训练和逐级复核；材料不足、训练室被占用或前置不满足时会阻塞。队列在服务端继续执行，关闭页面不影响已开始的训练。
                  </p>
                </div>
              </div>
            )}
          </Card>
        </aside>
      </div>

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
        onClose={closeCandidate}
        onSubmit={items => void submitTargets(items)}
      />

      <ConfirmDialog
        isOpen={stopConfirmOpen}
        onClose={() => setStopConfirmOpen(false)}
        onConfirm={async () => { await runAction('stop', stopMasteryCampaign); setStopConfirmOpen(false) }}
        title="停止专精队列"
        message="停止后不会取消已经在游戏内开始的训练，材料也不会返还；下次继续时会先复核当前等级。"
        confirmText="停止自动执行"
        variant="danger"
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

      <Modal isOpen={sklandOpen} onClose={() => { if (!sklandPending) setSklandOpen(false) }} title="森空岛数据" size="md">
        <div className="space-y-4">
          <p className="rounded-xl px-3 py-2 text-xs leading-5 text-tertiary surface-soft">
            支持森空岛账号密码登录（使用数美设备标识），也支持粘贴已有 cred/token。凭证只保存在本机加密文件，密码会加密保存，凭证过期时自动续期。可从明日方舟工具箱的森空岛设置复制 cred 与 token；同步后干员的专精等级会直接显示在候选卡和技能列表里。
          </p>

          {sklandStatus?.configured ? (
            <div className="rounded-xl border border-[var(--app-border)] p-3">
              <div className="text-sm font-medium text-primary">{sklandStatus.nickname || '森空岛账号'} · {sklandStatus.uid || '未绑定'}</div>
              <div className="mt-1 text-xs text-tertiary">
                {sklandStatus.channel || '未知区服'} · 上次同步 {formatDateTimeCompact(sklandStatus.lastSyncedAt || null)} · {sklandStatus.characterCount} 名干员{sklandStatus.autoRefresh ? ' · 自动续期已开启' : ''}
              </div>
              {sklandStatus.training && (
                <div className="mt-1 text-xs text-secondary">
                  训练室：{sklandStatus.training.traineeName || sklandStatus.training.traineeId || '未知'} · {formatRemainingDuration(sklandStatus.training.remainSecs)}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl px-3 py-2 text-xs leading-5 text-tertiary surface-soft">
              还没有配置凭证。保存后会先校验绑定角色，再拉取养成和训练室数据。
            </div>
          )}

          <form className="space-y-2 rounded-xl border border-[var(--app-border)] p-3" onSubmit={e => { e.preventDefault(); if (sklandPending === null) loginSklandAccount() }}>
            <div className="text-sm font-medium text-primary">账号密码登录</div>
            <p className="text-xs leading-5 text-tertiary">使用森空岛手机号和密码；登录时会向数美请求设备标识，密码会加密保存，凭证过期时自动重新登录。</p>
            <Input label="手机号" name="skland-account" type="text" autoComplete="username" value={sklandAccount} onChange={setSklandAccount} placeholder="森空岛账号手机号" disabled={sklandPending !== null} />
            <Input label="密码" name="skland-password" type="password" autoComplete="current-password" value={sklandPassword} onChange={setSklandPassword} placeholder="森空岛密码" disabled={sklandPending !== null} />
            <Button type="submit" variant="primary" size="sm" loading={sklandPending === 'login'} loadingText="登录中" disabled={sklandPending !== null}>登录并同步</Button>
          </form>

          <form className="space-y-2" autoComplete="off" onSubmit={e => { e.preventDefault(); if (sklandPending === null) saveSkland(true) }}>
            <div className="text-xs font-medium text-tertiary">或使用已有凭证</div>
            <Input label="Cred" name="skland-cred" {...CRED_INPUT_PROPS} value={sklandCred} onChange={setSklandCred} placeholder="森空岛 cred（32 位）" disabled={sklandPending !== null} />
            <Input label="Token" name="skland-token" {...CRED_INPUT_PROPS} value={sklandToken} onChange={setSklandToken} placeholder="森空岛登录 token" disabled={sklandPending !== null} />
            <Input label="角色 UID（可选）" name="skland-uid" type="text" autoComplete="off" value={sklandUid} onChange={setSklandUid} placeholder="多角色绑定时指定，留空使用第一个" disabled={sklandPending !== null} />
          </form>

          <SmoothCollapse open={Boolean(sklandError)}>
            {sklandError && <div className="rounded-xl px-3 py-2 text-xs status-danger">{sklandError}</div>}
          </SmoothCollapse>

          <div className="flex flex-wrap gap-2 border-t border-[var(--app-border)] pt-3">
            <Button variant="primary" size="sm" onClick={() => saveSkland(true)} loading={sklandPending === 'save-sync'} loadingText="同步中" disabled={sklandPending !== null} icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}>保存并同步</Button>
            <Button variant="secondary" size="sm" onClick={() => saveSkland(false)} loading={sklandPending === 'save'} loadingText="保存中" disabled={sklandPending !== null}>仅保存</Button>
            {sklandStatus?.configured && (
              <>
                <Button variant="secondary" size="sm" onClick={() => void syncSklandData()} loading={sklandPending === 'sync'} loadingText="同步中" disabled={sklandPending !== null}>同步数据</Button>
                <Button variant="danger" size="sm" onClick={() => setSklandClearOpen(true)} disabled={sklandPending !== null}>清除凭证</Button>
              </>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={sklandClearOpen}
        onClose={() => setSklandClearOpen(false)}
        onConfirm={() => void clearSkland()}
        title="清除森空岛凭证"
        message="将删除本机保存的 cred/token 和上次同步的专精快照，已加入的专精队列不受影响。"
        confirmText="清除凭证"
        variant="danger"
      />
    </>
  )
}
