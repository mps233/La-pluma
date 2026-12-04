/**
 * 组件 Props 类型定义
 */

import type { ReactNode } from 'react'

// ============================================
// AutomationTasks Component Types
// ============================================

type TaskCommandId = 'startup' | 'fight' | 'infrast' | 'recruit' | 'mall' | 'award' | 'closedown'

type TaskParamFieldType =
  | 'text' 
  | 'number' 
  | 'select' 
  | 'checkbox' 
  | 'multi-stages' 
  | 'stage-with-times'
  | 'star-select' 
  | 'facility-select'
  | 'expiry-medicine'

interface TaskParamField {
  key: string
  label: string
  type: TaskParamFieldType
  span?: 'full' | 'half'
  placeholder?: string
  helper?: string
  options?: Array<{ value: string; label: string }> | string[]
  step?: string
  min?: string
  max?: string
  timesPlaceholder?: string
  visibleWhen?: { key: string; value: string | number | boolean }
  hiddenWhen?: { key: string; value: string | number | boolean }
}

export interface StageConfig {
  stage: string
  times?: string
  pinned?: boolean
  smart?: boolean
  trainingOperators?: string[]
}

export type TaskParamValue =
  | string
  | number
  | boolean
  | string[]
  | number[]
  | StageConfig
  | StageConfig[]
  | Array<string | StageConfig>
  | Record<string, number | string>
  | null
  | undefined

interface TaskParams {
  // 启动游戏
  clientType?: string
  adbPath?: string
  address?: string
  accountName?: string
  startGameEnabled?: boolean
  recognizeDepotBeforeClose?: boolean
  
  // 理智作战
  stage?: string
  stages?: Array<string | StageConfig>
  medicine?: number | string
  expiringMedicine?: number | string
  medicineExpireDays?: number | string
  server?: string
  stone?: number | string
  series?: number | string
  times?: string
  drops?: string | Record<string, number | string>
  DrGrandet?: boolean
  report_to_penguin?: boolean
  penguin_id?: string
  report_to_yituliu?: boolean
  yituliu_id?: string
  
  // 基建
  mode?: string
  facility?: string[]
  drones?: string
  threshold?: string
  replenish?: boolean
  filename?: string
  plan_index?: number | string
  continue_training?: boolean
  fiammetta_recovery_enabled?: boolean
  fiammetta_targets?: string | string[]
  use_pinus_sylvestris?: boolean
  use_perception_information?: boolean
  use_worldly_plight?: boolean
  use_abyssal_hunter?: boolean
  dorm_notstationed_enabled?: boolean
  dorm_trust_enabled?: boolean
  reception_message_board?: boolean
  reception_clue_exchange?: boolean
  reception_send_clue?: boolean
  
  // 公招
  refresh?: boolean
  force_refresh?: boolean
  select?: number[]
  confirm?: number[]
  first_tags?: string | string[]
  extra_tags_mode?: number | string
  set_time?: boolean
  expedite?: boolean
  expedite_times?: number
  calculationOnly?: boolean
  preserve_tags?: string | string[]
  level3_recruitment_permit_reserve?: number | string
  recruitment_time?: Record<string, number | string>
  /** @deprecated Migrated to preserve_tags when loading saved tasks. */
  skip_robot?: boolean
  
  // 信用收支
  visit_friends?: boolean
  shopping?: boolean
  buy_first?: string
  blacklist?: string
  force_shopping_if_credit_full?: boolean
  only_buy_discount?: boolean
  reserve_max_credit?: boolean
  credit_fight?: boolean
  formation_index?: number | string
  
  // 领取奖励
  award?: boolean
  mail?: boolean
  recruit?: boolean
  orundum?: boolean
  mining?: boolean
  specialaccess?: boolean
  signinevent?: boolean
  
  // 其他
  [key: string]: TaskParamValue
}

export interface AutomationAvailableTask {
  id: TaskCommandId
  name: string
  icon: ReactNode
  description: string
  defaultParams: TaskParams
  paramFields: TaskParamField[]
  taskType?: string
}

