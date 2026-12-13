import { useState, useEffect, useRef, useCallback } from 'react'
import '../styles/pages/roguelike.css'
import { GlassSegmented } from '@/components/glass'
import {
  SpringCard,
  SpringItem,
  SpringLayoutGroup,
  SpringPanelTransition,
  SpringPresence,
  SpringReflow,
} from '@/components/motion'
import { Check, Dices, Globe, Play, Square, X } from '@/icons'
import { maaApi, type RoguelikeProgressData, type TaskStatusData } from '../services/api'
import { PageHeader, Input, Select, Button, SmoothPanel, Switch, CjkText, TruncatedText, SwipeModePager } from './common'
import { CheckboxField } from '@/components/common/fields'
import { keepNumberWithUnit } from '../utils/typography'
import { useRunStore, useStatusStore } from '@/state'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { waitForTaskIdle } from '../utils/taskStatus'
import type { RoguelikeTask, RoguelikeAdvancedOption, RoguelikeTaskInputs, RoguelikeAdvancedParams, RoguelikeCoreChar } from '@/types/components'
import { useAutomationAvailability } from '../hooks/useBackendStatusMonitor'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import { useTaskRestoreMonitor } from '../hooks/useTaskRestoreMonitor'
import { useOwnedRunActive } from '../hooks/useOwnedRun'
import { createConfigSyncGate } from '../utils/configSync'
import { getRoguelikeModeChoices, getRoguelikeRoleChoices, getRoguelikeSquadChoices, isRoguelikeOptionVisible } from '../utils/roguelikeStrategy'

type RoguelikeMode = 'roguelike' | 'reclamation'
type RoguelikeUserConfig = { taskInputs: RoguelikeTaskInputs; advancedParams: RoguelikeAdvancedParams }

const SYNC_KEY = 'roguelikeConfigSyncPending'
const configSync = createConfigSyncGate()

const TASKS: RoguelikeTask[] = [
  { id: 'roguelike', name: '集成战略', command: 'roguelike', placeholder: '输入主题代号', hasAdvanced: true, description: '自动刷集成战略（肉鸽），支持多个主题' },
  { id: 'reclamation', name: '生息演算', command: 'reclamation', placeholder: '输入主题代号', hasAdvanced: true, description: '自动生息演算模式' },
]

const THEME_PRESETS: Record<RoguelikeMode, Array<{ value: string; label: string }>> = {
  roguelike: [
    { value: 'Phantom', label: '傀影' }, { value: 'Mizuki', label: '水月' }, { value: 'Sami', label: '萨米' },
    { value: 'Sarkaz', label: '萨卡兹' }, { value: 'JieGarden', label: '界园' }, { value: 'BlackFlow', label: '黑流树海' },
  ],
  reclamation: [{ value: 'Tales', label: '沙洲遗闻' }, { value: 'RelaunchAnchor', label: '重启锚点' }],
}

const THEME_LABEL_MAP: Record<string, string> = Object.fromEntries(
  [...THEME_PRESETS.roguelike, ...THEME_PRESETS.reclamation].map(t => [t.value, t.label]),
)

const BLACKFLOW_STRATEGY_LABELS: Record<string, string> = {
  baby_animal: '培育襁褓动物',
  investment: '投资路线',
  burn_with_investment: '投资后速通三层',
  burn: '速通三层',
  ending1: '第一结局',
  ending2: '第二结局',
  ending3: '第三结局',
}

const COLLECTIBLE_REWARDS = [
  { key: 'hot_water', label: '热水壶' }, { key: 'shield', label: '护盾' }, { key: 'ingot', label: '源石锭' },
  { key: 'hope', label: '希望' }, { key: 'random', label: '随机奖励' }, { key: 'key', label: '钥匙（水月）' },
  { key: 'dice', label: '骰子（水月）' }, { key: 'ideas', label: '2\u00A0构想（萨卡兹）' }, { key: 'ticket', label: '票券（界园）' },
]

const BLACKFLOW_REWARDS = [
  { value: 1, label: '未编号物' }, { value: 2, label: '调查预付款' }, { value: 4, label: '空间租赁' },
  { value: 8, label: '退行补偿' }, { value: 16, label: '林间代步' }, { value: 32, label: '巢寄生' },
  { value: 64, label: '襁褓天马' }, { value: 128, label: '襁褓骏鹰' }, { value: 256, label: '襁褓巨龙' },
  { value: 512, label: '襁褓九头蛇' }, { value: 1024, label: '襁褓白泽' }, { value: 2048, label: '襁褓金乌' },
]

