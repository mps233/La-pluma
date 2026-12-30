// @vitest-environment jsdom

import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrainingOperator, TrainingQueueItem, TrainingSettings } from '@/types/components'
import OperatorTraining from './OperatorTraining'

const mocks = vi.hoisted(() => ({
  getOperatorList: vi.fn(),
  getOperatorCounts: vi.fn(),
  getAllOperators: vi.fn(),
  getOperBoxData: vi.fn(),
  getTrainingQueue: vi.fn(),
  addToTrainingQueue: vi.fn(),
  removeFromTrainingQueue: vi.fn(),
  updateTrainingQueueOrder: vi.fn(),
  updateTrainingSettings: vi.fn(),
  generateTrainingPlan: vi.fn(),
  applyTrainingPlan: vi.fn(),
  getMasteryPreflight: vi.fn(),
  getMasteryCatalog: vi.fn(),
  getMasteryOperator: vi.fn(),
  getMasteryStatus: vi.fn(),
  addMasteryTargets: vi.fn(),
  updateMasteryTarget: vi.fn(),
  removeMasteryTarget: vi.fn(),
  reorderMasteryTargets: vi.fn(),
  updateMasterySettings: vi.fn(),
  startMasteryCampaign: vi.fn(),
  pauseMasteryCampaign: vi.fn(),
  resumeMasteryCampaign: vi.fn(),
  stopMasteryCampaign: vi.fn(),
  retryMasteryTarget: vi.fn(),
  getModuleOperators: vi.fn(),
  getModuleQueue: vi.fn(),
  getModuleMissionCopilots: vi.fn(),
  addToModuleQueue: vi.fn(),
  updateModuleQueueTarget: vi.fn(),
  removeFromModuleQueue: vi.fn(),
  reorderModuleQueue: vi.fn(),
  updateModuleSettings: vi.fn(),
  fetchOperatorMaterials: vi.fn(),
  setMessage: vi.fn(),
}))

vi.mock('framer-motion', async () => {
  const React = await import('react')
  type MotionTestProps = Record<string, unknown> & { children?: ReactNode }
  const motionComponent = (tag: string) => React.forwardRef<HTMLElement, MotionTestProps>(
    ({ children, initial: _initial, animate: _animate, exit: _exit, transition: _transition, whileHover: _whileHover, whileTap: _whileTap, ...props }, ref) =>
      React.createElement(tag, { ...props, ref }, children as ReactNode),
  )
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    LayoutGroup: ({ children }: { children?: ReactNode }) => children,
    MotionConfig: ({ children }: { children?: ReactNode }) => children,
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
  API_BASE_URL: '/api',
  getOperatorList: mocks.getOperatorList,
  getOperatorCounts: mocks.getOperatorCounts,
  getAllOperators: mocks.getAllOperators,
  getOperBoxData: mocks.getOperBoxData,
  getTrainingQueue: mocks.getTrainingQueue,
  addToTrainingQueue: mocks.addToTrainingQueue,
  removeFromTrainingQueue: mocks.removeFromTrainingQueue,
  updateTrainingQueueOrder: mocks.updateTrainingQueueOrder,
  updateTrainingSettings: mocks.updateTrainingSettings,
  generateTrainingPlan: mocks.generateTrainingPlan,
  applyTrainingPlan: mocks.applyTrainingPlan,
  getMasteryPreflight: mocks.getMasteryPreflight,
  getMasteryCatalog: mocks.getMasteryCatalog,
  getMasteryOperator: mocks.getMasteryOperator,
  getMasteryStatus: mocks.getMasteryStatus,
  addMasteryTargets: mocks.addMasteryTargets,
  updateMasteryTarget: mocks.updateMasteryTarget,
  removeMasteryTarget: mocks.removeMasteryTarget,
  reorderMasteryTargets: mocks.reorderMasteryTargets,
  updateMasterySettings: mocks.updateMasterySettings,
  startMasteryCampaign: mocks.startMasteryCampaign,
  pauseMasteryCampaign: mocks.pauseMasteryCampaign,
  resumeMasteryCampaign: mocks.resumeMasteryCampaign,
  stopMasteryCampaign: mocks.stopMasteryCampaign,
  retryMasteryTarget: mocks.retryMasteryTarget,
  getModuleOperators: mocks.getModuleOperators,
  getModuleQueue: mocks.getModuleQueue,
  getModuleMissionCopilots: mocks.getModuleMissionCopilots,
  maaApi: { executePredefinedTaskArgs: vi.fn() },
  addToModuleQueue: mocks.addToModuleQueue,
  updateModuleQueueTarget: mocks.updateModuleQueueTarget,
  removeFromModuleQueue: mocks.removeFromModuleQueue,
  reorderModuleQueue: mocks.reorderModuleQueue,
  updateModuleSettings: mocks.updateModuleSettings,
  fetchOperatorMaterials: mocks.fetchOperatorMaterials,
  getItemIconUrl: (id: string | number) => `/items/${id}.png`,
}))

