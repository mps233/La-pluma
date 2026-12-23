import { useEffect, useMemo, useState } from 'react'
import { useSanityStore } from '@/state'
import { projectSanity, type SanityProjection } from '@/utils/maaSanity'

/**
 * Projects the freshest globally-polled sanity reading (MAA + Skland) forward
 * using the 6-minute recovery rule. Polling lives in `useSanityStatusMonitor`.
 */
export function useMaaSanity(enabled = true): SanityProjection | null {
  const reading = useSanityStore(s => s.reading)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!enabled || !reading) return
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [enabled, reading])

  return useMemo(
    () => (enabled && reading ? projectSanity(reading, Math.max(now, reading.reportAt)) : null),
    [enabled, reading, now],
  )
}
