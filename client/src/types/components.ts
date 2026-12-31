import type { ReactNode } from 'react'

type TaskCommandId = 'startup' | 'fight' | 'infrast' | 'recruit' | 'mall' | 'award' | 'switchtheme' | 'closedown'
type TaskParamFieldType = 'text' | 'number' | 'select' | 'checkbox' | 'multi-stages' | 'stage-with-times' | 'star-select' | 'facility-select' | 'expiry-medicine'

interface TaskParamField {
  key: string; label: string; type: TaskParamFieldType; span?: 'full' | 'half'; placeholder?: string; helper?: string
  options?: Array<{ value: string; label: string }> | string[]; step?: string; min?: string; max?: string; timesPlaceholder?: string
  visibleWhen?: { key: string; value: string | number | boolean }; hiddenWhen?: { key: string; value: string | number | boolean }
}

export interface StageConfig { stage: string; times?: string; pinned?: boolean; smart?: boolean; trainingOperators?: string[] }

export type TaskParamValue =
  | string | number | boolean | string[] | number[]
  | StageConfig | StageConfig[] | Array<string | StageConfig> | Record<string, number | string> | null | undefined

interface TaskParams {
  clientType?: string; adbPath?: string; address?: string; accountName?: string; startGameEnabled?: boolean; recognizeDepotBeforeClose?: boolean; recognizeOperBoxBeforeClose?: boolean
  stage?: string; stages?: Array<string | StageConfig>; medicine?: number | string; expiringMedicine?: number | string; medicineExpireDays?: number | string; useExpiringMedicineBeforeActivityEnd?: boolean
  server?: string; stone?: number | string; series?: number | string; times?: string; drops?: string | Record<string, number | string>
  DrGrandet?: boolean; report_to_penguin?: boolean; penguin_id?: string; report_to_yituliu?: boolean; yituliu_id?: string
  mode?: string; facility?: string[]; drones?: string; threshold?: string; replenish?: boolean; filename?: string; plan_index?: number | string
  continue_training?: boolean; fiammetta_recovery_enabled?: boolean; fiammetta_targets?: string | string[]
  use_pinus_sylvestris?: boolean; use_perception_information?: boolean; use_worldly_plight?: boolean; use_abyssal_hunter?: boolean
  dorm_notstationed_enabled?: boolean; dorm_trust_enabled?: boolean; reception_message_board?: boolean; reception_clue_exchange?: boolean; reception_send_clue?: boolean
  refresh?: boolean; force_refresh?: boolean; select?: number[]; confirm?: number[]; first_tags?: string | string[]; extra_tags_mode?: number | string
  set_time?: boolean; expedite?: boolean; expedite_times?: number; calculationOnly?: boolean; preserve_tags?: string | string[]
  level3_recruitment_permit_reserve?: number | string; recruitment_time?: Record<string, number | string>; skip_robot?: boolean
  visit_friends?: boolean; shopping?: boolean; buy_first?: string; blacklist?: string; force_shopping_if_credit_full?: boolean
  only_buy_discount?: boolean; reserve_max_credit?: boolean; credit_fight?: boolean; formation_index?: number | string
  award?: boolean; mail?: boolean; recruit?: boolean; orundum?: boolean; mining?: boolean; specialaccess?: boolean; signinevent?: boolean
  green_ticket_floor1?: boolean; green_ticket_floor2_headhunting_permit?: boolean; green_ticket_floor2_recruitment_permit?: boolean
  yellow_ticket_headhunting_permit?: boolean; yellow_ticket_module_data_block?: boolean; red_ticket_module_data_block?: boolean
  themes?: string | string[]
  [key: string]: TaskParamValue
}

export interface AutomationAvailableTask {
  id: TaskCommandId; name: string; icon: ReactNode; description: string; defaultParams: TaskParams; paramFields: TaskParamField[]; taskType?: string
}