vi.mock('@/state', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/state')>()
  const state = { setMessage: mocks.setMessage }
  return {
    ...actual,
    useStatusStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  }
})

vi.mock('./FloatingStatusIndicator', () => ({ default: () => null }))

let container: HTMLElement

afterEach(cleanup)

const settings: TrainingSettings = {
  useMedicine: 0,
  useStone: 0,
  autoSwitch: true,
  notifyOnComplete: true,
}

const operator = (id: string, name: string): TrainingOperator => ({
  id,
  name,
  rarity: 6,
  profession: 'SNIPER',
  currentElite: 1,
  currentLevel: 80,
  targetElite: 2,
  owned: true,
  hasMaterialData: true,
  canTrain: true,
  disabledReason: null,
  trainingStatus: 'trainable',
})

const queueItem = (operatorId: string, name: string): TrainingQueueItem => ({
  operatorId,
  operator: { name, rarity: 6, profession: 'SNIPER' },
  currentElite: 1,
  targetElite: 2,
  materials: [],
  progress: 25,
})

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
    await Promise.resolve()
  })
}

const renderComponent = async () => {
  const view = render(<OperatorTraining />)
  container = view.container
  await flush()
  return view
}

const switchByLabel = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`)

describe('OperatorTraining async interactions', () => {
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
    mocks.getOperatorList.mockReset().mockResolvedValue({ success: true, data: { operators: [] } })
    mocks.getOperatorCounts.mockReset().mockResolvedValue({ success: true, data: { trainable: 0, owned: 0, all: 0 } })
    mocks.getAllOperators.mockReset().mockResolvedValue({ success: true, data: { operators: [] } })
    mocks.getOperBoxData.mockReset().mockResolvedValue({ success: true, data: { data: [] } })
    mocks.getTrainingQueue.mockReset().mockResolvedValue({ success: true, data: { queue: [], settings } })
    mocks.getModuleOperators.mockReset().mockResolvedValue({
      success: true,
      data: { operators: [], count: 0, counts: { upgradable: 0, owned: 0, all: 0 }, hasModuleData: true, hasSklandEquips: true, missionProgressSupported: false },
    })
    mocks.getModuleQueue.mockReset().mockResolvedValue({
      success: true,
      data: { queue: [], settings, plan: null, smartStagesSynced: false, smartStageCount: 0 },
    })
    mocks.getMasteryPreflight.mockReset().mockResolvedValue({
      success: true,
      data: {
        supported: true,
        masteryData: { available: true, operatorCount: 0, error: null },
        clientType: 'Official',
        minimumMaaCliVersion: '0.7.8',
        minimumMaaCoreVersion: '6.21.4',
        runtime: {
          supported: true, cli: '0.7.8', core: '6.21.4',
          minimumCli: '0.7.8', minimumCore: '6.21.4', reason: null,
        },
      },
    })
    mocks.getMasteryCatalog.mockReset().mockResolvedValue({ success: true, data: { operators: [], total: 0, dataFreshness: {} } })
    mocks.getMasteryStatus.mockReset().mockResolvedValue({
      success: true,
      data: {
        campaign: {
          status: 'idle', activeItemId: null, activeStepRunId: null,
          settings: { probeIntervalMinutes: 60, onItemBlocked: 'skip', autoStartGame: false, notifyOnComplete: true, notifyOnBlocked: true },
          clientProfileId: null, clientType: null, startedAt: null, pausedReason: null,
          updatedAt: '2026-11-07T00:00:00.000Z',
        },
        items: [], counts: { total: 0, queued: 0, training: 0, blocked: 0, completed: 0 },
        activeItem: null, nextActionableItem: null,
        scheduler: { running: true, tickMs: 60000, lastTickAt: null, lastTickError: null, tickInFlight: false },
      },
    })
    mocks.addToTrainingQueue.mockReset()
    mocks.removeFromTrainingQueue.mockReset()
    mocks.updateTrainingQueueOrder.mockReset().mockResolvedValue({ success: true })
    mocks.updateTrainingSettings.mockReset()
    mocks.generateTrainingPlan.mockReset()
    mocks.applyTrainingPlan.mockReset()
    mocks.setMessage.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('uses the unified training workspace layout and smooth primary surfaces', async () => {
    mocks.getTrainingQueue.mockResolvedValue({
      success: true,
      data: { queue: [queueItem('char_current', '阿米娅')], settings },
    })

    await renderComponent()

    const page = container.querySelector('.ios-workspace-page[data-page="training"]')
    expect(page).not.toBeNull()
    expect(page?.classList.contains('ios-borderless-cards')).toBe(true)
    expect(container.querySelector('.app-page-header.is-mobile-inline')).not.toBeNull()
    expect(container.querySelector('.training-workspace-grid')).not.toBeNull()
    expect(container.querySelector('.training-operator-column')).not.toBeNull()
    expect(container.querySelector('.training-queue-column')).not.toBeNull()
    await waitFor(() => {
      expect(container.querySelector('.training-queue-card[data-smooth-corners="true"]')).not.toBeNull()
    })
    expect(container.querySelector('.training-settings-panel')).not.toBeNull()
  })

  it('shows retryable errors instead of empty states when initial reads fail', async () => {
    const user = userEvent.setup()
    mocks.getOperatorList.mockRejectedValueOnce(new Error('干员服务暂不可用'))
    mocks.getTrainingQueue
      .mockRejectedValueOnce(new Error('队列服务暂不可用'))
      .mockResolvedValueOnce({ success: true, data: { queue: [], settings } })

    await renderComponent()

    expect(document.body.textContent).toContain('干员列表加载失败')
    expect(document.body.textContent).toContain('干员服务暂不可用')
    expect(document.body.textContent).toContain('养成队列加载失败')
    expect(document.body.textContent).toContain('队列服务暂不可用')
    expect(document.body.textContent).not.toContain('没有可养成干员')
    expect(document.body.textContent).not.toContain('养成队列还是空的')

    const queueAlert = Array.from(container.querySelectorAll<HTMLElement>('[role="alert"]'))
      .find(alert => alert.textContent?.includes('队列服务暂不可用'))
    const queueRetry = within(queueAlert!).getByRole('button')
    await user.click(queueRetry)

    await waitFor(() => expect(mocks.getTrainingQueue).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(document.body.textContent).not.toContain('队列服务暂不可用'))
    expect(document.body.textContent).toContain('养成队列为空')
  })

  it('uses the shared iOS form controls for filters, plans, and settings', async () => {
    mocks.getTrainingQueue.mockResolvedValue({
      success: true,
      data: { queue: [queueItem('char_current', '阿米娅')], settings },
    })

    await renderComponent()
    const search = container.querySelector<HTMLInputElement>('input[aria-label="搜索干员名称"]')
    const rarity = container.querySelector<HTMLSelectElement>('select[aria-label="稀有度"]')
    const scope = container.querySelector<HTMLSelectElement>('select[aria-label="干员范围"]')
    expect(search?.closest('[data-glass-host]')?.className).toContain('app-glass-input')
    expect(rarity?.className).toContain('app-native-control')
    expect(rarity?.querySelectorAll('option')).toHaveLength(4)
    expect(scope?.className).toContain('app-native-control')
    expect(scope?.querySelectorAll('option')).toHaveLength(3)
    expect(container.querySelector('select[aria-label="计划范围"]')).toBeNull()
    expect(switchByLabel('自动切换')).not.toBeNull()
    expect(switchByLabel('完成通知')).not.toBeNull()
    const settingsPanel = container.querySelector('.training-settings-panel')
    const settingsHeading = settingsPanel?.querySelector('#training-automation-settings-title')
    expect(settingsPanel?.querySelector('details')).toBeNull()
    expect(settingsPanel?.querySelector('summary')).toBeNull()
    expect(settingsHeading?.tagName).toBe('H3')
  })

  it('switches the operator scope using the unified scope selector', async () => {
    const user = userEvent.setup()
    mocks.getOperatorCounts.mockResolvedValue({
      success: true,
      data: { trainable: 3, owned: 10, all: 20 },
    })
    await renderComponent()

    const scopeSelect = container.querySelector<HTMLSelectElement>('select[aria-label="干员范围"]')
    expect(scopeSelect).not.toBeNull()
    expect(scopeSelect?.value).toBe('trainable')

    await user.selectOptions(scopeSelect!, 'owned')
    await waitFor(() => expect(scopeSelect?.value).toBe('owned'))
    expect(container.textContent).toContain('暂无已拥有干员')

    await user.selectOptions(scopeSelect!, 'all')
    await waitFor(() => expect(scopeSelect?.value).toBe('all'))
    expect(container.textContent).toContain('暂无干员数据')
  })

  it('reorders elite queue items with the shared up and down controls', async () => {
    const user = userEvent.setup()
    const first = queueItem('char_first', '阿米娅')
    const second = queueItem('char_second', '能天使')
    let currentQueue = [first, second]
    mocks.getTrainingQueue.mockImplementation(async () => ({
      success: true,
      data: { queue: [...currentQueue], settings },
    }))
    mocks.updateTrainingQueueOrder.mockImplementation(async (ids: string[]) => {
      currentQueue = ids.map(id => currentQueue.find(item => item.operatorId === id)!)
      return { success: true }
    })

    await renderComponent()
    const moveDownButton = container.querySelector<HTMLButtonElement>('button[aria-label="下移阿米娅"]')
    expect(moveDownButton).not.toBeNull()
    await user.click(moveDownButton!)

    await waitFor(() => expect(mocks.updateTrainingQueueOrder).toHaveBeenCalledWith(['char_second', 'char_first']))
  })

  it('pins a queued operator to top priority with one click', async () => {
    const user = userEvent.setup()
    const first = queueItem('char_first', '阿米娅')
    const second = queueItem('char_second', '能天使')
    const third = queueItem('char_third', '银灰')
    let currentQueue = [first, second, third]
    mocks.getTrainingQueue.mockImplementation(async () => ({
      success: true,
      data: { queue: [...currentQueue], settings, smartStagesSynced: true, smartStageCount: 3 },
    }))
    mocks.updateTrainingQueueOrder.mockImplementation(async (ids: string[]) => {
      currentQueue = ids.map(id => currentQueue.find(item => item.operatorId === id)!)
      return { success: true }
    })

    await renderComponent()
    expect(container.querySelector('button[aria-label="置顶阿米娅"]')).toBeNull()
    const pinThirdButton = container.querySelector<HTMLButtonElement>('button[aria-label="置顶银灰"]')
    expect(pinThirdButton).not.toBeNull()
    await user.click(pinThirdButton!)

    await waitFor(() => expect(mocks.updateTrainingQueueOrder).toHaveBeenCalledWith(['char_third', 'char_first', 'char_second']))
  })

  it('serializes settings writes so an older response cannot overwrite the latest value on disk', async () => {
    const user = userEvent.setup()
    const firstRequest = deferred<{ success: boolean; data: TrainingSettings }>()
    mocks.updateTrainingSettings
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValueOnce({ success: true, data: settings })

    await renderComponent()
    const autoSwitch = switchByLabel('自动切换')
    expect(autoSwitch?.getAttribute('aria-checked')).toBe('true')

    await user.click(autoSwitch!)
    await waitFor(() => expect(autoSwitch?.getAttribute('aria-checked')).toBe('false'))
    await user.click(autoSwitch!)
    await waitFor(() => expect(mocks.updateTrainingSettings).toHaveBeenCalledOnce())
    expect(autoSwitch?.getAttribute('aria-checked')).toBe('true')

    await act(async () => firstRequest.resolve({
      success: true,
      data: { ...settings, autoSwitch: false },
    }))

    await waitFor(() => expect(mocks.updateTrainingSettings).toHaveBeenCalledTimes(2))
    expect(mocks.updateTrainingSettings).toHaveBeenLastCalledWith(settings)
    expect(autoSwitch?.getAttribute('aria-checked')).toBe('true')
  })

  it('serializes duplicate queue additions while a request is pending', async () => {
    const addRequest = deferred<{ success: boolean }>()
    mocks.getOperatorList.mockResolvedValue({
      success: true,
      data: { operators: [operator('char_1', '能天使'), operator('char_2', '艾雅法拉')] },
    })
    mocks.addToTrainingQueue.mockReturnValueOnce(addRequest.promise)

    await renderComponent()
    const addButton = container.querySelector<HTMLButtonElement>('button[aria-label="能天使，加入养成队列"]')
    expect(addButton).not.toBeNull()

    await waitFor(() => expect(addButton?.disabled).toBe(false))

    // Both clicks land before React commits the pending state, matching a user
    // double-clicking the add action.
    await act(async () => {
      addButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      addButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await Promise.resolve()
    })

    expect(mocks.addToTrainingQueue).toHaveBeenCalledOnce()
    // The native button is disabled by `loading` after the first click, so a
    // second click never reaches the queue-mutation guard; the guard remains
    // for non-button callers that can race the pending ref.
    expect(addButton?.disabled).toBe(true)
    expect(mocks.setMessage).toHaveBeenCalledWith('正在添加干员...')
    await act(async () => addRequest.resolve({ success: false }))
  })

  it('restores a removed middle queue item at its original index through the undo action', async () => {
    const user = userEvent.setup()
    const current = queueItem('char_current', '阿米娅')
    const removed = queueItem('char_removed', '能天使')
    const last = queueItem('char_last', '艾雅法拉')
    let queue = [current, removed, last]
    mocks.getTrainingQueue.mockImplementation(async () => ({
      success: true,
      data: { queue: [...queue], settings },
    }))
    mocks.removeFromTrainingQueue.mockImplementation(async (operatorId: string) => {
      queue = queue.filter(item => item.operatorId !== operatorId)
      return { success: true }
    })
    mocks.addToTrainingQueue.mockImplementation(async () => {
      queue = [...queue, removed]
      return { success: true }
    })
    mocks.updateTrainingQueueOrder.mockImplementation(async (operatorIds: string[]) => {
      queue = operatorIds.map(operatorId => queue.find(item => item.operatorId === operatorId)!)
      return { success: true }
    })

    await renderComponent()
    const removeButton = document.querySelector<HTMLButtonElement>('button[aria-label="移除能天使"]')
    expect(removeButton).not.toBeNull()
    await user.click(removeButton!)

    await waitFor(() => expect(mocks.removeFromTrainingQueue).toHaveBeenCalledWith('char_removed'))
    await waitFor(() => expect(document.body.textContent).toContain('已移除 能天使'))
    const undoButton = Array.from(document.querySelectorAll('button'))
      .find(button => button.textContent?.trim() === '撤销') as HTMLButtonElement | undefined
    expect(undoButton).toBeDefined()
    await user.click(undoButton!)

    await waitFor(() => expect(mocks.addToTrainingQueue).toHaveBeenCalledWith({
      operatorId: 'char_removed',
      currentElite: 1,
      targetElite: 2,
    }))
    expect(mocks.updateTrainingQueueOrder).toHaveBeenCalledWith([
      'char_current',
      'char_removed',
      'char_last',
    ])
    expect(queue.map(item => item.operatorId)).toEqual([
      'char_current',
      'char_removed',
      'char_last',
    ])
    await waitFor(() => expect(document.body.textContent).not.toContain('已移除 能天使'))
    expect(document.body.textContent).toContain('能天使')
  })

  it('ignores a slow initial queue response after a newer post-add refresh', async () => {
    const user = userEvent.setup()
    const initialRequest = deferred<{
      success: boolean
      data: { queue: TrainingQueueItem[]; settings: TrainingSettings }
    }>()
    const current = queueItem('char_current', '阿米娅')
    const added = queueItem('char_added', '能天使')
    mocks.getOperatorList.mockResolvedValue({
      success: true,
      data: { operators: [operator('char_added', '能天使')] },
    })
    mocks.getTrainingQueue
      .mockReturnValueOnce(initialRequest.promise)
      .mockResolvedValueOnce({ success: true, data: { queue: [current, added], settings } })
    mocks.addToTrainingQueue.mockResolvedValue({ success: true })

    await renderComponent()
    const addButton = container.querySelector<HTMLButtonElement>('button[aria-label="能天使，加入养成队列"]')
    await waitFor(() => expect(addButton?.disabled).toBe(false))
    await user.click(addButton!)

    await waitFor(() => expect(document.querySelector('button[aria-label="移除能天使"]')).not.toBeNull())
    await act(async () => initialRequest.resolve({
      success: true,
      data: { queue: [], settings: { ...settings, autoSwitch: false } },
    }))
    await flush()

    expect(document.querySelector('button[aria-label="移除能天使"]')).not.toBeNull()
    expect(switchByLabel('自动切换')?.getAttribute('aria-checked')).toBe('true')
  })

  it('keeps the local queue truthful and warns when a successful add cannot be refreshed', async () => {
    const user = userEvent.setup()
    mocks.getOperatorList.mockResolvedValue({
      success: true,
      data: { operators: [operator('char_added', '能天使')] },
    })
    mocks.getTrainingQueue
      .mockResolvedValueOnce({ success: true, data: { queue: [], settings } })
      .mockResolvedValueOnce({ success: false })
    mocks.addToTrainingQueue.mockResolvedValue({ success: true })

    await renderComponent()
    const addButton = container.querySelector<HTMLButtonElement>('button[aria-label="能天使，加入养成队列"]')
    await waitFor(() => expect(addButton?.disabled).toBe(false))
    await user.click(addButton!)

    await waitFor(() => expect(document.body.textContent).toContain('能天使'))
    expect(mocks.setMessage).toHaveBeenCalledWith(
      '能天使 已添加，但队列刷新失败，请稍后重试',
      'warning',
    )
  })

  it('switches between elite, mastery, and module workspaces', async () => {
    await renderComponent()

    const toolbar = container.querySelector<HTMLElement>('[role="radiogroup"][aria-label="养成方式"]')
    expect(toolbar).not.toBeNull()
    const buttons = Array.from(toolbar?.querySelectorAll<HTMLButtonElement>(':scope > [role="radio"]') ?? [])
    expect(buttons).toHaveLength(3)
    expect(buttons[0]?.getAttribute('aria-checked')).toBe('true')
    expect(container.textContent).toContain('添加养成目标')
    expect(container.querySelector('.training-workspace-grid')).not.toBeNull()

    // The segmented control selects through its native click listener; jsdom's
    // zero-size layout makes userEvent's pointer simulation suppress it.
    fireEvent.click(buttons[1]!)
    await waitFor(() => expect(buttons[1]?.getAttribute('aria-checked')).toBe('true'))
    expect(container.textContent).toContain('添加专精目标')
    expect(container.textContent).toContain('自动专精')
    expect(container.querySelector('.training-workspace-grid')).not.toBeNull()

    fireEvent.click(buttons[2]!)
    await waitFor(() => expect(buttons[2]?.getAttribute('aria-checked')).toBe('true'))
    expect(container.textContent).toContain('干员模组')
    expect(container.textContent).toContain('模组队列')
    expect(container.querySelector('.training-workspace-grid')).not.toBeNull()

    fireEvent.click(buttons[0]!)
    await waitFor(() => expect(container.textContent).toContain('添加养成目标'))
  })

  it('removes the local item and warns when a successful delete cannot be refreshed', async () => {
    const user = userEvent.setup()
    const current = queueItem('char_current', '阿米娅')
    const removed = queueItem('char_removed', '能天使')
    mocks.getTrainingQueue
      .mockResolvedValueOnce({ success: true, data: { queue: [current, removed], settings } })
      .mockResolvedValueOnce({ success: false })
    mocks.removeFromTrainingQueue.mockResolvedValue({ success: true })

    await renderComponent()
    await waitFor(() => expect(document.querySelector('button[aria-label="移除能天使"]')).not.toBeNull())
    const removeButton = document.querySelector<HTMLButtonElement>('button[aria-label="移除能天使"]')
    expect(removeButton).not.toBeNull()
    await user.click(removeButton!)

    await waitFor(() => expect(document.querySelector('button[aria-label="移除能天使"]')).toBeNull())
    expect(document.body.textContent).toContain('已移除 能天使')
    expect(mocks.setMessage).toHaveBeenCalledWith(
      '已移除，但队列刷新失败，请稍后重试',
      'warning',
    )
  })

  it('auto-computes all-queue today plan on load without manual apply button or mode selector', async () => {
    mocks.getTrainingQueue.mockResolvedValue({
      success: true,
      data: { queue: [queueItem('char_current', '阿米娅')], settings, smartStagesSynced: true, smartStageCount: 1 },
    })
    mocks.generateTrainingPlan.mockResolvedValue({
      success: true,
      data: {
        totalSanity: 120,
        stages: [{ stage: '1-7', totalTimes: 10, isOpen: true, materials: [{ name: '固源岩', count: 10 }] }],
        openStages: [{ stage: '1-7', totalTimes: 10, isOpen: true, materials: [{ name: '固源岩', count: 10 }] }],
      },
    })

    await renderComponent()

    await waitFor(() => expect(mocks.generateTrainingPlan).toHaveBeenCalledWith({ mode: 'all' }))
    expect(document.body.textContent).toContain('1-7 ×10')
    expect(document.body.textContent).not.toContain('生成计划')
    expect(document.body.textContent).not.toContain('加入今日流程')
    expect(container.querySelector('select[aria-label="计划范围"]')).toBeNull()
  })

  it('shows craftable completion without red shortage contradiction and explains closed chip stages inline', async () => {
    mocks.getTrainingQueue.mockResolvedValue({
      success: true,
      data: {
        queue: [
          {
            ...queueItem('char_makoto', '结城理'),
            progress: 100,
            isComplete: true,
            materials: [{ id: '3283', name: '特种双芯片', count: 4, needed: 4, have: 0, stillNeeded: 4, craftable: true }],
          },
        ],
        settings,
        activePlanMode: 'all',
        smartStagesSynced: true,
        smartStageCount: 2,
      },
    })
    mocks.generateTrainingPlan.mockResolvedValue({
      success: true,
      data: {
        totalSanity: 0,
        stages: [{ stage: 'PR-D-2', totalTimes: 8, isOpen: { isOpen: false, reason: '近卫/特种芯片组今日未开放' }, materials: [{ name: '特种芯片组', count: 4 }] }],
        openStages: [],
        closedStages: [{ stage: 'PR-D-2', totalTimes: 8, isOpen: { isOpen: false, reason: '近卫/特种芯片组今日未开放' }, materials: [{ name: '特种芯片组', count: 4 }] }],
      },
    })

    await renderComponent()

    await waitFor(() => expect(mocks.generateTrainingPlan).toHaveBeenCalledWith({ mode: 'all' }))
    expect(document.body.textContent).toContain('可合成集齐')
    expect(document.body.textContent).toContain('可合成 4')
    expect(document.body.textContent).not.toContain('缺 1 种材料')
    expect(document.body.textContent).toMatch(/已接入 2\s+关/)
    expect(document.body.textContent).toContain('PR-D-2 今日未开放（周二/三/六/日）')
    expect(document.body.textContent).not.toContain('今日无开放关卡')
  })

  it('allows clicking a queued operator card again to cancel it from the elite queue', async () => {
    const user = userEvent.setup()
    let currentQueue: TrainingQueueItem[] = [queueItem('char_1', '能天使')]
    mocks.getOperatorList.mockResolvedValue({
      success: true,
      data: { operators: [operator('char_1', '能天使'), operator('char_2', '艾雅法拉')] },
    })
    mocks.getTrainingQueue.mockImplementation(async () => ({
      success: true,
      data: { queue: [...currentQueue], settings },
    }))
    mocks.removeFromTrainingQueue.mockImplementation(async (operatorId: string) => {
      currentQueue = currentQueue.filter(item => item.operatorId !== operatorId)
      return { success: true }
    })

    await renderComponent()

    const queuedCard = container.querySelector<HTMLButtonElement>('button[aria-label="能天使，取消排队"]')
    expect(queuedCard).not.toBeNull()
    expect(queuedCard?.disabled).toBe(false)
    expect(queuedCard?.getAttribute('aria-pressed')).toBe('true')
    expect(queuedCard?.getAttribute('data-rarity')).toBe('6')
    expect(queuedCard?.querySelector('[data-profession-icon="sniper"]')).not.toBeNull()
    expect(queuedCard?.querySelector('[data-elite-icon="1"]')).not.toBeNull()

    await user.click(queuedCard!)

    await waitFor(() => expect(mocks.removeFromTrainingQueue).toHaveBeenCalledWith('char_1'))
    await waitFor(() => {
      const toggledCard = container.querySelector<HTMLButtonElement>('button[aria-label="能天使，加入养成队列"]')
      expect(toggledCard).not.toBeNull()
      expect(toggledCard?.getAttribute('aria-pressed')).toBe('false')
    })
  })
})
