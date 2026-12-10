import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, useSidebar } from 'glisse'
import { BarChart3, Bot, Dices, Ellipsis, FileText, GraduationCap, LayoutGrid, PanelLeftClose, PanelLeftOpen, Search, Settings2, Swords, Wrench } from '@/icons'
import { GlassSearch } from '@/components/glass'
import { GlassLiveCardButton } from '@/components/common'
import { GlassMenu, GlassNav } from './LayoutGlassChrome'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import ThemeToggle from './ThemeToggle'
import IslandHost from './IslandHost'
import AsciiFieldBackdrop from './backgrounds/AsciiFieldBackdrop'
import { appTabFromPath, appTabPath, isAppTab, useUIStore, type AppTab } from '@/state'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { useTabBarFold } from '@/hooks/useTabBarFold'
import { brandMarkUrl } from '@/utils/brandAssets'
import { preloadPage } from '@/utils/pagePreload'
import { DEFAULT_OPERATOR_QUOTE, getOperatorAvatarUrl, loadDailyOperatorQuote } from '@/services/operatorQuotes'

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
  { id: 'tasks', label: '任务与执行', tabs: tabs.slice(0, 6) },
  { id: 'library', label: '记录与设置', tabs: tabs.slice(6) },
]
const mobileTabs = tabs.filter(t => ['dashboard', 'automation', 'combat', 'config'].includes(t.id))
const overflowTabs = tabs.filter(t => !mobileTabs.some(m => m.id === t.id))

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

function SidebarTabLink({ tab }: { tab: typeof tabs[number] }) {
  const { state } = useSidebar()
  return (
    <SidebarMenuButton
      type="button" data-app-tab={tab.id} value={tab.id} aria-label={tab.name}
      title={state === 'expanded' ? tab.name : undefined} tooltip={tab.name}
      onPointerOver={() => preloadPage(tab.id)} onFocusCapture={() => preloadPage(tab.id)}
      className="la-pluma-sidebar-item"
    >
      <span className="la-pluma-sidebar-icon"><TabIcon tab={tab} size="h-5 w-5" /></span>
      <span className="la-pluma-sidebar-label">{tab.name}</span>
    </SidebarMenuButton>
  )
}

