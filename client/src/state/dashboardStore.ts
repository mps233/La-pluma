import { create } from 'zustand'

const KEY = 'la-pluma-dashboard-cache'
const VERSION = 3
export const DASHBOARD_CACHE_MAX_FUTURE_SKEW_MS = 60_000

export interface ActivitySummary {
  available: boolean; status?: 'active' | 'none' | 'unavailable' | 'stale'; failure?: string
  code?: string; name?: string; tip?: string; startTime?: number; endTime?: number
  completion?: { known?: boolean; complete?: boolean; completedStages?: string[]; totalStages?: number }
}
export type DashboardFeedTone = 'accent' | 'mastery' | 'success' | 'warning' | 'danger' | 'info'
export interface ScheduleEventSummary {
  id: string
  badge: string
  title: string
  detail?: string
  tone: DashboardFeedTone
  timestamp?: string
}
interface ScheduleSummary {
  isRunning: boolean; currentTask?: string; currentStep?: number; totalSteps?: number
  message?: string; lastTask?: string; lastResult?: string; events?: ScheduleEventSummary[]
}
export interface TrainingSummaryOperator {
  id?: string
  name: string
  badge?: string
  subtitle?: string
  currentLevel?: number
  targetLevel?: number
  progress?: number
  active?: boolean
  ready?: boolean
  detail?: string
}
export interface TrainingSummaryTrackData {
  count: number
  operators: TrainingSummaryOperator[]
  live?: boolean
}
interface TrainingSummary {
  count: number
  topNames: string[]
  topOperators?: TrainingSummaryOperator[]
  mastery?: TrainingSummaryTrackData
  modules?: TrainingSummaryTrackData
}
export interface DropSummaryItem { name: string; count: number; iconId?: string }
export interface DropSummaryRecord {
  stage: string
  items: string
  itemDetails?: DropSummaryItem[]
  timestamp?: string
  source?: string
  mode?: string
  times?: number
  sanity?: number
}
interface DropSummary { count: number; recent: DropSummaryRecord[] }
interface OpenStageSummary { open: Array<{ stage: string; name: string }>; closed: Array<{ stage: string; name: string }> }
export interface DeviceStats {
  cpuPct?: number | null; load1m?: number | null; memPct?: number | null; memUsed?: string | null
  memTotal?: string | null; diskPct?: number | null; diskUsed?: string | null; diskTotal?: string | null; temp?: number | null
}
interface DashboardSnapshot {
  activitySummary: ActivitySummary; scheduleSummary: ScheduleSummary; trainingSummary: TrainingSummary
  dropSummary: DropSummary; openStageSummary: OpenStageSummary; deviceStats: DeviceStats | null
  temperatureHistory: number[]; lastUpdate: number | null
}
type DashboardSnapshotData = Omit<DashboardSnapshot, 'lastUpdate'>
export type DashboardBusinessSnapshot = Pick<DashboardSnapshotData, 'activitySummary' | 'scheduleSummary' | 'trainingSummary' | 'dropSummary' | 'openStageSummary'>
interface DashboardCacheState extends DashboardSnapshot {
  hasLoaded: boolean; lastRefreshAttemptAt: number | null
  finishRefresh: (attemptedAt: number, snapshot?: DashboardBusinessSnapshot) => void
  updateDeviceStats: (stats: DeviceStats) => void
  reset: () => void
}
interface PersistedDashboardCache { version: typeof VERSION; savedAt: number; snapshot: DashboardSnapshotData }

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isPct = (v: unknown): v is number => isFin(v) && v >= 0 && v <= 100
const isOptStr = (v: unknown) => v === undefined || typeof v === 'string'
const isOptBool = (v: unknown) => v === undefined || typeof v === 'boolean'
const isStrArr = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every(i => typeof i === 'string')
const isPairArr = (v: unknown, max: number, a: string, b: string) =>
  Array.isArray(v) && v.length <= max && v.every(i => isRec(i) && typeof i[a] === 'string' && typeof i[b] === 'string')