const ROGUELIKE_OPTIONS: RoguelikeAdvancedOption[] = [
  { key: 'mode', label: '模式', type: 'select', options: [], helper: '主题限制由 MaaCore 校验' },
  { key: 'difficulty', label: '难度', type: 'number', placeholder: '-1', helper: '-1 表示不指定；黑流树海实托邦需要 6\u00A0以上' },
  { key: 'squad', label: '起始分队', type: 'select', options: [] },
  { key: 'roles', label: '职业组', type: 'select', options: [], defaultValue: '稳扎稳打' },
  { key: 'coreCharList', label: '开局干员（最多 3\u00A0位）', type: 'core-char-list', helper: '按顺位招募；三个位置职业不能相同，助战可逐位开启' },
  { key: 'collectibleModeCoreCharList', label: '准备局开局干员（模式 30003）', type: 'core-char-list', helper: '不填则沿用主开局干员列表', modes: ['30003'] },
  { key: 'coreChar', label: '开局干员（兼容字段）', type: 'text', placeholder: '留空自动选择', helper: '仅在未填写上方干员列表时使用' },
  { key: 'useSupport', label: '兼容字段使用助战', type: 'checkbox', helper: '仅作用于上方兼容字段' },
  { key: 'useNonfriendSupport', label: '允许非好友助战', type: 'checkbox' },
  { key: 'startCount', label: '运行次数', type: 'number', placeholder: '无限' },
  { key: 'stopAtBoss', label: '最终 Boss 前停止', type: 'checkbox', modes: ['0'] },
  { key: 'stopAtMaxLevel', label: '肉鸽等级满后停止', type: 'checkbox' },
  { key: 'investmentEnabled', label: '投资源石锭', type: 'checkbox' },
  { key: 'investmentsCount', label: '投资次数', type: 'number', placeholder: '无限' },
  { key: 'stopWhenInvestmentFull', label: '投资满后停止', type: 'checkbox' },
  { key: 'investmentWithMoreScore', label: '投资后购物', type: 'checkbox', helper: '仅模式 1', modes: ['1'] },
  { key: 'collectibleModeStartList', label: '凹开局奖励（模式 4）', type: 'collectible-start-list', helper: '仅模式 4；勾选希望凹到的开局奖励', modes: ['4'] },
  { key: 'startWithEliteTwo', label: '凹精二直升', type: 'checkbox', helper: '仅模式 4', modes: ['4'] },
  { key: 'onlyStartWithEliteTwo', label: '只凹精二直升', type: 'checkbox', helper: '仅模式 4 且开启精二直升', modes: ['4'], requires: { key: 'startWithEliteTwo' } },
  { key: 'refreshTraderWithDice', label: '骰子刷新商店', type: 'checkbox', helper: '仅水月主题', themes: ['Mizuki'] },
  { key: 'firstFloorFoldartal', label: '第一层目标密文版', type: 'text', placeholder: '如：惊讶', themes: ['Sami'] },
  { key: 'startFoldartalList', label: '开局目标密文板', type: 'text', placeholder: '多个用逗号分隔', helper: '仅萨米模式 4，需生活至上分队', themes: ['Sami'], modes: ['4'] },
  { key: 'expectedCollapsalParadigms', label: '目标坍缩范式', type: 'text', placeholder: '目空一些,睁眼瞎', helper: '仅萨米模式 5，多个用逗号分隔', themes: ['Sami'], modes: ['5'] },
  { key: 'useFoldartal', label: '使用密文板', type: 'checkbox', helper: '仅萨米主题', themes: ['Sami'] },
  { key: 'checkCollapsalParadigms', label: '检测坍缩范式', type: 'checkbox', helper: '仅萨米主题', themes: ['Sami'] },
  { key: 'doubleCheckCollapsalParadigms', label: '坍缩范式防漏检测', type: 'checkbox', themes: ['Sami'], requires: { key: 'checkCollapsalParadigms' } },
  { key: 'monthlySquadAutoIterate', label: '月度小队自动切换', type: 'checkbox', modes: ['6'] },
  { key: 'monthlySquadCheckComms', label: '参考月度小队通信', type: 'checkbox', modes: ['6'] },
  { key: 'deepExplorationAutoIterate', label: '深入调查自动切换', type: 'checkbox', modes: ['7'] },
  { key: 'collectibleModeShopping', label: '烧水时购物', type: 'checkbox', modes: ['4', '30003'] },
  { key: 'collectibleModeSquad', label: '烧水分队', type: 'text', placeholder: '默认与起始分队同步', modes: ['4', '30003'] },
  { key: 'collectibleModeRoles', label: '烧水职业组', type: 'text', placeholder: '默认与职业组同步', modes: ['4', '30003'] },
  { key: 'startWithSeed', label: '固定种子', type: 'text', placeholder: '留空不启用', helper: '仅萨卡兹投资模式', themes: ['Sarkaz'], modes: ['1'] },
  { key: 'findPlayTimeTarget', label: '常乐节点目标', type: 'select', themes: ['JieGarden'], modes: ['20001'], options: [{ value: '1', label: '令（掷地有声）' }, { value: '2', label: '黍（种因得果）' }, { value: '3', label: '年（三缺一）' }], helper: '仅界园模式 20001，必填' },
  { key: 'blackflowStrategy', label: '黑流树海策略', type: 'select', themes: ['BlackFlow'], options: [
    { value: '', label: '按模式自动推断' }, { value: 'baby_animal', label: '培育襁褓动物' }, { value: 'investment', label: '投资路线' },
    { value: 'burn_with_investment', label: '投资后速通三层' }, { value: 'burn', label: '速通三层' },
    { value: 'ending1', label: '第一结局' }, { value: 'ending2', label: '第二结局' }, { value: 'ending3', label: '第三结局' },
  ], helper: '仅刷等级模式 0；模式 30003 不读取' },
  { key: 'blackflowCultivationTarget', label: '培育目标', type: 'select', themes: ['BlackFlow'], modes: ['0'], options: [
    { value: 'swaddled_cat', label: '襁褓猫' }, { value: 'swaddled_feathered_serpent', label: '襁褓羽蛇' },
    { value: 'swaddled_dog', label: '襁褓狗' }, { value: 'swaddled_cerberus', label: '襁褓三头犬' },
  ], helper: '仅策略为培育襁褓动物时使用' },
  { key: 'blackflowStartAnimals', label: '模式 30003 襁褓动物', type: 'text', placeholder: 'swaddled_cat,swaddled_dog', helper: '0–2\u00A0项，羽蛇最多一项', modes: ['30003'] },
  { key: 'blackflowStartRewards', label: '模式 30003 开局奖励', type: 'blackflow-rewards', helper: '命中任意一项即完成目标局', modes: ['30003'] },
  { key: 'blackflowStartUtopia', label: '凹第一层实托邦', type: 'checkbox', helper: '难度 6\u00A0以上才会出现', modes: ['30003'] },
  { key: 'blackflowStartRewardPriority', label: '实托邦奖励优先级', type: 'text', placeholder: 'space_lease,unnumbered_item', helper: '凹实托邦时必填，多个用逗号分隔', modes: ['30003'] },
]

const RECLAMATION_OPTIONS: RoguelikeAdvancedOption[] = [
  { key: 'mode', label: '模式', type: 'select', defaultValue: '1', options: [
    { value: '0', label: '沙洲遗闻：刷繁荣度（无存档）' }, { value: '1', label: '沙洲遗闻：制作工具刷繁荣度' },
    { value: '16', label: '重启锚点：RA-1 精耕细作' }, { value: '32', label: '重启锚点：RA-15 圣聆初雪 60\u00A0杀' }, { value: '48', label: '重启锚点：RA-4 维什戴尔 Boss' },
  ], helper: '模式需与上方主题匹配' },
  { key: 'toolsToCraft', label: '制作工具名称', type: 'text', placeholder: '荧光棒,发电机', helper: '仅沙洲遗闻模式 1，多个用逗号分隔', modes: ['1'] },
  { key: 'clearStore', label: '完成后清空商店', type: 'checkbox', helper: '仅沙洲遗闻模式 0', modes: ['0'] },
  { key: 'incrementMode', label: '点击方式', type: 'select', options: [{ value: '0', label: '连点' }, { value: '1', label: '长按' }], helper: '仅沙洲遗闻' },
  { key: 'numCraftBatches', label: '制造轮数', type: 'number', placeholder: '16', helper: '仅沙洲遗闻', modes: ['1'] },
]

