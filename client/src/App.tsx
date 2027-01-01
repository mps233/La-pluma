import React, { Activity, Suspense, lazy, useDeferredValue, useEffect, useRef, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { PageSkeletonSuspense } from '@/components/skeleton'
import { SPRING_SHELL } from './components/shellMotion'
import Dashboard from './components/Dashboard'
import Layout from './components/Layout'
import PWAInstallPrompt from './components/PWAInstallPrompt'
import { desktopBridge, isDesktopRuntime } from './desktop/bridge'
import { getDesktopPlatform } from './desktop/desktopMode'
import { useResolvedTheme } from './hooks/useResolvedTheme'
import { useBackendStatusMonitor } from './hooks/useBackendStatusMonitor'
import { useRunStatusMonitor } from './hooks/useRunStatusMonitor'
import { useMasteryStatusMonitor } from './hooks/useMasteryStatusMonitor'
import { useSanityStatusMonitor } from './hooks/useSanityStatusMonitor'
import { syncDesktopSystemTheme, useAuthStore, useSklandStore, useUIStore } from '@/state'
import { PreviewSessionProvider } from './contexts/PreviewSessionContext'
import { RoundedDrawerProvider } from './components/rounded-drawer/provider'
import { AUTH_REQUIRED_EVENT } from './utils/accessToken'
import { brandMarkUrl } from './utils/brandAssets'
import { getLoadedPage, loadPageModule, type LazyPageId } from './utils/pagePreload'

const LoginPage = lazy(() => import('./components/LoginPage'))
const SetupWizard = lazy(() => import('./components/SetupWizard'))
const AutomationTasks = lazy(() => loadPageModule('automation'))
const CombatTasks = lazy(() => loadPageModule('combat'))
const RoguelikeTasks = lazy(() => loadPageModule('roguelike'))
const OperatorTraining = lazy(() => loadPageModule('training'))
const CustomTools = lazy(() => loadPageModule('tools'))
const LogViewer = lazy(() => loadPageModule('logs'))
const DataStatistics = lazy(() => loadPageModule('statistics'))
const ConfigManager = lazy(() => loadPageModule('config'))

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

const MAX_VISITED_WORKSPACES = 4

function isAuthRoute(pathname: string): boolean {
  return pathname === '/login' || pathname === '/setup'
}

function sanitizeRedirectTarget(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || isAuthRoute(raw.split('?')[0])) {
    return '/'
  }
  return raw
}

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

function LazyWorkspaceSlot({
  pageId,
  LazyComponent,
}: {
  pageId: LazyPageId
  LazyComponent: React.ComponentType
}) {
  // Lock the preloaded component reference on initial mount so already-preloaded
  // routes render synchronously without hitting React's Suspense fallback throttle,
  // while cold routes never swap element identity once loaded.
  const [PreloadedComponent] = useState<React.ComponentType | null>(() => getLoadedPage(pageId))
  if (PreloadedComponent) {
    return <PreloadedComponent />
  }
  return (
    <PageSkeletonSuspense pageId={pageId}>
      <LazyComponent />
    </PageSkeletonSuspense>
  )
}

function VisitedWorkspaces({ activeTab }: { activeTab: string }) {
  const deferredTab = useDeferredValue(activeTab)
  const [visitedOrder] = useState<string[]>(() => [deferredTab])
  const existingIndex = visitedOrder.indexOf(deferredTab)
  if (existingIndex >= 0) visitedOrder.splice(existingIndex, 1)
  visitedOrder.push(deferredTab)
  while (visitedOrder.length > MAX_VISITED_WORKSPACES) visitedOrder.shift()

  const visiblePages = new Set(visitedOrder)
  return appPages
    .filter(({ id }) => visiblePages.has(id))
    .map(({ id, Component }) => (
      <PageErrorBoundary key={id} activeKey={deferredTab} pageKey={id}>
        {id === 'dashboard' ? (
          <Component />
        ) : (
          <LazyWorkspaceSlot pageId={id} LazyComponent={Component} />
        )}
      </PageErrorBoundary>
    ))
}