export interface TaskFlowItem {
  // 从 AutomationAvailableTask 继承的属性
  name: string
  icon: ReactNode
  description: string
  defaultParams: TaskParams
  paramFields: TaskParamField[]
  taskType?: string
  
  // TaskFlowItem 特有的属性
  id: string // 唯一标识符（如 "startup-1234567890"）
  commandId: TaskCommandId // 任务命令 ID
  params: TaskParams
  enabled: boolean
}

export interface ConnectionTestStatus {
  success: boolean
  message: string
}

// ============================================
// RoguelikeTasks Component Types
// ============================================

export interface RoguelikeTask {
  id: string
  name: string
  command: string
  placeholder: string
  hasAdvanced: boolean
  description: string
}

export interface RoguelikeCoreChar {
  name: string
  use_support: boolean
}

export interface RoguelikeAdvancedOption {
  key: string
  label: string
  type: 'text' | 'number' | 'select' | 'checkbox' | 'core-char-list' | 'blackflow-rewards' | 'collectible-start-list'
  placeholder?: string
  helper?: string
  options?: Array<{ value: string; label: string }>
  /** 仅在这些主题下显示并下发。 */
  themes?: string[]
  /** 仅在这些模式（字符串形式）下显示并下发。 */
  modes?: string[]
  /** 空值时的显示/命令默认值。 */
  defaultValue?: string
  /** 依赖另一个字段的取值。 */
  requires?: {
    key: string
    equals?: string | number | boolean
    oneOf?: Array<string | number | boolean>
  }
}

export interface RoguelikeTaskInputs {
  [taskId: string]: string
}

export interface RoguelikeAdvancedParams {
  [taskId: string]: {
    [key: string]: string | number | boolean | RoguelikeCoreChar[] | Record<string, boolean>
  }
}

// ============================================
// CombatTasks Component Types
// ============================================

export interface CombatTask {
  id: string
  name: string
  command: string
  placeholder: string
  icon: ReactNode
  hasAdvanced: boolean
  description: string
}

export interface CombatAdvancedOption {
  key: string
  label: string
  type: 'text' | 'number' | 'select' | 'checkbox'
  param: string
  placeholder?: string
  helper?: string
  options?: Array<{ value: string; label: string }>
}

export interface CombatTaskInputs {
  [taskId: string]: string
}

export interface CombatAdvancedParams {
  [taskId: string]: {
    [key: string]: string | number | boolean
  }
}

export type FormationMode = 'auto' | 'on' | 'off'

export interface AutoFormationConfig {
  [taskId: string]: boolean | FormationMode
}

// 作业集中的单个作业信息
export interface CopilotSetItem {
  id: number
  name?: string
  stage?: string
  stageId?: string
  operators?: string
  uri?: string
  presetFormation?: boolean
  supportsRaid?: boolean
  completedModes?: Array<'normal' | 'raid'>
}

export interface CopilotSetInfo {
  type: 'single' | 'set'
  id: string
  name: string
  stage?: string
  operators?: string
  note?: string
  // 作业集包含的作业列表
  copilots?: CopilotSetItem[]
  // 当前执行到的作业索引（用于顺序执行）
  currentIndex?: number
}

export interface CopilotSearchResult {
  stage: string
  copilots: Array<{
    id: string
    uri: string
    views: number
    hotScore: number
    stageName?: string
    title?: string
  }>
  recommended?: {
    uri: string
  }
}

export interface ParadoxSearchResult {
  operator: string
  copilots: Array<{
    id: string
    uri: string
    views: number
    hotScore: number
    stageName?: string
    title?: string
  }>
  recommended?: {
    uri: string
  }
}

// ============================================
// ConfigManager Component Types
// ============================================

export interface MaaConnectionConfig {
  adb_path: string
  address: string
  config: string
  client_type?: string
  preset?: string
  touch_mode?: string
  auto_reconnect?: boolean
}

export interface AutoUpdateConfig {
  enabled: boolean
  time: string
  updateCore: boolean
  updateCli: boolean
}

