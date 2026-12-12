import { getErrorMessage } from '@/utils/errorMessage'
import '../styles/pages/automation.css'
import { useImperativeHandle, useLayoutEffect, useState, useEffect, useEffectEvent, useRef, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { generateTrainingPlan, maaApi, type TaskConfig } from '../services/api'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Activity, AlertTriangle, Cable, Check, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, CircleMinus, CirclePlus, ClipboardList, Clock3, GraduationCap, GripVertical, Info, ListPlus, LoaderCircle, Minus, Pin, Play, Plus, SlidersHorizontal, Square, StarFilled, Trash2 } from '@/icons'
import Icons from './Icons'
import NotificationSettings from './NotificationSettings'
import { EmptyState, PageHeader, Button, IconButton, Input, SmoothPanel, Switch, CjkText, TruncatedText, Select } from './common'
import { Modal } from './common/Modal'
import { Skeleton } from './common/BoneyardSkeleton'
import { CheckboxField, GlassSelectWithFill } from '@/components/common/fields'
import { GlassDateReel } from '@/components/glass'
import {
  SpringCard,
  SpringLayoutGroup,
  SpringPanelTransition,
  SpringPresence,
  SpringReflow,
  useBreakpointReflowKey,
  useSpringTransition,
  useWindowResizing,
} from '@/components/motion'
import { createConfigSyncGate } from '../utils/configSync'
import { formatClockDuration } from '../utils/format'
import { keepNumberWithUnit } from '../utils/typography'
import { useStatusStore, useRunStore } from '@/state'
import type { RunTaskResult } from '../types/run'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import type { AutomationAvailableTask, TaskFlowItem, TaskParamValue, ConnectionTestStatus, StageConfig } from '@/types/components'
import { formatExecutionActionSummary } from '../utils/executionSummary'
import { waitForTaskIdle } from '../utils/taskStatus'
import { useAutomationAvailability } from '../hooks/useBackendStatusMonitor'
import { DEFAULT_SCHEDULE_ENTRIES, activeScheduleTimes, normalizeScheduleEntries, readScheduleEntries, type ScheduleTimeEntry } from '../utils/automationSchedule'

const STOP_CONFIRMATION_TIMEOUT_MS = 15_000
const STOP_CONFIRMATION_MAX_ATTEMPTS = 2
const RECOVERY_STATUS_POLL_MS = 1000
const RECOVERY_STATUS_TIMEOUT_MS = 30 * 60 * 1000
const POINTER_SORT_ACTIVATION_PX = 10
const AUTOMATION_CONFIG_SYNC_PENDING_KEY = 'automationConfigSyncPending'
const configSync = createConfigSyncGate()
const commaSeparatedArrayKeys = new Set(['buy_first', 'blacklist', 'first_tags', 'preserve_tags', 'fiammetta_targets'])

type RecoveryWaitResult = 'completed' | 'timeout' | 'cancelled'
interface PointerSortSession {
  pointerId: number; startX: number; startY: number; itemId: string; originalFlow: TaskFlowItem[]
  activated: boolean; changed: boolean; offsetX: number; offsetY: number; width: number; height: number; cleanup: (() => void) | null
}
interface AutomationDragGhostHandle { setPosition: (x: number, y: number) => void }
interface DeletedTaskSnapshot { task: TaskFlowItem; index: number }
interface AutomationExecutionSummary {
  successCount: number; failedCount: number; skippedCount: number; durationMs: number
  summaries: Array<{ task: string; stage?: string; times?: string; drops?: string; duration?: string }>
  reports: Array<{ provider: 'penguin' | 'yituliu'; stage?: string; status: 'success' | 'failed'; message: string }>
  actions: Array<{
    task: string; action: 'startup' | 'closedown' | 'depot' | 'award' | 'recruit' | 'infrast' | 'mall' | 'fight'
    status: 'success' | 'skipped' | 'failed'; message: string
    startedCount?: number; collectedCount?: number; expeditedCount?: number; refreshCount?: number; highestLevel?: number
    detectedTags?: string[]; finalTags?: string[]; preservedTags?: string[]; configuredFacilities?: string[]; observedFacilities?: string[]
    rewardCollected?: boolean; rotationApplied?: boolean; droneUsed?: boolean; cluesReceived?: number; cluesSent?: number
    clueExchange?: boolean; trainingContinued?: boolean; trainingCompleted?: boolean; trainingProcessing?: boolean
    visitedCount?: number; creditCollected?: boolean; purchasedCount?: number; noMoney?: boolean; visitLimited?: boolean
    noFriends?: boolean; stage?: string; times?: number; dropCount?: number; drops?: string; medicine?: number; stone?: number
    duration?: string; sanityDepleted?: boolean
  }>
  errors: Array<string | { task: string; error: string }>
  warnings: string[]
}
type SavedTaskFlowItem = Omit<TaskFlowItem, 'icon' | 'paramFields'>
interface SavedAutomationSchedule { enabled?: boolean; times?: unknown; entries?: unknown }
interface SavedAutomationConfig { taskFlow?: SavedTaskFlowItem[]; schedule?: SavedAutomationSchedule }

const toTextInputValue = (v: TaskParamValue): string | number => (typeof v === 'string' || typeof v === 'number' ? v : '') || ''
const toNumberArray = (v: TaskParamValue): number[] => Array.isArray(v) ? v.filter((e): e is number => typeof e === 'number') : []
const toStringArray = (v: TaskParamValue): string[] => Array.isArray(v) ? v.filter((e): e is string => typeof e === 'string') : []
const getCommandId = (t: { id: string; commandId?: string }) => t.commandId || String(t.id || '').split('-')[0]

// eslint-disable-next-line react-refresh/only-export-components
export const moveTaskFlowItem = (flow: TaskFlowItem[], from: number, to: number) => {
  if (from === to || from < 0 || to < 0 || from >= flow.length || to >= flow.length) return flow
  const next = [...flow]
  const [moved] = next.splice(from, 1)
  if (!moved) return flow
  next.splice(to, 0, moved)
  return next
}

// eslint-disable-next-line react-refresh/only-export-components
export const hasPointerSortActivated = (sx: number, sy: number, cx: number, cy: number) => Math.hypot(cx - sx, cy - sy) >= POINTER_SORT_ACTIVATION_PX

// eslint-disable-next-line react-refresh/only-export-components
export const getPointerSortTargetIndex = (flow: TaskFlowItem[], itemId: string, clientY: number, getMid: (id: string) => number | null) => {
  if (!flow.some(t => t.id === itemId)) return -1
  const rest = flow.filter(t => t.id !== itemId)
  for (let i = 0; i < rest.length; i += 1) {
    const mid = rest[i] ? getMid(rest[i]!.id) : null
    if (mid !== null && clientY < mid) return i
  }
  return rest.length
}

// eslint-disable-next-line react-refresh/only-export-components
export const placeClosedownLast = <T extends { id: string; commandId?: string },>(tasks: T[]) => [
  ...tasks.filter(t => t.commandId !== 'closedown' && !t.id.startsWith('closedown-')),
  ...tasks.filter(t => t.commandId === 'closedown' || t.id.startsWith('closedown-')),
]

