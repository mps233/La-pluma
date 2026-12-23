import { useEffect } from 'react'
import { getSklandStatus, maaApi } from '@/services/api'
import { useSanityStore, useSklandStore, useStatusStore } from '@/state'
import type { SklandSanity } from '@/types/components'
import type { SanityReading } from '@/utils/maaSanity'

const SKLAND_POINT_MS = 360_000

const parseReportAt = (value: string | undefined) => {
  const parsed = Date.parse((value ?? '').trim().replace(' ', 'T'))
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function sklandSanityToReading(sanity: SklandSanity | null | undefined): SanityReading | null {
  if (!sanity || !Number.isFinite(sanity.current) || !Number.isFinite(sanity.max) || sanity.max <= 0) return null
  const reportAt = parseReportAt(sanity.reportAt)
  let current = sanity.current
  if (sanity.completeRecoveryTime && sanity.completeRecoveryTime > 0) {
    const rem = sanity.completeRecoveryTime * 1000 - reportAt
    if (rem > 0) {
      const computed = Math.max(0, sanity.max - Math.ceil(rem / SKLAND_POINT_MS))
      if (Math.abs(current - computed) > 1) current = computed
    } else {
      current = sanity.max
    }
  }
  return { current, max: sanity.max, reportAt }
}

/**
 * Single global poller for live sanity. Merges the newest reading from
 * MAA (asst.log sanity callbacks) and Skland into `useSanityStore`, so the
 * Dynamic Island battery and the Dashboard hero card never disagree.
 */
export function useSanityStatusMonitor() {
  useEffect(() => {
    let disposed = false, inFlight = false, timer: number | null = null, controller: AbortController | null = null

    const clear = () => { if (timer !== null) { window.clearTimeout(timer); timer = null } }
    const merge = (reading: SanityReading | null | undefined) => {
      if (reading) useSanityStore.getState().mergeReading(reading)
    }
    const ingestSkland = (sanity: SklandSanity | null | undefined) => merge(sklandSanityToReading(sanity))

    const schedule = () => {
      if (disposed) return
      clear()
      const running = useStatusStore.getState().runStatus.isRunning
      timer = window.setTimeout(() => void tick(), running ? 15_000 : 30_000)
    }

    const tick = async () => {
      if (disposed || inFlight) return
      inFlight = true
      const reqCtrl = new AbortController()
      controller = reqCtrl
      try {
        const [maaRes, sklandRes] = await Promise.all([
          maaApi.getTaskStatus(reqCtrl.signal),
          typeof getSklandStatus === 'function' ? getSklandStatus().catch(() => null) : Promise.resolve(null),
        ])
        if (disposed) return
        let next: SanityReading | null = null
        const maa = maaRes?.success ? maaRes.data?.sanity : null
        if (maa && Number.isFinite(maa.current) && Number.isFinite(maa.max) && maa.max > 0) {
          next = { current: maa.current, max: maa.max, reportAt: parseReportAt(maa.reportAt) }
        }
        const skReading = sklandSanityToReading(sklandRes?.success ? sklandRes.data?.sanity : null)
        if (skReading && (!next || skReading.reportAt >= next.reportAt)) next = skReading
        merge(next)
      } catch { /* keep last reading */ } finally {
        if (!disposed) {
          inFlight = false
          controller = null
          schedule()
        }
      }
    }

    ingestSkland(useSklandStore.getState().status?.sanity)
    const unsubscribeSkland = useSklandStore.subscribe((state, prev) => {
      if (state.status?.sanity === prev.status?.sanity) return
      ingestSkland(state.status?.sanity)
    })
    const unsubscribeRun = useStatusStore.subscribe((state, prev) => {
      if (state.runStatus.isRunning !== prev.runStatus.isRunning) {
        clear()
        void tick()
      }
    })
    const onVis = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      clear()
      void tick()
    }
    document.addEventListener('visibilitychange', onVis)
    void tick()
    return () => {
      disposed = true
      clear()
      controller?.abort()
      unsubscribeSkland()
      unsubscribeRun()
      document.removeEventListener('visibilitychange', onVis)
      useSanityStore.getState().reset()
    }
  }, [])
}
