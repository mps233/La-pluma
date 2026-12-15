import React, { Activity, lazy, useEffect, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { PageSkeletonSuspense } from '@/components/skeleton'
import { SPRING_SHELL } from './components/shellMotion'
import Dashboard from './components/Dashboard'
import Layout from './components/Layout'
import LoginPage from './components/LoginPage'
import PWAInstallPrompt from './components/PWAInstallPrompt'
import { isDesktopRuntime } from './desktop/bridge'
import { useBackendStatusMonitor } from './hooks/useBackendStatusMonitor'
import { useRunStatusMonitor } from './hooks/useRunStatusMonitor'
import { useMasteryStatusMonitor } from './hooks/useMasteryStatusMonitor'
import { useAuthStore, useSklandStore, useUIStore } from '@/state'
import { PreviewSessionProvider } from './contexts/PreviewSessionContext'
import { RoundedDrawerProvider } from './components/rounded-drawer/provider'
import { AUTH_REQUIRED_EVENT } from './utils/accessToken'
import { brandMarkUrl } from './utils/brandAssets'
import { pageLoaders } from './utils/pagePreload'

const AutomationTasks = lazy(pageLoaders.automation)
const CombatTasks = lazy(pageLoaders.combat)
const RoguelikeTasks = lazy(pageLoaders.roguelike)
const OperatorTraining = lazy(pageLoaders.training)
const CustomTools = lazy(pageLoaders.tools)
const LogViewer = lazy(pageLoaders.logs)
const DataStatistics = lazy(pageLoaders.statistics)
const ConfigManager = lazy(pageLoaders.config)

const appPages = [
  { id: 'dashboard', Component: Dashboard },
  { id: 'automation', Component: AutomationTasks },
  { id: 'combat', Component: CombatTasks },
  { id: 'roguelike', Component: RoguelikeTasks },
  { id: 'training', Component: OperatorTraining },
  { id: 'tools', Component: CustomTools },
  { id: 'logs', Component: LogViewer },
  { id: 'statistics', Component: DataStatistics },
  { id: 'config', Component: ConfigManager },
] as const

/** Keep recently visited workspaces alive without retaining the whole app. */
const MAX_VISITED_WORKSPACES = 4

interface PageErrorBoundaryProps {
  activeKey: string
  pageKey: string
  children: React.ReactNode
}

class PageErrorBoundary extends React.Component<PageErrorBoundaryProps, { hasError: boolean; errorMessage: string }> {
  constructor(props: PageErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, errorMessage: '' }
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMessage: error?.message || '页面渲染失败' }
  }

  componentDidCatch(error: Error) {
    console.error('Page render error:', error)
  }

  componentDidUpdate(prevProps: PageErrorBoundaryProps) {
    if (prevProps.activeKey !== this.props.activeKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' })
    }
  }

  render() {
    const content = this.state.hasError ? (
      <div className="p-6">
        <div className="rounded-2xl border border-transparent p-4 text-sm status-danger">
          页面渲染失败：{this.state.errorMessage}
        </div>
      </div>
    ) : this.props.children

    return (
      <Activity
        name={`${this.props.pageKey}-workspace`}
        mode={this.props.activeKey === this.props.pageKey ? 'visible' : 'hidden'}
      >
        {content}
      </Activity>
    )
  }
}

function VisitedWorkspaces({ activeTab }: { activeTab: string }) {
  const [visitedOrder] = useState<string[]>(() => [activeTab])
  const existingIndex = visitedOrder.indexOf(activeTab)
  if (existingIndex >= 0) visitedOrder.splice(existingIndex, 1)
  visitedOrder.push(activeTab)
  while (visitedOrder.length > MAX_VISITED_WORKSPACES) visitedOrder.shift()

  const visiblePages = new Set(visitedOrder)
  return appPages
    .filter(({ id }) => visiblePages.has(id))
    .map(({ id, Component }) => (
      <PageErrorBoundary key={id} activeKey={activeTab} pageKey={id}>
        {id === 'dashboard' ? (
          <Component />
        ) : (
          <PageSkeletonSuspense pageId={id}>
            <Component />
          </PageSkeletonSuspense>
        )}
      </PageErrorBoundary>
    ))
}

function AuthenticatedWorkspace() {
  useBackendStatusMonitor()
  useRunStatusMonitor()
  useMasteryStatusMonitor()

  return (
    <>
      <PreviewSessionProvider>
        <Layout>
          {({ activeTab }) => <VisitedWorkspaces activeTab={activeTab} />}
        </Layout>
      </PreviewSessionProvider>
      <PWAInstallPrompt />
    </>
  )
}

function App() {
  const desktopShell = isDesktopRuntime()
  const theme = useUIStore(state => state.theme)
  const checked = useAuthStore(state => state.checked)
  const authenticated = useAuthStore(state => state.authenticated)
  const checkAuth = useAuthStore(state => state.check)
  const markUnauthenticated = useAuthStore(state => state.markUnauthenticated)

  const isDark = theme === 'dark'
    || (theme === 'system' && typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)

  useEffect(() => {
    document.getElementById('app-root')?.classList.toggle('dark', isDark)
  }, [isDark])

  useEffect(() => {
    void checkAuth()
  }, [checkAuth])

  useEffect(() => {
    const handleAuthRequired = () => {
      useSklandStore.getState().reset()
      markUnauthenticated()
      void checkAuth()
    }
    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired)
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired)
  }, [checkAuth, markUnauthenticated])

  return (
    <MotionConfig reducedMotion="user" transition={SPRING_SHELL}>
      <RoundedDrawerProvider underToolbar={!desktopShell}>
        <div id="app-root" className={`la-pluma-app${desktopShell ? ' is-desktop-shell' : ''}`}>
          {!checked ? (
            <div className="la-pluma-login-shell" role="status" aria-label="正在检查登录状态">
              <div className="desktop-titlebar" aria-hidden="true" />
              <div className="la-pluma-login-boot">
                <img src={brandMarkUrl(isDark ? 'dark' : 'light')} alt="" width={44} height={44} className="la-pluma-brand-mark" />
              </div>
            </div>
          ) : authenticated ? (
            <AuthenticatedWorkspace />
          ) : (
            <LoginPage />
          )}
        </div>
      </RoundedDrawerProvider>
    </MotionConfig>
  )
}

export default App
