// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within, type RenderResult } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDashboardStore, useMasteryStore, useRunStore, useSanityStore, useSklandStore } from '@/state'
import { useStatusStore } from '@/state'
import type { MasteryQueueItem, MasteryQueueStatus } from '@/types/components'
import { IDLE_RUN_STATUS } from '@/types/run'
import Dashboard, { DASHBOARD_REFRESH_INTERVAL_MS } from './Dashboard'

const apiMocks = vi.hoisted(() => ({
  getTaskStatus: vi.fn(),
  getDeviceStats: vi.fn(),
  getActivity: vi.fn(),
  getScheduleExecutionStatus: vi.fn(),
  loadUserConfig: vi.fn(),
  executeScheduleNow: vi.fn(),
  getActivityCopilotCandidates: vi.fn(),
  getTrainingQueue: vi.fn(),
  getMasteryStatus: vi.fn(),
  getModuleQueue: vi.fn(),
  getTodayDrops: vi.fn(),
  getOpenTodayStages: vi.fn(),
  getMaintenanceStatus: vi.fn().mockResolvedValue({ success: true, data: { supported: true, active: false, upcoming: false, deferEnabled: true, clientType: 'Official', deferredSchedules: [] } }),
  updateMaintenanceSettings: vi.fn().mockResolvedValue({ success: true, data: { deferEnabled: true } }),
}))
const uiMocks = vi.hoisted(() => ({
  setActiveTab: vi.fn(),
  setStatisticsTab: vi.fn(),
  setTrainingMode: vi.fn(),
  setCombatCopilotPrefill: vi.fn(),
}))
const renderSpies = vi.hoisted(() => ({
  dashboardSkeleton: vi.fn(),
}))

vi.mock('../services/api', () => ({
  API_BASE_URL: '/api',
  getItemIconCacheVersion: () => 0,
  maaApi: {
    getTaskStatus: apiMocks.getTaskStatus,
    getDeviceStats: apiMocks.getDeviceStats,
    getActivity: apiMocks.getActivity,
    getScheduleExecutionStatus: apiMocks.getScheduleExecutionStatus,
    loadUserConfig: apiMocks.loadUserConfig,
    executeScheduleNow: apiMocks.executeScheduleNow,
    getActivityCopilotCandidates: apiMocks.getActivityCopilotCandidates,
    getErrorMessage: (result?: { message?: string; error?: string }) => result?.message || result?.error || '未知错误',
  },
  getTrainingQueue: apiMocks.getTrainingQueue,
  getMasteryStatus: apiMocks.getMasteryStatus,
  getModuleQueue: apiMocks.getModuleQueue,
  getTodayDrops: apiMocks.getTodayDrops,
  getOpenTodayStages: apiMocks.getOpenTodayStages,
  getMaintenanceStatus: apiMocks.getMaintenanceStatus,
  updateMaintenanceSettings: apiMocks.updateMaintenanceSettings,
  getItemIconUrl: (iconId: string) => `/api/maa-assets/items/${iconId}.png`,
  getActivityBannerUrl: (code?: string | null, name?: string | null) => {
    const cleanCode = code?.trim() || ''
    const cleanName = name?.trim() || ''
    if (!cleanCode && !cleanName) return null
    const sp = new URLSearchParams()
    if (cleanCode) sp.set('code', cleanCode)
    if (cleanName) sp.set('name', cleanName)
    return `/api/maa-assets/activity-banner?${sp.toString()}`
  },
  getActivityLogoUrl: (code?: string | null, name?: string | null) => {
    const cleanCode = code?.trim() || ''
    const cleanName = name?.trim() || ''
    if (!cleanCode && !cleanName) return null
    const sp = new URLSearchParams()
    if (cleanCode) sp.set('code', cleanCode)
    if (cleanName) sp.set('name', cleanName)
    return `/api/maa-assets/activity-logo?${sp.toString()}`
  },
}))

vi.mock('@/state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/state')>()),
  useUIStore: (selector: (state: {
    setActiveTab: () => void
    setStatisticsTab: () => void
    setTrainingMode: () => void
    setCombatCopilotPrefill: () => void
  }) => unknown) => selector({
    setActiveTab: uiMocks.setActiveTab,
    setStatisticsTab: uiMocks.setStatisticsTab,
    setTrainingMode: uiMocks.setTrainingMode,
    setCombatCopilotPrefill: uiMocks.setCombatCopilotPrefill,
  }),
}))

vi.mock('../hooks/useDashboardFlowLayout', () => ({
  useDashboardFlowLayout: () => ({
    flowGridRef: { current: null },
    flowCardRef: { current: null },
    flowPreviewRef: { current: null },
    flowGridStyle: undefined,
  }),
}))

