import { create } from 'zustand'
import {
  getAuthStatus,
  loginAuthAccount,
  logoutAuthAccount,
  setCsrfToken,
  setupAuthAccount,
} from '@/services/api'
import type { AuthUser } from '@/types/components'
import { clearAccessToken } from '@/utils/accessToken'
import { getErrorMessage } from '@/utils/errorMessage'

export type SetupWizardStep = 'account' | 'skland' | null

interface AuthState {
  checked: boolean
  initialized: boolean
  authenticated: boolean
  user: AuthUser | null
  username: string | null
  currentSessionId: string | null
  csrfToken: string | null
  setupStep: SetupWizardStep
  pending: boolean
  error: string | null

  clearError: () => void
  check: () => Promise<void>
  setup: (payload: { username: string; displayName?: string; password: string; rememberMe?: boolean }) => Promise<boolean>
  finishSetupWizard: () => void
  login: (payload: { username: string; password: string; rememberMe?: boolean }) => Promise<boolean>
  logout: () => Promise<void>
  setUser: (user: AuthUser) => void
  markUnauthenticated: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  checked: false,
  initialized: true,
  authenticated: false,
  user: null,
  username: null,
  currentSessionId: null,
  csrfToken: null,
  setupStep: null,
  pending: false,
  error: null,

  clearError: () => set({ error: null }),

  check: async () => {
    try {
      const res = await getAuthStatus()
      if (res.success && res.data) {
        const csrf = res.data.csrfToken || null
        setCsrfToken(csrf)
        const initialized = Boolean(res.data.initialized)
        set({
          checked: true,
          initialized,
          authenticated: Boolean(res.data.authenticated),
          user: res.data.user || null,
          username: res.data.user?.username || res.data.username || null,
          currentSessionId: res.data.currentSessionId || null,
          csrfToken: csrf,
          setupStep: initialized ? null : 'account',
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

  setup: async ({ username, displayName, password, rememberMe = true }) => {
    set({ pending: true, error: null })
    try {
      const res = await setupAuthAccount({
        username: username.trim(),
        displayName: displayName?.trim() || undefined,
        password,
        rememberMe,
      })
      if (!res.success) {
        set({ error: res.message || '账号创建失败' })
        return false
      }
      const csrf = res.data?.csrfToken || null
      setCsrfToken(csrf)
      set({
        checked: true,
        initialized: true,
        authenticated: true,
        user: res.data?.user || null,
        username: res.data?.user?.username || res.data?.username || username.trim(),
        currentSessionId: res.data?.currentSessionId || null,
        csrfToken: csrf,
        setupStep: 'skland',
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

  finishSetupWizard: () => set({ setupStep: null }),

  login: async ({ username, password, rememberMe = true }) => {
    set({ pending: true, error: null })
    try {
      const res = await loginAuthAccount({ username: username.trim(), password, rememberMe })
      if (!res.success) {
        set({ error: res.message || '登录失败' })
        return false
      }
      const csrf = res.data?.csrfToken || null
      setCsrfToken(csrf)
      set({
        checked: true,
        initialized: true,
        authenticated: true,
        user: res.data?.user || null,
        username: res.data?.user?.username || res.data?.username || username.trim(),
        currentSessionId: res.data?.currentSessionId || null,
        csrfToken: csrf,
        setupStep: null,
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
      // Clear local state even on transient network errors.
    } finally {
      clearAccessToken()
      setCsrfToken(null)
      set({
        checked: true,
        authenticated: false,
        user: null,
        username: null,
        currentSessionId: null,
        csrfToken: null,
        setupStep: null,
        pending: false,
      })
    }
  },

  setUser: (user) => set({ user, username: user.username }),

  markUnauthenticated: () => {
    setCsrfToken(null)
    set({
      checked: true,
      authenticated: false,
      user: null,
      username: null,
      currentSessionId: null,
      csrfToken: null,
      setupStep: null,
    })
  },
}))
