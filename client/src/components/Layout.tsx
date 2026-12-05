import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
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
} from 'glisse'
import { BarChart3, Bot, Dices, Ellipsis, FileText, GraduationCap, LayoutGrid, PanelLeftClose, PanelLeftOpen, Search, Settings2, Swords, Wrench } from '@/icons'
import { GlassSearch } from '@/components/glass'
import { GlassLiveCardButton } from '@/components/common'
import { GlassMenu, GlassNav } from './LayoutGlassChrome'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import ThemeToggle from './ThemeToggle'
import IslandHost from './IslandHost'
import AsciiFieldBackdrop from './backgrounds/AsciiFieldBackdrop'
import { useUIStore } from '@/state'
import { appTabFromPath, appTabPath, isAppTab, type AppTab } from '@/state'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { useTabBarFold } from '@/hooks/useTabBarFold'
import { brandMarkUrl } from '@/utils/brandAssets'
import { preloadPage } from '@/utils/pagePreload'
import {
  DEFAULT_OPERATOR_QUOTE,
  getOperatorAvatarUrl,
  loadDailyOperatorQuote,
} from '@/services/operatorQuotes'



interface LayoutProps {
  children: (props: { activeTab: string }) => ReactNode
}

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
  {
    id: 'tasks',
    label: '任务与执行',
    tabs: tabs.filter(tab => ['dashboard', 'automation', 'combat', 'roguelike', 'training', 'tools'].includes(tab.id)),
  },
  {
    id: 'library',
    label: '记录与设置',
    tabs: tabs.filter(tab => ['logs', 'statistics', 'config'].includes(tab.id)),
  },
]

// Keep the compact mobile rail focused on the four destinations used most often.
// The remaining workspaces stay available from the adjacent more button.
const mobileTabs = tabs.filter(tab => ['dashboard', 'automation', 'combat', 'config'].includes(tab.id))
const overflowTabs = tabs.filter(tab => !mobileTabs.some(primary => primary.id === tab.id))

function getScrollHost() {
  return document.querySelector<HTMLElement>('.la-pluma-scroll-host')
}

function getScrollTop() {
  return getScrollHost()?.scrollTop ?? window.scrollY
}

function setScrollTop(top: number) {
  const host = getScrollHost()
  if (host) {
    host.scrollTop = top
    return
  }
  window.scrollTo({ top, left: 0, behavior: 'auto' })
}

function isStandaloneWebApp() {
  const standaloneNavigator = window.navigator as Navigator & { standalone?: boolean }
  return document.documentElement.classList.contains('la-pluma-standalone')
    || window.matchMedia?.('(display-mode: standalone)').matches === true
    || window.matchMedia?.('(display-mode: fullscreen)').matches === true
    || standaloneNavigator.standalone === true
}

function appTabFromHistoryState(state: unknown): AppTab | null {
  if (!state || typeof state !== 'object') return null
  const tab = (state as { laPlumaTab?: unknown }).laPlumaTab
  return typeof tab === 'string' && isAppTab(tab) ? tab : null
}

function TabIcon({ tab, size = 'h-4 w-4' }: { tab: typeof tabs[number]; size?: string }) {
  const Icon = tab.icon
  return <Icon className={size} strokeWidth={1.9} aria-hidden="true" />
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" focusable="false" aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.335-1.756-1.335-1.756-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.418-1.305.762-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23a11.5 11.5 0 0 1 3.003-.404c1.02.005 2.045.138 3.003.404 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  )
}

function SidebarTabLink({ tab }: { tab: typeof tabs[number] }) {
  const { state } = useSidebar()
  // Glisse selects the row through the Sidebar's controlled `value`, so the
  // press handler lives on `onValueChange` rather than on the button, and a
  // press never navigates twice.
  return (
    <SidebarMenuButton
      type="button"
      data-app-tab={tab.id}
      value={tab.id}
      aria-label={tab.name}
      // In the icon rail Glisse's glass tooltip labels the row, so the native
      // title is only kept while the label is visible, where it cannot double up.
      title={state === 'expanded' ? tab.name : undefined}
      tooltip={tab.name}
      // `pointerover`/`focusCapture` rather than `pointerenter`/`focus`: Glisse
      // spreads these props after its own tooltip handlers, so the enter/focus
      // names would replace them and the collapsed rail would lose its labels.
      onPointerOver={() => preloadPage(tab.id)}
      onFocusCapture={() => preloadPage(tab.id)}
      className="la-pluma-sidebar-item"
    >
      <span className="la-pluma-sidebar-icon"><TabIcon tab={tab} size="h-4 w-4" /></span>
      <span className="la-pluma-sidebar-label">{tab.name}</span>
    </SidebarMenuButton>
  )
}

