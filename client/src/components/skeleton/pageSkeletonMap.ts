import type { ComponentType } from 'react'
import type { AppTab } from '@/state'
import {
  AutomationPageSkeleton,
  CombatPageSkeleton,
  ConfigPageSkeleton,
  DashboardPageSkeleton,
  LogsPageSkeleton,
  RoguelikePageSkeleton,
  StatisticsPageSkeleton,
  ToolsPageSkeleton,
  TrainingPageSkeleton,
} from './PageSkeletons'

export const PAGE_SKELETONS: Record<AppTab, ComponentType> = {
  dashboard: DashboardPageSkeleton,
  automation: AutomationPageSkeleton,
  combat: CombatPageSkeleton,
  roguelike: RoguelikePageSkeleton,
  training: TrainingPageSkeleton,
  tools: ToolsPageSkeleton,
  logs: LogsPageSkeleton,
  statistics: StatisticsPageSkeleton,
  config: ConfigPageSkeleton,
}
