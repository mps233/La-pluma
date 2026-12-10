import { isActiveRunState, type AgentRun } from '../types/run'

export interface RunOwnership { operationIds?: readonly string[]; taskTypes?: readonly string[]; waitingIsIdle?: boolean }

export const selectOwnedRun = (run: AgentRun | null | undefined, ownership: RunOwnership): AgentRun | null => {
  if (!run || !isActiveRunState(run.state)) return null
  if (ownership.waitingIsIdle && run.state === 'waiting') return null
  if (ownership.operationIds?.includes(run.operationId)) return run
  const taskType = run.metadata?.taskType
  return typeof taskType === 'string' && ownership.taskTypes?.includes(taskType) ? run : null
}