const STRING_FIELDS: Record<string, string> = {
  squad: 'squad', roles: 'roles', coreChar: 'core_char', firstFloorFoldartal: 'first_floor_foldartal',
  collectibleModeSquad: 'collectible_mode_squad', collectibleModeRoles: 'collectible_mode_roles',
  startWithSeed: 'start_with_seed', blackflowStrategy: 'blackflow_strategy', blackflowCultivationTarget: 'blackflow_cultivation_target',
}
const NUMBER_FIELDS: Record<string, string> = { difficulty: 'difficulty', startCount: 'starts_count', investmentsCount: 'investments_count', findPlayTimeTarget: 'find_playTime_target' }
const BOOLEAN_FIELDS: Record<string, string> = {
  useSupport: 'use_support', useNonfriendSupport: 'use_nonfriend_support', stopAtBoss: 'stop_at_final_boss',
  stopAtMaxLevel: 'stop_at_max_level', stopWhenInvestmentFull: 'stop_when_investment_full', investmentWithMoreScore: 'investment_with_more_score',
  startWithEliteTwo: 'start_with_elite_two', onlyStartWithEliteTwo: 'only_start_with_elite_two', refreshTraderWithDice: 'refresh_trader_with_dice',
  useFoldartal: 'use_foldartal', checkCollapsalParadigms: 'check_collapsal_paradigms', doubleCheckCollapsalParadigms: 'double_check_collapsal_paradigms',
  monthlySquadAutoIterate: 'monthly_squad_auto_iterate', monthlySquadCheckComms: 'monthly_squad_check_comms',
  deepExplorationAutoIterate: 'deep_exploration_auto_iterate', collectibleModeShopping: 'collectible_mode_shopping', blackflowStartUtopia: 'blackflow_start_utopia',
}
const LIST_FIELDS: Record<string, string> = {
  startFoldartalList: 'start_foldartal_list', expectedCollapsalParadigms: 'expected_collapsal_paradigms',
  blackflowStartAnimals: 'blackflow_start_animals', blackflowStartRewardPriority: 'blackflow_start_reward_priority',
}

const splitComma = (v: unknown): string[] => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : [])
const normalizeCoreChars = (v: unknown) => (Array.isArray(v) ? v : [])
  .filter(e => e && typeof e.name === 'string' && e.name.trim())
  .slice(0, 3)
  .map(e => ({ name: e.name.trim(), use_support: Boolean(e.use_support) }))

