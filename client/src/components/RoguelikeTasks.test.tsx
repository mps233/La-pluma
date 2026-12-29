// @vitest-environment jsdom

import { Activity, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RoguelikeTasks from './RoguelikeTasks'
import { installMobileMatchMedia, swipe } from '../test/swipe'

afterEach(cleanup)

const mocks = vi.hoisted(() => ({
  getTaskStatus: vi.fn(),
  loadUserConfig: vi.fn(),
  saveUserConfig: vi.fn(),
  stopTask: vi.fn(),
  executeCommand: vi.fn(),
  setMessage: vi.fn(),
  setActive: vi.fn(),
}))

vi.mock('framer-motion', async () => {
  const React = await import('react')
  type MotionTestProps = Record<string, unknown> & { children?: ReactNode }
  const motionComponent = (tag: 'button' | 'div' | 'span' | 'section' | 'aside' | 'nav' | 'header' | 'footer') => React.forwardRef<HTMLElement, MotionTestProps>(
    ({ children, initial: _initial, animate: _animate, exit: _exit, transition: _transition, whileHover: _whileHover, whileTap: _whileTap, ...props }, ref) =>
      React.createElement(tag, { ...props, ref }, children as ReactNode),
  )
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    LayoutGroup: ({ children }: { children: ReactNode }) => children,
    MotionConfig: ({ children }: { children: ReactNode }) => children,
    motion: {
      button: motionComponent('button'),
      div: motionComponent('div'),
      span: motionComponent('span'),
      section: motionComponent('section'),
      aside: motionComponent('aside'),
      nav: motionComponent('nav'),
      header: motionComponent('header'),
      footer: motionComponent('footer'),
    },
    useReducedMotion: () => true,
  }
})

