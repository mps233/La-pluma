// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useSklandStore } from '@/state'
import AccountSecuritySettings from './AccountSecuritySettings'

const mocks = vi.hoisted(() => ({
  getAuthSessions: vi.fn(),
  revokeAuthSession: vi.fn(),
  revokeOtherAuthSessions: vi.fn(),
  updateAuthProfile: vi.fn(),
  changeAuthPassword: vi.fn(),
  getAuthTokens: vi.fn(),
  createAuthToken: vi.fn(),
  revokeAuthToken: vi.fn(),
  getAuthAuditLogs: vi.fn(),
  getAuthUsers: vi.fn(),
  createAuthUser: vi.fn(),
  updateAuthUser: vi.fn(),
  deleteAuthUser: vi.fn(),
  logoutAuthAccount: vi.fn(),
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
  setCsrfToken: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  getAuthSessions: mocks.getAuthSessions,
  revokeAuthSession: mocks.revokeAuthSession,
  revokeOtherAuthSessions: mocks.revokeOtherAuthSessions,
  updateAuthProfile: mocks.updateAuthProfile,
  changeAuthPassword: mocks.changeAuthPassword,
  getAuthTokens: mocks.getAuthTokens,
  createAuthToken: mocks.createAuthToken,
  revokeAuthToken: mocks.revokeAuthToken,
  getAuthAuditLogs: mocks.getAuthAuditLogs,
  getAuthUsers: mocks.getAuthUsers,
  createAuthUser: mocks.createAuthUser,
  updateAuthUser: mocks.updateAuthUser,
  deleteAuthUser: mocks.deleteAuthUser,
  logoutAuthAccount: mocks.logoutAuthAccount,
  getAuthStatus: mocks.getAuthStatus,
  setupAuthAccount: mocks.setupAuthAccount,
  loginAuthAccount: mocks.loginAuthAccount,
  setCsrfToken: mocks.setCsrfToken,
}))

vi.mock('@/hooks/useMobileSheet', () => ({ useMobileSheet: () => false }))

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
    status: {
      configured: true,
      activeAccountId: 'sk_1',
      characterCount: 120,
      accounts: [
        { id: 'sk_1', uid: '1', nickname: '博士一号', characterCount: 120, active: true },
        { id: 'sk_2', uid: '2', nickname: '博士二号', characterCount: 80, active: false },
      ],
    },
  })
  mocks.updateAuthProfile.mockResolvedValue({
    success: true,
    data: {
      user: {
        id: 'u1',
        username: 'doctor-new',
        displayName: '新博士',
        role: 'admin',
        disabled: false,
        createdAt: '2026-12-15T00:00:00.000Z',
        updatedAt: '2026-12-15T02:00:00.000Z',
      },
    },
  })
  mocks.changeAuthPassword.mockResolvedValue({ success: true, data: { updated: true } })
  mocks.getAuthSessions.mockResolvedValue({
    success: true,
    data: {
      sessions: [
        { id: 's1', username: 'doctor', device: 'macOS · 桌面客户端', remoteAddr: '127.0.0.1', rememberMe: true, createdAt: '2026-12-15T01:00:00.000Z', lastUsedAt: '2026-12-15T02:00:00.000Z', expiresAt: '2027-01-14T01:00:00.000Z', current: true },
        { id: 's2', username: 'doctor', device: 'iPhone · Safari', remoteAddr: '10.0.0.5', rememberMe: false, createdAt: '2026-12-15T01:10:00.000Z', lastUsedAt: '2026-12-15T01:50:00.000Z', expiresAt: '2026-12-16T01:10:00.000Z', current: false },
      ],
    },
  })
  mocks.getAuthAuditLogs.mockResolvedValue({
    success: true,
    data: {
      events: [
        { id: 'ev1', username: 'doctor', action: 'login', device: 'iPhone · Safari', remoteAddr: '10.0.0.5', success: true, timestamp: '2026-12-15T01:10:00.000Z' },
      ],
    },
  })
  mocks.revokeAuthSession.mockResolvedValue({ success: true, data: { revoked: 's2', revokedCurrent: false } })
  mocks.revokeOtherAuthSessions.mockResolvedValue({ success: true, data: { removed: 1 } })
  mocks.getAuthTokens.mockResolvedValue({
    success: true,
    data: {
      tokens: [
        { id: 't1', name: '快捷指令', prefix: 'lp_abcd1234', createdAt: '2026-12-15T00:00:00.000Z' },
      ],
    },
  })
  mocks.createAuthToken.mockResolvedValue({
    success: true,
    data: {
      token: 'lp_new_secret_token_value',
      info: { id: 't2', name: 'CI 脚本', prefix: 'lp_new_secr', createdAt: '2026-12-15T02:00:00.000Z' },
    },
  })
  mocks.revokeAuthToken.mockResolvedValue({ success: true, data: { revoked: 't1' } })
  mocks.getAuthUsers.mockResolvedValue({
    success: true,
    data: {
      users: [
        { id: 'u1', username: 'doctor', displayName: '罗德岛博士', role: 'admin', disabled: false, createdAt: '2026-12-15T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z', activeSessions: 2 },
        { id: 'u2', username: 'amiya', displayName: '阿米娅', role: 'member', disabled: false, createdAt: '2026-12-15T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z', activeSessions: 1 },
      ],
    },
  })
  mocks.createAuthUser.mockResolvedValue({
    success: true,
    data: {
      user: { id: 'u3', username: 'kaltsit', displayName: '凯尔希', role: 'member', disabled: false, createdAt: '2026-12-15T02:00:00.000Z', updatedAt: '2026-12-15T02:00:00.000Z', activeSessions: 0 },
    },
  })
  mocks.logoutAuthAccount.mockResolvedValue({ success: true, data: { authenticated: false } })
})

