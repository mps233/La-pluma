import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'

const APP_TABS = ['dashboard', 'automation', 'combat', 'roguelike', 'training', 'tools', 'logs', 'statistics', 'config'] as const
export type AppTab = typeof APP_TABS[number]
type ThemeMode = 'light' | 'dark' | 'system'
export interface CombatCopilotPrefill { setId: string; name: string | null; activityName: string | null; fallback?: boolean }

interface UIState {
  theme: ThemeMode; activeTab: AppTab; statisticsTab: 'operbox' | 'depot' | 'drops' | null
  trainingMode: 'elite' | 'mastery' | 'module'; combatCopilotPrefill: CombatCopilotPrefill | null
  setTheme: (theme: ThemeMode) => void; setActiveTab: (tab: AppTab) => void
  setStatisticsTab: (tab: UIState['statisticsTab']) => void; setTrainingMode: (mode: UIState['trainingMode']) => void
  setCombatCopilotPrefill: (prefill: CombatCopilotPrefill | null) => void
}

type ThemeRuntimeWindow = Window & { __LA_PLUMA_APPLY_THEME__?: (theme: ThemeMode) => void }
const DEFAULT_TAB: AppTab = 'dashboard'
const basePath = () => import.meta.env.BASE_URL.replace(/\/+$/, '')

export const isAppTab = (value: string): value is AppTab => APP_TABS.includes(value as AppTab)
export const appTabPath = (tab: AppTab) => `${basePath()}/app/${tab}`

export function appTabFromPath(pathname: string): AppTab | null {
  const base = basePath()
  const rel = base && pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname
  const segments = rel.split('/').filter(Boolean)
  if (segments[0] !== 'app') return null
  return !segments[1] ? DEFAULT_TAB : isAppTab(segments[1]) ? segments[1] : null
}

const initialAppTab = (): AppTab => (typeof window === 'undefined' ? DEFAULT_TAB : appTabFromPath(window.location.pathname) ?? DEFAULT_TAB)
const initialTrainingMode = (): UIState['trainingMode'] => {
  if (typeof window === 'undefined') return 'elite'
  const mode = new URLSearchParams(window.location.search).get('mode')
  if (mode === 'mastery' || mode === 'module') return mode
  return 'elite'
}

export function applyThemePreference(theme: ThemeMode) {
  if (typeof document === 'undefined') return
  const runtime = typeof window === 'undefined' ? undefined : (window as ThemeRuntimeWindow).__LA_PLUMA_APPLY_THEME__
  if (runtime) { runtime(theme); return }

  const isDark = theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  const root = document.documentElement
  root.classList.toggle('dark', isDark)
  root.dataset.theme = isDark ? 'dark' : 'light'
  document.getElementById('app-root')?.classList.toggle('dark', isDark)
  root.style.colorScheme = isDark ? 'dark' : 'light'
  const themeColor = window.getComputedStyle(root).getPropertyValue('--app-bg').trim()
  if (themeColor) document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', themeColor))
}

export const useUIStore = create<UIState>()(
  devtools(
    persist(
      (set) => ({
        theme: 'dark', activeTab: initialAppTab(), statisticsTab: null, trainingMode: initialTrainingMode(), combatCopilotPrefill: null,
        setTheme: (theme) => { set({ theme }); applyThemePreference(theme) },
        setActiveTab: (activeTab) => set({ activeTab }),
        setStatisticsTab: (statisticsTab) => set({ statisticsTab }),
        setTrainingMode: (trainingMode) => set({ trainingMode }),
        setCombatCopilotPrefill: (combatCopilotPrefill) => set({ combatCopilotPrefill }),
      }),
      {
        name: 'ui-storage',
        partialize: (state) => ({ theme: state.theme }),
        merge: (persisted, current) => {
          const stored = persisted as Partial<Pick<UIState, 'theme'>> | undefined
          return {
            ...current,
            ...(stored?.theme && ['light', 'dark', 'system'].includes(stored.theme) ? { theme: stored.theme } : {}),
            activeTab: initialAppTab(),
          }
        },
        onRehydrateStorage: () => (state) => { if (state) applyThemePreference(state.theme) },
      },
    ),
    { name: 'UIStore' },
  ),
)

if (typeof window !== 'undefined') {
  applyThemePreference(useUIStore.getState().theme)
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
  const onChange = () => { if (useUIStore.getState().theme === 'system') applyThemePreference('system') }
  if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange)
  else mq?.addListener?.(onChange)
}