const parseDropTargetEntries = (value: unknown): string[] | null => {
  if (value === undefined || value === null || value === '') return []
  const raw = typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}=${v}`)
    : String(value).split(',').map(e => e.trim()).filter(Boolean)
  const out: string[] = []
  for (const e of raw) {
    const m = e.match(/^([A-Za-z0-9_-]+)\s*=\s*(\d+)$/)
    if (!m || Number(m[2]) <= 0) return null
    out.push(`${m[1]}=${Number(m[2])}`)
  }
  return out
}

// eslint-disable-next-line react-refresh/only-export-components
export const buildDynamicFightCommand = (task: TaskFlowItem) => {
  const commandId = getCommandId(task)
  if (commandId !== 'fight') return null
  const p = task.params
  const expireDays = Number(p?.medicineExpireDays ?? 0)
  const server = String(p?.server || '').trim()
  const series = Number(p?.series ?? 1)
  const rawStages = Array.isArray(p?.stages) ? p.stages : [{ stage: p?.stage || '', times: p?.times || '' }]
  const stages = rawStages
    .map(s => typeof s === 'string' ? { stage: s, times: '' } : s)
    .filter(s => s.stage?.trim())
    .map(s => ({ stage: s.stage.trim(), times: s.times === undefined || s.times === '' ? '' : String(s.times).trim() }))

  if (!(stages.length > 1 || expireDays > 0 || Boolean(server) || (Number.isFinite(series) && series > 6))) return null
  if (!stages.length) throw new Error('请至少选择一个关卡')
  const dropTargets = parseDropTargetEntries(p?.drops)
  if (dropTargets === null) throw new Error('掉落目标格式应为物品 ID=数量，多个目标用逗号分隔')
  const drops = dropTargets.length ? Object.fromEntries(dropTargets.map(e => { const [k, v] = e.split('='); return [k, Number(v)] })) : null

  const common: Record<string, unknown> = {}
  const setNum = (k: string, v: unknown) => { if (v !== undefined && v !== '' && v !== null) common[k] = Number(v) }
  setNum('medicine', p?.medicine)
  if (expireDays > 0) common.medicine_expire_days = expireDays
  else setNum('expiring_medicine', p?.expiringMedicine)
  setNum('stone', p?.stone)
  setNum('series', p?.series)
  if (drops) common.drops = drops
  if (server) common.server = server
  if (typeof p?.DrGrandet === 'boolean') common.DrGrandet = p.DrGrandet
  if (typeof p?.report_to_penguin === 'boolean') common.report_to_penguin = p.report_to_penguin
  if (typeof p?.penguin_id === 'string' && p.penguin_id.trim()) common.penguin_id = p.penguin_id.trim()
  if (typeof p?.report_to_yituliu === 'boolean') common.report_to_yituliu = p.report_to_yituliu
  if (typeof p?.yituliu_id === 'string' && p.yituliu_id.trim()) common.yituliu_id = p.yituliu_id.trim()

  const tasks = stages.map(({ stage, times }) => ({ name: `${task.name} (${stage})`, type: 'Fight', params: { ...common, stage, ...(times ? { times: Number(times) } : {}) } }))
  return { command: 'run', params: commandId, taskConfig: JSON.stringify({ name: task.name, type: 'Fight', tasks }) }
}

const buildCommand = (task: TaskFlowItem): { command: string; params: string; taskConfig?: string } => {
  if (task.taskType) {
    const tc: TaskConfig = { name: task.name, type: task.taskType, params: {} }
    for (const [k, v] of Object.entries(task.params || {})) {
      if (v === undefined || v === '' || v === null) continue
      if (k === 'calculationOnly') {
        if (v === true && task.taskType === 'Recruit') { tc.params.times = 0; tc.params.confirm = []; tc.params.set_time = false }
        continue
      }
      if (typeof v === 'boolean' || typeof v === 'number') tc.params[k] = v
      else if (Array.isArray(v)) { if (v.length) tc.params[k] = v }
      else if (typeof v === 'string' && v.trim().startsWith('[') && v.trim().endsWith(']')) tc.params[k] = v.trim()
      else if (typeof v === 'string' && (commaSeparatedArrayKeys.has(k) || (v.includes(',') && !v.includes('[')))) tc.params[k] = v.split(',').map(s => s.trim()).filter(Boolean)
      else if (typeof v === 'string' && !isNaN(Number(v)) && v.trim() !== '') tc.params[k] = Number(v)
      else if (v) tc.params[k] = v
    }
    return { command: 'run', params: task.commandId || task.id, taskConfig: JSON.stringify(tc) }
  }

  const commandId = getCommandId(task)
  if (commandId === 'startup' && task.params?.startGameEnabled === false) {
    const tc: Record<string, unknown> = { name: task.name, type: 'StartUp', params: { start_game_enabled: false } }
    if (String(task.params?.clientType || '').trim()) tc.client_type = String(task.params.clientType).trim()
    if (task.params?.accountName?.trim()) (tc.params as Record<string, unknown>).account_name = task.params.accountName.trim()
    return { command: 'run', params: 'startup', taskConfig: JSON.stringify(tc) }
  }

  const dyn = buildDynamicFightCommand(task)
  if (dyn) return dyn
  let params = ''
  const extra: string[] = []
  if (commandId === 'startup' || commandId === 'closedown') {
    params = task.params?.clientType || 'Official'
    if (commandId === 'startup' && task.params?.accountName?.trim()) extra.push(`--account-name ${task.params.accountName.trim()}`)
  } else if (commandId === 'fight') {
    const p = task.params
    const stages = p?.stages || [{ stage: p?.stage || '', times: p?.times || '' }]
    params = stages.map(s => typeof s === 'string' ? { stage: s, times: '' } : s).filter(s => s.stage?.trim())
      .map(s => `${s.stage.trim()}${s.times ? `:${s.times}` : ''}`).join(',')
    if (p?.medicine !== undefined && p.medicine !== '' && p.medicine !== null) params += ` -m ${p.medicine}`
    if (p?.expiringMedicine !== undefined && p.expiringMedicine !== '' && p.expiringMedicine !== null) params += ` --expiring-medicine ${p.expiringMedicine}`
    if (p?.stone !== undefined && p.stone !== '' && p.stone !== null) params += ` --stone ${p.stone}`
    if (p?.series !== undefined && p.series !== '' && String(p.series) !== '1') params += ` --series=${p.series}`
    const drops = parseDropTargetEntries(p?.drops)
    if (drops === null) throw new Error('掉落目标格式应为物品 ID=数量，多个目标用逗号分隔')
    drops.forEach(t => { params += ` -D${t}` })
    if (p?.clientType) params += ` --client-type ${p.clientType}`
    if (p?.DrGrandet) params += ' --dr-grandet'
    if (p?.report_to_penguin) { params += ' --report-to-penguin'; if (p.penguin_id?.trim()) params += ` --penguin-id ${p.penguin_id.trim()}` }
    if (p?.report_to_yituliu) { params += ' --report-to-yituliu'; if (p.yituliu_id?.trim()) params += ` --yituliu-id ${p.yituliu_id.trim()}` }
  }
  return { command: commandId, params: extra.length ? `${extra.join(' ')} ${params}` : params }
}

const executionSummaryHasFailure = (s: AutomationExecutionSummary) =>
  Boolean(s.failedCount > 0 || s.errors?.length || s.actions?.some(a => a.status === 'failed') || s.reports?.some(r => r.status === 'failed'))

const migrateTaskParams = (task: SavedTaskFlowItem): SavedTaskFlowItem => {
  if (!task.params) return task
  const cid = getCommandId(task)
  const p = { ...task.params }
  if (cid === 'startup' || cid === 'closedown') { delete p.adbPath; delete p.address }
  if (cid === 'startup') p.startGameEnabled ??= true
  else if (cid === 'fight') {
    p.drops ??= ''; p.clientType ??= ''; p.DrGrandet ??= false; p.medicineExpireDays ??= 0; p.server ??= ''
    p.report_to_penguin ??= false; p.penguin_id ??= ''; p.report_to_yituliu ??= false; p.yituliu_id ??= ''
  } else if (cid === 'closedown') p.recognizeDepotBeforeClose ??= true
  else if (cid === 'recruit') {
    if (p.preserve_tags === undefined && p.skip_robot === true) p.preserve_tags = '支援机械'
    p.force_refresh ??= true; p.first_tags ??= ''; p.extra_tags_mode ??= 0; p.recruitment_time ??= { '3': 540, '4': 540 }
    p.level3_recruitment_permit_reserve ??= 0; p.report_to_penguin ??= false; p.penguin_id ??= ''
    p.report_to_yituliu ??= false; p.yituliu_id ??= ''; p.server ??= 'CN'; p.calculationOnly ??= false
    delete p.skip_robot
  } else if (cid === 'infrast') {
    p.filename ??= ''; p.plan_index ??= 0; p.continue_training ??= false; p.dorm_notstationed_enabled ??= false
    p.dorm_trust_enabled ??= false; p.reception_message_board ??= true; p.reception_clue_exchange ??= true; p.reception_send_clue ??= true
  } else if (cid === 'mall') {
    p.visit_friends ??= true; p.shopping ??= true; p.buy_first ??= ''; p.blacklist ??= ''
    p.force_shopping_if_credit_full ??= false; p.only_buy_discount ??= false; p.reserve_max_credit ??= false
    p.credit_fight ??= false; p.formation_index ??= 0
  }
  return { ...task, params: p }
}

const synchronizeConnectionParams = (tasks: SavedTaskFlowItem[]): SavedTaskFlowItem[] => {
  const startup = tasks.find(t => getCommandId(t) === 'startup')
  if (!startup?.params) return tasks
  return tasks.map(t => getCommandId(t) !== 'closedown' ? t : { ...t, params: { ...t.params, clientType: startup.params.clientType || t.params?.clientType || 'Official' } })
}

const partitionStages = (stages: Array<string | StageConfig>) => {
  const hasText = (s: string | StageConfig) => typeof s === 'string' ? Boolean(s.trim()) : Boolean(s.stage?.trim())
  return {
    pinned: stages.filter((s): s is StageConfig => typeof s === 'object' && s.pinned === true && hasText(s)),
    smart: stages.filter((s): s is StageConfig => typeof s === 'object' && s.smart === true && hasText(s)),
    normal: stages.filter(s => hasText(s) && (typeof s === 'string' || (!s.pinned && !s.smart))),
    blank: stages.filter(s => !hasText(s)),
  }
}

const CLIENT_TYPE_OPTIONS = [
  { value: 'Official', label: '官服' }, { value: 'Bilibili', label: 'B服' }, { value: 'YoStarEN', label: '美服' },
  { value: 'YoStarJP', label: '日服' }, { value: 'YoStarKR', label: '韩服' }, { value: 'Txwy', label: '繁中服' },
]
const SERVER_OPTIONS = [{ value: 'CN', label: '国服' }, { value: 'US', label: '美服' }, { value: 'JP', label: '日服' }, { value: 'KR', label: '韩服' }]
const FACILITY_OPTIONS = [
  { value: 'Mfg', label: '制造站' }, { value: 'Trade', label: '贸易站' }, { value: 'Power', label: '发电站' },
  { value: 'Control', label: '控制中枢' }, { value: 'Reception', label: '会客室' }, { value: 'Office', label: '办公室' },
  { value: 'Dorm', label: '宿舍' }, { value: 'Processing', label: '加工站' }, { value: 'Training', label: '训练室' },
  { value: 'Recycle', label: '回收站' }, { value: 'AssistantChange', label: '副手换人' },
]
const STAGE_SUGGESTIONS = [
  ['1-7', '固源岩'], ['4-6', '酮凝集'], ['S4-1', '聚酸酯'], ['S5-9', '异铁'], ['CE-6', '龙门币'], ['LS-6', '作战记录'],
  ['AP-5', '采购凭证'], ['CA-5', '技巧概要'], ['SK-5', '碳'], ['PR-A-2', '重装/医疗芯片组'], ['PR-B-2', '狙击/术师芯片组'],
  ['PR-C-2', '先锋/辅助芯片组'], ['PR-D-2', '近卫/特种芯片组'], ['Annihilation', '剿灭'],
  ...Array.from({ length: 10 }, (_, i) => [`HD-${i + 1}`, '活动']),
] as const

const INFRAST_COMBO_TOGGLES = [
  { key: 'use_pinus_sylvestris', label: '红松骑士团组合', desc: '允许跨设施组合红松骑士团技能' },
  { key: 'use_perception_information', label: '感知信息组合', desc: '优先感知信息；会覆盖人间烟火组合' },
  { key: 'use_worldly_plight', label: '人间烟火组合', desc: '允许跨设施组合人间烟火技能' },
  { key: 'use_abyssal_hunter', label: '深海猎人组合', desc: '允许跨设施组合深海猎人技能' },
] as const

const AVAILABLE_TASKS: AutomationAvailableTask[] = [
  {
    id: 'startup', name: '启动游戏', icon: <Icons.Play />, description: '启动游戏并进入主界面',
    defaultParams: { clientType: 'Official', accountName: '', startGameEnabled: true },
    paramFields: [
      { key: 'startGameEnabled', label: '启动游戏客户端', type: 'checkbox', span: 'full', helper: '关闭后只建立 MAA 连接，不拉起游戏客户端' },
      { key: 'clientType', label: '客户端类型', type: 'select', span: 'half', options: CLIENT_TYPE_OPTIONS },
      { key: 'accountName', label: '切换账号', type: 'text', span: 'half', placeholder: '留空则不切换', helper: '输入已登录账号的部分字符即可，如 "123****4567" 可输入 "4567"' },
    ],
  },
  {
    id: 'fight', name: '理智作战', icon: <Icons.Sword />, description: '自动刷关卡消耗理智',
    defaultParams: {
      stage: '1-7', stages: [{ stage: '1-7', times: '' }], medicine: 0, expiringMedicine: 0, medicineExpireDays: 0,
      expiryUnit: 'days', server: '', stone: 0, series: '1', drops: '', clientType: '', DrGrandet: false,
      report_to_penguin: false, penguin_id: '', report_to_yituliu: false, yituliu_id: '',
    },
    paramFields: [
      { key: 'stages', label: '关卡', type: 'multi-stages', span: 'full', placeholder: '1-7 或 HD-7', timesPlaceholder: '次数', helper: '使用 HD-数字代表当前活动关卡；置顶关卡会优先执行。主线可在末尾加 -NORMAL/-HARD：10-14\u00A0章为标准/磨难，15\u00A0章后为常规/险地' },
      { key: 'drops', label: '掉落目标', type: 'text', span: 'full', placeholder: '30011=10,30062=5', helper: '任一物品达到目标数量后停止；格式为物品 ID=数量，多个目标用逗号分隔' },
      { key: 'medicine', label: '理智药', type: 'number', span: 'half', placeholder: '0', helper: '使用理智药数量' },
      { key: 'medicineExpireDays', label: '临期药', type: 'expiry-medicine', span: 'half', helper: '按天优先使用该天数内过期的理智药；按瓶直接指定临期药数量。0 表示不启用' },
      { key: 'stone', label: '源石', type: 'number', span: 'half', placeholder: '0', helper: '使用源石数量' },
      { key: 'series', label: '连战', type: 'select', span: 'half', options: [{ value: '-1', label: '禁用' }, { value: '0', label: '自动' }, ...Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}次` }))], helper: '单次代理作战重复次数；7–10\u00A0需要新资源，外服可能被拒绝' },
    ],
  },
  {
    id: 'infrast', name: '基建换班', icon: <Icons.Building />, description: '自动基建换班收菜', taskType: 'Infrast',
    defaultParams: {
      mode: '0', facility: ['Mfg', 'Trade', 'Power', 'Control', 'Reception', 'Office', 'Dorm'], drones: 'Money', threshold: '0.3',
      replenish: false, filename: '', plan_index: 0, continue_training: false, fiammetta_recovery_enabled: false, fiammetta_targets: '',
      use_pinus_sylvestris: false, use_perception_information: false, use_worldly_plight: false, use_abyssal_hunter: false,
      dorm_notstationed_enabled: false, dorm_trust_enabled: false, reception_message_board: true, reception_clue_exchange: true, reception_send_clue: true,
    },
    paramFields: [
      { key: 'mode', label: '换班模式', type: 'select', span: 'half', options: [{ value: '0', label: '默认换班' }, { value: '10000', label: '自定义换班' }, { value: '20000', label: '一键轮换' }], helper: '一键轮换使用游戏内队列，并保留无人机、会客室等基础操作' },
      { key: 'drones', label: '无人机用途', type: 'select', span: 'half', options: [{ value: '_NotUse', label: '不使用无人机' }, { value: 'Money', label: '龙门币' }, { value: 'SyntheticJade', label: '合成玉' }, { value: 'CombatRecord', label: '作战记录' }, { value: 'PureGold', label: '赤金' }, { value: 'OriginStone', label: '源石碎片' }, { value: 'Chip', label: '芯片' }], hiddenWhen: { key: 'mode', value: '10000' } },
      { key: 'filename', label: '排班文件', type: 'text', span: 'half', placeholder: 'schedules/base.json', helper: '自定义换班使用的排班配置文件路径', visibleWhen: { key: 'mode', value: '10000' } },
      { key: 'plan_index', label: '方案序号', type: 'number', span: 'half', placeholder: '0', min: '0', helper: '配置文件中的方案序号，从 0 开始', visibleWhen: { key: 'mode', value: '10000' } },
      { key: 'facility', label: '设施选择', type: 'facility-select', span: 'full', helper: '选择要换班的设施' },
      { key: 'threshold', label: '心情阈值', type: 'number', span: 'half', placeholder: '0.3', step: '0.1', min: '0', max: '1' },
      { key: 'replenish', label: '自动补货', type: 'checkbox', span: 'half' },
    ],
  },
  {
    id: 'recruit', name: '自动公招', icon: <Icons.Users />, description: '自动公开招募', taskType: 'Recruit',
    defaultParams: {
      refresh: true, force_refresh: true, select: [4, 5, 6], confirm: [3, 4], first_tags: '', extra_tags_mode: 0, times: '4',
      set_time: true, expedite: false, expedite_times: 0, calculationOnly: false, preserve_tags: '支援机械',
      level3_recruitment_permit_reserve: 0, report_to_penguin: false, penguin_id: '', report_to_yituliu: false, yituliu_id: '',
      server: 'CN', recruitment_time: { '3': 540, '4': 540 },
    },
    paramFields: [
      { key: 'refresh', label: '刷新标签', type: 'checkbox', span: 'half' },
      { key: 'force_refresh', label: '无许可时仍刷新', type: 'checkbox', span: 'half', helper: '招聘许可耗尽后，仍会使用可用刷新次数', visibleWhen: { key: 'refresh', value: true } },
      { key: 'select', label: '招募星级', type: 'star-select', span: 'full', helper: '支持 6\u00A0星自动公招；勾选 6\u00A0星后会保留高价值标签并自动选择对应组合' },
      { key: 'confirm', label: '确认星级', type: 'star-select', span: 'full', helper: '建议至少保留 5/6\u00A0星确认，避免高价值标签被跳过' },
      { key: 'times', label: '招募次数', type: 'number', span: 'half', placeholder: '4' },
      { key: 'level3_recruitment_permit_reserve', label: '3\u00A0星许可保留数', type: 'number', span: 'half', placeholder: '0', min: '0', helper: '剩余招聘许可不超过该值时跳过 3 星招募；0 表示禁用' },
      { key: 'expedite', label: '使用加急', type: 'checkbox', span: 'half' },
      { key: 'expedite_times', label: '加急次数', type: 'number', span: 'half', placeholder: '0', visibleWhen: { key: 'expedite', value: true } },
      { key: 'preserve_tags', label: '保留标签', type: 'text', span: 'full', placeholder: '支援机械,高级资深干员', helper: '识别到任一标签时保留该公招槽位，多个标签用逗号分隔' },
    ],
  },
  {
    id: 'mall', name: '信用收支', icon: <Icons.Cash />, description: '访问好友、收取信用', taskType: 'Mall',
    defaultParams: { visit_friends: true, shopping: true, buy_first: '', blacklist: '', force_shopping_if_credit_full: false, only_buy_discount: false, reserve_max_credit: false, credit_fight: false, formation_index: 0 },
    paramFields: [
      { key: 'visit_friends', label: '访问好友', type: 'checkbox', span: 'half' },
      { key: 'shopping', label: '自动购物', type: 'checkbox', span: 'half' },
      { key: 'buy_first', label: '优先购买', type: 'text', span: 'half', placeholder: '招聘许可,龙门币（逗号分隔）', visibleWhen: { key: 'shopping', value: true } },
      { key: 'blacklist', label: '黑名单', type: 'text', span: 'half', placeholder: '家具零件,碳（逗号分隔）', visibleWhen: { key: 'shopping', value: true } },
      { key: 'only_buy_discount', label: '只买折扣商品', type: 'checkbox', span: 'half', helper: '仅影响优先购买之外的普通购物', visibleWhen: { key: 'shopping', value: true } },
      { key: 'reserve_max_credit', label: '保留 300\u00A0信用', type: 'checkbox', span: 'half', helper: '普通购物时信用低于 300 就停止购买', visibleWhen: { key: 'shopping', value: true } },
      { key: 'force_shopping_if_credit_full', label: '信用溢出时无视黑名单', type: 'checkbox', span: 'full', visibleWhen: { key: 'shopping', value: true } },
      { key: 'credit_fight', label: '信用助战', type: 'checkbox', span: 'half', helper: '借助战完成一次 OF-1，以便次日获得更多信用' },
      { key: 'formation_index', label: '助战编队', type: 'select', span: 'half', options: [{ value: '0', label: '当前编队' }, ...[1, 2, 3, 4].map(n => ({ value: String(n), label: `编队 ${n}` }))], visibleWhen: { key: 'credit_fight', value: true } },
    ],
  },
  {
    id: 'award', name: '领取奖励', icon: <Icons.Gift />, description: '领取每日/每周奖励', taskType: 'Award',
    defaultParams: { award: true, mail: true, recruit: false, orundum: false, mining: false, specialaccess: false, signinevent: false },
    paramFields: [
      { key: 'award', label: '每日奖励', type: 'checkbox', span: 'half' },
      { key: 'mail', label: '邮件奖励', type: 'checkbox', span: 'half' },
      { key: 'recruit', label: '公招奖励', type: 'checkbox', span: 'half' },
      { key: 'orundum', label: '合成玉奖励', type: 'checkbox', span: 'half' },
      { key: 'mining', label: '采矿奖励', type: 'checkbox', span: 'half' },
      { key: 'specialaccess', label: '特别通行证', type: 'checkbox', span: 'half' },
      { key: 'signinevent', label: '限时签到奖励', type: 'checkbox', span: 'full', helper: '仅支持常见横向版式活动' },
    ],
  },
  {
    id: 'closedown', name: '关闭游戏', icon: <Icons.Stop />, description: '关闭游戏客户端',
    defaultParams: { clientType: 'Official', recognizeDepotBeforeClose: false },
    paramFields: [
      { key: 'clientType', label: '客户端类型', type: 'select', span: 'half', options: CLIENT_TYPE_OPTIONS },
      { key: 'recognizeDepotBeforeClose', label: '关闭前识别仓库', type: 'checkbox', span: 'half', helper: '启用后会先识别并保存仓库数据，再关闭游戏客户端' },
    ],
  },
]

function RunElapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t) }, [startedAt])
  return <>{formatClockDuration(now - startedAt)}</>
}

function AdvancedDetails({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="automation-advanced-details group mt-3 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-muted)] px-3 py-2" data-open={open ? 'true' : undefined}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 text-left text-sm font-medium text-primary"
      >
        <span className="flex items-center gap-2"><SlidersHorizontal size={15} strokeWidth={1.9} />高级设置</span>
        <ChevronDown size={15} strokeWidth={2} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <SpringPresence show={open} preset="collapse" spring="collapse" presenceKey="automation-advanced-details">
        <div className="mt-3 space-y-3 border-t border-[var(--app-border)] pt-3">{children}</div>
      </SpringPresence>
    </div>
  )
}

function CheckboxRow({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled: boolean; label: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-secondary">
      <CheckboxField checked={checked} onChange={onChange} disabled={disabled} />{label}
    </label>
  )
}

function InfoHint({ text, className = '' }: { text: string; className?: string }) {
  return <p className={`flex items-start gap-1.5 text-xs text-tertiary ${className}`.trim()}><Info size={13} strokeWidth={1.8} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{text}</span></p>
}