export interface ConfigSection {
  id: 'connection' | 'updates' | 'system'
  name: string
  icon: ReactNode
}

export interface UpdateStatus {
  core: boolean
  cli: boolean
}

// ============================================
// LogViewer Component Types
// ============================================

export interface LogEntry {
  time: string
  level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'
  message: string
  /** 语义摘要对应的原始日志文本，用于逐条查看与导出取证。 */
  rawMessage?: string
  sequence?: number
  runId?: string | null
  operationId?: string | null
}

export interface LogFile {
  name: string
  path: string
  size: number
  modified: string
}

// ============================================
// DropRecords Component Types
// ============================================

export interface DropRecordsProps {
  dropStatistics: DropStatistics | null
  dropDays: number
  setDropDays: (days: number) => void
  onRefresh: () => void
}

interface DropDailyTrend {
  date: string
  sanity: number
  medicine: number
  stone: number
  battles: number
  items: Record<string, number>
}

export interface DropStatistics {
  total: {
    sanity: number
    battles: number
    medicine: number
    stone: number
  }
  items: {
    [itemName: string]: {
      count: number
      iconId?: string
    }
  }
  stages: {
    [stageName: string]: {
      battles: number
      sanity: number
      items: {
        [itemName: string]: number
      }
    }
  }
  dailyTrend?: DropDailyTrend[]
  dateRange: {
    start: string | null
    end: string | null
    days: number
  }
}

// ============================================
// DataStatistics 组件类型
// ============================================

// 仓库数据 (组件专用,包含详细的 items 数组)
interface DepotItem {
  id: string;
  name: string;
  iconId: string;
  count: number;
  classifyType: string;
}

export interface DepotDataDetailed {
  itemCount: number;
  items: DepotItem[];
  path?: string;
  timestamp: string;
  complete?: boolean;
}

interface OperatorCatalogEntry {
  id: string;
  name: string;
  rarity: number;
  own: boolean;
}

// 干员数据 (组件专用,包含详细信息)
export interface OperatorDetailed {
  id: string;
  name: string;
  rarity: number;
  profession: string;
  position?: string;
  level: number;
  elite: number;
  potential: number;
  currentElite?: number;
  hasMaterialData?: boolean;
}

export interface OperBoxData {
  operCount: number;
  totalOperCount?: number;
  data: OperatorDetailed[];
  allOpers?: OperatorCatalogEntry[];
  path?: string;
  timestamp: string;
}

// 筛选状态
export type FilterRarity = 'all' | '1' | '2' | '3' | '4' | '5' | '6';
export type FilterElite = 'all' | '0' | '1' | '2';
export type FilterPotential = 'all' | '1' | '2' | '3' | '4' | '5' | '6';
export type FilterOwnership = 'all' | 'owned' | 'unowned';
export type FilterProfession = 'all' | 'PIONEER' | 'WARRIOR' | 'TANK' | 'SNIPER' | 'CASTER' | 'MEDIC' | 'SUPPORT' | 'SPECIAL';
export type SortBy = 'default' | 'level' | 'rarity' | 'potential';
/** Secondary key only: which way the chosen property is ordered. */
export type SortDirection = 'asc' | 'desc';
export type ActiveTask = 'depot' | 'operbox' | null;
export type ActiveTab = 'operbox' | 'depot' | 'drops';
export type OpenMenu = 'ownership' | 'rarity' | 'profession' | 'elite' | 'potential' | 'sort' | null;

// ============================================
// OperatorTraining Component Types
// ============================================

// 材料节点（层级结构）
export interface MaterialNode {
  id: string
  name: string
  iconId?: string
  count: number
  have: number
  needed: number
  stillNeeded: number
  children?: MaterialNode[]
}

// 干员训练信息
export interface TrainingOperator {
  id: string
  name: string
  rarity: number
  profession: string
  currentElite: number
  currentLevel?: number
  targetElite: number
  owned?: boolean
  hasMaterialData?: boolean
  canTrain?: boolean
  disabledReason?: 'unowned' | 'missing_material_data' | 'already_elite2' | null
  trainingStatus?: 'trainable' | 'unowned' | 'missing_material_data' | 'already_elite2'
  materials?: MaterialNode[]
  progress?: number
}

