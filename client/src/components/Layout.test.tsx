// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/state'
import Layout from './Layout'

const mocks = vi.hoisted(() => ({
  loadDailyOperatorQuote: vi.fn(),
  getAppUpdateStatus: vi.fn(),
  reducedMotion: false,
  animateSpy: vi.fn(),
}))

vi.mock('framer-motion', async () => {
  const React = await import('react')
  type MotionTestProps = Record<string, unknown> & { children?: ReactNode }
  const motionComponent = (tag: 'div' | 'section' | 'span' | 'button' | 'footer') => React.forwardRef<HTMLElement, MotionTestProps>(
    ({
      children,
      initial: _initial,
      animate: _animate,
      exit: _exit,
      transition: _transition,
      whileTap: _whileTap,
      whileHover: _whileHover,
      layout: _layout,
      layoutId: _layoutId,
      drag: _drag,
      dragConstraints: _dragConstraints,
      dragElastic: _dragElastic,
      dragMomentum: _dragMomentum,
      dragDirectionLock: _dragDirectionLock,
      onDragEnd: _onDragEnd,
      ...props
    }, ref) => React.createElement(tag, { ...props, ref }, children as ReactNode),
  )

  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    animate: (...args: unknown[]) => {
      mocks.animateSpy(...args)
      return {
        stop: vi.fn(),
        then: (cb?: () => void) => Promise.resolve().then(cb),
      }
    },
    motion: {
      div: motionComponent('div'),
      section: motionComponent('section'),
      span: motionComponent('span'),
      button: motionComponent('button'),
      footer: motionComponent('footer'),
    },
    useReducedMotion: () => mocks.reducedMotion,
  }
})

