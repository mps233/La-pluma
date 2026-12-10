export interface ScheduleTimeEntry { time: string; enabled: boolean }
export const DEFAULT_SCHEDULE_ENTRIES: ScheduleTimeEntry[] = [
  { time: '08:00', enabled: true }, { time: '14:00', enabled: true }, { time: '20:00', enabled: true },
]
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/
export const normalizeScheduleTimes = (times: string[]) => [...new Set(times.filter(t => TIME_RE.test(t)))]
export const formatScheduleTime = (hour: number, minute: number) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
export const parseScheduleTime = (time: string) => {
  const [h = '0', m = '0'] = time.split(':')
  const hour = Number(h), minute = Number(m)
  return { hour: Number.isFinite(hour) ? Math.min(23, Math.max(0, hour)) : 0, minute: Number.isFinite(minute) ? Math.min(59, Math.max(0, minute)) : 0 }
}
export function normalizeScheduleEntries(entries: ScheduleTimeEntry[]): ScheduleTimeEntry[] {
  const out: ScheduleTimeEntry[] = [], seen = new Set<string>()
  for (const e of entries) {
    if (!TIME_RE.test(e.time) || seen.has(e.time)) continue
    seen.add(e.time)
    out.push({ time: e.time, enabled: e.enabled !== false })
  }
  return out
}
export const scheduleEntriesFromTimes = (times: string[]) => normalizeScheduleEntries(normalizeScheduleTimes(times).map(time => ({ time, enabled: true })))
export const activeScheduleTimes = (entries: ScheduleTimeEntry[]) => entries.filter(e => e.enabled).map(e => e.time)
export function readScheduleEntries(schedule: { times?: unknown; entries?: unknown } | null | undefined): ScheduleTimeEntry[] {
  if (Array.isArray(schedule?.entries)) {
    const out = normalizeScheduleEntries(schedule.entries.map((e: unknown) => {
      if (typeof e === 'string') return { time: e, enabled: true }
      if (!e || typeof e !== 'object') return null
      const r = e as { time?: unknown; enabled?: unknown }
      return typeof r.time === 'string' ? { time: r.time, enabled: r.enabled !== false } : null
    }).filter((e): e is ScheduleTimeEntry => Boolean(e)))
    if (out.length > 0) return out
  }
  return Array.isArray(schedule?.times) ? scheduleEntriesFromTimes(schedule.times.filter((t): t is string => typeof t === 'string')) : []
}
