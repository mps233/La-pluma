// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useSklandStore } from '@/state'
import SetupWizard from './SetupWizard'

const mocks = vi.hoisted(() => ({
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
  logoutAuthAccount: vi.fn(),
  setCsrfToken: vi.fn(),
  getSklandStatus: vi.fn(),
  getSklandSnapshot: vi.fn(),
  loginSkland: vi.fn(),
  saveSklandCredentials: vi.fn(),
  syncSkland: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  getAuthStatus: mocks.getAuthStatus,
  setupAuthAccount: mocks.setupAuthAccount,
  loginAuthAccount: mocks.loginAuthAccount,
  logoutAuthAccount: mocks.logoutAuthAccount,
  setCsrfToken: mocks.setCsrfToken,
  getSklandStatus: mocks.getSklandStatus,
  getSklandSnapshot: mocks.getSklandSnapshot,
  loginSkland: mocks.loginSkland,
  saveSklandCredentials: mocks.saveSklandCredentials,
  syncSkland: mocks.syncSkland,
}))

vi.mock('./backgrounds/AsciiFieldBackdrop', () => ({ default: () => null }))
vi.mock('./ThemeToggle', () => ({ default: () => <button type="button">切换主题</button> }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  useAuthStore.setState({
    checked: true,
    initialized: false,
    authenticated: false,
    user: null,
    username: null,
    currentSessionId: null,
    csrfToken: null,
    setupStep: 'account',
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
})

describe('SetupWizard', () => {
  it('validates step 1, creates first admin account, advances to step 2, and allows skipping Skland binding', async () => {
    const user = userEvent.setup()
    mocks.setupAuthAccount.mockResolvedValue({
      success: true,
      data: {
        initialized: true,
        authenticated: true,
        user: {
          id: 'u-admin',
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
      },
    })

    render(<SetupWizard />)
    expect(screen.getByRole('heading', { name: '初始化 La Pluma' })).toBeTruthy()

    await user.type(screen.getByLabelText('管理员用户名'), 'doctor')
    await user.type(screen.getByLabelText('显示昵称（可选）'), '罗德岛博士')
    await user.type(screen.getByLabelText('密码'), 'StrongPass1!')
    await user.type(screen.getByLabelText('确认密码'), 'Mismatch1!')
    await user.click(screen.getByRole('button', { name: '创建管理员并继续' }))

    expect(screen.getByRole('alert').textContent).toContain('两次输入的密码不一致')
    expect(mocks.setupAuthAccount).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('确认密码'))
    await user.type(screen.getByLabelText('确认密码'), 'StrongPass1!')
    await user.click(screen.getByRole('button', { name: '创建管理员并继续' }))

    await waitFor(() => expect(mocks.setupAuthAccount).toHaveBeenCalledWith({
      username: 'doctor',
      displayName: '罗德岛博士',
      password: 'StrongPass1!',
      rememberMe: true,
    }))
    expect(useAuthStore.getState().setupStep).toBe('skland')

    expect(await screen.findByRole('heading', { name: '关联森空岛账号' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '稍后在用户中心绑定，直接进入' }))
    expect(useAuthStore.getState().setupStep).toBeNull()
  })
})