function isActivitySummary(v: unknown): v is ActivitySummary {
  if (!isRec(v) || typeof v.available !== 'boolean') return false
  if (!isOptStr(v.code) || !isOptStr(v.name) || !isOptStr(v.tip)) return false
  if (v.startTime !== undefined && (!isNonNegInt(v.startTime) || v.startTime <= 0)) return false
  if (v.endTime !== undefined && (!isNonNegInt(v.endTime) || v.endTime <= 0)) return false
  if (v.completion === undefined) return true
  return isRec(v.completion) && isOptBool(v.completion.known) && isOptBool(v.completion.complete)
    && (v.completion.completedStages === undefined || isStrArr(v.completion.completedStages, 500))
    && (v.completion.totalStages === undefined || isNonNegInt(v.completion.totalStages))
}

const FEED_TONES = new Set<string>(['accent', 'success', 'warning', 'danger', 'info'])
const isScheduleEvents = (v: unknown): v is ScheduleEventSummary[] =>
  Array.isArray(v) && v.length <= 20 && v.every(i =>
    isRec(i) && typeof i.id === 'string' && typeof i.badge === 'string' && typeof i.title === 'string'
    && typeof i.tone === 'string' && FEED_TONES.has(i.tone) && isOptStr(i.detail) && isOptStr(i.timestamp),
  )

const isScheduleSummary = (v: unknown): v is ScheduleSummary =>
  isRec(v) && typeof v.isRunning === 'boolean' && isOptStr(v.currentTask)
  && (v.currentStep === undefined || isNonNegInt(v.currentStep))
  && (v.totalSteps === undefined || isNonNegInt(v.totalSteps))
  && isOptStr(v.message) && isOptStr(v.lastTask) && isOptStr(v.lastResult)
  && (v.events === undefined || isScheduleEvents(v.events))

const isTrainingOperators = (v: unknown): v is TrainingSummaryOperator[] =>
  Array.isArray(v) && v.length <= 32 && v.every(i =>
    isRec(i) && typeof i.name === 'string' && isOptStr(i.id) && isOptStr(i.badge)
    && isOptStr(i.subtitle)
    && (i.currentLevel === undefined || isNonNegInt(i.currentLevel))
    && (i.targetLevel === undefined || isNonNegInt(i.targetLevel))
    && (i.progress === undefined || (isFin(i.progress) && i.progress >= 0 && i.progress <= 100))
    && isOptBool(i.active) && isOptBool(i.ready) && isOptStr(i.detail),
  )
const isTrainingTrackData = (v: unknown): v is TrainingSummaryTrackData =>
  isRec(v) && isNonNegInt(v.count) && isTrainingOperators(v.operators) && isOptBool(v.live)
const isDropItemDetails = (v: unknown): v is DropSummaryItem[] =>
  Array.isArray(v) && v.length <= 10 && v.every(i => isRec(i) && typeof i.name === 'string' && isFin(i.count) && isOptStr(i.iconId))
const isTrainingSummary = (v: unknown): v is TrainingSummary =>
  isRec(v) && isNonNegInt(v.count) && isStrArr(v.topNames, 10)
  && (v.topOperators === undefined || isTrainingOperators(v.topOperators))
  && (v.mastery === undefined || isTrainingTrackData(v.mastery))
  && (v.modules === undefined || isTrainingTrackData(v.modules))
const isDropSummary = (v: unknown): v is DropSummary =>
  isRec(v) && isNonNegInt(v.count) && Array.isArray(v.recent) && v.recent.length <= 50
    && v.recent.every(i =>
      isRec(i) && typeof i.stage === 'string' && typeof i.items === 'string'
      && (i.itemDetails === undefined || isDropItemDetails(i.itemDetails))
      && isOptStr(i.timestamp) && isOptStr(i.source) && isOptStr(i.mode)
      && (i.times === undefined || (isFin(i.times) && i.times >= 0))
      && (i.sanity === undefined || (isFin(i.sanity) && i.sanity >= 0)),
    )
const isOpenStageSummary = (v: unknown): v is OpenStageSummary => isRec(v) && isPairArr(v.open, 100, 'stage', 'name') && isPairArr(v.closed, 100, 'stage', 'name')

const isDeviceStats = (v: unknown): v is DeviceStats | null =>
  v === null || (isRec(v)
    && ['cpuPct', 'memPct', 'diskPct'].every(k => v[k] == null || isPct(v[k]))
    && (v.load1m == null || (isFin(v.load1m) && v.load1m >= 0))
    && (v.temp == null || isFin(v.temp))
    && ['memUsed', 'memTotal', 'diskUsed', 'diskTotal'].every(k => v[k] == null || typeof v[k] === 'string'))

