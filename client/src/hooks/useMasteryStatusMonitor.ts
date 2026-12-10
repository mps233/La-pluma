import { useEffect } from 'react'
import { getMasteryStatus } from '../services/api'
import { useMasteryStore } from '@/state'
import type { MasteryCampaignStatus, MasteryQueueStatus } from '../types/components'

const SETTLED: ReadonlySet<MasteryCampaignStatus> = new Set(['idle', 'paused', 'blocked', 'completed', 'interrupted'])

function settledOutcome(status: MasteryQueueStatus): string | null {
  if (status.campaign.status === 'completed') return '所有专精目标已处理完成'
  if (status.campaign.status === 'blocked') return status.campaign.pausedReason || '专精队列需要人工处理'
  return status.campaign.status === 'interrupted' ? '服务重启，专精状态需要复核' : null
}

export function useMasteryStatusMonitor() {
  useEffect(() => {
    let disposed = false, timer: number | null = null, inFlight = false, sawRunning = false
    let lastCampaign: MasteryCampaignStatus | null = null
    const clear = () => { if (timer !== null) { window.clearTimeout(timer); timer = null } }
    const schedule = (delay: number) => { if (!disposed) { clear(); timer = window.setTimeout(() => void request(), delay) } }

    const request = async () => {
      if (disposed || inFlight) return
      if (typeof document !== 'undefined' && document.hidden) { schedule(30_000); return }
      inFlight = true
      try {
        const res = await getMasteryStatus()
        if (disposed) return
        if (!res.success || !res.data) throw new Error(res.message || '获取专精状态失败')
        useMasteryStore.getState().applyStatus(res.data)
        const prev = lastCampaign, next = res.data.campaign.status
        lastCampaign = next
        if (next === 'running') sawRunning = true
        if (sawRunning && prev === 'running' && next !== 'running' && SETTLED.has(next)) {
          sawRunning = false
          const message = settledOutcome(res.data)
          if (message) useMasteryStore.getState().setLastOutcome({ status: next, at: Date.now(), message })
        }
      } catch (err) {
        if (disposed || (err instanceof Error && err.name === 'AbortError')) return
      } finally {
        if (!disposed) {
          inFlight = false
          schedule(useMasteryStore.getState().status?.campaign.status === 'running' ? 5_000 : 30_000)
        }
      }
    }

    const onVis = () => { clear(); if (typeof document !== 'undefined' && document.hidden) schedule(30_000); else void request() }
    const onOnline = () => { clear(); void request() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', onOnline)
    void request()
    return () => {
      disposed = true; clear()
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('online', onOnline)
    }
  }, [])
}