export interface TaskFlowItem extends Omit<AutomationAvailableTask, 'id'> {
  id: string; commandId: TaskCommandId; params: TaskParams; enabled: boolean
}

export interface ConnectionTestStatus { success: boolean; message: string }

export interface RoguelikeTask { id: string; name: string; command: string; placeholder: string; hasAdvanced: boolean; description: string }
export interface RoguelikeCoreChar { name: string; use_support: boolean }
export interface RoguelikeAdvancedOption {
  key: string; label: string
  type: 'text' | 'number' | 'select' | 'checkbox' | 'core-char-list' | 'blackflow-rewards' | 'collectible-start-list'
  placeholder?: string; helper?: string; options?: Array<{ value: string; label: string }>
  themes?: string[]; modes?: string[]; defaultValue?: string
  requires?: { key: string; equals?: string | number | boolean; oneOf?: Array<string | number | boolean> }
}
export interface RoguelikeTaskInputs { [taskId: string]: string }
export interface RoguelikeAdvancedParams { [taskId: string]: { [key: string]: string | number | boolean | RoguelikeCoreChar[] | Record<string, boolean> } }

export interface CombatTask { id: string; name: string; command: string; placeholder: string; icon: ReactNode; hasAdvanced: boolean; description: string }
export interface CombatAdvancedOption {
  key: string; label: string; type: 'text' | 'number' | 'select' | 'checkbox'; param: string
  placeholder?: string; helper?: string; options?: Array<{ value: string; label: string }>
}
export interface CombatTaskInputs { [taskId: string]: string }
export interface CombatAdvancedParams { [taskId: string]: { [key: string]: string | number | boolean } }
export type FormationMode = 'auto' | 'on' | 'off'
export interface AutoFormationConfig { [taskId: string]: boolean | FormationMode }

export interface CopilotSetItem {
  id: number; name?: string; stage?: string; stageId?: string; operators?: string; uri?: string
  presetFormation?: boolean; supportsRaid?: boolean; difficulty?: number; difficultyMode?: 'normal' | 'raid' | 'both' | 'unknown'
  completedModes?: Array<'normal' | 'raid'>
}
export interface CopilotSetInfo {
  type: 'single' | 'set'; id: string; name: string; stage?: string; operators?: string; note?: string
  difficulty?: number; difficultyMode?: 'normal' | 'raid' | 'both' | 'unknown'
  copilots?: CopilotSetItem[]; currentIndex?: number
}
interface CopilotSearchEntry { id: string; uri: string; views: number; hotScore: number; stageName?: string; title?: string; difficulty?: number; difficultyMode?: 'normal' | 'raid' | 'both' | 'unknown' }
export interface CopilotSearchResult { stage: string; copilots: CopilotSearchEntry[]; recommended?: { uri: string } }
export interface ParadoxSearchResult { operator: string; copilots: CopilotSearchEntry[]; recommended?: { uri: string } }

export interface MaaConnectionConfig {
  adb_path: string; address: string; config?: string; client_type?: string; preset?: string; touch_mode?: string; gpu_ocr?: string
  auto_reconnect?: boolean; deployment_with_pause?: boolean; adb_lite_enabled?: boolean
  connection_extras?: Record<string, Record<string, unknown>>
}
export type GitHubMirrorMode = 'auto' | 'direct' | 'custom'
export interface ResourceSourceConfig {
  type: 'git' | 'mirrorchyan'
  hasCdk: boolean
  cdkMasked?: string
  checkInterval?: number
  githubMirrorMode?: GitHubMirrorMode
  githubMirrorUrl?: string
  proxyUrl?: string
}
export interface ResourceSourceUpdate {
  type: 'git' | 'mirrorchyan'
  cdk?: string
  checkInterval?: number
  githubMirrorMode?: GitHubMirrorMode
  githubMirrorUrl?: string
  proxyUrl?: string
}
export interface AutoUpdateConfig { enabled: boolean; time: string; updateCore: boolean; updateResources: boolean }
export interface ConfigSection { id: 'connection' | 'updates' | 'system'; name: string; icon: ReactNode }
export interface UpdateStatus { core: boolean }

