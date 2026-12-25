import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { AnimatePresence, animate, motion, useReducedMotion } from 'framer-motion'
import {
  GlassSearch,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from '@/components/glass'
import { ReactBitsDock } from '@/components/glass/ReactBitsDock'
import { BarChart3, Bot, Dices, FileText, GraduationCap, LayoutGrid, PanelLeftClose, PanelLeftOpen, Search, Settings2, Swords, Wrench } from '@/icons'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import ThemeToggle from './ThemeToggle'
import UserAccountMenu from './UserAccountMenu'
import IslandHost from './IslandHost'
import AsciiFieldBackdrop from './backgrounds/AsciiFieldBackdrop'
import { appTabFromPath, appTabPath, isAppTab, useUIStore, type AppTab } from '@/state'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { useTabBarFold } from '@/hooks/useTabBarFold'
import { brandMarkUrl } from '@/utils/brandAssets'
import { preloadPage } from '@/utils/pagePreload'
import { DEFAULT_OPERATOR_QUOTE, getOperatorAvatarUrl, loadDailyOperatorQuote } from '@/services/operatorQuotes'
import { getAppUpdateStatus, type AppUpdateStatus } from '@/services/api'
import { desktopBridge, isDesktopRuntime } from '@/desktop/bridge'
import { createSpring, type Spring } from '@/lib/spring'

const AppUpdateDialog = lazy(() => import('./AppUpdateDialog'))
import { refreshSpringReflowBaselines } from '@/components/motion'
import {
  COMPACT_RAIL_QUERY,
  DESKTOP_SHELL_QUERY,
  SHELL_SPRING_CONFIG,
  SPRING_PRESENCE,
  SPRING_REDUCED,
  SPRING_SHELL,
  SPRING_SNAPPY,
  SURFACE_FADE,
  WIDE_NAVBAR_QUERY,
  bindMediaQuery,
  matchesMedia,
  useMediaMatch,
} from './shellMotion'
import '@/styles/shell-motion.css'

const tabs = [
  { id: 'dashboard', name: '控制台', icon: LayoutGrid },
  { id: 'automation', name: '自动化', icon: Bot },
  { id: 'combat', name: '作业', icon: Swords },
  { id: 'roguelike', name: '肉鸽', icon: Dices },
  { id: 'training', name: '养成', icon: GraduationCap },
  { id: 'tools', name: '小工具', icon: Wrench },
  { id: 'logs', name: '日志', icon: FileText },
  { id: 'statistics', name: '数据', icon: BarChart3 },
  { id: 'config', name: '配置', icon: Settings2 },
] satisfies Array<{ id: AppTab; name: string; icon: typeof LayoutGrid }>

const desktopTabGroups = [
  { id: 'tasks', label: '任务与执行', tabs: tabs.slice(0, 6), offset: 0 },
  { id: 'library', label: '记录与设置', tabs: tabs.slice(6), offset: 6 },
]
const mobileTabs = tabs.filter(t => ['dashboard', 'automation', 'combat', 'config'].includes(t.id))
const overflowTabs = tabs.filter(t => !mobileTabs.some(m => m.id === t.id))

const SHELL_TRANSITION_SETTLE_MS = 460
const getScrollHost = () => document.querySelector<HTMLElement>('.la-pluma-scroll-host')
const getScrollTop = () => getScrollHost()?.scrollTop ?? window.scrollY
const setScrollTop = (top: number) => { const h = getScrollHost(); if (h) h.scrollTop = top; else window.scrollTo({ top, left: 0, behavior: 'auto' }) }
const isStandaloneWebApp = () =>
  document.documentElement.classList.contains('la-pluma-standalone')
  || window.matchMedia?.('(display-mode: standalone)').matches === true
  || window.matchMedia?.('(display-mode: fullscreen)').matches === true
  || (window.navigator as Navigator & { standalone?: boolean }).standalone === true

const tabFromHistoryState = (state: unknown): AppTab | null => {
  const tab = state && typeof state === 'object' ? (state as { laPlumaTab?: unknown }).laPlumaTab : null
  return typeof tab === 'string' && isAppTab(tab) ? tab : null
}

function TabIcon({ tab, size = 'h-5 w-5' }: { tab: typeof tabs[number]; size?: string }) {
  const Icon = tab.icon
  return <Icon className={size} strokeWidth={1.9} aria-hidden="true" />
}

function UpdateDownloadGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className="h-[0.9375rem] w-[0.9375rem]" aria-hidden="true">
      <path d="M12 4.5v10" />
      <path d="m8 11 4 4 4-4" />
      <path d="M5 14.5v2.25A2.75 2.75 0 0 0 7.75 19.5h8.5A2.75 2.75 0 0 0 19 16.75V14.5" />
    </svg>
  )
}

