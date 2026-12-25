import type { ComponentType } from 'react'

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

export type LazyPageId = keyof typeof pageLoaders

const inflight = new Map<LazyPageId, Promise<{ default: ComponentType }>>()
const loaded = new Map<LazyPageId, ComponentType>()

export function loadPageModule(id: LazyPageId): Promise<{ default: ComponentType }> {
  const cached = loaded.get(id)
  if (cached) return Promise.resolve({ default: cached })
  const existing = inflight.get(id)
  if (existing) return existing
  const promise = pageLoaders[id]()
    .then((mod) => {
      loaded.set(id, mod.default)
      inflight.delete(id)
      return mod
    })
    .catch((err) => {
      inflight.delete(id)
      throw err
    })
  inflight.set(id, promise)
  return promise
}

export function preloadPage(id: string): void {
  if (!(id in pageLoaders)) return
  void loadPageModule(id as LazyPageId).catch(() => undefined)
}

export function getLoadedPage(id: LazyPageId): ComponentType | null {
  return loaded.get(id) ?? null
}
