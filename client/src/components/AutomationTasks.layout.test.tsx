// @vitest-environment jsdom

import { Activity, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AutomationTasks from './AutomationTasks'
import { notifyTrainingPlanApplied } from '../utils/trainingPlanSync'

afterEach(cleanup)

const mocks = vi.hoisted(() => ({
  executeScheduleNow: vi.fn(),
  getActivity: vi.fn(),
  getScheduleExecutionStatus: vi.fn(),
  getTaskStatus: vi.fn(),
  generateTrainingPlan: vi.fn(),
  loadUserConfig: vi.fn(),
  saveUserConfig: vi.fn(),
  setActive: vi.fn(),
  setMessage: vi.fn(),
  setupSchedule: vi.fn(),
  stopSchedule: vi.fn(),
  stopTask: vi.fn(),
  testConnection: vi.fn(),
  scrollIntoView: vi.fn(),
}))

vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('framer-motion')>()
  const React = await import('react')
  type MotionTestProps = Record<string, unknown> & { children?: ReactNode }
  const motionComponent = (tag: 'div' | 'span') => React.forwardRef<HTMLElement, MotionTestProps>(
    ({ children, initial: _initial, animate: _animate, exit: _exit, transition: _transition, layout: _layout, ...props }, ref) =>
      React.createElement(tag, { ...props, ref }, children as ReactNode),
  )

  return {
    ...actual,
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    motion: {
      div: motionComponent('div'),
      span: motionComponent('span'),
    },
    useReducedMotion: () => true,
  }
})

vi.mock('../services/api', () => ({
  generateTrainingPlan: mocks.generateTrainingPlan,
  maaApi: {
    executeScheduleNow: mocks.executeScheduleNow,
    getActivity: mocks.getActivity,
    getErrorMessage: () => '未知错误',
    getScheduleExecutionStatus: mocks.getScheduleExecutionStatus,
    getTaskStatus: mocks.getTaskStatus,
    loadUserConfig: mocks.loadUserConfig,
    saveUserConfig: mocks.saveUserConfig,
    setupSchedule: mocks.setupSchedule,
    stopSchedule: mocks.stopSchedule,
    stopTask: mocks.stopTask,
    testConnection: mocks.testConnection,
  },
}))

vi.mock('@/state', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/state')>()
  const state = { setMessage: mocks.setMessage, setActive: mocks.setActive }
  return {
    ...actual,
    useStatusStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  }
})

vi.mock('../hooks/useBackendStatusMonitor', () => ({
  useAutomationAvailability: () => ({ isAvailable: true, unavailableMessage: '' }),
}))

vi.mock('./FloatingStatusIndicator', () => ({ default: () => null }))
vi.mock('./NotificationSettings', () => ({ default: () => <div data-testid="notification-settings" /> }))
vi.mock('./ScreenMonitor', () => ({
  default: ({ variant }: { variant?: 'full' | 'compact' }) => (
    <div data-testid="screen-monitor" data-variant={variant || 'full'} />
  ),
}))

class IntersectionObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let container: HTMLElement
let view: ReturnType<typeof render> | null = null
let user: ReturnType<typeof userEvent.setup>
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')

const taskFlowFixture = [
  {
    id: 'startup-1',
    commandId: 'startup',
    name: '启动游戏',
    description: '启动游戏并进入主界面',
    enabled: true,
    params: { clientType: 'Official', accountName: '' },
  },
  {
    id: 'fight-1',
    commandId: 'fight',
    name: '理智作战',
    description: '自动刷关卡消耗理智',
    enabled: true,
    params: {
      stages: [
        { stage: '1-7', times: '1' },
        { stage: 'CE-6', times: '2' },
      ],
      drops: '',
      medicine: 0,
      expiringMedicine: 0,
      stone: 0,
      series: '1',
      clientType: '',
    },
  },
  {
    id: 'recruit-1',
    commandId: 'recruit',
    name: '自动公招',
    description: '自动公开招募',
    enabled: true,
    params: {
      refresh: true,
      force_refresh: true,
      select: [4, 5, 6],
      confirm: [3, 4],
      times: '4',
      set_time: true,
      expedite: false,
      expedite_times: 0,
      preserve_tags: '支援机械',
      first_tags: '',
      extra_tags_mode: 0,
      recruitment_time: { '3': 540, '4': 540 },
    },
  },
]

const flush = async () => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const buttonsByText = (text: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
  .filter(button => button.textContent?.includes(text))

const pointerEvent = (
  type: string,
  { pointerId, clientX = 0, clientY = 0, pointerType = 'mouse' }: {
    pointerId: number
    clientX?: number
    clientY?: number
    pointerType?: string
  },
) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX,
    clientY,
  })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event
}

const renderTasks = async () => {
  view = render(<AutomationTasks />)
  container = view.container
  await flush()
  return view
}

const renderMode = async (mode: 'visible' | 'hidden') => {
  const ui = (
    <Activity mode={mode}>
      <AutomationTasks />
    </Activity>
  )
  if (view === null) {
    view = render(ui)
    container = view.container
  } else {
    view.rerender(ui)
  }
  await flush()
}

const clickSequenceTask = async (taskName: string) => {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>('.automation-sequence-select'))
    .find(candidate => candidate.textContent?.includes(taskName))

  expect(button).toBeDefined()
  await user.click(button!)
  await flush()
  return button
}

