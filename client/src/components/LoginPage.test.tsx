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
}))

vi.mock('@/services/api', () => ({
  getAuthStatus: mocks.getAuthStatus,
  setupAuthAccount: mocks.setupAuthAccount,
  loginAuthAccount: mocks.loginAuthAccount,
  logoutAuthAccount: mocks.logoutAuthAccount,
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
    username: null,
    currentSessionId: null,
    pending: false,
    error: null,
  })
})

describe('LoginPage', () => {
  it('renders setup mode when uninitialized and validates password confirmation', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ initialized: false })
    mocks.setupAuthAccount.mockResolvedValue({
      success: true,
      data: { initialized: true, authenticated: true, username: 'doctor', currentSessionId: 's1' },
    })

    render(<LoginPage />)
    expect(screen.getByRole('heading', { name: '创建 La Pluma 账号' })).toBeTruthy()

    await user.type(screen.getByLabelText('用户名'), 'doctor')
    await user.type(screen.getByLabelText('密码'), 'pass1234')
    await user.type(screen.getByLabelText('确认密码'), 'different')
    await user.click(screen.getByRole('button', { name: '创建并登录' }))

    expect(screen.getByRole('alert').textContent).toContain('两次输入的密码不一致')
    expect(mocks.setupAuthAccount).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('确认密码'))
    await user.type(screen.getByLabelText('确认密码'), 'pass1234')
    await user.click(screen.getByRole('button', { name: '创建并登录' }))

    await waitFor(() => expect(mocks.setupAuthAccount).toHaveBeenCalledWith('doctor', 'pass1234'))
    expect(useAuthStore.getState().authenticated).toBe(true)
    expect(useAuthStore.getState().username).toBe('doctor')
  })

  it('submits username and password in login mode', async () => {
    const user = userEvent.setup()
    mocks.loginAuthAccount.mockResolvedValue({
      success: true,
      data: { initialized: true, authenticated: true, username: 'admin', currentSessionId: 's2' },
    })

    render(<LoginPage />)
    expect(screen.getByRole('heading', { name: '登录 La Pluma' })).toBeTruthy()

    await user.type(screen.getByLabelText('用户名'), 'admin')
    await user.type(screen.getByLabelText('密码'), 'secret123')
    await user.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => expect(mocks.loginAuthAccount).toHaveBeenCalledWith('admin', 'secret123'))
    expect(useAuthStore.getState().authenticated).toBe(true)
  })
})