vi.mock('./DashboardPreviewEntry', () => ({ default: () => <div>preview</div> }))
vi.mock('./FloatingStatusIndicator', () => ({ default: () => null }))
vi.mock('./Icons', () => {
  const Icon = () => null
  return { default: new Proxy({}, { get: () => Icon }) }
})
vi.mock('@/components/skeleton', () => ({
  SkeletonGate: ({ loading, skeleton, children }: { loading: boolean; skeleton: React.ReactNode; children: React.ReactNode }) => (
    loading ? <>{skeleton}</> : <>{children}</>
  ),
  DashboardPageSkeleton: () => {
    renderSpies.dashboardSkeleton()
    return <div>loading</div>
  },
  DeviceTelemetryStripSkeleton: () => null,
}))
vi.mock('./common/Modal', () => ({
  Modal: ({ isOpen, onClose, title, children }: { isOpen: boolean; onClose: () => void; title?: string; children: React.ReactNode }) => (
    isOpen
      ? (
        <div role="dialog" aria-label={title}>
          <button type="button" aria-label="关闭对话框" onClick={onClose}>关闭</button>
          {children}
        </div>
      )
      : null
  ),
  ConfirmDialog: () => null,
}))
vi.mock('./common', () => ({
  PageHeader: ({ title, actions }: { title: string; actions?: React.ReactNode }) => <header><h1>{title}</h1>{actions}</header>,
  ActivityIndicator: () => null,
  CjkText: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TruncatedText: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Card: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Modal: ({ isOpen, onClose, title, children }: { isOpen: boolean; onClose: () => void; title?: string; children: React.ReactNode }) => (
    isOpen
      ? (
        <div role="dialog" aria-label={title}>
          <button type="button" aria-label="关闭对话框" onClick={onClose}>关闭</button>
          {children}
        </div>
      )
      : null
  ),
  SmoothPanel: ({
    children,
    className = '',
    cornerSize: _cornerSize,
    surfaceClassName = '',
    ...props
  }: React.HTMLAttributes<HTMLDivElement> & { cornerSize?: string; surfaceClassName?: string }) => (
    <div className={`smooth-panel-shell ${className}`} {...props}>
      <div className={`smooth-panel-surface ${surfaceClassName}`}>{children}</div>
    </div>
  ),
  Button: ({ children, icon: _icon, loading, loadingText, statusKey: _statusKey, variant: _variant, size: _size, className: _className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; loadingText?: React.ReactNode; statusKey?: string; variant?: string; size?: string; icon?: React.ReactNode }) => (
    <button {...props}>{loading ? loadingText : children}</button>
  ),
  Switch: ({ checked, onChange, label, disabled }: { checked?: boolean; onChange?: (v: boolean) => void; label?: string; disabled?: boolean; compact?: boolean }) => (
    <input type="checkbox" role="switch" aria-label={label} checked={Boolean(checked)} disabled={disabled} onChange={e => onChange?.(e.target.checked)} />
  ),
  IconButton: ({ icon: _icon, variant: _variant, size: _size, tooltip: _tooltip, tooltipSide: _tooltipSide, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: React.ReactNode; variant?: string; size?: string; tooltip?: string; tooltipSide?: string }) => <button {...props} />,
}))

let online = true
let view: RenderResult

const mountDashboard = () => {
  view = render(<Dashboard />)
  return view
}

const findButton = (text: string) => (screen.queryAllByRole('button') as HTMLButtonElement[])
  .find(button => button.textContent?.includes(text))

const findActivityMetric = () => Array.from(view.container.querySelectorAll('.dashboard-flow-metric'))
  .find(metric => metric.textContent?.includes('当前活动'))

const masteryItem = (): MasteryQueueItem => ({
  id: 'char_test:1',
  operatorId: 'char_test',
  operatorName: '测试干员',
  role: 'Caster',
  skillIndex: 1,
  skillId: 'skchr_test_1',
  skillName: '测试技能一',
  targetLevel: 3,
  declaredLevel: 0,
  confirmedLevel: 1,
  levelVerified: true,
  startedLevel: 2,
  phase: 'training',
  enabled: true,
  order: 1,
  verifyCount: 1,
  attempts: 1,
  consecutiveFailures: 0,
  lastErrorCode: null,
  lastOutcome: null,
  trainingStartedAt: '2026-11-21T00:00:00.000Z',
  nextProbeAt: '2026-11-21T01:00:00.000Z',
  probeBackoffIndex: 0,
  blocked: null,
  activeRunId: null,
  lastRunId: null,
  recovery: null,
  addedAt: '2026-11-21T00:00:00.000Z',
  updatedAt: '2026-11-21T00:00:00.000Z',
  completedAt: null,
  skippedAt: null,
})

const runningMasteryStatus = (): MasteryQueueStatus => {
  const active = masteryItem()
  return {
    campaign: {
      status: 'running',
      activeItemId: active.id,
      activeStepRunId: null,
      settings: {
        probeIntervalMinutes: 60,
        onItemBlocked: 'skip',
        autoStartGame: true,
        notifyOnComplete: true,
        notifyOnBlocked: true,
      },
      clientProfileId: 'default',
      clientType: 'Official',
      startedAt: '2026-11-21T00:00:00.000Z',
      pausedReason: null,
      updatedAt: '2026-11-21T00:00:00.000Z',
    },
    items: [active],
    counts: { total: 1, queued: 0, training: 1, blocked: 0, completed: 0 },
    activeItem: active,
    nextActionableItem: active,
  }
}

async function waitForDashboardReady() {
  await waitFor(() => expect(view.container.textContent).toContain('准备就绪'))
}

afterEach(() => {
  cleanup()
  useSanityStore.getState().reset()
})