vi.mock('../services/api', () => ({
  maaApi: {
    getTaskStatus: mocks.getTaskStatus,
    loadUserConfig: mocks.loadUserConfig,
    saveUserConfig: mocks.saveUserConfig,
    stopTask: mocks.stopTask,
    executeCommand: mocks.executeCommand,
    getErrorMessage: (result: { message?: string; error?: string }) => result.message || result.error || '未知错误',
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
vi.mock('./ScreenMonitor', () => ({ default: () => <div data-testid="screen-monitor" /> }))

let container: HTMLElement

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(resolvePromise => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

const renderView = () => {
  const view = render(<RoguelikeTasks />)
  container = view.container
  return view
}

const visibleText = (element: HTMLElement) => {
  // GlassSwap repeats the label: aria-hidden letter spans plus an sr-only
  // full label. Drop the letter spans and compare the accessible copy.
  const clone = element.cloneNode(true) as HTMLElement
  clone.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove())
  return clone.textContent?.trim() ?? ''
}

const buttonByText = (text: string) => {
  const find = (root: ParentNode) => Array.from(root.querySelectorAll('button'))
    .find(button => visibleText(button) === text) as HTMLButtonElement | undefined
  // Mode slides stay mounted so the incoming card can follow the finger; only
  // the visible slide is interactive.
  const activeSlide = document.querySelector<HTMLElement>('.swipe-mode-slide:not([aria-hidden="true"])')
  return (activeSlide ? find(activeSlide) : undefined) ?? find(document)
}

const runningStatus = () => ({
  success: true,
  data: { isRunning: true, taskType: 'roguelike', taskName: '集成战略', startTime: Date.now() },
})

const user = () => userEvent.setup({ delay: null })

describe('RoguelikeTasks execution recovery', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    localStorage.clear()
    mocks.getTaskStatus.mockReset().mockResolvedValue({ success: true, data: { isRunning: false } })
    mocks.loadUserConfig.mockReset().mockResolvedValue({ success: false })
    mocks.saveUserConfig.mockReset().mockResolvedValue({ success: true })
    mocks.stopTask.mockReset().mockResolvedValue({ success: true, data: { task: { success: true } } })
    mocks.executeCommand.mockReset()
    mocks.setMessage.mockReset()
    mocks.setActive.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('uses the shared iOS workspace surfaces without an embedded device preview', async () => {
    renderView()
    await flush()

    const page = container.querySelector('.roguelike-page')
    expect(page?.classList.contains('ios-workspace-page')).toBe(true)
    expect(page?.querySelector('.app-page-header')?.classList.contains('is-mobile-inline')).toBe(true)
    expect(page?.querySelector('.app-page-header-icon')).toBeNull()

    const modeShell = page?.querySelector('.roguelike-mode-shell')
    expect(modeShell?.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('肉鸽模式')

    const panels = page?.querySelectorAll('.roguelike-theme-panel, .roguelike-settings-panel')
    expect(panels).toHaveLength(4)
    panels?.forEach(panel => {
      expect(panel.getAttribute('data-smooth-corners')).toBe('true')
      expect(panel.querySelector(':scope > .smooth-panel-surface')).not.toBeNull()
    })

    expect(page?.querySelector('.roguelike-monitor-panel')).toBeNull()
    expect(page?.querySelector('[data-testid="screen-monitor"]')).toBeNull()

    expect(modeShell?.querySelector('[role="radiogroup"]')).not.toBeNull()
    const selectedModes = page?.querySelectorAll('.roguelike-mode-shell [role="radio"][aria-checked="true"]')
    expect(selectedModes).toHaveLength(1)

    const toggleTextLabel = page?.querySelector<HTMLLabelElement>('.roguelike-toggle-label')
    expect(toggleTextLabel?.htmlFor).toBeTruthy()
    expect(page?.querySelector(`#${toggleTextLabel?.htmlFor}`)?.getAttribute('role')).toBe('switch')
    const switches = page?.querySelectorAll('.roguelike-toggle-row .app-switch') ?? []
    expect(switches.length).toBeGreaterThan(2)
    switches.forEach(switchControl => {
      expect(switchControl.classList.contains('min-h-11')).toBe(false)
    })

    const modeButtons = Array.from(
      page?.querySelectorAll<HTMLButtonElement>('.roguelike-mode-shell [role="radio"]') ?? [],
    )
    expect(modeButtons.map(button => button.tabIndex)).toEqual([0, -1])
    modeButtons[0]?.focus()
    fireEvent.keyDown(modeButtons[0]!, { key: 'ArrowRight' })
    expect(modeButtons[1]?.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(modeButtons[1])

    const arrowDownEvent = fireEvent.keyDown(modeButtons[1]!, { key: 'ArrowDown' })
    // All arrow keys move the control; on the last option Down wraps to the first.
    expect(arrowDownEvent).toBe(false)
    expect(modeButtons[0]?.getAttribute('aria-checked')).toBe('true')
  })

  it('keeps mode selection and its configuration panel in sync', async () => {
    renderView()
    await flush()

    const reclamationMode = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.roguelike-mode-shell [role="radio"]'),
    ).find(button => button.textContent?.includes('生息演算'))
    expect(reclamationMode).toBeDefined()
    // The Liquid Glass radiogroup commits on click and keeps its own pointer
    // gesture, so dispatch the click alone.
    fireEvent.click(reclamationMode!)

    expect(reclamationMode?.getAttribute('aria-checked')).toBe('true')
    expect(container.querySelectorAll('.roguelike-mode-shell [role="radio"][aria-checked="true"]')).toHaveLength(1)
    expect(container.querySelector('input[name="maa-reclamation-theme"]')).not.toBeNull()
    expect(Array.from(container.querySelectorAll('.roguelike-theme-option'))
      .some(option => option.textContent?.includes('沙洲遗闻'))).toBe(true)
  })

  it('switches the roguelike mode with a horizontal swipe', async () => {
    installMobileMatchMedia()
    renderView()
    await flush()

    const modeButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.roguelike-mode-shell [role="radio"]'),
    )
    expect(modeButtons[0]?.getAttribute('aria-checked')).toBe('true')

    await swipe(container.querySelector<HTMLElement>('.roguelike-page')!, 240, 200, 120, 204)
    await flush()

    expect(modeButtons[1]?.getAttribute('aria-checked')).toBe('true')
    expect(container.querySelector('.swipe-mode-slide:not([aria-hidden="true"]) input[name="maa-reclamation-theme"]')).not.toBeNull()
  })

  it('keeps an unsynced local draft across remounts and retries the save', async () => {
    vi.useFakeTimers()
    mocks.saveUserConfig.mockRejectedValueOnce(new Error('网络连接中断'))
    const view = renderView()
    await flush()

    const themeInput = container.querySelector<HTMLInputElement>('input[name="maa-roguelike-theme"]')
    fireEvent.change(themeInput!, { target: { value: 'Phantom' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await flush()

    expect(localStorage.getItem('roguelikeConfigSyncPending')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('roguelikeTaskInputs') || '{}')).toMatchObject({ roguelike: 'Phantom' })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('网络连接中断')

    view.unmount()
    mocks.loadUserConfig.mockClear()
    const remounted = render(<RoguelikeTasks />)
    container = remounted.container
    await flush()

    expect(mocks.loadUserConfig).not.toHaveBeenCalled()
    expect(container.querySelector<HTMLInputElement>('input[name="maa-roguelike-theme"]')?.value).toBe('Phantom')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('尚未同步到服务器')

    // userEvent awaits timer-backed work that fake timers never advance here.
    fireEvent.click(buttonByText('重新同步')!)
    await flush()

    expect(mocks.saveUserConfig).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem('roguelikeConfigSyncPending')).toBeNull()
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(mocks.setMessage).toHaveBeenCalledWith('肉鸽配置已同步', 'success')
  })

  it('serializes saves so the latest draft reaches the server last', async () => {
    vi.useFakeTimers()
    const olderSave = deferred<{ success: boolean }>()
    const newerSave = deferred<{ success: boolean }>()
    mocks.saveUserConfig
      .mockReturnValueOnce(olderSave.promise)
      .mockReturnValueOnce(newerSave.promise)
    renderView()
    await flush()

    const themeInput = container.querySelector<HTMLInputElement>('input[name="maa-roguelike-theme"]')!
    const setTheme = async (value: string) => {
      fireEvent.change(themeInput, { target: { value } })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300)
      })
    }
    await setTheme('Phantom')
    await setTheme('Sami')

    expect(mocks.saveUserConfig).toHaveBeenCalledOnce()
    await act(async () => olderSave.resolve({ success: true }))
    await flush()
    expect(mocks.saveUserConfig).toHaveBeenCalledTimes(2)
    expect(mocks.saveUserConfig.mock.calls[1]?.[1]).toMatchObject({
      taskInputs: { roguelike: 'Sami' },
    })

    await act(async () => newerSave.resolve({ success: true }))
    await flush()
    expect(localStorage.getItem('roguelikeConfigSyncPending')).toBeNull()
  })

  it('keeps the hydrated draft and skips config reload after Activity restore', async () => {
    vi.useFakeTimers()
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: { taskInputs: { roguelike: 'Phantom' }, advancedParams: {} },
    })
    const view = render(
      <Activity mode="visible">
        <RoguelikeTasks />
      </Activity>,
    )
    container = view.container
    await flush()

    const themeInput = container.querySelector<HTMLInputElement>('input[name="maa-roguelike-theme"]')!
    fireEvent.change(themeInput, { target: { value: 'Sami' } })
    const renderMode = async (mode: 'visible' | 'hidden') => {
      view.rerender(
        <Activity mode={mode}>
          <RoguelikeTasks />
        </Activity>,
      )
      await flush()
    }
    await renderMode('hidden')
    await renderMode('visible')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await flush()

    expect(mocks.loadUserConfig).toHaveBeenCalledOnce()
    expect(container.querySelector<HTMLInputElement>('input[name="maa-roguelike-theme"]')?.value).toBe('Sami')
    expect(mocks.saveUserConfig).toHaveBeenCalledOnce()

    await renderMode('hidden')
    await renderMode('visible')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await flush()
    expect(mocks.saveUserConfig).toHaveBeenCalledOnce()
  })

  it('keeps global activity true while a combat task is running', async () => {
    mocks.getTaskStatus.mockResolvedValueOnce({
      success: true,
      data: { isRunning: true, taskType: 'combat', taskName: '自动战斗', startTime: Date.now() },
    })
    renderView()
    await flush()

    expect(mocks.setActive).toHaveBeenCalledWith(true)
    expect(mocks.setActive).not.toHaveBeenCalledWith(false)
    expect(buttonByText('立即执行')).toBeDefined()
  })

  it('associates form controls with labels and exposes 44px touch targets', async () => {
    renderView()
    await flush()

    const controls = Array.from(container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))
      // Segmented controls and switches render hidden form mirrors; they are
      // not page form controls and carry no app label.
      .filter(control => control.getAttribute('aria-hidden') !== 'true')
      .filter(control => !control.closest('[role="radiogroup"], [role="switch"]'))
    expect(controls.length).toBeGreaterThan(0)
    controls.forEach(control => {
      expect(control.id).not.toBe('')
      const label = Array.from(container.querySelectorAll<HTMLLabelElement>('label'))
        .find(candidate => candidate.htmlFor === control.id || candidate.contains(control))
      expect(label).toBeDefined()
      if (control instanceof HTMLInputElement && control.type === 'checkbox') {
        expect(label?.classList.contains('min-h-11')).toBe(true)
      } else if (control instanceof HTMLInputElement) {
        expect(control.closest('[data-glass-host]')?.classList.contains('app-glass-input')).toBe(true)
      } else {
        expect(control.classList.contains('app-native-control')).toBe(true)
      }
    })
    container.querySelectorAll('.roguelike-theme-option').forEach(control => {
      expect(control.classList.contains('min-h-11')).toBe(true)
    })
  })

  it('continues polling after temporary failures and observes eventual completion', async () => {
    vi.useFakeTimers()
    mocks.getTaskStatus
      .mockResolvedValueOnce(runningStatus())
      .mockRejectedValueOnce(new Error('temporary 1'))
      .mockRejectedValueOnce(new Error('temporary 2'))
      .mockRejectedValueOnce(new Error('temporary 3'))
      .mockResolvedValueOnce({ success: true, data: { isRunning: false } })

    renderView()
    await flush()
    expect(buttonByText('终止执行')).toBeDefined()

    for (let index = 0; index < 3; index += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
    }
    expect(mocks.setMessage).toHaveBeenCalledWith(
      '暂时无法确认肉鸽任务状态，将继续重试；需要时可手动终止',
      'warning',
    )
    expect(buttonByText('终止执行')).toBeDefined()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(mocks.getTaskStatus).toHaveBeenCalledTimes(5)
    expect(mocks.setMessage).toHaveBeenCalledWith('任务已完成')
    expect(buttonByText('立即执行')).toBeDefined()
  })

  it('sends one stop request while the first request is pending', async () => {
    const stopRequest = deferred<{ success: boolean; data: { task: { success: boolean } } }>()
    mocks.getTaskStatus.mockResolvedValueOnce(runningStatus())
    mocks.stopTask.mockReturnValueOnce(stopRequest.promise)

    renderView()
    await flush()

    const stopButton = buttonByText('终止执行')
    expect(stopButton).toBeDefined()
    await user().click(stopButton!)
    fireEvent.click(stopButton!)

    expect(mocks.stopTask).toHaveBeenCalledOnce()
    expect(buttonByText('正在终止')?.disabled).toBe(true)

    await act(async () => stopRequest.resolve({ success: true, data: { task: { success: true } } }))
    expect(mocks.setMessage).toHaveBeenCalledWith('肉鸽任务已终止', 'warning')
  })

  it('maps collectible_mode_start_list for roguelike mode 4', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: {
        taskInputs: { roguelike: 'Sami' },
        advancedParams: {
          roguelike: {
            mode: '4',
            collectibleModeStartList: { hot_water: true, hope: true },
          },
        },
      },
    })
    renderView()
    await flush()
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        type: 'Roguelike',
        params: expect.objectContaining({
          theme: 'Sami',
          mode: 4,
          collectible_mode_start_list: expect.objectContaining({
            hot_water: true,
            hope: true,
            shield: false,
            ticket: false,
          }),
        }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
  })

  it('defaults find_playTime_target for JieGarden mode 20001', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: { taskInputs: { roguelike: 'JieGarden' }, advancedParams: { roguelike: { mode: '20001' } } },
    })
    renderView()
    await flush()
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        params: expect.objectContaining({ mode: 20001, find_playTime_target: 1 }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
  })

  it('maps a separate preparation-run operator list for mode 30003', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: {
        taskInputs: { roguelike: 'BlackFlow' },
        advancedParams: {
          roguelike: {
            mode: '30003',
            coreCharList: [{ name: '维什戴尔', use_support: false }],
            collectibleModeCoreCharList: [{ name: '斑点', use_support: true }],
          },
        },
      },
    })
    renderView()
    await flush()
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        params: expect.objectContaining({
          core_char_list: [{ name: '维什戴尔', use_support: false }],
          collectible_mode_core_char_list: [{ name: '斑点', use_support: true }],
        }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
  })

  it('sends an empty blackflow_start_animals array for mode 30003', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: { taskInputs: { roguelike: 'BlackFlow' }, advancedParams: { roguelike: { mode: '30003' } } },
    })
    renderView()
    await flush()
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        params: expect.objectContaining({ mode: 30003, blackflow_start_animals: [] }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
  })

  it('builds a BlackFlow mode 30003 dynamic task with core operators and start rewards', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: {
        taskInputs: { roguelike: 'BlackFlow' },
        advancedParams: {
          roguelike: {
            mode: '30003',
            blackflowStartAnimals: 'swaddled_cat,swaddled_dog',
            blackflowStartRewards: 5,
            blackflowStartUtopia: false,
            coreCharList: [{ name: '维什戴尔', use_support: true }],
          },
        },
      },
    })
    renderView()
    await flush()
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        type: 'Roguelike',
        params: expect.objectContaining({
          theme: 'BlackFlow',
          mode: 30003,
          blackflow_start_animals: ['swaddled_cat', 'swaddled_dog'],
          blackflow_start_rewards: 5,
          core_char_list: [{ name: '维什戴尔', use_support: true }],
        }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
  })

  it('builds a RelaunchAnchor reclamation dynamic task', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: {
        taskInputs: { reclamation: 'RelaunchAnchor' },
        advancedParams: { reclamation: { mode: '48' } },
      },
    })
    renderView()
    await flush()

    const reclamationMode = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.roguelike-mode-shell [role="radio"]'),
    ).find(button => button.textContent?.includes('生息演算'))
    fireEvent.click(reclamationMode!)
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['reclamation'],
      expect.objectContaining({
        type: 'Reclamation',
        params: expect.objectContaining({
          theme: 'RelaunchAnchor',
          mode: 48,
          increment_mode: 0,
        }),
      }),
      null,
      '生息演算',
      'roguelike',
      true,
    )
  })

  it('keeps the task running until a wait-for-completion request settles', async () => {
    const execution = deferred<{ success: boolean }>()
    mocks.executeCommand.mockReturnValueOnce(execution.promise)
    renderView()
    await flush()

    const themeInput = container.querySelector<HTMLInputElement>('input[placeholder="输入主题代号"]')
    fireEvent.change(themeInput!, { target: { value: 'Phantom' } })
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        name: '集成战略',
        type: 'Roguelike',
        params: expect.objectContaining({ theme: 'Phantom', mode: 0 }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
    expect(buttonByText('终止执行')).toBeDefined()

    await act(async () => execution.resolve({ success: true }))
    expect(buttonByText('立即执行')).toBeDefined()
  })

  it('keeps the stopping state until backend status confirms the task is idle', async () => {
    const stopRequest = deferred<{ success: boolean; data: { task: { success: boolean } } }>()
    const idleStatus = deferred<{ success: boolean; data: { isRunning: boolean } }>()
    mocks.getTaskStatus
      .mockResolvedValueOnce(runningStatus())
      .mockReturnValueOnce(idleStatus.promise)
    mocks.stopTask.mockReturnValueOnce(stopRequest.promise)

    renderView()
    await flush()
    await user().click(buttonByText('终止执行')!)
    await act(async () => stopRequest.resolve({ success: true, data: { task: { success: true } } }))
    await flush()

    expect(buttonByText('正在终止')?.disabled).toBe(true)
    expect(mocks.setMessage).not.toHaveBeenCalledWith('肉鸽任务已终止', 'warning')

    await act(async () => idleStatus.resolve({ success: true, data: { isRunning: false } }))
    await flush()
    expect(mocks.setMessage).toHaveBeenCalledWith('肉鸽任务已终止', 'warning')
  })

  it('allows the stop request to be retried when idle confirmation times out', async () => {
    vi.useFakeTimers()
    mocks.getTaskStatus
      .mockResolvedValueOnce(runningStatus())
      .mockResolvedValue({ success: true, data: { isRunning: true } })

    renderView()
    await flush()
    // userEvent's async wrapper does not settle while fake timers are frozen.
    fireEvent.click(buttonByText('终止执行')!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(mocks.setMessage).toHaveBeenCalledWith(
      '终止失败: 终止请求已发送，但尚未确认任务停止',
      'error',
    )
    expect(buttonByText('终止执行')?.disabled).toBe(false)

    fireEvent.click(buttonByText('终止执行')!)
    expect(mocks.stopTask).toHaveBeenCalledTimes(2)
  })

  it('renders live BlackFlow progress while running and allows dismissing completed settlement', async () => {
    mocks.getTaskStatus.mockResolvedValueOnce({
      success: true,
      data: {
        isRunning: true,
        taskType: 'roguelike',
        taskName: '集成战略',
        startTime: Date.now(),
        roguelikeProgress: {
          status: 'running',
          theme: 'BlackFlow',
          floor: 2,
          currentNode: '不期而遇',
          strategy: 'baby_animal',
          actionPoints: 4,
          investmentCount: 5,
          investmentTotal: 200,
          lastEvent: '襁褓培育室',
          lastOption: '抱走襁褓猫',
          milestones: ['swaddled_cat:reached'],
        },
      },
    })

    const view = renderView()
    await flush()

    const modeArea = container.querySelector('.roguelike-mode-area')
    const inlineBar = modeArea?.querySelector('.roguelike-progress-inline')
    expect(inlineBar).not.toBeNull()
    const trigger = inlineBar?.querySelector<HTMLButtonElement>('.roguelike-progress-trigger')
    expect(trigger?.getAttribute('aria-label')).toContain('运行中')
    expect(inlineBar?.textContent).toContain('黑流树海')
    expect(inlineBar?.textContent).toContain('2F')
    expect(inlineBar?.textContent).toContain('不期而遇')
    expect(inlineBar?.textContent).not.toContain('swaddled_cat:reached')
    expect(inlineBar?.querySelector('button[aria-label="收起肉鸽进度"]')).toBeNull()

    // Clicking the inline capsule opens the floating detail popover without adding layout height.
    expect(trigger).not.toBeNull()
    fireEvent.click(trigger!)
    const popover = inlineBar?.querySelector('.roguelike-progress-popover')
    expect(popover?.textContent).toContain('肉鸽实时进度')
    expect(popover?.textContent).toContain('培育襁褓动物')
    expect(popover?.textContent).toContain('襁褓培育室')
    expect(popover?.textContent).toContain('抱走襁褓猫')

    view.unmount()
    mocks.getTaskStatus.mockResolvedValueOnce({
      success: true,
      data: {
        isRunning: false,
        roguelikeProgress: {
          status: 'completed',
          theme: 'Sarkaz',
          floor: 5,
          runsCompleted: 1,
          settlement: { gamePass: true, score: 1850, combat: 11, collection: 18 },
        },
      },
    })

    renderView()
    await flush()

    const settledBar = container.querySelector('.roguelike-mode-area .roguelike-progress-inline')
    const settledTrigger = settledBar?.querySelector<HTMLButtonElement>('.roguelike-progress-trigger')
    expect(settledTrigger?.getAttribute('aria-label')).toContain('已完成')
    expect(settledBar?.textContent).toContain('萨卡兹')
    expect(settledBar?.textContent).toContain('5F')
    expect(settledBar?.textContent).toContain('1850')

    const dismissButton = settledBar?.querySelector<HTMLButtonElement>('button[aria-label="收起肉鸽进度"]')
    expect(dismissButton).not.toBeNull()
    fireEvent.click(dismissButton!)
    expect(container.querySelector('.roguelike-progress-inline')).toBeNull()
  })

  it('shows stopped roguelike progress as interrupted rather than completed', async () => {
    mocks.getTaskStatus.mockResolvedValueOnce({
      success: true,
      data: {
        isRunning: false,
        roguelikeProgress: {
          status: 'stopped',
          theme: 'Phantom',
          floor: 1,
        },
      },
    })

    renderView()
    await flush()

    const inlineBar = container.querySelector('.roguelike-mode-area .roguelike-progress-inline')
    const trigger = inlineBar?.querySelector<HTMLButtonElement>('.roguelike-progress-trigger')
    expect(trigger?.getAttribute('aria-label')).toContain('已中断')
    expect(trigger?.getAttribute('aria-label')).not.toContain('已完成')
  })

  it('reconciles incompatible mode/squad on theme switch and reports validation errors without network prefix', async () => {
    mocks.executeCommand.mockResolvedValueOnce({ success: true })
    mocks.loadUserConfig.mockResolvedValueOnce({
      success: true,
      data: {
        taskInputs: { roguelike: 'BlackFlow' },
        advancedParams: {
          roguelike: {
            mode: '30001',
            squad: '特勤分队',
          },
        },
      },
    })
    renderView()
    await flush()

    // Switching from BlackFlow (mode 30001, 特勤分队) to Phantom resets incompatible mode & squad.
    const phantomBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('傀影'))
    expect(phantomBtn).toBeDefined()
    await user().click(phantomBtn!)
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).toHaveBeenCalledWith(
      'run',
      ['roguelike'],
      expect.objectContaining({
        type: 'Roguelike',
        params: expect.objectContaining({ theme: 'Phantom', mode: 0 }),
      }),
      null,
      '集成战略',
      'roguelike',
      true,
    )
    const sentParams = mocks.executeCommand.mock.calls[0]?.[2]?.params as Record<string, unknown>
    expect(sentParams.squad).toBeUndefined()

    // Validation errors (e.g. BlackFlow mode 30003 with >2 animals) must NOT be prefixed with "网络错误:".
    mocks.executeCommand.mockClear()
    const blackflowBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('黑流树海'))
    await user().click(blackflowBtn!)
    const modeSelect = container.querySelector<HTMLSelectElement>('#roguelike-roguelike-mode')
    fireEvent.change(modeSelect!, { target: { value: '30003' } })
    const animalsInput = container.querySelector<HTMLInputElement>('#roguelike-roguelike-blackflowStartAnimals')
    fireEvent.change(animalsInput!, { target: { value: 'a,b,c' } })
    await user().click(buttonByText('立即执行')!)

    expect(mocks.executeCommand).not.toHaveBeenCalled()
    expect(mocks.setMessage).toHaveBeenCalledWith('黑流树海襁褓动物最多选择 2 项', 'error')
  })

  it('localizes known strategy outcomes such as burn_completed', async () => {
    mocks.getTaskStatus.mockResolvedValueOnce({
      success: true,
      data: {
        isRunning: false,
        roguelikeProgress: {
          status: 'completed',
          theme: 'BlackFlow',
          strategy: 'burn_with_investment',
          strategyOutcome: 'burn_completed',
          floor: 2,
        },
      },
    })
    renderView()
    await flush()

    const trigger = container.querySelector<HTMLButtonElement>('.roguelike-progress-trigger')
    expect(trigger).not.toBeNull()
    fireEvent.click(trigger!)
    const popover = container.querySelector('.roguelike-progress-popover')
    expect(popover?.textContent).toContain('速通三层完成')
  })
})