export interface LogEntry {
  time: string; level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'; message: string; rawMessage?: string
  sequence?: number; runId?: string | null; operationId?: string | null
}
export interface LogFile { name: string; path: string; size: number; modified: string }

export interface DropRecordsProps { dropStatistics: DropStatistics | null; dropDays: number; setDropDays: (days: number) => void; onRefresh: () => void }
interface DropDailyTrend { date: string; sanity: number; medicine: number; stone: number; battles: number; items: Record<string, number> }
export interface DropStatistics {
  total: { sanity: number; battles: number; medicine: number; stone: number }
  items: { [itemName: string]: { count: number; iconId?: string; stages?: Record<string, number> } }
  stages: { [stageName: string]: { battles: number; sanity: number; items: { [itemName: string]: number } } }
  dailyTrend?: DropDailyTrend[]
  dateRange: { start: string | null; end: string | null; days: number }
}

interface DepotItem { id: string; name: string; iconId: string; count: number; classifyType: string }
export interface DepotDataDetailed { itemCount: number; items: DepotItem[]; path?: string; timestamp: string; source?: string; complete?: boolean }
interface OperatorCatalogEntry { id: string; name: string; rarity: number; own: boolean }
export interface OperatorSkillState { id: string; level: number }
export interface OperatorEquipState { id: string; name?: string; typeIcon?: string; level: number; locked?: boolean }
export interface OperatorDetailed {
  id: string; name: string; rarity: number; profession: string; position?: string
  level: number; elite: number; potential: number; currentElite?: number; hasMaterialData?: boolean
  favor?: number; mainSkillLevel?: number; skinId?: string; defaultEquipId?: string
  skills?: OperatorSkillState[]; equips?: OperatorEquipState[]
}
export interface OperBoxData { operCount: number; totalOperCount?: number; data: OperatorDetailed[]; allOpers?: OperatorCatalogEntry[]; path?: string; timestamp: string; source?: string }

export type FilterRarity = 'all' | '1' | '2' | '3' | '4' | '5' | '6'
export type FilterElite = 'all' | '0' | '1' | '2'
export type FilterPotential = 'all' | '1' | '2' | '3' | '4' | '5' | '6'
export type FilterOwnership = 'all' | 'owned' | 'unowned'
export type FilterProfession = 'all' | 'PIONEER' | 'WARRIOR' | 'TANK' | 'SNIPER' | 'CASTER' | 'MEDIC' | 'SUPPORT' | 'SPECIAL'
export type SortBy = 'default' | 'level' | 'rarity' | 'favor' | 'potential'
export type SortDirection = 'asc' | 'desc'
export type ActiveTask = 'depot' | 'operbox' | null
export type ActiveTab = 'operbox' | 'depot' | 'drops'
export type OpenMenu = 'rook' | 'profession' | null

