// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/state'
import LoginPage from './LoginPage'

const mocks = vi.hoisted(() => ({
  getAuthStatus: vi.fn(),
  setupAuthAccount: vi.fn(),
  loginAuthAccount: vi.fn(),
  logoutAuthAccount: vi.fn(),
  setCsrfToken: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  getAuthStatus: mocks.getAuthStatus,
  setupAuthAccount: mocks.setupAuthAccount,
  loginAuthAccount: mocks.loginAuthAccount,
  logoutAuthAccount: mocks.logoutAuthAccount,
  setCsrfToken: mocks.setCsrfToken,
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
    initialized: true,
    authenticated: false,
    user: null,
    username: null,
    currentSessionId: null,
    csrfToken: null,
    setupStep: null,
    pending: false,
    error: null,
  })
})

describe('LoginPage', () => {
  it('submits username, password, and rememberMe option and supports password visibility toggle', async () => {
    const user = userEvent.setup()
    mocks.loginAuthAccount.mockResolvedValue({
      success: true,
      data: {
        initialized: true,
        authenticated: true,
        user: {
          id: 'u1',
          username: 'admin',
          displayName: '管理员',
          role: 'admin',
          disabled: false,
          createdAt: '2026-12-15T00:00:00.000Z',
          updatedAt: '2026-12-15T00:00:00.000Z',
        },
        username: 'admin',
        currentSessionId: 's2',
        csrfToken: 'csrf-123',
      },
    })

    render(<LoginPage />)
    expect(screen.getByRole('heading', { name: '登录 La Pluma' })).toBeTruthy()

    const passwordInput = screen.getByLabelText('密码')
    expect(passwordInput.getAttribute('type')).toBe('password')
    await user.click(screen.getByRole('button', { name: '显示密码' }))
    expect(passwordInput.getAttribute('type')).toBe('text')

    await user.type(screen.getByLabelText('用户名'), 'admin')
    await user.type(passwordInput, 'secret123')
    await user.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => expect(mocks.loginAuthAccount).toHaveBeenCalledWith({
      username: 'admin',
      password: 'secret123',
      rememberMe: true,
    }))
    expect(useAuthStore.getState().authenticated).toBe(true)
    expect(useAuthStore.getState().user?.role).toBe('admin')
    expect(mocks.setCsrfToken).toHaveBeenCalledWith('csrf-123')
  })

  it('reveals CLI password recovery hint when requested', async () => {
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.click(screen.getByRole('button', { name: '忘记密码？' }))
    expect(screen.getByText(/reset-password/)).toBeTruthy()
  })
})