function AuthenticatedWorkspace() {
  useBackendStatusMonitor()
  useRunStatusMonitor()
  useMasteryStatusMonitor()
  useSanityStatusMonitor()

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
  const desktopPlatform = desktopShell ? getDesktopPlatform() : ''
  const theme = useUIStore(state => state.theme)
  const checked = useAuthStore(state => state.checked)
  const initialized = useAuthStore(state => state.initialized)
  const authenticated = useAuthStore(state => state.authenticated)
  const setupStep = useAuthStore(state => state.setupStep)
  const checkAuth = useAuthStore(state => state.check)
  const markUnauthenticated = useAuthStore(state => state.markUnauthenticated)

  const redirectRef = useRef<string>('/')
  const isDark = useResolvedTheme() === 'dark'

  useEffect(() => {
    document.getElementById('app-root')?.classList.toggle('dark', isDark)
  }, [isDark])

  useEffect(() => {
    if (!desktopShell) return
    let cancelled = false
    void desktopBridge.setWindowTheme(theme).then((resolvedDark) => {
      if (cancelled || typeof resolvedDark !== 'boolean') return
      if (theme === 'system' && useUIStore.getState().theme === 'system') {
        syncDesktopSystemTheme(resolvedDark)
      }
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [desktopShell, theme])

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

  const inSetupWizard = checked && (!initialized || setupStep !== null)
  const inLoginView = checked && initialized && !authenticated && setupStep === null

  // Synchronize URL between /setup, /login?redirect=..., and app workspace routes.
  useEffect(() => {
    if (!checked || typeof window === 'undefined') return
    const { pathname, search } = window.location
    if (inSetupWizard) {
      if (pathname !== '/setup') {
        window.history.replaceState(null, '', '/setup')
      }
      return
    }
    if (inLoginView) {
      if (!isAuthRoute(pathname)) {
        const currentTarget = sanitizeRedirectTarget(`${pathname}${search}`)
        redirectRef.current = currentTarget
        const targetUrl = currentTarget !== '/'
          ? `/login?redirect=${encodeURIComponent(currentTarget)}`
          : '/login'
        window.history.replaceState(null, '', targetUrl)
      } else if (pathname === '/login') {
        const params = new URLSearchParams(search)
        redirectRef.current = sanitizeRedirectTarget(params.get('redirect'))
      } else {
        window.history.replaceState(null, '', '/login')
      }
      return
    }
    if (authenticated && isAuthRoute(pathname)) {
      const next = sanitizeRedirectTarget(redirectRef.current)
      redirectRef.current = '/'
      window.history.replaceState(null, '', next)
    }
  }, [authenticated, checked, inLoginView, inSetupWizard])

  const bootShell = (
    <div className="la-pluma-login-shell" role="status" aria-label="正在检查登录状态">
      <div className="desktop-titlebar" aria-hidden="true" />
      <div className="la-pluma-login-boot">
        <img src={brandMarkUrl(isDark ? 'dark' : 'light')} alt="" width={44} height={44} className="la-pluma-brand-mark" />
      </div>
    </div>
  )

  return (
    <MotionConfig reducedMotion="user" transition={SPRING_SHELL}>
      <RoundedDrawerProvider underToolbar={!desktopShell}>
        <div
          id="app-root"
          className={`la-pluma-app${desktopShell ? ' is-desktop-shell' : ''}`}
          data-desktop-platform={desktopPlatform || undefined}
        >
          {!checked ? (
            bootShell
          ) : inSetupWizard ? (
            <Suspense fallback={bootShell}>
              <SetupWizard />
            </Suspense>
          ) : inLoginView ? (
            <Suspense fallback={bootShell}>
              <LoginPage />
            </Suspense>
          ) : (
            <AuthenticatedWorkspace />
          )}
        </div>
      </RoundedDrawerProvider>
    </MotionConfig>
  )
}

export default App
