import { create } from 'zustand'
import {
  getAuthStatus,
  loginAuthAccount,
  logoutAuthAccount,
  setupAuthAccount,
} from '@/services/api'
import { clearAccessToken } from '@/utils/accessToken'
import { getErrorMessage } from '@/utils/errorMessage'

interface AuthState {
  checked: boolean
  initialized: boolean
  authenticated: boolean
  username: string | null
  currentSessionId: string | null
  pending: boolean
  error: string | null

  clearError: () => void
  check: () => Promise<void>
  setup: (username: string, password: string) => Promise<boolean>
  login: (username: string, password: string) => Promise<boolean>
  logout: () => Promise<void>
  setUsername: (username: string) => void
  markUnauthenticated: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  checked: false,
  initialized: true,
  authenticated: false,
  username: null,
  currentSessionId: null,
  pending: false,
  error: null,

  clearError: () => set({ error: null }),

  check: async () => {
    try {
      const res = await getAuthStatus()
      if (res.success && res.data) {
        set({
          checked: true,
          initialized: Boolean(res.data.initialized),
          authenticated: Boolean(res.data.authenticated),
          username: res.data.username || null,
          currentSessionId: res.data.currentSessionId || null,
          error: null,
        })
        return
      }
      set({ checked: true, authenticated: false })
    } catch (err) {
      set({
        checked: true,
        authenticated: false,
        error: getErrorMessage(err) || '无法连接后端服务',
      })
    }
  },

  setup: async (username, password) => {
    set({ pending: true, error: null })
    try {
      const res = await setupAuthAccount(username.trim(), password)
      if (!res.success) {
        set({ error: res.message || '账号创建失败' })
        return false
      }
      set({
        checked: true,
        initialized: true,
        authenticated: true,
        username: res.data?.username || username.trim(),
        currentSessionId: res.data?.currentSessionId || null,
        error: null,
      })
      return true
    } catch (err) {
      set({ error: getErrorMessage(err) || '账号创建失败' })
      return false
    } finally {
      set({ pending: false })
    }
  },

  login: async (username, password) => {
    set({ pending: true, error: null })
    try {
      const res = await loginAuthAccount(username.trim(), password)
      if (!res.success) {
        set({ error: res.message || '登录失败' })
        return false
      }
      set({
        checked: true,
        initialized: true,
        authenticated: true,
        username: res.data?.username || username.trim(),
        currentSessionId: res.data?.currentSessionId || null,
        error: null,
      })
      return true
    } catch (err) {
      set({ error: getErrorMessage(err) || '登录失败' })
      return false
    } finally {
      set({ pending: false })
    }
  },

  logout: async () => {
    set({ pending: true, error: null })
    try {
      await logoutAuthAccount()
    } catch {
      // Clear local session state even if network request fails.
    } finally {
      clearAccessToken()
      set({
        checked: true,
        authenticated: false,
        username: null,
        currentSessionId: null,
        pending: false,
      })
    }
  },

  setUsername: (username) => set({ username }),

  markUnauthenticated: () => set((state) => ({
    checked: true,
    authenticated: false,
    currentSessionId: null,
    username: state.authenticated ? null : state.username,
  })),
}))
