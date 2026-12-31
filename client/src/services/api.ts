import type { ApiResponse } from '@/types/api'
import type {
  AuthAuditEvent,
  AuthPATInfo,
  AuthPATIssued,
  AuthRole,
  AuthSessionInfo,
  AuthStatus,
  AuthUser,
  AutoUpdateConfig,
  CopilotSearchResult,
  DepotDataDetailed,
  DropStatistics,
  MaaConnectionConfig,
  MaintenanceStatus,
  MasteryCandidate,
  MasteryCandidateStatus,
  MasteryOperatorDetail,
  MasteryPreflight,
  MasteryQueueItem,
  MasteryQueueSettings,
  MasteryQueueStatus,
  ModuleCatalogResponse,
  ModuleQueueResponse,
  ModuleStateFilter,
  ModuleStatusFilter,
  OperBoxData,
  OperatorDetailed,
  ParadoxSearchResult,
  ResourceSourceConfig,
  ResourceSourceUpdate,
  SklandSignInConfig,
  SklandSignInSummary,
  SklandSnapshot,
  SklandStatus,
  TrainingOperator,
  TrainingPlan,
  TrainingQueueItem,
  TrainingSettings,
} from '@/types/components'
import type { CurrentRunSnapshot } from '@/types/run'
import { notifyAuthRequired, readAccessToken } from '@/utils/accessToken'
import { parseJsonResponse } from '@/utils/apiResponse'
import { bumpItemIconCacheVersion, getItemIconCacheVersion } from './itemIconCache'

export { parseJsonResponse }