describe('Dashboard connectivity state', () => {
  beforeEach(() => {
    online = true
    useSklandStore.getState().reset()
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => online,
    })
    apiMocks.getTaskStatus.mockResolvedValue({ success: true, data: { isRunning: false } })
    apiMocks.getDeviceStats.mockResolvedValue({ success: false })
    apiMocks.getActivity.mockResolvedValue({ success: true, data: { available: true, name: '测试活动' } })
    apiMocks.getScheduleExecutionStatus.mockResolvedValue({ success: true, data: { isRunning: false } })
    apiMocks.getTrainingQueue.mockResolvedValue({ success: true, data: { queue: [] } })
    apiMocks.getMasteryStatus.mockResolvedValue({ success: true, data: { campaign: { status: 'idle' }, items: [] } })
    apiMocks.getModuleQueue.mockResolvedValue({ success: true, data: { queue: [] } })
    apiMocks.getTodayDrops.mockResolvedValue({ success: true, data: [] })
    apiMocks.getOpenTodayStages.mockResolvedValue({ success: true, data: { open: [], closed: [] } })
    apiMocks.getActivityCopilotCandidates.mockResolvedValue({ success: true, data: { matchingSet: null, matchingSets: [], reason: '没有可用作业集' } })
    uiMocks.setActiveTab.mockReset()
    uiMocks.setStatisticsTab.mockReset()
    uiMocks.setTrainingMode.mockReset()
    uiMocks.setCombatCopilotPrefill.mockReset()
    useDashboardStore.getState().reset()
    useMasteryStore.getState().reset()
    useStatusStore.getState().clearMessage()
    useStatusStore.getState().setActive(false)
    useStatusStore.getState().setBackendStatus('unknown')
    window.localStorage.setItem('onboarding-seen-at', '1')
  })

  afterEach(() => {
    useDashboardStore.getState().reset()
    useMasteryStore.getState().reset()
    useStatusStore.getState().clearMessage()
    useStatusStore.getState().setActive(false)
    useStatusStore.getState().setBackendStatus('unknown')
    window.localStorage.removeItem('onboarding-seen-at')
    vi.clearAllMocks()
  })

  it('uses the full dashboard skeleton only for the first uncached load', async () => {
    let resolveActivity: ((value: { success: boolean; data: { available: boolean; name: string } }) => void) | undefined
    apiMocks.getActivity.mockReturnValueOnce(new Promise(resolve => {
      resolveActivity = resolve
    }))

    mountDashboard()

    expect(view.container.textContent).toContain('loading')
    expect(renderSpies.dashboardSkeleton).toHaveBeenCalled()

    resolveActivity?.({ success: true, data: { available: true, name: '首次活动' } })
    await waitFor(() => expect(view.container.textContent).toContain('首次活动'))

    expect(view.container.textContent).not.toContain('loading')
  })

  it('restores a fresh dashboard cache immediately without returning to the skeleton', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({ success: true, data: { available: true, name: '缓存活动' } })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('缓存活动'))
    const skeletonRenders = renderSpies.dashboardSkeleton.mock.calls.length

    view.rerender(<div>其他页面</div>)
    apiMocks.getActivity.mockClear()
    view.rerender(<Dashboard />)

    expect(view.container.textContent).toContain('缓存活动')
    expect(view.container.textContent).not.toContain('loading')
    expect(renderSpies.dashboardSkeleton).toHaveBeenCalledTimes(skeletonRenders)
    expect(apiMocks.getActivity).not.toHaveBeenCalled()
  })

  it('keeps stale content visible while refreshing it in the background', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({ success: true, data: { available: true, name: '缓存活动' } })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('缓存活动'))
    useDashboardStore.setState({
      lastRefreshAttemptAt: Date.now() - DASHBOARD_REFRESH_INTERVAL_MS,
    })

    let resolveActivity: ((value: { success: boolean; data: { available: boolean; name: string } }) => void) | undefined
    apiMocks.getActivity.mockReturnValueOnce(new Promise(resolve => {
      resolveActivity = resolve
    }))
    const skeletonRenders = renderSpies.dashboardSkeleton.mock.calls.length

    view.rerender(<div>其他页面</div>)
    view.rerender(<Dashboard />)

    expect(view.container.textContent).toContain('缓存活动')
    expect(view.container.textContent).not.toContain('loading')
    expect(renderSpies.dashboardSkeleton).toHaveBeenCalledTimes(skeletonRenders)
    await waitFor(() => expect(apiMocks.getActivity).toHaveBeenCalledTimes(2))

    resolveActivity?.({ success: true, data: { available: true, name: '更新活动' } })
    await waitFor(() => expect(view.container.textContent).toContain('更新活动'))
  })

  it('keeps the last complete snapshot when one background request fails', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({ success: true, data: { available: true, name: '已确认活动' } })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('已确认活动'))
    const lastSuccessfulUpdate = useDashboardStore.getState().lastUpdate
    const persistedSnapshot = window.localStorage.getItem('la-pluma-dashboard-cache')
    const staleRefreshAttempt = Date.now() - DASHBOARD_REFRESH_INTERVAL_MS
    useDashboardStore.setState({
      lastRefreshAttemptAt: staleRefreshAttempt,
    })

    apiMocks.getActivity.mockResolvedValueOnce({ success: true, data: { available: true, name: '未确认活动' } })
    apiMocks.getTodayDrops.mockResolvedValueOnce({ success: false, message: '暂时不可用' })

    view.rerender(<div>其他页面</div>)
    view.rerender(<Dashboard />)
    await waitFor(() => expect(useDashboardStore.getState().lastRefreshAttemptAt).not.toBe(staleRefreshAttempt))

    expect(view.container.textContent).toContain('已确认活动')
    expect(view.container.textContent).not.toContain('未确认活动')
    expect(useDashboardStore.getState().lastUpdate).toBe(lastSuccessfulUpdate)
    expect(window.localStorage.getItem('la-pluma-dashboard-cache')).toBe(persistedSnapshot)
  })

  it('keeps the last complete snapshot when a successful response has malformed data', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({ success: true, data: { available: true, name: '稳定活动' } })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('稳定活动'))
    const lastSuccessfulUpdate = useDashboardStore.getState().lastUpdate
    const persistedSnapshot = window.localStorage.getItem('la-pluma-dashboard-cache')
    const staleRefreshAttempt = Date.now() - DASHBOARD_REFRESH_INTERVAL_MS
    useDashboardStore.setState({
      lastRefreshAttemptAt: staleRefreshAttempt,
    })

    apiMocks.getActivity.mockResolvedValueOnce({ success: true, data: { available: true, name: '异常活动' } })
    apiMocks.getOpenTodayStages.mockResolvedValueOnce({ success: true, data: undefined })

    view.rerender(<div>其他页面</div>)
    view.rerender(<Dashboard />)
    await waitFor(() => expect(useDashboardStore.getState().lastRefreshAttemptAt).not.toBe(staleRefreshAttempt))

    expect(view.container.textContent).toContain('稳定活动')
    expect(view.container.textContent).not.toContain('异常活动')
    expect(useDashboardStore.getState().lastUpdate).toBe(lastSuccessfulUpdate)
    expect(window.localStorage.getItem('la-pluma-dashboard-cache')).toBe(persistedSnapshot)
  })

  it('shows the remaining activity time instead of waiting', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({
      success: true,
      data: {
        available: true,
        code: 'TL',
        name: '时间啊，向前！',
        endTime: Date.now() + 3 * 24 * 60 * 60 * 1000,
      },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('时间啊，向前！'))

    const activityMetric = findActivityMetric()
    expect(activityMetric?.textContent).toContain('时间啊，向前！')
    expect(activityMetric?.textContent).toContain('剩余 3 天')
    expect(activityMetric?.textContent).not.toContain('等待活动数据')
  })

  it('shows activity time progress when the activity window is known', async () => {
    const now = Date.now()
    apiMocks.getActivity.mockResolvedValueOnce({
      success: true,
      data: {
        available: true,
        code: 'TL',
        name: '时间啊，向前！',
        startTime: now - 2 * 24 * 60 * 60 * 1000,
        endTime: now + 3 * 24 * 60 * 60 * 1000,
        completion: {
          known: true,
          complete: false,
          completedStages: ['TL-1', 'TL-2'],
          totalStages: 8,
        },
      },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('时间啊，向前！'))

    const activityMetric = findActivityMetric()
    expect(activityMetric?.textContent).toContain('剩余 3 天')
    expect(activityMetric?.textContent).not.toContain('2/8')
    const progressbar = activityMetric?.querySelector('[role="progressbar"]')
    expect(progressbar?.getAttribute('aria-label')).toBe('当前活动剩余时间')
    const remainingPercent = Number(progressbar?.getAttribute('aria-valuenow'))
    expect(remainingPercent).toBeGreaterThan(55)
    expect(remainingPercent).toBeLessThan(65)
    expect(progressbar?.getAttribute('aria-valuetext')).toContain('剩余 3 天')
  })

  it('does not show waiting when an activity is available without a known window', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({
      success: true,
      data: { available: true, code: 'TL', name: '时间啊，向前！' },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('时间啊，向前！'))

    const activityMetric = findActivityMetric()
    expect(activityMetric?.textContent).toContain('时间啊，向前！')
    expect(activityMetric?.textContent).toContain('活动进行中')
    expect(activityMetric?.textContent).not.toContain('等待活动数据')
  })

  it('shows completion progress when the activity window is unknown', async () => {
    apiMocks.getActivity.mockResolvedValueOnce({
      success: true,
      data: {
        available: true,
        code: 'TL',
        name: '时间啊，向前！',
        completion: {
          known: true,
          complete: false,
          completedStages: ['TL-9'],
          totalStages: 3,
        },
      },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('时间啊，向前！'))

    const activityMetric = findActivityMetric()
    expect(activityMetric?.textContent).toContain('已通关 1/3 关')
    expect(activityMetric?.textContent).not.toContain('等待活动数据')
    const progressbar = activityMetric?.querySelector('[role="progressbar"]')
    expect(progressbar?.getAttribute('aria-label')).toBe('当前活动通关进度')
    expect(progressbar?.getAttribute('aria-valuenow')).toBe('33')
  })

  it('disables execution actions as soon as the browser goes offline', async () => {
    mountDashboard()
    await waitForDashboardReady()

    expect(view.container.textContent).toContain('准备就绪')
    expect(findButton('开始今日流程')?.disabled).toBe(false)
    expect(findButton('打当前活动')?.disabled).toBe(false)

    online = false
    fireEvent(window, new Event('offline'))

    expect(view.container.textContent).toContain('当前网络离线')
    expect(findButton('开始今日流程')?.disabled).toBe(true)
    expect(findButton('打当前活动')?.disabled).toBe(true)
  })

  it('shows a retry action and recovers after the backend becomes available', async () => {
    apiMocks.getTaskStatus.mockRejectedValueOnce(new Error('无法连接后端服务，请确认服务已启动'))

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('后端服务不可用'))

    expect(view.container.textContent).toContain('测试活动')
    expect(useDashboardStore.getState().lastUpdate).not.toBeNull()
    const retryButton = findButton('重试连接')
    expect(retryButton).toBeDefined()
    expect(findButton('开始今日流程')?.disabled).toBe(true)
    expect(findButton('打当前活动')?.disabled).toBe(true)

    await userEvent.setup().click(retryButton!)
    await waitForDashboardReady()

    expect(view.container.textContent).toContain('准备就绪')
    expect(findButton('开始今日流程')?.disabled).toBe(false)
    expect(findButton('打当前活动')?.disabled).toBe(false)
  })

  it('omits redundant manual refresh controls', async () => {
    mountDashboard()
    await waitForDashboardReady()

    expect(findButton('刷新数据')).toBeUndefined()
    expect(view.container.querySelector('.dashboard-mobile-refresh')).toBeNull()
    expect(view.container.querySelector('button[aria-label="刷新执行状态"]')).toBeNull()
  })

  it('keeps empty summary actions at the iOS touch target size', async () => {
    mountDashboard()
    await waitForDashboardReady()

    const emptyActions = [findButton('添加培养目标'), findButton('查看掉落数据')]
    emptyActions.forEach(action => {
      expect(action?.classList.contains('dashboard-summary-link')).toBe(true)
      expect(action?.classList.contains('min-h-11')).toBe(true)
      expect(action?.closest('.dashboard-summary-footer')?.classList.contains('is-action')).toBe(true)
    })
  })

  it('activates the status beam while the daily flow is running', async () => {
    apiMocks.getScheduleExecutionStatus.mockResolvedValueOnce({
      success: true,
      data: { isRunning: true, currentTask: '收取信用' },
    })

    mountDashboard()
    await waitFor(() => expect(
      view.container.querySelector('.dashboard-flow-glow-shell')?.classList.contains('is-active'),
    ).toBe(true))

    const flow = view.container.querySelector('.dashboard-flow-glow-shell')
    expect(flow?.classList.contains('status-border-beam')).toBe(true)
    expect(flow?.classList.contains('is-active')).toBe(true)
    expect(flow?.getAttribute('aria-busy')).toBe('true')
  })

  it('shows mastery training in the daily flow status with the operator', async () => {
    useMasteryStore.getState().applyStatus(runningMasteryStatus())

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('专精中'))

    expect(view.container.querySelector('.dashboard-flow-command .app-hero-title')?.textContent).toBe('自动专精中')
    expect(view.container.querySelector('.dashboard-flow-command .text-xs.font-medium')?.textContent).toBe('技能专精')
    expect(view.container.querySelector('.dashboard-flow-command')?.textContent).toContain('测试干员')
    expect(view.container.textContent).toContain('测试干员')
    expect(view.container.textContent).toContain('测试技能一')
    expect(view.container.textContent).toContain('M2')
    expect(view.container.textContent).toContain('训练中')
    expect(view.container.textContent).not.toContain('准备就绪')
    expect(view.container.querySelector('.dashboard-flow-status')?.classList.contains('is-running')).toBe(true)
    expect(view.container.querySelector('.dashboard-flow-command-icon')?.classList.contains('is-running')).toBe(true)
  })

  it('keeps the daily flow status ahead of mastery when both are running', async () => {
    useMasteryStore.getState().applyStatus(runningMasteryStatus())
    apiMocks.getScheduleExecutionStatus.mockResolvedValueOnce({
      success: true,
      data: { isRunning: true, currentTask: '收取信用' },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('执行中'))

    expect(view.container.textContent).toContain('收取信用')
    expect(view.container.textContent).not.toContain('专精中')
  })

  it('does not report a paused mastery campaign as training', async () => {
    const status = runningMasteryStatus()
    status.campaign.status = 'paused'
    useMasteryStore.getState().applyStatus(status)

    mountDashboard()
    await waitForDashboardReady()

    expect(view.container.textContent).not.toContain('专精中')
  })

  it('shows the mastery fallback while a running campaign has no active item', async () => {
    const status = runningMasteryStatus()
    status.items = []
    status.activeItem = null
    status.nextActionableItem = null
    useMasteryStore.getState().applyStatus(status)

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('专精中'))

    expect(view.container.querySelector('.dashboard-flow-command .app-hero-title')?.textContent).toBe('自动专精中')
    expect(view.container.textContent).toContain('等待目标')
  })

  it('hands the current activity set to the combat workspace without executing it', async () => {
    let resolveCandidates: ((value: {
      success: boolean
      data: { matchingSet: { id: string; name: string }; matchingSets: unknown[] }
    }) => void) | undefined
    apiMocks.getActivityCopilotCandidates.mockReturnValueOnce(new Promise(resolve => {
      resolveCandidates = resolve
    }))

    mountDashboard()
    await waitForDashboardReady()

    const activityButton = view.container.querySelector<HTMLButtonElement>('button[aria-label="打当前活动"]')
    expect(activityButton).not.toBeNull()
    await userEvent.setup().click(activityButton!)

    const flow = view.container.querySelector('.dashboard-flow-glow-shell')
    const status = useStatusStore.getState()
    expect(apiMocks.getActivityCopilotCandidates).toHaveBeenCalledTimes(1)
    expect(activityButton?.disabled).toBe(true)
    expect(activityButton?.textContent).toContain('准备中')
    expect(flow?.classList.contains('is-active')).toBe(true)
    expect(flow?.getAttribute('aria-busy')).toBe('true')
    expect(status.isActive).toBe(true)
    expect(status.message).toContain('当前活动')
    expect(status.messageType).toBe('info')

    resolveCandidates?.({
      success: true,
      data: {
        matchingSet: { id: '56877', name: '时间啊，向前！全关卡作业' },
        matchingSets: [],
      },
    })
    await waitFor(() => expect(useStatusStore.getState().message).toContain('立即执行'))

    expect(uiMocks.setCombatCopilotPrefill).toHaveBeenCalledWith(expect.objectContaining({
      setId: '56877',
      name: '时间啊，向前！全关卡作业',
    }))
    expect(uiMocks.setActiveTab).toHaveBeenCalledWith('combat')
  })

  it('hands off per-stage activity candidates when no set is available', async () => {
    apiMocks.getActivityCopilotCandidates.mockResolvedValueOnce({
      success: true,
      data: {
        state: 'candidates-ready',
        matchingSet: null,
        matchingSets: [],
        stages: [{ stage: 'TL-1', candidates: [{ id: 101 }] }],
        reason: '已按当前活动的明确关卡代号找到候选作业',
      },
    })

    mountDashboard()
    await waitForDashboardReady()
    await userEvent.setup().click(
      view.container.querySelector<HTMLButtonElement>('button[aria-label="打当前活动"]')!,
    )
    await waitFor(() => expect(useStatusStore.getState().message).toContain('逐关'))

    expect(uiMocks.setCombatCopilotPrefill).toHaveBeenCalledWith(expect.objectContaining({
      fallback: true,
      activityName: expect.any(String),
    }))
    expect(uiMocks.setActiveTab).toHaveBeenCalledWith('combat')
  })

  it('surfaces the exact activity preflight blocker as a warning and leaves the active state', async () => {
    const blocker = 'AD「红丝绒」的资源未包含从主页进入活动关卡的完整导航链。'
    apiMocks.getActivityCopilotCandidates.mockResolvedValueOnce({
      success: true,
      data: {
        matchingSet: null,
        matchingSets: [],
        reason: blocker,
      },
    })

    mountDashboard()
    await waitForDashboardReady()
    await userEvent.setup().click(
      view.container.querySelector<HTMLButtonElement>('button[aria-label="打当前活动"]')!,
    )
    await waitFor(() => expect(useStatusStore.getState().message).toBe(blocker))

    const flow = view.container.querySelector('.dashboard-flow-glow-shell')
    const status = useStatusStore.getState()
    expect(view.container.querySelector('[data-dashboard-flow-feedback]')).toBeNull()
    expect(status.message).toBe(blocker)
    expect(status.messageType).toBe('warning')
    expect(status.isActive).toBe(false)
    expect(flow?.classList.contains('is-active')).toBe(false)
    expect(flow?.getAttribute('aria-busy')).toBe('false')
  })

  it('starts today flow without rendering an inline task-accepted banner', async () => {
    apiMocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: { taskFlow: [{ id: '1', name: '启动游戏', enabled: true }] },
    })
    apiMocks.executeScheduleNow.mockResolvedValueOnce({
      success: true,
      message: '任务已接受',
      data: { runId: 'run-1', state: 'running' },
    })

    mountDashboard()
    await waitForDashboardReady()
    await userEvent.setup().click(
      view.container.querySelector<HTMLButtonElement>('.dashboard-flow-primary-action')!,
    )
    await waitFor(() => expect(apiMocks.executeScheduleNow).toHaveBeenCalledTimes(1))

    expect(view.container.querySelector('[data-dashboard-flow-feedback]')).toBeNull()
    expect(useStatusStore.getState().message).toBe('')
  })

  it('displays concise step progress instead of verbose executing prefix when flow is running', async () => {
    apiMocks.getScheduleExecutionStatus.mockResolvedValueOnce({
      success: true,
      data: {
        isRunning: true,
        currentTask: '理智作战',
        currentStep: 1,
        totalSteps: 6,
        message: '正在执行: 理智作战 (2/6)',
      },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.querySelector('.dashboard-bento-status-body')?.textContent).toContain('理智作战'))

    const statusBodyText = (view.container.querySelector('.dashboard-bento-status-body')?.textContent ?? '').replace(/\u00A0/g, ' ')
    expect(statusBodyText).toContain('理智作战')
    expect(statusBodyText).toContain('第 2 / 6 步')
    expect(statusBodyText).not.toContain('正在执行:')
  })

  it('strips verbose prefix from fallback runStatus label when running', async () => {
    useStatusStore.getState().applyRunStatus({
      phase: 'running',
      isRunning: true,
      runId: 'run-fallback',
      label: '正在执行: 自动公招',
      detail: null,
    })

    try {
      mountDashboard()
      await waitFor(() => expect(view.container.querySelector('.dashboard-bento-status-body')?.textContent).toContain('自动公招'))

      const statusBodyText = view.container.querySelector('.dashboard-bento-status-body')?.textContent ?? ''
      expect(statusBodyText).not.toContain('正在执行:')
    } finally {
      useStatusStore.getState().applyRunStatus(IDLE_RUN_STATUS)
    }
  })

  it('shows current copilot stage and mode instead of raw startup label when running a copilot set', async () => {
    useRunStore.getState().applyRun({
      runId: 'run-copilot-ex',
      operationId: 'run_current_activity_copilots',
      state: 'running',
      progress: {
        currentStage: 'UR-EX-2',
        currentMode: 'raid',
        currentTask: 'startup',
        currentStep: 2,
        totalSteps: 8,
        message: '正在执行作业集',
      },
    })
    useStatusStore.getState().applyRunStatus({
      phase: 'running',
      isRunning: true,
      runId: 'run-copilot-ex',
      label: '正在执行: startup',
      detail: null,
    })

    try {
      mountDashboard()
      await waitFor(() => expect(view.container.querySelector('.dashboard-bento-status-body')?.textContent).toContain('UR-EX-2'))

      const statusBodyText = (view.container.querySelector('.dashboard-bento-status-body')?.textContent ?? '').replace(/\u00A0/g, ' ')
      expect(statusBodyText).toContain('UR-EX-2 · 突袭')
      expect(statusBodyText).toContain('第 2 / 8 步')
      expect(statusBodyText).not.toContain('startup')
    } finally {
      useRunStore.getState().applyRun(null)
      useStatusStore.getState().applyRunStatus(IDLE_RUN_STATUS)
    }
  })
})


