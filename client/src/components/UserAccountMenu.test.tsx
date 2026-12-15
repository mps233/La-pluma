// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useSklandStore, useUIStore } from '@/state'
import UserAccountMenu from './UserAccountMenu'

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
  logoutAuthAccount: vi.fn(),
  setCsrfToken: vi.fn(),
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
  logoutAuthAccount: mocks.logoutAuthAccount,
  setCsrfToken: mocks.setCsrfToken,
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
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
  useAuthStore.setState({
    checked: true,
    initialized: true,
    authenticated: true,
    user: {
      id: 'u1',
      username: 'doctor',
      displayName: '罗德岛博士',
      role: 'admin',
      disabled: false,
      createdAt: '2026-12-15T00:00:00.000Z',
      updatedAt: '2026-12-15T00:00:00.000Z',
    },
    username: 'doctor',
    currentSessionId: 's1',
    csrfToken: 'csrf-1',
    setupStep: null,
    pending: false,
    error: null,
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
  useUIStore.setState({ activeTab: 'dashboard' })
  mocks.getSklandStatus.mockResolvedValue({
    success: true,
    data: {
      configured: true,
      activeAccountId: 'sk_1',
      uid: 'uid-1',
      channel: '官服',
      nickname: '博士一号',
      characterCount: 180,
      profile: { level: 120, secretaryCharId: 'char_002_amiya' },
      sanity: { current: 110, max: 135, reportAt: '2026-12-15T00:00:00.000Z' },
      accounts: [
        { id: 'sk_1', uid: 'uid-1', channel: '官服', nickname: '博士一号', characterCount: 180, sanity: { current: 110, max: 135, reportAt: '' }, active: true },
        { id: 'sk_2', uid: 'uid-2', channel: 'B服', nickname: '博士二号', characterCount: 50, sanity: { current: 60, max: 135, reportAt: '' }, active: false },
      ],
    },
  })
  mocks.getSklandSnapshot.mockResolvedValue({ success: true, data: { available: false, snapshot: null } })
  mocks.selectSklandAccount.mockResolvedValue({
    success: true,
    data: {
      configured: true,
      activeAccountId: 'sk_2',
      uid: 'uid-2',
      channel: 'B服',
      nickname: '博士二号',
      characterCount: 50,
      accounts: [
        { id: 'sk_1', uid: 'uid-1', channel: '官服', nickname: '博士一号', characterCount: 180, active: false },
        { id: 'sk_2', uid: 'uid-2', channel: 'B服', nickname: '博士二号', characterCount: 50, active: true },
      ],
    },
  })
  mocks.logoutAuthAccount.mockResolvedValue({ success: true, data: { authenticated: false } })
})

describe('UserAccountMenu', () => {
  it('shows current La Pluma user info, switches bound Skland account, and navigates to security settings', async () => {
    const user = userEvent.setup()
    render(<UserAccountMenu />)

    const trigger = await screen.findByRole('button', { name: '罗德岛博士（账号菜单）' })
    await user.click(trigger)

    expect(screen.getByText('罗德岛博士')).toBeTruthy()
    expect(screen.getByText('@doctor')).toBeTruthy()
    expect(screen.getByText('管理员')).toBeTruthy()

    await user.click(screen.getByRole('menuitemradio', { name: /博士二号/ }))
    await waitFor(() => expect(mocks.selectSklandAccount).toHaveBeenCalledWith('sk_2'))

    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: '账号、安全与成员设置' }))
    expect(useUIStore.getState().activeTab).toBe('config')
  })

  it('opens Skland manager modal and confirms project logout', async () => {
    const user = userEvent.setup()
    render(<UserAccountMenu />)

    const trigger = await screen.findByRole('button', { name: '罗德岛博士（账号菜单）' })
    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: '管理森空岛账号' }))
    expect(useSklandStore.getState().accountModalOpen).toBe(true)

    useSklandStore.setState({ accountModalOpen: false })
    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: '退出登录' }))
    await user.click(screen.getByRole('button', { name: '退出登录' }))

    await waitFor(() => expect(mocks.logoutAuthAccount).toHaveBeenCalledTimes(1))
    expect(useAuthStore.getState().authenticated).toBe(false)
  })
})
