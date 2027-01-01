import { describe, expect, it } from 'vitest'
import { buildDashboardFeed, extractScheduleEvents } from './dashboardFeed'

describe('extractScheduleEvents', () => {
  it('extracts non-fight action summaries and task errors from schedule lastResult', () => {
    const events = extractScheduleEvents({
      taskResults: [
        { id: 't1', name: '基建换班', state: 'succeeded', finishedAt: '2026-12-22T01:30:00.000Z' },
        { id: 't2', name: '公开招募', state: 'failed', finishedAt: '2026-12-22T01:35:00.000Z' },
      ],
      actions: [
        { task: '刷图', action: 'fight', status: 'success', stage: '1-7', times: 3, dropCount: 2 },
        { task: '基建换班', action: 'infrast', status: 'success', rewardCollected: true, rotationApplied: true },
        { task: '信用收支', action: 'mall', status: 'success', visitedCount: 10, creditCollected: true },
      ],
      errors: [
        { task: '公开招募', error: '未识别到公招界面' },
      ],
    })

    expect(events.map(e => ({ badge: e.badge, tone: e.tone, title: e.title }))).toEqual([
      { badge: '异常', tone: 'danger', title: '公开招募' },
      { badge: '基建', tone: 'success', title: '基建完成' },
      { badge: '信用', tone: 'success', title: '信用收支完成' },
    ])
    expect(events[0]?.detail).toBe('未识别到公招界面')
    expect(events[1]?.timestamp).toBe('2026-12-22T01:30:00.000Z')
    expect(events[1]?.detail).toContain('收取产物')
    expect(events[2]?.detail).toContain('访问 10 位好友')
  })
})

describe('buildDashboardFeed', () => {
  it('formats copilot clears, fight drops, schedule events, and live runs cleanly', () => {
    const entries = buildDashboardFeed({
      drops: [
        {
          stage: 'UR-8',
          items: '作业通关',
          source: 'copilot',
          mode: 'raid',
          times: 1,
          sanity: 18,
          timestamp: '2026-12-22T01:40:00.000Z',
        },
        {
          stage: 'OS-9',
          items: '化合切削液×2',
          itemDetails: [{ name: '化合切削液', count: 2, iconId: '31053' }],
          source: 'fight',
          times: 2,
          sanity: 36,
          timestamp: '2026-12-22T01:50:00.000Z',
        },
      ],
      schedule: {
        isRunning: true,
        currentTask: '收取信用',
        currentStep: 2,
        totalSteps: 5,
        events: [
          {
            id: 'sched-action-infrast',
            badge: '基建',
            title: '基建完成',
            detail: '收取产物 · 完成换班',
            tone: 'success',
            timestamp: '2026-12-22T01:20:00.000Z',
          },
        ],
      },
      activeRun: null,
      lastRun: null,
      masteryStatus: null,
      masteryOutcome: null,
    })

    // Live schedule entry pinned first
    expect(entries[0]).toMatchObject({
      badge: '运行',
      title: '收取信用',
      live: true,
      target: 'automation',
    })

    // Timed entries sorted newest-first: OS-9 (01:50) -> UR-8 (01:40) -> 基建 (01:20)
    expect(entries[1]).toMatchObject({
      badge: '掉落',
      title: 'OS-9',
      meta: '2 次 · 36 理智',
      target: 'drops',
    })
    expect(entries[1]?.itemDetails).toHaveLength(1)

    expect(entries[2]).toMatchObject({
      badge: '作业',
      tone: 'success',
      title: 'UR-8',
      modeBadge: '突袭',
      detail: '作业通关 · 18 理智',
      target: 'combat',
    })

    expect(entries[3]).toMatchObject({
      badge: '基建',
      title: '基建完成',
      target: 'automation',
    })
    expect(entries).toHaveLength(4)
  })

  it('never shows 暂无材料明细 for empty fight records', () => {
    const entries = buildDashboardFeed({
      drops: [{ stage: '1-7', items: '暂无材料明细', source: 'fight', sanity: 6 }],
      schedule: { isRunning: false },
      activeRun: null,
      lastRun: null,
      masteryStatus: null,
      masteryOutcome: null,
    })

    expect(entries).toHaveLength(1)
    expect(entries[0]?.detail).toBe('刷图完成 · 6 理智')
    expect(entries[0]?.detail).not.toContain('暂无材料明细')
  })

  it('prefers live activeRun progress over stale scheduleSummary snapshot', () => {
    const entries = buildDashboardFeed({
      drops: [],
      schedule: {
        isRunning: true,
        currentTask: '理智作战',
        currentStep: 2,
        totalSteps: 7,
        message: '正在执行: 理智作战 (2/7)',
      },
      activeRun: {
        runId: 'run-live-6',
        operationId: 'execute_schedule',
        state: 'running',
        progress: {
          currentTask: '领取奖励',
          currentStep: 6,
          totalSteps: 7,
          message: '正在执行: 领取奖励 (6/7)',
        },
      },
      lastRun: null,
      masteryStatus: null,
      masteryOutcome: null,
    })

    expect(entries[0]).toMatchObject({
      badge: '运行',
      title: '领取奖励',
      detail: '第 6/7 步',
      live: true,
      target: 'automation',
    })
  })

  it('uses dedicated mastery tone for live mastery queue entries', () => {
    const entries = buildDashboardFeed({
      drops: [],
      schedule: { isRunning: false },
      activeRun: null,
      lastRun: null,
      masteryStatus: {
        campaign: {
          status: 'running',
          activeItemId: 'm1',
          activeStepRunId: null,
          settings: { probeIntervalMinutes: 60, onItemBlocked: 'skip', autoStartGame: true, notifyOnComplete: true, notifyOnBlocked: true },
          clientProfileId: 'default',
          clientType: 'Official',
          startedAt: '2026-12-22T01:00:00.000Z',
          pausedReason: null,
          updatedAt: '2026-12-22T01:00:00.000Z',
        },
        activeItem: {
          id: 'm1',
          operatorId: 'char_1035_wisdel',
          operatorName: '维什戴尔',
          role: 'Sniper',
          skillIndex: 3,
          skillId: 'skchr_wisdel_3',
          skillName: '爆裂黎明',
          targetLevel: 3,
          declaredLevel: 0,
          confirmedLevel: 1,
          levelVerified: true,
          startedLevel: 2,
          phase: 'training',
          enabled: true,
          order: 0,
          verifyCount: 1,
          attempts: 1,
          consecutiveFailures: 0,
          lastErrorCode: null,
          lastOutcome: null,
          trainingStartedAt: '2026-12-22T01:00:00.000Z',
          nextProbeAt: '2026-12-22T02:00:00.000Z',
          probeBackoffIndex: 0,
          blocked: null,
          activeRunId: null,
          lastRunId: null,
          recovery: null,
          addedAt: '2026-12-22T01:00:00.000Z',
          updatedAt: '2026-12-22T01:00:00.000Z',
          completedAt: null,
          skippedAt: null,
        },
        nextActionableItem: null,
        items: [],
        counts: { total: 1, queued: 0, training: 1, blocked: 0, completed: 0 },
      },
      masteryOutcome: null,
    })

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      badge: '专精',
      tone: 'mastery',
      title: '维什戴尔 · 爆裂黎明',
      detail: 'M2 训练中',
      live: true,
      target: 'training',
    })
  })
})
