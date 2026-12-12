import { useEffect, useState } from 'react'
import { getSklandStatus, maaApi } from '@/services/api'
import { useSklandStore } from '@/state'
import { projectSanity, type SanityProjection, type SanityReading } from '@/utils/maaSanity'

const parseReportAt = (value: string) => {
  const parsed = Date.parse(value.trim().replace(' ', 'T'))
  return Number.isFinite(parsed) ? parsed : Date.now()
}

export function useMaaSanity(running: boolean, enabled = true): SanityProjection | null {
  const [reading, setReading] = useState<SanityReading | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const sklandSyncRev = useSklandStore(s => s.lastSyncedRevision)
  const storeSanity = useSklandStore(s => s.status?.sanity ?? null)

  useEffect(() => {
    if (!enabled) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [enabled])

  useEffect(() => {
    if (!enabled || !storeSanity || !Number.isFinite(storeSanity.current) || !Number.isFinite(storeSanity.max) || storeSanity.max <= 0) return
    const parsed = Date.parse(storeSanity.reportAt)
    const reportAt = Number.isFinite(parsed) ? parsed : Date.now()
    let current = storeSanity.current
    if (storeSanity.completeRecoveryTime && storeSanity.completeRecoveryTime > 0) {
      const rem = storeSanity.completeRecoveryTime * 1000 - reportAt
      if (rem > 0) {
        const computed = Math.max(0, storeSanity.max - Math.ceil(rem / 360_000))
        if (Math.abs(current - computed) > 1) current = computed
      } else {
        current = storeSanity.max
      }
    }
    setReading(prev => (!prev || reportAt >= prev.reportAt ? { current, max: storeSanity.max, reportAt } : prev))
  }, [enabled, storeSanity])

  useEffect(() => {
    if (!enabled) return undefined
    let disposed = false, timer: number | null = null, controller: AbortController | null = null

    const tick = async () => {
      if (disposed) return
      controller = new AbortController()
      try {
        const [maaRes, sklandRes] = await Promise.all([maaApi.getTaskStatus(controller.signal), getSklandStatus().catch(() => null)])
        if (disposed) return
        let next: SanityReading | null = null
        const maa = maaRes.success ? maaRes.data?.sanity : null
        if (maa && Number.isFinite(maa.current) && Number.isFinite(maa.max) && maa.max > 0) {
          next = { current: maa.current, max: maa.max, reportAt: parseReportAt(maa.reportAt ?? '') }
        }
        const sk = sklandRes?.success ? sklandRes.data?.sanity : null
        if (sk && Number.isFinite(sk.current) && Number.isFinite(sk.max) && sk.max > 0) {
          const parsed = Date.parse(sk.reportAt)
          const reportAt = Number.isFinite(parsed) ? parsed : Date.now()
          let current = sk.current
          if (sk.completeRecoveryTime && sk.completeRecoveryTime > 0) {
            const rem = sk.completeRecoveryTime * 1000 - reportAt
            if (rem > 0) {
              const computed = Math.max(0, sk.max - Math.ceil(rem / 360_000))
              if (Math.abs(current - computed) > 1) current = computed
            } else {
              current = sk.max
            }
          }
          if (!next || reportAt >= next.reportAt) next = { current, max: sk.max, reportAt }
        }
        if (next) setReading(next)
      } catch { /* keep last reading */ } finally {
        if (!disposed) {
          if (timer !== null) window.clearTimeout(timer)
          timer = window.setTimeout(tick, running ? 15_000 : 30_000)
        }
      }
    }

    void tick()
    return () => { disposed = true; if (timer !== null) window.clearTimeout(timer); controller?.abort() }
  }, [enabled, running, sklandSyncRev])

  return reading ? projectSanity(reading, now) : null
}