// 训练队列项
export interface TrainingQueueItem {
  operatorId: string
  operator: {
    name: string
    rarity: number
    profession: string
  }
  currentElite: number
  targetElite: number
  materials: MaterialNode[]
  progress: number
  isComplete?: boolean
  settings?: {
    useMedicine?: number
    useStone?: number
    autoSwitch?: boolean
    notifyOnComplete?: boolean
  }
}

// 训练设置
export interface TrainingSettings {
  useMedicine: number
  useStone: number
  autoSwitch: boolean
  notifyOnComplete: boolean
}

// 训练计划
export interface TrainingPlan {
  mode: 'current' | 'all'
  operators?: Array<{
    id: string
    name: string
    rarity: number
    currentElite: number
    targetElite: number
  }>
  focusOperator?: {
    id: string
    name: string
    rarity: number
  } | null
  materials?: Array<{
    id: string
    name: string
    count: number
  }>
  materialHierarchy?: MaterialNode[]
  stages?: Array<{
    stage: string
    stageName?: string
    totalTimes?: number
    sanityPerRun?: number
    isOpen?: boolean
    materials?: Array<{
      name: string
      needed?: number
      count?: number
    }>
  }>
  openStages?: Array<{
    stage: string
    totalTimes?: number
    isOpen?: boolean
    materials?: Array<{
      name: string
      needed?: number
      count?: number
    }>
  }>
  closedStages?: Array<{
    stage: string
    totalTimes?: number
    isOpen?: boolean
    materials?: Array<{
      name: string
      needed?: number
      count?: number
    }>
  }>
  totalSanity?: number
  estimatedTime?: string
  warnings?: string[]
  summary?: {
    totalStages?: number
    totalTimes?: number
    totalSanity?: number
    backlogCount?: number
    openStageCount?: number
    closedStageCount?: number
  }
}

// ============================================
// 技能专精（OperProgress）类型
// ============================================

export type MasteryCandidateStatus = 'eligible' | 'owned' | 'all'

type MasteryDisabledReason =
  | 'unowned'
  | 'state_unknown'
  | 'not_elite2'
  | 'missing_mastery_data'
  | 'no_skills'
  | 'invalid_skill'

export interface MasteryCandidate {
  id: string
  name: string
  rarity: number
  profession: string
  professionId: string
  currentElite: number
  currentLevel: number
  owned: boolean
  ownedStateKnown: boolean
  skillCount: number
  eligible: boolean
  disabledReason: MasteryDisabledReason | null
}

interface MasteryLevelMaterial extends MaterialNode {
  iconId: string
}

interface MasterySkillDetail {
  index: number
  skillId: string
  name: string
  iconId: string | null
  levels: Array<{
    level: number
    materials: Array<{ id: string; name: string; count: number }>
    unlock?: { phase?: string; level?: number }
    materialNodes: MasteryLevelMaterial[]
  }>
  nextLevel: {
    level: number
    materials: Array<{ id: string; name: string; count: number }>
    materialNodes: MasteryLevelMaterial[]
  } | null
  nextMaterialNodes: MasteryLevelMaterial[]
}

export interface MasteryOperatorDetail {
  id: string
  name: string
  nameForMaa: string
  role: string | null
  rarity: number
  profession: string
  professionId: string
  currentElite: number
  currentLevel: number
  owned: boolean
  ownedStateKnown: boolean
  skills: MasterySkillDetail[]
  clientType: string
  dataFreshness: {
    operbox: { timestamp: string | null; ageDays: number | null }
    depot: { timestamp: string | null; ageDays: number | null }
    mastery: { lastUpdated: string | null }
  }
}

export type MasteryItemPhase =
  | 'queued'
  | 'starting'
  | 'running'
  | 'training'
  | 'verifying'
  | 'blocked'
  | 'skipped'
  | 'completed'
  | 'failed'
  | 'interrupted'

