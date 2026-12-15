// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSklandStore } from '@/state'
import { computeLiveSanity } from '@/utils/sklandSanity'
import DashboardDoctorStrip from './DashboardDoctorStrip'

const mocks = vi.hoisted(() => ({
  syncSkland: vi.fn(),
  getSklandStatus: vi.fn(),
  getSklandSnapshot: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  syncSkland: mocks.syncSkland,
  getSklandStatus: mocks.getSklandStatus,
  getSklandSnapshot: mocks.getSklandSnapshot,
  clearSklandCredentials: vi.fn(),
  loginSkland: vi.fn(),
  removeSklandAccount: vi.fn(),
  saveSklandCredentials: vi.fn(),
  selectSklandAccount: vi.fn(),
  selectSklandUid: vi.fn(),
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
  logoutAuthAccount: vi.fn(),
  setCsrfToken: vi.fn(),
}))

vi.mock('@/services/operatorQuotes', () => ({
  getOperatorAvatarUrl: (id: string) => `/api/maa-assets/avatar/${id}`,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  useSklandStore.setState({
    status: null,
    snapshot: null,
    initialized: true,
    pending: null,
    error: null,
    accountModalOpen: false,
    lastSyncedRevision: 0,
  })
  mocks.syncSkland.mockResolvedValue({ success: true, data: { configured: true, characterCount: 200 } })
  mocks.getSklandStatus.mockResolvedValue({ success: true, data: { configured: true, characterCount: 200 } })
  mocks.getSklandSnapshot.mockResolvedValue({ success: true, data: { available: false, snapshot: null } })
})

describe('computeLiveSanity', () => {
  it('extrapolates live sanity from completeRecoveryTime', () => {
    const nowMs = Date.parse('2026-12-15T10:00:00.000Z')
    // 10 points missing = 3600s remaining -> current should be 125/135
    const reading = computeLiveSanity({
      current: 100,
      max: 135,
      reportAt: '2026-12-15T07:30:00.000Z',
      completeRecoveryTime: Math.floor(nowMs / 1000) + 3600,
    }, nowMs)

    expect(reading).not.toBeNull()
    expect(reading?.current).toBe(125)
    expect(reading?.max).toBe(135)
    expect(reading?.isFull).toBe(false)
    expect(reading?.isHigh).toBe(true)
    expect(reading?.remainSecs).toBe(3600)
  })

  it('marks sanity full when completeRecoveryTime has passed', () => {
    const nowMs = Date.parse('2026-12-15T12:00:00.000Z')
    const reading = computeLiveSanity({
      current: 120,
      max: 135,
      reportAt: '2026-12-15T08:00:00.000Z',
      completeRecoveryTime: Math.floor(nowMs / 1000) - 60,
    }, nowMs)

    expect(reading?.current).toBe(135)
    expect(reading?.isFull).toBe(true)
    expect(reading?.remainSecs).toBe(0)
  })
})

describe('DashboardDoctorStrip', () => {
  it('shows a bind prompt when Skland is not configured and opens the account modal on click', async () => {
    const user = userEvent.setup()
    render(<DashboardDoctorStrip />)

    await user.click(screen.getByRole('button', { name: /关联森空岛账号/ }))
    expect(useSklandStore.getState().accountModalOpen).toBe(true)
  })

  it('displays doctor profile, live sanity bar, pulse chips, and triggers Skland sync', async () => {
    const user = userEvent.setup()
    const nowSec = Math.floor(Date.now() / 1000)
    useSklandStore.setState({
      status: {
        configured: true,
        uid: '71345635',
        channel: '官服',
        nickname: '喵帕斯',
        characterCount: 280,
        profile: { level: 120, secretaryCharId: 'char_002_amiya', mainStageProgress: '17-18' },
        sanity: { current: 110, max: 135, reportAt: new Date().toISOString(), completeRecoveryTime: nowSec + 25 * 360 },
        routine: { dailyCurrent: 100, dailyTotal: 100, weeklyCurrent: 800, weeklyTotal: 1000 },
        campaign: { current: 1800, total: 1800 },
        building: { laborCurrent: 180, laborMax: 200, tiredCount: 2, recruitReady: 1, recruitTotal: 4, clueBoardCount: 5, hireRefreshCount: 3 },
        training: { traineeName: '缪尔赛思', targetSkill: 3, remainSecs: 3600, slotState: 1 },
      },
    })

    render(<DashboardDoctorStrip />)

    expect(screen.getByText('喵帕斯')).toBeTruthy()
    expect(screen.getByText('Lv.120')).toBeTruthy()
    expect(screen.getByText('官服')).toBeTruthy()
    expect(screen.getByText('UID 71345635')).toBeTruthy()
    expect(screen.getByText('主线 17-18')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: '当前理智' }).getAttribute('aria-valuenow')).toBe('110')
    expect(screen.getByText('100/100')).toBeTruthy()
    expect(screen.getByText('1800/1800')).toBeTruthy()
    expect(screen.getByText('疲劳干员')).toBeTruthy()
    expect(screen.getByText('公招可领')).toBeTruthy()
    expect(screen.getByText(/训练室 · 缪尔赛思/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '同步森空岛状态' }))
    await waitFor(() => expect(mocks.syncSkland).toHaveBeenCalledTimes(1))
  })
})