export interface MaterialNode { id: string; name: string; iconId?: string; count: number; have: number; needed: number; stillNeeded: number; craftable?: boolean; children?: MaterialNode[] }
export interface TrainingOperator {
  id: string; name: string; rarity: number; profession: string; currentElite: number; currentLevel?: number; targetElite: number
  owned?: boolean; hasMaterialData?: boolean; canTrain?: boolean
  disabledReason?: 'unowned' | 'missing_material_data' | 'already_elite2' | null
  trainingStatus?: 'trainable' | 'unowned' | 'missing_material_data' | 'already_elite2'
  materials?: MaterialNode[]; progress?: number
}
export interface TrainingQueueItem {
  operatorId: string; operator: { name: string; rarity: number; profession: string }
  currentElite: number; targetElite: number; materials: MaterialNode[]; progress: number; isComplete?: boolean
  settings?: { useMedicine?: number; useStone?: number; autoSwitch?: boolean; notifyOnComplete?: boolean }
}
export interface TrainingSettings { useMedicine: number; useStone: number; autoSwitch: boolean; notifyOnComplete: boolean; autoRunMission?: boolean }
interface TrainingPlanStage { stage: string; stageName?: string; totalTimes?: number; sanityPerRun?: number; isOpen?: boolean | { isOpen: boolean; reason?: string | null; stageName?: string }; isActivity?: boolean; activityName?: string; materials?: Array<{ id?: string; name: string; needed?: number; count?: number }> }
export interface TrainingPlan {
  mode?: 'current' | 'all'
  operators?: Array<{ id: string; name: string; rarity: number; currentElite: number; targetElite: number }>
  focusOperator?: { id: string; name: string; rarity: number } | null
  materials?: Array<{ id: string; name: string; count: number }>
  materialHierarchy?: MaterialNode[]; synthesisTree?: MaterialNode[]; stages?: TrainingPlanStage[]; openStages?: TrainingPlanStage[]; closedStages?: TrainingPlanStage[]
  totalSanity?: number; estimatedTime?: string | number; warnings?: string[]
  summary?: { totalStages?: number; totalTimes?: number; totalSanity?: number; backlogCount?: number; openStageCount?: number; closedStageCount?: number }
}

export type ModuleStatusFilter = 'upgradable' | 'owned' | 'all'
export type ModuleStateFilter = 'all' | 'locked' | 'incomplete' | 'unlocked' | 'maxed'
export interface ModuleMissionState {
  id: string
  desc: string
  jumpStageId?: string
  jumpStageCode?: string
  status: 'completed' | 'pending'
}
export interface ModuleLevelCost {
  level: number
  lmd: number
  materials: Array<{ id: string; name: string; count: number }>
}
export interface OperatorModuleInfo {
  id: string
  name: string
  icon?: string
  typeIcon?: string
  typeName1?: string
  typeName2?: string
  typeLabel: string
  order: number
  unlockEvolvePhase: number
  unlockLevel: number
  unlockFavor: number
  hasUnlockMission: boolean
  missions: ModuleMissionState[]
  levels: ModuleLevelCost[]
  currentLevel: number
  locked: boolean
  equipped: boolean
  unlockReady: boolean
  canUpgrade: boolean
  levelKnown: boolean
}
export interface ModuleOperator {
  id: string
  name: string
  rarity: number
  profession: string
  professionId?: string
  owned: boolean
  currentElite: number
  currentLevel: number
  currentFavor: number
  modules: OperatorModuleInfo[]
  hasModuleData: boolean
  unlockedCount: number
  maxedCount: number
  totalModules: number
  canTrain: boolean
  disabledReason: 'unowned' | 'not_elite2' | 'already_maxed' | null
}
export interface ModuleOperatorCounts {
  upgradable: number
  owned: number
  all: number
}
export interface ModuleCatalogResponse {
  operators: ModuleOperator[]
  count: number
  counts: ModuleOperatorCounts
  hasModuleData: boolean
  hasSklandEquips: boolean
  missionProgressSupported: boolean
}
export interface ModuleQueueItem {
  id: string
  operatorId: string
  moduleId: string
  currentLevel: number
  targetLevel: number
  priority: number
  addedAt?: string
  missionCompleted?: boolean
  missionStatus?: 'pending' | 'completed' | 'failed' | 'skipped'
  missionLastError?: string
  missionCopilotUri?: string
  operator: { id: string; name: string; rarity: number; profession?: string }
  module: OperatorModuleInfo
  materials: MaterialNode[]
  lmd: { needed: number; have: number; stillNeeded: number }
  isComplete: boolean
  progress: number
}
export interface ModuleQueueResponse {
  queue: ModuleQueueItem[]
  settings: TrainingSettings
  lastUpdated?: string
  plan?: TrainingPlan | null
  smartStagesSynced?: boolean
  smartStageCount?: number
}