describe('Dashboard drop summary navigation', () => {
  beforeEach(async () => {
    online = true
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online })
    apiMocks.getTaskStatus.mockResolvedValue({ success: true, data: { isRunning: false } })
    apiMocks.getDeviceStats.mockResolvedValue({ success: false })
    apiMocks.getActivity.mockResolvedValue({ success: true, data: { available: false } })
    apiMocks.getScheduleExecutionStatus.mockResolvedValue({ success: true, data: { isRunning: false } })
    apiMocks.getTrainingQueue.mockResolvedValue({ success: true, data: { queue: [] } })
    apiMocks.getTodayDrops.mockResolvedValue({ success: true, data: [] })
    apiMocks.getOpenTodayStages.mockResolvedValue({ success: true, data: { open: [], closed: [] } })
    apiMocks.getActivityCopilotCandidates.mockResolvedValue({ success: true, data: { matchingSets: [] } })
    uiMocks.setActiveTab.mockReset()
    uiMocks.setStatisticsTab.mockReset()
    useDashboardStore.getState().reset()
    useStatusStore.getState().clearMessage()
    useStatusStore.getState().setActive(false)
    useStatusStore.getState().setBackendStatus('unknown')
    window.localStorage.setItem('onboarding-seen-at', '1')
    mountDashboard()
    await waitForDashboardReady()
  })

  afterEach(() => {
    window.localStorage.removeItem('onboarding-seen-at')
  })

  it('opens the drops tab instead of the default statistics tab', async () => {
    const open = view.container.querySelector<HTMLButtonElement>('button[aria-label="打开掉落记录"]')
    expect(open).not.toBeNull()
    await userEvent.setup().click(open!)
    expect(uiMocks.setStatisticsTab).toHaveBeenCalledWith('drops')
    expect(uiMocks.setActiveTab).toHaveBeenCalledWith('statistics')
  })
})

