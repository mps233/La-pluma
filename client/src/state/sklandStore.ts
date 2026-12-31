import { create } from 'zustand'
import {
  clearSklandCredentials,
  getSklandSnapshot,
  getSklandStatus,
  loginSkland,
  removeSklandAccount,
  runSklandSignIn,
  saveSklandCredentials,
  selectSklandAccount,
  selectSklandUid,
  syncSkland,
  updateSklandSignInConfig,
} from '@/services/api'
import { getErrorMessage } from '@/utils/errorMessage'
import type { SklandSignInConfig, SklandSignInSummary, SklandSnapshot, SklandStatus } from '@/types/components'

export type SklandPendingAction = 'load' | 'login' | 'save' | 'save-sync' | 'sync' | 'signin' | 'signin-config' | 'switch' | 'switch-account' | 'remove' | 'clear' | null

interface SklandState {
  status: SklandStatus | null
  snapshot: SklandSnapshot | null
  initialized: boolean
  pending: SklandPendingAction
  error: string | null
  accountModalOpen: boolean
  lastSyncedRevision: number

  setAccountModalOpen: (open: boolean) => void
  clearError: () => void
  reset: () => void
  load: (withSnapshot?: boolean) => Promise<void>
  login: (account: string, password: string, uid?: string, accountId?: string) => Promise<boolean>
  saveCredentials: (cred: string, token: string, uid?: string, withSync?: boolean, accountId?: string) => Promise<boolean>
  sync: () => Promise<boolean>
  signIn: () => Promise<SklandSignInSummary | null>
  updateSignInConfig: (config: SklandSignInConfig) => Promise<boolean>
  selectAccount: (accountId: string) => Promise<boolean>
  selectUid: (uid: string) => Promise<boolean>
  removeAccount: (accountId: string) => Promise<boolean>
  clear: () => Promise<boolean>
}

export const useSklandStore = create<SklandState>((set, get) => ({
  status: null,
  snapshot: null,
  initialized: false,
  pending: null,
  error: null,
  accountModalOpen: false,
  lastSyncedRevision: 0,

  setAccountModalOpen: (open) => set(open ? { accountModalOpen: true, error: null } : { accountModalOpen: false }),
  clearError: () => set({ error: null }),
  reset: () => set({
    status: null,
    snapshot: null,
    initialized: false,
    pending: null,
    error: null,
    accountModalOpen: false,
  }),

  load: async (withSnapshot = true) => {
    try {
      const res = await getSklandStatus()
      if (res.success && res.data) {
        set({ status: res.data, initialized: true })
        if (!res.data.configured) {
          set({ snapshot: null })
          return
        }
      } else {
        set({ initialized: true })
      }
      if (withSnapshot) {
        const snap = await getSklandSnapshot()
        if (snap.success && snap.data) {
          set({ snapshot: snap.data.available ? snap.data.snapshot : null })
        }
      }
    } catch {
      set({ initialized: true })
    }
  },

  login: async (account, password, uid, accountId) => {
    set({ pending: 'login', error: null })
    try {
      const res = await loginSkland(account, password, uid, accountId)
      if (!res.success) {
        set({ error: res.message || '森空岛登录失败' })
        return false
      }
      set({ status: res.data || null })
      const syncRes = await syncSkland()
      if (!syncRes.success) {
        set({ error: syncRes.message || '登录成功，但数据同步失败' })
        return false
      }
      set(state => ({ status: syncRes.data || state.status, lastSyncedRevision: state.lastSyncedRevision + 1 }))
      await get().load(true)
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '森空岛登录失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  saveCredentials: async (cred, token, uid, withSync = true, accountId) => {
    set({ pending: withSync ? 'save-sync' : 'save', error: null })
    try {
      const res = await saveSklandCredentials(cred, token, uid, accountId)
      if (!res.success) {
        set({ error: res.message || '森空岛凭证保存失败' })
        return false
      }
      set({ status: res.data || null })
      if (withSync) {
        const syncRes = await syncSkland()
        if (!syncRes.success) {
          set({ error: syncRes.message || '森空岛同步失败' })
          return false
        }
        set(state => ({ status: syncRes.data || state.status, lastSyncedRevision: state.lastSyncedRevision + 1 }))
      }
      await get().load(true)
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '森空岛凭证保存失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  sync: async () => {
    set({ pending: 'sync', error: null })
    try {
      const res = await syncSkland()
      if (!res.success) {
        set({ error: res.message || '森空岛同步失败' })
        return false
      }
      set(state => ({ status: res.data || state.status, lastSyncedRevision: state.lastSyncedRevision + 1 }))
      await get().load(true)
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '森空岛同步失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  signIn: async () => {
    set({ pending: 'signin', error: null })
    try {
      const res = await runSklandSignIn()
      if (!res.success || !res.data) {
        set({ error: res.message || '森空岛签到失败' })
        return null
      }
      const signInSummary = res.data
      set(state => ({
        status: state.status ? { ...state.status, signIn: signInSummary } : state.status,
      }))
      return signInSummary
    } catch (e) {
      set({ error: getErrorMessage(e) || '森空岛签到失败' })
      return null
    } finally {
      set({ pending: null })
    }
  },

  updateSignInConfig: async (config) => {
    set({ pending: 'signin-config', error: null })
    try {
      const res = await updateSklandSignInConfig(config)
      if (!res.success || !res.data) {
        set({ error: res.message || '签到设置保存失败' })
        return false
      }
      const signInSummary = res.data
      set(state => ({
        status: state.status ? { ...state.status, signIn: signInSummary } : state.status,
      }))
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '签到设置保存失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  selectAccount: async (accountId) => {
    set({ pending: 'switch-account', error: null })
    try {
      const res = await selectSklandAccount(accountId)
      if (!res.success) {
        set({ error: res.message || '切换森空岛账号失败' })
        return false
      }
      set(state => ({ status: res.data || state.status, lastSyncedRevision: state.lastSyncedRevision + 1 }))
      await get().load(true)
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '切换森空岛账号失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  selectUid: async (uid) => {
    set({ pending: 'switch', error: null })
    try {
      const res = await selectSklandUid(uid)
      if (!res.success) {
        set({ error: res.message || '切换角色失败' })
        return false
      }
      set(state => ({ status: res.data || state.status, lastSyncedRevision: state.lastSyncedRevision + 1 }))
      await get().load(true)
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '切换角色失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  removeAccount: async (accountId) => {
    set({ pending: 'remove', error: null })
    try {
      const res = await removeSklandAccount(accountId)
      if (!res.success) {
        set({ error: res.message || '解绑森空岛账号失败' })
        return false
      }
      const nextStatus = res.data || { configured: false, characterCount: 0 }
      set(state => ({
        status: nextStatus,
        snapshot: nextStatus.configured ? state.snapshot : null,
        lastSyncedRevision: state.lastSyncedRevision + 1,
      }))
      if (nextStatus.configured) {
        await get().load(true)
      }
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '解绑森空岛账号失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },

  clear: async () => {
    set({ pending: 'clear', error: null })
    try {
      const res = await clearSklandCredentials()
      if (!res.success) {
        set({ error: res.message || '森空岛凭证清除失败' })
        return false
      }
      set(state => ({
        status: { configured: false, characterCount: 0 },
        snapshot: null,
        lastSyncedRevision: state.lastSyncedRevision + 1,
      }))
      return true
    } catch (e) {
      set({ error: getErrorMessage(e) || '森空岛凭证清除失败' })
      return false
    } finally {
      set({ pending: null })
    }
  },
}))