export type MasteryCandidateStatus = 'eligible' | 'owned' | 'all'
type MasteryDisabledReason = 'unowned' | 'state_unknown' | 'not_elite2' | 'missing_mastery_data' | 'no_skills' | 'invalid_skill'
export interface MasterySkillSummary {
  index: number
  skillId: string
  name: string
  iconId?: string | null
  currentMastery: number | null
}
export interface MasteryCandidate {
  id: string; name: string; rarity: number; profession: string; professionId: string; currentElite: number; currentLevel: number
  owned: boolean; ownedStateKnown: boolean; skillCount: number; skills?: MasterySkillSummary[]; eligible: boolean; disabledReason: MasteryDisabledReason | null
}
interface MasteryLevelMaterial extends MaterialNode { iconId: string }
interface MasterySkillLevel { level: number; materials: Array<{ id: string; name: string; count: number }>; unlock?: { phase?: string; level?: number }; materialNodes: MasteryLevelMaterial[] }
export interface SkillDetailLevel {
  masteryLevel: number
  description: string
  spCost: number
  initSp: number
  duration: number
  maxChargeTime?: number
}
interface MasterySkillDetail {
  index: number
  skillId: string
  name: string
  iconId: string | null
  iconUrl?: string
  spType?: string
  skillType?: string
  levelDetails?: SkillDetailLevel[]
  currentMastery?: number | null
  levels: MasterySkillLevel[]
  nextLevel: MasterySkillLevel | null
  nextMaterialNodes: MasteryLevelMaterial[]
}
export interface MasteryOperatorDetail {
  id: string; name: string; nameForMaa: string; role: string | null; rarity: number; profession: string; professionId: string
  currentElite: number; currentLevel: number; owned: boolean; ownedStateKnown: boolean; skills: MasterySkillDetail[]; clientType: string
  dataFreshness: { operbox: { timestamp: string | null; ageDays: number | null }; depot: { timestamp: string | null; ageDays: number | null }; mastery: { lastUpdated: string | null } }
}
export type MasteryItemPhase = 'queued' | 'starting' | 'running' | 'training' | 'verifying' | 'blocked' | 'skipped' | 'completed' | 'failed' | 'interrupted'
export type MasteryCampaignStatus = 'idle' | 'running' | 'paused' | 'stopping' | 'blocked' | 'completed' | 'interrupted'
export interface MasteryQueueSettings {
  probeIntervalMinutes: 60 | 120 | 360
  onItemBlocked: 'skip' | 'pause'
  autoStartGame: boolean
  autoCloseGame?: boolean
  notifyOnComplete: boolean
  notifyOnBlocked: boolean
  autoFarmMaterials?: boolean
  halfOffSwapEnabled?: boolean
  halfOffSwapOperator?: string
  halfOffSwapBufferMinutes?: number
}
export interface MasterySupportSwapStatus {
  enabled: boolean
  status: 'idle' | 'scheduled' | 'swapping' | 'swapped' | 'skipped' | 'too_late' | 'failed'
  itemId?: string
  operatorName?: string
  targetStep?: number
  swapOperator: string
  bufferMinutes: number
  currentTrainer?: string
  ascalonActive: boolean
  plannedAt?: string | null
  executedAt?: string | null
  message?: string
}
export interface MasteryQueueItem {
  id: string; operatorId: string; operatorName: string; nameForMaa?: string; role: string | null
  skillIndex: number; skillId: string | null; skillName: string; targetLevel: number; declaredLevel: number; confirmedLevel: number
  levelVerified: boolean; startedLevel: number | null; phase: MasteryItemPhase; enabled: boolean; order: number
  verifyCount: number; attempts: number; consecutiveFailures: number; lastErrorCode: string | null
  lastOutcome: { result?: string | null; resultDetail?: string | null; skillMastery?: number[] | null; runId?: string | null; at?: string | null; logCheckpointPresent?: boolean } | null
  trainingStartedAt: string | null; nextProbeAt: string | null; probeBackoffIndex: number
  blocked: { code: string; message: string; detail?: unknown; retryable: boolean; at: string } | null
  activeRunId: string | null; lastRunId: string | null
  recovery: { previousPhase: MasteryItemPhase; previousRunId: string | null; detectedAt: string } | null
  addedAt: string; updatedAt: string; completedAt: string | null; skippedAt: string | null
}
interface MasteryCampaign {
  status: MasteryCampaignStatus; activeItemId: string | null; activeStepRunId: string | null; settings: MasteryQueueSettings
  clientProfileId: string | null; clientType: string | null; startedAt: string | null; pausedReason: string | null; updatedAt: string
}
export interface MasteryAutoFarmStage {
  stage: string
  times: number
  isActivity?: boolean
  activityName?: string
}
export interface MasteryAutoFarmStatus {
  enabled: boolean
  syncedStages: MasteryAutoFarmStage[]
  closedStages: MasteryAutoFarmStage[]
  warnings: string[]
  updatedAt?: string | null
}
export interface MasteryQueueStatus {
  campaign: MasteryCampaign; items: MasteryQueueItem[]
  counts: { total: number; queued: number; training: number; blocked: number; completed: number }
  activeItem: MasteryQueueItem | null; nextActionableItem: MasteryQueueItem | null
  scheduler?: { running: boolean; tickMs: number; lastTickAt: string | null; lastTickError: string | null; tickInFlight: boolean }
  autoFarm?: MasteryAutoFarmStatus | null
  supportSwap?: MasterySupportSwapStatus | null
}