export interface TaskConfig { name: string; type: string; params: Record<string, unknown>; [key: string]: unknown }
export type TaskConfigInput = TaskConfig | string
export interface WebrtcStatusData { installed?: boolean; serverRunning?: boolean; signalingUrl?: string; deviceId?: string; devices?: string[]; serverVersion?: string | null; [key: string]: unknown }
export interface WebrtcSnapshotData { deviceId: string; image: string; mediaType: string; size?: number; capturedAt?: string }
export interface MaaVersionData {
  cli?: string; core: string; raw: string
  resource?: { lastUpdated: string | null; modifiedAt: string | null; ageDays: number | null; status: 'current' | 'stale' | 'unknown'; message: string; activity?: unknown; gacha?: unknown }
}
export interface MaaUpdateProgressData {
  active: boolean; kind?: string; phase?: string; bytesDownloaded?: number; totalBytes?: number; percent?: number; message?: string
}
export interface MaaSanityReadingData { current: number; max: number; reportAt: string }
export interface RoguelikeSettlementData {
  gamePass?: boolean
  floor?: number
  step?: number
  combat?: number
  recruit?: number
  collection?: number
  boss?: number
  emergency?: number
  difficulty?: number
  score?: number
  exp?: number
  skill?: number
}
export interface RoguelikeProgressData {
  taskchain?: string
  status: 'running' | 'completed' | 'failed' | 'stopped' | string
  theme?: string
  floor?: number
  step?: number
  currentTask?: string
  currentNode?: string
  nodeType?: string
  lastEvent?: string
  lastOption?: string
  strategy?: string
  strategyOutcome?: string
  terminationReason?: string
  actionPoints?: number
  investmentCount?: number
  investmentTotal?: number
  investmentFull?: boolean
  completedNodes?: number
  milestones?: string[]
  recentEvents?: string[]
  settlement?: RoguelikeSettlementData
  runsCompleted?: number
}
export interface TaskStatusData {
  isRunning: boolean; taskName: string | null; startTime: number | null; taskType: string | null
  currentStage?: string | null; currentMode?: string | null; currentStep?: number | null; totalSteps?: number | null
  stopRequested: boolean; logs: unknown[]; sanity?: MaaSanityReadingData; roguelikeProgress?: RoguelikeProgressData
}
export interface ScheduleExecutionStatusData {
  isRunning: boolean; scheduleId: string | null; currentStep: number; totalSteps: number
  currentTask: string | null; currentTaskId?: string | null; message: string; startTime: number | null
  shouldStop: boolean; lastResult?: unknown; hasLastResult?: boolean; lastResultRevision?: number
  liveResult?: unknown; hasLiveResult?: boolean; liveResultRevision?: number
}
export interface MaaCallbackLogData { content: string; logPath: string; totalLines: number; returnedLines: number; sanity?: MaaSanityReadingData }
export interface ActivityStageDetail {
  value: string
  display?: string
  drop?: string
  orundumEfficiency?: string
}
export interface ActivityData {
  code: string | null; name: string | null; available?: boolean; status?: 'active' | 'none' | 'unavailable' | 'stale'
  failure?: { source?: string; message?: string } | null; startTime?: number | null; endTime?: number | null
  stages?: string[]; stageDetails?: ActivityStageDetail[]
  dataUpdatedAt?: number | null; lastSuccessAt?: number | null; [key: string]: unknown
}
export interface OcrCompatBackendSummary {
  activeBackend?: string
  fellBackToCpu?: boolean
  fallbackReason?: string
}
export interface OcrCompatCaseResult {
  id: string
  image: string
  useCharModel: boolean
  withoutDet: boolean
  passed: boolean
  evalOk: boolean
  elapsedMs: number
  activeBackend?: string
  fellBackToCpu?: boolean
  fallbackReason?: string
  matchedText?: string
  bestScore?: number
  resultCount: number
  failureReason?: string
}
export interface OcrCompatReport {
  passed: boolean
  gpuOcr: string
  clientType: string
  totalCases: number
  passedCases: number
  failedCases: number
  wordOcr?: OcrCompatBackendSummary
  charOcr?: OcrCompatBackendSummary
  cases: OcrCompatCaseResult[]
  durationMs: number
  message: string
  diagnosticText: string
}
export interface ActivityNavigationPreflightData {
  state?: string; canPrepare?: boolean; canRun?: boolean; reasonCode?: string | null; reason?: string
  activity?: { code?: string | null; name?: string | null; source?: string | null; stages?: string[] }
  navigation?: { source?: string; stageFile?: string; stageCount?: number; entryTask?: string; specialStages?: boolean } | null
}
export interface StopTaskData { task?: { success?: boolean; message?: string }; scheduleStopped?: boolean; stopRequested?: boolean; run?: unknown; stopped?: boolean; alreadyTerminal?: boolean }
export interface ScheduleExecutionResultData {
  success?: boolean; message?: string; stopped?: boolean; busy?: boolean; owner?: unknown; summary?: unknown
  runId?: string; state?: string; pollUrl?: string; stopUrl?: string; results?: unknown[]
  pending?: Array<{ itemIndex: number; [key: string]: unknown }>
  substitutions?: Array<{ itemIndex?: number; stage?: string; originalCopilotId?: number; copilotId?: number }>
  skipped?: Array<{ itemIndex?: number; stage?: string; reason?: string }>
}
export interface ManualCopilotSetResult {
  runId: string; state: string; setId: string; name: string; waitingForNext: boolean
  finished: boolean; stopped: boolean; nextItemIndex: number | null; taskResults: unknown[]; message: string
}
export interface LogFileContentData { content: string; totalLines?: number; returnedLines?: number }
export interface CopilotSetInfo { id: string; name: string; stages: string[] }
export interface TelegramConfig { enabled: boolean; botToken: string; chatId: string }
export interface WebhookConfig { enabled: boolean; url: string; header: string; secret: string }
export interface NotificationConfig { enabled: boolean; channels: { telegram: TelegramConfig; webhook: WebhookConfig } }
export interface TrainingQueueResponse {
  queue: TrainingQueueItem[]
  settings: TrainingSettings
  lastUpdated?: string
  activePlanMode?: 'current' | 'all'
  smartStagesSynced?: boolean
  smartStageCount?: number
}
export interface OperatorListData { operators: TrainingOperator[]; count?: number }
export interface ApplyTrainingPlanResult { success?: boolean; stageCount: number; totalStages?: number; hasFallback?: boolean }

export const API_BASE_URL = `${window.location.origin}/api`

export const getItemIconUrl = (iconId: string | number): string => {
  const path = `${API_BASE_URL}/maa-assets/item/${encodeURIComponent(String(iconId))}`
  const version = getItemIconCacheVersion()
  return version > 0 ? `${path}?v=${version}` : path
}

export const getModuleTypeIconUrl = (typeIcon?: string | null): string | null => {
  const raw = typeIcon?.trim() || ''
  if (!raw) return null
  const clean = raw.replace(/\.png$/i, '').toLowerCase()
  if (!clean) return null
  return `${API_BASE_URL}/maa-assets/module-type/${encodeURIComponent(clean)}`
}

export const getActivityBannerUrl = (code?: string | null, name?: string | null): string | null => {
  const cleanCode = code?.trim() || ''
  const cleanName = name?.trim() || ''
  if (!cleanCode && !cleanName) return null
  const sp = new URLSearchParams()
  if (cleanCode) sp.set('code', cleanCode)
  if (cleanName) sp.set('name', cleanName)
  return `${API_BASE_URL}/maa-assets/activity-banner?${sp.toString()}`
}