const isBusinessSnapshot = (v: unknown): v is DashboardBusinessSnapshot & Record<string, unknown> =>
  isRec(v) && isActivitySummary(v.activitySummary) && isScheduleSummary(v.scheduleSummary)
    && isTrainingSummary(v.trainingSummary) && isDropSummary(v.dropSummary) && isOpenStageSummary(v.openStageSummary)

const isPersistedCache = (v: unknown): v is PersistedDashboardCache =>
  isRec(v) && v.version === VERSION && isNonNegInt(v.savedAt) && isRec(v.snapshot)
    && isBusinessSnapshot(v.snapshot) && isDeviceStats(v.snapshot.deviceStats)
    && Array.isArray(v.snapshot.temperatureHistory) && v.snapshot.temperatureHistory.length <= 36
    && v.snapshot.temperatureHistory.every(isFin)

const getStorage = (): Storage | null => {
  if (typeof window === 'undefined') return null
  try { return window.localStorage } catch { return null }
}

function persistCache(state: DashboardSnapshot) {
  if (!isNonNegInt(state.lastUpdate)) return
  const storage = getStorage()
  if (!storage) return
  const { activitySummary, scheduleSummary, trainingSummary, dropSummary, openStageSummary, deviceStats, temperatureHistory } = state
  const payload: PersistedDashboardCache = {
    version: VERSION, savedAt: state.lastUpdate,
    snapshot: { activitySummary, scheduleSummary, trainingSummary, dropSummary, openStageSummary, deviceStats, temperatureHistory },
  }
  if (!isPersistedCache(payload)) return
  try { storage.setItem(KEY, JSON.stringify(payload)) } catch { /* ignore */ }
}

function restoreCache() {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(KEY)
    if (!raw) return null
    const payload: unknown = JSON.parse(raw)
    if (!isPersistedCache(payload)) return null
    const now = Date.now()
    if (payload.savedAt > now + DASHBOARD_CACHE_MAX_FUTURE_SKEW_MS) return null
    const restoredAt = Math.min(payload.savedAt, now)
    const { isRunning: _wasRunning, currentTask: _staleTask, currentStep: _staleStep, totalSteps: _staleTotal, ...restoredSchedule } = payload.snapshot.scheduleSummary
    return {
      ...payload.snapshot,
      scheduleSummary: { ...restoredSchedule, isRunning: false },
      lastUpdate: restoredAt,
      hasLoaded: true,
      lastRefreshAttemptAt: restoredAt,
    }
  } catch { return null }
}

const emptyState = () => ({
  activitySummary: { available: false } as ActivitySummary,
  scheduleSummary: { isRunning: false } as ScheduleSummary,
  trainingSummary: { count: 0, topNames: [] } as TrainingSummary,
  dropSummary: { count: 0, recent: [] } as DropSummary,
  openStageSummary: { open: [], closed: [] } as OpenStageSummary,
  deviceStats: null as DeviceStats | null,
  temperatureHistory: [] as number[],
  lastUpdate: null as number | null,
  hasLoaded: false,
  lastRefreshAttemptAt: null as number | null,
})

export const useDashboardStore = create<DashboardCacheState>((set, get) => ({
  ...(restoreCache() ?? emptyState()),
  finishRefresh: (attemptedAt, snapshot) => {
    const valid = snapshot && isBusinessSnapshot(snapshot) ? snapshot : undefined
    set(s => valid
      ? { ...valid, deviceStats: s.deviceStats, temperatureHistory: s.temperatureHistory, hasLoaded: true, lastRefreshAttemptAt: attemptedAt, lastUpdate: attemptedAt }
      : { hasLoaded: true, lastRefreshAttemptAt: attemptedAt, lastUpdate: s.lastUpdate })
    if (valid) persistCache(get())
  },
  updateDeviceStats: (deviceStats) => {
    if (!isDeviceStats(deviceStats) || deviceStats === null) return
    set(s => ({
      deviceStats,
      temperatureHistory: Number.isFinite(deviceStats.temp) ? [...s.temperatureHistory, Number(deviceStats.temp)].slice(-36) : s.temperatureHistory,
    }))
  },
  reset: () => {
    try { getStorage()?.removeItem(KEY) } catch { /* ignore */ }
    set(emptyState())
  },
}))
