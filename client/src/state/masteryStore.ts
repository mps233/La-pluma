import { create } from 'zustand'
import type { MasteryCampaignStatus, MasteryQueueStatus } from '../types/components'

export interface MasteryOutcome { status: MasteryCampaignStatus; at: number; message: string | null }
interface MasteryStore {
  status: MasteryQueueStatus | null; lastOutcome: MasteryOutcome | null
  applyStatus: (status: MasteryQueueStatus) => void; setLastOutcome: (outcome: MasteryOutcome) => void
  clearLastOutcome: () => void; reset: () => void
}

export const useMasteryStore = create<MasteryStore>(set => ({
  status: null, lastOutcome: null,
  applyStatus: (status) => set({ status }),
  setLastOutcome: (lastOutcome) => set({ lastOutcome }),
  clearLastOutcome: () => set({ lastOutcome: null }),
  reset: () => set({ status: null, lastOutcome: null }),
}))
