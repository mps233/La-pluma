import type { AgentRun, CurrentRunSnapshot } from '@/types/run'

const firstText = (...vals: Array<string | null | undefined>) => vals.find(v => typeof v === 'string' && v.trim())?.trim()
const firstNum = (...vals: Array<number | null | undefined>): number | undefined => vals.find((v): v is number => typeof v === 'number' && Number.isFinite(v))

export function applyScheduleProgress(run: AgentRun | null, snapshot: CurrentRunSnapshot | undefined): AgentRun | null {
  if (!run || !snapshot) return run
  const p = run.progress ?? {}, s = snapshot.schedule, l = snapshot.task
  const hasExplicitStage = typeof p.currentStage === 'string' && p.currentStage.trim().length > 0
  const currentTask = hasExplicitStage
    ? firstText(p.currentTask, s?.currentTask)
    : firstText(p.currentTask, s?.currentTask, l?.currentTask, l?.taskName, snapshot.taskName)
  const currentStage = firstText(p.currentStage, s?.currentStage, l?.currentStage)
  const currentMode = firstText(p.currentMode, l?.currentMode, snapshot.currentMode)
  const schedStep = firstNum(s?.currentStep, l?.currentStep)
  const currentStep = p.currentStep ?? (schedStep === undefined ? undefined : schedStep + 1)
  const totalSteps = firstNum(p.totalSteps, s?.totalSteps, l?.totalSteps)
  const message = firstText(p.message, s?.message)
  if (currentTask === p.currentTask && currentStage === p.currentStage && currentMode === p.currentMode && currentStep === p.currentStep && totalSteps === p.totalSteps && message === p.message) return run
  return {
    ...run,
    progress: {
      ...p,
      ...(currentTask !== undefined ? { currentTask } : {}),
      ...(currentStage !== undefined ? { currentStage } : {}),
      ...(currentMode !== undefined ? { currentMode } : {}),
      ...(currentStep !== undefined ? { currentStep } : {}),
      ...(totalSteps !== undefined ? { totalSteps } : {}),
      ...(message !== undefined ? { message } : {}),
    },
  }
}
