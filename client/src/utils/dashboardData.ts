import type { DashboardBusinessSnapshot } from '@/state'

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
export const firstString = (...vals: unknown[]) => vals.find((v): v is string => typeof v === 'string' && v.trim().length > 0)
export const toOptionalTimestamp = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined)
export const asRecordArray = (v: unknown): Array<Record<string, unknown>> | null => (Array.isArray(v) && v.every(isRecord) ? v : null)

export function asStageSummaryArray(v: unknown): Array<{ stage: string; name: string }> | null {
  if (!Array.isArray(v) || v.length > 100) return null
  if (!v.every(i => isRecord(i) && typeof i.stage === 'string' && typeof i.name === 'string')) return null
  return v.map(i => ({ stage: i.stage as string, name: i.name as string }))
}

export const isValidActivityCompletion = (v: unknown) =>
  v == null || (isRecord(v)
    && (v.known === undefined || typeof v.known === 'boolean')
    && (v.complete === undefined || typeof v.complete === 'boolean')
    && (v.completedStages === undefined || (Array.isArray(v.completedStages) && v.completedStages.length <= 500 && v.completedStages.every(s => typeof s === 'string')))
    && (v.totalStages === undefined || (typeof v.totalStages === 'number' && Number.isSafeInteger(v.totalStages) && v.totalStages >= 0)))

export const normalizeActivityCompletion = (v: unknown): DashboardBusinessSnapshot['activitySummary']['completion'] =>
  !isRecord(v) ? undefined : {
    known: typeof v.known === 'boolean' ? v.known : undefined,
    complete: typeof v.complete === 'boolean' ? v.complete : undefined,
    completedStages: Array.isArray(v.completedStages) ? v.completedStages.filter((s): s is string => typeof s === 'string') : undefined,
    totalStages: typeof v.totalStages === 'number' ? v.totalStages : undefined,
  }

export const getUsageBarClass = (pct?: number | null) =>
  pct == null ? 'bg-[var(--app-accent)]' : pct >= 90 ? 'bg-[var(--app-danger)]' : pct >= 75 ? 'bg-[var(--app-warning)]' : 'bg-[var(--app-accent)]'

export const getUsageValueClass = (pct?: number | null) =>
  pct == null ? 'text-primary' : pct >= 90 ? 'text-[var(--app-danger-text)]' : pct >= 75 ? 'text-[var(--app-warning-text)]' : 'text-primary'