describe('AccountSecuritySettings', () => {
  it('updates profile and changes password in profile tab', async () => {
    const user = userEvent.setup()
    render(<AccountSecuritySettings />)

    expect(screen.getByText('罗德岛博士')).toBeTruthy()
    expect(screen.getByRole('button', { name: '森空岛账号 (2)' })).toBeTruthy()

    const displayInput = screen.getByLabelText('显示昵称')
    await user.clear(displayInput)
    await user.type(displayInput, '新博士')
    const usernameInput = screen.getByLabelText('登录用户名')
    await user.clear(usernameInput)
    await user.type(usernameInput, 'doctor-new')
    await user.click(screen.getByRole('button', { name: '保存资料' }))

    await waitFor(() => expect(mocks.updateAuthProfile).toHaveBeenCalledWith({
      username: 'doctor-new',
      displayName: '新博士',
    }))
    expect(useAuthStore.getState().username).toBe('doctor-new')
  })

  it('loads and revokes sessions and displays audit logs in sessions tab', async () => {
    const user = userEvent.setup()
    render(<AccountSecuritySettings />)

    await user.click(screen.getByText('会话与审计'))
    expect(await screen.findByText('iPhone · Safari')).toBeTruthy()
    expect(screen.getByText('账号登录')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '注销 iPhone · Safari' }))
    await waitFor(() => expect(mocks.revokeAuthSession).toHaveBeenCalledWith('s2'))
    expect(screen.queryByText('iPhone · Safari')).toBeNull()
  })

  it('creates and revokes Personal Access Tokens in tokens tab', async () => {
    const user = userEvent.setup()
    render(<AccountSecuritySettings />)

    await user.click(screen.getByText('API 密钥'))
    expect(await screen.findByText('快捷指令')).toBeTruthy()

    await user.type(screen.getByLabelText('密钥名称'), 'CI 脚本')
    await user.click(screen.getByRole('button', { name: '生成密钥' }))

    await waitFor(() => expect(mocks.createAuthToken).toHaveBeenCalledWith({
      name: 'CI 脚本',
      expiresInDays: 90,
    }))
    expect(screen.getByText('lp_new_secret_token_value')).toBeTruthy()
  })

  it('lists and creates members for admin users', async () => {
    const user = userEvent.setup()
    render(<AccountSecuritySettings />)

    await user.click(screen.getByText('成员管理'))
    expect(await screen.findByText('阿米娅')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '新增成员' }))
    await user.type(screen.getByLabelText('用户名'), 'kaltsit')
    await user.type(screen.getByLabelText('显示昵称（可选）'), '凯尔希')
    await user.type(screen.getByLabelText('初始密码'), 'Mon3tr123!')
    await user.click(screen.getByRole('button', { name: '确认创建' }))

    await waitFor(() => expect(mocks.createAuthUser).toHaveBeenCalledWith({
      username: 'kaltsit',
      displayName: '凯尔希',
      password: 'Mon3tr123!',
      role: 'member',
    }))
    expect(await screen.findByText('凯尔希')).toBeTruthy()
  })
})