describe('Dashboard onboarding', () => {
  beforeEach(() => {
    online = true
    useSklandStore.getState().reset()
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online })
    apiMocks.getTaskStatus.mockResolvedValue({ success: true, data: { isRunning: false } })
    apiMocks.getDeviceStats.mockResolvedValue({ success: false })
    apiMocks.getActivity.mockResolvedValue({ success: true, data: { available: false } })
    apiMocks.getScheduleExecutionStatus.mockResolvedValue({ success: true, data: { isRunning: false } })
    apiMocks.getTrainingQueue.mockResolvedValue({ success: true, data: { queue: [] } })
    apiMocks.getTodayDrops.mockResolvedValue({ success: true, data: [] })
    apiMocks.getOpenTodayStages.mockResolvedValue({ success: true, data: { open: [], closed: [] } })
    apiMocks.getActivityCopilotCandidates.mockResolvedValue({ success: true, data: { matchingSets: [] } })
    uiMocks.setActiveTab.mockReset()
    uiMocks.setStatisticsTab.mockReset()
    useDashboardStore.getState().reset()
    useStatusStore.getState().clearMessage()
    useStatusStore.getState().setActive(false)
    useStatusStore.getState().setBackendStatus('unknown')
    window.localStorage.removeItem('onboarding-seen-at')
  })

  afterEach(() => {
    useDashboardStore.getState().reset()
    window.localStorage.removeItem('onboarding-seen-at')
    vi.clearAllMocks()
  })

  const renderDashboard = async () => {
    mountDashboard()
    await waitForDashboardReady()
  }

  const getOnboardingDialog = () => document.querySelector<HTMLElement>('[role="dialog"]')

  it('shows the onboarding dialog on the first dashboard visit', async () => {
    await renderDashboard()

    await waitFor(() => expect(getOnboardingDialog()).not.toBeNull())
    expect(getOnboardingDialog()?.getAttribute('aria-label')).toBe('新手引导')
    expect(getOnboardingDialog()?.textContent).toContain('创建第一个自动化任务')
  })

  it('writes onboarding-seen-at when the dialog is closed', async () => {
    await renderDashboard()
    await waitFor(() => expect(getOnboardingDialog()).not.toBeNull())
    expect(window.localStorage.getItem('onboarding-seen-at')).toBeNull()

    await userEvent.setup().click(within(getOnboardingDialog()!).getByRole('button', { name: '关闭对话框' }))

    await waitFor(() => expect(getOnboardingDialog()).toBeNull())
    const seenAt = Number(window.localStorage.getItem('onboarding-seen-at'))
    expect(seenAt).toBeGreaterThan(0)
  })

  it('does not auto-show after closing and mounting the dashboard again', async () => {
    await renderDashboard()
    await userEvent.setup().click(within(getOnboardingDialog()!).getByRole('button', { name: '关闭对话框' }))

    view.rerender(<div>其他页面</div>)
    view.rerender(<Dashboard />)
    await waitForDashboardReady()

    expect(getOnboardingDialog()).toBeNull()
  })

  it('renders operator avatars and drop item icons in dashboard summary cards', async () => {
    window.localStorage.setItem('onboarding-seen-at', '1')
    apiMocks.getTrainingQueue.mockResolvedValue({
      success: true,
      data: {
        queue: [
          { operatorId: 'char_002_amiya', operator: { id: 'char_002_amiya', name: '阿米娅' } },
        ],
      },
    })
    apiMocks.getTodayDrops.mockResolvedValue({
      success: true,
      data: {
        records: [
          { stage: 'DS-7', items: [{ name: '凝胶', count: 3, iconId: 'MTL_SL_RMA7012' }] },
        ],
      },
    })

    await renderDashboard()

    const trainingImg = view.container.querySelector<HTMLImageElement>('img.dashboard-summary-avatar')
    expect(trainingImg?.getAttribute('src')).toContain('char_002_amiya')
    expect(view.container.querySelector('.dashboard-training-name')?.textContent).toBe('阿米娅')
    const dropTile = view.container.querySelector<HTMLElement>('.dashboard-drop-item-tile')
    const dropImg = dropTile?.querySelector<HTMLImageElement>('img.dashboard-drop-item-icon')
    expect(dropImg?.getAttribute('src')).toBe('/api/maa-assets/items/MTL_SL_RMA7012.png')
    expect(dropTile?.getAttribute('title')).toBe('凝胶×3')
    expect(dropTile?.textContent).toBe('×3')
  })

  it('renders elite, pending mastery, and module tracks in training summary and deep-links to each mode', async () => {
    window.localStorage.setItem('onboarding-seen-at', '1')
    apiMocks.getTrainingQueue.mockResolvedValue({
      success: true,
      data: {
        queue: [
          { operatorId: 'char_002_amiya', operator: { id: 'char_002_amiya', name: '阿米娅' } },
        ],
      },
    })
    apiMocks.getMasteryStatus.mockResolvedValue({
      success: true,
      data: {
        campaign: { status: 'running' },
        activeItem: {
          id: 'm-active',
          operatorId: 'char_474_glady',
          operatorName: '歌蕾蒂娅',
          skillIndex: 3,
          confirmedLevel: 2,
          targetLevel: 3,
          phase: 'training',
        },
        items: [
          {
            id: 'm-done',
            operatorId: 'char_4064_mlynar',
            operatorName: '玛恩纳',
            skillIndex: 3,
            confirmedLevel: 3,
            targetLevel: 3,
            phase: 'completed',
          },
          {
            id: 'm-active',
            operatorId: 'char_474_glady',
            operatorName: '歌蕾蒂娅',
            skillIndex: 3,
            confirmedLevel: 2,
            targetLevel: 3,
            phase: 'training',
          },
        ],
      },
    })
    apiMocks.getModuleQueue.mockResolvedValue({
      success: true,
      data: {
        queue: [
          {
            id: 'mod-1',
            operatorId: 'char_102_texas',
            currentLevel: 0,
            targetLevel: 3,
            progress: 100,
            isComplete: true,
            operator: { id: 'char_102_texas', name: '德克萨斯' },
            module: { typeName2: 'Y', typeLabel: 'Y模组' },
          },
        ],
      },
    })

    await renderDashboard()

    expect(view.container.textContent).toContain('3 项')
    expect(view.container.textContent).toContain('阿米娅')
    expect(view.container.textContent).toContain('歌蕾蒂娅')
    expect(view.container.textContent).toContain('S3')
    expect(view.container.textContent).not.toContain('玛恩纳')
    expect(view.container.textContent).toContain('德克萨斯')
    expect(view.container.textContent).toContain('Y')

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '模组 1 项' }))
    expect(uiMocks.setTrainingMode).toHaveBeenCalledWith('module')
    expect(uiMocks.setActiveTab).toHaveBeenCalledWith('training')

    await user.click(screen.getByRole('button', { name: '专精 1 项' }))
    expect(uiMocks.setTrainingMode).toHaveBeenCalledWith('mastery')
  })

  it('prefers a newer MAA sanity reading over a stale Skland snapshot', async () => {
    window.localStorage.setItem('onboarding-seen-at', '1')
    const now = Date.now()
    useSklandStore.setState({
      initialized: true,
      status: {
        configured: true,
        uid: '71345635',
        channel: '官服',
        nickname: '喵帕斯',
        characterCount: 280,
        profile: { level: 120, secretaryCharId: 'char_999_test', mainStageProgress: '17-18' },
        sanity: { current: 138, max: 210, reportAt: new Date(now - 3_600_000).toISOString() },
      },
    })
    useSanityStore.setState({ reading: { current: 14, max: 210, reportAt: now } })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('喵帕斯'))

    expect(screen.getByRole('progressbar', { name: '当前理智' }).getAttribute('aria-valuenow')).toBe('14')
    expect(view.container.textContent).toContain('/210')
  })

  it('integrates Skland doctor identity and live sanity hero directly into Today Flow card when bound', async () => {
    window.localStorage.setItem('onboarding-seen-at', '1')
    const nowSec = Math.floor(Date.now() / 1000)
    useSklandStore.setState({
      initialized: true,
      status: {
        configured: true,
        uid: '71345635',
        channel: '官服',
        nickname: '喵帕斯',
        characterCount: 280,
        profile: { level: 120, secretaryCharId: 'char_002_amiya', mainStageProgress: '17-18' },
        sanity: { current: 112, max: 135, reportAt: new Date().toISOString(), completeRecoveryTime: nowSec + 23 * 360 },
        routine: { dailyCurrent: 100, dailyTotal: 100, weeklyCurrent: 800, weeklyTotal: 1000 },
        campaign: { current: 1800, total: 1800 },
        building: { laborCurrent: 180, laborMax: 200, tiredCount: 2, recruitReady: 1, recruitTotal: 4, clueBoardCount: 5, hireRefreshCount: 3 },
      },
    })

    mountDashboard()
    await waitFor(() => expect(view.container.textContent).toContain('喵帕斯'))

    expect(view.container.textContent).toContain('Lv.120')
    expect(view.container.textContent).toContain('官服 · 17-18')
    expect(screen.getByRole('progressbar', { name: '当前理智' }).getAttribute('aria-valuenow')).toBe('112')
    expect(view.container.textContent).toContain('/135')
    expect(view.container.querySelector('.dashboard-flow-doctor-trigger')).not.toBeNull()
  })
})