export interface SklandBinding { uid: string; channelName: string; nickname: string; isOfficial: boolean; isDefault?: boolean }
export interface SklandEquip { id: string; name?: string; typeIcon?: string; level: number; locked?: boolean }
export interface SklandProfile {
  level?: number; avatarType?: string; avatarId?: string; secretaryCharId?: string; secretarySkinId?: string
  resume?: string; registerTs?: number; lastOnlineTs?: number; mainStageProgress?: string
  charCount?: number; skinCount?: number; furnitureCount?: number
}
export interface SklandRoutine { dailyCurrent: number; dailyTotal: number; weeklyCurrent: number; weeklyTotal: number }
export interface SklandCampaign { current: number; total: number }
export interface SklandBuildingSummary {
  laborCurrent: number; laborMax: number; tiredCount: number; recruitReady: number; recruitTotal: number
  clueBoardCount: number; clueSharing?: boolean; hireRefreshCount: number
}
export interface SklandTraining { traineeId?: string; traineeName?: string; targetSkill: number; trainerId?: string; trainerName?: string; remainSecs: number; slotState: number }
export interface SklandCharacter {
  id: string; name: string; rarity?: number; profession?: string; evolvePhase: number; level: number
  potentialRank?: number; favorPercent?: number; mainSkillLevel?: number; skinId?: string; defaultEquipId?: string
  skills: Array<{ id: string; level: number }>; equips?: SklandEquip[]
}
export interface SklandSanity { current: number; max: number; reportAt: string; completeRecoveryTime?: number }
export interface SklandSnapshot {
  fetchedAt: string; uid: string; nickname?: string; characters: SklandCharacter[]
  items?: Array<{ id: string; count: number }>
  profile?: SklandProfile | null; routine?: SklandRoutine | null; campaign?: SklandCampaign | null
  building?: SklandBuildingSummary | null; training?: SklandTraining | null; sanity?: SklandSanity | null
}
export type AuthRole = 'admin' | 'member'
export interface AuthUser {
  id: string
  username: string
  displayName: string
  role: AuthRole
  disabled: boolean
  createdAt: string
  updatedAt: string
  lastLoginAt?: string
  activeSessions?: number
}
export interface AuthStatus {
  initialized: boolean
  authenticated: boolean
  user?: AuthUser | null
  username?: string
  currentSessionId?: string
  csrfToken?: string
}
export interface AuthSessionInfo {
  id: string
  userId?: string
  username: string
  device: string
  remoteAddr?: string
  rememberMe?: boolean
  createdAt: string
  lastUsedAt: string
  expiresAt: string
  current: boolean
}
export interface AuthPATInfo {
  id: string
  name: string
  prefix: string
  createdAt: string
  lastUsedAt?: string
  expiresAt?: string
}
export interface AuthPATIssued {
  token: string
  info: AuthPATInfo
}
export interface AuthAuditEvent {
  id: string
  userId?: string
  username?: string
  action: string
  device?: string
  remoteAddr?: string
  success: boolean
  detail?: string
  timestamp: string
}
export interface SklandAccountSummary {
  id: string
  uid: string
  channel?: string
  nickname?: string
  avatarType?: string
  avatarId?: string
  secretaryCharId?: string
  level?: number
  sanity?: SklandSanity | null
  autoRefresh?: boolean
  updatedAt?: string
  lastSyncedAt?: string
  characterCount: number
  bindings?: SklandBinding[]
  active: boolean
}
export interface SklandSignInConfig {
  autoSignIn: boolean
  arknights: boolean
  endfield: boolean
  notifyOnSignIn: boolean
}
export interface SklandSignInReward {
  name: string
  count: number
}
export interface SklandSignInGameResult {
  game: 'arknights' | 'endfield'
  gameName: string
  accountId?: string
  uid?: string
  roleId?: string
  serverId?: string
  nickname?: string
  channelName?: string
  status: 'signed' | 'already_signed' | 'failed'
  rewards?: SklandSignInReward[]
  message?: string
}
export interface SklandSignInRecord {
  date: string
  executedAt: string
  success: boolean
  results: SklandSignInGameResult[]
}
export interface SklandSignInSummary {
  config: SklandSignInConfig
  today: string
  signedToday: boolean
  lastRecord?: SklandSignInRecord | null
}
export interface SklandStatus {
  configured: boolean
  activeAccountId?: string
  accounts?: SklandAccountSummary[]
  uid?: string; channel?: string; nickname?: string; bindings?: SklandBinding[]
  updatedAt?: string; lastSyncedAt?: string; characterCount: number; itemCount?: number
  profile?: SklandProfile | null; routine?: SklandRoutine | null; campaign?: SklandCampaign | null
  building?: SklandBuildingSummary | null; training?: SklandTraining | null; sanity?: SklandSanity | null
  autoRefresh?: boolean
  signIn?: SklandSignInSummary | null
}
export interface SharedADBGuardResult {
  safe: boolean
  serverAddress: string
  serverStatus: 'running' | 'absent' | 'timeout' | 'redirected' | 'error'
  serverProtocol?: number
  clientProtocol?: number
  clientVersion?: string
  mismatch?: boolean
  summary: string
  remediation?: string
}
export interface MaintenanceWindow {
  id: string
  title: string
  url?: string
  updateType: 'major' | 'hot'
  startAt: string
  endAt: string
}
export interface DeferredScheduleInfo {
  scheduleId: string
  deferredAt: string
  resumeAt: string
  reason: string
}
export interface MaintenanceStatus {
  supported: boolean
  active: boolean
  upcoming: boolean
  deferEnabled: boolean
  clientType: string
  current?: MaintenanceWindow | null
  checkedAt?: string
  source?: string
  error?: string
  deferredSchedules?: DeferredScheduleInfo[]
}
export interface MasteryPreflight {
  supported: boolean; masteryData: { available: boolean; operatorCount: number; error: string | null }
  clientType: string; minimumMaaCliVersion: string; minimumMaaCoreVersion: string
  runtime: { supported: boolean; cli: string; core: string; minimumCli: string; minimumCore: string; reason: string | null }
}
export interface TrainingFilters { rarity: string; needsElite2: boolean; status: 'trainable' | 'owned' | 'all' }
export interface MaterialHierarchyNodeProps { node: MaterialNode; depth?: number }