export const getActivityLogoUrl = (code?: string | null, name?: string | null): string | null => {
  const cleanCode = code?.trim() || ''
  const cleanName = name?.trim() || ''
  if (!cleanCode && !cleanName) return null
  const sp = new URLSearchParams()
  if (cleanCode) sp.set('code', cleanCode)
  if (cleanName) sp.set('name', cleanName)
  return `${API_BASE_URL}/maa-assets/activity-logo?${sp.toString()}`
}

let runtimeCsrfToken = ''

export const setCsrfToken = (token: string | null | undefined) => {
  runtimeCsrfToken = token?.trim() || ''
}

const readCsrfCookie = (): string => {
  if (runtimeCsrfToken) return runtimeCsrfToken
  if (typeof document === 'undefined' || !document.cookie) return ''
  const match = document.cookie.match(/(?:^|;\s*)la_pluma_csrf=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

export const fetchWithAuth = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const headers = new Headers(init.headers || {})
  const token = readAccessToken()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
    headers.set('X-La-Pluma-Token', token)
  }
  const method = (init.method || 'GET').toUpperCase()
  if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    const csrf = readCsrfCookie()
    if (csrf && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrf)
    }
  }
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  const isAuthEndpoint = /\/api\/auth\/(status|setup|login|logout)(\?|$)/.test(url)
  try {
    const response = await fetch(input, { credentials: 'same-origin', ...init, headers })
    if (response.status === 401 && !isAuthEndpoint) notifyAuthRequired()
    return response
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('当前网络已断开，请恢复连接后重试')
    throw new Error('无法连接后端服务，请确认服务已启动')
  }
}

const enc = encodeURIComponent
const req = <T = unknown>(path: string, init?: RequestInit): Promise<ApiResponse<T>> =>
  fetchWithAuth(`${API_BASE_URL}${path}`, init).then(r => parseJsonResponse<ApiResponse<T>>(r))
