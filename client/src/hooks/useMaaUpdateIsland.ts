import { useCallback, useEffect, useRef } from 'react'
import { maaApi } from '@/services/api'
import { useMaaUpdateStore, type MaaUpdateKind, type MaaUpdateOperation } from '@/state'
import type { ApiResponse } from '@/types/api'

export async function startMaaUpdate(kind: MaaUpdateKind, request: () => Promise<ApiResponse>, detail: string): Promise<ApiResponse> {
  const store = useMaaUpdateStore.getState()
  const token = store.begin(kind, detail)
  try {
    const res = await request()
    store.finish(token, res.success ? 'success' : 'error', res.success ? (res.message || '更新完成') : maaApi.getErrorMessage(res))
    return res
  } catch (err) {
    store.finish(token, 'error', err instanceof Error ? err.message : '网络错误')
    throw err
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