export default function Layout({ children }: LayoutProps) {
  const storedActiveTab = useUIStore(state => state.activeTab)
  const setActiveTab = useUIStore(state => state.setActiveTab)
  const theme = useUIStore(state => state.theme)
  const resolvedTheme = useResolvedTheme()
  const brandMark = brandMarkUrl(resolvedTheme)
  const activeTab: AppTab = isAppTab(storedActiveTab) ? storedActiveTab : 'dashboard'
  const [sidebarIdentity, setSidebarIdentity] = useState(DEFAULT_OPERATOR_QUOTE)
  const pageRef = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef(new Map<AppTab, number>())
  const previousTab = useRef<AppTab>(activeTab)
  const navigationSource = useRef<'initial' | 'store' | 'link' | 'popstate'>('initial')
  const restoreFrame = useRef<number | null>(null)
  const scrollRestoreCleanupRef = useRef<(() => void) | null>(null)
  const { folded: tabBarFolded, open: openTabBar, barRef: tabBarRef } = useTabBarFold()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const sidebarSearchRef = useRef<HTMLElement>(null)

  // The window strip, and with it the only control that restores the sidebar,
  // exists only at the wide-desktop breakpoint. Crossing below it while
  // collapsed would otherwise leave Glisse's 68px icon rail with no way back.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(min-width: 1280px)')
    const sync = () => {
      if (!query.matches) setSidebarCollapsed(false)
    }
    sync()
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', sync)
      return () => query.removeEventListener('change', sync)
    }
    query.addListener(sync)
    return () => query.removeListener(sync)
  }, [])
  // The dock's lens paints the track's own items; while travelling its rim
  // mirrors a small, throttled picture of the page around it (a scroll does
  // not re-take it), so the body stays the fixed tinted surface.

  // The folded capsule is as wide as the current view's icon and label plus
  // 14 px either side. Measuring it before paint lets max-width animate from
  // the open plate instead of jumping to an arbitrary width.
  useLayoutEffect(() => {
    if (!tabBarFolded) return
    const bar = tabBarRef.current
    const item = bar?.querySelector<HTMLElement>('.lg-nav [role="radio"][aria-checked="true"]')
    if (!bar || !item) return
    const parts = [...item.querySelectorAll<HTMLElement>(':scope > span:not([data-glass-highlight])')]
    const width = parts.reduce((sum, part) => sum + part.getBoundingClientRect().width, 0)
      + Math.max(0, parts.length - 1) * 6
    if (width > 0) {
      bar.style.setProperty('--la-pluma-tabbar-fold-width', `${Math.ceil(width + 34)}px`)
    }
  }, [tabBarFolded, tabBarRef])

  useEffect(() => {
    let subscribed = true

    void loadDailyOperatorQuote().then((quote) => {
      if (subscribed) setSidebarIdentity(quote)
    }).catch(() => undefined)

    return () => {
      subscribed = false
    }
  }, [])

  const restoreScroll = useCallback((tab: AppTab) => {
    scrollRestoreCleanupRef.current?.()
    const top = scrollPositions.current.get(tab) ?? 0
    let observer: ResizeObserver | null = null
    let maxTimer: number | null = null
    let cancelled = false

    const applyScroll = () => {
      if (cancelled) return
      setScrollTop(top)
    }
    const scheduleScroll = () => {
      if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current)
      restoreFrame.current = window.requestAnimationFrame(() => {
        restoreFrame.current = null
        applyScroll()
      })
    }
    const cleanup = () => {
      if (cancelled) return
      cancelled = true
      observer?.disconnect()
      observer = null
      if (maxTimer !== null) window.clearTimeout(maxTimer)
      maxTimer = null
      if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current)
      restoreFrame.current = null
      window.removeEventListener('wheel', cleanup)
      window.removeEventListener('touchstart', cleanup)
      window.removeEventListener('pointerdown', cleanup)
      window.removeEventListener('keydown', handleUserKeyDown)
      if (scrollRestoreCleanupRef.current === cleanup) scrollRestoreCleanupRef.current = null
    }
    const handleUserKeyDown = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) cleanup()
    }

    scrollRestoreCleanupRef.current = cleanup
    applyScroll()
    scheduleScroll()

    if (top <= 0) return

    const content = getScrollHost()
    if (content && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleScroll)
      observer.observe(content)
    }
    window.addEventListener('wheel', cleanup, { passive: true })
    window.addEventListener('touchstart', cleanup, { passive: true })
    window.addEventListener('pointerdown', cleanup, { passive: true })
    window.addEventListener('keydown', handleUserKeyDown)
    maxTimer = window.setTimeout(cleanup, 10_000)
  }, [])

  useEffect(() => {
    const previousScrollRestoration = window.history.scrollRestoration
    const savedScrollPositions = scrollPositions.current
    window.history.scrollRestoration = 'manual'
    const handlePopState = (event: PopStateEvent) => {
      const standalone = isStandaloneWebApp()
      const pathTab = appTabFromPath(window.location.pathname)
      const historyTab = standalone ? appTabFromHistoryState(event.state) : null
      const nextTab = historyTab ?? pathTab ?? 'dashboard'
      if (nextTab !== previousTab.current) {
        savedScrollPositions.set(previousTab.current, getScrollTop())
      }
      navigationSource.current = 'popstate'
      if (standalone && !historyTab) {
        window.history.replaceState({ ...window.history.state, laPlumaTab: nextTab }, '')
      } else if (!standalone && !pathTab) {
        window.history.replaceState({ ...window.history.state, laPlumaTab: nextTab }, '', appTabPath(nextTab))
      }
      if (nextTab === useUIStore.getState().activeTab) {
        restoreScroll(nextTab)
        navigationSource.current = 'store'
      } else {
        setActiveTab(nextTab)
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => {
      savedScrollPositions.set(previousTab.current, getScrollTop())
      window.history.scrollRestoration = previousScrollRestoration
      window.removeEventListener('popstate', handlePopState)
      scrollRestoreCleanupRef.current?.()
      if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current)
    }
  }, [restoreScroll, setActiveTab])

  useLayoutEffect(() => {
    if (storedActiveTab !== activeTab) {
      setActiveTab(activeTab)
      return
    }

    const source = navigationSource.current
    const isInitial = source === 'initial'
    if (!isInitial && source === 'store' && previousTab.current !== activeTab) {
      scrollPositions.current.set(previousTab.current, getScrollTop())
    }

    const targetPath = appTabPath(activeTab)
    const state = { ...window.history.state, laPlumaTab: activeTab }
    if (isStandaloneWebApp()) {
      if (isInitial || source === 'popstate' || previousTab.current === activeTab) {
        window.history.replaceState(state, '')
      } else {
        window.history.pushState(state, '')
      }
    } else if (window.location.pathname !== targetPath) {
      if (isInitial || source === 'popstate') window.history.replaceState(state, '', targetPath)
      else window.history.pushState(state, '', targetPath)
    }

    previousTab.current = activeTab
    navigationSource.current = 'store'
    // Any view change (including browser back) leaves the bar open.
    openTabBar()
    restoreScroll(activeTab)
  }, [activeTab, openTabBar, restoreScroll, setActiveTab, storedActiveTab])

  const navigateToTab = (tab: AppTab) => {
    if (tab !== activeTab) {
      preloadPage(tab)
      scrollPositions.current.set(activeTab, getScrollTop())
      navigationSource.current = 'link'
      setActiveTab(tab)
    }
    // A view change or a repeat tap always leaves the bar open.
    openTabBar()
  }

  const scrollPageToTop = useCallback(() => {
    const host = getScrollHost()
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    const behavior: ScrollBehavior = reduce ? 'auto' : 'smooth'
    if (host) host.scrollTo({ top: 0, behavior })
    else window.scrollTo({ top: 0, left: 0, behavior })
  }, [])

  const activePrimaryMobileIndex = mobileTabs.findIndex(tab => tab.id === activeTab)
  const isOverflowActive = overflowTabs.some(tab => tab.id === activeTab)
  const activeTabDefinition = tabs.find(tab => tab.id === activeTab)
  const activeTabName = activeTabDefinition?.name ?? ''
  const mobileNavItems = mobileTabs.map(tab => ({
    id: tab.id,
    label: tab.name,
    icon: <TabIcon tab={tab} size="h-6 w-6" />,
  }))
  const workspaceSearchLayer = {
    value: 'workspaces',
    label: '工作区',
    icon: <Search aria-hidden="true" />,
    items: tabs.map(tab => ({
      value: tab.id,
      label: tab.name,
      icon: <TabIcon tab={tab} size="h-4 w-4" />,
    })),
  }
  const overflowMenuItems = [
    ...overflowTabs.map(tab => ({
      label: tab.name,
      // The kit sizes a menu row's icon with `size-4`, and `--spacing-4` is remapped to the
      // app's card gap (12 px), so the row's icon is pinned to the kit's real 16 px here.
      // `!` because the kit's descendant rule outranks a plain utility on the icon.
      icon: <TabIcon tab={tab} size="!h-[1rem] !w-[1rem]" />,
      checked: tab.id === activeTab,
      onSelect: () => navigateToTab(tab.id),
    })),
  ]
  const handleMobileNavChange = (index: number) => {
    const tab = mobileTabs[index]
    if (!tab) return
    if (tab.id === activeTab) {
      // Tapping the current view takes the page back to its top.
      scrollPageToTop()
      openTabBar()
      return
    }
    navigateToTab(tab.id)
  }
  // Sidebar search is local to Layout; memoizing the page render keeps every
  // keystroke from re-rendering the active workspace.
  const pageContent = useMemo(() => children({ activeTab }), [children, activeTab])

  return (
    <div className="view view-main la-pluma-view">
      <div ref={pageRef} className="page no-swipeback la-pluma-page" data-name="la-pluma" data-active-tab={activeTab} data-sidebar-collapsed={sidebarCollapsed ? 'true' : undefined}>
        <AsciiFieldBackdrop />
        {/* macOS-style strip above the sidebar: decorative window lights (the
            real ones take over in the desktop shell) and the sidebar toggle. */}
        <div className="la-pluma-window-controls">
          <span className="la-pluma-window-lights" aria-hidden="true">
            <span className="la-pluma-window-light is-red" />
            <span className="la-pluma-window-light is-yellow" />
            <span className="la-pluma-window-light is-green" />
          </span>
          <button
            type="button"
            className="la-pluma-sidebar-toggle"
            aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
            aria-expanded={!sidebarCollapsed}
            aria-controls="la-pluma-sidebar"
            onClick={() => setSidebarCollapsed(collapsed => !collapsed)}
          >
            {sidebarCollapsed
              ? <PanelLeftOpen aria-hidden="true" />
              : <PanelLeftClose aria-hidden="true" />}
          </button>
        </div>
        <header className="navbar la-pluma-navbar">
          <div className="navbar-bg" aria-hidden="true" />
          <div className="navbar-inner">
            <div className="left">
              <div className="la-pluma-navbar-left">
                <GlassLiveCardButton
                  type="button"
                  className="link la-pluma-brand"
                  icon={<img src={brandMark} alt="" className="la-pluma-brand-mark" />}
                  aria-label="La Pluma 控制台"
                  onClick={() => navigateToTab('dashboard')}
                >
                  <span>La Pluma</span>
                </GlassLiveCardButton>
              </div>
            </div>
            <div className="title">
              {activeTabDefinition && (
                <span className="la-pluma-navbar-title-icon" aria-hidden="true">
                  <TabIcon tab={activeTabDefinition} size="h-[1.25rem] w-[1.25rem]" />
                </span>
              )}
              {/* The page header owns the document heading on compact layouts;
                  phones leave it to this navbar title, so keep it an h1. */}
              <h1 className="la-pluma-navbar-title">{activeTabName}</h1>
            </div>
            <div className="right">
              <div className="la-pluma-navbar-actions">
                {/* Desktop chrome carries the live status pill; compact layouts
                    keep the copy inside the page header. */}
                <div className="la-pluma-navbar-status">
                  <FloatingStatusIndicator
                    floating={false}
                    className="w-full"
                    textClassName="truncate whitespace-nowrap"
                  />
                </div>
                <ThemeToggle />
                <GlassLiveCardButton
                  href="https://github.com/mps233/La-pluma"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link la-pluma-github-link h-11 w-11"
                  icon={<GitHubMark />}
                  aria-label="打开 GitHub 仓库"
                />
              </div>
            </div>
            <IslandHost />
          </div>
        </header>

        <SidebarProvider
          className="la-pluma-page-body la-pluma-sidebar-provider"
          open={!sidebarCollapsed}
          onOpenChange={(open) => setSidebarCollapsed(!open)}
          shortcut={false}
          breakpoint={0}
          // The panel paints the app's static aurora; it must not resample the
          // animated ASCII field the way live refraction would.
          data-glisse-refraction="off"
        >
          <Sidebar
            id="la-pluma-sidebar"
            className="la-pluma-sidebar"
            aria-label="主要功能"
            collapsible="icon"
            value={activeTab}
            onValueChange={(value) => {
              if (isAppTab(value)) navigateToTab(value)
            }}
          >
            {/* Collapsed rail: the search field is replaced by one icon that
                expands the sidebar, so navigation stays icon-only. */}
            <button
              type="button"
              className="la-pluma-sidebar-rail-search"
              aria-label="展开侧栏并搜索"
              onClick={() => {
                setSidebarCollapsed(false)
                // The rail button disappears with the rail; give the keyboard
                // to the field its label promises instead of dropping focus
                // to <body>. Two frames let the expanded layout paint first.
                window.requestAnimationFrame(() => {
                  window.requestAnimationFrame(() => {
                    sidebarSearchRef.current?.querySelector<HTMLInputElement>('input')?.focus()
                  })
                })
              }}
            >
              <Search className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" strokeWidth={1.9} />
            </button>

            <SidebarHeader className="la-pluma-sidebar-header">
              <search ref={sidebarSearchRef} className="la-pluma-sidebar-search" role="search">
                <form
                  className="w-full"
                  autoComplete="off"
                  onSubmit={(event) => event.preventDefault()}
                >
                  <GlassSearch
                    label="搜索工作区"
                    placeholder="搜索工作区"
                    className="w-full"
                    layers={[workspaceSearchLayer]}
                    onAction={(item) => {
                      if (isAppTab(item.value)) navigateToTab(item.value)
                    }}
                  />
                </form>
              </search>

              <div
                className="la-pluma-sidebar-identity"
                aria-label={`${sidebarIdentity.operator}：${sidebarIdentity.quote}`}
              >
                <span className="la-pluma-sidebar-avatar" aria-hidden="true">
                  <img
                    key={sidebarIdentity.operatorId}
                    src={getOperatorAvatarUrl(sidebarIdentity.operatorId)}
                    alt=""
                    decoding="async"
                    onError={(event) => {
                      const target = event.currentTarget
                      if (target.dataset.fallbackApplied === 'true') return
                      target.dataset.fallbackApplied = 'true'
                      target.src = brandMark
                    }}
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
                <SidebarGroup
                  key={group.id}
                  className="la-pluma-sidebar-nav-group"
                  role="group"
                  aria-label={group.label}
                >
                  <SidebarGroupLabel className="la-pluma-sidebar-nav-label" aria-hidden="true">{group.label}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.tabs.map(tab => (
                        <SidebarMenuItem key={tab.id}>
                          <SidebarTabLink tab={tab} />
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>

            {/* The desktop brand lives at the sidebar's foot; the compact layouts
                keep their 44px glass circle in the navbar instead. */}
            <SidebarFooter className="la-pluma-sidebar-footer">
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    type="button"
                    className="link la-pluma-brand-link"
                    aria-label="La Pluma 控制台"
                    onClick={() => navigateToTab('dashboard')}
                  >
                    <img src={brandMark} alt="" className="la-pluma-brand-mark" />
                    <span>La Pluma</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          </Sidebar>

          <main className="la-pluma-scroll-host">
            <div className="la-pluma-content app-shell" data-active-tab={activeTab}>
              {pageContent}
            </div>
          </main>
        </SidebarProvider>

        <footer
          ref={tabBarRef}
          className="la-pluma-tabbar"
          data-folded={tabBarFolded && activePrimaryMobileIndex >= 0 ? 'true' : undefined}
          onPointerDownCapture={(event) => {
            // Folded, the bar's only job is to open on the next tap. A drag
            // that starts on the capsule still scrolls the page.
            if (!tabBarFolded) return
            event.stopPropagation()
          }}
          onClickCapture={(event) => {
            if (!tabBarFolded) return
            event.preventDefault()
            event.stopPropagation()
            openTabBar()
            if (
              event.detail > 0
              && document.activeElement instanceof HTMLElement
              && tabBarRef.current?.contains(document.activeElement)
            ) {
              document.activeElement.blur()
            }
          }}
          onFocusCapture={(event) => {
            if (!(event.target instanceof HTMLElement)) return
            try {
              if (event.target.matches(':focus-visible')) openTabBar()
            } catch {
              openTabBar()
            }
          }}
        >
          <div
            className="la-pluma-tabbar-inner"
            data-theme={theme === 'system' ? undefined : theme}
          >
            <div className="la-pluma-tabbar-nav">
              <GlassNav
                items={mobileNavItems}
                activeIndex={activePrimaryMobileIndex}
                onChange={handleMobileNavChange}
                aria-label="主要功能"
                // The bar only exists in the compact layout, where it sits over the page.
                // The kit's lens paints the track's items; while travelling its rim
                // mirrors a small throttled page picture, so tinted keeps the body fixed.
                material="tinted"
                className="la-pluma-tabbar-glass"
              />
            </div>
            <GlassMenu
              items={overflowMenuItems}
              icon={<Ellipsis strokeWidth={2.1} aria-hidden="true" />}
              aria-label="更多工作区"
              align="end"
              plainTrigger
              className={`la-pluma-tabbar-more-anchor${isOverflowActive ? ' is-active' : ''}`}
            />
          </div>
        </footer>

      </div>
    </div>
  )
}