export default function Layout({ children }: { children: (props: { activeTab: string }) => ReactNode }) {
  const storedActiveTab = useUIStore(s => s.activeTab)
  const setActiveTab = useUIStore(s => s.setActiveTab)
  const theme = useUIStore(s => s.theme)
  const brandMark = brandMarkUrl(useResolvedTheme())
  const activeTab: AppTab = isAppTab(storedActiveTab) ? storedActiveTab : 'dashboard'
  const [sidebarIdentity, setSidebarIdentity] = useState(DEFAULT_OPERATOR_QUOTE)
  const pageRef = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef(new Map<AppTab, number>())
  const previousTab = useRef<AppTab>(activeTab)
  const navSource = useRef<'initial' | 'store' | 'link' | 'popstate'>('initial')
  const restoreFrame = useRef<number | null>(null)
  const scrollRestoreCleanupRef = useRef<(() => void) | null>(null)
  const { folded: tabBarFolded, open: openTabBar, barRef: tabBarRef } = useTabBarFold()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const autoCollapsedRef = useRef(false)
  const sidebarSearchRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const desktopMq = window.matchMedia('(min-width: 960px)')
    const compactRailMq = window.matchMedia('(min-width: 960px) and (max-width: 1023px)')
    const sync = () => {
      if (!desktopMq.matches) {
        autoCollapsedRef.current = false
        setSidebarCollapsed(false)
      } else if (compactRailMq.matches) {
        setSidebarCollapsed(prev => {
          if (!prev) autoCollapsedRef.current = true
          return true
        })
      } else if (autoCollapsedRef.current) {
        autoCollapsedRef.current = false
        setSidebarCollapsed(false)
      }
    }
    sync()
    const bind = (mq: MediaQueryList) => {
      if (typeof mq.addEventListener === 'function') { mq.addEventListener('change', sync); return () => mq.removeEventListener('change', sync) }
      mq.addListener(sync)
      return () => mq.removeListener(sync)
    }
    const cleanDesktop = bind(desktopMq)
    const cleanRail = bind(compactRailMq)
    return () => { cleanDesktop(); cleanRail() }
  }, [])

  useLayoutEffect(() => {
    if (!tabBarFolded) return
    const bar = tabBarRef.current
    const item = bar?.querySelector<HTMLElement>('.lg-nav [role="radio"][aria-checked="true"]')
    if (!bar || !item) return
    const parts = [...item.querySelectorAll<HTMLElement>(':scope > span:not([data-glass-highlight])')]
    const width = parts.reduce((sum, p) => sum + p.getBoundingClientRect().width, 0) + Math.max(0, parts.length - 1) * 6
    if (width > 0) bar.style.setProperty('--la-pluma-tabbar-fold-width', `${Math.ceil(width + 34)}px`)
  }, [tabBarFolded, tabBarRef])

  useEffect(() => {
    let active = true
    void loadDailyOperatorQuote().then(q => { if (active) setSidebarIdentity(q) }).catch(() => undefined)
    return () => { active = false }
  }, [])

  const restoreScroll = useCallback((tab: AppTab) => {
    scrollRestoreCleanupRef.current?.()
    const top = scrollPositions.current.get(tab) ?? 0
    let observer: ResizeObserver | null = null, maxTimer: number | null = null, cancelled = false
    const apply = () => { if (!cancelled) setScrollTop(top) }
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
    const content = getScrollHost()
    if (content && typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(schedule); observer.observe(content) }
    window.addEventListener('wheel', cleanup, { passive: true })
    window.addEventListener('touchstart', cleanup, { passive: true })
    window.addEventListener('pointerdown', cleanup, { passive: true })
    window.addEventListener('keydown', onKey)
    maxTimer = window.setTimeout(cleanup, 10_000)
  }, [])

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
  const activeTabDef = tabs.find(t => t.id === activeTab)
  const pageContent = useMemo(() => children({ activeTab }), [children, activeTab])

  return (
    <div className="view view-main la-pluma-view">
      <div ref={pageRef} className="page no-swipeback la-pluma-page" data-name="la-pluma" data-active-tab={activeTab} data-sidebar-collapsed={sidebarCollapsed ? 'true' : undefined}>
        <AsciiFieldBackdrop />
        <div className="la-pluma-window-controls">
          <span className="la-pluma-window-lights" aria-hidden="true">
            <span className="la-pluma-window-light is-red" /><span className="la-pluma-window-light is-yellow" /><span className="la-pluma-window-light is-green" />
          </span>
          <button type="button" className="la-pluma-sidebar-toggle" aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'} aria-expanded={!sidebarCollapsed} aria-controls="la-pluma-sidebar" onClick={() => { autoCollapsedRef.current = false; setSidebarCollapsed(c => !c) }}>
            {sidebarCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          </button>
        </div>

        <header className="navbar la-pluma-navbar">
          <div className="navbar-bg" aria-hidden="true" />
          <div className="navbar-inner">
            <div className="left">
              <div className="la-pluma-navbar-left">
                <GlassLiveCardButton type="button" className="link la-pluma-brand" icon={<img src={brandMark} alt="" width={36} height={36} className="la-pluma-brand-mark" />} aria-label="La Pluma 控制台" onClick={() => navigateToTab('dashboard')}>
                  <span>La Pluma</span>
                </GlassLiveCardButton>
              </div>
            </div>
            <div className="title">
              {activeTabDef && <span className="la-pluma-navbar-title-icon" aria-hidden="true"><TabIcon tab={activeTabDef} size="h-[1.375rem] w-[1.375rem]" /></span>}
              <h1 className="la-pluma-navbar-title">{activeTabDef?.name ?? ''}</h1>
            </div>
            <div className="right">
              <div className="la-pluma-navbar-actions">
                <div className="la-pluma-navbar-status"><FloatingStatusIndicator floating={false} className="w-full" textClassName="truncate whitespace-nowrap" /></div>
                <ThemeToggle />
                <GlassLiveCardButton
                  href="https://github.com/mps233/La-pluma" target="_blank" rel="noopener noreferrer"
                  className="link la-pluma-github-link h-11 w-11" aria-label="打开 GitHub 仓库"
                  icon={<svg viewBox="0 0 24 24" fill="currentColor" focusable="false" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.335-1.756-1.335-1.756-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.418-1.305.762-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23a11.5 11.5 0 0 1 3.003-.404c1.02.005 2.045.138 3.003.404 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>}
                />
              </div>
            </div>
            <IslandHost />
          </div>
        </header>

        <SidebarProvider className="la-pluma-page-body la-pluma-sidebar-provider" open={!sidebarCollapsed} onOpenChange={open => { autoCollapsedRef.current = false; setSidebarCollapsed(!open) }} shortcut={false} breakpoint={0} data-glisse-refraction="off">
          <Sidebar id="la-pluma-sidebar" className="la-pluma-sidebar" aria-label="主要功能" collapsible="icon" value={activeTab} onValueChange={v => { if (isAppTab(v)) navigateToTab(v) }}>
            <SidebarHeader className="la-pluma-sidebar-header">
              <div className="la-pluma-sidebar-search-slot">
                <button
                  type="button" className="la-pluma-sidebar-rail-search" aria-label="展开侧栏并搜索" tabIndex={sidebarCollapsed ? undefined : -1} aria-hidden={!sidebarCollapsed || undefined}
                  onClick={() => { autoCollapsedRef.current = false; setSidebarCollapsed(false); window.requestAnimationFrame(() => window.requestAnimationFrame(() => sidebarSearchRef.current?.querySelector<HTMLInputElement>('input')?.focus())) }}
                >
                  <Search className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" strokeWidth={1.9} />
                </button>
                <search ref={sidebarSearchRef} className="la-pluma-sidebar-search" role="search" aria-hidden={sidebarCollapsed || undefined} inert={sidebarCollapsed ? true : undefined}>
                  <form className="w-full" autoComplete="off" onSubmit={e => e.preventDefault()}>
                    <GlassSearch
                      label="搜索工作区" placeholder="搜索工作区" className="w-full"
                      layers={[{ value: 'workspaces', label: '工作区', icon: <Search aria-hidden="true" />, items: tabs.map(t => ({ value: t.id, label: t.name, icon: <TabIcon tab={t} size="h-4 w-4" /> })) }]}
                      onAction={item => { if (isAppTab(item.value)) navigateToTab(item.value) }}
                    />
                  </form>
                </search>
              </div>
              <div className="la-pluma-sidebar-identity" aria-label={`${sidebarIdentity.operator}：${sidebarIdentity.quote}`}>
                <span className="la-pluma-sidebar-avatar" aria-hidden="true">
                  <img
                    key={sidebarIdentity.operatorId} src={getOperatorAvatarUrl(sidebarIdentity.operatorId)} alt="" width={40} height={40} decoding="async"
                    onError={e => { const t = e.currentTarget; if (t.dataset.fallbackApplied !== 'true') { t.dataset.fallbackApplied = 'true'; t.src = brandMark } }}
                  />
                </span>
                <span className="la-pluma-sidebar-identity-copy">
                  <strong title={sidebarIdentity.operator}>{sidebarIdentity.operator}</strong>
                  <small title={sidebarIdentity.quote}>{sidebarIdentity.quote}</small>
                </span>
              </div>
            </SidebarHeader>

            <SidebarContent className="la-pluma-sidebar-nav">
              {desktopTabGroups.map(group => (
                <SidebarGroup key={group.id} className="la-pluma-sidebar-nav-group" role="group" aria-label={group.label}>
                  <SidebarGroupLabel className="la-pluma-sidebar-nav-label" aria-hidden="true">{group.label}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>{group.tabs.map(tab => <SidebarMenuItem key={tab.id}><SidebarTabLink tab={tab} /></SidebarMenuItem>)}</SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>

            <SidebarFooter className="la-pluma-sidebar-footer">
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" className="link la-pluma-brand-link" aria-label="La Pluma 控制台" onClick={() => navigateToTab('dashboard')}>
                    <img src={brandMark} alt="" width={36} height={36} className="la-pluma-brand-mark" /><span>La Pluma</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          </Sidebar>

          <main className="la-pluma-scroll-host">
            <div className="la-pluma-content app-shell" data-active-tab={activeTab}>{pageContent}</div>
          </main>
        </SidebarProvider>

        <footer
          ref={tabBarRef} className="la-pluma-tabbar" data-folded={tabBarFolded && activePrimaryMobileIndex >= 0 ? 'true' : undefined}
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
          <div className="la-pluma-tabbar-inner" data-theme={theme === 'system' ? undefined : theme}>
            <div className="la-pluma-tabbar-nav">
              <GlassNav
                items={mobileTabs.map(t => ({ id: t.id, label: t.name, icon: <TabIcon tab={t} size="h-6 w-6" /> }))}
                activeIndex={activePrimaryMobileIndex}
                onChange={index => {
                  const tab = mobileTabs[index]
                  if (!tab) return
                  if (tab.id === activeTab) { scrollPageToTop(); openTabBar() } else navigateToTab(tab.id)
                }}
                aria-label="主要功能" material="tinted" className="la-pluma-tabbar-glass"
              />
            </div>
            <GlassMenu
              items={overflowTabs.map(t => ({ label: t.name, icon: <TabIcon tab={t} size="!h-[1.2rem] !w-[1.2rem]" />, checked: t.id === activeTab, onSelect: () => navigateToTab(t.id) }))}
              icon={<Ellipsis strokeWidth={2.1} aria-hidden="true" />} aria-label="更多工作区" align="end" plainTrigger
              className={`la-pluma-tabbar-more-anchor${overflowTabs.some(t => t.id === activeTab) ? ' is-active' : ''}`}
            />
          </div>
        </footer>
      </div>
    </div>
  )
}