function AutomationDragGhost({ task, index, width, height, initialX, initialY, ref }: {
  task: TaskFlowItem; index: number; width: number; height: number; initialX: number; initialY: number; ref?: Ref<AutomationDragGhostHandle>
}) {
  const elRef = useRef<HTMLDivElement | null>(null)
  useImperativeHandle(ref, () => ({ setPosition(x, y) { if (elRef.current) elRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)` } }), [])
  useLayoutEffect(() => { if (elRef.current) elRef.current.style.transform = `translate3d(${initialX}px, ${initialY}px, 0)` }, [initialX, initialY])
  return createPortal(
    <div ref={elRef} className="automation-drag-ghost" style={{ width, height }} aria-hidden="true">
      <span className="automation-drag-ghost-grip"><GripVertical size={18} strokeWidth={1.8} /></span>
      <span className="automation-drag-ghost-index">{String(index + 1).padStart(2, '0')}</span>
      <span className="automation-drag-ghost-copy"><strong>{task.name}</strong><small>{task.description}</small></span>
    </div>,
    document.body,
  )
}

function AutomationStageEditor({ field, fieldId, task, taskIndex, isRunning, onUpdate, onSuccess, onError }: {
  field: TaskFlowItem['paramFields'][number]; fieldId: string; task: TaskFlowItem; taskIndex: number; isRunning: boolean
  onUpdate: (i: number, k: string, v: Array<string | StageConfig>) => void; onSuccess: (m: string) => void; onError: (m: string) => void
}) {
  const [isSmartLoading, setIsSmartLoading] = useState(false)
  const [lastDeleted, setLastDeleted] = useState<{ taskId: string; stage: string | StageConfig; index: number } | null>(null)
  const stages = task.params.stages || [{ stage: '', times: '' }]
  const controlsDisabled = isRunning || !task.enabled
  const disabled = controlsDisabled || isSmartLoading
  const smartStages = stages.filter((s): s is StageConfig => typeof s === 'object' && s.smart === true)
  const hasSmart = smartStages.length > 0
  const validCount = stages.filter(s => typeof s === 'string' ? s.trim() : s.stage?.trim()).length
  const trainingOps = [...smartStages].reverse().find(s => s.trainingOperators?.length)?.trainingOperators || []
  const smartDesc = hasSmart ? (trainingOps.length ? `正在养成：${trainingOps.join('、')}` : `已加入 ${smartStages.length} 个关卡`) : '根据养成队列自动生成刷取关卡'

  const updateStages = (next: Array<string | StageConfig>) => onUpdate(taskIndex, 'stages', next)
  const mutateStage = (i: number, fn: (cur: string | StageConfig) => StageConfig) => {
    const cur = stages[i]
    if (cur === undefined) return
    const next = [...stages]; next[i] = fn(cur); updateStages(next)
  }

  const toggleSmartStages = async () => {
    if (isSmartLoading) return
    setIsSmartLoading(true)
    try {
      const { pinned, normal } = partitionStages(stages)
      if (hasSmart) {
        const next = [...pinned, ...normal]
        updateStages(next.length ? next : [{ stage: '', times: '' }])
        onSuccess('已移除智能养成关卡')
        return
      }
      const qRes = await maaApi.loadUserConfig<{ queue?: unknown[] }>('training-queue')
      if (!qRes.success || !qRes.data?.queue?.length) { onError('智能养成队列为空，请先添加干员'); return }
      const pRes = await generateTrainingPlan({ mode: 'current' })
      if (!pRes.success || !pRes.data) { onError('生成刷取计划失败'); return }
      if (!pRes.data.stages?.length) { onSuccess('当前干员材料已集齐！'); return }
      const opNames = pRes.data.operators?.map((o: { name: string }) => o.name) || []
      const generated: StageConfig[] = pRes.data.stages.map(s => ({ stage: s.stage, times: String(s.totalTimes ?? ''), smart: true, trainingOperators: opNames }))
      updateStages([...pinned, ...generated, ...normal])
      onSuccess(`已添加智能养成计划：${generated.length} 个关卡`)
    } catch (e: unknown) {
      onError(`操作失败: ${e instanceof Error ? e.message : '未知错误'}`)
    } finally { setIsSmartLoading(false) }
  }

  const deletedName = lastDeleted?.taskId === task.id ? (typeof lastDeleted.stage === 'string' ? lastDeleted.stage : lastDeleted.stage.stage) : ''

  return (
    <fieldset className="automation-stage-editor">
      <legend className="sr-only">{field.label}计划</legend>
      <div className="automation-stage-editor-header">
        <div className="automation-stage-editor-title">
          <label htmlFor={`${fieldId}-0`}>{field.label}计划</label>
          <span>{validCount > 0 ? `${validCount} 个关卡` : '尚未配置'}</span>
        </div>
      </div>

      <div className="automation-stage-list">
        {stages.map((item, idx) => {
          const isSmart = typeof item === 'object' && item.smart === true
          const isPinned = typeof item === 'object' && item.pinned === true
          const name = typeof item === 'string' ? item : item.stage
          const times = typeof item === 'string' ? '' : (item.times || '')
          const sugId = `${fieldId}-${idx}-suggestions`
          return (
            <div key={idx} className={`automation-stage-item${isSmart ? ' is-smart' : ''}${isPinned ? ' is-pinned' : ''}`}>
              <div className="automation-stage-row">
                {isSmart ? (
                  <span className="automation-stage-kind" title="智能养成关卡" aria-label={`智能养成关卡：${field.label} ${idx + 1}`}><GraduationCap size={17} strokeWidth={1.9} aria-hidden="true" /></span>
                ) : (
                  <button
                    type="button" disabled={disabled}
                    onClick={() => mutateStage(idx, c => typeof c === 'string' ? { stage: c, times: '', pinned: true } : { ...c, pinned: !c.pinned })}
                    className={`automation-stage-pin min-h-11 min-w-11${isPinned ? ' is-active' : ''}`}
                    title={isPinned ? '取消置顶' : '置顶'} aria-label={`${isPinned ? '取消置顶' : '置顶'}：${field.label} ${idx + 1}`} aria-pressed={isPinned}
                  >
                    <Pin size={16} strokeWidth={1.9} aria-hidden="true" />
                  </button>
                )}
                <Input
                  id={`${fieldId}-${idx}`} type="text" list={sugId} aria-label={idx === 0 ? undefined : `${field.label} ${idx + 1}`}
                  value={name} onChange={v => mutateStage(idx, c => typeof c === 'string' ? { stage: v, times: '' } : { ...c, stage: v })}
                  placeholder={field.placeholder} disabled={disabled || isSmart} clearable={false}
                  className="automation-stage-name-input min-w-0 flex-1" glassClassName="!px-3" inputClassName="text-center font-semibold tracking-tight"
                />
                <datalist id={sugId}>{STAGE_SUGGESTIONS.map(([v, d]) => <option key={v} value={v}>{`${v} (${d})`}</option>)}</datalist>
                <div className="automation-stage-times">
                  <Input
                    id={`${fieldId}-${idx}-times`} type="number" aria-label={`${field.label} ${idx + 1} 执行次数`}
                    value={times} onChange={v => mutateStage(idx, c => typeof c === 'string' ? { stage: c, times: v } : { ...c, times: v })}
                    placeholder="0" disabled={disabled || isSmart} min="0" clearable={false} end="次"
                    className="w-full" glassClassName="!gap-1 !px-2.5" inputClassName="text-center tabular-nums font-semibold"
                  />
                </div>
                {isSmart ? (
                  <span className="automation-stage-stepper-placeholder hidden min-[900px]:block" aria-hidden="true" />
                ) : (
                  <div className="automation-stage-stepper hidden min-[900px]:flex">
                    <button type="button" onClick={() => mutateStage(idx, c => ({ ...(typeof c === 'string' ? { stage: c } : c), times: String(Math.max(0, (Number(times) || 0) - 1)) }))} disabled={disabled || Number(times) <= 0} aria-label={`减少${field.label} ${idx + 1} 的执行次数`}><Minus size={14} strokeWidth={2.1} aria-hidden="true" /></button>
                    <button type="button" onClick={() => mutateStage(idx, c => ({ ...(typeof c === 'string' ? { stage: c } : c), times: String(Math.max(0, (Number(times) || 0) + 1)) }))} disabled={disabled} aria-label={`增加${field.label} ${idx + 1} 的执行次数`}><Plus size={14} strokeWidth={2.1} aria-hidden="true" /></button>
                  </div>
                )}
                {!isSmart && stages.length > 1 ? (
                  <button
                    type="button" disabled={disabled}
                    onClick={() => { setLastDeleted({ taskId: task.id, stage: item, index: idx }); const next = stages.filter((_, i) => i !== idx); updateStages(next.length ? next : [{ stage: '', times: '' }]) }}
                    className="automation-stage-delete min-h-11 min-w-11" title="删除此关卡" aria-label={`删除${field.label} ${idx + 1}`}
                  >
                    <Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />
                  </button>
                ) : (
                  <span className="automation-stage-delete-placeholder" aria-hidden="true" />
                )}
              </div>
            </div>
          )
        })}

        <button
          type="button"
          onClick={() => updateStages([...stages, { stage: '', times: '' }])}
          disabled={disabled}
          className="automation-stage-add min-h-11"
        >
          <Plus size={15} strokeWidth={2.3} aria-hidden="true" />
          <span>添加关卡</span>
        </button>

        <SpringPresence show={lastDeleted?.taskId === task.id} preset="collapse" spring="collapse" presenceKey="automation-deleted-stage">
          {lastDeleted?.taskId === task.id ? (
            <div className="flex min-h-11 items-center justify-between gap-4 border-t border-[var(--app-border)] px-1 text-xs text-secondary" role="status">
              <span className="min-w-0 truncate">已删除关卡{deletedName ? `「${deletedName}」` : ''}</span>
              <button
                type="button" disabled={disabled}
                onClick={() => {
                  const isBlank = stages.length === 1 && typeof stages[0] === 'object' && !stages[0].stage && !stages[0].times && !stages[0].smart
                  const next = isBlank ? [lastDeleted.stage] : [...stages]
                  if (!isBlank) next.splice(Math.min(Math.max(lastDeleted.index, 0), next.length), 0, lastDeleted.stage)
                  updateStages(next); setLastDeleted(null)
                }}
                className="min-h-11 shrink-0 rounded-[var(--app-radius-sm)] px-2 font-medium text-[var(--app-accent-strong)] transition-colors hover:bg-[var(--app-accent-soft)] active:bg-[var(--app-accent-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-40"
              >撤销</button>
            </div>
          ) : null}
        </SpringPresence>
      </div>

      <div className={`automation-smart-stage-entry${hasSmart ? ' is-active' : ''}`}>
        <span className="automation-smart-stage-icon" aria-hidden="true"><GraduationCap size={19} strokeWidth={1.8} /></span>
        <div className="automation-smart-stage-copy"><strong>智能养成关卡</strong><span title={smartDesc}>{smartDesc}</span></div>
        <Button
          variant={hasSmart ? 'ghost' : 'secondary'} size="md"
          icon={hasSmart ? <CircleMinus size={16} strokeWidth={1.9} aria-hidden="true" /> : <CirclePlus size={16} strokeWidth={1.9} aria-hidden="true" />}
          onClick={() => void toggleSmartStages()} disabled={controlsDisabled} loading={isSmartLoading} loadingText={hasSmart ? '移除中' : '同步中'}
          aria-pressed={hasSmart} aria-label={hasSmart ? '移除智能养成关卡' : '加入智能养成关卡'} className="automation-smart-stage-action"
        >
          {hasSmart ? '移除' : '加入'}
        </Button>
      </div>
    </fieldset>
  )
}

export default function AutomationTasks() {
  const currentRun = useRunStore(s => s.run)
  const runResultById = new Map<string, RunTaskResult>()
  for (const r of currentRun?.taskResults ?? currentRun?.progress?.taskResults ?? []) {
    const id = typeof r.id === 'string' ? r.id : typeof r.name === 'string' ? r.name : null
    if (id) runResultById.set(id, r)
  }
  const shouldReduceMotion = useReducedMotion()
  const isWindowResizing = useWindowResizing()
  const workspaceReflowKey = useBreakpointReflowKey()
  const snappyTransition = useSpringTransition('snappy')
  const reflowTransition = useSpringTransition('reflow')
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const setIsActiveStatus = useStatusStore(s => s.setActive)
  const { isAvailable: automationAvailable, unavailableMessage } = useAutomationAvailability()
  const showSuccess = (m: string) => setStatusMessage(m, 'success')
  const showError = (m: string) => setStatusMessage(m, 'error')
  const showInfo = (m: string) => setStatusMessage(m, 'info')

  const [initialCache] = useState<{ taskFlow: TaskFlowItem[]; scheduleEnabled: boolean; scheduleEntries: ScheduleTimeEntry[] }>(() => {
    try {
      const sTasks = localStorage.getItem('maa-task-flow'), sSched = localStorage.getItem('maa-schedule')
      const parsedTasks: SavedTaskFlowItem[] | null = sTasks ? JSON.parse(sTasks) : null
      const parsedSched: SavedAutomationSchedule | null = sSched ? JSON.parse(sSched) : null
      const loaded = Array.isArray(parsedTasks) ? placeClosedownLast(synchronizeConnectionParams(parsedTasks.map(migrateTaskParams))) : []
      const restored: TaskFlowItem[] = loaded.map(t => {
        const orig = AVAILABLE_TASKS.find(a => a.id === t.commandId || a.id === t.id.split('-')[0])
        return { ...t, icon: orig?.icon ?? null, paramFields: orig?.paramFields ?? [] }
      })
      const entries = parsedSched ? readScheduleEntries(parsedSched) : []
      return {
        taskFlow: restored,
        scheduleEnabled: Boolean(parsedSched?.enabled),
        scheduleEntries: entries.length ? entries : DEFAULT_SCHEDULE_ENTRIES,
      }
    } catch {
      return { taskFlow: [], scheduleEnabled: false, scheduleEntries: DEFAULT_SCHEDULE_ENTRIES }
    }
  })

  const [isRunning, setIsRunning] = useState(false)
  const [isStopping, setIsStopping] = useState(false)
  const [taskFlow, setTaskFlow] = useState<TaskFlowItem[]>(initialCache.taskFlow)
  const [taskFlowLoaded, setTaskFlowLoaded] = useState(() => initialCache.taskFlow.length > 0)
  const taskFlowRef = useRef<TaskFlowItem[]>(initialCache.taskFlow)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [scheduleEnabled, setScheduleEnabled] = useState(initialCache.scheduleEnabled)
  const [scheduleEntries, setScheduleEntries] = useState<ScheduleTimeEntry[]>(initialCache.scheduleEntries)
  const [schedulePickerTarget, setSchedulePickerTarget] = useState<'add' | number>('add')
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false)
  const [scheduleDraftTime, setScheduleDraftTime] = useState('08:00')
  const [schedulePickerSession, setSchedulePickerSession] = useState(0)
  const [currentStep, setCurrentStep] = useState(-1)
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null)
  const [runProgress, setRunProgress] = useState<{ current: number; total: number } | null>(null)
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
  const [dragGhost, setDragGhost] = useState<{ taskId: string; width: number; height: number; initialX: number; initialY: number } | null>(null)
  const dragGhostHandleRef = useRef<AutomationDragGhostHandle | null>(null)
  const suppressSelectClickRef = useRef(false)
  const [lastDeletedTask, setLastDeletedTask] = useState<DeletedTaskSnapshot | null>(null)
  const [sortAnnouncement, setSortAnnouncement] = useState('')
  const [currentActivity, setCurrentActivity] = useState<string | null>(null)
  const [activityName, setActivityName] = useState<string | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<Record<string, ConnectionTestStatus>>({})
  const [testingConnectionTaskId, setTestingConnectionTaskId] = useState<string | null>(null)
  const [lastExecutionSummary, setLastExecutionSummary] = useState<AutomationExecutionSummary | null>(null)
  const [executionDetailsOpen, setExecutionDetailsOpen] = useState(false)

  const autoSaveRevRef = useRef(0)
  const taskFlowHydratedRef = useRef(false)
  const taskFlowLoadReqRef = useRef(0)
  const taskFlowLoadAbortRef = useRef<AbortController | null>(null)
  const scheduleWasRunningRef = useRef(false)
  const stopInFlightRef = useRef(false)
  const stopConfirmFailedRef = useRef(false)
  const stopWaitCtrlRef = useRef<AbortController | null>(null)
  const runGenRef = useRef(0)
  const connTestInFlightRef = useRef(false)
  const connTestAbortRef = useRef<AbortController | null>(null)
  const connTestMountedRef = useRef(true)
  const lastExecFpRef = useRef('')
  const appliedExecRevRef = useRef(-1)
  const pointerSortRef = useRef<PointerSortSession | null>(null)
  const sequenceItemRefs = useRef(new Map<string, HTMLDivElement>())
  const editorColumnRef = useRef<HTMLDivElement>(null)
  const activeTaskId = selectedTaskId && taskFlow.some(t => t.id === selectedTaskId) ? selectedTaskId : taskFlow[0]?.id ?? null

  const selectTaskForEditing = (taskId: string) => {
    setSelectedTaskId(taskId)
    if (window.matchMedia?.('(max-width: 899px)').matches) {
      window.requestAnimationFrame(() => editorColumnRef.current?.scrollIntoView({ behavior: shouldReduceMotion ? 'auto' : 'smooth', block: 'start' }))
    }
  }

  useEffect(() => { taskFlowRef.current = taskFlow }, [taskFlow])

  const applyExecutionSummary = (summary: AutomationExecutionSummary) => {
    const fp = JSON.stringify(summary)
    if (lastExecFpRef.current === fp) return
    lastExecFpRef.current = fp
    setLastExecutionSummary(summary)
    setExecutionDetailsOpen(true)
  }

  useEffect(() => {
    connTestMountedRef.current = true
    setTestingConnectionTaskId(null)
    return () => {
      connTestMountedRef.current = false
      const ctrl = connTestAbortRef.current
      ctrl?.abort()
      if (connTestAbortRef.current === ctrl) { connTestAbortRef.current = null; connTestInFlightRef.current = false }
      taskFlowLoadReqRef.current += 1
      taskFlowLoadAbortRef.current?.abort(); taskFlowLoadAbortRef.current = null
      stopWaitCtrlRef.current?.abort(); stopWaitCtrlRef.current = null
    }
  }, [])

  useEffect(() => {
    let timerId: number | null = null
    let subscribed = true
    let inFlight = false
    const scheduleNext = (ms: number) => {
      if (!subscribed) return
      if (timerId !== null) window.clearTimeout(timerId)
      timerId = window.setTimeout(() => void poll(), ms)
    }
    const poll = async () => {
      if (!subscribed || inFlight || document.hidden) return
      inFlight = true
      try {
        const res = await maaApi.getScheduleExecutionStatus()
        if (!subscribed || !res.success || !res.data) return
        const st = res.data
        if (st.isRunning) {
          scheduleWasRunningRef.current = true
          setIsRunning(true); setIsActiveStatus(true)
          setRunStartedAt(typeof st.startTime === 'number' && Number.isFinite(st.startTime) && st.startTime > 0 ? st.startTime : null)
          const step = typeof st.currentStep === 'number' ? st.currentStep + 1 : 0
          const total = typeof st.totalSteps === 'number' && st.totalSteps > 0 ? st.totalSteps : 0
          setRunProgress(cur => {
            if (step <= 0 || total <= 0) return cur === null ? cur : null
            const next = { current: Math.min(step, total), total }
            return cur && cur.current === next.current && cur.total === next.total ? cur : next
          })
          if (st.currentTaskId) {
            setCurrentStep(prev => { const i = taskFlow.findIndex(t => t.id === st.currentTaskId); return i !== -1 ? i : prev })
          } else if (typeof st.currentStep === 'number') {
            const target = taskFlow.filter(t => t.enabled)[st.currentStep]
            const idx = target ? taskFlow.findIndex(t => t.id === target.id) : -1
            setCurrentStep(idx !== -1 ? idx : st.currentStep)
          }
          if (!stopConfirmFailedRef.current) setStatusMessage(st.message || `正在执行: ${st.currentTask}`, 'info')
        } else {
          const justFinished = scheduleWasRunningRef.current
          scheduleWasRunningRef.current = false; stopConfirmFailedRef.current = false
          setIsRunning(false); setRunStartedAt(null); setRunProgress(null)
          const rev = st.lastResultRevision ?? 0
          if (rev !== appliedExecRevRef.current) {
            appliedExecRevRef.current = rev
            if (st.hasLastResult) {
              void maaApi.getScheduleExecutionStatus(undefined, true).then(full => {
                if (full.success && full.data?.lastResult) applyExecutionSummary(full.data.lastResult as AutomationExecutionSummary)
              }).catch(() => undefined)
            }
          }
          if (justFinished) {
            setCurrentStep(-1)
            const msg = st.message || '任务流程执行完成'
            setStatusMessage(msg, /终止|取消|失败/.test(msg) ? 'warning' : 'success')
          }
        }
      } catch { /* silent */ }
      finally { inFlight = false; if (!document.hidden) scheduleNext(scheduleWasRunningRef.current ? 1_000 : 5_000) }
    }
    const onVis = () => { if (!document.hidden) { if (timerId !== null) { window.clearTimeout(timerId); timerId = null }; void poll() } }
    document.addEventListener('visibilitychange', onVis)
    void poll()
    return () => { subscribed = false; if (timerId !== null) window.clearTimeout(timerId); document.removeEventListener('visibilitychange', onVis) }
  }, [setIsActiveStatus, setStatusMessage, taskFlow])

  const autoSave = (flow: TaskFlowItem[], enabled: boolean, entries: ScheduleTimeEntry[]) => {
    const toSave = flow.map(({ icon: _i, paramFields: _p, ...rest }) => rest)
    const normEntries = normalizeScheduleEntries(entries)
    const normTimes = activeScheduleTimes(normEntries)
    const rev = ++autoSaveRevRef.current
    const token = configSync.nextToken()
    const isCurrent = () => rev === autoSaveRevRef.current && configSync.isCurrent(AUTOMATION_CONFIG_SYNC_PENDING_KEY, token)
    localStorage.setItem('maa-task-flow', JSON.stringify(toSave))
    localStorage.setItem('maa-schedule', JSON.stringify({ enabled, times: normTimes, entries: normEntries }))
    configSync.markPending(AUTOMATION_CONFIG_SYNC_PENDING_KEY, token)
    void configSync.enqueue(async () => {
      if (!isCurrent()) return
      const saveRes = await maaApi.saveUserConfig('automation-tasks', { taskFlow: toSave, schedule: { enabled, times: normTimes } })
      if (!saveRes.success) throw new Error(maaApi.getErrorMessage(saveRes))
      if (!isCurrent()) return
      const schedRes = enabled && normTimes.length ? await maaApi.setupSchedule('default', normTimes, toSave) : await maaApi.stopSchedule('default')
      if (!schedRes.success) throw new Error(maaApi.getErrorMessage(schedRes))
      if (isCurrent()) configSync.clearPending(AUTOMATION_CONFIG_SYNC_PENDING_KEY)
    }).catch((e: unknown) => { if (isCurrent()) showError(`配置同步失败: ${e instanceof Error ? e.message : '未知错误'}`) })
  }

  const addTaskToFlow = (task: AutomationAvailableTask) => {
    const newTask: TaskFlowItem = { ...task, params: { ...task.defaultParams }, enabled: true, commandId: task.id, id: `${task.id}-${Date.now()}` }
    if (task.id === 'closedown') {
      const st = taskFlow.find(t => t.commandId === 'startup')
      if (st) newTask.params.clientType = st.params.clientType || 'Official'
    }
    const next = task.id === 'closedown' ? [...taskFlow, newTask] : placeClosedownLast([...taskFlow, newTask])
    setTaskFlow(next); setSelectedTaskId(newTask.id); autoSave(next, scheduleEnabled, scheduleEntries)
  }

  const removeTaskFromFlow = (index: number) => {
    const removed = taskFlow[index]
    if (!removed) return
    const next = taskFlow.filter((_, i) => i !== index)
    if (removed.id === activeTaskId) setSelectedTaskId(next[Math.min(index, next.length - 1)]?.id ?? null)
    setLastDeletedTask({ task: removed, index })
    setTaskFlow(next); taskFlowRef.current = next; autoSave(next, scheduleEnabled, scheduleEntries)
  }

  const restoreDeletedTask = () => {
    if (!lastDeletedTask || isRunning) return
    const restored = [...taskFlow]
    restored.splice(Math.min(lastDeletedTask.index, taskFlow.length), 0, lastDeletedTask.task)
    const next = placeClosedownLast(restored)
    setTaskFlow(next); taskFlowRef.current = next; setSelectedTaskId(lastDeletedTask.task.id); setLastDeletedTask(null)
    autoSave(next, scheduleEnabled, scheduleEntries)
  }

  const toggleTaskEnabled = (index: number) => {
    const next = [...taskFlow]
    if (!next[index]) return
    next[index]!.enabled = !next[index]!.enabled
    setTaskFlow(next); autoSave(next, scheduleEnabled, scheduleEntries)
  }

  const clearPointerSort = () => {
    pointerSortRef.current?.cleanup?.()
    pointerSortRef.current = null
    setDraggedIndex(null); setDragGhost(null)
    document.body.classList.remove('automation-sorting')
  }
  const restorePointerSort = () => {
    const s = pointerSortRef.current
    if (!s) return
    if (s.changed) { taskFlowRef.current = s.originalFlow; setTaskFlow(s.originalFlow); setSortAnnouncement('已取消排序') }
    clearPointerSort()
  }
  const handleSortEscape = useEffectEvent((e: KeyboardEvent) => { if (e.key === 'Escape' && pointerSortRef.current) { e.preventDefault(); restorePointerSort() } })

  const handleSortPointerDown = (event: React.PointerEvent<HTMLElement>, taskId: string) => {
    if (isRunning || event.button !== 0 || pointerSortRef.current) return
    const rect = sequenceItemRefs.current.get(taskId)?.getBoundingClientRect()
    const session: PointerSortSession = {
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, itemId: taskId, originalFlow: [...taskFlowRef.current],
      activated: false, changed: false, offsetX: rect ? event.clientX - rect.left : 0, offsetY: rect ? event.clientY - rect.top : 0,
      width: rect?.width ?? 0, height: rect?.height ?? 0, cleanup: null,
    }
    pointerSortRef.current = session; suppressSelectClickRef.current = false
    document.body.classList.add('automation-sorting')

    const onMove = (e: PointerEvent) => {
      if (pointerSortRef.current !== session || session.pointerId !== e.pointerId) return
      if (!session.activated) {
        if (!hasPointerSortActivated(session.startX, session.startY, e.clientX, e.clientY)) return
        session.activated = true
        setDragGhost({ taskId: session.itemId, width: session.width, height: session.height, initialX: e.clientX - session.offsetX, initialY: e.clientY - session.offsetY })
        suppressSelectClickRef.current = true
      } else dragGhostHandleRef.current?.setPosition(e.clientX - session.offsetX, e.clientY - session.offsetY)
      e.preventDefault()
      const flow = taskFlowRef.current
      const curIdx = flow.findIndex(t => t.id === session.itemId)
      if (curIdx < 0) return
      setDraggedIndex(curIdx)
      const targetIdx = getPointerSortTargetIndex(flow, session.itemId, e.clientY, id => { const r = sequenceItemRefs.current.get(id)?.getBoundingClientRect(); return r ? r.top + r.height / 2 : null })
      if (targetIdx === curIdx) return
      const next = moveTaskFlowItem(flow, curIdx, targetIdx)
      taskFlowRef.current = next; session.changed = true; setTaskFlow(next); setDraggedIndex(targetIdx)
    }
    const onUp = (e: PointerEvent) => {
      if (pointerSortRef.current !== session || session.pointerId !== e.pointerId) return
      const committed = taskFlowRef.current
      const idx = committed.findIndex(t => t.id === session.itemId)
      const shouldCommit = session.activated && session.changed
      clearPointerSort()
      if (shouldCommit) { setSortAnnouncement(`${committed[idx]?.name || '任务'}已移动到第 ${idx + 1} 位`); autoSave(committed, scheduleEnabled, scheduleEntries) }
    }
    const onCancel = (e: PointerEvent) => { if (pointerSortRef.current === session && session.pointerId === e.pointerId) restorePointerSort() }
    const onBlur = () => { if (pointerSortRef.current === session) restorePointerSort() }
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel); window.removeEventListener('blur', onBlur)
      if (session.cleanup === cleanup) session.cleanup = null
    }
    session.cleanup = cleanup
    window.addEventListener('pointermove', onMove, { passive: false }); window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel); window.addEventListener('blur', onBlur)
  }

  const handleSortKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, taskId: string) => {
    if (isRunning || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    const cur = taskFlow.findIndex(t => t.id === taskId)
    const target = e.key === 'ArrowUp' ? cur - 1 : cur + 1
    const next = moveTaskFlowItem(taskFlow, cur, target)
    if (next === taskFlow) return
    setTaskFlow(next); taskFlowRef.current = next
    setSortAnnouncement(`${next[target]?.name || '任务'}已移动到第 ${target + 1} 位`)
    autoSave(next, scheduleEnabled, scheduleEntries)
  }

  useEffect(() => { const onKey = (e: KeyboardEvent) => handleSortEscape(e); window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [])
  useEffect(() => () => { pointerSortRef.current?.cleanup?.(); document.body.classList.remove('automation-sorting') }, [])

  const updateTaskParam = (index: number, key: string, value: TaskParamValue) => {
    const next = [...taskFlow]
    const task = next[index]
    if (!task) return
    if (key === 'stages' && Array.isArray(value)) {
      const { pinned, smart, normal, blank } = partitionStages(value.filter((s): s is string | StageConfig => typeof s === 'string' || (typeof s === 'object' && s !== null && 'stage' in s)))
      task.params[key] = [...pinned, ...smart, ...normal, ...blank]
    } else task.params[key] = value
    if (key === 'clientType' && typeof value === 'string' && (task.commandId === 'startup' || task.commandId === 'closedown')) {
      const peer = task.commandId === 'startup' ? 'closedown' : 'startup'
      next.forEach(t => { if (t.commandId === peer) t.params.clientType = value })
    }
    setTaskFlow(next); autoSave(next, scheduleEnabled, scheduleEntries)
  }

  const updateTaskParams = (index: number, entries: Array<[string, TaskParamValue]>) => {
    const next = [...taskFlow]
    if (!next[index]) return
    for (const [k, v] of entries) next[index]!.params[k] = v
    setTaskFlow(next); autoSave(next, scheduleEnabled, scheduleEntries)
  }

  const testConnection = async (taskId: string) => {
    if (connTestInFlightRef.current) return
    const ctrl = new AbortController()
    const started = Date.now()
    const waitStable = async () => { const rem = 450 - (Date.now() - started); if (rem > 0) await new Promise(r => setTimeout(r, rem)) }
    connTestInFlightRef.current = true; connTestAbortRef.current = ctrl; setTestingConnectionTaskId(taskId)
    setConnectionStatus(p => { const n = { ...p }; delete n[taskId]; return n })
    try {
      const res = await maaApi.testConnection(undefined, undefined, ctrl.signal)
      await waitStable()
      if (ctrl.signal.aborted) return
      const payload = res.data as ConnectionTestStatus | undefined
      setConnectionStatus(p => ({ ...p, [taskId]: { success: Boolean(res.success && payload?.success), message: payload?.message || maaApi.getErrorMessage(res) } }))
    } catch (e: unknown) {
      if (e instanceof Error && e.name === 'AbortError') return
      await waitStable()
      if (ctrl.signal.aborted) return
      setConnectionStatus(p => ({ ...p, [taskId]: { success: false, message: e instanceof Error ? e.message : '未知错误' } }))
    } finally {
      if (connTestAbortRef.current === ctrl) { connTestInFlightRef.current = false; connTestAbortRef.current = null; if (connTestMountedRef.current) setTestingConnectionTaskId(null) }
    }
  }

  const commitScheduleEntries = (entries: ScheduleTimeEntry[]) => {
    const norm = normalizeScheduleEntries(entries)
    setScheduleEntries(norm); autoSave(taskFlow, scheduleEnabled, norm)
  }
  const openScheduleTimePicker = (index: number) => {
    const entry = scheduleEntries[index]
    if (!entry || isRunning) return
    setSchedulePickerTarget(index)
    setScheduleDraftTime(entry.time)
    setSchedulePickerSession(s => s + 1)
    setSchedulePickerOpen(true)
  }
  const isDuplicateDraftTime = schedulePickerTarget === 'add'
    ? scheduleEntries.some(entry => entry.time === scheduleDraftTime)
    : scheduleEntries.some((entry, idx) => idx !== schedulePickerTarget && entry.time === scheduleDraftTime)
  const saveScheduleDraftTime = () => {
    if (isRunning) return
    if (isDuplicateDraftTime) { showError('该执行时间已经存在'); return }
    if (schedulePickerTarget === 'add') {
      if (scheduleEntries.length < 6) {
        commitScheduleEntries([...scheduleEntries, { time: scheduleDraftTime, enabled: true }])
      }
      setSchedulePickerOpen(false)
      return
    }
    setScheduleEntries(cur => {
      if (!cur[schedulePickerTarget]) return cur
      const next = normalizeScheduleEntries(cur.map((e, i) => i === schedulePickerTarget ? { ...e, time: scheduleDraftTime } : e))
      autoSave(taskFlow, scheduleEnabled, next)
      return next
    })
    setSchedulePickerOpen(false)
  }
  const updateScheduleTimeEnabled = (index: number, enabled: boolean) => {
    setScheduleEntries(cur => {
      const next = normalizeScheduleEntries(cur.map((e, i) => i === index ? { ...e, enabled } : e))
      autoSave(taskFlow, scheduleEnabled, next)
      return next
    })
  }

  const executeTaskFlow = async () => {
    if (!automationAvailable) { showError(unavailableMessage); return }
    const badInfrast = taskFlow.find(t => t.enabled && t.taskType === 'Infrast' && Number(t.params.mode) === 10000 && !String(t.params.filename || '').trim())
    if (badInfrast) { setSelectedTaskId(badInfrast.id); showError('自定义换班需要填写排班文件路径'); return }
    const badDrops = taskFlow.find(t => t.enabled && getCommandId(t) === 'fight' && parseDropTargetEntries(t.params.drops) === null)
    if (badDrops) { setSelectedTaskId(badDrops.id); showError('掉落目标格式应为物品 ID=数量，多个目标用逗号分隔'); return }

    const gen = ++runGenRef.current
    stopWaitCtrlRef.current?.abort(); stopWaitCtrlRef.current = null
    stopInFlightRef.current = false; stopConfirmFailedRef.current = false
    setIsStopping(false); setIsRunning(true); setCurrentStep(-1); showInfo('开始执行任务流程...')
    try {
      const clean = taskFlow.map(({ id, name, commandId, taskType, params, enabled }) => ({ id, name, commandId, taskType, params, enabled }))
      const res = await maaApi.executeScheduleNow('manual', clean)
      if (runGenRef.current !== gen) return
      const summary = res.data?.summary as AutomationExecutionSummary | undefined
      if (summary) applyExecutionSummary(summary)
      if (res.success && res.data?.stopped) setStatusMessage(res.message || '任务流程已终止', 'warning')
      else if (res.success) setStatusMessage(res.message || '任务流程执行完成', summary?.warnings?.length || summary?.reports?.some(r => r.status === 'failed') ? 'warning' : 'success')
      else showError(`任务流程执行失败: ${res.message || '未知错误'}`)
    } catch (e) { if (runGenRef.current === gen) showError(`执行失败: ${getErrorMessage(e)}`) }
    finally { if (runGenRef.current === gen) { stopInFlightRef.current = false; setIsStopping(false); setIsRunning(false); setCurrentStep(-1) } }
  }

  const stopTaskFlow = async () => {
    if (stopInFlightRef.current) return
    const gen = runGenRef.current
    const ctrl = new AbortController()
    stopWaitCtrlRef.current?.abort(); stopWaitCtrlRef.current = ctrl
    stopInFlightRef.current = true; stopConfirmFailedRef.current = false
    setIsStopping(true); showInfo('正在终止任务流程...')
    try {
      for (let attempt = 1; attempt <= STOP_CONFIRMATION_MAX_ATTEMPTS; attempt += 1) {
        const res = await maaApi.stopTask(currentRun?.runId ?? null)
        if (ctrl.signal.aborted || runGenRef.current !== gen) return
        if (!res.success || (!res.data?.task?.success && !res.data?.scheduleStopped)) {
          const st = await maaApi.getScheduleExecutionStatus(ctrl.signal).catch(() => null)
          if (ctrl.signal.aborted || runGenRef.current !== gen) return
          if (st?.success && st.data?.isRunning === false) { setIsRunning(false); setIsActiveStatus(false); return }
          stopConfirmFailedRef.current = true; showError(`终止失败: ${res.data?.task?.message || res.message || '当前没有可终止的任务'}`); return
        }
        setStatusMessage('正在终止任务流程...', 'warning')
        localStorage.removeItem('maa-task-flow-execution')
        const idle = await waitForTaskIdle(maaApi.getScheduleExecutionStatus.bind(maaApi), { signal: ctrl.signal, timeoutMs: STOP_CONFIRMATION_TIMEOUT_MS })
        if (ctrl.signal.aborted || runGenRef.current !== gen) return
        if (idle) { setIsRunning(false); setIsActiveStatus(false); return }
      }
      stopConfirmFailedRef.current = true; showError('终止失败: 终止请求已发送，但尚未确认任务停止')
    } catch (e) {
      if (ctrl.signal.aborted || runGenRef.current !== gen) return
      stopConfirmFailedRef.current = true; showError(`终止失败: ${e instanceof Error && e.message ? e.message : '终止任务失败'}`)
    } finally {
      if (stopWaitCtrlRef.current === ctrl) stopWaitCtrlRef.current = null
      if (!ctrl.signal.aborted && runGenRef.current === gen) { stopInFlightRef.current = false; setIsStopping(false) }
    }
  }

  useEffect(() => {
    if (isRunning) return
    stopWaitCtrlRef.current?.abort(); stopWaitCtrlRef.current = null
    stopInFlightRef.current = false; stopConfirmFailedRef.current = false; setIsStopping(false)
  }, [isRunning])

  const loadTaskFlow = useEffectEvent(async (force = false) => {
    if (taskFlowHydratedRef.current && !force) return
    const applyLoaded = (savedTasks: SavedTaskFlowItem[] | null | undefined, schedule: SavedAutomationSchedule | null | undefined) => {
      const loaded = savedTasks ? placeClosedownLast(synchronizeConnectionParams(savedTasks.map(migrateTaskParams))) : savedTasks
      if (loaded) {
        const restored: TaskFlowItem[] = loaded.map(t => {
          const orig = AVAILABLE_TASKS.find(a => a.id === t.commandId || a.id === t.id.split('-')[0])
          return { ...t, icon: orig?.icon ?? null, paramFields: orig?.paramFields ?? [] }
        })
        taskFlowRef.current = restored; setTaskFlow(restored)
      }
      if (schedule) {
        const entries = readScheduleEntries(schedule)
        setScheduleEnabled(Boolean(schedule.enabled))
        if (entries.length) setScheduleEntries(entries)
      }
      return loaded
    }
    const loadLocal = () => {
      try {
        const sTasks = localStorage.getItem('maa-task-flow'), sSched = localStorage.getItem('maa-schedule')
        applyLoaded(sTasks ? JSON.parse(sTasks) : null, sSched ? JSON.parse(sSched) : null)
      } catch { localStorage.removeItem('maa-task-flow'); localStorage.removeItem('maa-schedule') }
    }
    if (configSync.pendingToken(AUTOMATION_CONFIG_SYNC_PENDING_KEY)) { loadLocal(); taskFlowHydratedRef.current = true; setTaskFlowLoaded(true); return }
    taskFlowLoadAbortRef.current?.abort()
    const ctrl = new AbortController(); taskFlowLoadAbortRef.current = ctrl
    const reqId = ++taskFlowLoadReqRef.current; const startRev = autoSaveRevRef.current
    const isCurrent = () => taskFlowLoadReqRef.current === reqId && !ctrl.signal.aborted && autoSaveRevRef.current === startRev && !configSync.pendingToken(AUTOMATION_CONFIG_SYNC_PENDING_KEY)
    try {
      const res = await maaApi.loadUserConfig<SavedAutomationConfig>('automation-tasks', ctrl.signal)
      if (!isCurrent()) return
      if (res.success && res.data) {
        const { taskFlow: saved, schedule } = res.data
        const loaded = applyLoaded(saved, schedule)
        if (loaded) localStorage.setItem('maa-task-flow', JSON.stringify(loaded))
        if (schedule) {
          const entries = readScheduleEntries(schedule)
          localStorage.setItem('maa-schedule', JSON.stringify({ ...schedule, times: activeScheduleTimes(entries), entries: entries.length ? entries : undefined }))
        }
        taskFlowHydratedRef.current = true
        setTaskFlowLoaded(true)
        return
      }
    } catch { if (ctrl.signal.aborted) return }
    finally { if (taskFlowLoadAbortRef.current === ctrl) taskFlowLoadAbortRef.current = null }
    if (!isCurrent()) return
    loadLocal(); taskFlowHydratedRef.current = true; setTaskFlowLoaded(true)
  })

  useEffect(() => {
    let cancelled = false
    const ctrl = new AbortController()
    const cancelFns = new Set<() => void>()
    const cancelAll = () => { cancelled = true; ctrl.abort(); Array.from(cancelFns).forEach(f => f()); cancelFns.clear() }
    const waitDelay = (ms: number) => new Promise<boolean>(resolve => {
      if (cancelled) { resolve(false); return }
      let done = false
      const finish = (ok: boolean) => { if (!done) { done = true; window.clearTimeout(t); cancelFns.delete(cancel); resolve(ok) } }
      const t = window.setTimeout(() => finish(true), ms)
      const cancel = () => finish(false)
      cancelFns.add(cancel)
    })
    const waitCompletion = () => new Promise<RecoveryWaitResult>(resolve => {
      if (cancelled) { resolve('cancelled'); return }
      let done = false, inFlight = false
      let iv: number | null = null, to: number | null = null
      const finish = (r: RecoveryWaitResult) => { if (!done) { done = true; if (iv !== null) window.clearInterval(iv); if (to !== null) window.clearTimeout(to); cancelFns.delete(cancel); resolve(r) } }
      const cancel = () => finish('cancelled')
      const check = async () => {
        if (cancelled || inFlight || done) return
        inFlight = true
        try {
          const res = await maaApi.getTaskStatus(ctrl.signal)
          if (cancelled) finish('cancelled')
          else if (res.success && res.data?.isRunning === false) finish('completed')
        } catch (e) { if (cancelled || (e instanceof Error && e.name === 'AbortError')) finish('cancelled') }
        finally { inFlight = false }
      }
      cancelFns.add(cancel)
      iv = window.setInterval(() => void check(), RECOVERY_STATUS_POLL_MS)
      to = window.setTimeout(() => finish('timeout'), RECOVERY_STATUS_TIMEOUT_MS)
      void check()
    })
    const reportTimeout = (name: string) => setStatusMessage(`${name} 状态等待超时，已停止前端续跑，请检查后端任务状态`, 'warning')

    void (async () => {
      await loadTaskFlow()
      if (cancelled) return
      try {
        const act = await maaApi.getActivity()
        if (!cancelled && act.success && act.data?.code) { setCurrentActivity(act.data.code); setActivityName(act.data.name) }
      } catch { /* silent */ }
      try {
        const res = await maaApi.getTaskStatus(ctrl.signal)
        if (cancelled) return
        const flowExec = localStorage.getItem('maa-task-flow-execution')
        if (flowExec) {
          const { isExecuting, tasks, currentIndex } = JSON.parse(flowExec)
          const rTasks = Array.isArray(tasks) ? tasks : []
          const rIdx = Number.isInteger(currentIndex) ? currentIndex : -1
          if (isExecuting && rTasks.length) {
            setIsRunning(true); showInfo('恢复任务流程执行...')
            const savedFlow = localStorage.getItem('maa-task-flow')
            if (!savedFlow) { setStatusMessage('无法恢复任务流程', 'error'); setIsRunning(false); setCurrentStep(-1); localStorage.removeItem('maa-task-flow-execution'); return }
            const parsed = JSON.parse(savedFlow)
            const loaded: TaskFlowItem[] = Array.isArray(parsed) ? parsed : []
            if (cancelled) return
            if (res.success && res.data?.isRunning) {
              const info = rTasks[rIdx]
              if (info) { const idx = loaded.findIndex(t => getCommandId(t) === info.commandId); if (idx !== -1) setCurrentStep(idx) }
              showInfo(`正在执行: ${res.data.taskName}`)
              const w = await waitCompletion()
              if (w === 'cancelled') return
              if (w === 'timeout') { reportTimeout(res.data.taskName || '当前任务'); return }
            }
            const remaining = rTasks.slice(rIdx + 1)
            for (let i = 0; i < remaining.length; i += 1) {
              const info = remaining[i]
              if (cancelled || !info) return
              const task = loaded.find(t => getCommandId(t) === info.commandId && t.enabled)
              if (!task) continue
              setCurrentStep(loaded.findIndex(t => t.id === task.id)); showInfo(`正在执行: ${task.name}`)
              localStorage.setItem('maa-task-flow-execution', JSON.stringify({ isExecuting: true, tasks: rTasks, currentIndex: rIdx + i + 1, startTime: Date.now() }))
              try {
                const { command, params, taskConfig } = buildCommand(task)
                const r = await maaApi.executePredefinedTask(command, params, taskConfig, ctrl.signal, task.name, 'automation', false)
                if (cancelled) return
                if (!r.success) { setStatusMessage(`${task.name} 提交失败: ${maaApi.getErrorMessage(r)}`, 'error'); setIsRunning(false); setCurrentStep(-1); localStorage.removeItem('maa-task-flow-execution'); return }
                const w = await waitCompletion()
                if (w === 'cancelled') return
                if (w === 'timeout') { reportTimeout(task.name); return }
                const cid = getCommandId(task)
                const delay = cid === 'startup' ? 15000 : cid === 'closedown' ? 3000 : 2000
                showInfo(`${task.name} 完成，${keepNumberWithUnit(`等待 ${delay / 1000} 秒后继续...`)}`)
                if (!await waitDelay(delay)) return
              } catch (e) {
                if (cancelled || (e instanceof Error && e.name === 'AbortError')) return
                setStatusMessage(`${task.name} 恢复执行失败`, 'error'); setIsRunning(false); setCurrentStep(-1); localStorage.removeItem('maa-task-flow-execution'); return
              }
            }
            if (cancelled) return
            setStatusMessage('所有任务执行完成！', 'success'); setIsRunning(false); setCurrentStep(-1); localStorage.removeItem('maa-task-flow-execution')
            return
          }
        }
        if (res.success && res.data?.isRunning && res.data.taskType === 'automation') {
          const { taskName, startTime } = res.data
          const mins = (Date.now() - (startTime ?? 0)) / 60000
          setIsRunning(true); setCurrentStep(0)
          showInfo(mins > 5 ? `${taskName} 可能已完成（${keepNumberWithUnit(`已运行 ${Math.floor(mins)} 分钟`)}）` : `正在执行: ${taskName}`)
          const w = await waitCompletion()
          if (cancelled) return
          if (w === 'completed') { setIsRunning(false); setCurrentStep(-1); setStatusMessage('任务已完成', 'success') }
          else if (w === 'timeout') reportTimeout(taskName || '当前任务')
        }
      } catch { /* silent */ }
    })()
    return cancelAll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onPlan = async (e: Event) => {
      await loadTaskFlow(true)
      setStatusMessage(keepNumberWithUnit(`智能养成计划已更新：${(e as CustomEvent<{ stageCount?: number }>).detail?.stageCount || 0} 个关卡`), 'success')
    }
    window.addEventListener('training-plan-applied', onPlan)
    return () => window.removeEventListener('training-plan-applied', onPlan)
  }, [setStatusMessage])

  useEffect(() => {
    const onVis = () => { if (!document.hidden) void loadTaskFlow() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const addScheduleTime = () => {
    if (isRunning || scheduleEntries.length >= 6) return
    const existing = new Set(scheduleEntries.map(e => e.time))
    const next = Array.from({ length: 24 }, (_, o) => `${String((12 + o) % 24).padStart(2, '0')}:00`).find(t => !existing.has(t))
    if (!next) { showError('没有可添加的执行时间'); return }
    setSchedulePickerTarget('add')
    setScheduleDraftTime(next)
    setSchedulePickerSession(s => s + 1)
    setSchedulePickerOpen(true)
  }

  const renderReportToggle = (task: TaskFlowItem, index: number, cfg: { flag: string; idKey: string; idSuffix: string; label: string; idLabel: string; placeholder: string; clearLabel: string; wrapClass?: string }) => {
    const dis = isRunning || !task.enabled
    return (
      <div className={cfg.wrapClass}>
        <CheckboxRow checked={Boolean(task.params[cfg.flag])} onChange={v => updateTaskParam(index, cfg.flag, v)} disabled={dis} label={cfg.label} />
        <SpringPresence show={Boolean(task.params[cfg.flag])} preset="collapse" spring="collapse" presenceKey={`report-${task.id}-${cfg.flag}`}>
          <div className={`${cfg.wrapClass ? '' : 'mt-2 '}flex items-center gap-2 pl-6`}>
            <label htmlFor={`${task.id}-${cfg.idSuffix}`} className="w-20 shrink-0 whitespace-nowrap text-sm text-secondary">{cfg.idLabel}</label>
            <Input id={`${task.id}-${cfg.idSuffix}`} type="text" value={toTextInputValue(task.params[cfg.idKey])} onChange={v => updateTaskParam(index, cfg.idKey, v)} placeholder={cfg.placeholder} clearLabel={cfg.clearLabel} disabled={dis} className="min-w-0 flex-1" />
          </div>
        </SpringPresence>
      </div>
    )
  }

  const dragGhostTask = dragGhost ? taskFlow.find(t => t.id === dragGhost.taskId) ?? null : null
  const dragGhostIndex = dragGhostTask ? taskFlow.findIndex(t => t.id === dragGhostTask.id) : -1
  const unmergedErrors = lastExecutionSummary?.errors?.filter(e => {
    const name = typeof e === 'string' ? e : e.task
    return !lastExecutionSummary.actions?.some(a => a.status === 'failed' && a.task === name)
  }) ?? []
  const hasExecDetails = Boolean(lastExecutionSummary && (
    lastExecutionSummary.summaries.some(s => s.stage || s.drops) || lastExecutionSummary.reports.length || lastExecutionSummary.actions?.length || unmergedErrors.length || lastExecutionSummary.warnings.length
  ))

  return (
    <>
      <div className="app-page ios-workspace-page" data-automation-tasks>
        <div className="app-stack-section">
          <PageHeader title="自动化任务" subtitle="编排日常任务流程，一键执行或定时运行" mobileLayout="inline" actions={<FloatingStatusIndicator />} />

          <SpringLayoutGroup id="automation-workspace">
            <div className="automation-workspace-grid">
              <SpringReflow className="automation-sequence-column" layoutDependency={workspaceReflowKey}>
                <SmoothPanel className="automation-sequence-panel" surfaceClassName="automation-sequence-surface">
                <div className="automation-flow-header">
                  <div className="min-w-0">
                    <h3><ClipboardList size={16} strokeWidth={1.8} aria-hidden="true" /><span><CjkText>任务流程</CjkText></span></h3>
                    <p className="automation-flow-meta">
                      <span>按顺序执行，拖动左侧手柄调整</span>
                      {currentActivity && <span className="automation-flow-activity">当前活动 · {activityName || currentActivity}</span>}
                      {isRunning && (
                        <span className={`automation-flow-progress${isStopping ? ' is-stopping' : ''}`}>
                          <span className="sr-only">{runProgress ? `第 ${runProgress.current} 步，共 ${runProgress.total} 步` : '任务执行中'}{isStopping ? '，正在终止' : ''}</span>
                          <span aria-hidden="true">
                            {isStopping ? '正在终止' : '执行中'}
                            {runProgress ? ` · 第 ${runProgress.current}/${runProgress.total} 步` : ''}
                            {runStartedAt !== null && <> · 已用时 <RunElapsed key={runStartedAt} startedAt={runStartedAt} /></>}
                          </span>
                        </span>
                      )}
                    </p>
                  </div>
                  <span className="automation-flow-summary">{isRunning && runProgress ? `${runProgress.current}/${runProgress.total}` : `${taskFlow.filter(t => t.enabled).length}/${taskFlow.length}`}</span>
                  <span className="sr-only" aria-live="polite">{sortAnnouncement}</span>
                </div>

                <Skeleton
                  name="automation-sequence"
                  loading={!taskFlowLoaded && !taskFlow.length}
                  className="boneyard-shrink"
                  fixture={(
                    <div className="automation-sequence-list">
                      {AVAILABLE_TASKS.slice(0, 5).map((task, idx) => (
                        <div key={task.id} className="automation-sequence-item">
                          <span className="automation-sequence-drag min-h-11 min-w-11" aria-hidden="true"><GripVertical size={18} strokeWidth={1.8} /></span>
                          <div className="automation-sequence-select">
                            <span className="automation-sequence-node">{task.icon}</span>
                            <span className="automation-sequence-copy">
                              <span className="automation-sequence-title-row">
                                <strong>{task.name}</strong>
                                <span className="automation-sequence-step">{String(idx + 1).padStart(2, '0')}</span>
                              </span>
                              <small>{task.description}</small>
                            </span>
                          </div>
                          <span className="automation-sequence-enabled"><Switch compact checked onChange={() => {}} label={task.name} /></span>
                          <span className="automation-sequence-delete min-h-11 min-w-11" aria-hidden="true"><Trash2 size={14} strokeWidth={1.9} /></span>
                        </div>
                      ))}
                    </div>
                  )}
                >
                  {!taskFlowLoaded && !taskFlow.length ? (
                    <span className="sr-only">任务流程加载中</span>
                  ) : !taskFlow.length ? (
                    <EmptyState className="automation-sequence-empty" compact icon={<ListPlus size={20} strokeWidth={1.8} />} title="流程为空" description="使用下方入口添加任务" />
                  ) : (
                    <SpringLayoutGroup id="automation-sequence-list" inherit={false}>
                      <div className="automation-sequence-list">
                        <AnimatePresence initial={false}>
                        {taskFlow.map((task, index) => {
                          const isCur = isRunning && currentStep === index
                          const rr = runResultById.get(task.id)
                          const raw = typeof rr?.state === 'string' ? rr.state : typeof rr?.status === 'string' ? rr.status : null
                          const settled = raw === 'success' || raw === 'failed' || raw === 'skipped' || raw === 'stopped' ? raw : null
                          const state = settled || (isCur ? 'running' : isRunning && task.enabled && currentStep > index ? 'completed' : 'idle')
                          const isDone = state !== 'idle' && state !== 'running'
                          const label = state === 'failed' ? '失败' : state === 'skipped' ? '已跳过' : state === 'stopped' ? '已终止' : state === 'running' ? '正在执行' : state === 'completed' ? '已完成' : task.description
                          const isSel = activeTaskId === task.id
                          return (
                            <motion.div
                              key={task.id}
                              layout={!shouldReduceMotion && draggedIndex === null && !isWindowResizing ? 'position' : false}
                              initial={shouldReduceMotion ? false : { opacity: 0, y: -6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: -16 }}
                              transition={reflowTransition}
                              ref={n => { if (n) sequenceItemRefs.current.set(task.id, n); else sequenceItemRefs.current.delete(task.id) }}
                              className={`automation-sequence-item${isSel ? ' is-selected' : ''}${isCur ? ' is-current' : ''}${isDone ? ' is-completed' : ''}${!task.enabled ? ' is-disabled' : ''}${draggedIndex === index ? ' is-dragging' : ''}`}
                              data-selected={isSel ? 'true' : 'false'} data-execution-state={isCur ? 'running' : isDone ? 'completed' : 'idle'}
                              onPointerDown={e => { if (e.pointerType !== 'touch' && !(e.target as HTMLElement).closest('[data-drag-ignore]')) handleSortPointerDown(e, task.id) }}
                            >
                            <button type="button" onPointerDown={e => handleSortPointerDown(e, task.id)} onKeyDown={e => handleSortKeyDown(e, task.id)} className={`automation-sequence-drag touch-none${isRunning ? ' is-placeholder' : ''}`} title={isRunning ? '执行期间不能排序' : '拖动排序，或使用上下方向键调整'} aria-label={`调整${task.name}顺序，当前第 ${index + 1} 位`} disabled={isRunning}><GripVertical size={15} strokeWidth={1.8} /></button>
                            <button type="button" className="automation-sequence-select" onPointerDown={() => { suppressSelectClickRef.current = false }} onClick={() => { if (suppressSelectClickRef.current) { suppressSelectClickRef.current = false; return }; selectTaskForEditing(task.id) }} aria-controls="automation-task-editor" aria-pressed={isSel} aria-current={isCur ? 'step' : undefined}>
                              <span className="automation-sequence-node" aria-hidden="true">
                                <AnimatePresence initial={false} mode="wait">
                                  <motion.span key={state} initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }} transition={snappyTransition}>
                                    {state === 'failed' ? <AlertTriangle size={14} strokeWidth={2.4} /> : state === 'skipped' || state === 'stopped' ? <Minus size={14} strokeWidth={2.4} /> : isDone ? <Check size={14} strokeWidth={2.5} /> : isCur ? <LoaderCircle className="automation-sequence-progress" size={15} strokeWidth={2.2} /> : (task.icon ?? String(index + 1).padStart(2, '0'))}
                                  </motion.span>
                                </AnimatePresence>
                              </span>
                              <span className="automation-sequence-copy">
                                <span className="automation-sequence-title-row">
                                  <TruncatedText as="strong" tooltip={task.name}>{task.name}</TruncatedText>
                                  <span className="automation-sequence-step" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                                </span>
                                <TruncatedText as="small" tooltip={label}>{label}</TruncatedText>
                              </span>
                            </button>
                            <span className="automation-sequence-enabled" data-drag-ignore>
                              <Switch compact checked={task.enabled} onChange={() => toggleTaskEnabled(index)} disabled={isRunning} label={`${task.name}启用状态`} />
                            </span>
                            {state === 'failed' ? (
                              <span className="automation-completed-mark" role="img" aria-label="失败" title="失败"><AlertTriangle size={13} strokeWidth={2.6} aria-hidden="true" /></span>
                            ) : state === 'skipped' || state === 'stopped' ? (
                              <span className="automation-completed-mark" role="img" aria-label={label} title={label}><Minus size={13} strokeWidth={2.6} aria-hidden="true" /></span>
                            ) : isDone ? (
                              <span className="automation-completed-mark" role="img" aria-label="已完成" title="已完成"><Check size={13} strokeWidth={2.6} aria-hidden="true" /></span>
                            ) : !isCur ? (
                              <button type="button" onClick={() => removeTaskFromFlow(index)} disabled={isRunning} className="automation-sequence-delete min-h-11 min-w-11" data-drag-ignore title="删除任务" aria-label={`删除${task.name}`}><Trash2 size={14} strokeWidth={1.9} /></button>
                            ) : null}
                            </motion.div>
                          )
                        })}
                        </AnimatePresence>
                      </div>
                    </SpringLayoutGroup>
                  )}
                </Skeleton>

                <SpringPresence show={Boolean(lastDeletedTask)} preset="collapse" spring="collapse" presenceKey="automation-deleted-task">
                  {lastDeletedTask ? (
                    <div className="mx-3.5 flex min-h-11 items-center justify-between gap-4 border-t border-[var(--app-border)] text-xs text-secondary sm:mx-4" role="status">
                      <span className="min-w-0 truncate">已删除“{lastDeletedTask.task.name}”</span>
                      <button type="button" onClick={restoreDeletedTask} disabled={isRunning} className="min-h-11 shrink-0 rounded-[var(--app-radius-sm)] px-2 font-medium text-[var(--app-accent-strong)] transition-colors hover:bg-[var(--app-accent-soft)] active:bg-[var(--app-accent-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-40">恢复</button>
                    </div>
                  ) : null}
                </SpringPresence>

                <div className="automation-sequence-footer">
                  <div className={`automation-sequence-actions${isRunning ? ' is-running' : ''}`}>
                    {!isRunning && (
                      <div className="automation-task-select-shell">
                        <GlassSelectWithFill
                          label={<span className="sr-only">添加任务</span>} placeholder="添加任务" value={null} disabled={isRunning} className="automation-task-select !w-full !gap-0"
                          onValueChange={(v: string | null) => { const t = AVAILABLE_TASKS.find(c => c.id === v); if (t) addTaskToFlow(t) }}
                          options={AVAILABLE_TASKS.map(t => {
                            const cnt = taskFlow.filter(f => f.commandId === t.id).length
                            return { value: t.id, label: <span className="automation-task-select-option"><span className="automation-task-select-name">{t.name}</span>{cnt > 0 && <span className="automation-task-select-count">已添加 {cnt}</span>}</span> }
                          })}
                        />
                      </div>
                    )}
                    <div className="automation-sequence-run-slot">
                      {!(isRunning && isStopping) && (
                        <Button onClick={executeTaskFlow} disabled={!automationAvailable || isRunning || isStopping || !taskFlow.some(t => t.enabled)} title={!automationAvailable ? unavailableMessage : undefined} loading={isRunning} loadingText="执行中" statusKey={isRunning ? 'running' : 'ready'} variant="primary" className={`automation-run-button w-full justify-center whitespace-nowrap${isRunning ? ' is-running' : ''}`} icon={<Play size={16} fill="currentColor" aria-hidden="true" />}>立即执行</Button>
                      )}
                      {isRunning && (
                        <Button onClick={stopTaskFlow} disabled={isStopping} loading={isStopping} loadingText="正在终止" statusKey={isStopping ? 'stopping' : 'stop-ready'} variant={isStopping ? 'secondary' : 'danger'} className={`automation-stop-button w-full justify-center whitespace-nowrap${isStopping ? ' is-stopping' : ''}`} icon={<Square size={14} fill="currentColor" />}>终止执行</Button>
                      )}
                    </div>
                  </div>
                </div>
              </SmoothPanel>

              <SmoothPanel className="automation-recent-panel" surfaceClassName="automation-recent-surface" role="region" aria-label="最近执行结果">
                {(() => {
                  const hasFailure = Boolean(lastExecutionSummary && executionSummaryHasFailure(lastExecutionSummary))
                  const isAllSkipped = Boolean(lastExecutionSummary && !hasFailure && lastExecutionSummary.skippedCount > 0 && lastExecutionSummary.successCount === 0)
                  const recentTone = hasFailure ? 'is-danger' : isAllSkipped ? 'is-neutral' : 'is-success'
                  const durationSec = lastExecutionSummary ? Math.max(1, Math.round(lastExecutionSummary.durationMs / 1000)) : 0
                  const durationLabel = durationSec >= 60 ? keepNumberWithUnit(`${Math.floor(durationSec / 60)} 分 ${durationSec % 60} 秒`) : keepNumberWithUnit(`${durationSec} 秒`)
                  const totalSteps = lastExecutionSummary ? lastExecutionSummary.successCount + lastExecutionSummary.failedCount + lastExecutionSummary.skippedCount : 0
                  const summaryHeadline = lastExecutionSummary
                    ? keepNumberWithUnit(formatExecutionActionSummary(lastExecutionSummary.actions) || (lastExecutionSummary.failedCount > 0 ? `${lastExecutionSummary.failedCount} 项任务执行失败` : lastExecutionSummary.skippedCount > 0 ? `${lastExecutionSummary.skippedCount} 项任务已跳过` : '任务流程执行完成'))
                    : ''
                  const stageSummaries = lastExecutionSummary?.summaries.filter(s => s.stage || s.drops) ?? []

                  return (
                    <>
                      <div className="automation-recent-heading">
                        <div className="min-w-0">
                          <h3><Activity size={16} strokeWidth={1.8} aria-hidden="true" /><span><CjkText>最近执行</CjkText></span></h3>
                          <p className="tabular-nums">
                            {lastExecutionSummary
                              ? `${totalSteps > 0 ? keepNumberWithUnit(`共 ${totalSteps} 项 · `) : ''}耗时 ${durationLabel}`
                              : '完成一次流程后在这里汇总结果'}
                          </p>
                        </div>
                        {lastExecutionSummary && hasExecDetails && (
                          <button
                            type="button"
                            onClick={() => setExecutionDetailsOpen(o => !o)}
                            aria-expanded={executionDetailsOpen}
                            aria-label={executionDetailsOpen ? '收起执行详情' : '展开执行详情'}
                            title={executionDetailsOpen ? '收起详情' : '展开详情'}
                            className="automation-recent-toggle"
                          >
                            <span>{executionDetailsOpen ? '收起' : '详情'}</span>
                            <ChevronDown size={13} strokeWidth={2.2} className={`automation-recent-toggle-chevron${executionDetailsOpen ? ' is-open' : ''}`} aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {lastExecutionSummary ? (
                        <div className="automation-recent-body app-single-screen-scroll">
                          <div className={`automation-recent-hero ${recentTone}`}>
                            <span className={`automation-recent-hero-icon ${recentTone}`} aria-hidden="true">
                              {hasFailure
                                ? <AlertTriangle size={15} strokeWidth={2.1} />
                                : isAllSkipped
                                  ? <CircleMinus size={15} strokeWidth={2.1} />
                                  : <CheckCircle2 size={15} strokeWidth={2.1} />}
                            </span>
                            <div className="automation-recent-hero-copy">
                              <p className="automation-recent-hero-title">{summaryHeadline}</p>
                              <div className="automation-recent-metrics tabular-nums">
                                <span className="automation-recent-metric is-success">
                                  <span className="automation-recent-metric-dot" aria-hidden="true" />
                                  成功 {lastExecutionSummary.successCount}
                                </span>
                                {lastExecutionSummary.failedCount > 0 && (
                                  <span className="automation-recent-metric is-danger">
                                    <span className="automation-recent-metric-dot" aria-hidden="true" />
                                    失败 {lastExecutionSummary.failedCount}
                                  </span>
                                )}
                                {lastExecutionSummary.skippedCount > 0 && (
                                  <span className="automation-recent-metric is-neutral">
                                    <span className="automation-recent-metric-dot" aria-hidden="true" />
                                    跳过 {lastExecutionSummary.skippedCount}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <SpringPresence show={Boolean(executionDetailsOpen && hasExecDetails)} preset="collapse" spring="collapse" presenceKey="exec-details">
                            <div className="automation-recent-details">
                              {stageSummaries.length > 0 && (
                                <div className="automation-recent-group">
                                  {stageSummaries.map((s, i) => (
                                    <div key={`${s.task}-${s.stage || i}`} className="automation-recent-stage-row">
                                      <div className="automation-recent-stage-top">
                                        <span className="automation-recent-stage-name">{s.stage || s.task}</span>
                                        <div className="automation-recent-stage-meta tabular-nums">
                                          {s.times && <span>{keepNumberWithUnit(`${s.times} 次`)}</span>}
                                          {s.duration && <span>{s.duration}</span>}
                                        </div>
                                      </div>
                                      {s.drops && <p className="automation-recent-stage-drops">{s.drops}</p>}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {lastExecutionSummary.actions?.length > 0 && (
                                <div className="automation-recent-group">
                                  {lastExecutionSummary.actions.map((a, i) => (
                                    <div key={`${a.action}-${a.task}-${i}`} className="automation-recent-action-row">
                                      <span className={`automation-recent-row-icon is-${a.status}`} aria-hidden="true">
                                        {a.status === 'success'
                                          ? <CheckCircle2 size={13} strokeWidth={2.2} />
                                          : a.status === 'skipped'
                                            ? <CircleMinus size={13} strokeWidth={2.2} />
                                            : <AlertTriangle size={13} strokeWidth={2.2} />}
                                      </span>
                                      <span className="automation-recent-row-text">{a.message}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {lastExecutionSummary.reports.length > 0 && (
                                <div className="automation-recent-group">
                                  {lastExecutionSummary.reports.map((r, i) => (
                                    <div key={`${r.provider}-${r.stage || i}-${i}`} className="automation-recent-action-row">
                                      <span className={`automation-recent-row-icon ${r.status === 'success' ? 'is-success' : 'is-warning'}`} aria-hidden="true">
                                        {r.status === 'success' ? <CheckCircle2 size={13} strokeWidth={2.2} /> : <AlertTriangle size={13} strokeWidth={2.2} />}
                                      </span>
                                      <span className="automation-recent-row-text">{r.message}{r.stage ? ` · ${r.stage}` : ''}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {unmergedErrors.map((e, i) => (
                                <p key={`${typeof e === 'string' ? e : e.task}-${i}`} className="automation-recent-callout is-danger">
                                  <AlertTriangle size={13} className="mt-0.5 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                                  <span>{typeof e === 'string' ? e : `${e.task}：${e.error}`}</span>
                                </p>
                              ))}

                              {lastExecutionSummary.warnings.map((w, i) => (
                                <p key={`${w}-${i}`} className="automation-recent-callout is-warning">
                                  <AlertTriangle size={13} className="mt-0.5 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                                  <span>{w}</span>
                                </p>
                              ))}
                            </div>
                          </SpringPresence>
                        </div>
                      ) : (
                        <div className="automation-recent-empty">
                          <strong className="automation-recent-empty-title">暂无执行记录</strong>
                          <span className="automation-recent-empty-desc">点击上方「立即执行」或等待定时运行</span>
                        </div>
                      )}
                    </>
                  )
                })()}
              </SmoothPanel>
            </SpringReflow>

            <SpringReflow ref={editorColumnRef} id="automation-task-editor" className="automation-editor-column" tabIndex={-1} layoutDependency={workspaceReflowKey}>
              <SmoothPanel className="automation-editor-panel" surfaceClassName="automation-editor-surface">
                <div className="automation-editor-heading">
                  <div>
                    <h3><SlidersHorizontal size={16} strokeWidth={1.8} aria-hidden="true" /><span><CjkText>任务配置</CjkText></span></h3>
                    <p>选择流程步骤后调整参数</p>
                  </div>
                  {activeTaskId && <span>{String(taskFlow.findIndex(t => t.id === activeTaskId) + 1).padStart(2, '0')}</span>}
                </div>
                <Skeleton
                  name="automation-editor"
                  loading={!taskFlowLoaded && !activeTaskId}
                  className="boneyard-fill"
                  fixture={(
                    <div className="automation-editor-content">
                      <div className="automation-param-fields is-grouped">
                        {['关卡计划', '理智药数量', '源石数量', '掉落识别'].map(label => (
                          <div key={label} className="automation-param-field">
                            <span className="automation-param-label">{label}</span>
                            <div className="h-11 w-full rounded-xl surface-soft" />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                >
                  {!taskFlowLoaded && !activeTaskId ? null : !activeTaskId ? (
                    <EmptyState className="automation-editor-empty" compact icon={<SlidersHorizontal size={22} strokeWidth={1.7} />} title="暂无可配置任务" description="先从任务流程中添加一个任务" />
                  ) : (
                    <div className="automation-editor-content app-single-screen-scroll">
                    <SpringPanelTransition panelKey={activeTaskId} spring="presence">
                    {taskFlow.filter(t => t.id === activeTaskId).map(task => {
                      const index = taskFlow.findIndex(i => i.id === task.id)
                      const dis = isRunning || !task.enabled
                      const connFb = connectionStatus[task.id]
                      const isTesting = testingConnectionTaskId === task.id
                      const fields = task.paramFields ?? []
                      const grouped = fields.length > 0 && fields.every(f => f.type === 'select' || f.type === 'text' || f.type === 'number')
                      const fac = Array.isArray(task.params.facility) ? task.params.facility : []

                      return (
                        <div key={task.id} className={`automation-task-editor${currentStep === index ? ' is-current' : ''}${!task.enabled ? ' is-disabled' : ''}`}>
                          {fields.length > 0 && (
                            <div className={`automation-param-fields${grouped ? ' is-grouped' : ''}`}>
                              {fields.map(field => {
                                const visible = !(field.visibleWhen && String(task.params[field.visibleWhen.key] ?? '') !== String(field.visibleWhen.value))
                                  && !(field.hiddenWhen && String(task.params[field.hiddenWhen.key] ?? '') === String(field.hiddenWhen.value))
                                const isConditional = Boolean(field.visibleWhen || field.hiddenWhen)
                                const fid = `automation-${task.id}-${field.key}`
                                const span = field.span ?? (field.type === 'multi-stages' || field.type === 'facility-select' || field.type === 'stage-with-times' ? 'full' : 'half')
                                const fieldBody = visible ? (
                                  <>
                                    {field.type === 'checkbox' ? (
                                      <label htmlFor={fid} className="group flex min-h-11 cursor-pointer items-center space-x-2 text-sm text-secondary">
                                        <CheckboxField id={fid} checked={Boolean(task.params[field.key])} onChange={v => updateTaskParam(index, field.key, v)} disabled={dis} />
                                        <span className="group-hover:text-[var(--app-accent)] transition-colors">{field.label}</span>
                                      </label>
                                    ) : field.type === 'multi-stages' ? (
                                      <AutomationStageEditor field={field} fieldId={fid} task={task} taskIndex={index} isRunning={isRunning} onUpdate={updateTaskParam} onSuccess={showSuccess} onError={showError} />
                                    ) : field.type === 'stage-with-times' ? (
                                      <div className="flex items-center space-x-2">
                                        <label htmlFor={fid} className="automation-field-label w-20 whitespace-nowrap">{field.label}</label>
                                        <div className="flex flex-1 max-w-[280px] items-center gap-2">
                                          <Input id={fid} type="text" value={toTextInputValue(task.params[field.key])} onChange={v => updateTaskParam(index, field.key, v)} placeholder={field.placeholder} disabled={dis} clearLabel="清空关卡" className="min-w-0 flex-1" />
                                          <Input id={`${fid}-times`} type="number" aria-label={`${field.label}执行次数`} value={task.params.times || ''} onChange={v => updateTaskParam(index, 'times', v)} placeholder="" disabled={dis} clearable={false} className="w-20 shrink-0" inputClassName="text-center tabular-nums" min="0" />
                                          <div className="hidden flex-col self-stretch overflow-hidden rounded-xl border border-[var(--app-border)] min-[900px]:flex">
                                            <button type="button" onClick={() => updateTaskParam(index, 'times', String((Number(task.params.times) || 0) + 1))} disabled={dis} className="flex-1 px-1.5 bg-[var(--app-surface-muted)] hover:bg-[var(--app-border-subtle)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center rounded-tr-xl" aria-label={`增加${field.label}执行次数`}><ChevronUp className="w-3 h-3 text-tertiary" aria-hidden="true" /></button>
                                            <div className="w-full h-px bg-[var(--app-border)]" />
                                            <button type="button" onClick={() => { const v = Number(task.params.times) || 0; if (v > 0) updateTaskParam(index, 'times', String(v - 1)) }} disabled={dis} className="flex-1 px-1.5 bg-[var(--app-surface-muted)] hover:bg-[var(--app-border-subtle)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center rounded-br-xl" aria-label={`减少${field.label}执行次数`}><ChevronDown className="w-3 h-3 text-tertiary" aria-hidden="true" /></button>
                                          </div>
                                        </div>
                                      </div>
                                    ) : field.type === 'star-select' ? (
                                      <fieldset>
                                        <legend className="automation-field-label mb-2 block">{field.label}</legend>
                                        <div className="flex items-center space-x-2 flex-wrap">
                                          {[3, 4, 5, 6].map(star => {
                                            const cur = toNumberArray(task.params[field.key])
                                            const oid = `${fid}-${star}`
                                            return (
                                              <label key={star} htmlFor={oid} className="group flex min-h-11 cursor-pointer items-center space-x-1 text-sm text-secondary">
                                                <CheckboxField id={oid} checked={cur.includes(star)} onChange={v => updateTaskParam(index, field.key, v ? [...cur, star].sort() : cur.filter(s => s !== star))} disabled={dis} />
                                                <span className="group-hover:text-[var(--app-accent)] transition-colors flex items-center space-x-1"><span>{star}</span><StarFilled className="w-3.5 h-3.5 brand-text" aria-hidden="true" /></span>
                                              </label>
                                            )
                                          })}
                                        </div>
                                        <SpringPresence show={task.id === 'recruit' && field.key === 'select' && Array.isArray(task.params.select) && task.params.select.includes(6)} preset="collapse" spring="collapse" presenceKey={`recruit-6star-${task.id}`}>
                                          <div className="mt-2 rounded-xl px-3 py-2 text-xs brand-chip">已开启 6 星自动公招：遇到高级资深干员等高价值标签时，会优先保留并自动选择。</div>
                                        </SpringPresence>
                                      </fieldset>
                                    ) : field.type === 'facility-select' ? (
                                      <fieldset>
                                        <legend className="automation-field-label mb-2 block">{field.label}</legend>
                                        <div className="automation-facility-grid grid grid-cols-2 gap-2">
                                          {FACILITY_OPTIONS.map(f => {
                                            const cur = toStringArray(task.params[field.key])
                                            const oid = `${fid}-${f.value}`
                                            return (
                                              <div key={f.value} className="min-w-0">
                                                <label htmlFor={oid} className="group flex min-h-11 cursor-pointer items-center space-x-1 text-sm text-secondary">
                                                  <CheckboxField id={oid} checked={cur.includes(f.value)} onChange={v => updateTaskParam(index, field.key, v ? [...cur, f.value] : cur.filter(x => x !== f.value))} disabled={dis} />
                                                  <span className="group-hover:text-[var(--app-accent)] transition-colors">{f.label}</span>
                                                </label>
                                              </div>
                                            )
                                          })}
                                        </div>
                                      </fieldset>
                                    ) : field.type === 'expiry-medicine' ? (() => {
                                      const stored = task.params.expiryUnit
                                      const unit = stored === 'days' || stored === 'bottles' ? stored : Number(task.params.medicineExpireDays) > 0 ? 'days' : Number(task.params.expiringMedicine) > 0 ? 'bottles' : 'days'
                                      const activeKey = unit === 'bottles' ? 'expiringMedicine' : 'medicineExpireDays'
                                      return (
                                        <div className="automation-field-row">
                                          <label htmlFor={fid} className="automation-field-label">{field.label}</label>
                                          <div className="flex min-w-0 flex-1 items-center gap-2">
                                            <Input id={fid} type="number" min="0" value={toTextInputValue(task.params[activeKey])} placeholder="0" onChange={v => updateTaskParam(index, activeKey, v)} disabled={dis} clearable={false} className="min-w-0 flex-1" inputClassName="tabular-nums" />
                                            <div className="relative flex-none">
                                              <Select id={`${fid}-unit`} value={unit} onChange={v => updateTaskParams(index, [['expiryUnit', v], [v === 'bottles' ? 'medicineExpireDays' : 'expiringMedicine', 0]])} disabled={dis} aria-label={`${field.label}计量方式`} options={[{ value: 'days', label: '天' }, { value: 'bottles', label: '瓶' }]} className="automation-unit-select-field w-20 flex-none" />
                                            </div>
                                          </div>
                                        </div>
                                      )
                                    })() : field.type === 'select' ? (
                                      <div className="automation-field-row">
                                        <label htmlFor={fid} className="automation-field-label">{field.label}</label>
                                        <div className="automation-select-control">
                                          <Select
                                            id={fid} disabled={dis} className="min-w-0 flex-1"
                                            value={toTextInputValue(task.params[field.key]) || (Array.isArray(field.options) && field.options.length ? (typeof field.options[0] === 'object' ? field.options[0].value : field.options[0]) : '')}
                                            onChange={v => updateTaskParam(index, field.key, v)}
                                            options={(Array.isArray(field.options) ? field.options : []).map(o => typeof o === 'object' ? { value: String(o.value), label: String(o.label) } : { value: String(o), label: String(o) })}
                                          />
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="automation-field-row">
                                        <label htmlFor={fid} className="automation-field-label">{field.label}</label>
                                        {field.type === 'number' ? (
                                          <div className="flex min-w-0 flex-1 items-center gap-2">
                                            <Input id={fid} type="number" value={toTextInputValue(task.params[field.key])} onChange={v => updateTaskParam(index, field.key, v)} placeholder={field.placeholder} step={field.step} min={field.min} max={field.max} disabled={dis} clearable={false} className="min-w-0 flex-1" inputClassName="tabular-nums" />
                                            <div className="number-input-controls hidden min-[900px]:flex">
                                              <button type="button" disabled={dis} aria-label={`减少${field.label}`} onClick={() => { const step = Number(field.step) || 1; const raw = Math.max((Number(task.params[field.key]) || 0) - step, field.min !== undefined ? Number(field.min) : -Infinity); updateTaskParam(index, field.key, String(Number(raw.toFixed(4)))) }}><Minus size={14} strokeWidth={2.2} aria-hidden="true" /></button>
                                              <button type="button" disabled={dis} aria-label={`增加${field.label}`} onClick={() => { const step = Number(field.step) || 1; const raw = Math.min((Number(task.params[field.key]) || 0) + step, field.max !== undefined ? Number(field.max) : Infinity); updateTaskParam(index, field.key, String(Number(raw.toFixed(4)))) }}><Plus size={14} strokeWidth={2.2} aria-hidden="true" /></button>
                                            </div>
                                          </div>
                                        ) : (
                                          <Input id={fid} type="text" value={toTextInputValue(task.params[field.key])} onChange={v => updateTaskParam(index, field.key, v)} placeholder={field.placeholder} disabled={dis} clearLabel={`清空${field.label}`} className="min-w-0 flex-1" />
                                        )}
                                      </div>
                                    )}
                                    {field.helper && <p className="automation-field-helper"><Info size={13} strokeWidth={1.8} aria-hidden="true" /><span>{field.helper}</span></p>}
                                  </>
                                ) : null
                                return isConditional ? (
                                  <SpringPresence key={field.key} show={visible} preset="collapse" spring="collapse" className={`automation-param-field is-${field.type} is-${span}`} presenceKey={`field-${task.id}-${field.key}`}>
                                    {fieldBody}
                                  </SpringPresence>
                                ) : (
                                  <div key={field.key} className={`automation-param-field is-${field.type} is-${span}`}>
                                    {fieldBody}
                                  </div>
                                )
                              })}
                            </div>
                          )}

                          {task.commandId === 'fight' && (
                            <AdvancedDetails>
                              <div className="flex items-center gap-2">
                                <label htmlFor={`${task.id}-fight-client-type`} className="w-24 shrink-0 whitespace-nowrap text-sm text-secondary">闪退重启:</label>
                                <div className="automation-select-control min-w-0 flex-1">
                                  <Select id={`${task.id}-fight-client-type`} value={task.params.clientType || ''} onChange={v => updateTaskParam(index, 'clientType', v)} disabled={dis} options={[{ value: '', label: '不启用' }, ...CLIENT_TYPE_OPTIONS]} className="min-w-0 flex-1" />
                                </div>
                              </div>
                              <p className="text-xs text-tertiary">选择客户端后，游戏闪退时会自动重新启动。</p>
                              <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm text-secondary">
                                <CheckboxField checked={Boolean(task.params.DrGrandet)} onChange={v => updateTaskParam(index, 'DrGrandet', v)} disabled={dis} className="mt-0.5" />
                                <span><span className="block">葛朗台碎石模式</span><span className="mt-0.5 block text-xs text-tertiary">使用源石前等待自然恢复 1{'\u00A0'}点理智，尽量减少碎石浪费。</span></span>
                              </label>
                              <section className="space-y-2 border-t border-[var(--app-border)] pt-3">
                                <div className="flex items-center gap-2">
                                  <label htmlFor={`${task.id}-fight-server`} className="w-24 shrink-0 whitespace-nowrap text-sm text-secondary">掉落服务器:</label>
                                  <div className="automation-select-control min-w-0 flex-1">
                                    <Select id={`${task.id}-fight-server`} value={task.params.server || ''} onChange={v => updateTaskParam(index, 'server', v)} disabled={dis} options={[{ value: '', label: '自动' }, ...SERVER_OPTIONS]} className="min-w-0 flex-1" />
                                  </div>
                                </div>
                                <p className="text-xs text-tertiary">外服资源可能只接受 -1~6 倍代理</p>
                              </section>
                              {renderReportToggle(task, index, { flag: 'report_to_penguin', idKey: 'penguin_id', idSuffix: 'penguin-id', label: '汇报掉落至企鹅物流', idLabel: '用户 ID:', placeholder: '留空则匿名汇报', clearLabel: '清空用户 ID', wrapClass: 'space-y-2 border-t border-[var(--app-border)] pt-3' })}
                              {renderReportToggle(task, index, { flag: 'report_to_yituliu', idKey: 'yituliu_id', idSuffix: 'yituliu-id', label: '汇报掉落至一图流', idLabel: '用户 ID:', placeholder: '留空则匿名汇报', clearLabel: '清空用户 ID', wrapClass: 'space-y-2 border-t border-[var(--app-border)] pt-3' })}
                            </AdvancedDetails>
                          )}

                          {task.commandId === 'infrast' && (
                            <AdvancedDetails>
                              {fac.includes('Dorm') && (
                                <section className="space-y-2">
                                  <h4 className="text-xs font-semibold text-secondary"><CjkText>宿舍</CjkText></h4>
                                  <CheckboxRow checked={Boolean(task.params.dorm_notstationed_enabled)} onChange={v => updateTaskParam(index, 'dorm_notstationed_enabled', v)} disabled={dis} label="使用“未进驻”筛选" />
                                  <CheckboxRow checked={Boolean(task.params.dorm_trust_enabled)} onChange={v => updateTaskParam(index, 'dorm_trust_enabled', v)} disabled={dis} label="空位补入未满信赖干员" />
                                </section>
                              )}
                              {fac.includes('Reception') && (
                                <section className="space-y-2 border-t border-[var(--app-border)] pt-3">
                                  <h4 className="text-xs font-semibold text-secondary"><CjkText>会客室</CjkText></h4>
                                  <CheckboxRow checked={Boolean(task.params.reception_message_board)} onChange={v => updateTaskParam(index, 'reception_message_board', v)} disabled={dis} label="领取信息板信用" />
                                  <CheckboxRow checked={Boolean(task.params.reception_clue_exchange)} onChange={v => updateTaskParam(index, 'reception_clue_exchange', v)} disabled={dis} label="发起线索交流" />
                                  <CheckboxRow checked={Boolean(task.params.reception_send_clue)} onChange={v => updateTaskParam(index, 'reception_send_clue', v)} disabled={dis} label="自动赠送线索" />
                                </section>
                              )}
                              {fac.includes('Training') && (
                                <section className="space-y-2 border-t border-[var(--app-border)] pt-3">
                                  <h4 className="text-xs font-semibold text-secondary"><CjkText>训练室</CjkText></h4>
                                  <CheckboxRow checked={Boolean(task.params.continue_training)} onChange={v => updateTaskParam(index, 'continue_training', v)} disabled={dis} label="完成后继续专精" />
                                </section>
                              )}
                              <section className="space-y-2 border-t border-[var(--app-border)] pt-3">
                                <h4 className="text-xs font-semibold text-secondary"><CjkText>干员组合</CjkText></h4>
                                <div>
                                  <CheckboxRow checked={Boolean(task.params.fiammetta_recovery_enabled)} onChange={v => updateTaskParam(index, 'fiammetta_recovery_enabled', v)} disabled={dis} label="菲亚梅塔恢复" />
                                  <InfoHint text="第一轮宿舍优先配对菲亚梅塔；默认关闭" />
                                  <SpringPresence show={Boolean(task.params.fiammetta_recovery_enabled)} preset="collapse" spring="collapse" presenceKey={`fiammetta-${task.id}`}>
                                    <div className="mt-2 flex items-center gap-2 pl-6">
                                      <label htmlFor={`${task.id}-fiammetta-targets`} className="w-20 shrink-0 whitespace-nowrap text-sm text-secondary">恢复目标:</label>
                                      <Input id={`${task.id}-fiammetta-targets`} type="text" value={Array.isArray(task.params.fiammetta_targets) ? task.params.fiammetta_targets.join(',') : (task.params.fiammetta_targets || '')} onChange={v => updateTaskParam(index, 'fiammetta_targets', v)} placeholder="清流,可露希尔,但书" clearLabel="清空恢复目标" disabled={dis} className="min-w-0 flex-1" />
                                    </div>
                                    <InfoHint text="多个干员用逗号分隔；留空使用默认名单" className="mt-1.5 pl-6" />
                                  </SpringPresence>
                                </div>
                                {INFRAST_COMBO_TOGGLES.map(c => (
                                  <div key={c.key}>
                                    <CheckboxRow checked={Boolean(task.params[c.key])} onChange={v => updateTaskParam(index, c.key, v)} disabled={dis} label={c.label} />
                                    <InfoHint text={c.desc} />
                                  </div>
                                ))}
                              </section>
                            </AdvancedDetails>
                          )}

                          {task.commandId === 'recruit' && (
                            <AdvancedDetails>
                              <div className="flex items-center gap-2">
                                <label htmlFor={`${task.id}-extra-tags-mode`} className="w-20 shrink-0 whitespace-nowrap text-sm text-secondary">额外标签:</label>
                                <div className="automation-select-control min-w-0 flex-1">
                                  <Select id={`${task.id}-extra-tags-mode`} value={String(task.params.extra_tags_mode ?? 0)} onChange={v => updateTaskParam(index, 'extra_tags_mode', Number(v))} disabled={dis} options={[{ value: '0', label: '标准选择' }, { value: '1', label: '选满 3\u00A0个标签' }, { value: '2', label: '尽量多选高星标签' }]} className="min-w-0 flex-1" />
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <label htmlFor={`${task.id}-first-tags`} className="w-20 shrink-0 whitespace-nowrap text-sm text-secondary">三星首选:</label>
                                <Input id={`${task.id}-first-tags`} type="text" value={Array.isArray(task.params.first_tags) ? task.params.first_tags.join(',') : (task.params.first_tags || '')} onChange={v => updateTaskParam(index, 'first_tags', v)} placeholder="近卫干员,治疗" clearLabel="清空三星首选" disabled={dis} className="min-w-0 flex-1" />
                              </div>
                              <p className="text-xs text-tertiary">仅在三星组合中优先选择，多个标签用逗号分隔。</p>
                              <fieldset>
                                <legend className="mb-2 block text-sm text-secondary">招募时长:</legend>
                                <div className="grid gap-2">
                                  {[3, 4].map(star => {
                                    const k = String(star), tid = `${task.id}-recruitment-time-${star}`, rt = task.params.recruitment_time || { '3': 540, '4': 540 }
                                    return (
                                      <div key={star} className="flex min-w-0 items-center gap-2">
                                        <label htmlFor={tid} className="sr-only">{star}{'\u00A0'}星</label>
                                        <Input
                                          id={tid} type="number" start={<span className="font-medium text-primary">{star}{'\u00A0'}星</span>} end="分钟" clearable={false}
                                          value={rt[k] ?? 540} onChange={v => updateTaskParam(index, 'recruitment_time', { ...rt, [k]: v })}
                                          onBlur={e => { const n = Number(e.target.value); updateTaskParam(index, 'recruitment_time', { ...rt, [k]: Number.isFinite(n) ? Math.min(540, Math.max(60, Math.round(n / 10) * 10)) : 540 }) }}
                                          min="60" max="540" step="10" disabled={dis} className="w-full" inputClassName="text-right tabular-nums"
                                        />
                                      </div>
                                    )
                                  })}
                                </div>
                                <p className="mt-1.5 text-xs text-tertiary">可设置 60{'\u00A0'}至 540{'\u00A0'}分钟，按 10{'\u00A0'}分钟调整；五星和六星固定为 540{'\u00A0'}分钟。</p>
                              </fieldset>
                              <section className="space-y-2 border-t border-[var(--app-border)] pt-3">
                                <h4 className="text-xs font-semibold text-secondary"><CjkText>执行方式</CjkText></h4>
                                <div>
                                  <CheckboxRow checked={Boolean(task.params.calculationOnly)} onChange={v => updateTaskParam(index, 'calculationOnly', v)} disabled={dis} label="仅计算公招（不招募）" />
                                  <InfoHint text="发送 times=0、confirm=[]，只计算标签组合" />
                                </div>
                                <CheckboxRow checked={Boolean(task.params.set_time)} onChange={v => updateTaskParam(index, 'set_time', v)} disabled={dis} label="设置时间" />
                              </section>
                              <section className="space-y-2 border-t border-[var(--app-border)] pt-3">
                                <h4 className="text-xs font-semibold text-secondary"><CjkText>数据上报</CjkText></h4>
                                {renderReportToggle(task, index, { flag: 'report_to_penguin', idKey: 'penguin_id', idSuffix: 'penguin-id', label: '上报企鹅数据', idLabel: '企鹅 ID:', placeholder: '留空匿名上报', clearLabel: '清空企鹅 ID' })}
                                {renderReportToggle(task, index, { flag: 'report_to_yituliu', idKey: 'yituliu_id', idSuffix: 'yituliu-id', label: '上报一图流', idLabel: '一图流 ID:', placeholder: '留空匿名上报', clearLabel: '清空一图流 ID' })}
                                <div>
                                  <div className="flex items-center gap-2">
                                    <label htmlFor={`${task.id}-recruit-server`} className="w-20 shrink-0 whitespace-nowrap text-sm text-secondary">公招服务器:</label>
                                    <div className="automation-select-control min-w-0 flex-1">
                                      <Select id={`${task.id}-recruit-server`} value={task.params.server || 'CN'} onChange={v => updateTaskParam(index, 'server', v)} disabled={dis} options={SERVER_OPTIONS} className="min-w-0 flex-1" />
                                    </div>
                                  </div>
                                  <InfoHint text="影响公招数据上报的服务器判定" className="mt-1.5" />
                                </div>
                              </section>
                            </AdvancedDetails>
                          )}

                          {task.commandId === 'startup' && (
                            <div className="mt-4 pt-4 border-t border-[var(--app-border)]">
                              <Button
                                type="button" fullWidth size="md" variant="secondary" onClick={() => void testConnection(task.id)}
                                disabled={dis || testingConnectionTaskId !== null} loading={isTesting} loadingText="正在检查"
                                statusKey={isTesting ? 'testing' : connFb?.success ? 'success' : connFb ? 'error' : 'idle'}
                                icon={connFb?.success ? <CheckCircle2 size={16} strokeWidth={2.2} aria-hidden="true" /> : connFb ? <AlertTriangle size={16} strokeWidth={2.2} aria-hidden="true" /> : <Cable size={16} strokeWidth={2.1} aria-hidden="true" />}
                                aria-busy={isTesting} className={`automation-test-connection${isTesting ? ' is-testing' : ''}`}
                              >
                                {connFb ? '重新测试' : '测试连接'}
                              </Button>
                              <SpringPresence show={Boolean(connFb)} preset="collapse" spring="collapse" presenceKey={`conn-fb-${task.id}`}>
                                {connFb ? (
                                  <div
                                    className={`app-info-card mt-3 flex min-w-0 items-start gap-2 text-sm ${connFb.success ? 'status-success' : 'status-danger'}`}
                                    role={connFb.success ? 'status' : 'alert'} aria-live={connFb.success ? 'polite' : undefined}
                                  >
                                    {connFb.success ? <CheckCircle2 size={18} className="mt-0.5 shrink-0" strokeWidth={2.2} aria-hidden="true" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />}
                                    <span className="min-w-0 break-words leading-5">{connFb.message}</span>
                                  </div>
                                ) : null}
                              </SpringPresence>
                            </div>
                          )}
                        </div>
                      )
                    })}
                    </SpringPanelTransition>
                  </div>
                  )}
                </Skeleton>
              </SmoothPanel>
            </SpringReflow>

            <SpringReflow className="automation-support-column" layoutDependency={workspaceReflowKey}>
              <SpringCard className="automation-schedule-column" layoutDependency={workspaceReflowKey}>
                <SmoothPanel className="automation-schedule-panel" surfaceClassName="automation-schedule-surface">
                  <div className="automation-schedule-heading">
                    <div>
                      <h3><Clock3 size={16} strokeWidth={1.8} aria-hidden="true" /><span><CjkText>定时执行</CjkText></span></h3>
                      <p>按时间表自动运行流程</p>
                    </div>
                    <div className="automation-schedule-actions">
                      <Switch checked={scheduleEnabled} onChange={en => { setScheduleEnabled(en); autoSave(taskFlow, en, scheduleEntries) }} disabled={isRunning} label="定时执行" className="automation-section-switch" />
                    </div>
                  </div>
                  <div className="automation-schedule-scroll app-single-screen-scroll">
                    <SpringPresence show={scheduleEnabled} preset="collapse" spring="collapse" presenceKey="schedule-enabled">
                      <div className="automation-schedule-body">
                        <div className="automation-schedule-list-heading">
                          <span>执行时间</span>
                          <div className="automation-schedule-list-heading-actions">
                            <small aria-label={`已设置 ${scheduleEntries.length} 个执行时间`}>{scheduleEntries.length} 个</small>
                            <button type="button" onClick={addScheduleTime} disabled={isRunning || scheduleEntries.length >= 6} className="automation-schedule-add">
                              <span className="automation-schedule-add-plus" aria-hidden="true">+</span>
                              <span className="automation-schedule-add-text">新增定时</span>
                            </button>
                          </div>
                        </div>
                        <div className="automation-schedule-times">
                          {scheduleEntries.map((entry, idx) => (
                            <div key={`schedule-time-${idx}`} className={`automation-schedule-time-row${entry.enabled ? '' : ' is-disabled'}`}>
                              {scheduleEntries.length > 1 ? (
                                <IconButton icon={<CircleMinus size={22} strokeWidth={1.8} aria-hidden="true" />} variant="ghost" size="md" onClick={() => commitScheduleEntries(scheduleEntries.filter((_, i) => i !== idx))} disabled={isRunning} className="automation-schedule-remove min-h-11 min-w-11" title="删除时间点" aria-label={`删除第 ${idx + 1} 个时间点`} />
                              ) : <span className="automation-schedule-remove-placeholder" aria-hidden="true" />}
                              <button
                                type="button"
                                disabled={isRunning}
                                onClick={() => openScheduleTimePicker(idx)}
                                className="automation-schedule-time-trigger min-h-11"
                                aria-label={`编辑第 ${idx + 1} 个执行时间，当前 ${entry.time}`}
                              >
                                <span className="automation-schedule-time-value tabular-nums">{entry.time}</span>
                                <ChevronRight size={14} strokeWidth={2.2} className="automation-schedule-time-chevron" aria-hidden="true" />
                              </button>
                              <div className="automation-schedule-time-enable">
                                <span className="automation-schedule-time-enable-label" aria-hidden="true">开启</span>
                                <Switch checked={entry.enabled} onChange={en => updateScheduleTimeEnabled(idx, en)} disabled={isRunning} label={`第 ${idx + 1} 个执行时间开启`} compact className="automation-schedule-time-switch" />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </SpringPresence>
                    <SpringPresence show={!scheduleEnabled} preset="collapse" spring="collapse" presenceKey="schedule-disabled">
                      <div className="automation-schedule-empty"><strong>定时运行已关闭</strong><p>打开右上角开关后设置执行时间</p></div>
                    </SpringPresence>
                  </div>
                </SmoothPanel>
              </SpringCard>
              <SpringCard className="automation-notification-column" layoutDependency={workspaceReflowKey}>
                <SmoothPanel className="automation-notification-card" surfaceClassName="automation-notification-surface"><NotificationSettings /></SmoothPanel>
              </SpringCard>
            </SpringReflow>
          </div>
          </SpringLayoutGroup>
        </div>
      </div>

      {dragGhost && dragGhostTask && dragGhostIndex >= 0 && (
        <AutomationDragGhost ref={dragGhostHandleRef} task={dragGhostTask} index={dragGhostIndex} width={dragGhost.width} height={dragGhost.height} initialX={dragGhost.initialX} initialY={dragGhost.initialY} />
      )}

      <Modal
        isOpen={schedulePickerOpen}
        onClose={() => setSchedulePickerOpen(false)}
        title={schedulePickerTarget === 'add' ? '新增定时' : '选择执行时间'}
        size="sm"
        footer={(
          <>
            <Button type="button" variant="secondary" onClick={() => setSchedulePickerOpen(false)}>取消</Button>
            <Button type="button" variant="primary" onClick={saveScheduleDraftTime} disabled={isRunning || isDuplicateDraftTime}>
              {schedulePickerTarget === 'add' ? '添加' : '确定'}
            </Button>
          </>
        )}
      >
        <div className="automation-schedule-picker" data-base-ui-swipe-ignore="">
          <div className="automation-schedule-picker-labels" aria-hidden="true">
            <span>小时</span>
            <span>分钟</span>
          </div>
          <div className="automation-schedule-picker-stage">
            <GlassDateReel
              key={schedulePickerSession}
              mode="time"
              hourCycle={24}
              minuteStep={1}
              value={scheduleDraftTime}
              onValueChange={next => {
                if (next && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(next)) setScheduleDraftTime(next)
              }}
              disabled={isRunning}
              intro={typeof IntersectionObserver !== 'undefined'}
              aria-label={schedulePickerTarget === 'add' ? '新增执行时间' : `第 ${schedulePickerTarget + 1} 个执行时间`}
              className="automation-schedule-reel"
            />
            <span className="automation-schedule-picker-colon" aria-hidden="true">:</span>
          </div>
          {isDuplicateDraftTime && (
            <p role="alert" className="automation-schedule-picker-warning">该执行时间已经存在，请选择其他时间</p>
          )}
        </div>
      </Modal>
    </>
  )
}