vi.mock('./ThemeToggle', () => ({ default: () => <button type="button">主题</button> }))
vi.mock('./UserAccountMenu', () => ({
  default: () => (
    <button type="button" className="link la-pluma-account-trigger h-11 w-11" aria-label="博士（账号菜单）">
      <svg aria-hidden="true" />
    </button>
  ),
}))
vi.mock('./IslandHost', () => ({ default: () => null }))
vi.mock('./FloatingStatusIndicator', () => ({
  default: ({ floating }: { floating?: boolean }) => (
    <span className="floating-status-indicator" data-floating={String(floating)}>状态</span>
  ),
}))
vi.mock('@/services/operatorQuotes', () => ({
  DEFAULT_OPERATOR_QUOTE: {
    operatorId: 'char_002_amiya',
    operator: '阿米娅',
    quote: '今天也请多指教',
  },
  getOperatorAvatarUrl: (operatorId: string) =>
    `/api/maa-assets/avatar/${operatorId}`,
  loadDailyOperatorQuote: mocks.loadDailyOperatorQuote,
}))
vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api')>()
  return {
    ...actual,
    getAppUpdateStatus: mocks.getAppUpdateStatus,
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
afterEach(cleanup)

let container: HTMLElement
let currentScrollY = 0
let availableScroll = Number.POSITIVE_INFINITY
let frameClock = 0
let scrollToMock: ReturnType<typeof vi.fn>

function mediaQueryList(query: string, matches = false): MediaQueryList {
  return {
    matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }
}

function getScrollHost() {
  return container.querySelector<HTMLElement>('.la-pluma-scroll-host')!
}

function installScrollModel() {
  const host = getScrollHost()
  Object.defineProperty(host, 'scrollTop', {
    configurable: true,
    get: () => currentScrollY,
    set: (value: number) => {
      currentScrollY = Math.min(value, availableScroll)
    },
  })
}

function renderLayout() {
  const view = render(
    <Layout>
      {({ activeTab }) => <output data-testid="active-tab">{activeTab}</output>}
    </Layout>,
  )
  container = view.container
  installScrollModel()
  return view
}

function desktopLink(tab: string) {
  return container.querySelector<HTMLButtonElement>(`.la-pluma-sidebar-nav button[data-app-tab="${tab}"]`)!
}

function mobileMoreTrigger() {
  return container.querySelector<HTMLButtonElement>('.la-pluma-tabbar-more-anchor .lg-button')!
}

describe('top-level application navigation', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    frameClock = 0
    currentScrollY = 0
    availableScroll = Number.POSITIVE_INFINITY
    window.history.replaceState({}, '', '/app/dashboard')
    window.matchMedia = vi.fn(mediaQueryList)
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      get: () => currentScrollY,
    })
    scrollToMock = vi.fn((options: ScrollToOptions | number, y?: number) => {
      currentScrollY = typeof options === 'number' ? y ?? 0 : options.top ?? 0
    })
    window.scrollTo = scrollToMock as typeof window.scrollTo
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      frameClock += 16
      callback(frameClock)
      return frameClock
    })
    window.cancelAnimationFrame = vi.fn()
    mocks.reducedMotion = false
    mocks.animateSpy.mockReset()
    mocks.loadDailyOperatorQuote.mockReset()
    mocks.loadDailyOperatorQuote.mockResolvedValue({
      operatorId: 'char_172_svrash',
      operator: '银灰',
      quote: '战术安排已就绪',
    })
    mocks.getAppUpdateStatus.mockReset()
    mocks.getAppUpdateStatus.mockResolvedValue({
      success: true,
      data: {
        currentVersion: '1.1.2',
        latestVersion: '1.1.2',
        hasUpdate: false,
        releaseUrl: 'https://github.com/mps233/La-pluma/releases/tag/v1.1.2',
      },
    })
    useUIStore.setState({ activeTab: 'dashboard' })
  })

  it('syncs tab selection with the URL and restores scroll per tab on popstate', async () => {
    const user = userEvent.setup()
    renderLayout()
    currentScrollY = 240

    await user.click(desktopLink('automation'))

    expect(window.location.pathname).toBe('/app/automation')
    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('automation')
    expect(desktopLink('automation').getAttribute('aria-current')).toBe('page')
    expect(getScrollHost().scrollTop).toBe(0)

    currentScrollY = 510
    window.history.replaceState({}, '', '/app/dashboard')
    fireEvent.popState(window)

    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('dashboard')
    expect(getScrollHost().scrollTop).toBe(240)

    window.history.replaceState({}, '', '/app/automation')
    fireEvent.popState(window)
    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('automation')
    expect(getScrollHost().scrollTop).toBe(510)
  })

  it('switches workspaces with a surface fade instead of an imperative vertical entrance', async () => {
    const user = userEvent.setup()
    renderLayout()
    const content = container.querySelector<HTMLElement>('.la-pluma-content')
    await user.click(desktopLink('automation'))

    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('automation')
    const contentCalls = mocks.animateSpy.mock.calls.filter(([target]) => target === content)
    expect(contentCalls).toEqual([])
    expect(content?.style.transform).toBe('')
    expect(content?.style.opacity).toBe('')
  })

  it('uses the fixed tinted body for the tab bar on touch devices', () => {
    window.matchMedia = vi.fn((query: string) => mediaQueryList(
      query,
      query === '(pointer: coarse)',
    ))
    renderLayout()

    const track = container.querySelector('.la-pluma-tabbar .lg-track')
    expect(container.querySelector('.la-pluma-tabbar-nav [data-material]')?.getAttribute('data-material')).toBe('tinted')
    expect(track?.getAttribute('data-glass-host')).toBe('')
    const brand = container.querySelector<HTMLButtonElement>('.la-pluma-navbar .la-pluma-brand')
    expect(brand).not.toBeNull()
    expect(brand?.closest('[data-glass-host]')).toBeNull()
  })

  it('takes the current view back to its top when its tab is tapped again', async () => {
    const user = userEvent.setup()
    renderLayout()
    const host = getScrollHost()
    const scrollTo = vi.fn((options: ScrollToOptions) => {
      currentScrollY = options.top ?? 0
    })
    host.scrollTo = scrollTo as unknown as typeof host.scrollTo
    currentScrollY = 320

    const currentTab = container.querySelector<HTMLButtonElement>(
      '.la-pluma-tabbar-nav [role="radio"][aria-checked="true"]',
    )
    expect(currentTab).not.toBeNull()
    await user.click(currentTab!)

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    expect(getScrollHost().scrollTop).toBe(0)
    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('dashboard')

    // Enter on the checked entry is the same back-to-top gesture; the kit's
    // radio swallows its native click.
    currentTab?.focus()
    await user.keyboard('{Enter}')
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('navigates from the dock and marks the current page', async () => {
    const user = userEvent.setup()
    renderLayout()
    const automation = container.querySelector<HTMLButtonElement>(
      '.la-pluma-tabbar-nav [role="radio"][aria-label="自动化"]',
    )!

    await user.click(automation)

    await waitFor(() => expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('automation'))
    expect(automation.getAttribute('aria-checked')).toBe('true')
    expect(automation.getAttribute('aria-current')).toBe('page')
    expect(container.querySelector('.la-pluma-tabbar-nav [role="radio"][aria-current="page"]')).toBe(automation)
  })

  it('keeps Home/End on the dock', async () => {
    const user = userEvent.setup()
    renderLayout()
    const current = container.querySelector<HTMLButtonElement>(
      '.la-pluma-tabbar-nav [role="radio"][aria-checked="true"]',
    )!
    expect(current.getAttribute('aria-current')).toBe('page')
    current.focus()

    await user.keyboard('{End}')

    await waitFor(() => expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('config'))
    const config = container.querySelector<HTMLButtonElement>(
      '.la-pluma-tabbar-nav [role="radio"][aria-checked="true"]',
    )!
    expect(config.getAttribute('aria-current')).toBe('page')
    expect(document.activeElement).toBe(config)

    await user.keyboard('{Home}')

    await waitFor(() => expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('dashboard'))
  })

  it('keeps the installed-app URL stable while restoring tabs from history state', async () => {
    const user = userEvent.setup()
    window.matchMedia = vi.fn((query: string) => mediaQueryList(
      query,
      query === '(display-mode: standalone)',
    ))
    renderLayout()

    await user.click(desktopLink('automation'))

    expect(window.location.pathname).toBe('/app/dashboard')
    expect(window.history.state.laPlumaTab).toBe('automation')
    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('automation')

    const state = { ...window.history.state, laPlumaTab: 'dashboard' }
    window.history.replaceState(state, '', '/app/dashboard')
    fireEvent.popState(window, { state })

    expect(window.location.pathname).toBe('/app/dashboard')
    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('dashboard')
  })

  it('retries scroll restoration when lazy content grows after navigation', async () => {
    const user = userEvent.setup()
    availableScroll = 1000
    let resizeCallback!: ResizeObserverCallback | null
    class ResizeObserverMock {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverMock)

    renderLayout()
    currentScrollY = 640
    await user.click(desktopLink('automation'))

    availableScroll = 0
    window.history.replaceState({}, '', '/app/dashboard')
    fireEvent.popState(window)
    expect(getScrollHost().scrollTop).toBe(0)

    availableScroll = 1000
    resizeCallback?.([], {} as ResizeObserver)
    expect(getScrollHost().scrollTop).toBe(640)
  })

  it('captures scroll before a shorter lazy page can clamp the viewport', async () => {
    const user = userEvent.setup()
    renderLayout()
    currentScrollY = 420
    const unsubscribe = useUIStore.subscribe((state, previousState) => {
      if (state.activeTab !== previousState.activeTab) currentScrollY = 0
    })

    await user.click(desktopLink('automation'))
    expect(getScrollHost().scrollTop).toBe(0)

    window.history.replaceState({}, '', '/app/dashboard')
    fireEvent.popState(window)

    expect(getScrollHost().scrollTop).toBe(420)
    unsubscribe()
  })

  it('groups desktop workspaces and searches them with the official field', async () => {
    const user = userEvent.setup()
    renderLayout()

    const sidebar = container.querySelector<HTMLElement>('.la-pluma-sidebar')!
    // The panel is Glisse's Sidebar, carrying the app's own class for styling.
    expect(sidebar.classList.contains('lg-sidebar-panel')).toBe(true)
    expect(sidebar.getAttribute('aria-label')).toBe('主要功能')
    expect(container.querySelector('.la-pluma-sidebar-provider')?.getAttribute('data-state')).toBe('expanded')
    const groups = [...sidebar.querySelectorAll<HTMLElement>('[role="group"]')]
    expect(groups.map(group => group.getAttribute('aria-label'))).toEqual([
      '任务与执行',
      '记录与设置',
    ])
    expect(sidebar.querySelectorAll('.la-pluma-sidebar-nav button[data-app-tab]')).toHaveLength(9)
    expect(sidebar.querySelectorAll('.la-pluma-sidebar-icon > svg[aria-hidden="true"]')).toHaveLength(9)

    const mobileNav = container.querySelector<HTMLElement>('.la-pluma-tabbar-nav')!
    const mobileTrack = mobileNav.querySelector<HTMLElement>('.lg-track')!
    const mobileDestinations = [...mobileTrack.querySelectorAll<HTMLElement>(':scope > [role="radio"]')]
      .map(item => item.getAttribute('aria-label'))
    const dashboardIcon = mobileTrack.querySelector('[role="radio"] svg')
    expect(mobileTrack.getAttribute('role')).toBe('radiogroup')
    expect(mobileTrack.getAttribute('aria-label')).toBe('主要功能')
    expect(dashboardIcon?.getAttribute('data-prts-icon')).toBe('dashboard')
    expect(mobileDestinations).toEqual([
      '控制台',
      '自动化',
      '作业',
      '配置',
    ])
    expect(mobileTrack.querySelector('[role="radio"]')?.getAttribute('aria-checked')).toBe('true')
    expect(mobileTrack.querySelector('[role="radio"]')?.getAttribute('aria-current')).toBe('page')
    const moreTrigger = mobileMoreTrigger()
    expect(moreTrigger.getAttribute('aria-label')).toBe('更多工作区')
    expect(moreTrigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(container.querySelectorAll('a[href^="/app/"]')).toHaveLength(0)

    const search = sidebar.querySelector<HTMLInputElement>('input[aria-label="搜索工作区"]')!
    await user.type(search, '数据')
    await waitFor(() => expect(sidebar.querySelectorAll('[data-glass-item]').length).toBeGreaterThan(0))

    const result = [...sidebar.querySelectorAll<HTMLElement>('[data-glass-item]')]
      .find(item => item.textContent?.includes('数据'))
    expect(result).toBeTruthy()
    await user.click(result!)

    expect(sidebar.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(sidebar.querySelector<HTMLElement>('[aria-current="page"]')?.dataset.appTab).toBe('statistics')
    expect(container.querySelector('.la-pluma-tabbar-more-anchor')?.classList.contains('is-active')).toBe(true)
    expect(container.querySelector('.la-pluma-tabbar-nav .lg-track > [role="radio"][aria-checked="true"]')).toBeNull()
    expect(sidebar.querySelectorAll('.la-pluma-sidebar-nav button[data-app-tab]')).toHaveLength(9)
  })

  it('keeps the brand in the sidebar footer and titles the workspace chrome', async () => {
    const user = userEvent.setup()
    renderLayout()

    const sidebar = container.querySelector<HTMLElement>('.la-pluma-sidebar')!
    const sidebarBrand = sidebar.querySelector<HTMLButtonElement>(
      '.la-pluma-sidebar-footer .la-pluma-brand-link',
    )!
    expect(sidebarBrand.getAttribute('aria-label')).toBe('La Pluma 控制台')
    expect(sidebarBrand.querySelector('img')?.getAttribute('src')).toContain('logo-graphite-')
    expect(container.querySelector('.la-pluma-navbar-title')?.textContent).toBe('控制台')

    await user.click(desktopLink('automation'))
    expect(container.querySelector('.la-pluma-navbar-title')?.textContent).toBe('自动化')

    await user.click(sidebarBrand)
    expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('dashboard')
  })

  it('toggles the desktop sidebar from the window strip', async () => {
    const user = userEvent.setup()
    renderLayout()

    const toggle = container.querySelector<HTMLButtonElement>('.la-pluma-sidebar-toggle')!
    const page = container.querySelector<HTMLElement>('.la-pluma-page')!
    const provider = container.querySelector<HTMLElement>('.la-pluma-sidebar-provider')!
    expect(container.querySelector('.la-pluma-window-lights')?.getAttribute('aria-hidden')).toBe('true')
    expect(toggle.getAttribute('aria-controls')).toBe('la-pluma-sidebar')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(page.getAttribute('data-sidebar-collapsed')).toBeNull()
    expect(provider.getAttribute('data-state')).toBe('expanded')

    await user.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.getAttribute('aria-label')).toBe('展开侧栏')
    expect(page.getAttribute('data-sidebar-collapsed')).toBe('true')
    expect(provider.getAttribute('data-state')).toBe('collapsed')

    await user.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-label')).toBe('收起侧栏')
    expect(page.getAttribute('data-sidebar-collapsed')).toBeNull()
    expect(provider.getAttribute('data-state')).toBe('expanded')
  })

  it('collapses the desktop sidebar into an icon rail', async () => {
    const user = userEvent.setup()
    renderLayout()

    const toggle = container.querySelector<HTMLButtonElement>('.la-pluma-sidebar-toggle')!
    const railSearch = container.querySelector<HTMLButtonElement>('.la-pluma-sidebar-rail-search')!
    expect(railSearch.getAttribute('aria-label')).toBe('展开侧栏并搜索')

    await user.click(toggle)
    expect(container.querySelector<HTMLElement>('.la-pluma-page')?.getAttribute('data-sidebar-collapsed')).toBe('true')
    // The rail keeps navigation reachable: every tab keeps its accessible
    // name, and Glisse's icon-mode tooltip carries the visible label.
    expect(desktopLink('automation').getAttribute('aria-label')).toBe('自动化')
    expect(desktopLink('automation').getAttribute('title')).toBeNull()
    expect(railSearch).not.toBeNull()

    await user.click(railSearch)
    expect(container.querySelector<HTMLElement>('.la-pluma-page')?.getAttribute('data-sidebar-collapsed')).toBeNull()
    // The rail button's label promises a search: focus lands in the field,
    // not on <body> once the button leaves the layout.
    expect(document.activeElement).toBe(
      container.querySelector<HTMLInputElement>('input[aria-label="搜索工作区"]'),
    )
  })

  it('keeps the live status pill beside the theme control in the navbar', () => {
    renderLayout()

    const status = container.querySelector<HTMLElement>('.la-pluma-navbar-status .floating-status-indicator')!
    expect(status.getAttribute('data-floating')).toBe('false')
    expect(status.closest('.la-pluma-navbar-status')?.nextElementSibling?.textContent).toContain('主题')
  })

  it('shows the daily operator portrait, name, and quote in the desktop identity area', async () => {
    renderLayout()

    await waitFor(() => {
      expect(container.querySelector<HTMLElement>('.la-pluma-sidebar-identity')?.getAttribute('aria-label'))
        .toBe('银灰：战术安排已就绪')
    })

    const identity = container.querySelector<HTMLElement>('.la-pluma-sidebar-identity')!
    const avatar = identity.querySelector<HTMLImageElement>('.la-pluma-sidebar-avatar img')!
    expect(mocks.loadDailyOperatorQuote).toHaveBeenCalledTimes(1)
    expect(identity.getAttribute('aria-label')).toBe('银灰：战术安排已就绪')
    expect(identity.querySelector('strong')?.textContent).toBe('银灰')
    expect(identity.querySelector('small')?.textContent).toBe('战术安排已就绪')
    expect(avatar.getAttribute('src')).toContain('/avatar/char_172_svrash')
    expect(avatar.getAttribute('decoding')).toBe('async')
  })

  it('keeps the fallback operator identity when the daily quote cannot load', async () => {
    mocks.loadDailyOperatorQuote.mockRejectedValueOnce(new Error('offline'))
    renderLayout()

    await waitFor(() => expect(mocks.loadDailyOperatorQuote).toHaveBeenCalledTimes(1))

    const identity = container.querySelector<HTMLElement>('.la-pluma-sidebar-identity')!
    expect(identity.getAttribute('aria-label')).toBe('阿米娅：今天也请多指教')
    expect(identity.querySelector('strong')?.textContent).toBe('阿米娅')
    expect(identity.querySelector('small')?.textContent).toBe('今天也请多指教')
    expect(identity.querySelector('img')?.getAttribute('src')).toContain('/avatar/char_002_amiya')
  })

  it('renders the Skland account control in place of the GitHub repository link', () => {
    renderLayout()

    expect(container.querySelector('.la-pluma-github-link')).toBeNull()
    expect(container.querySelector('a[href*="github.com"]')).toBeNull()
    const accountTrigger = container.querySelector<HTMLButtonElement>('.la-pluma-account-trigger')!
    expect(accountTrigger).not.toBeNull()
    expect(accountTrigger.getAttribute('aria-label')).toBe('博士（账号菜单）')
    expect(accountTrigger.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1)
  })

  it('opens the overflow menu, navigates, and restores trigger focus on Escape', async () => {
    const user = userEvent.setup()
    renderLayout()
    const trigger = mobileMoreTrigger()
    trigger.focus()

    fireEvent.click(trigger)

    const anchor = container.querySelector<HTMLElement>('.la-pluma-tabbar-more-anchor')!
    await waitFor(() => expect(anchor.querySelector('[role="menu"]')).not.toBeNull())
    const menu = anchor.querySelector<HTMLElement>('[role="menu"]')
    const liveTrigger = mobileMoreTrigger()
    expect(menu?.getAttribute('aria-label')).toBe('更多工作区')
    // UI SDK's menu part fixes the item role to menuitem; the adapter still
    // supplies aria-checked and the visual check for the radio-style entries.
    const items = [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"][aria-checked]') ?? [])]
    expect(items.map(item => item.textContent)).toEqual([
      expect.stringContaining('肉鸽'),
      expect.stringContaining('养成'),
      expect.stringContaining('小工具'),
      expect.stringContaining('日志'),
      expect.stringContaining('数据'),
    ])
    expect(liveTrigger.getAttribute('aria-expanded')).toBe('true')
    expect(menu?.contains(document.activeElement)).toBe(true)
    expect(anchor.classList.contains('is-active')).toBe(false)

    // GlassMenu only runs its item handler for keyboard-style clicks
    // (event.detail === 0); pointer clicks resolve through layout coordinates
    // jsdom cannot compute.
    fireEvent.click(items[0]!)
    await waitFor(() => {
      expect(container.querySelector('[data-testid="active-tab"]')?.textContent).toBe('roguelike')
    })

    expect(anchor.classList.contains('is-active')).toBe(true)
    expect(mobileMoreTrigger().getAttribute('aria-expanded')).toBe('false')

    const settledTrigger = mobileMoreTrigger()
    await user.click(settledTrigger)
    await waitFor(() => expect(anchor.querySelector('[role="menu"]')).not.toBeNull())
    await user.keyboard('{Escape}')
    expect(settledTrigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(settledTrigger)
  })

  it('auto-collapses into the icon rail in the 960–1023px band and expands smoothly above 1024px', async () => {
    let viewportWidth = 1440
    const listeners = new Map<string, Set<() => void>>()
    const evalQuery = (query: string) => {
      if (query === '(min-width: 960px)') return viewportWidth >= 960
      if (query === '(min-width: 960px) and (max-width: 1023px)') return viewportWidth >= 960 && viewportWidth <= 1023
      if (query === '(min-width: 1280px)') return viewportWidth >= 1280
      return false
    }
    window.matchMedia = vi.fn((query: string) => {
      const mql: MediaQueryList = {
        get matches() { return evalQuery(query) },
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn((_event: string, fn: EventListenerOrEventListenerObject) => {
          if (typeof fn !== 'function') return
          let set = listeners.get(query)
          if (!set) { set = new Set(); listeners.set(query, set) }
          set.add(fn as () => void)
        }),
        removeEventListener: vi.fn((_event: string, fn: EventListenerOrEventListenerObject) => {
          if (typeof fn === 'function') listeners.get(query)?.delete(fn as () => void)
        }),
        dispatchEvent: vi.fn(),
      }
      return mql
    })
    const setViewport = (width: number) => {
      viewportWidth = width
      for (const set of listeners.values()) {
        for (const fn of set) fn()
      }
    }

    renderLayout()
    const page = container.querySelector<HTMLElement>('.la-pluma-page')!
    const status = container.querySelector<HTMLElement>('.la-pluma-navbar-status')!
    const firstLabel = container.querySelector<HTMLElement>('.la-pluma-sidebar-label')!

    expect(page.getAttribute('data-shell-mode')).toBe('desktop')
    expect(page.getAttribute('data-sidebar-collapsed')).toBeNull()
    expect(page.style.getPropertyValue('--shell-collapse')).toBe('0')
    expect(status.getAttribute('data-status-visible')).toBe('true')
    expect(firstLabel.getAttribute('aria-hidden')).toBeNull()

    // Narrow into the 960-1023px compact rail band.
    await waitFor(() => {
      setViewport(1000)
      expect(page.getAttribute('data-sidebar-collapsed')).toBe('true')
    })
    expect(status.getAttribute('data-status-visible')).toBe('false')
    expect(firstLabel.getAttribute('aria-hidden')).toBe('true')

    // Widen back to >= 1024px: auto-collapsed rail expands smoothly back.
    await waitFor(() => {
      setViewport(1320)
      expect(page.getAttribute('data-sidebar-collapsed')).toBeNull()
    })
    expect(status.getAttribute('data-status-visible')).toBe('true')
    expect(firstLabel.getAttribute('aria-hidden')).toBeNull()
  })

  it('morphs cleanly between desktop sidebar and mobile dock across 960px and respects reduced motion', async () => {
    vi.useFakeTimers()
    try {
      let viewportWidth = 1280
      const listeners = new Map<string, Set<() => void>>()
      const evalQuery = (query: string) => {
        if (query === '(min-width: 960px)') return viewportWidth >= 960
        if (query === '(min-width: 960px) and (max-width: 1023px)') return viewportWidth >= 960 && viewportWidth <= 1023
        if (query === '(min-width: 1280px)') return viewportWidth >= 1280
        return false
      }
      window.matchMedia = vi.fn((query: string) => ({
        get matches() { return evalQuery(query) },
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn((_event: string, fn: EventListenerOrEventListenerObject) => {
          if (typeof fn !== 'function') return
          let set = listeners.get(query)
          if (!set) { set = new Set(); listeners.set(query, set) }
          set.add(fn as () => void)
        }),
        removeEventListener: vi.fn((_event: string, fn: EventListenerOrEventListenerObject) => {
          if (typeof fn === 'function') listeners.get(query)?.delete(fn as () => void)
        }),
        dispatchEvent: vi.fn(),
      }))
      const setViewport = (width: number) => {
        viewportWidth = width
        for (const set of listeners.values()) {
          for (const fn of set) fn()
        }
      }

      renderLayout()
      const page = container.querySelector<HTMLElement>('.la-pluma-page')!
      expect(page.getAttribute('data-shell-mode')).toBe('desktop')
      expect(page.getAttribute('data-shell-transitioning')).toBeNull()
      // Desktop does not mount the mobile dock's floating glass tabbar/observers.
      expect(container.querySelector('.la-pluma-tabbar')).toBeNull()

      setViewport(820)
      await vi.advanceTimersByTimeAsync(0)
      expect(page.getAttribute('data-shell-mode')).toBe('mobile')
      expect(page.getAttribute('data-shell-transitioning')).toBe('true')
      expect(container.querySelector('.la-pluma-tabbar')).not.toBeNull()
      expect(mocks.animateSpy).toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(500)
      expect(page.getAttribute('data-shell-transitioning')).toBeNull()

      // Reduced motion snaps immediately without starting a shell morph.
      cleanup()
      mocks.reducedMotion = true
      mocks.animateSpy.mockReset()
      viewportWidth = 1280
      listeners.clear()
      renderLayout()
      const reducedPage = container.querySelector<HTMLElement>('.la-pluma-page')!
      setViewport(820)
      await vi.advanceTimersByTimeAsync(0)
      expect(reducedPage.getAttribute('data-shell-mode')).toBe('mobile')
      expect(reducedPage.getAttribute('data-shell-transitioning')).toBeNull()
      expect(mocks.animateSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not fold the mobile dock when restoring saved scroll on returning to dashboard', async () => {
    const user = userEvent.setup()
    renderLayout()

    const host = getScrollHost()
    Object.defineProperty(host, 'clientHeight', { configurable: true, value: 800 })
    Object.defineProperty(host, 'scrollHeight', { configurable: true, value: 2400 })
    const tabbar = container.querySelector<HTMLElement>('.la-pluma-tabbar')!

    // User scrolls down on dashboard, then switches to another dock tab near top.
    host.scrollTop = 260
    await user.click(container.querySelector<HTMLButtonElement>('.la-pluma-tabbar-nav [role="radio"][aria-label="自动化"]')!)
    expect(host.scrollTop).toBe(0)
    host.dispatchEvent(new Event('scroll'))
    expect(tabbar.getAttribute('data-folded')).toBeNull()

    // Returning to dashboard restores scrollTop=260 programmatically; the dock must stay expanded.
    await user.click(container.querySelector<HTMLButtonElement>('.la-pluma-tabbar-nav [role="radio"][aria-label="控制台"]')!)
    expect(host.scrollTop).toBe(260)
    host.dispatchEvent(new Event('scroll'))
    expect(tabbar.getAttribute('data-folded')).toBeNull()
  })

  it('displays the app version in the sidebar footer and hides the download icon when up to date', async () => {
    renderLayout()

    await waitFor(() => {
      expect(container.querySelector('.la-pluma-brand-version')?.textContent).toBe('v1.1.2')
    })
    expect(container.querySelector('.la-pluma-sidebar-update-circle')).toBeNull()
  })

  it('shows the circular blue download icon when a newer version is available and opens the update dialog', async () => {
    const user = userEvent.setup()
    mocks.getAppUpdateStatus.mockResolvedValue({
      success: true,
      data: {
        currentVersion: '1.1.2',
        latestVersion: '1.2.0',
        hasUpdate: true,
        releaseName: 'v1.2.0',
        releaseUrl: 'https://github.com/mps233/La-pluma/releases/tag/v1.2.0',
        downloadUrl: 'https://github.com/mps233/La-pluma/releases/download/v1.2.0/La-Pluma-1.2.0-macOS-arm64.dmg',
        assetName: 'La-Pluma-1.2.0-macOS-arm64.dmg',
        assetSize: 40 * 1024 * 1024,
        notes: '新增侧栏版本更新提示',
        canAutoInstall: true,
      },
    })
    renderLayout()

    const updateBtn = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('.la-pluma-sidebar-update-circle')
      expect(el).not.toBeNull()
      return el!
    })
    expect(updateBtn.getAttribute('aria-label')).toContain('v1.2.0')

    await user.click(updateBtn)
    await waitFor(() => {
      const dialog = document.querySelector('[role="dialog"]')
      expect(dialog).not.toBeNull()
      expect(dialog?.textContent).toContain('发现新版本 v1.2.0')
      expect(dialog?.textContent).toContain('新增侧栏版本更新提示')
    })
    expect(mocks.getAppUpdateStatus).toHaveBeenCalledWith(true)
  })
})
