// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

afterEach(cleanup)

const appMocks = vi.hoisted(() => ({
  navigate: null as null | ((tab: string) => void),
  dashboardEffectStarts: 0,
  dashboardEffectStops: 0,
  automationEffectStarts: 0,
  automationEffectStops: 0,
  dashboardShouldThrow: false,
  automationShouldThrow: false,
}))

vi.mock('framer-motion', () => ({
  MotionConfig: ({ children, reducedMotion }: { children: ReactNode; reducedMotion?: string }) => (
    <div data-testid="motion-config" data-reduced-motion={reducedMotion}>{children}</div>
  ),
}))

vi.mock('@/state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/state')>()),
  useAuthStore: (selector: (state: {
    checked: boolean
    initialized: boolean
    authenticated: boolean
    setupStep: 'account' | 'skland' | null
    user: { id: string; username: string; displayName: string; role: 'admin'; disabled: boolean; createdAt: string; updatedAt: string }
    username: string
    check: () => Promise<void>
    markUnauthenticated: () => void
  }) => unknown) => selector({
    checked: true,
    initialized: true,
    authenticated: true,
    setupStep: null,
    user: { id: 'u1', username: 'doctor', displayName: '博士', role: 'admin', disabled: false, createdAt: '', updatedAt: '' },
    username: 'doctor',
    check: () => Promise.resolve(),
    markUnauthenticated: () => undefined,
  }),
  useUIStore: (selector: (state: { theme: 'dark' }) => unknown) => selector({ theme: 'dark' }),
  usePreviewStore: (selector: (state: { quality: 'power'; fps: number; maxSize: number; bitrateMbps: number }) => unknown) =>
    selector({ quality: 'power', fps: 15, maxSize: 640, bitrateMbps: 1.5 }),
  buildPreviewScrcpyOptions: () => ({ max_fps: 15, max_size: 640 }),
}))

vi.mock('./hooks/useScrcpyWebRTC', () => ({
  useScrcpyWebRTC: () => ({
    status: 'idle',
    error: null,
    stats: null,
    inputReady: false,
    mediaStream: null,
    connect: () => undefined,
    disconnect: () => undefined,
    sendTouch: () => false,
    sendScroll: () => false,
    sendCommand: () => Promise.resolve({ success: false }),
  }),
}))

vi.mock('./components/Layout', () => ({
  default: function MockLayout({ children }: { children: (props: { activeTab: string }) => ReactNode }) {
    const [activeTab, setActiveTab] = useState('dashboard')
    appMocks.navigate = setActiveTab
    return children({ activeTab })
  },
}))
vi.mock('./components/PWAInstallPrompt', () => ({ default: () => null }))
vi.mock('./hooks/useBackendStatusMonitor', () => ({ useBackendStatusMonitor: () => undefined }))
vi.mock('./hooks/useRunStatusMonitor', () => ({ useRunStatusMonitor: () => undefined }))
vi.mock('./hooks/useSanityStatusMonitor', () => ({ useSanityStatusMonitor: () => undefined }))
vi.mock('./components/common', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children?: ReactNode }) => (isOpen ? <div>{children}</div> : null),
  Input: ({ value, onChange, placeholder }: { value?: string; onChange?: (value: string) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder} onChange={event => onChange?.(event.target.value)} />
  ),
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => <button onClick={onClick}>{children}</button>,
}))
vi.mock('./components/Dashboard', () => ({
  default: function MockDashboard() {
    if (appMocks.dashboardShouldThrow) throw new Error('dashboard render failed')
    const [draft, setDraft] = useState('')
    useEffect(() => {
      appMocks.dashboardEffectStarts += 1
      return () => {
        appMocks.dashboardEffectStops += 1
      }
    }, [])
    return <input aria-label="控制台草稿" value={draft} onChange={event => setDraft(event.target.value)} />
  },
}))
vi.mock('./components/AutomationTasks', () => ({
  default: function MockAutomationTasks() {
    if (appMocks.automationShouldThrow) throw new Error('automation render failed')
    useEffect(() => {
      appMocks.automationEffectStarts += 1
      return () => {
        appMocks.automationEffectStops += 1
      }
    }, [])
    return <div>automation</div>
  },
}))
vi.mock('./components/CombatTasks', () => ({ default: () => <div>combat</div> }))
vi.mock('./components/RoguelikeTasks', () => ({ default: () => <div>roguelike</div> }))
vi.mock('./components/OperatorTraining', () => ({ default: () => <div>training</div> }))
vi.mock('./components/CustomTools', () => ({ default: () => <div>tools</div> }))
vi.mock('./components/LogViewer', () => ({ default: () => <div>logs</div> }))
vi.mock('./components/DataStatistics', () => ({ default: () => <div>statistics</div> }))
vi.mock('./components/ConfigManager', () => ({ default: () => <div>config</div> }))

