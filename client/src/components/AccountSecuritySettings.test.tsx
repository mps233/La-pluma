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
  updateAuthAccount: vi.fn(),
  logoutAuthAccount: vi.fn(),
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  getAuthSessions: mocks.getAuthSessions,
  revokeAuthSession: mocks.revokeAuthSession,
  revokeOtherAuthSessions: mocks.revokeOtherAuthSessions,
  updateAuthAccount: mocks.updateAuthAccount,
  logoutAuthAccount: mocks.logoutAuthAccount,
  getAuthStatus: mocks.getAuthStatus,
  setupAuthAccount: mocks.setupAuthAccount,
  loginAuthAccount: mocks.loginAuthAccount,
}))

vi.mock('@/hooks/useMobileSheet', () => ({ useMobileSheet: () => false }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  useAuthStore.setState({
    checked: true,
    initialized: true,
    authenticated: true,
    username: 'doctor',
    currentSessionId: 's1',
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
  mocks.getAuthSessions.mockResolvedValue({
    success: true,
    data: {
      sessions: [
        { id: 's1', username: 'doctor', device: 'macOS · 桌面客户端', remoteAddr: '127.0.0.1', createdAt: '2026-12-15T01:00:00.000Z', lastUsedAt: '2026-12-15T02:00:00.000Z', expiresAt: '2027-01-14T01:00:00.000Z', current: true },
        { id: 's2', username: 'doctor', device: 'iPhone · Safari', remoteAddr: '10.0.0.5', createdAt: '2026-12-15T01:10:00.000Z', lastUsedAt: '2026-12-15T01:50:00.000Z', expiresAt: '2027-01-14T01:10:00.000Z', current: false },
      ],
    },
  })
  mocks.revokeAuthSession.mockResolvedValue({ success: true, data: { revoked: 's2', revokedCurrent: false } })
  mocks.revokeOtherAuthSessions.mockResolvedValue({ success: true, data: { removed: 1 } })
  mocks.updateAuthAccount.mockResolvedValue({ success: true, data: { initialized: true, authenticated: true, username: 'doctor-new' } })
  mocks.logoutAuthAccount.mockResolvedValue({ success: true, data: { authenticated: false } })
})

describe('AccountSecuritySettings', () => {
  it('shows active project username, bound Skland count, and revokes another session', async () => {
    const user = userEvent.setup()
    render(<AccountSecuritySettings />)

    expect(screen.getByText('doctor')).toBeTruthy()
    expect(screen.getByRole('button', { name: '森空岛账号 (2)' })).toBeTruthy()
    expect(await screen.findByText('iPhone · Safari')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '注销 iPhone · Safari' }))
    await waitFor(() => expect(mocks.revokeAuthSession).toHaveBeenCalledWith('s2'))
    expect(screen.queryByText('iPhone · Safari')).toBeNull()
  })

  it('updates username/password after verifying current password', async () => {
    const user = userEvent.setup()
    render(<AccountSecuritySettings />)

    await user.click(screen.getByRole('button', { name: '修改密码' }))
    await user.type(screen.getByLabelText('当前密码'), 'oldpass1')
    await user.type(screen.getByLabelText('新用户名（可选）'), 'doctor-new')
    await user.click(screen.getByRole('button', { name: '保存修改' }))

    await waitFor(() => expect(mocks.updateAuthAccount).toHaveBeenCalledWith({
      currentPassword: 'oldpass1',
      username: 'doctor-new',
    }))
    expect(useAuthStore.getState().username).toBe('doctor-new')
  })
})
