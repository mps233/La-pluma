export const pageLoaders = {
  automation: () => import('../components/AutomationTasks'),
  combat: () => import('../components/CombatTasks'),
  roguelike: () => import('../components/RoguelikeTasks'),
  training: () => import('../components/OperatorTraining'),
  tools: () => import('../components/CustomTools'),
  logs: () => import('../components/LogViewer'),
  statistics: () => import('../components/DataStatistics'),
  config: () => import('../components/ConfigManager'),
} as const

const preloaded = new Set<keyof typeof pageLoaders>()

export function preloadPage(id: string): void {
  if (!(id in pageLoaders)) return
  const pageId = id as keyof typeof pageLoaders
  if (preloaded.has(pageId)) return
  preloaded.add(pageId)
  void pageLoaders[pageId]().catch(() => { preloaded.delete(pageId) })
}