export default function RoguelikeTasks() {
  const currentRun = useRunStore(s => s.run)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [localExecActive, setLocalExecActive] = useState(false)
  const [roguelikeProgress, setRoguelikeProgress] = useState<RoguelikeProgressData | null>(null)
  const [progressDismissed, setProgressDismissed] = useState(false)
  const ownedRunActive = useOwnedRunActive({ taskTypes: ['roguelike'] })
  const isRunning = isSubmitting || ownedRunActive
  const [isStopping, setIsStopping] = useState(false)
  const stopInFlightRef = useRef(false)
  const stopRequestedRef = useRef(false)
  const execGenRef = useRef(0)
  const stopWaitCtrlRef = useRef<AbortController | null>(null)
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const setIsActiveStatus = useStatusStore(s => s.setActive)
  const { isAvailable: automationAvailable, unavailableMessage } = useAutomationAvailability()
  const [taskInputs, setTaskInputs] = useState<RoguelikeTaskInputs>(() => {
    try {
      const raw = localStorage.getItem('roguelikeTaskInputs')
      return raw ? JSON.parse(raw) as RoguelikeTaskInputs : {}
    } catch { return {} }
  })
  const [advancedParams, setAdvancedParams] = useState<RoguelikeAdvancedParams>(() => {
    try {
      const raw = localStorage.getItem('roguelikeAdvancedParams')
      return raw ? JSON.parse(raw) as RoguelikeAdvancedParams : {}
    } catch { return {} }
  })
  const [configLoaded, setConfigLoaded] = useState(false)
  const [configSyncError, setConfigSyncError] = useState<string | null>(null)
  const [isRetryingConfigSave, setIsRetryingConfigSave] = useState(false)
  const configRevRef = useRef(0)
  const skippedInitSaveRef = useRef(false)
  const lastFingerprintRef = useRef<string | null>(null)
  const hydratedRef = useRef(false)
  const [activeMode, setActiveMode] = useState<RoguelikeMode>('roguelike')

  useEffect(() => () => { execGenRef.current += 1; stopWaitCtrlRef.current?.abort() }, [])

  const isCurrentExec = (gen: number) => execGenRef.current === gen && !stopRequestedRef.current

  const syncConfig = useCallback((config: RoguelikeUserConfig, rev: number, token: string, announce = false) => configSync.enqueue(async () => {
    if (rev !== configRevRef.current || !configSync.isCurrent(SYNC_KEY, token)) return false
    try {
      const res = await maaApi.saveUserConfig('roguelike-tasks', config)
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      if (rev !== configRevRef.current || !configSync.isCurrent(SYNC_KEY, token)) return false
      configSync.clearPending(SYNC_KEY)
      setConfigSyncError(null)
      if (announce) setStatusMessage('肉鸽配置已同步', 'success')
      return true
    } catch (err) {
      if (rev !== configRevRef.current || !configSync.isCurrent(SYNC_KEY, token)) return false
      setConfigSyncError(`配置已保存在此设备，但尚未同步到服务器：${err instanceof Error && err.message ? err.message : '暂时无法连接服务器'}`)
      return false
    }
  }), [setStatusMessage])

  const handleStatusUpdate = useCallback((status: TaskStatusData) => {
    if (!status.roguelikeProgress) return
    setRoguelikeProgress(status.roguelikeProgress)
    if (status.isRunning && status.taskType === 'roguelike') setProgressDismissed(false)
  }, [])

  useTaskRestoreMonitor({
    taskType: 'roguelike', setRunning: setIsSubmitting, setActiveStatus: setIsActiveStatus, setStatusMessage,
    unreachableWarning: '暂时无法确认肉鸽任务状态，将继续重试；需要时可手动终止',
    onStatus: handleStatusUpdate,
  })

  useEffect(() => {
    if (!localExecActive) return undefined
    let cancelled = false, inFlight = false
    const controller = new AbortController()
    const timer = window.setInterval(async () => {
      if (cancelled || inFlight || document.hidden) return
      inFlight = true
      try {
        const res = await maaApi.getTaskStatus(controller.signal)
        if (!cancelled && res.success && res.data) handleStatusUpdate(res.data)
      } catch { /* silent */ } finally { inFlight = false }
    }, 2_500)
    return () => { cancelled = true; controller.abort(); window.clearInterval(timer) }
  }, [handleStatusUpdate, localExecActive])

  useEffect(() => {
    let cancelled = false
    if (hydratedRef.current) return () => { cancelled = true }
    const loadLocal = () => {
      let ok = false
      for (const [k, apply] of [['roguelikeTaskInputs', setTaskInputs], ['roguelikeAdvancedParams', setAdvancedParams]] as const) {
        const raw = localStorage.getItem(k)
        if (!raw) continue
        try { (apply as (v: unknown) => void)(JSON.parse(raw)); ok = true } catch { localStorage.removeItem(k) }
      }
      return ok
    }
    if (configSync.pendingToken(SYNC_KEY) !== null) {
      if (loadLocal()) { hydratedRef.current = true; setConfigSyncError('上次更改已保存在此设备，但尚未同步到服务器。'); setConfigLoaded(true); return () => { cancelled = true } }
      configSync.clearPending(SYNC_KEY)
    }
    void (async () => {
      try {
        const res = await maaApi.loadUserConfig<{ taskInputs?: RoguelikeTaskInputs; advancedParams?: RoguelikeAdvancedParams }>('roguelike-tasks')
        if (cancelled) return
        if (res.success && res.data) {
          if (res.data.taskInputs) { setTaskInputs(res.data.taskInputs); localStorage.setItem('roguelikeTaskInputs', JSON.stringify(res.data.taskInputs)) }
          if (res.data.advancedParams) { setAdvancedParams(res.data.advancedParams); localStorage.setItem('roguelikeAdvancedParams', JSON.stringify(res.data.advancedParams)) }
          return
        }
      } catch { if (cancelled) return }
      if (!cancelled) loadLocal()
    })().finally(() => { if (!cancelled) { hydratedRef.current = true; setConfigLoaded(true) } })
    return () => { cancelled = true }
  }, [setStatusMessage])

  useEffect(() => {
    if (!configLoaded) return
    const config: RoguelikeUserConfig = { taskInputs, advancedParams }
    const fp = JSON.stringify(config)
    if (!skippedInitSaveRef.current) { skippedInitSaveRef.current = true; lastFingerprintRef.current = fp; return }
    if (lastFingerprintRef.current === fp) return
    const rev = ++configRevRef.current, token = configSync.nextToken()
    localStorage.setItem('roguelikeTaskInputs', JSON.stringify(taskInputs))
    localStorage.setItem('roguelikeAdvancedParams', JSON.stringify(advancedParams))
    configSync.markPending(SYNC_KEY, token)
    const timer = window.setTimeout(() => { lastFingerprintRef.current = fp; void syncConfig(config, rev, token) }, 300)
    return () => window.clearTimeout(timer)
  }, [advancedParams, configLoaded, syncConfig, taskInputs])

  const retryConfigSave = async () => {
    if (isRetryingConfigSave) return
    const token = configSync.pendingToken(SYNC_KEY) ?? configSync.nextToken()
    configSync.markPending(SYNC_KEY, token)
    setIsRetryingConfigSave(true)
    try { await syncConfig({ taskInputs, advancedParams }, configRevRef.current, token, true) } finally { setIsRetryingConfigSave(false) }
  }

  const getOptions = (taskId: string): RoguelikeAdvancedOption[] => {
    if (taskId !== 'roguelike') return RECLAMATION_OPTIONS
    const theme = (taskInputs[taskId] || '').trim()
    return ROGUELIKE_OPTIONS.map(o =>
      o.key === 'mode' ? { ...o, options: getRoguelikeModeChoices(theme) }
      : o.key === 'squad' ? { ...o, options: getRoguelikeSquadChoices(theme) }
      : o.key === 'roles' ? { ...o, options: getRoguelikeRoleChoices(theme) }
      : o,
    )
  }

  const buildTaskConfig = (task: RoguelikeTask) => {
    const adv = advancedParams[task.id] || {}
    const theme = (taskInputs[task.id] || '').trim()
    if (!theme) throw new Error('请选择主题')
    const params: Record<string, unknown> = { theme }
    const modeDefault = task.id === 'reclamation' ? 1 : 0
    const mode = Number(adv.mode ?? modeDefault), modeKey = String(adv.mode ?? modeDefault)
    const optMap = new Map(getOptions(task.id).map(o => [o.key, o]))
    const isVis = (k: string) => isRoguelikeOptionVisible(optMap.get(k), theme, modeKey, adv)

    if (task.id === 'roguelike') {
      if (adv.mode !== undefined && adv.mode !== '' && !getRoguelikeModeChoices(theme).some(c => c.value === String(adv.mode))) {
        throw new Error('当前主题不支持所选模式，请重新选择')
      }
      params.mode = Number.isFinite(mode) ? mode : 0
      for (const [k, p] of Object.entries(STRING_FIELDS)) {
        const v = adv[k]
        if (isVis(k) && typeof v === 'string' && v.trim()) params[p] = v.trim()
      }
      if (isVis('roles') && !params.roles) params.roles = '稳扎稳打'
      for (const [k, p] of Object.entries(NUMBER_FIELDS)) {
        if (isVis(k) && adv[k] !== undefined && adv[k] !== '') { const n = Number(adv[k]); if (Number.isFinite(n)) params[p] = n }
      }
      for (const [k, p] of Object.entries(BOOLEAN_FIELDS)) if (isVis(k) && typeof adv[k] === 'boolean') params[p] = adv[k]
      params.investment_enabled = adv.investmentEnabled !== false
      for (const [k, p] of Object.entries(LIST_FIELDS)) {
        const list = splitComma(adv[k])
        if (isVis(k) && list.length) params[p] = list
      }
      if (isVis('blackflowStartAnimals') && Number(params.mode) === 30003) {
        const animals = splitComma(adv.blackflowStartAnimals)
        if (animals.length > 2) throw new Error('黑流树海襁褓动物最多选择 2 项')
        if (animals.filter(a => a === 'swaddled_feathered_serpent').length > 1) throw new Error('襁褓羽蛇最多选择 1 项')
        params.blackflow_start_animals = animals
      }
      const startList = adv.collectibleModeStartList
      if (isVis('collectibleModeStartList') && startList && typeof startList === 'object' && !Array.isArray(startList)) {
        params.collectible_mode_start_list = Object.fromEntries(COLLECTIBLE_REWARDS.map(r => [r.key, Boolean((startList as Record<string, boolean>)[r.key])]))
      }
      const rewards = Number(adv.blackflowStartRewards ?? 0)
      if (isVis('blackflowStartRewards') && Number.isFinite(rewards) && rewards >= 0) params.blackflow_start_rewards = rewards
      const coreChars = isVis('coreCharList') ? normalizeCoreChars(adv.coreCharList) : []
      if (coreChars.length) params.core_char_list = coreChars
      const prepChars = isVis('collectibleModeCoreCharList') ? normalizeCoreChars(adv.collectibleModeCoreCharList) : []
      if (prepChars.length) params.collectible_mode_core_char_list = prepChars
      if ([30001, 30003].includes(Number(params.mode)) && theme !== 'BlackFlow') throw new Error('该模式仅适用于黑流树海主题')
      if (Number(params.mode) === 20001 && params.find_playTime_target === undefined) params.find_playTime_target = 1
      if (Number(params.mode) === 30003 && params.blackflow_start_utopia === true && !Array.isArray(params.blackflow_start_reward_priority)) {
        throw new Error('凹第一层实托邦需要填写奖励优先级')
      }
    } else {
      params.mode = Number.isFinite(mode) ? mode : 0
      const tools = splitComma(adv.toolsToCraft)
      if (isVis('toolsToCraft') && tools.length) params.tools_to_craft = tools
      if (isVis('clearStore') && typeof adv.clearStore === 'boolean') params.clear_store = adv.clearStore
      const inc = Number(adv.incrementMode ?? 0)
      if (isVis('incrementMode') && Number.isFinite(inc)) params.increment_mode = inc
      const batches = Number(adv.numCraftBatches ?? 0)
      if (isVis('numCraftBatches') && Number.isFinite(batches) && batches > 0) params.num_craft_batches = batches
      if ([16, 32, 48].includes(Number(params.mode)) && theme !== 'RelaunchAnchor') throw new Error('RA-1 / RA-15 / RA-4 模式需要选择「重启锚点」主题')
      if ([0, 1].includes(Number(params.mode)) && theme === 'RelaunchAnchor') throw new Error('「重启锚点」主题请选择 RA-1 / RA-15 / RA-4 模式')
    }
    return { name: task.name, type: task.id === 'roguelike' ? 'Roguelike' : 'Reclamation', params }
  }

  const handleExecute = async (task: RoguelikeTask) => {
    if (!automationAvailable) { setStatusMessage(unavailableMessage, 'error'); return }
    if (!(taskInputs[task.id] || '').trim()) { setStatusMessage('请输入主题名称'); return }
    stopWaitCtrlRef.current?.abort(); stopWaitCtrlRef.current = null
    stopRequestedRef.current = false; stopInFlightRef.current = false
    setIsStopping(false); setIsSubmitting(true); setLocalExecActive(true); setProgressDismissed(false); setIsActiveStatus(true)
    const gen = ++execGenRef.current
    setStatusMessage('正在执行命令...')
    try {
      const res = await maaApi.executeCommand('run', [task.command], buildTaskConfig(task), null, task.name, 'roguelike', true)
      if (!isCurrentExec(gen)) return
      setStatusMessage(res.success ? `${task.name} 执行成功` : `执行失败: ${maaApi.getErrorMessage(res)}`, res.success ? 'success' : 'error')
      try {
        const st = await maaApi.getTaskStatus()
        if (st.success && st.data) handleStatusUpdate(st.data)
      } catch { /* silent */ }
    } catch (e) {
      if (isCurrentExec(gen)) setStatusMessage(`网络错误: ${(e as Error).message}`, 'error')
    } finally {
      if (isCurrentExec(gen)) { stopRequestedRef.current = false; setIsSubmitting(false); setLocalExecActive(false); setIsActiveStatus(false); stopInFlightRef.current = false; setIsStopping(false) }
    }
  }

  const handleStopTask = async () => {
    if (!isRunning || stopInFlightRef.current) return
    const activeGen = execGenRef.current
    let opGen = activeGen, waitCtrl: AbortController | null = null
    stopRequestedRef.current = true; stopInFlightRef.current = true
    setIsStopping(true); setStatusMessage('正在终止肉鸽任务...', 'warning')
    try {
      const res = await maaApi.stopTask(currentRun?.runId ?? null)
      if (execGenRef.current !== activeGen) return
      if (!res.success || !res.data?.task?.success) throw new Error(res.data?.task?.message || res.message || '当前任务未能终止')
      opGen = ++execGenRef.current
      stopWaitCtrlRef.current?.abort()
      waitCtrl = new AbortController(); stopWaitCtrlRef.current = waitCtrl
      const idle = await waitForTaskIdle(maaApi.getTaskStatus.bind(maaApi), { signal: waitCtrl.signal })
      if (waitCtrl.signal.aborted || execGenRef.current !== opGen) return
      if (!idle) throw new Error('终止请求已发送，但尚未确认任务停止')
      stopRequestedRef.current = false; setIsSubmitting(false); setLocalExecActive(false); setIsActiveStatus(false)
      setStatusMessage('肉鸽任务已终止', 'warning')
    } catch (e) {
      if (waitCtrl?.signal.aborted || execGenRef.current !== opGen) return
      stopRequestedRef.current = false; setStatusMessage(`终止失败: ${(e as Error).message}`, 'error')
    } finally {
      if (stopWaitCtrlRef.current === waitCtrl) stopWaitCtrlRef.current = null
      if (execGenRef.current === opGen) { stopInFlightRef.current = false; setIsStopping(false) }
    }
  }

  const setAdv = (taskId: string, key: string, value: string | number | boolean | RoguelikeCoreChar[] | Record<string, boolean>) =>
    setAdvancedParams(cur => ({ ...cur, [taskId]: { ...(cur[taskId] || {}), [key]: value } }))

  const renderAdvanced = (task: RoguelikeTask) => {
    const theme = (taskInputs[task.id] || '').trim(), adv = advancedParams[task.id] || {}
    const mode = String(adv.mode ?? (task.id === 'reclamation' ? 1 : 0))
    const allOptions = getOptions(task.id)
    const visibleOptions = allOptions.filter(o => isRoguelikeOptionVisible(o, theme, mode, adv))
    if (!visibleOptions.length) return null
    const getCoreRows = (v: unknown) => Array.from({ length: 3 }, (_, i) => ({ name: (Array.isArray(v) ? v[i]?.name : '') || '', use_support: Boolean(Array.isArray(v) ? v[i]?.use_support : false) }))
    const updateCore = (key: string, idx: number, patch: Partial<RoguelikeCoreChar>) =>
      setAdv(task.id, key, getCoreRows(adv[key]).map((r, i) => (i === idx ? { ...r, ...patch } : r)))
    const rewardMask = Number(adv.blackflowStartRewards ?? 0)
    const allFieldOpts = allOptions.filter(o => o.type !== 'checkbox')
    const allToggleOpts = allOptions.filter(o => o.type === 'checkbox')
    const visibleFieldCount = visibleOptions.filter(o => o.type !== 'checkbox').length
    const hasVisibleToggles = visibleOptions.some(o => o.type === 'checkbox')

    return {
      fieldCount: visibleFieldCount,
      fields: (
        <div className="roguelike-field-grid">
          {allFieldOpts.map(opt => {
            const visible = isRoguelikeOptionVisible(opt, theme, mode, adv)
            const isConditional = Boolean(opt.modes || opt.themes || opt.requires)
            if (!isConditional && !visible) return null
            const isCustom = opt.type === 'core-char-list' || opt.type === 'blackflow-rewards' || opt.type === 'collectible-start-list'
            const content = visible ? (
              <>
                {opt.type === 'select' && opt.options ? (() => {
                  const val = String(adv[opt.key] ?? opt.defaultValue ?? opt.options[0]?.value ?? '')
                  const opts = val && !opt.options.some(c => c.value === val) ? [...opt.options, { value: val, label: val }] : opt.options
                  return <Select id={`roguelike-${task.id}-${opt.key}`} name={`maa-${task.id}-${opt.key}`} label={opt.label} value={val} onChange={v => setAdv(task.id, opt.key, v)} options={opts} />
                })() : opt.type === 'core-char-list' ? (() => {
                  const slug = opt.key === 'coreCharList' ? 'core-char' : opt.key
                  return (
                    <fieldset>
                      <legend className="roguelike-field-label mb-1 block">{opt.label}</legend>
                      <p className="mb-2 text-xs leading-5 text-secondary">{opt.helper}</p>
                      <div className="roguelike-core-char-grid">
                        {getCoreRows(adv[opt.key]).map((row, idx) => (
                          <SpringItem key={idx} className="roguelike-core-char-row grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                            <Input id={`roguelike-${task.id}-${slug}-${idx}`} name={`maa-${task.id}-${slug}-${idx}`} type="text" label={`第 ${idx + 1} 顺位`} value={row.name} onChange={v => updateCore(opt.key, idx, { name: v })} placeholder="留空自动选择" />
                            <label htmlFor={`roguelike-${task.id}-${slug}-${idx}-support`} className="flex min-h-11 items-center gap-2 whitespace-nowrap text-xs text-secondary">
                              <CheckboxField id={`roguelike-${task.id}-${slug}-${idx}-support`} checked={row.use_support} onChange={c => updateCore(opt.key, idx, { use_support: c })} />助战
                            </label>
                          </SpringItem>
                        ))}
                      </div>
                    </fieldset>
                  )
                })() : opt.type === 'blackflow-rewards' ? (
                  <fieldset>
                    <legend className="roguelike-field-label mb-1 block">{opt.label}</legend>
                    <p className="mb-2 text-xs leading-5 text-secondary">{opt.helper}</p>
                    <div className="roguelike-reward-grid grid grid-cols-2 gap-2">
                      {BLACKFLOW_REWARDS.map(r => (
                        <SpringItem key={r.value} className="flex min-w-0">
                          <label htmlFor={`roguelike-${task.id}-blackflow-reward-${r.value}`} className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border border-[var(--app-border)] px-2 py-1.5 text-xs text-secondary">
                            <CheckboxField id={`roguelike-${task.id}-blackflow-reward-${r.value}`} checked={(rewardMask & r.value) === r.value} onChange={c => setAdv(task.id, 'blackflowStartRewards', c ? rewardMask | r.value : rewardMask & ~r.value)} />
                            {r.label}
                          </label>
                        </SpringItem>
                      ))}
                    </div>
                  </fieldset>
                ) : opt.type === 'collectible-start-list' ? (() => {
                  const sel = adv.collectibleModeStartList
                  const map = sel && typeof sel === 'object' && !Array.isArray(sel) ? sel as Record<string, boolean> : {}
                  return (
                    <fieldset>
                      <legend className="roguelike-field-label mb-1 block">{opt.label}</legend>
                      <p className="mb-2 text-xs leading-5 text-secondary">{opt.helper}</p>
                      <div className="roguelike-reward-grid grid grid-cols-2 gap-2">
                        {COLLECTIBLE_REWARDS.map(r => (
                          <SpringItem key={r.key} className="flex min-w-0">
                            <label htmlFor={`roguelike-${task.id}-collectible-${r.key}`} className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border border-[var(--app-border)] px-2 py-1.5 text-xs text-secondary">
                              <CheckboxField id={`roguelike-${task.id}-collectible-${r.key}`} checked={Boolean(map[r.key])} onChange={c => setAdv(task.id, 'collectibleModeStartList', { ...map, [r.key]: c })} />
                              {r.label}
                            </label>
                          </SpringItem>
                        ))}
                      </div>
                    </fieldset>
                  )
                })() : (
                  <Input id={`roguelike-${task.id}-${opt.key}`} name={`maa-${task.id}-${opt.key}`} type={opt.type === 'number' ? 'number' : 'text'} label={opt.label} value={adv[opt.key] as string | number ?? ''} onChange={v => setAdv(task.id, opt.key, v)} placeholder={opt.placeholder} />
                )}
                {!isCustom && opt.helper && <p className="mt-1 text-xs leading-5 text-secondary">{opt.helper}</p>}
              </>
            ) : null
            return isConditional ? (
              <SpringPresence key={opt.key} show={visible} preset="collapse" spring="collapse" presenceKey={`field-${task.id}-${opt.key}`} className={isCustom ? 'roguelike-custom-field col-span-full' : 'min-w-0'}>
                {content}
              </SpringPresence>
            ) : (
              <SpringItem key={opt.key} className={isCustom ? 'roguelike-custom-field' : 'min-w-0'} style={isCustom ? { gridColumn: '1 / -1' } : undefined}>
                {content}
              </SpringItem>
            )
          })}
        </div>
      ),
      toggles: hasVisibleToggles ? (
        <div className="roguelike-toggle-list">
          {allToggleOpts.map(opt => {
            const visible = isRoguelikeOptionVisible(opt, theme, mode, adv)
            const isConditional = Boolean(opt.modes || opt.themes || opt.requires)
            if (!isConditional && !visible) return null
            const row = visible ? (
              <div className="roguelike-toggle-row">
                <label htmlFor={`roguelike-${task.id}-${opt.key}`} className="roguelike-toggle-label min-h-11">{opt.label}</label>
                <Switch compact id={`roguelike-${task.id}-${opt.key}`} name={`maa-${task.id}-${opt.key}`} checked={opt.key === 'investmentEnabled' ? adv[opt.key] !== false : Boolean(adv[opt.key])} onChange={c => setAdv(task.id, opt.key, c)} label={opt.label} />
              </div>
            ) : null
            return isConditional ? (
              <SpringPresence key={opt.key} show={visible} preset="collapse" spring="collapse" presenceKey={`toggle-${task.id}-${opt.key}`} className="roguelike-toggle-collapse">
                {row}
              </SpringPresence>
            ) : (
              <div key={opt.key} className="roguelike-toggle-row">
                <label htmlFor={`roguelike-${task.id}-${opt.key}`} className="roguelike-toggle-label min-h-11">{opt.label}</label>
                <Switch compact id={`roguelike-${task.id}-${opt.key}`} name={`maa-${task.id}-${opt.key}`} checked={opt.key === 'investmentEnabled' ? adv[opt.key] !== false : Boolean(adv[opt.key])} onChange={c => setAdv(task.id, opt.key, c)} label={opt.label} />
              </div>
            )
          })}
        </div>
      ) : null,
    }
  }

  const activeModeIndex = Math.max(0, TASKS.findIndex(t => t.id === activeMode))
  const modeTrack = useSwipeModeTrack({
    count: TASKS.length, index: activeModeIndex,
    onChange: i => { const t = TASKS[i]; if (t) setActiveMode(t.id as RoguelikeMode) },
    extraIgnoreSelector: '.roguelike-mode-shell',
  })

  const visibleProgress = !progressDismissed && roguelikeProgress ? roguelikeProgress : null
  const progressRunning = Boolean(visibleProgress && (isRunning || visibleProgress.status === 'running'))
  const progressFailed = visibleProgress?.status === 'failed'
  const progressThemeLabel = visibleProgress?.theme ? (THEME_LABEL_MAP[visibleProgress.theme] || visibleProgress.theme) : ''
  const progressStrategyLabel = visibleProgress?.strategy ? (BLACKFLOW_STRATEGY_LABELS[visibleProgress.strategy] || visibleProgress.strategy) : ''
  const progressMetrics: Array<{ label: string; value: string }> = []
  if (visibleProgress) {
    if (visibleProgress.floor && visibleProgress.floor > 0) {
      progressMetrics.push({ label: '层数', value: `第 ${visibleProgress.floor} 层` })
    }
    const activeNode = visibleProgress.currentNode || visibleProgress.currentTask
    if (activeNode) {
      progressMetrics.push({ label: visibleProgress.currentNode ? '当前节点' : '当前步骤', value: activeNode })
    }
    if (typeof visibleProgress.actionPoints === 'number') {
      progressMetrics.push({ label: '行动点', value: String(visibleProgress.actionPoints) })
    }
    if (visibleProgress.investmentCount && visibleProgress.investmentCount > 0) {
      const suffix = visibleProgress.investmentFull
        ? ' · 已满'
        : visibleProgress.investmentTotal ? ` · 余 ${visibleProgress.investmentTotal}` : ''
      progressMetrics.push({ label: '投资', value: `${keepNumberWithUnit(`${visibleProgress.investmentCount} 次`)}${suffix}` })
    }
    if (visibleProgress.runsCompleted && visibleProgress.runsCompleted > 0) {
      progressMetrics.push({ label: '已完成', value: keepNumberWithUnit(`${visibleProgress.runsCompleted} 局`) })
    }
    if (visibleProgress.settlement) {
      const s = visibleProgress.settlement
      if (typeof s.gamePass === 'boolean') {
        progressMetrics.push({ label: '结算', value: s.gamePass ? '通关' : '未通关' })
      }
      if (s.score && s.score > 0) {
        progressMetrics.push({ label: '得分', value: String(s.score) })
      }
      const statsParts: string[] = []
      if (s.combat && s.combat > 0) statsParts.push(`战斗 ${s.combat}`)
      if (s.collection && s.collection > 0) statsParts.push(`藏品 ${s.collection}`)
      if (s.recruit && s.recruit > 0) statsParts.push(`招募 ${s.recruit}`)
      if (statsParts.length) {
        progressMetrics.push({ label: '局内统计', value: statsParts.join(' · ') })
      }
    }
  }

  return (
    <div className="app-page ios-workspace-page roguelike-page app-swipe-surface" data-workbench-tasks {...modeTrack.handlers}>
      <div className="app-stack-section">
        <PageHeader title="肉鸽模式" subtitle="集成战略与生息演算配置" mobileLayout="inline" actions={<FloatingStatusIndicator className="w-full overflow-hidden sm:w-auto" textClassName="truncate whitespace-nowrap" />} />

        <SpringPresence show={Boolean(configSyncError)} preset="collapse" spring="collapse" presenceKey="roguelike-config-sync-error" className="shrink-0">
          <div role="alert" className="status-warning flex min-h-11 flex-wrap items-center justify-between gap-4 rounded-lg px-3 py-2 text-sm leading-5">
            <span className="min-w-0 flex-1">{configSyncError}</span>
            <Button type="button" variant="ghost" size="sm" loading={isRetryingConfigSave} loadingText="同步中" onClick={() => void retryConfigSave()} className="min-h-11 shrink-0">重新同步</Button>
          </div>
        </SpringPresence>

        <SpringPresence show={Boolean(visibleProgress)} preset="collapse" spring="collapse" presenceKey="roguelike-live-progress" className="shrink-0">
          {visibleProgress && (
            <SmoothPanel className="roguelike-progress-panel" surfaceClassName="roguelike-progress-surface" role="status" aria-live="polite" aria-label="肉鸽实时进度">
              <div className="roguelike-progress-header">
                <div className="roguelike-progress-title-row">
                  <span className="roguelike-progress-title"><CjkText>{progressRunning ? '肉鸽实时进度' : '最近一次肉鸽记录'}</CjkText></span>
                  {progressThemeLabel && <span className="roguelike-progress-tag">{progressThemeLabel}</span>}
                  {progressStrategyLabel && <span className="roguelike-progress-tag">{progressStrategyLabel}</span>}
                </div>
                <div className="roguelike-progress-actions">
                  <span className={`roguelike-progress-status ${progressRunning ? 'is-running' : progressFailed ? 'is-failed' : ''}`}>
                    {progressRunning ? '运行中' : progressFailed ? '已中断' : '已完成'}
                  </span>
                  {!progressRunning && (
                    <button
                      type="button"
                      className="roguelike-progress-dismiss"
                      onClick={() => setProgressDismissed(true)}
                      aria-label="收起肉鸽进度"
                      title="收起"
                    >
                      <X size={14} strokeWidth={2} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              {progressMetrics.length > 0 && (
                <div className="roguelike-progress-metrics">
                  {progressMetrics.map(metric => (
                    <div key={metric.label} className="roguelike-progress-metric">
                      <span>{metric.label}</span>
                      <strong>{metric.value}</strong>
                    </div>
                  ))}
                </div>
              )}
              {(visibleProgress.lastEvent || visibleProgress.strategyOutcome || (visibleProgress.milestones && visibleProgress.milestones.length > 0)) && (
                <div className="roguelike-progress-footer">
                  {visibleProgress.lastEvent && (
                    <span>
                      事件：{visibleProgress.lastEvent}
                      {visibleProgress.lastOption ? ` · ${visibleProgress.lastOption}` : ''}
                    </span>
                  )}
                  {visibleProgress.strategyOutcome && (
                    <span>策略结果：{visibleProgress.strategyOutcome}</span>
                  )}
                  {visibleProgress.milestones && visibleProgress.milestones.length > 0 && (
                    <div className="roguelike-progress-milestones">
                      {visibleProgress.milestones.map(m => (
                        <span key={m} className="roguelike-progress-milestone">{m}</span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </SmoothPanel>
          )}
        </SpringPresence>

        <div className="roguelike-workspace-grid">
          <div className="roguelike-mode-area">
            <div className="roguelike-mode-shell">
              <GlassSegmented
                options={TASKS.map(t => ({ label: t.name, icon: t.id === 'roguelike' ? <Dices className="h-4 w-4" aria-hidden="true" /> : <Globe className="h-4 w-4" aria-hidden="true" /> }))}
                value={activeModeIndex}
                onChange={i => { if (!modeTrack.isAnimating() && TASKS[i]) setActiveMode(TASKS[i].id as RoguelikeMode) }}
                aria-label="肉鸽模式" className="roguelike-mode-segmented"
              />
            </div>
          </div>

          <SwipeModePager track={modeTrack} index={activeModeIndex} className="roguelike-mode-pager">
            {TASKS.map(task => {
              const themeId = task.id as RoguelikeMode, taskTheme = taskInputs[task.id] || '', advSec = renderAdvanced(task)
              return (
                <SpringLayoutGroup key={task.id} id={`roguelike-${task.id}-panels`}>
                  <div className="roguelike-mode-panels">
                    <SpringReflow className="flex h-full min-h-0 min-w-0 flex-col">
                      <SmoothPanel className="roguelike-panel roguelike-theme-panel" surfaceClassName="roguelike-panel-surface">
                        <div className="roguelike-panel-heading">
                          <div><h3><CjkText>主题</CjkText></h3><p>选择本次运行内容与常用开关</p></div>
                          <span>{keepNumberWithUnit(`${THEME_PRESETS[themeId].length} 个可用`)}</span>
                        </div>
                        <div className="roguelike-panel-body app-single-screen-scroll">
                          <div className="roguelike-theme-grid">
                            {THEME_PRESETS[themeId].map(opt => {
                              const selected = taskTheme === opt.value
                              return (
                                <SpringCard key={opt.value} className="flex min-w-0">
                                  <button type="button" onClick={() => setTaskInputs(cur => ({ ...cur, [task.id]: opt.value }))} aria-pressed={selected} className={`roguelike-theme-option min-h-11 w-full ${selected ? 'is-active' : ''}`}>
                                    <span className="roguelike-theme-copy"><strong>{opt.label}</strong><small>{opt.value}</small></span>
                                    <Check size={15} strokeWidth={2.4} aria-hidden="true" className={`shrink-0 transition-opacity ${selected ? 'opacity-100' : 'opacity-0'}`} />
                                  </button>
                                </SpringCard>
                              )
                            })}
                          </div>
                          <Input id={`roguelike-${task.id}-theme`} name={`maa-${task.id}-theme`} type="text" label="自定义主题代号" placeholder={task.placeholder} value={taskTheme} onChange={v => setTaskInputs(cur => ({ ...cur, [task.id]: v }))} className="roguelike-custom-theme" />
                          {advSec?.toggles}
                        </div>
                        <div className="roguelike-panel-footer">
                          {isRunning
                            ? <Button onClick={handleStopTask} disabled={isStopping} loading={isStopping} loadingText="正在终止" variant="danger" size="md" icon={!isStopping ? <Square size={14} fill="currentColor" aria-hidden="true" /> : undefined} className="roguelike-run-button">终止执行</Button>
                            : <Button onClick={() => handleExecute(task)} disabled={!automationAvailable} title={!automationAvailable ? unavailableMessage : undefined} variant="primary" size="md" icon={<Play size={15} fill="currentColor" aria-hidden="true" />} className="roguelike-run-button">立即执行</Button>}
                        </div>
                      </SmoothPanel>
                    </SpringReflow>

                    <SpringReflow className="flex h-full min-h-0 min-w-0 flex-col">
                      <SmoothPanel className="roguelike-panel roguelike-settings-panel" surfaceClassName="roguelike-panel-surface">
                        <div className="roguelike-panel-heading">
                          <div><h3><CjkText>策略设置</CjkText></h3><TruncatedText as="p" tooltip={task.name}>{task.name}</TruncatedText></div>
                          <span>{keepNumberWithUnit(`${advSec?.fieldCount ?? 0} 项`)}</span>
                        </div>
                        <div className="roguelike-panel-body roguelike-settings-body app-single-screen-scroll">
                          <SpringPanelTransition panelKey={`${task.id}-${taskTheme || 'default'}`} className="min-w-0">
                            {advSec?.fields}
                          </SpringPanelTransition>
                        </div>
                      </SmoothPanel>
                    </SpringReflow>
                  </div>
                </SpringLayoutGroup>
              )
            })}
          </SwipeModePager>
        </div>
      </div>
    </div>
  )
}
