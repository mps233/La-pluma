const FULL_FMT = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const splitSecs = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60] as const

export function formatDurationMs(durationMs: number): string {
  const [h, m, s] = splitSecs(Math.max(0, Math.round(durationMs / 1000)))
  if (h > 0) return `${h} 小时 ${m} 分`
  return m > 0 ? (s > 0 ? `${m} 分 ${s} 秒` : `${m} 分钟`) : `${s} 秒`
}

export function formatElapsedDuration(elapsedMs: number | null): string | null {
  if (elapsedMs === null || !Number.isFinite(elapsedMs) || elapsedMs < 0) return null
  const [h, m, s] = splitSecs(Math.floor(elapsedMs / 1000))
  return h > 0 ? `${h} 小时 ${m} 分` : m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`
}

export function formatClockDuration(elapsedMs: number): string {
  const [h, m, s] = splitSecs(Math.max(0, Math.floor(elapsedMs / 1000)))
  const pad = (v: number) => String(v).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : FULL_FMT.format(date)
}

export function formatDateTimeCompact(value: string | null): string {
  if (!value) return '—'
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return '—'
  const date = new Date(time)
  const includeYear = date.getFullYear() !== new Date().getFullYear()
  return date.toLocaleString('zh-CN', { ...(includeYear ? { year: 'numeric' } : {}), month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function formatRemainingDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '已完成或空闲'
  const [h, m] = splitSecs(Math.floor(seconds))
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`
}

export function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}
