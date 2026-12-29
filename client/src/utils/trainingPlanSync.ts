export const TRAINING_PLAN_APPLIED_EVENT = 'training-plan-applied'

let appliedRevision = 0

export function notifyTrainingPlanApplied(stageCount: number): void {
  appliedRevision += 1
  window.dispatchEvent(new CustomEvent(TRAINING_PLAN_APPLIED_EVENT, {
    detail: { stageCount, revision: appliedRevision },
  }))
}

export function getTrainingPlanAppliedRevision(): number {
  return appliedRevision
}