function SidebarTabLink({ tab, index, reducedMotion }: { tab: typeof tabs[number]; index: number; reducedMotion: boolean }) {
  const { state } = useSidebar()
  const collapsed = state === 'collapsed'
  const expandDelay = collapsed ? 0 : index * 0.012
  return (
    <SidebarMenuButton
      type="button" data-app-tab={tab.id} value={tab.id} aria-label={tab.name}
      title={state === 'expanded' ? tab.name : undefined} tooltip={tab.name}
      onPointerOver={() => preloadPage(tab.id)} onFocusCapture={() => preloadPage(tab.id)}
      className="la-pluma-sidebar-item"
    >
      <span className="la-pluma-sidebar-icon"><TabIcon tab={tab} size="h-5 w-5" /></span>
      <motion.span
        className="la-pluma-sidebar-label"
        initial={false}
        animate={collapsed
          ? { opacity: 0, x: -8, scale: 0.94 }
          : { opacity: 1, x: 0, scale: 1 }}
        transition={reducedMotion
          ? SPRING_REDUCED
          : {
              ...SPRING_PRESENCE,
              opacity: collapsed ? { duration: 0.12, ease: 'easeOut' } : { ...SPRING_PRESENCE, delay: expandDelay },
              x: { ...SPRING_PRESENCE, delay: expandDelay },
              scale: { ...SPRING_PRESENCE, delay: expandDelay },
            }}
        aria-hidden={collapsed || undefined}
      >
        {tab.name}
      </motion.span>
    </SidebarMenuButton>
  )
}

