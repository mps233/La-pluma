// @vitest-environment jsdom

import type { ReactNode } from 'react'
import { cleanup, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleCatalogResponse, ModuleQueueResponse } from '@/types/components'
import ModuleTrainingWorkspace from './ModuleTrainingWorkspace'

const mocks = vi.hoisted(() => ({
  getModuleOperators: vi.fn(),
  getModuleQueue: vi.fn(),
  executePredefinedTaskArgs: vi.fn(),
  addToModuleQueue: vi.fn(),
  updateModuleQueueTarget: vi.fn(),
  removeFromModuleQueue: vi.fn(),
  reorderModuleQueue: vi.fn(),
  updateModuleSettings: vi.fn(),
  fetchOperatorMaterials: vi.fn(),
  setMessage: vi.fn(),
  syncSkland: vi.fn(),
  setAccountModalOpen: vi.fn(),
}))

vi.mock('framer-motion', async () => {
  const React = await import('react')
  type MotionTestProps = Record<string, unknown> & { children?: ReactNode }
  const motionComponent = (tag: string) => React.forwardRef<HTMLElement, MotionTestProps>(
    ({ children, initial: _i, animate: _a, exit: _e, transition: _t, whileHover: _h, whileTap: _tp, ...props }, ref) =>
      React.createElement(tag, { ...props, ref }, children as ReactNode),
  )
  return {
    AnimatePresence: ({ children }: { children?: ReactNode }) => children,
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

vi.mock('@/services/api', () => ({
  API_BASE_URL: '/api',
  getModuleOperators: mocks.getModuleOperators,
  getModuleQueue: mocks.getModuleQueue,
  maaApi: { executePredefinedTaskArgs: mocks.executePredefinedTaskArgs },
  addToModuleQueue: mocks.addToModuleQueue,
  updateModuleQueueTarget: mocks.updateModuleQueueTarget,
  removeFromModuleQueue: mocks.removeFromModuleQueue,
  reorderModuleQueue: mocks.reorderModuleQueue,
  updateModuleSettings: mocks.updateModuleSettings,
  fetchOperatorMaterials: mocks.fetchOperatorMaterials,
  getItemIconUrl: (id: string) => `/items/${id}.png`,
  getModuleTypeIconUrl: (typeIcon?: string | null) => (typeIcon ? `/api/maa-assets/module-type/${typeIcon.toLowerCase()}` : null),
}))

vi.mock('@/state', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/state')>()
  const statusState = { setMessage: mocks.setMessage }
  const sklandState = {
    status: { configured: true },
    pending: null,
    lastSyncedRevision: 0,
    sync: mocks.syncSkland,
    setAccountModalOpen: mocks.setAccountModalOpen,
  }
  return {
    ...actual,
    useStatusStore: (sel?: (s: typeof statusState) => unknown) => (sel ? sel(statusState) : statusState),
    useSklandStore: (sel?: (s: typeof sklandState) => unknown) => (sel ? sel(sklandState) : sklandState),
  }
})

const sampleCatalog: ModuleCatalogResponse = {
  operators: [
    {
      id: 'char_svrash',
      name: '银灰',
      rarity: 6,
      profession: '近卫',
      professionId: 'WARRIOR',
      owned: true,
      currentElite: 2,
      currentLevel: 90,
      currentFavor: 200,
      hasModuleData: true,
      unlockedCount: 1,
      maxedCount: 0,
      totalModules: 2,
      canTrain: true,
      disabledReason: null,
      modules: [
        {
          id: 'uniequip_002_svrash',
          name: '雪境',
          typeIcon: 'lor-x',
          typeLabel: 'X',
          order: 1,
          unlockEvolvePhase: 2,
          unlockLevel: 60,
          unlockFavor: 100,
          hasUnlockMission: true,
          missions: [{ id: 'm1', desc: '3星通关 BI-7', jumpStageCode: 'BI-7', status: 'pending' }],
          levels: [
            { level: 1, lmd: 80000, materials: [{ id: '30013', name: '固源岩组', count: 4 }] },
            { level: 2, lmd: 100000, materials: [{ id: '30013', name: '固源岩组', count: 2 }] },
            { level: 3, lmd: 120000, materials: [{ id: 'mod_update_token_2', name: '数据增补仪', count: 20 }] },
          ],
          currentLevel: 0,
          locked: true,
          equipped: false,
          unlockReady: true,
          canUpgrade: true,
          levelKnown: true,
        },
        {
          id: 'uniequip_003_svrash',
          name: '喀兰圣律',
          typeLabel: 'Y',
          order: 2,
          unlockEvolvePhase: 2,
          unlockLevel: 60,
          unlockFavor: 100,
          hasUnlockMission: true,
          missions: [{ id: 'm2', desc: '完成5次战斗', status: 'completed' }],
          levels: [{ level: 1, lmd: 80000, materials: [] }],
          currentLevel: 1,
          locked: false,
          equipped: true,
          unlockReady: true,
          canUpgrade: false,
          levelKnown: true,
        },
      ],
    },
  ],
  count: 1,
  counts: { upgradable: 1, owned: 1, all: 1 },
  hasModuleData: true,
  hasSklandEquips: true,
  missionProgressSupported: false,
}

const emptyQueue: ModuleQueueResponse = {
  queue: [],
  settings: { useMedicine: 0, useStone: 0, autoSwitch: true, notifyOnComplete: true },
  plan: null,
  smartStagesSynced: false,
  smartStageCount: 0,
}

const populatedQueue: ModuleQueueResponse = {
  queue: [
    {
      id: 'char_svrash:uniequip_002_svrash',
      operatorId: 'char_svrash',
      moduleId: 'uniequip_002_svrash',
      currentLevel: 0,
      targetLevel: 3,
      priority: 1,
      operator: { id: 'char_svrash', name: '银灰', rarity: 6, profession: '近卫' },
      module: sampleCatalog.operators[0].modules[0],
      materials: [{ id: '30013', name: '固源岩组', count: 6, needed: 6, have: 1, stillNeeded: 5 }],
      lmd: { needed: 300000, have: 500000, stillNeeded: 0 },
      isComplete: false,
      progress: 17,
    },
  ],
  settings: { useMedicine: 0, useStone: 0, autoSwitch: true, notifyOnComplete: true },
  smartStagesSynced: true,
  smartStageCount: 1,
  plan: {
    mode: 'all',
    totalSanity: 48,
    warnings: ['缺少 20 个数据增补仪，请通过保全派驻或活动获取'],
    stages: [{ stage: '1-7', totalTimes: 8, isOpen: true, materials: [{ id: '30012', name: '固源岩', count: 25 }] }],
    openStages: [{ stage: '1-7', totalTimes: 8, isOpen: true, materials: [{ id: '30012', name: '固源岩', count: 25 }] }],
    closedStages: [],
    materialHierarchy: [{ id: '30012', name: '固源岩', count: 25, needed: 25, have: 0, stillNeeded: 25 }],
    synthesisTree: [{ id: '30013', name: '固源岩组', count: 5, needed: 6, have: 1, stillNeeded: 5, children: [] }],
  },
}

describe('ModuleTrainingWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    mocks.getModuleOperators.mockResolvedValue({ success: true, data: sampleCatalog })
    mocks.getModuleQueue.mockResolvedValue({ success: true, data: emptyQueue })
    mocks.addToModuleQueue.mockResolvedValue({ success: true, data: populatedQueue })
  })

  afterEach(() => {
    cleanup()
  })

  it('opens operator modal, displays missions, and auto-syncs stages without a manual generate button', async () => {
    const user = userEvent.setup({ delay: null })
    const { container } = render(<ModuleTrainingWorkspace />)

    const opBtn = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>('button[aria-label*="银灰"]')
      expect(btn).not.toBeNull()
      return btn!
    }, { timeout: 2000 })
    await user.click(opBtn)

    const dialog = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="dialog"]')
      expect(el).not.toBeNull()
      return el!
    })
    expect(within(dialog).getByText('雪境')).toBeTruthy()
    expect(within(dialog).getByText(/3星通关 BI-7/)).toBeTruthy()
    expect(within(dialog).getByText(/森空岛暂不返回任务中间进度/)).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: /加入队列 \(Lv\.3\)/ }))

    await waitFor(() => {
      expect(mocks.addToModuleQueue).toHaveBeenCalledWith({
        operatorId: 'char_svrash',
        moduleId: 'uniequip_002_svrash',
        targetLevel: 3,
      })
    })

    // No manual "生成刷图计划" or "自动打任务" button; auto-synced stages & auto-navigation badge show immediately.
    expect(container.textContent).not.toContain('生成刷图计划')
    expect(container.textContent).not.toContain('自动打任务')
    await waitFor(() => {
      expect(container.textContent).toContain('1-7 ×8')
      expect(container.textContent).toContain('已接入自动导航')
      expect(container.textContent).toMatch(/已接入\s*1\s*关/)
      expect(container.textContent).toMatch(/可刷\s*1\s*关\s*·\s*预计\s*8\s*次/)
    })
  })

  it('shows separate material and mission readiness checks when materials are complete but mission is pending', async () => {
    mocks.getModuleQueue.mockResolvedValue({
      success: true,
      data: {
        ...populatedQueue,
        queue: [
          {
            ...populatedQueue.queue[0],
            materials: [{ id: '30013', name: '固源岩组', count: 6, needed: 6, have: 6, stillNeeded: 0 }],
            isComplete: true,
            progress: 100,
            missionCompleted: false,
          },
        ],
        plan: {
          mode: 'all',
          totalSanity: 0,
          warnings: [],
          stages: [],
          openStages: [],
          closedStages: [],
          materialHierarchy: [],
          synthesisTree: [],
        },
      },
    })

    const { container } = render(<ModuleTrainingWorkspace />)
    await waitFor(() => {
      expect(container.textContent).toContain('待打任务')
      expect(container.querySelector('[aria-label="材料已备齐"]')).not.toBeNull()
      expect(container.querySelector('[aria-label="解锁任务未完成（BI-7）"]')).not.toBeNull()
      expect(container.textContent).not.toContain('可升级')
    })
  })
})