const jsonReq = <T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<ApiResponse<T>> =>
  req<T>(path, {
    method,
    ...(signal ? { signal } : {}),
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
const get = <T = unknown>(path: string, signal?: AbortSignal) => req<T>(path, signal ? { signal } : undefined)
const post = <T = unknown>(path: string, body?: unknown, signal?: AbortSignal) => jsonReq<T>('POST', path, body, signal)
const put = <T = unknown>(path: string, body?: unknown, signal?: AbortSignal) => jsonReq<T>('PUT', path, body, signal)
const patch = <T = unknown>(path: string, body?: unknown, signal?: AbortSignal) => jsonReq<T>('PATCH', path, body, signal)
const del = <T = unknown>(path: string, signal?: AbortSignal) => jsonReq<T>('DELETE', path, undefined, signal)
const postBumpIcons = async (path: string, body?: unknown): Promise<ApiResponse> => {
  const result = await post(path, body)
  if (result.success) bumpItemIconCacheVersion()
  return result
}

type CopilotSetPayload = { raid: 'normal' | 'raid' | 'both'; selectedIndexes: number[]; options?: Record<string, unknown> }

export interface AppUpdateStatus {
  currentVersion: string
  latestVersion?: string
  hasUpdate: boolean
  releaseName?: string
  releaseUrl?: string
  downloadUrl?: string
  assetName?: string
  assetSize?: number
  installUrl?: string
  installAssetName?: string
  installAssetSize?: number
  checksumsUrl?: string
  publishedAt?: string
  notes?: string
  checkedAt?: string
  platform?: string
  arch?: string
  canAutoInstall?: boolean
  canRemoteInstall?: boolean
  checkError?: string
}

export interface AppUpdateProgress {
  active: boolean
  phase: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'installing' | 'restarting' | 'error'
  downloaded?: number
  total?: number
  percent?: number
  message?: string
  mode?: string
  error?: string
}

export interface AppUpdateInstallResponse {
  started: boolean
  targetVersion?: string
  assetName?: string
  progress?: AppUpdateProgress
}

export const getAppUpdateStatus = (force = false, signal?: AbortSignal) =>
  get<AppUpdateStatus>(force ? '/agent/app-update?force=1' : '/agent/app-update', signal)

export const installAppUpdate = () =>
  post<AppUpdateInstallResponse>('/agent/app-update/install')

export const getAppUpdateProgress = (signal?: AbortSignal) =>
  get<AppUpdateProgress>('/agent/app-update/progress', signal)

export const maaApi = {
  getErrorMessage(result?: Partial<ApiResponse> | null, fallback = '未知错误'): string {
    return result?.message || result?.errorInfo?.message || result?.error || fallback
  },
  getVersion: () => get<MaaVersionData>('/agent/version'),
  getConfigDir: () => get<string>('/agent/config-directory'),
  openConfigDir: () => post('/agent/actions/open-config-directory'),
  executeCommand(
    command: string,
    args: string[] = [],
    taskConfig: TaskConfigInput | null = null,
    signal: AbortSignal | null = null,
    taskName: string | null = null,
    taskType: string | null = null,
    waitForCompletion = false,
  ): Promise<ApiResponse> {
    const body: Record<string, unknown> = { command, args, waitForCompletion }
    if (taskConfig) body.taskConfig = taskConfig
    if (taskName) body.taskName = taskName
    if (taskType) body.taskType = taskType
    return post('/agent/actions/run-task', body, signal ?? undefined)
  },
  executePredefinedTaskArgs(
    taskType: string, args: string[] = [], taskConfig: TaskConfigInput | null = null,
    signal: AbortSignal | null = null, taskName: string | null = null, taskTypeLabel: string | null = null, waitForCompletion = false,
  ): Promise<ApiResponse> {
    return this.executeCommand(taskType, args, taskConfig, signal, taskName, taskTypeLabel, waitForCompletion)
  },
  executePredefinedTask(
    taskType: string, params: string, taskConfig: TaskConfigInput | null = null,
    signal: AbortSignal | null = null, taskName: string | null = null, taskTypeLabel: string | null = null, waitForCompletion = false,
  ): Promise<ApiResponse> {
    const args = params ? (params.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || []).map(a => a.replace(/^("|')|("|')$/g, '')).filter(a => a.trim()) : []
    return this.executeCommand(taskType, args, taskConfig, signal, taskName, taskTypeLabel, waitForCompletion)
  },
  getActivityCopilotCandidates: (signal?: AbortSignal) => get('/agent/activity/copilot-candidates', signal),
  getCurrentRun: (signal?: AbortSignal) => get<CurrentRunSnapshot>('/agent/runs/current', signal),
  getTaskStatus: (signal?: AbortSignal) => get<TaskStatusData>('/agent/tasks/status', signal),
  stopTask: (runId?: string | null) => post<StopTaskData>('/agent/actions/stop', runId ? { runId } : undefined),

  getRealtimeLogs: (lines = 100, signal?: AbortSignal, afterSequence = 0) =>
    get(`/agent/logs/recent?lines=${lines}${afterSequence > 0 ? `&afterSequence=${afterSequence}` : ''}`, signal),
  getMaaCallbacks: (lines = 2000, signal?: AbortSignal) => get<MaaCallbackLogData>(`/agent/logs/maa-callbacks?lines=${lines}`, signal),
  getLogFiles: () => get('/agent/logs/files'),
  readLogFile: (filePath: string, lines = 1000) => get<LogFileContentData>(`/agent/logs/files/${enc(filePath)}?lines=${lines}`),
  cleanupLogs: (maxSizeMB = 10) => post('/agent/logs/cleanup', { maxSizeMB }),

  getConfig: (profileName = 'default') => get<MaaConnectionConfig>(`/agent/config/maa/${profileName}`),
  saveConfig: (profileName = 'default', config: Record<string, unknown>) => post(`/agent/config/maa/${profileName}`, config),
  getResourceSource: () => get<ResourceSourceConfig>('/agent/config/cli/resource-source'),
  saveResourceSource: (payload: ResourceSourceUpdate) => post<ResourceSourceConfig>('/agent/config/cli/resource-source', payload),
  saveUserConfig: (configType: string, data: unknown) => post(`/agent/config/user/${configType}`, data),
  loadUserConfig: <T = unknown>(configType: string, signal?: AbortSignal) => get<T>(`/agent/config/user/${configType}`, signal),

  testConnection: (adbPath?: string, address?: string, signal?: AbortSignal) =>
    post('/agent/actions/test-connection', { ...(adbPath ? { adbPath } : {}), ...(address ? { address } : {}) }, signal),
  testOcrCompatibility: (params?: { gpuOcr?: string; clientType?: string }, signal?: AbortSignal) =>
    post<OcrCompatReport>('/agent/actions/test-ocr-compatibility', params ?? {}, signal),
  discoverDevices: (adbPath: string) => get(`/agent/actions/discover-devices?adbPath=${enc(adbPath)}`),
  getWebrtcStatus: () => get<WebrtcStatusData>('/agent/webrtc/status'),
  getWebrtcSnapshot: (deviceId = 'mumu-la-pluma') => get<WebrtcSnapshotData>(`/agent/webrtc/snapshot?deviceId=${enc(deviceId)}`),
  getClipboard: () => get<{ text?: string }>('/agent/clipboard'),
  setClipboard: (text: string, paste = true) => post('/agent/clipboard', { text, paste }),
  sendPreviewKeyevent: (keycode: number, profileId = 'default') =>
    post<{ keycode: number; via?: string }>('/agent/preview/keyevent', { keycode, profileId }),
  stopWebrtc: () => post('/agent/webrtc/stop'),
  startWebrtc: (
    profileId = 'default', deviceId = 'mumu-la-pluma', signal?: AbortSignal,
    options?: { max_fps?: number; max_size?: number; bitrate?: number },
  ) => post<WebrtcStatusData>('/agent/webrtc/start', {
    profileId, deviceId,
    ...(options?.max_fps ? { maxFps: options.max_fps } : {}),
    ...(options?.max_size ? { maxSize: options.max_size } : {}),
    ...(options?.bitrate ? { bitRate: options.bitrate } : {}),
  }, signal),
  async captureScreenFrame(profileId = 'default', signal?: AbortSignal): Promise<Blob> {
    const response = await fetchWithAuth(`${API_BASE_URL}/agent/screen/frame?profileId=${enc(profileId)}`, { signal })
    if (!response.ok) throw new Error(`截图失败: HTTP ${response.status}`)
    return response.blob()
  },
  getDeviceStats: (address?: string) => get(`/agent/device-stats${address ? `?address=${enc(address)}` : ''}`),

  getActivity: (clientType?: string) => get<ActivityData>(`/agent/activity${clientType ? `?clientType=${enc(clientType)}` : ''}`),
  getActivityPreflight: (clientType?: string) =>
    get<ActivityNavigationPreflightData>(`/agent/activity/preflight${clientType ? `?clientType=${enc(clientType)}` : ''}`),

  setupSchedule: (scheduleId = 'default', times: string[], taskFlow: unknown[]) => post('/agent/schedules', { scheduleId, times, taskFlow }),
  stopSchedule: (scheduleId = 'default') => del(`/agent/schedules/${scheduleId}`),
  getScheduleExecutionStatus: (signal?: AbortSignal, includeResult = false) =>
    get<ScheduleExecutionStatusData>(`/agent/schedules/execution${includeResult ? '?includeResult=true' : ''}`, signal),
  executeScheduleNow: (scheduleId = 'default', taskFlow: unknown[], waitForCompletion = true) =>
    post<ScheduleExecutionResultData>(`/agent/schedules/${scheduleId}/execute`, { taskFlow, waitForCompletion }),

  updateMaaCore: (version?: string) => postBumpIcons('/agent/actions/update-core', version ? { version } : undefined),
  hotUpdateResources: () => postBumpIcons('/agent/actions/hot-update-resources'),
  getUpdateProgress: () => get<MaaUpdateProgressData>('/agent/updates/progress'),
  cancelUpdate: () => post('/agent/actions/cancel-update'),
  setupAutoUpdate: (config: AutoUpdateConfig) => post('/agent/actions/configure-auto-update', config),

  parseDepotData: () => post<DepotDataDetailed>('/agent/actions/depot-recognition'),
  parseOperBoxData: () => post<OperBoxData>('/agent/actions/operbox-recognition'),
  getDepotData: () => get<DepotDataDetailed>('/agent/data/depot'),
  getCopilotInfo: (copilotId: string) => get<CopilotSetInfo>(`/agent/copilots/${copilotId}`),
  getCopilotSet: (copilotId: string) => get(`/agent/copilot-sets/${copilotId}`),
  getCopilotSetPlan: (copilotId: string, raid: 'normal' | 'raid' | 'both' = 'normal') =>
    get(`/agent/copilot-sets/${enc(copilotId)}/plan?raid=${raid}`),
  listCustomTools: () => get<{ tools?: unknown }>('/agent/custom-tools'),
  runCustomTool: (toolId: string, params: Record<string, unknown> = {}, options: { dryRun?: boolean; waitForCompletion?: boolean } = {}) =>
    post('/agent/actions/run-custom-tool', { toolId, params, dryRun: options.dryRun === true, waitForCompletion: options.waitForCompletion !== false }),
  runActivitySet: (setId: string, payload: CopilotSetPayload) =>
    post<ScheduleExecutionResultData>('/agent/activity/run', { setId, raid: payload.raid, selectedIndexes: payload.selectedIndexes, options: payload.options || {}, waitForCompletion: true }),
  runActivityFallback: (payload: { options?: Record<string, unknown> } = {}) =>
    post<ScheduleExecutionResultData>('/agent/activity/run', { selectedIndexes: [], options: payload.options || {}, waitForCompletion: true }),
  startManualCopilotSet: (copilotId: string, payload: CopilotSetPayload) =>
    post<ManualCopilotSetResult>(`/agent/copilot-sets/${enc(copilotId)}/manual/start`, payload),
  continueManualCopilotSet: (runId: string, options?: Record<string, unknown>) =>
    post<ManualCopilotSetResult>('/agent/actions/continue-copilot-set', { runId, ...(options ? { options } : {}) }),
  executeCopilotSetPlan: (copilotId: string, payload: CopilotSetPayload) =>
    post<ScheduleExecutionResultData>(`/agent/copilot-sets/${enc(copilotId)}/execute`, payload),
  resetCopilotSetProgress: (copilotId: string) =>
    req(`/agent/copilot-sets/${enc(copilotId)}/reset-progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
}

export const getMasteryPreflight = () => get<MasteryPreflight>('/agent/operator-mastery/preflight')
export const getMasteryCatalog = (params: {
  clientType?: string; search?: string; rarity?: number | null; status?: MasteryCandidateStatus; limit?: number
} = {}) => {
  const sp = new URLSearchParams()
  if (params.clientType) sp.append('clientType', params.clientType)
  if (params.search) sp.append('search', params.search)
  if (params.rarity) sp.append('rarity', String(params.rarity))
  if (params.status) sp.append('status', params.status)
  if (params.limit) sp.append('limit', String(params.limit))
  return get<{ operators: MasteryCandidate[]; total: number; dataFreshness: unknown }>(`/agent/operator-mastery/catalog?${sp}`)
}
export const getMasteryOperator = (operatorId: string, declaredLevel = 0) =>
  get<MasteryOperatorDetail>(`/agent/operator-mastery/operators/${enc(operatorId)}?${new URLSearchParams({ declaredLevel: String(declaredLevel) })}`)
export const getMasteryStatus = () => get<MasteryQueueStatus>('/agent/operator-mastery/status')
export const addMasteryTargets = (items: Array<{ operatorId: string; skillIndex: number; targetLevel: number; declaredLevel?: number }>) =>
  post<{ items: MasteryQueueItem[]; added: number }>('/agent/operator-mastery/items', { items })
export const updateMasteryTarget = (id: string, patchBody: { targetLevel?: number; enabled?: boolean }) =>
  patch<MasteryQueueItem>(`/agent/operator-mastery/items/${enc(id)}`, patchBody)
export const removeMasteryTarget = (id: string) => del(`/agent/operator-mastery/items/${enc(id)}`)
export const reorderMasteryTargets = (order: string[]) => put<{ items: MasteryQueueItem[] }>('/agent/operator-mastery/items/order', { order })
export const updateMasterySettings = (settings: Partial<MasteryQueueSettings>) => put<MasteryQueueSettings>('/agent/operator-mastery/settings', settings)
export const pauseMasteryCampaign = () => post<MasteryQueueStatus>('/agent/operator-mastery/pause', {})
export const resumeMasteryCampaign = () => post<MasteryQueueStatus>('/agent/operator-mastery/resume', {})
export const retryMasteryTarget = (id: string) => post<MasteryQueueItem>(`/agent/operator-mastery/items/${enc(id)}/retry`, {})

export const getAuthStatus = () => get<AuthStatus>('/auth/status')
export const setupAuthAccount = (payload: { username: string; displayName?: string; password: string; rememberMe?: boolean }) =>
  post<AuthStatus & { session?: AuthSessionInfo }>('/auth/setup', payload)
export const loginAuthAccount = (payload: { username: string; password: string; rememberMe?: boolean }) =>
  post<AuthStatus & { session?: AuthSessionInfo }>('/auth/login', payload)
export const logoutAuthAccount = () => post<{ authenticated: boolean }>('/auth/logout', {})
export const updateAuthProfile = (payload: { displayName?: string; username?: string }) =>
  patch<{ user: AuthUser }>('/auth/profile', payload)
export const changeAuthPassword = (payload: { currentPassword: string; newPassword: string }) =>
  post<{ updated: boolean }>('/auth/password', payload)
export const getAuthSessions = () => get<{ sessions: AuthSessionInfo[] }>('/auth/sessions')
export const revokeAuthSession = (id: string) =>
  del<{ revoked: string; revokedCurrent?: boolean }>(`/auth/sessions/${enc(id)}`)
export const revokeOtherAuthSessions = () => post<{ removed: number }>('/auth/sessions/revoke-others', {})
export const getAuthTokens = () => get<{ tokens: AuthPATInfo[] }>('/auth/tokens')
export const createAuthToken = (payload: { name: string; expiresInDays?: number }) =>
  post<AuthPATIssued>('/auth/tokens', payload)
export const revokeAuthToken = (id: string) => del<{ revoked: string }>(`/auth/tokens/${enc(id)}`)
export const getAuthAuditLogs = (limit = 50) => get<{ events: AuthAuditEvent[] }>(`/auth/audit?limit=${limit}`)
export const getAuthUsers = () => get<{ users: AuthUser[] }>('/auth/users')
export const createAuthUser = (payload: { username: string; displayName?: string; password: string; role: AuthRole }) =>
  post<{ user: AuthUser }>('/auth/users', payload)
export const updateAuthUser = (id: string, payload: { displayName?: string; role?: AuthRole; disabled?: boolean; password?: string }) =>
  patch<{ user: AuthUser }>(`/auth/users/${enc(id)}`, payload)
export const deleteAuthUser = (id: string) => del<{ deleted: string }>(`/auth/users/${enc(id)}`)

export const getSklandStatus = () => get<SklandStatus>('/agent/skland/status')
export const getSklandSnapshot = () => get<{ available: boolean; snapshot: SklandSnapshot }>('/agent/skland/snapshot')
export const loginSkland = (account: string, password: string, uid?: string, accountId?: string) =>
  post<SklandStatus>('/agent/skland/login', { account, password, uid: uid || '', accountId: accountId || '' })
export const saveSklandCredentials = (cred: string, token: string, uid?: string, accountId?: string) =>
  post<SklandStatus>('/agent/skland/credentials', { cred, token, uid: uid || '', accountId: accountId || '' })
export const clearSklandCredentials = () => del('/agent/skland/credentials')
export const removeSklandAccount = (accountId: string) => del<SklandStatus>(`/agent/skland/accounts/${enc(accountId)}`)
export const syncSkland = () => post<SklandStatus>('/agent/skland/sync', {})
export const selectSklandAccount = (accountId: string) => post<SklandStatus>('/agent/skland/select-account', { accountId })
export const selectSklandUid = (uid: string) => post<SklandStatus>('/agent/skland/select-uid', { uid })
export const getSklandSignInStatus = () => get<SklandSignInSummary>('/agent/skland/sign-in')
export const updateSklandSignInConfig = (config: SklandSignInConfig) => put<SklandSignInSummary>('/agent/skland/sign-in/config', config)
export const runSklandSignIn = () => post<SklandSignInSummary>('/agent/skland/sign-in', {})

export const getMaintenanceStatus = (options?: { clientType?: string; refresh?: boolean }, signal?: AbortSignal) => {
  const sp = new URLSearchParams()
  if (options?.clientType) sp.set('clientType', options.clientType)
  if (options?.refresh) sp.set('refresh', 'true')
  const qs = sp.toString()
  return get<MaintenanceStatus>(`/agent/maintenance/status${qs ? `?${qs}` : ''}`, signal)
}
export const updateMaintenanceSettings = (deferEnabled: boolean) =>
  put<{ deferEnabled: boolean }>('/agent/maintenance/settings', { deferEnabled })

export const searchParadoxCopilot = (operatorName: string) => get<ParadoxSearchResult>(`/agent/paradox/search?name=${enc(operatorName)}`)
export const searchCopilot = (stageName: string) => get<CopilotSearchResult>(`/agent/copilot/search?stage=${enc(stageName)}`)

export const getTodayDrops = () => get('/agent/drops/today')
export const getDropStatistics = (days = 7) => get<DropStatistics>(`/agent/drops/statistics?days=${days}`)
export const getOpenTodayStages = () => get('/agent/stages/open-today')

const emptyNotificationConfig: NotificationConfig = {
  enabled: false,
  channels: {
    telegram: { enabled: false, botToken: '', chatId: '' },
    webhook: { enabled: false, url: '', header: '', secret: '' },
  },
}
export const cloneNotificationConfig = (config: Partial<NotificationConfig> = emptyNotificationConfig): NotificationConfig => ({
  enabled: Boolean(config?.enabled),
  channels: {
    telegram: {
      enabled: Boolean(config?.channels?.telegram?.enabled),
      botToken: config?.channels?.telegram?.botToken || '',
      chatId: config?.channels?.telegram?.chatId || '',
    },
    webhook: {
      enabled: Boolean(config?.channels?.webhook?.enabled),
      url: config?.channels?.webhook?.url || '',
      header: config?.channels?.webhook?.header || '',
      secret: config?.channels?.webhook?.secret || '',
    },
  },
})

let cachedNotificationConfig: NotificationConfig | null = null
let pendingNotificationConfig: Promise<ApiResponse<NotificationConfig>> | null = null

export const notificationsApi = {
  async getConfig(force = false): Promise<ApiResponse<NotificationConfig>> {
    if (!force && cachedNotificationConfig) return { success: true, data: cloneNotificationConfig(cachedNotificationConfig) }
    if (pendingNotificationConfig) return pendingNotificationConfig
    const request = get<NotificationConfig>('/agent/notifications/config').then((result) => {
      if (result.success) cachedNotificationConfig = cloneNotificationConfig(result.data)
      return { ...result, data: result.data ? cloneNotificationConfig(result.data) : undefined }
    })
    const shared = request.finally(() => { if (pendingNotificationConfig === shared) pendingNotificationConfig = null })
    pendingNotificationConfig = shared
    return shared
  },
  async saveConfig(config: NotificationConfig, signal?: AbortSignal): Promise<ApiResponse> {
    const result = await post('/agent/notifications/config', cloneNotificationConfig(config), signal)
    if (result.success) cachedNotificationConfig = cloneNotificationConfig(config)
    return result
  },
  testChannel: (channel: string, config: TelegramConfig | WebhookConfig, signal?: AbortSignal) =>
    post('/agent/actions/test-notification-channel', { channel, config }, signal),
}

export const getOperatorList = (
  filters: { rarity?: number; profession?: string; owned?: boolean; needsElite2?: boolean; status?: 'trainable' | 'owned' | 'all' } = {},
  signal?: AbortSignal,
) => {
  const sp = new URLSearchParams()
  if (filters.rarity) sp.append('rarity', String(filters.rarity))
  if (filters.profession) sp.append('profession', filters.profession)
  if (filters.owned !== undefined) sp.append('owned', String(filters.owned))
  if (filters.needsElite2) sp.append('needsElite2', 'true')
  if (filters.status) sp.append('status', filters.status)
  return get<OperatorListData | TrainingOperator[]>(`/agent/training/operators?${sp}`, signal)
}
export const getOperatorCounts = (filters: { rarity?: number } = {}, signal?: AbortSignal) => {
  const sp = new URLSearchParams()
  if (filters.rarity) sp.append('rarity', String(filters.rarity))
  return get<{ trainable: number; owned: number; all: number }>(`/agent/training/operator-counts?${sp}`, signal)
}
export const getAllOperators = () => get<OperatorDetailed[]>('/agent/data/operators')
export const getOperBoxData = () => get<OperBoxData>('/agent/data/operbox')
export const getTrainingQueue = () => get<TrainingQueueResponse>('/agent/training/queue')
export const addToTrainingQueue = (data: { operatorId: string; currentElite?: number; targetElite?: number }) => post('/agent/training/queue', data)
export const removeFromTrainingQueue = (operatorId: string) => del(`/agent/training/queue/${operatorId}`)
export const updateTrainingQueueOrder = (operatorIds: string[]) => put('/agent/training/queue/order', { operatorIds })
export const updateTrainingSettings = (settings: TrainingSettings) => put<TrainingSettings>('/agent/training/settings', settings)
export const generateTrainingPlan = (options: {
  mode?: 'current' | 'all'
  materials?: Array<{ id: string; name?: string; count: number }>
  label?: string
}) => post<TrainingPlan>('/agent/training/plan', options)
export const applyTrainingPlan = (data: { plan: TrainingPlan; settings?: TrainingSettings; merge?: boolean }) =>
  post<ApplyTrainingPlanResult>('/agent/actions/apply-training-plan', data)
export const fetchOperatorMaterials = () => post('/agent/actions/fetch-training-materials')
export const getModuleOperators = (
  filters: { rarity?: number; profession?: string; status?: ModuleStatusFilter; moduleState?: ModuleStateFilter; search?: string } = {},
  signal?: AbortSignal,
) => {
  const sp = new URLSearchParams()
  if (filters.rarity) sp.append('rarity', String(filters.rarity))
  if (filters.profession) sp.append('profession', filters.profession)
  if (filters.status) sp.append('status', filters.status)
  if (filters.moduleState) sp.append('moduleState', filters.moduleState)
  if (filters.search) sp.append('search', filters.search)
  return get<ModuleCatalogResponse>(`/agent/training/modules/operators?${sp}`, signal)
}
export const getModuleQueue = () => get<ModuleQueueResponse>('/agent/training/modules/queue')
export const addToModuleQueue = (data: { operatorId: string; moduleId: string; targetLevel: number }) =>
  post<ModuleQueueResponse>('/agent/training/modules/queue', data)
export const updateModuleQueueTarget = (id: string, targetLevel: number) =>
  patch<ModuleQueueResponse>(`/agent/training/modules/queue/${enc(id)}`, { targetLevel })
export const removeFromModuleQueue = (id: string) =>
  del<ModuleQueueResponse>(`/agent/training/modules/queue/${enc(id)}`)
export const reorderModuleQueue = (ids: string[]) =>
  put<ModuleQueueResponse>('/agent/training/modules/queue/order', { ids })
export const updateModuleSettings = (settings: TrainingSettings) =>
  put<TrainingSettings>('/agent/training/modules/settings', settings)
