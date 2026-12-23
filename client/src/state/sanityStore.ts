import { create } from 'zustand'
import type { SanityReading } from '@/utils/maaSanity'

interface SanityState {
  reading: SanityReading | null
  mergeReading: (reading: SanityReading) => void
  reset: () => void
}

const isValidReading = (reading: SanityReading) =>
  Number.isFinite(reading.current)
  && Number.isFinite(reading.max)
  && reading.max > 0
  && Number.isFinite(reading.reportAt)

export const useSanityStore = create<SanityState>((set) => ({
  reading: null,
  mergeReading: (reading) => {
    if (!isValidReading(reading)) return
    set(state => (!state.reading || reading.reportAt >= state.reading.reportAt ? { reading } : state))
  },
  reset: () => set({ reading: null }),
}))
