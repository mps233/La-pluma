// @vitest-environment jsdom

import type { ReactNode } from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MasteryTrainingWorkspace from './MasteryTrainingWorkspace'
import type { MasteryCandidate, MasteryOperatorDetail, MasteryQueueItem, MasteryQueueStatus } from '@/types/components'

const mocks = vi.hoisted(() => ({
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
  generateTrainingPlan: vi.fn(),
  applyTrainingPlan: vi.fn(),
  getSklandStatus: vi.fn(),
  getSklandSnapshot: vi.fn(),
  saveSklandCredentials: vi.fn(),
  loginSkland: vi.fn(),
  syncSkland: vi.fn(),
  clearSklandCredentials: vi.fn(),
  getItemIconUrl: vi.fn((id: string | number) => `/items/${id}.png`),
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

vi.mock('../../services/api', () => ({
  addMasteryTargets: mocks.addMasteryTargets,
  getMasteryCatalog: mocks.getMasteryCatalog,
  getMasteryOperator: mocks.getMasteryOperator,
  getMasteryPreflight: mocks.getMasteryPreflight,
  getMasteryStatus: mocks.getMasteryStatus,
  pauseMasteryCampaign: mocks.pauseMasteryCampaign,
  removeMasteryTarget: mocks.removeMasteryTarget,
  reorderMasteryTargets: mocks.reorderMasteryTargets,
  resumeMasteryCampaign: mocks.resumeMasteryCampaign,
  retryMasteryTarget: mocks.retryMasteryTarget,
  generateTrainingPlan: mocks.generateTrainingPlan,
  applyTrainingPlan: mocks.applyTrainingPlan,
  startMasteryCampaign: mocks.startMasteryCampaign,
  stopMasteryCampaign: mocks.stopMasteryCampaign,
  updateMasterySettings: mocks.updateMasterySettings,
  getSklandStatus: mocks.getSklandStatus,
  getSklandSnapshot: mocks.getSklandSnapshot,
  saveSklandCredentials: mocks.saveSklandCredentials,
  loginSkland: mocks.loginSkland,
  syncSkland: mocks.syncSkland,
  clearSklandCredentials: mocks.clearSklandCredentials,
  getItemIconUrl: mocks.getItemIconUrl,
}))

vi.mock('../../services/operatorQuotes', () => ({
  getOperatorAvatarUrl: (id: string) => `/avatars/${id}.png`,
}))

const candidate: MasteryCandidate = {
  id: 'char_test',
  name: '测试干员',
  rarity: 6,
  profession: '术师',
  professionId: 'CASTER',
  currentElite: 2,
  currentLevel: 90,
  owned: true,
  ownedStateKnown: true,
  skillCount: 2,
  eligible: true,
  disabledReason: null,
}

const detail: MasteryOperatorDetail = {
  id: 'char_test',
  name: '测试干员',
  nameForMaa: '测试干员',
  role: 'Caster',
  rarity: 6,
  profession: '术师',
  professionId: 'CASTER',
  currentElite: 2,
  currentLevel: 90,
  owned: true,
  ownedStateKnown: true,
  clientType: 'Official',
  dataFreshness: {
    operbox: { timestamp: '2026-11-07T00:00:00.000Z', ageDays: 0 },
    depot: { timestamp: '2026-11-07T00:00:00.000Z', ageDays: 0 },
    mastery: { lastUpdated: '2026-11-07' },
  },
  skills: [
    {
      index: 1,
      skillId: 'skchr_test_1',
      name: '测试技能一',
      iconId: null,
      levels: [
        {
          level: 1,
          materials: [{ id: '3303', name: '技巧概要·卷3', count: 2 }],
          materialNodes: [{ id: '3303', name: '技巧概要·卷3', iconId: '3303', count: 2, have: 10, needed: 2, stillNeeded: 0 }],
        },
      ],
      nextLevel: {
        level: 1,
        materials: [{ id: '3303', name: '技巧概要·卷3', count: 2 }],
        materialNodes: [{ id: '3303', name: '技巧概要·卷3', iconId: '3303', count: 2, have: 10, needed: 2, stillNeeded: 0 }],
      },
      nextMaterialNodes: [{ id: '3303', name: '技巧概要·卷3', iconId: '3303', count: 2, have: 10, needed: 2, stillNeeded: 0 }],
    },
    {
      index: 2,
      skillId: 'skchr_test_2',
      name: '测试技能二',
      iconId: null,
      levels: [],
      nextLevel: null,
      nextMaterialNodes: [],
    },
  ],
}

const queuedItem: MasteryQueueItem = {
  id: 'char_test:1',
  operatorId: 'char_test',
  operatorName: '测试干员',
  role: 'Caster',
  skillIndex: 1,
  skillId: 'skchr_test_1',
  skillName: '测试技能一',
  targetLevel: 3,
  declaredLevel: 0,
  confirmedLevel: 0,
  levelVerified: false,
  startedLevel: null,
  phase: 'queued',
  enabled: true,
  order: 1,
  verifyCount: 0,
  attempts: 0,
  consecutiveFailures: 0,
  lastErrorCode: null,
  lastOutcome: null,
  trainingStartedAt: null,
  nextProbeAt: null,
  probeBackoffIndex: 0,
  blocked: null,
  activeRunId: null,
  lastRunId: null,
  recovery: null,
  addedAt: '2026-11-07T00:00:00.000Z',
  updatedAt: '2026-11-07T00:00:00.000Z',
  completedAt: null,
  skippedAt: null,
}

const secondQueuedItem: MasteryQueueItem = {
  ...queuedItem,
  id: 'char_test:2',
  skillIndex: 2,
  skillId: 'skchr_test_2',
  skillName: '测试技能二',
  order: 2,
}

const status: MasteryQueueStatus = {
  campaign: {
    status: 'idle',
    activeItemId: null,
    activeStepRunId: null,
    settings: {
      probeIntervalMinutes: 60,
      onItemBlocked: 'skip',
      autoStartGame: false,
      notifyOnComplete: true,
      notifyOnBlocked: true,
    },
    clientProfileId: null,
    clientType: null,
    startedAt: null,
    pausedReason: null,
    updatedAt: '2026-11-07T00:00:00.000Z',
  },
  items: [],
  counts: { total: 0, queued: 0, training: 0, blocked: 0, completed: 0 },
  activeItem: null,
  nextActionableItem: null,
  scheduler: { running: true, tickMs: 60_000, lastTickAt: null, lastTickError: null, tickInFlight: false },
}

const buildStatus = (items: MasteryQueueItem[]): MasteryQueueStatus => ({
  ...status,
  items,
  counts: { total: items.length, queued: items.length, training: 0, blocked: 0, completed: 0 },
  nextActionableItem: items[0] ?? null,
})

const renderWorkspace = () => render(<MasteryTrainingWorkspace />)

const findCandidateButton = () => screen.findByRole('button', { name: '测试干员，添加专精目标' })

beforeEach(() => {
  mocks.getMasteryPreflight.mockReset().mockResolvedValue({
    success: true,
    data: {
      supported: true,
      masteryData: { available: true, operatorCount: 454, error: null },
      clientType: 'Official',
      minimumMaaCliVersion: '0.7.8',
      minimumMaaCoreVersion: '6.21.4',
      runtime: {
        supported: true,
        cli: '0.7.8',
        core: '6.21.4',
        minimumCli: '0.7.8',
        minimumCore: '6.21.4',
        reason: null,
      },
    },
  })
  mocks.getMasteryStatus.mockReset().mockResolvedValue({ success: true, data: status })
  mocks.getMasteryCatalog.mockReset().mockResolvedValue({
    success: true,
    data: { operators: [candidate], total: 1, dataFreshness: {} },
  })
  mocks.getMasteryOperator.mockReset().mockResolvedValue({ success: true, data: detail })
  mocks.addMasteryTargets.mockReset().mockResolvedValue({ success: true, data: { items: [], added: 1 } })
  mocks.updateMasterySettings.mockReset().mockResolvedValue({ success: true, data: status.campaign.settings })
  mocks.startMasteryCampaign.mockReset().mockResolvedValue({ success: true, data: status })
  mocks.pauseMasteryCampaign.mockReset().mockResolvedValue({ success: true, data: status })
  mocks.resumeMasteryCampaign.mockReset().mockResolvedValue({ success: true, data: status })
  mocks.stopMasteryCampaign.mockReset().mockResolvedValue({ success: true, data: status })
  mocks.retryMasteryTarget.mockReset().mockResolvedValue({ success: true, data: null })
  mocks.generateTrainingPlan.mockReset().mockResolvedValue({ success: true, data: { stages: [], openStages: [], warnings: [] } })
  mocks.applyTrainingPlan.mockReset().mockResolvedValue({ success: true, data: { stageCount: 1 } })
  mocks.removeMasteryTarget.mockReset().mockResolvedValue({ success: true })
  mocks.reorderMasteryTargets.mockReset().mockResolvedValue({ success: true, data: { items: [] } })
  mocks.getSklandStatus.mockReset().mockResolvedValue({ success: true, data: { configured: false, characterCount: 0 } })
  mocks.getSklandSnapshot.mockReset().mockResolvedValue({
    success: true,
    data: { available: false, snapshot: { fetchedAt: '', uid: '', characters: [] } },
  })
  mocks.saveSklandCredentials.mockReset().mockResolvedValue({
    success: true,
    data: { configured: true, uid: 'uid-1', characterCount: 0 },
  })
  mocks.loginSkland.mockReset().mockResolvedValue({
    success: true,
    data: { configured: true, uid: 'uid-1', characterCount: 0 },
  })
  mocks.syncSkland.mockReset().mockResolvedValue({
    success: true,
    data: { configured: true, uid: 'uid-1', characterCount: 2 },
  })
  mocks.clearSklandCredentials.mockReset().mockResolvedValue({ success: true })
})

afterEach(cleanup)

describe('MasteryTrainingWorkspace', () => {
  it('shows synced mastery levels on cards and in the target dialog', async () => {
    const user = userEvent.setup({ delay: null })
    mocks.getSklandStatus.mockResolvedValue({
      success: true,
      data: { configured: true, uid: 'uid-1', nickname: 'Dr. Test', characterCount: 2, lastSyncedAt: '2026-11-17T00:00:00.000Z' },
    })
    mocks.getSklandSnapshot.mockResolvedValue({
      success: true,
      data: {
        available: true,
        snapshot: {
          fetchedAt: '2026-11-17T00:00:00.000Z',
          uid: 'uid-1',
          characters: [{
            id: 'char_test',
            name: '测试干员',
            evolvePhase: 2,
            level: 60,
            skills: [{ id: 'skchr_test_1', level: 2 }, { id: 'skchr_test_2', level: 0 }],
          }],
          training: null,
        },
      },
    })
    const view = renderWorkspace()
    await waitFor(() => expect(view.container.querySelector('[title="技能 1 · 技能 1：专二"]')).not.toBeNull())
    const card = await findCandidateButton()
    expect(card.getAttribute('data-rarity')).toBe('6')
    expect(card.querySelector('[data-profession-icon="CASTER"]')).not.toBeNull()
    expect(card.querySelector('[data-elite-icon="2"]')).not.toBeNull()

    await user.click(card)
    await waitFor(() => expect(document.body.textContent).toContain('已专二 (M2)'))
  })

  it('renders the mastery picker and empty queue', async () => {
    const view = renderWorkspace()
    await findCandidateButton()
    await screen.findByText('专精队列为空')

    expect(view.container.textContent).toContain('添加专精目标')
    expect(view.container.textContent).toContain('自动专精')
    expect(view.container.textContent).toContain('测试干员')
    expect(view.container.textContent).toContain('专精队列为空')
  })

  it('marks a queued skill and asks before removing a target', async () => {
    const user = userEvent.setup({ delay: null })
    mocks.getMasteryStatus.mockResolvedValue({
      success: true,
      data: {
        ...status,
        items: [queuedItem],
        counts: { total: 1, queued: 1, training: 0, blocked: 0, completed: 0 },
        nextActionableItem: queuedItem,
      },
    })
    const view = renderWorkspace()

    const candidateButton = await findCandidateButton()
    await user.click(candidateButton)
    await waitFor(() => expect(document.body.textContent).toContain('等待执行 · M0→M3'))
    expect(view.container.textContent).toContain('受阻通知')

    const targetDialog = await screen.findByRole('dialog', { name: '设置专精目标' })
    await user.click(within(targetDialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '设置专精目标' })).toBeNull())

    const removeButton = await screen.findByRole('button', { name: '移除 测试干员 · 测试技能一' })
    await user.click(removeButton)
    expect(mocks.removeMasteryTarget).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('移除专精目标')

    const confirmDialog = await screen.findByRole('alertdialog', { name: '移除专精目标' })
    await user.click(within(confirmDialog).getByRole('button', { name: '移除目标' }))
    await waitFor(() => expect(mocks.removeMasteryTarget).toHaveBeenCalledWith('char_test:1'))
  })

  it('shows the preflight loading note instead of a failure', async () => {
    mocks.getMasteryPreflight.mockReturnValue(new Promise(() => {}))
    const view = renderWorkspace()
    await screen.findByText('专精队列为空')

    expect(view.container.textContent).toContain('正在检查运行环境...')
    expect(view.container.textContent).not.toContain('专精运行前检查未通过')
  })

  it('opens the target dialog and adds a selected skill', async () => {
    const user = userEvent.setup({ delay: null })
    renderWorkspace()

    const candidateButton = await findCandidateButton()
    expect(candidateButton).toBeTruthy()

    await user.click(candidateButton)
    await waitFor(() => {
      expect(document.body.textContent).toContain('设置专精目标')
      expect(document.body.textContent).toContain('技能 1 · 测试技能一')
    })

    const targetDialog = await screen.findByRole('dialog', { name: '设置专精目标' })
    const addButton = within(targetDialog).getByRole('button', { name: /加入专精队列/ })
    expect(addButton).toBeTruthy()

    await user.click(addButton)
    await waitFor(() => expect(mocks.addMasteryTargets).toHaveBeenCalledTimes(1))

    const [items] = mocks.addMasteryTargets.mock.calls[0] as [Array<{ operatorId: string; skillIndex: number; targetLevel: number; declaredLevel: number }>]
    expect(items).toEqual([{ operatorId: 'char_test', skillIndex: 1, targetLevel: 3, declaredLevel: 0 }])
  })

  it('exposes a drag handle for every queue item', async () => {
    mocks.getMasteryStatus.mockResolvedValue({ success: true, data: buildStatus([queuedItem, secondQueuedItem]) })
    renderWorkspace()

    const firstHandle = await screen.findByLabelText('拖动排序 测试干员 · 测试技能一')
    const secondHandle = screen.getByLabelText('拖动排序 测试干员 · 测试技能二')

    expect(firstHandle.tagName).toBe('SPAN')
    expect(secondHandle.tagName).toBe('SPAN')
    expect(firstHandle.getAttribute('title')).toBe('拖动排序')
    expect(secondHandle.getAttribute('title')).toBe('拖动排序')
    expect(firstHandle.getAttribute('aria-disabled')).not.toBe('true')
    expect(secondHandle.getAttribute('aria-disabled')).not.toBe('true')
    expect(screen.getAllByLabelText(/^拖动排序 /)).toHaveLength(2)
  })

  it('keeps the up and down reorder buttons working', async () => {
    const user = userEvent.setup({ delay: null })
    const itemsById: Record<string, MasteryQueueItem> = {
      [queuedItem.id]: queuedItem,
      [secondQueuedItem.id]: secondQueuedItem,
    }
    let currentItems = [queuedItem, secondQueuedItem]
    mocks.getMasteryStatus.mockImplementation(async () => ({ success: true, data: buildStatus(currentItems) }))
    mocks.reorderMasteryTargets.mockImplementation(async (ids: string[]) => {
      currentItems = ids.flatMap((id, index) => {
        const item = itemsById[id]
        return item ? [{ ...item, order: index + 1 }] : []
      })
      return { success: true, data: { items: currentItems } }
    })
    renderWorkspace()

    const downButton = await screen.findByRole('button', { name: '下移 测试干员 · 测试技能一' })
    await user.click(downButton)
    await waitFor(() => expect(mocks.reorderMasteryTargets).toHaveBeenCalledWith(['char_test:2', 'char_test:1']))

    const upButton = await screen.findByRole('button', { name: '上移 测试干员 · 测试技能一' }) as HTMLButtonElement
    await waitFor(() => expect(upButton.disabled).toBe(false))
    await user.click(upButton)
    await waitFor(() => expect(mocks.reorderMasteryTargets).toHaveBeenLastCalledWith(['char_test:1', 'char_test:2']))
  })

  it('toggles autoCloseGame and omits manual start/resume buttons when idle', async () => {
    const user = userEvent.setup({ delay: null })
    renderWorkspace()

    const autoCloseSwitch = await screen.findByRole('switch', { name: '完成后关闭游戏' })
    expect(screen.queryByRole('switch', { name: '全自动托管' })).toBeNull()
    expect(screen.queryByRole('switch', { name: '重启自动续跑' })).toBeNull()
    expect(screen.queryByRole('button', { name: /开始专精队列|继续执行/ })).toBeNull()

    await user.click(autoCloseSwitch)
    await waitFor(() => expect(mocks.updateMasterySettings).toHaveBeenCalledWith({ autoCloseGame: false }))
  })

  it('shows per-skill mastery indicators on operator cards and disables M3 skills in target modal', async () => {
    const user = userEvent.setup({ delay: null })
    mocks.getMasteryCatalog.mockResolvedValue({
      success: true,
      data: {
        operators: [
          {
            ...candidate,
            skills: [
              { index: 1, skillId: 'skchr_test_1', name: '测试技能一', currentMastery: 0 },
              { index: 2, skillId: 'skchr_test_2', name: '测试技能二', currentMastery: 3 },
            ],
          },
        ],
        total: 1,
      },
    })
    mocks.getMasteryOperator.mockResolvedValue({
      success: true,
      data: {
        ...detail,
        skills: [
          {
            ...detail.skills[0],
            currentMastery: 0,
            spType: 'auto',
            skillType: 'manual',
            levelDetails: [
              { masteryLevel: 0, description: '攻击力+140%', spCost: 90, initSp: 60, duration: 26 },
              { masteryLevel: 3, description: '攻击力+200%', spCost: 90, initSp: 75, duration: 30 },
            ],
          },
          { ...detail.skills[1], currentMastery: 3 },
        ],
      },
    })
    renderWorkspace()

    const card = await findCandidateButton()
    expect(card.getAttribute('data-rarity')).toBe('6')
    expect(card.querySelector('[data-profession-icon="CASTER"]')).not.toBeNull()
    expect(card.querySelector('[data-elite-icon="2"]')).not.toBeNull()
    expect(card.querySelector('[title="技能 2 · 测试技能二：专三"]')).not.toBeNull()
    await user.click(card)

    const targetDialog = await screen.findByRole('dialog', { name: '设置专精目标' })
    expect(targetDialog.textContent).toContain('专三 · 已满')
    expect(targetDialog.textContent).toContain('未专精')
    expect(targetDialog.textContent).toContain('攻击力+200%')
    expect(targetDialog.textContent).toContain('自动回复 · 手动触发')
    expect(within(targetDialog).getByRole('group', { name: '技能 1 专精区间滑条' })).toBeTruthy()
    const previewGroup = within(targetDialog).getByRole('group', { name: '技能 1 等级预览' })
    await user.click(within(previewGroup).getByRole('button', { name: '7级' }))
    expect(targetDialog.textContent).toContain('攻击力+140%')
    const skill2Checkbox = within(targetDialog).getByRole('checkbox', { name: /技能 2/ }) as HTMLInputElement
    expect(skill2Checkbox.disabled).toBe(true)
  })

  it('shows live training room status, queued handoff time, batch clear completed, and mastery farming bridge', async () => {
    const user = userEvent.setup()
    const completedItem: MasteryQueueItem = {
      ...queuedItem,
      id: 'char_done:1',
      operatorId: 'char_done',
      operatorName: '冻河',
      skillName: '意欲呼啸之心',
      confirmedLevel: 3,
      targetLevel: 3,
      phase: 'completed',
      order: 1,
    }
    const waitingItem: MasteryQueueItem = {
      ...queuedItem,
      id: 'char_wait:1',
      operatorName: '玛恩纳',
      skillName: '未照耀的荣光',
      phase: 'queued',
      nextProbeAt: '2026-11-08T04:15:00.000Z',
      order: 2,
    }
    const blockedResourceItem: MasteryQueueItem = {
      ...queuedItem,
      id: 'char_test:1',
      operatorId: 'char_test',
      operatorName: '测试干员',
      skillIndex: 1,
      skillName: '测试技能一',
      phase: 'blocked',
      blocked: {
        code: 'AGENT_MASTERY_RESOURCE_INSUFFICIENT',
        message: '专精材料不足，且无法从仓库继续合成',
        retryable: true,
        at: '2026-11-08T00:00:00.000Z',
      },
      order: 3,
    }
    mocks.getMasteryStatus.mockResolvedValue({
      success: true,
      data: {
        ...status,
        campaign: {
          ...status.campaign,
          settings: { ...status.campaign.settings, autoFarmMaterials: true },
        },
        items: [completedItem, waitingItem, blockedResourceItem],
        counts: { total: 3, queued: 1, training: 0, blocked: 1, completed: 1 },
        autoFarm: {
          enabled: true,
          syncedStages: [{ stage: 'UR-8', times: 6, isActivity: true, activityName: '未许之地' }],
          closedStages: [{ stage: 'CA-5', times: 4 }],
          warnings: [],
        },
      },
    })
    mocks.getSklandStatus.mockResolvedValue({ success: true, data: { configured: true, characterCount: 1 } })
    mocks.getSklandSnapshot.mockResolvedValue({
      success: true,
      data: {
        available: true,
        snapshot: {
          fetchedAt: '2026-11-08T00:00:00.000Z',
          uid: '1',
          characters: [],
          training: { traineeId: 'char_other', traineeName: '歌蕾蒂娅', targetSkill: 2, remainSecs: 5400, slotState: 2 },
        },
      },
    })
    mocks.removeMasteryTarget.mockResolvedValue({ success: true })

    renderWorkspace()

    await waitFor(() => expect(document.body.textContent).toContain('训练室：歌蕾蒂娅 训练中 · 剩 1小时30分'))
    expect(document.body.textContent).toContain('预计接棒')
    expect(document.body.textContent).toContain('清理已完成 (1)')
    expect(document.body.textContent).toContain('自动补刷已接入每日作战')
    expect(document.body.textContent).toContain('UR-8 ×6 · 活动')
    expect(document.body.textContent).toContain('今日未开放（开放后自动加入）：CA-5 ×4')
    expect(screen.queryByRole('button', { name: '追加刷取关卡' })).toBeNull()

    // Toggling 缺料自动补刷并续跑专精 persists autoFarmMaterials setting
    const autoFarmSwitch = screen.getByRole('switch', { name: '缺料自动补刷并续跑专精' })
    await user.click(autoFarmSwitch)
    await waitFor(() => expect(mocks.updateMasterySettings).toHaveBeenCalledWith({ autoFarmMaterials: false }))

    // Clicking 清理已完成 removes completed item directly without danger confirmation dialog
    const clearBtn = screen.getByRole('button', { name: '清理已完成 (1)' })
    await user.click(clearBtn)
    await waitFor(() => expect(mocks.removeMasteryTarget).toHaveBeenCalledWith('char_done:1'))
  })
})