export default function Layout({ children }: { children: (props: { activeTab: string }) => ReactNode }) {
  const storedActiveTab = useUIStore(s => s.activeTab)
  const setActiveTab = useUIStore(s => s.setActiveTab)
  const theme = useUIStore(s => s.theme)
  const resolvedTheme = useResolvedTheme()
  const brandMark = brandMarkUrl(resolvedTheme)
  const prefersReducedMotion = Boolean(useReducedMotion())
  const activeTab: AppTab = isAppTab(storedActiveTab) ? storedActiveTab : 'dashboard'
  const [sidebarIdentity, setSidebarIdentity] = useState(DEFAULT_OPERATOR_QUOTE)
  const [appUpdate, setAppUpdate] = useState<AppUpdateStatus | null>(null)
  const [fallbackVersion, setFallbackVersion] = useState('')
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const pageRef = useRef<HTMLDivElement>(null)
  const scrollHostRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const sidebarPanelRef = useRef<HTMLElement>(null)
  const collapseSpringRef = useRef<Spring | null>(null)
  const scrollPositions = useRef(new Map<AppTab, number>())
  const previousTab = useRef<AppTab>(activeTab)
  const navSource = useRef<'initial' | 'store' | 'link' | 'popstate'>('initial')
  const restoreFrame = useRef<number | null>(null)
  const scrollRestoreCleanupRef = useRef<(() => void) | null>(null)
  const { folded: tabBarFolded, open: openTabBar, syncScroll: syncTabBarScroll, barRef: tabBarRef } = useTabBarFold()
  const isDesktop = useMediaMatch(DESKTOP_SHELL_QUERY)
  const isWideNavbar = useMediaMatch(WIDE_NAVBAR_QUERY)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => matchesMedia(COMPACT_RAIL_QUERY))
  const autoCollapsedRef = useRef(matchesMedia(COMPACT_RAIL_QUERY))
  const sidebarSearchRef = useRef<HTMLElement>(null)
  const prevDesktopRef = useRef(isDesktop)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const desktopMq = window.matchMedia(DESKTOP_SHELL_QUERY)
    const compactRailMq = window.matchMedia(COMPACT_RAIL_QUERY)
    const sync = () => {
      flushSync(() => {
        if (!desktopMq.matches) {
          autoCollapsedRef.current = false
          setSidebarCollapsed(false)
        } else if (compactRailMq.matches) {
          setSidebarCollapsed(prev => {
            if (!prev) {
              autoCollapsedRef.current = true
              document.documentElement.dataset.shellCollapsing = 'true'
            }
            return true
          })
        } else if (autoCollapsedRef.current) {
          autoCollapsedRef.current = false
          document.documentElement.dataset.shellCollapsing = 'true'
          setSidebarCollapsed(false)
        }
      })
    }
    const cleanDesktop = bindMediaQuery(desktopMq, sync)
    const cleanRail = bindMediaQuery(compactRailMq, sync)
    return () => { cleanDesktop(); cleanRail() }
  }, [])

  // Drive --shell-collapse (0 expanded <-> 1 rail) through a single real
  // analytic spring so sidebar width, grid column, navbar padding, island
  // offset, and icon track padding move in frame-locked physical harmony.
  useLayoutEffect(() => {
    const page = pageRef.current
    if (!page) return
    const initial = sidebarCollapsed ? 1 : 0
    page.style.setProperty('--shell-collapse', String(initial))
    const spring = createSpring(initial, SHELL_SPRING_CONFIG, (value, velocity) => {
      const clamped = Math.max(0, Math.min(1, value))
      const formatted = clamped <= 0 ? '0' : clamped >= 1 ? '1' : clamped.toFixed(4)
      page.style.setProperty('--shell-collapse', formatted)
      if (Math.abs(velocity) === 0 && (clamped <= 0 || clamped >= 1)) {
        if (document.documentElement.dataset.shellCollapsing) {
          delete document.documentElement.dataset.shellCollapsing
          refreshSpringReflowBaselines()
        }
      }
    })
    collapseSpringRef.current = spring
    return () => {
      spring.stop()
      collapseSpringRef.current = null
      delete document.documentElement.dataset.shellCollapsing
    }
    // Initialize spring once; updates flow through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const spring = collapseSpringRef.current
    if (!spring) return
    const target = sidebarCollapsed ? 1 : 0
    const instant = prefersReducedMotion || !isDesktop
    if (instant || Math.abs(spring.value - target) < 1e-4) {
      if (document.documentElement.dataset.shellCollapsing) {
        delete document.documentElement.dataset.shellCollapsing
      }
      spring.set(target, true)
      refreshSpringReflowBaselines()
      return
    }
    document.documentElement.dataset.shellCollapsing = 'true'
    spring.set(target, false)
  }, [sidebarCollapsed, prefersReducedMotion, isDesktop])

  // Smooth spring morph when crossing the 960px desktop <-> mobile threshold.
  useEffect(() => {
    if (prevDesktopRef.current === isDesktop) return
    prevDesktopRef.current = isDesktop
    const page = pageRef.current
    if (prefersReducedMotion || !page) return
    page.dataset.shellTransitioning = 'true'

    const panel = sidebarPanelRef.current
    let panelControls: ReturnType<typeof animate> | undefined
    if (panel && typeof animate === 'function') {
      panelControls = isDesktop
        ? animate(panel, { x: [-30, 0], opacity: [0, 1], scale: [0.97, 1] }, SPRING_SHELL)
        : animate(panel, { x: [0, -30], opacity: [1, 0], scale: [1, 0.97] }, SPRING_SHELL)
      void panelControls.then(() => {
        panel.style.transform = ''
        panel.style.opacity = ''
      })
    }

    const timer = window.setTimeout(() => {
      delete page.dataset.shellTransitioning
      if (panel) {
        panel.style.transform = ''
        panel.style.opacity = ''
      }
    }, SHELL_TRANSITION_SETTLE_MS)
    return () => {
      window.clearTimeout(timer)
      panelControls?.stop?.()
      delete page.dataset.shellTransitioning
    }
  }, [isDesktop, prefersReducedMotion])

  useEffect(() => {
    let active = true
    void loadDailyOperatorQuote().then(q => { if (active) setSidebarIdentity(q) }).catch(() => undefined)
    return () => { active = false }
  }, [])

  const checkAppUpdate = useCallback(async (force = false) => {
    setCheckingUpdate(true)
    try {
      const res = await getAppUpdateStatus(force)
      if (res?.success && res.data) {
        const next = res.data
        setAppUpdate(prev => (next.checkError && prev?.hasUpdate ? prev : next))
      }
    } catch {
      // Ignore network/offline errors on passive update check.
    } finally {
      setCheckingUpdate(false)
    }
  }, [])

  const openUpdateDialog = useCallback(() => {
    setUpdateDialogOpen(true)
    void checkAppUpdate(true)
  }, [checkAppUpdate])

  useEffect(() => {
    let active = true
    if (isDesktopRuntime()) {
      void desktopBridge.appInfo().then(info => {
        if (active && info?.version) setFallbackVersion(info.version)
      }).catch(() => undefined)
    }
    const controller = new AbortController()
    const runCheck = () => {
      void getAppUpdateStatus(false, controller.signal)
        .then(res => { if (active && res?.success && res.data) setAppUpdate(res.data) })
        .catch(() => undefined)
    }
    runCheck()
    const timer = window.setInterval(runCheck, 30 * 60 * 1000)
    const onOpenUpdate = () => openUpdateDialog()
    window.addEventListener('la-pluma:open-app-update', onOpenUpdate)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('la-pluma:open-app-update', onOpenUpdate)
    }
  }, [openUpdateDialog])

  const restoreScroll = useCallback((tab: AppTab) => {
    scrollRestoreCleanupRef.current?.()
    const top = scrollPositions.current.get(tab) ?? 0
    let observer: ResizeObserver | null = null, maxTimer: number | null = null, cancelled = false
    const apply = () => { if (!cancelled) { setScrollTop(top); syncTabBarScroll() } }
    const schedule = () => {
      if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current)
      restoreFrame.current = window.requestAnimationFrame(() => { restoreFrame.current = null; apply() })
    }
    const onKey = (e: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) cleanup() }
    const cleanup = () => {
      if (cancelled) return
      cancelled = true
      observer?.disconnect(); observer = null
      if (maxTimer !== null) { window.clearTimeout(maxTimer); maxTimer = null }
      if (restoreFrame.current !== null) { window.cancelAnimationFrame(restoreFrame.current); restoreFrame.current = null }
      window.removeEventListener('wheel', cleanup)
      window.removeEventListener('touchstart', cleanup)
      window.removeEventListener('pointerdown', cleanup)
      window.removeEventListener('keydown', onKey)
      if (scrollRestoreCleanupRef.current === cleanup) scrollRestoreCleanupRef.current = null
    }
    scrollRestoreCleanupRef.current = cleanup
    apply(); schedule()
    if (top <= 0) return
    const host = getScrollHost()
    const pageContent = document.querySelector<HTMLElement>('.la-pluma-content')
    if (typeof ResizeObserver !== 'undefined' && (host || pageContent)) {
      observer = new ResizeObserver(schedule)
      // The scroll host has a fixed height; observe the page content too so a
      // deferred/lazy workspace swap that grows the page re-applies the saved
      // offset instead of leaving it clamped against the previous page.
      if (host) observer.observe(host)
      if (pageContent) observer.observe(pageContent)
    }
    window.addEventListener('wheel', cleanup, { passive: true })
    window.addEventListener('touchstart', cleanup, { passive: true })
    window.addEventListener('pointerdown', cleanup, { passive: true })
    window.addEventListener('keydown', onKey)
    maxTimer = window.setTimeout(cleanup, 10_000)
  }, [syncTabBarScroll])

  useEffect(() => {
    const prevRestoration = window.history.scrollRestoration
    const savedScroll = scrollPositions.current
    window.history.scrollRestoration = 'manual'
    const onPopState = (e: PopStateEvent) => {
      const standalone = isStandaloneWebApp()
      const pathTab = appTabFromPath(window.location.pathname)
      const histTab = standalone ? tabFromHistoryState(e.state) : null
      const next = histTab ?? pathTab ?? 'dashboard'
      if (next !== previousTab.current) savedScroll.set(previousTab.current, getScrollTop())
      navSource.current = 'popstate'
      if (standalone && !histTab) window.history.replaceState({ ...window.history.state, laPlumaTab: next }, '')
      else if (!standalone && !pathTab) window.history.replaceState({ ...window.history.state, laPlumaTab: next }, '', appTabPath(next))
      if (next === useUIStore.getState().activeTab) { restoreScroll(next); navSource.current = 'store' }
      else setActiveTab(next)
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      savedScroll.set(previousTab.current, getScrollTop())
      window.history.scrollRestoration = prevRestoration
      window.removeEventListener('popstate', onPopState)
      scrollRestoreCleanupRef.current?.()
      if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current)
    }
  }, [restoreScroll, setActiveTab])

  useLayoutEffect(() => {
    if (storedActiveTab !== activeTab) { setActiveTab(activeTab); return }
    const src = navSource.current, isInit = src === 'initial'
    if (!isInit && src === 'store' && previousTab.current !== activeTab) scrollPositions.current.set(previousTab.current, getScrollTop())
    const targetPath = appTabPath(activeTab), state = { ...window.history.state, laPlumaTab: activeTab }
    if (isStandaloneWebApp()) {
      if (isInit || src === 'popstate' || previousTab.current === activeTab) window.history.replaceState(state, '')
      else window.history.pushState(state, '')
    } else if (window.location.pathname !== targetPath) {
      if (isInit || src === 'popstate') window.history.replaceState(state, '', targetPath)
      else window.history.pushState(state, '', targetPath)
    }
    previousTab.current = activeTab
    navSource.current = 'store'
    openTabBar()
    restoreScroll(activeTab)
  }, [activeTab, openTabBar, restoreScroll, setActiveTab, storedActiveTab])

  const navigateToTab = (tab: AppTab) => {
    if (tab !== activeTab) {
      preloadPage(tab)
      scrollPositions.current.set(activeTab, getScrollTop())
      navSource.current = 'link'
      setActiveTab(tab)
    }
    openTabBar()
  }

  const scrollPageToTop = useCallback(() => {
    const behavior: ScrollBehavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true ? 'auto' : 'smooth'
    const host = getScrollHost()
    if (host) host.scrollTo({ top: 0, behavior })
    else window.scrollTo({ top: 0, left: 0, behavior })
  }, [])

  const activePrimaryMobileIndex = mobileTabs.findIndex(t => t.id === activeTab)
  const isTabBarFolded = tabBarFolded && activePrimaryMobileIndex >= 0
  const activeTabDef = tabs.find(t => t.id === activeTab)
  const pageContent = useMemo(() => children({ activeTab }), [children, activeTab])
  const searchLayers = useMemo(() => [{
    value: 'workspaces',
    label: '工作区',
    icon: <Search aria-hidden="true" />,
    items: tabs.map(t => ({ value: t.id, label: t.name, icon: <TabIcon tab={t} size="h-4 w-4" /> })),
  }], [])
  const mobileNavItems = useMemo(
    () => mobileTabs.map(t => ({ id: t.id, label: t.name, icon: <TabIcon tab={t} size="h-6 w-6" /> })),
    [],
  )
  const presenceTransition = prefersReducedMotion ? SPRING_REDUCED : SPRING_PRESENCE
  const surfaceFadeTransition = prefersReducedMotion ? SPRING_REDUCED : SURFACE_FADE
  const shellTransition = prefersReducedMotion ? SPRING_REDUCED : SPRING_SHELL
  const snappyTransition = prefersReducedMotion ? SPRING_REDUCED : SPRING_SNAPPY

  return (
    <div className="view view-main la-pluma-view">
      <div
        ref={pageRef}
        className="page no-swipeback la-pluma-page"
        data-name="la-pluma"
        data-active-tab={activeTab}
        data-shell-mode={isDesktop ? 'desktop' : 'mobile'}
        data-sidebar-collapsed={sidebarCollapsed ? 'true' : undefined}
      >
        <AsciiFieldBackdrop />
        <div className="desktop-titlebar" aria-hidden="true" />
        <div className="la-pluma-window-controls">
          <span className="la-pluma-window-lights" aria-hidden="true">
            <span className="la-pluma-window-light is-red" /><span className="la-pluma-window-light is-yellow" /><span className="la-pluma-window-light is-green" />
          </span>
          <motion.button
            type="button"
            className="la-pluma-sidebar-toggle"
            aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
            aria-expanded={!sidebarCollapsed}
            aria-controls="la-pluma-sidebar"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
            transition={snappyTransition}
            onClick={() => { autoCollapsedRef.current = false; setSidebarCollapsed(c => !c) }}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={sidebarCollapsed ? 'expand' : 'collapse'}
                className="la-pluma-sidebar-toggle-glyph"
                initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.8, rotate: sidebarCollapsed ? -14 : 14 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.8, rotate: sidebarCollapsed ? 14 : -14 }}
                transition={snappyTransition}
              >
                {sidebarCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
              </motion.span>
            </AnimatePresence>
          </motion.button>
        </div>

        <header className="navbar la-pluma-navbar">
          <div className="navbar-bg" aria-hidden="true" />
          <div className="navbar-inner">
            <div className="left">
              <div className="la-pluma-navbar-left">
                <motion.button
                  type="button"
                  className="link la-pluma-brand"
                  aria-label="La Pluma 控制台"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                  transition={snappyTransition}
                  onClick={() => navigateToTab('dashboard')}
                >
                  <img src={brandMark} alt="" width={36} height={36} className="la-pluma-brand-mark" />
                </motion.button>
              </div>
            </div>
            <div className="title">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  className="la-pluma-navbar-title-group"
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, transition: { duration: 0.08, ease: 'easeOut' } }}
                  transition={surfaceFadeTransition}
                >
                  {activeTabDef && <span className="la-pluma-navbar-title-icon" aria-hidden="true"><TabIcon tab={activeTabDef} size="h-[1.375rem] w-[1.375rem]" /></span>}
                  <h1 className="la-pluma-navbar-title">{activeTabDef?.name ?? ''}</h1>
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="right">
              <div className="la-pluma-navbar-actions">
                <motion.div
                  className="la-pluma-navbar-status"
                  data-status-visible={isWideNavbar ? 'true' : 'false'}
                  initial={false}
                  animate={isWideNavbar
                    ? { opacity: 1, x: 0, scale: 1 }
                    : { opacity: 0, x: 12, scale: 0.94 }}
                  transition={presenceTransition}
                >
                  <FloatingStatusIndicator floating={false} className="w-full" textClassName="truncate whitespace-nowrap" />
                </motion.div>
                {!isDesktop && appUpdate?.hasUpdate && appUpdate.latestVersion && (
                  <motion.button
                    type="button"
                    className="la-pluma-sidebar-update-circle is-navbar"
                    aria-label={`发现新版本 v${appUpdate.latestVersion}，点击更新`}
                    title={`发现新版本 v${appUpdate.latestVersion}`}
                    initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.72 }}
                    animate={{ opacity: 1, scale: 1 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                    transition={snappyTransition}
                    onClick={openUpdateDialog}
                  >
                    <UpdateDownloadGlyph />
                  </motion.button>
                )}
                <ThemeToggle />
                <UserAccountMenu />
              </div>
            </div>
            <IslandHost />
          </div>
        </header>

        <SidebarProvider className="la-pluma-page-body la-pluma-sidebar-provider" open={!sidebarCollapsed} onOpenChange={open => { autoCollapsedRef.current = false; setSidebarCollapsed(!open) }} shortcut={false} breakpoint={0}>
          <Sidebar ref={sidebarPanelRef} id="la-pluma-sidebar" className="la-pluma-sidebar" aria-label="主要功能" collapsible="icon" value={activeTab} onValueChange={v => { if (isAppTab(v)) navigateToTab(v) }}>
            <SidebarHeader className="la-pluma-sidebar-header">
              <div className="la-pluma-sidebar-search-slot">
                <motion.button
                  type="button"
                  className="la-pluma-sidebar-rail-search"
                  aria-label="展开侧栏并搜索"
                  tabIndex={sidebarCollapsed ? undefined : -1}
                  aria-hidden={!sidebarCollapsed || undefined}
                  initial={false}
                  animate={sidebarCollapsed
                    ? { opacity: 1, scale: 1, x: '-50%' }
                    : { opacity: 0, scale: 0.82, x: '-50%' }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                  style={{ pointerEvents: sidebarCollapsed ? 'auto' : 'none' }}
                  transition={presenceTransition}
                  onClick={() => { autoCollapsedRef.current = false; setSidebarCollapsed(false); window.requestAnimationFrame(() => window.requestAnimationFrame(() => sidebarSearchRef.current?.querySelector<HTMLInputElement>('input')?.focus())) }}
                >
                  <Search className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" strokeWidth={1.9} />
                </motion.button>
                <motion.div
                  className="la-pluma-sidebar-search-motion"
                  initial={false}
                  animate={sidebarCollapsed
                    ? { opacity: 0, scale: 0.94, x: -8 }
                    : { opacity: 1, scale: 1, x: 0 }}
                  style={{ pointerEvents: sidebarCollapsed ? 'none' : 'auto' }}
                  transition={presenceTransition}
                >
                  <search ref={sidebarSearchRef} className="la-pluma-sidebar-search" role="search" aria-hidden={sidebarCollapsed || undefined} inert={sidebarCollapsed ? true : undefined}>
                    <form className="w-full" autoComplete="off" onSubmit={e => e.preventDefault()}>
                      <GlassSearch
                        label="搜索工作区" placeholder="搜索工作区" className="w-full"
                        layers={searchLayers}
                        onAction={item => { if (isAppTab(item.value)) navigateToTab(item.value) }}
                      />
                    </form>
                  </search>
                </motion.div>
              </div>
              <div className="la-pluma-sidebar-identity" aria-label={`${sidebarIdentity.operator}：${sidebarIdentity.quote}`}>
                <span className="la-pluma-sidebar-avatar" aria-hidden="true">
                  <img
                    key={sidebarIdentity.operatorId} src={getOperatorAvatarUrl(sidebarIdentity.operatorId)} alt="" width={40} height={40} decoding="async"
                    onError={e => { const t = e.currentTarget; if (t.dataset.fallbackApplied !== 'true') { t.dataset.fallbackApplied = 'true'; t.src = brandMark } }}
                  />
                </span>
                <motion.span
                  className="la-pluma-sidebar-identity-copy"
                  initial={false}
                  animate={sidebarCollapsed
                    ? { opacity: 0, x: -10, scale: 0.95 }
                    : { opacity: 1, x: 0, scale: 1 }}
                  transition={presenceTransition}
                  aria-hidden={sidebarCollapsed || undefined}
                >
                  <strong title={sidebarIdentity.operator}>{sidebarIdentity.operator}</strong>
                  <small title={sidebarIdentity.quote}>{sidebarIdentity.quote}</small>
                </motion.span>
              </div>
            </SidebarHeader>

            <SidebarContent className="la-pluma-sidebar-nav">
              {desktopTabGroups.map(group => (
                <SidebarGroup key={group.id} className="la-pluma-sidebar-nav-group" role="group" aria-label={group.label}>
                  <SidebarGroupLabel className="la-pluma-sidebar-nav-label" aria-hidden="true">
                    <motion.span
                      initial={false}
                      animate={sidebarCollapsed
                        ? { opacity: 0, x: -6, scale: 0.95 }
                        : { opacity: 1, x: 0, scale: 1 }}
                      transition={presenceTransition}
                    >
                      {group.label}
                    </motion.span>
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.tabs.map((tab, idx) => (
                        <SidebarMenuItem key={tab.id}>
                          <SidebarTabLink tab={tab} index={group.offset + idx} reducedMotion={prefersReducedMotion} />
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>

            <SidebarFooter className="la-pluma-sidebar-footer">
              {appUpdate?.hasUpdate && appUpdate.latestVersion && sidebarCollapsed && (
                <motion.button
                  type="button"
                  className="la-pluma-sidebar-update-circle is-rail"
                  aria-label={`发现新版本 v${appUpdate.latestVersion}，点击更新`}
                  title={`发现新版本 v${appUpdate.latestVersion}`}
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.72 }}
                  animate={{ opacity: 1, scale: 1 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                  transition={snappyTransition}
                  onClick={openUpdateDialog}
                >
                  <UpdateDownloadGlyph />
                </motion.button>
              )}
              <SidebarMenu>
                <SidebarMenuItem className="la-pluma-sidebar-brand-row" data-has-update={appUpdate?.hasUpdate ? 'true' : undefined}>
                  <SidebarMenuButton
                    type="button"
                    className="link la-pluma-brand-link"
                    aria-label="La Pluma 控制台"
                    title={appUpdate?.currentVersion || fallbackVersion ? `La Pluma v${appUpdate?.currentVersion || fallbackVersion}` : 'La Pluma'}
                    onClick={() => navigateToTab('dashboard')}
                  >
                    <img src={brandMark} alt="" width={36} height={36} className="la-pluma-brand-mark" />
                    <motion.span
                      className="la-pluma-brand-copy"
                      initial={false}
                      animate={sidebarCollapsed
                        ? { opacity: 0, x: -8, scale: 0.95 }
                        : { opacity: 1, x: 0, scale: 1 }}
                      transition={presenceTransition}
                      aria-hidden={sidebarCollapsed || undefined}
                    >
                      <strong>La Pluma</strong>
                      {(appUpdate?.currentVersion || fallbackVersion) && (
                        <small className="la-pluma-brand-version">
                          v{appUpdate?.currentVersion || fallbackVersion}
                        </small>
                      )}
                    </motion.span>
                  </SidebarMenuButton>
                  {appUpdate?.hasUpdate && appUpdate.latestVersion && !sidebarCollapsed && (
                    <motion.button
                      type="button"
                      className="la-pluma-sidebar-update-circle"
                      aria-label={`发现新版本 v${appUpdate.latestVersion}，点击更新`}
                      title={`发现新版本 v${appUpdate.latestVersion}`}
                      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.72 }}
                      animate={{ opacity: 1, scale: 1 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                      transition={snappyTransition}
                      onClick={openUpdateDialog}
                    >
                      <UpdateDownloadGlyph />
                    </motion.button>
                  )}
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          </Sidebar>

          <main ref={scrollHostRef} className="la-pluma-scroll-host">
            <div ref={contentRef} className="la-pluma-content app-shell" data-active-tab={activeTab}>{pageContent}</div>
          </main>
        </SidebarProvider>

        {updateDialogOpen && (
          <Suspense fallback={null}>
            <AppUpdateDialog
              isOpen={updateDialogOpen}
              onClose={() => setUpdateDialogOpen(false)}
              status={appUpdate}
              checking={checkingUpdate}
              onCheckAgain={() => checkAppUpdate(true)}
              brandMark={brandMark}
            />
          </Suspense>
        )}

        <AnimatePresence initial={false}>
          {!isDesktop && (
            <motion.footer
              key="mobile-tabbar"
              ref={tabBarRef}
              className="la-pluma-tabbar"
              data-folded={isTabBarFolded ? 'true' : undefined}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 52, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: 52, scale: 0.92 }}
              transition={shellTransition}
              onPointerDownCapture={e => { if (tabBarFolded) e.stopPropagation() }}
              onClickCapture={e => {
                if (!tabBarFolded) return
                e.preventDefault(); e.stopPropagation(); openTabBar()
                if (e.detail > 0 && document.activeElement instanceof HTMLElement && tabBarRef.current?.contains(document.activeElement)) document.activeElement.blur()
              }}
              onFocusCapture={e => {
                if (!(e.target instanceof HTMLElement)) return
                try { if (e.target.matches(':focus-visible')) openTabBar() } catch { openTabBar() }
              }}
            >
              <ReactBitsDock
                items={mobileNavItems}
                activeIndex={activePrimaryMobileIndex}
                onSelect={index => {
                  const tab = mobileTabs[index]
                  if (!tab) return
                  if (tab.id === activeTab) { scrollPageToTop(); openTabBar() } else navigateToTab(tab.id)
                }}
                onPreload={index => {
                  const tab = mobileTabs[index]
                  if (tab) preloadPage(tab.id)
                }}
                overflowItems={overflowTabs.map(t => ({ label: t.name, icon: <TabIcon tab={t} size="!h-[1.45rem] !w-[1.45rem]" />, checked: t.id === activeTab, onSelect: () => navigateToTab(t.id) }))}
                overflowActive={overflowTabs.some(t => t.id === activeTab)}
                folded={isTabBarFolded}
                resolvedTheme={resolvedTheme}
                dataTheme={theme === 'system' ? undefined : theme}
                backdropRef={contentRef}
                aria-label="主要功能"
              />
            </motion.footer>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