export type MasteryCampaignStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'stopping'
  | 'blocked'
  | 'completed'
  | 'interrupted'

export interface MasteryQueueSettings {
  probeIntervalMinutes: 60 | 120 | 360
  onItemBlocked: 'skip' | 'pause'
  autoStartGame: boolean
  notifyOnComplete: boolean
  notifyOnBlocked: boolean
}

export interface MasteryQueueItem {
  id: string
  operatorId: string
  operatorName: string
  nameForMaa?: string
  role: string | null
  skillIndex: number
  skillId: string | null
  skillName: string
  targetLevel: number
  declaredLevel: number
  confirmedLevel: number
  levelVerified: boolean
  startedLevel: number | null
  phase: MasteryItemPhase
  enabled: boolean
  order: number
  verifyCount: number
  attempts: number
  consecutiveFailures: number
  lastErrorCode: string | null
  lastOutcome: {
    result?: string | null
    resultDetail?: string | null
    skillMastery?: number[] | null
    runId?: string | null
    at?: string | null
    logCheckpointPresent?: boolean
  } | null
  trainingStartedAt: string | null
  nextProbeAt: string | null
  probeBackoffIndex: number
  blocked: {
    code: string
    message: string
    detail?: unknown
    retryable: boolean
    at: string
  } | null
  activeRunId: string | null
  lastRunId: string | null
  recovery: { previousPhase: MasteryItemPhase; previousRunId: string | null; detectedAt: string } | null
  addedAt: string
  updatedAt: string
  completedAt: string | null
  skippedAt: string | null
}

interface MasteryCampaign {
  status: MasteryCampaignStatus
  activeItemId: string | null
  activeStepRunId: string | null
  settings: MasteryQueueSettings
  clientProfileId: string | null
  clientType: string | null
  startedAt: string | null
  pausedReason: string | null
  updatedAt: string
}

export interface MasteryQueueStatus {
  campaign: MasteryCampaign
  items: MasteryQueueItem[]
  counts: {
    total: number
    queued: number
    training: number
    blocked: number
    completed: number
  }
  activeItem: MasteryQueueItem | null
  nextActionableItem: MasteryQueueItem | null
  scheduler?: {
    running: boolean
    tickMs: number
    lastTickAt: string | null
    lastTickError: string | null
    tickInFlight: boolean
  }
}


// ============================================
// 森空岛数据源
// ============================================

interface SklandTraining {
  traineeId?: string
  traineeName?: string
  targetSkill: number
  trainerId?: string
  trainerName?: string
  remainSecs: number
  slotState: number
}

interface SklandCharacter {
  id: string
  name: string
  evolvePhase: number
  level: number
  skills: Array<{ id: string; level: number }>
}

interface SklandSanity {
  current: number
  max: number
  reportAt: string
  completeRecoveryTime?: number
}

export interface SklandSnapshot {
  fetchedAt: string
  uid: string
  nickname?: string
  characters: SklandCharacter[]
  training?: SklandTraining | null
  sanity?: SklandSanity | null
}

export interface SklandStatus {
  configured: boolean
  uid?: string
  channel?: string
  nickname?: string
  updatedAt?: string
  lastSyncedAt?: string
  characterCount: number
  training?: SklandTraining | null
  sanity?: SklandSanity | null
  autoRefresh?: boolean
}

export interface MasteryPreflight {
  supported: boolean
  masteryData: {
    available: boolean
    operatorCount: number
    error: string | null
  }
  clientType: string
  minimumMaaCliVersion: string
  minimumMaaCoreVersion: string
  runtime: {
    supported: boolean
    cli: string
    core: string
    minimumCli: string
    minimumCore: string
    reason: string | null
  }
}

// 筛选条件
export interface TrainingFilters {
  rarity: string
  needsElite2: boolean
  status: 'trainable' | 'owned' | 'all'
}

// 计划模式
export type TrainingPlanMode = 'current' | 'all'

// 材料层级节点组件 Props
export interface MaterialHierarchyNodeProps {
  node: MaterialNode
  depth?: number
}