describe('AutomationTasks layout surfaces', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock)
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: mocks.scrollIntoView,
    })
    localStorage.clear()
    user = userEvent.setup()
    view = null
    mocks.executeScheduleNow.mockReset().mockResolvedValue({ success: true })
    mocks.getActivity.mockReset().mockResolvedValue({ success: false })
    mocks.getScheduleExecutionStatus.mockReset().mockResolvedValue({ success: true, data: { isRunning: false } })
    mocks.getTaskStatus.mockReset().mockResolvedValue({ success: true, data: { isRunning: false } })
    mocks.stopTask.mockReset().mockResolvedValue({ success: true, data: { task: { success: true }, scheduleStopped: true } })
    mocks.generateTrainingPlan.mockReset().mockResolvedValue({ success: false })
    mocks.loadUserConfig.mockReset().mockResolvedValue({ success: true, data: { taskFlow: [] } })
    mocks.saveUserConfig.mockReset().mockResolvedValue({ success: true })
    mocks.setupSchedule.mockReset().mockResolvedValue({ success: true })
    mocks.stopSchedule.mockReset().mockResolvedValue({ success: true })
    mocks.testConnection.mockReset().mockResolvedValue({ success: true, data: { success: true, message: '连接正常' } })
    mocks.scrollIntoView.mockReset()
    mocks.setActive.mockReset()
    mocks.setMessage.mockReset()
  })

  afterEach(() => {
    view = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    if (originalScrollIntoView) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
    } else {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    }
  })

  it('uses continuous corners for the five primary workspace panels including recent execution and notifications', async () => {
    await renderTasks()

    const page = container.querySelector('[data-automation-tasks]')
    expect(page?.classList.contains('ios-workspace-page')).toBe(true)
    expect(page?.querySelector('.app-page-header')?.classList.contains('is-mobile-inline')).toBe(true)
    expect(page?.querySelector('[data-testid="screen-monitor"]')).toBeNull()

    const workspace = page?.querySelector('.automation-workspace-grid')
    expect(workspace).not.toBeNull()
    const workspaceOrder = Array.from(workspace?.children || []).map(child => {
      if (child.classList.contains('automation-sequence-column')) return 'sequence'
      if (child.classList.contains('automation-editor-column')) return 'editor'
      if (child.classList.contains('automation-support-column')) return 'support'
      return 'unknown'
    })
    expect(workspaceOrder).toEqual(['sequence', 'editor', 'support'])

    const sequenceOrder = Array.from(workspace?.querySelector('.automation-sequence-column')?.children || []).map(child => {
      if (child.classList.contains('automation-sequence-panel')) return 'sequence-panel'
      if (child.classList.contains('automation-recent-panel')) return 'recent-panel'
      return 'unknown'
    })
    expect(sequenceOrder).toEqual(['sequence-panel', 'recent-panel'])
    expect(page?.querySelector('.automation-sequence-panel .automation-recent-panel')).toBeNull()
    expect(page?.querySelector('.automation-recent-panel')?.getAttribute('aria-label')).toBe('最近执行结果')
    expect(page?.querySelector('.automation-recent-empty')?.textContent).toContain('暂无执行记录')

    const supportOrder = Array.from(workspace?.querySelector('.automation-support-column')?.children || []).map(child => {
      if (child.classList.contains('automation-schedule-column')) return 'schedule'
      if (child.classList.contains('automation-notification-column')) return 'notification'
      return 'unknown'
    })
    expect(supportOrder).toEqual(['schedule', 'notification'])
    expect(page?.querySelector('.automation-monitor-panel')).toBeNull()

    const panelClasses = [
      'automation-schedule-panel',
      'automation-notification-card',
      'automation-sequence-panel',
      'automation-recent-panel',
      'automation-editor-panel',
    ]
    panelClasses.forEach((panelClass) => {
      const panel = page?.querySelector(`.${panelClass}`)
      expect(panel?.getAttribute('data-smooth-corners')).toBe('true')
      expect(panel?.querySelector(':scope > .smooth-panel-surface')).not.toBeNull()
    })

    expect(page?.querySelectorAll('.smooth-panel-shell')).toHaveLength(panelClasses.length)
  })

  it('hydrates an enabled schedule without rebuilding the server schedule', async () => {
    mocks.loadUserConfig.mockResolvedValue({
      success: true,
      data: {
        taskFlow: taskFlowFixture,
        schedule: { enabled: true, times: ['08:00'] },
      },
    })

    await renderTasks()

    expect(container.querySelector('[aria-label="定时执行"]')?.getAttribute('aria-checked')).toBe('true')
    expect(mocks.setupSchedule).not.toHaveBeenCalled()
    expect(mocks.stopSchedule).not.toHaveBeenCalled()
  })

  it('keeps the hydrated task flow without reloading after Activity restore', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })

    await renderMode('visible')
    expect(mocks.loadUserConfig).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('理智作战')

    await renderMode('hidden')
    await renderMode('visible')

    expect(mocks.loadUserConfig).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('理智作战')
  })

  it('reloads task flow after Activity restore when a training plan was applied while hidden', async () => {
    const initialFlow = [{
      id: 'fight-1',
      name: '理智作战',
      commandId: 'fight',
      enabled: true,
      params: { stages: [{ stage: 'Annihilation', times: '', pinned: true }] },
    }]
    const updatedFlow = [{
      id: 'fight-1',
      name: '理智作战',
      commandId: 'fight',
      enabled: true,
      params: {
        stages: [
          { stage: 'Annihilation', times: '', pinned: true },
          { stage: 'PR-B-2', times: '8', smart: true, trainingOperators: ['谬因'] },
        ],
      },
    }]
    mocks.loadUserConfig
      .mockResolvedValueOnce({ success: true, data: { taskFlow: initialFlow } })
      .mockResolvedValueOnce({ success: true, data: { taskFlow: updatedFlow } })

    await renderMode('visible')
    expect(mocks.loadUserConfig).toHaveBeenCalledTimes(1)

    await renderMode('hidden')
    notifyTrainingPlanApplied(1)
    await renderMode('visible')

    expect(mocks.loadUserConfig).toHaveBeenCalledTimes(2)
    expect(container.innerHTML).toContain('PR-B-2')
  })

  it('prefers a pending local draft and never replaces it with a server copy', async () => {
    localStorage.setItem('maa-task-flow', JSON.stringify(taskFlowFixture))
    localStorage.setItem('maa-schedule', JSON.stringify({ enabled: false, times: ['14:00'] }))
    localStorage.setItem('automationConfigSyncPending', 'pending-local-draft')

    await renderTasks()

    expect(mocks.loadUserConfig).not.toHaveBeenCalled()
    expect(container.textContent).toContain('理智作战')
    expect(JSON.parse(localStorage.getItem('maa-task-flow') || '[]')).toEqual(taskFlowFixture)
  })

  it('ignores an in-flight server response once a newer local draft exists', async () => {
    const serverLoad = deferred<{ success: boolean; data: { taskFlow: typeof taskFlowFixture } }>()
    mocks.loadUserConfig.mockReturnValueOnce(serverLoad.promise)

    await renderMode('visible')
    localStorage.setItem('maa-task-flow', JSON.stringify(taskFlowFixture))
    localStorage.setItem('automationConfigSyncPending', 'newer-local-draft')
    await act(async () => serverLoad.resolve({ success: true, data: { taskFlow: [] } }))
    await flush()

    expect(JSON.parse(localStorage.getItem('maa-task-flow') || '[]')).toEqual(taskFlowFixture)

    await renderMode('hidden')
    await renderMode('visible')
    expect(container.textContent).toContain('理智作战')
  })

  it('clears an interrupted connection-test loading state after Activity restore', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
    mocks.testConnection.mockImplementation((_adbPath, _address, signal: AbortSignal) => (
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        }, { once: true })
      })
    ))

    await renderMode('visible')
    const testButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent?.includes('测试连接'))
    expect(testButton).toBeDefined()
    await user.click(testButton!)
    expect(container.textContent).toContain('正在检查')

    await renderMode('hidden')
    await renderMode('visible')

    const restoredButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent?.includes('测试连接'))
    expect(container.textContent).not.toContain('正在检查')
    expect(restoredButton?.disabled).toBe(false)
  })

  it('scrolls the selected task editor into view on narrow screens', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })

    await renderTasks()

    const selectedButton = await clickSequenceTask('理智作战')
    const editor = container.querySelector('#automation-task-editor')

    expect(selectedButton?.getAttribute('aria-controls')).toBe('automation-task-editor')
    expect(selectedButton?.getAttribute('aria-pressed')).toBe('true')
    expect(editor?.textContent).toContain('关卡计划')
    expect(mocks.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
  })

  it('keeps the editing selection distinct from the running workflow step', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: true,
        currentTaskId: 'fight-1',
        currentTask: '理智作战',
        message: '正在执行: 理智作战',
      },
    })

    await renderTasks()
    await flush()

    const selectedButton = await clickSequenceTask('自动公招')
    const runningButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.automation-sequence-select'))
      .find(button => button.textContent?.includes('理智作战'))
    const selectedItem = selectedButton?.closest('.automation-sequence-item')
    const runningItem = runningButton?.closest('.automation-sequence-item')

    expect(selectedButton?.getAttribute('aria-pressed')).toBe('true')
    expect(selectedButton?.hasAttribute('aria-current')).toBe(false)
    expect(selectedItem?.getAttribute('data-selected')).toBe('true')
    expect(selectedItem?.getAttribute('data-execution-state')).toBe('idle')
    expect(selectedItem?.classList.contains('is-current')).toBe(false)

    expect(runningButton?.getAttribute('aria-pressed')).toBe('false')
    expect(runningButton?.getAttribute('aria-current')).toBe('step')
    expect(runningItem?.getAttribute('data-selected')).toBe('false')
    expect(runningItem?.getAttribute('data-execution-state')).toBe('running')
    expect(runningItem?.classList.contains('is-selected')).toBe(false)
    expect(runningItem?.querySelector('.automation-sequence-progress')).not.toBeNull()
    expect(runningItem?.textContent).toContain('正在执行')
  })

  it('preserves editing selection when the selected task is also running', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: true,
        currentTaskId: 'startup-1',
        currentTask: '启动游戏',
        message: '正在执行: 启动游戏',
      },
    })

    await renderTasks()
    await flush()

    const runningButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.automation-sequence-select'))
      .find(button => button.textContent?.includes('启动游戏'))
    const runningItem = runningButton?.closest('.automation-sequence-item')

    expect(runningButton?.getAttribute('aria-pressed')).toBe('true')
    expect(runningButton?.getAttribute('aria-current')).toBe('step')
    expect(runningItem?.classList.contains('is-selected')).toBe(true)
    expect(runningItem?.classList.contains('is-current')).toBe(true)
    expect(runningItem?.getAttribute('data-selected')).toBe('true')
    expect(runningItem?.getAttribute('data-execution-state')).toBe('running')
    expect(runningItem?.querySelector('.automation-sequence-progress')).not.toBeNull()
    expect(runningItem?.textContent).toContain('正在执行')
  })

  it('shows server step progress and elapsed time while the flow is running', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: true,
        currentTaskId: 'fight-1',
        currentTask: '理智作战',
        currentStep: 1,
        totalSteps: 4,
        startTime: Date.now() - 65_000,
        message: '正在执行: 理智作战 (2/4)',
      },
    })

    await renderTasks()
    await flush()

    const progress = container.querySelector('.automation-flow-progress')
    expect(progress?.textContent).toContain('执行中')
    expect(progress?.textContent).toContain('第 2/4 步')
    expect(progress?.textContent).toMatch(/已用时 \d{2}:\d{2}/)
    expect(container.querySelector('.automation-flow-summary')?.textContent).toBe('2/4')
  })

  it('maps the server enabled-task step onto the visible task flow', async () => {
    const flowWithDisabledTask = taskFlowFixture.map(task => (
      task.id === 'fight-1' ? { ...task, enabled: false } : task
    ))
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: flowWithDisabledTask } })
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: true,
        currentStep: 1,
        totalSteps: 2,
        currentTask: '自动公招',
        message: '正在执行: 自动公招 (2/2)',
      },
    })

    await renderTasks()
    await flush()

    const runningButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.automation-sequence-select'))
      .find(button => button.textContent?.includes('自动公招'))
    const disabledButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.automation-sequence-select'))
      .find(button => button.textContent?.includes('理智作战'))

    expect(runningButton?.getAttribute('aria-current')).toBe('step')
    expect(disabledButton?.hasAttribute('aria-current')).toBe(false)
  })

  it('associates dynamic labels and names compact destructive controls', async () => {
    mocks.loadUserConfig.mockResolvedValue({
      success: true,
      data: {
        taskFlow: taskFlowFixture,
        schedule: { enabled: true, times: ['08:30', '12:45'] },
      },
    })

    await renderTasks()

    const clientTypeLabel = container.querySelector<HTMLLabelElement>('label[for="automation-startup-1-clientType"]')
    expect(clientTypeLabel?.textContent).toContain('客户端类型')
    expect(clientTypeLabel?.classList.contains('automation-field-label')).toBe(true)
    expect(container.querySelector('#automation-startup-1-clientType')?.tagName).toBe('SELECT')
    const accountNameLabel = container.querySelector<HTMLLabelElement>('label[for="automation-startup-1-accountName"]')
    expect(accountNameLabel?.textContent).toContain('切换账号')
    expect(accountNameLabel?.closest('.automation-param-fields')).not.toBeNull()
    expect(container.querySelector('#automation-startup-1-accountName')?.closest('[data-glass-host]')?.classList.contains('app-glass-input')).toBe(true)

    const taskDeleteButtons = container.querySelectorAll<HTMLButtonElement>('[aria-label="删除启动游戏"]')
    expect(taskDeleteButtons).toHaveLength(1)
    taskDeleteButtons.forEach(button => {
      expect(button.classList.contains('min-h-11')).toBe(true)
      expect(button.classList.contains('min-w-11')).toBe(true)
    })

    const firstTimeTrigger = container.querySelector<HTMLButtonElement>('[aria-label="编辑第 1 个执行时间，当前 08:30"]')
    expect(firstTimeTrigger).not.toBeNull()
    expect(firstTimeTrigger?.classList.contains('min-h-11')).toBe(true)
    expect(firstTimeTrigger?.textContent).toContain('08:30')
    expect(container.querySelector('[aria-label="第 1 个执行时间开启"]')).not.toBeNull()

    const deleteTimeButton = container.querySelector<HTMLButtonElement>('[aria-label="删除第 1 个时间点"]')
    expect(deleteTimeButton?.classList.contains('min-h-11')).toBe(true)
    expect(deleteTimeButton?.classList.contains('min-w-11')).toBe(true)
    const firstTimeRow = firstTimeTrigger?.closest('.automation-schedule-time-row')
    expect(firstTimeRow).not.toBeNull()
    expect(deleteTimeButton?.closest('.automation-schedule-time-row')).toBe(firstTimeRow)
    expect(container.querySelector('.automation-schedule-list-heading-actions > .automation-schedule-add')?.textContent).toContain('新增定时')
    expect(container.querySelector('[aria-label="定时执行"]')?.closest('.automation-schedule-actions')).not.toBeNull()
    expect(container.querySelector('[aria-label="定时执行"]')?.closest('.app-switch')?.classList.contains('automation-section-switch')).toBe(true)

    await user.click(firstTimeTrigger!)
    await flush()

    const pickerDialog = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(pickerDialog).not.toBeNull()
    expect(pickerDialog?.textContent).toContain('选择执行时间')
    const hourReelInput = pickerDialog?.querySelector<HTMLInputElement>('[data-reel="hour"] input')
    const minuteReelInput = pickerDialog?.querySelector<HTMLInputElement>('[data-reel="minute"] input')
    expect(hourReelInput).not.toBeNull()
    expect(minuteReelInput).not.toBeNull()

    hourReelInput!.focus()
    await user.keyboard('{ArrowUp}')
    minuteReelInput!.focus()
    await user.keyboard('15')
    await flush()

    const confirmPickerButton = Array.from(pickerDialog!.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.trim() === '确定')
    expect(confirmPickerButton).not.toBeNull()
    await user.click(confirmPickerButton!)
    await flush()

    expect(container.querySelector<HTMLButtonElement>('[aria-label="编辑第 1 个执行时间，当前 09:15"]')?.textContent).toContain('09:15')
    expect(JSON.parse(localStorage.getItem('maa-schedule') || '{}')).toMatchObject({
      enabled: true,
      times: ['09:15', '12:45'],
    })

    await user.click(deleteTimeButton!)
    await flush()

    expect(container.querySelectorAll('.automation-schedule-time-row')).toHaveLength(1)
    expect(container.querySelector<HTMLButtonElement>('[aria-label="编辑第 1 个执行时间，当前 12:45"]')?.textContent).toContain('12:45')
    expect(container.querySelector('[aria-label^="删除第 "]')).toBeNull()
    expect(JSON.parse(localStorage.getItem('maa-schedule') || '{}')).toMatchObject({
      enabled: true,
      times: ['12:45'],
    })

    await clickSequenceTask('理智作战')
    expect(container.querySelector('label[for="automation-fight-1-stages-0"]')?.textContent).toContain('关卡')
    expect(container.querySelector('#automation-fight-1-stages-0')).not.toBeNull()
    expect(container.querySelector('[aria-label="关卡 2"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="关卡 2 执行次数"]')).not.toBeNull()

    const stageLabel = container.querySelector<HTMLLabelElement>('label[for="automation-fight-1-stages-0"]')!
    const stageEditor = stageLabel.closest('.automation-stage-editor')
    const secondStageInput = container.querySelector<HTMLInputElement>('[aria-label="关卡 2"]')!
    const secondStageRow = secondStageInput.closest('.automation-stage-row')
    expect(stageEditor).not.toBeNull()
    expect(stageEditor?.querySelector('.automation-stage-list')).not.toBeNull()
    expect(stageEditor?.querySelector('.automation-stage-add')?.textContent).toContain('添加关卡')
    expect(stageEditor?.querySelector('.automation-smart-stage-entry')?.textContent).toContain('智能养成关卡')
    expect(secondStageRow).not.toBeNull()
    expect(secondStageInput.closest('.automation-stage-name-input')).not.toBeNull()

    const pinButton = container.querySelector<HTMLButtonElement>('[aria-label="置顶：关卡 1"]')
    const deleteStageButton = container.querySelector<HTMLButtonElement>('[aria-label="删除关卡 2"]')
    ;[pinButton, deleteStageButton].forEach(button => {
      expect(button?.classList.contains('min-h-11')).toBe(true)
      expect(button?.classList.contains('min-w-11')).toBe(true)
    })

    const mobileStepper = container.querySelector('[aria-label="增加关卡 1 的执行次数"]')?.parentElement
    expect(mobileStepper?.classList.contains('hidden')).toBe(true)
    expect(mobileStepper?.classList.contains('min-[900px]:flex')).toBe(true)

    await clickSequenceTask('自动公招')
    const refreshLabel = container.querySelector<HTMLLabelElement>('label[for="automation-recruit-1-refresh"]')
    expect(refreshLabel?.classList.contains('min-h-11')).toBe(true)
    expect(container.querySelector('#automation-recruit-1-refresh')).not.toBeNull()
    expect(container.querySelector('fieldset legend')?.textContent).toContain('招募星级')
  })

  it('keeps stage creation and deletion inside one grouped list', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })

    await renderTasks()
    await clickSequenceTask('理智作战')

    const stageEditor = container.querySelector('.automation-stage-editor')!
    expect(stageEditor.querySelectorAll('.automation-stage-item')).toHaveLength(2)

    await user.click(stageEditor.querySelector<HTMLButtonElement>('.automation-stage-add')!)
    await flush()

    expect(stageEditor.querySelectorAll('.automation-stage-item')).toHaveLength(3)
    expect(stageEditor.querySelector('[aria-label="关卡 3"]')).not.toBeNull()

    await user.click(stageEditor.querySelector<HTMLButtonElement>('[aria-label="删除关卡 3"]')!)
    await flush()

    expect(stageEditor.querySelectorAll('.automation-stage-item')).toHaveLength(2)
    expect(stageEditor.querySelector('[aria-label="关卡 3"]')).toBeNull()

    const undoRow = stageEditor.querySelector('[role="status"]')
    expect(undoRow?.textContent).toContain('已删除关卡')
    const undoButton = Array.from(stageEditor.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === '撤销')
    expect(undoButton).not.toBeNull()

    await user.click(undoButton!)
    await flush()

    expect(stageEditor.querySelectorAll('.automation-stage-item')).toHaveLength(3)
    expect(stageEditor.querySelector('[aria-label="关卡 3"]')).not.toBeNull()
  })

  it('adds and removes the generated smart training stages from the dedicated entry', async () => {
    mocks.loadUserConfig
      .mockResolvedValueOnce({ success: true, data: { taskFlow: taskFlowFixture } })
      .mockResolvedValueOnce({
        success: true,
        data: { queue: [{ name: '阿米娅' }] },
      })
    mocks.generateTrainingPlan.mockResolvedValue({
      success: true,
      data: {
        operators: [{ name: '阿米娅' }],
        stages: [{ stage: 'AP-5', totalTimes: 3 }],
      },
    })

    await renderTasks()
    await clickSequenceTask('理智作战')

    const addSmartStages = container.querySelector<HTMLButtonElement>('[aria-label="加入智能养成关卡"]')!
    await user.click(addSmartStages)
    await flush()

    const stageEditor = container.querySelector('.automation-stage-editor')!
    expect(stageEditor.querySelectorAll('.automation-stage-item.is-smart')).toHaveLength(1)
    expect(stageEditor.textContent).toContain('正在养成：阿米娅')
    expect(stageEditor.querySelector<HTMLInputElement>('.automation-stage-item.is-smart .automation-stage-name-input input')?.value).toBe('AP-5')
    expect(mocks.generateTrainingPlan).toHaveBeenCalledWith({ mode: 'all' })

    const removeSmartStages = stageEditor.querySelector<HTMLButtonElement>('[aria-label="移除智能养成关卡"]')!
    await user.click(removeSmartStages)
    await flush()

    expect(stageEditor.querySelectorAll('.automation-stage-item.is-smart')).toHaveLength(0)
    expect(stageEditor.querySelector('[aria-label="加入智能养成关卡"]')).not.toBeNull()
  })

  it('renders the add-task select with the available tasks', async () => {
    await renderTasks()

    const select = container.querySelector<HTMLSelectElement>('.automation-task-select-shell select')
    expect(select).not.toBeNull()
    expect(select?.getAttribute('aria-label')).toBe('添加任务')
    expect(select?.options).toHaveLength(9)
    expect(select?.textContent).toContain('启动游戏')
    expect(select?.textContent).toContain('切换主题')
    expect(select?.textContent).toContain('关闭游戏')
  })

  it('adds a task when an option is selected', async () => {
    await renderTasks()

    const select = container.querySelector<HTMLSelectElement>('.automation-task-select-shell select')!
    const before = container.querySelectorAll('.automation-sequence-item').length
    const option = Array.from(select.options).find(candidate => candidate.textContent?.includes('启动游戏'))
    expect(option).toBeDefined()

    fireEvent.change(select, { target: { value: option!.value } })
    await flush()

    expect(container.querySelectorAll('.automation-sequence-item')).toHaveLength(before + 1)
  })

  it('moves a task with a floating ghost while dragging its handle', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })

    await renderTasks()

    const rowHeight = 88
    const items = Array.from(container.querySelectorAll<HTMLElement>('.automation-sequence-item'))
    items.forEach((item, index) => {
      item.getBoundingClientRect = () => ({
        top: index * rowHeight,
        left: 0,
        right: 400,
        bottom: (index + 1) * rowHeight,
        width: 400,
        height: rowHeight,
        x: 0,
        y: index * rowHeight,
        toJSON: () => ({}),
      })
    })

    const fightItem = items.find(item => item.textContent?.includes('理智作战'))
    const handle = fightItem?.querySelector<HTMLButtonElement>('.automation-sequence-drag')
    expect(handle).toBeDefined()

    fireEvent(handle!, pointerEvent('pointerdown', { pointerId: 7, clientX: 20, clientY: 132 }))
    await flush()

    fireEvent(window, pointerEvent('pointermove', { pointerId: 7, clientX: 20, clientY: 300 }))
    await flush()

    const ghost = document.body.querySelector<HTMLElement>('.automation-drag-ghost')
    expect(ghost).not.toBeNull()
    expect(ghost?.textContent).toContain('理智作战')
    expect(ghost?.style.transform).toContain('translate3d')
    expect(document.body.classList.contains('automation-sorting')).toBe(true)

    fireEvent(window, pointerEvent('pointerup', { pointerId: 7, clientX: 20, clientY: 300 }))
    await flush()

    expect(document.body.querySelector('.automation-drag-ghost')).toBeNull()
    expect(document.body.classList.contains('automation-sorting')).toBe(false)
    expect(Array.from(container.querySelectorAll('.automation-sequence-copy strong')).map(node => node.textContent))
      .toEqual(['启动游戏', '自动公招', '理智作战'])
  })

  it('shows only the stopping state while a stop is awaiting confirmation', async () => {
    mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: true,
        currentTaskId: 'startup-1',
        currentTask: '启动游戏',
        message: '正在执行: 启动游戏',
        shouldStop: false,
      },
    })

    await renderTasks()
    await flush()

    expect(container.querySelector('.automation-task-select-shell')).toBeNull()
    expect(container.querySelector('.automation-sequence-actions.is-running')).not.toBeNull()
    expect(buttonsByText('执行中')).toHaveLength(1)
    expect(buttonsByText('终止执行')).toHaveLength(1)

    const stopConfirmation = deferred<{ success: boolean; data: { isRunning: boolean } }>()
    mocks.stopTask.mockImplementation(async () => {
      mocks.getScheduleExecutionStatus.mockReturnValue(stopConfirmation.promise)
      return { success: true, data: { task: { success: true }, scheduleStopped: true } }
    })

    const stopButton = buttonsByText('终止执行')[0]
    expect(stopButton).toBeDefined()
    await user.click(stopButton!)
    await flush()

    const stoppingButton = buttonsByText('正在终止')[0]
    expect(stoppingButton).toBeDefined()
    expect(stoppingButton?.disabled).toBe(true)
    expect(buttonsByText('执行中')).toHaveLength(0)

    await act(async () => stopConfirmation.resolve({
      success: true,
      data: { isRunning: false },
    }))
    await flush()
    await flush()

    expect(buttonsByText('正在终止')).toHaveLength(0)
    expect(buttonsByText('立即执行')[0]?.disabled).toBe(false)
    expect(container.querySelector('.automation-task-select-shell')).not.toBeNull()
  })

  it('does not let a stale stop confirmation outlive the stopped run', async () => {
    vi.useFakeTimers()
    try {
      mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
      mocks.stopTask.mockResolvedValue({
        success: true,
        data: { task: { success: true }, scheduleStopped: true },
      })
      mocks.executeScheduleNow.mockReturnValue(new Promise(() => undefined))

      let phase: 'running' | 'idle' = 'running'
      let stopClicked = false
      let firstStatusPromise: Promise<unknown> | null = null
      let resolveFirstStatus: ((value: unknown) => void) | null = null

      mocks.getScheduleExecutionStatus.mockImplementation((signal?: AbortSignal) => {
        if (stopClicked && firstStatusPromise === null) {
          firstStatusPromise = new Promise((resolve, reject) => {
            resolveFirstStatus = resolve
            signal?.addEventListener('abort', () => {
              const error = new Error('aborted')
              error.name = 'AbortError'
              reject(error)
            }, { once: true })
          })
          return firstStatusPromise
        }
        return Promise.resolve({
          success: true,
          data: {
            isRunning: phase === 'running',
            message: phase === 'running' ? '正在执行: 启动游戏' : '',
          },
        })
      })

      await renderTasks()
      await flush()

      const stopButton = buttonsByText('终止执行')[0]
      expect(stopButton).toBeDefined()
      stopClicked = true
      fireEvent.click(stopButton!)
      await flush()
      expect(buttonsByText('正在终止')).toHaveLength(1)

      phase = 'idle'
      await act(async () => vi.advanceTimersByTimeAsync(1_000))
      await flush()
      await flush()
      expect(buttonsByText('正在终止')).toHaveLength(0)

      phase = 'running'
      const runButton = buttonsByText('立即执行')[0]
      expect(runButton?.disabled).toBe(false)
      fireEvent.click(runButton!)
      await flush()

      // Simulate the pre-fix status endpoint resolving the stale wait with the new run.
      await act(async () => {
        resolveFirstStatus?.({ success: true, data: { isRunning: true, message: '正在执行: 启动游戏' } })
        await Promise.resolve()
      })
      await act(async () => vi.advanceTimersByTimeAsync(15_000))
      await flush()

      expect(mocks.executeScheduleNow).toHaveBeenCalledTimes(1)
      expect(mocks.setMessage).not.toHaveBeenCalledWith(
        '终止失败: 终止请求已发送，但尚未确认任务停止',
        'error',
      )

      const nextStopButton = buttonsByText('终止执行')[0]
      expect(nextStopButton?.disabled).toBe(false)
      fireEvent.click(nextStopButton!)
      await flush()
      expect(mocks.stopTask).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('allows the stop request to be retried when idle confirmation times out', async () => {
    vi.useFakeTimers()
    try {
      mocks.loadUserConfig.mockResolvedValue({ success: true, data: { taskFlow: taskFlowFixture } })
      mocks.getScheduleExecutionStatus.mockResolvedValue({
        success: true,
        data: {
          isRunning: true,
          currentTaskId: 'startup-1',
          currentTask: '启动游戏',
          message: '正在执行: 启动游戏',
          shouldStop: false,
        },
      })

      await renderTasks()
      await flush()

      mocks.getScheduleExecutionStatus.mockResolvedValue({
        success: true,
        data: {
          isRunning: true,
          currentTaskId: 'startup-1',
          currentTask: '启动游戏',
          message: '正在终止任务流程',
          shouldStop: true,
        },
      })

      const stopButton = buttonsByText('终止执行')[0]
      expect(stopButton).toBeDefined()
      fireEvent.click(stopButton!)
      await flush()
      expect(buttonsByText('正在终止')).toHaveLength(1)

      await act(async () => vi.advanceTimersByTimeAsync(15_000))
      await flush()

      expect(mocks.stopTask).toHaveBeenCalledTimes(2)
      expect(buttonsByText('正在终止')).toHaveLength(1)
      expect(buttonsByText('终止执行')).toHaveLength(0)

      await act(async () => vi.advanceTimersByTimeAsync(15_000))
      await flush()

      expect(mocks.setMessage).toHaveBeenCalledWith(
        '终止失败: 终止请求已发送，但尚未确认任务停止',
        'error',
      )
      expect(buttonsByText('终止执行')[0]?.disabled).toBe(false)

      fireEvent.click(buttonsByText('终止执行')[0]!)
      await flush()
      expect(mocks.stopTask).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens a RoundedDrawer with GlassDateReel on mobile and prevents duplicate schedule times', async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639px)' || query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    mocks.loadUserConfig.mockResolvedValue({
      success: true,
      data: {
        taskFlow: taskFlowFixture,
        schedule: { enabled: true, times: ['08:30', '09:30'] },
      },
    })

    await renderTasks()

    const firstTimeTrigger = container.querySelector<HTMLButtonElement>('[aria-label="编辑第 1 个执行时间，当前 08:30"]')
    expect(firstTimeTrigger).not.toBeNull()
    await user.click(firstTimeTrigger!)
    await flush()

    const drawer = document.querySelector<HTMLElement>('.rd-drawer[role="dialog"]')
    expect(drawer).not.toBeNull()
    expect(drawer?.querySelector('[data-base-ui-swipe-ignore]')).not.toBeNull()

    const hourReelInput = drawer?.querySelector<HTMLInputElement>('[data-reel="hour"] input')
    expect(hourReelInput).not.toBeNull()
    hourReelInput!.focus()
    await user.keyboard('{ArrowUp}')
    await flush()

    expect(drawer?.querySelector('[role="alert"]')?.textContent).toContain('该执行时间已经存在')
    const confirmButton = Array.from(drawer!.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.trim() === '确定')
    expect(confirmButton?.disabled).toBe(true)

    const cancelButton = Array.from(drawer!.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.trim() === '取消')
    await user.click(cancelButton!)
    await flush()

    const addButton = container.querySelector<HTMLButtonElement>('.automation-schedule-add')
    expect(addButton).not.toBeNull()
    await user.click(addButton!)
    await flush()

    expect(container.querySelectorAll('.automation-schedule-time-row')).toHaveLength(2)
    const addDrawer = document.querySelector<HTMLElement>('.rd-drawer[role="dialog"]')
    expect(addDrawer).not.toBeNull()
    expect(addDrawer?.textContent).toContain('新增定时')

    const addMinuteInput = addDrawer?.querySelector<HTMLInputElement>('[data-reel="minute"] input')
    expect(addMinuteInput).not.toBeNull()
    addMinuteInput!.focus()
    await user.keyboard('45')
    await flush()

    const submitAddButton = Array.from(addDrawer!.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => btn.textContent?.trim() === '添加')
    expect(submitAddButton?.disabled).toBe(false)
    await user.click(submitAddButton!)
    await flush()

    expect(container.querySelectorAll('.automation-schedule-time-row')).toHaveLength(3)
    expect(container.querySelector<HTMLButtonElement>('[aria-label="编辑第 3 个执行时间，当前 12:45"]')?.textContent).toContain('12:45')
    expect(JSON.parse(localStorage.getItem('maa-schedule') || '{}')).toMatchObject({
      enabled: true,
      times: ['08:30', '09:30', '12:45'],
    })
  })

  it('renders a compact recent execution summary card and opens full details in a modal', async () => {
    const user = userEvent.setup()
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: false,
        hasLastResult: true,
        lastResultRevision: 3,
        lastResult: {
          successCount: 7,
          failedCount: 0,
          skippedCount: 0,
          durationMs: 1908000,
          summaries: [{ task: '理智作战', stage: '1-7', times: '5', duration: '3 分', drops: '固源岩 × 6' }],
          actions: [{ action: 'fight', task: '理智作战', status: 'success', message: '完成 1-7 作战 5 次' }],
          reports: [],
          errors: [],
          warnings: [],
        },
      },
    })

    await renderTasks()

    const trigger = container.querySelector<HTMLButtonElement>('.automation-recent-panel .automation-recent-compact')
    expect(trigger).not.toBeNull()
    expect(trigger?.textContent).toContain('最近执行')
    expect(trigger?.textContent).toContain('成功 7')
    expect(trigger?.textContent).toContain('详情')
    // Inline details must not bloat the compact card, and the modal stays closed until clicked.
    expect(container.querySelector('.automation-recent-panel .automation-recent-stage-row')).toBeNull()
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    await user.click(trigger!)
    await flush()

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('最近执行详情')
    expect(dialog?.textContent).toContain('固源岩 × 6')
    expect(dialog?.textContent).toContain('完成 1-7 作战 5 次')
  })

  it('shows live partial execution progress while a task flow is still running', async () => {
    const user = userEvent.setup()
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: true,
        currentStep: 2,
        totalSteps: 7,
        currentTask: '理智作战',
        currentTaskId: 'fight-1',
        startTime: Date.now() - 120_000,
        hasLastResult: false,
        lastResultRevision: 0,
        hasLiveResult: true,
        liveResultRevision: 2,
        liveResult: {
          successCount: 2,
          failedCount: 0,
          skippedCount: 0,
          durationMs: 120_000,
          summaries: [{ task: '理智作战', stage: '1-7', times: '6', duration: '2 分', drops: '固源岩 × 7' }],
          actions: [{ action: 'fight', task: '理智作战', status: 'success', message: '完成 1-7 作战 6 次' }],
          reports: [],
          errors: [],
          warnings: [],
        },
      },
    })

    await renderTasks()

    const trigger = container.querySelector<HTMLButtonElement>('.automation-recent-panel .automation-recent-compact')
    expect(trigger).not.toBeNull()
    expect(trigger?.classList.contains('is-running')).toBe(true)
    expect(trigger?.textContent).toContain('本次执行')
    expect(trigger?.textContent).toContain('正在执行 · 理智作战')
    expect(trigger?.textContent).not.toContain('流程执行完成')
    expect(trigger?.textContent).toMatch(/已完 2\/7\s项/)
    expect(trigger?.textContent).toContain('成功 2')
    expect(container.querySelector('.automation-recent-empty')).toBeNull()
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    await user.click(trigger!)
    await flush()

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('本次执行详情')
    expect(dialog?.textContent).toContain('固源岩 × 7')
  })

  it('renders stopped flows with warning tone instead of completed', async () => {
    mocks.getScheduleExecutionStatus.mockResolvedValue({
      success: true,
      data: {
        isRunning: false,
        hasLastResult: true,
        lastResultRevision: 4,
        lastResult: {
          successCount: 1,
          failedCount: 0,
          skippedCount: 0,
          durationMs: 41_000,
          summaries: [],
          actions: [{ action: 'startup', task: '启动游戏', status: 'success', message: '游戏已启动' }],
          taskResults: [
            { id: 'startup-1', name: '启动游戏', state: 'success' },
            { id: 'fight-1', name: '理智作战', state: 'stopped' },
          ],
          reports: [],
          errors: [],
          warnings: [],
        },
      },
    })

    await renderTasks()

    const trigger = container.querySelector<HTMLButtonElement>('.automation-recent-panel .automation-recent-compact')
    expect(trigger).not.toBeNull()
    expect(trigger?.classList.contains('is-warning')).toBe(true)
    expect(trigger?.textContent).toContain('流程已终止')
    expect(trigger?.textContent).not.toContain('流程执行完成')
  })
})
