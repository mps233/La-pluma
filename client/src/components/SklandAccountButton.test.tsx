// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSklandStore } from '@/state'
import SklandAccountButton from './SklandAccountButton'

const mocks = vi.hoisted(() => ({
  getSklandStatus: vi.fn(),
  getSklandSnapshot: vi.fn(),
  loginSkland: vi.fn(),
  saveSklandCredentials: vi.fn(),
  clearSklandCredentials: vi.fn(),
  removeSklandAccount: vi.fn(),
  syncSkland: vi.fn(),
  selectSklandAccount: vi.fn(),
  selectSklandUid: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  getSklandStatus: mocks.getSklandStatus,
  getSklandSnapshot: mocks.getSklandSnapshot,
  loginSkland: mocks.loginSkland,
  saveSklandCredentials: mocks.saveSklandCredentials,
  clearSklandCredentials: mocks.clearSklandCredentials,
  removeSklandAccount: mocks.removeSklandAccount,
  syncSkland: mocks.syncSkland,
  selectSklandAccount: mocks.selectSklandAccount,
  selectSklandUid: mocks.selectSklandUid,
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
  logoutAuthAccount: vi.fn(),
  setCsrfToken: vi.fn(),
}))

vi.mock('@/services/operatorQuotes', () => ({
  getOperatorAvatarUrl: (id: string) => `/api/maa-assets/avatar/${id}`,
}))

vi.mock('@/hooks/useMobileSheet', () => ({
  useMobileSheet: () => false,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    media: '',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })
  useSklandStore.setState({
    status: null,
    snapshot: null,
    initialized: false,
    pending: null,
    error: null,
    accountModalOpen: false,
    lastSyncedRevision: 0,
  })
  mocks.getSklandStatus.mockResolvedValue({ success: true, data: { configured: false, characterCount: 0 } })
  mocks.getSklandSnapshot.mockResolvedValue({ success: true, data: { available: false, snapshot: null } })
  mocks.loginSkland.mockResolvedValue({
    success: true,
    data: { configured: true, activeAccountId: 'sk_1', uid: 'uid-1', channel: '官服', nickname: '博士', characterCount: 0, autoRefresh: true },
  })
  mocks.syncSkland.mockResolvedValue({
    success: true,
    data: {
      configured: true,
      activeAccountId: 'sk_1',
      uid: 'uid-1',
      channel: '官服',
      nickname: '博士',
      characterCount: 180,
      itemCount: 95,
      autoRefresh: true,
      profile: { level: 120, secretaryCharId: 'char_002_amiya' },
      sanity: { current: 110, max: 135, reportAt: '2026-12-11T04:00:00.000Z' },
      bindings: [
        { uid: 'uid-1', channelName: '官服', nickname: '博士', isOfficial: true, isDefault: true },
        { uid: 'uid-2', channelName: 'B服', nickname: '小号', isOfficial: false },
      ],
    },
  })
  mocks.selectSklandAccount.mockResolvedValue({
    success: true,
    data: {
      configured: true,
      activeAccountId: 'sk_2',
      uid: 'uid-2',
      channel: 'B服',
      nickname: '博士二号',
      characterCount: 52,
      itemCount: 40,
      autoRefresh: false,
      accounts: [
        { id: 'sk_1', uid: 'uid-1', channel: '官服', nickname: '博士一号', characterCount: 180, active: false },
        { id: 'sk_2', uid: 'uid-2', channel: 'B服', nickname: '博士二号', characterCount: 52, active: true },
      ],
    },
  })
  mocks.selectSklandUid.mockResolvedValue({
    success: true,
    data: {
      configured: true,
      uid: 'uid-2',
      channel: 'B服',
      nickname: '小号',
      characterCount: 52,
      itemCount: 40,
      autoRefresh: true,
    },
  })
  mocks.removeSklandAccount.mockResolvedValue({ success: true, data: { configured: false, characterCount: 0 } })
  mocks.clearSklandCredentials.mockResolvedValue({ success: true })
})

describe('SklandAccountButton and SklandAccountModal', () => {
  it('opens the bind modal and signs in with phone and password', async () => {
    const user = userEvent.setup()
    render(<SklandAccountButton />)

    const trigger = await screen.findByRole('button', { name: '绑定森空岛账号' })
    await user.click(trigger)

    await screen.findByPlaceholderText('森空岛账号手机号')
    await user.type(screen.getByPlaceholderText('森空岛账号手机号'), '13800138000')
    await user.type(screen.getByPlaceholderText('森空岛账号密码'), 'secret-pass')
    await user.click(screen.getByRole('button', { name: '登录并同步' }))

    await waitFor(() => {
      expect(mocks.loginSkland).toHaveBeenCalledWith('13800138000', 'secret-pass', undefined, undefined)
      expect(mocks.syncSkland).toHaveBeenCalledTimes(1)
    })
    expect(useSklandStore.getState().lastSyncedRevision).toBe(1)
  })

  it('displays doctor avatar, profile details, and switches between multiple bound accounts', async () => {
    const user = userEvent.setup()
    mocks.getSklandStatus.mockResolvedValue({
      success: true,
      data: {
        configured: true,
        activeAccountId: 'sk_1',
        uid: 'uid-1',
        channel: '官服',
        nickname: '博士一号',
        characterCount: 180,
        itemCount: 95,
        autoRefresh: true,
        profile: { level: 120, secretaryCharId: 'char_002_amiya' },
        sanity: { current: 110, max: 135, reportAt: '2026-12-11T04:00:00.000Z' },
        accounts: [
          { id: 'sk_1', uid: 'uid-1', channel: '官服', nickname: '博士一号', characterCount: 180, sanity: { current: 110, max: 135, reportAt: '' }, active: true },
          { id: 'sk_2', uid: 'uid-2', channel: 'B服', nickname: '博士二号', characterCount: 52, sanity: { current: 65, max: 135, reportAt: '' }, active: false },
        ],
      },
    })

    render(<SklandAccountButton />)

    const trigger = await screen.findByRole('button', { name: '博士一号（森空岛账号 · 共 2 个）' })
    expect(trigger.querySelector('img')?.getAttribute('src')).toBe('/api/maa-assets/avatar/char_002_amiya')

    await user.click(trigger)
    expect(await screen.findByText('Lv.120')).toBeTruthy()
    expect(screen.getByText('110 / 135')).toBeTruthy()
    expect(screen.getByText('博士二号')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /^博士二号/ }))
    await waitFor(() => expect(mocks.selectSklandAccount).toHaveBeenCalledWith('sk_2'))
  })
})
