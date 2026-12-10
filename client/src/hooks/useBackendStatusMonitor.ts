import { useEffect } from 'react'
import { maaApi } from '../services/api'
import { useStatusStore } from '@/state'
import { useOnlineStatus } from './useOnlineStatus'

const FALLBACK_MSG = '后端服务暂不可用，请确认服务已启动'
let latestProbeRevision = 0
export function invalidateBackendStatusProbe() { latestProbeRevision += 1 }

export async function probeBackendAvailability({ signal, showChecking = true }: { signal?: AbortSignal; showChecking?: boolean } = {}) {
  const rev = ++latestProbeRevision
  const store = useStatusStore.getState()
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false
  if (showChecking) store.setBackendStatus('checking')
  try {
    const res = await maaApi.getTaskStatus(signal)
    if (rev !== latestProbeRevision) return useStatusStore.getState().backendStatus === 'available'
    if (res.success) { store.setBackendStatus('available'); store.setActive(Boolean(res.data?.isRunning)); return true }
    store.setBackendStatus('unavailable', maaApi.getErrorMessage(res) || FALLBACK_MSG)
    return false
  } catch (err) {
    if (rev !== latestProbeRevision || (err instanceof Error && err.name === 'AbortError')) return useStatusStore.getState().backendStatus === 'available'
    store.setBackendStatus('unavailable', err instanceof Error ? err.message : FALLBACK_MSG)
    return false
  }
}

export function useBackendStatusMonitor() {
  useEffect(() => {
    let controller: AbortController | null = null, timer: number | null = null, disposed = false
    const clear = () => { if (timer !== null) { window.clearTimeout(timer); timer = null } }
    const abort = () => { clear(); controller?.abort(); controller = null }
    const schedule = () => {
      if (disposed || !navigator.onLine || document.hidden) return
      clear()
      timer = window.setTimeout(() => void runProbe(false), useStatusStore.getState().isActive ? 2_000 : 30_000)
    }
    const runProbe = async (showChecking: boolean) => {
      abort()
      const reqCtrl = new AbortController()
      controller = reqCtrl
      await probeBackendAvailability({ signal: reqCtrl.signal, showChecking })
      if (disposed || controller !== reqCtrl) return
      controller = null
      schedule()
    }
    const onOnline = () => void runProbe(true)
    const onOffline = () => { abort(); invalidateBackendStatusProbe() }
    const onFocus = () => { if (navigator.onLine && !document.hidden) void runProbe(false) }
    const onVis = () => { abort(); if (!document.hidden && navigator.onLine) void runProbe(false) }
    const unsub = useStatusStore.subscribe((s, prev) => { if (s.isActive !== prev.isActive) schedule() })

    if (navigator.onLine && !document.hidden) void runProbe(true)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      disposed = true; clear(); unsub()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVis)
      controller?.abort()
      invalidateBackendStatusProbe()
    }
  }, [])
}

export function useAutomationAvailability() {
  const isOnline = useOnlineStatus()
  const backendStatus = useStatusStore(s => s.backendStatus)
  const backendMessage = useStatusStore(s => s.backendMessage)
  return {
    isAvailable: isOnline && backendStatus === 'available',
    unavailableMessage: !isOnline ? '当前网络已断开，请恢复连接后重试'
      : backendStatus === 'unavailable' ? (backendMessage || FALLBACK_MSG) : '正在检查后端服务，请稍候',
  }
}
