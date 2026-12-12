import { create } from 'zustand'
import type { AgentRun } from '../types/run'

const runSig = (run: AgentRun | null): string => {
  if (!run) return ''
  const p = run.progress
  const results = run.taskResults ?? p?.taskResults ?? []
  return [
    run.runId, run.state, p?.setId ?? '', p?.currentStage ?? '', p?.currentMode ?? '', p?.currentStep ?? '', p?.totalSteps ?? '', p?.currentTask ?? '', p?.message ?? '',
    p?.battle ? `${p.battle.kills}/${p.battle.total}` : '',
    results.map(r => `${r.itemIndex ?? ''}:${r.mode ?? ''}:${r.status ?? ''}:${r.state ?? ''}:${r.name ?? ''}`).join(','),
  ].join('|')
}

interface RunStore {
  run: AgentRun | null; lastRun: AgentRun | null
  applyRun: (run: AgentRun | null) => void; applyLastRun: (run: AgentRun | null) => void
}

export const useRunStore = create<RunStore>((set, get) => ({
  run: null, lastRun: null,
  applyRun: (run) => { if (runSig(get().run) !== runSig(run)) set({ run }) },
  applyLastRun: (lastRun) => { if (runSig(get().lastRun) !== runSig(lastRun)) set({ lastRun }) },
}))