function mediaQueryList(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }
}

describe('App motion preferences', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn(mediaQueryList)
    appMocks.navigate = null
    appMocks.dashboardEffectStarts = 0
    appMocks.dashboardEffectStops = 0
    appMocks.automationEffectStarts = 0
    appMocks.automationEffectStops = 0
    appMocks.dashboardShouldThrow = false
    appMocks.automationShouldThrow = false
  })

  it('wraps the app shell in MotionConfig honoring user reduced-motion preferences', () => {
    const { container } = render(<App />)

    expect(container.querySelector('#app-root')?.className).toContain('la-pluma-app')
    expect(screen.getByTestId('motion-config').getAttribute('data-reduced-motion')).toBe('user')
  })

  it('preserves page state while pausing effects on hidden workspaces', async () => {
    const user = userEvent.setup()
    const { container } = render(<App />)

    const draft = screen.getByLabelText('控制台草稿') as HTMLInputElement
    await user.type(draft, '未保存的连接地址')
    expect(draft.value).toBe('未保存的连接地址')
    expect(appMocks.dashboardEffectStarts).toBe(1)
    expect(appMocks.automationEffectStarts).toBe(0)
    expect(container.textContent).not.toContain('automation')

    await act(async () => appMocks.navigate?.('automation'))
    expect(appMocks.dashboardEffectStops).toBe(1)
    expect(appMocks.automationEffectStarts).toBe(1)

    await act(async () => appMocks.navigate?.('dashboard'))
    expect((screen.getByLabelText('控制台草稿') as HTMLInputElement).value).toBe('未保存的连接地址')
    expect(appMocks.dashboardEffectStarts).toBe(2)
    expect(appMocks.automationEffectStops).toBe(1)
  })

  it('keeps only the most recent workspaces mounted', async () => {
    const { container } = render(<App />)

    for (const tab of ['automation', 'combat', 'roguelike', 'training', 'tools']) {
      await act(async () => appMocks.navigate?.(tab))
      await act(async () => { await Promise.resolve() })
    }

    expect(container.textContent).toContain('tools')
    expect(container.textContent).not.toContain('automation')
    expect(container.querySelector('[aria-label="控制台草稿"]')).toBeNull()
  })

  it('recovers a failed page after navigating away and back', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    appMocks.dashboardShouldThrow = true
    const { container } = render(<App />)

    expect(container.textContent).toContain('页面渲染失败：dashboard render failed')

    appMocks.dashboardShouldThrow = false
    await act(async () => appMocks.navigate?.('automation'))
    await act(async () => appMocks.navigate?.('dashboard'))

    expect(screen.queryByLabelText('控制台草稿')).not.toBeNull()
    consoleError.mockRestore()
  })

  it('keeps a hidden workspace error inside that workspace', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    appMocks.automationShouldThrow = true

    const { container } = render(<App />)

    expect(container.querySelector('[aria-label="控制台草稿"]')).not.toBeNull()
    expect(container.textContent).not.toContain('automation render failed')

    await act(async () => appMocks.navigate?.('automation'))
    expect(container.textContent).toContain('页面渲染失败：automation render failed')

    await act(async () => appMocks.navigate?.('dashboard'))
    const hiddenError = Array.from(container.querySelectorAll<HTMLElement>('.p-6'))
      .find(element => element.textContent?.includes('automation render failed'))
    expect(hiddenError?.style.display).toBe('none')

    await act(async () => appMocks.navigate?.('automation'))
    const visibleError = Array.from(container.querySelectorAll<HTMLElement>('.p-6'))
      .find(element => element.textContent?.includes('automation render failed'))
    expect(visibleError?.style.display).not.toBe('none')
    consoleError.mockRestore()
  })
})
