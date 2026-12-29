import { useCallback, useEffect, useRef } from 'react'
import { maaApi } from '@/services/api'
import { useMaaUpdateStore, type MaaUpdateKind, type MaaUpdateOperation } from '@/state'
import type { ApiResponse } from '@/types/api'

function formatProgressBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export async function startMaaUpdate(kind: MaaUpdateKind, request: () => Promise<ApiResponse>, detail: string): Promise<ApiResponse> {
  const store = useMaaUpdateStore.getState()
  const token = store.begin(kind, detail)
  let stopped = false
  let timer: number | null = null

  if (typeof window !== 'undefined' && typeof maaApi.getUpdateProgress === 'function') {
    const poll = async () => {
      if (stopped) return
      try {
        const res = await maaApi.getUpdateProgress()
        if (stopped || !res.success || !res.data?.active) return
        const p = res.data
        const pct = typeof p.percent === 'number' && Number.isFinite(p.percent) ? Math.max(0, Math.min(100, Math.round(p.percent))) : null
        const byteText = p.totalBytes && p.totalBytes > 0 && typeof p.bytesDownloaded === 'number'
          ? ` (${formatProgressBytes(p.bytesDownloaded)} / ${formatProgressBytes(p.totalBytes)})`
          : ''
        const nextDetail = (p.message || detail) + (pct !== null && pct > 0 && pct < 100 ? ` · ${pct}%${byteText}` : '')
        useMaaUpdateStore.getState().update(token, {
          detail: nextDetail,
          percent: pct,
          phase: p.phase,
          bytesDownloaded: p.bytesDownloaded,
          totalBytes: p.totalBytes,
        })
      } catch {
        // Best-effort polling only.
      }
    }
    timer = window.setInterval(() => { void poll() }, 800)
  }

  try {
    const res = await request()
    useMaaUpdateStore.getState().finish(token, res.success ? 'success' : 'error', res.success ? (res.message || '更新完成') : maaApi.getErrorMessage(res))
    return res
  } catch (err) {
    useMaaUpdateStore.getState().finish(token, 'error', err instanceof Error ? err.message : '网络错误')
    throw err
  } finally {
    stopped = true
    if (timer !== null) window.clearInterval(timer)
  }
}

export function useMaaUpdateIsland(): { operation: MaaUpdateOperation | null } {
  const operation = useMaaUpdateStore(s => s.operation)
  const clear = useMaaUpdateStore(s => s.clear)
  const timerRef = useRef<number | null>(null)
  const clearTimer = useCallback(() => { if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null } }, [])

  useEffect(() => {
    clearTimer()
    if (!operation || operation.state === 'running') return undefined
    timerRef.current = window.setTimeout(() => { timerRef.current = null; clear(operation.token) }, operation.state === 'error' ? 9_000 : 5_000)
    return clearTimer
  }, [clear, clearTimer, operation])

  useEffect(() => clearTimer, [clearTimer])
  return { operation }
}
