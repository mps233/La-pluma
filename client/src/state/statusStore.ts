import { create } from 'zustand'
import { IDLE_RUN_STATUS, isRunStatusBusy, isSameGlobalRunStatus, type GlobalRunStatus } from '../types/run'
import { detectStatusMessageType, type StatusMessageType } from '../utils/statusMessage'

const AUTO_DISMISS_MS: Record<StatusMessageType, number> = { success: 1500, error: 0, warning: 3000, info: 10000, default: 3000 }

let dismissTimer: ReturnType<typeof setTimeout> | null = null
let messageRevision = 0

const cancelDismiss = () => {
  if (!dismissTimer) return
  clearTimeout(dismissTimer)
  dismissTimer = null
}

interface StatusState {
  message: string; messageType: StatusMessageType | null; isActive: boolean
  runStatus: GlobalRunStatus; backendStatus: 'unknown' | 'checking' | 'available' | 'unavailable'; backendMessage: string
  setMessage: (message: string, type?: StatusMessageType) => number
  clearMessage: () => void; setActive: (active: boolean) => void
  applyRunStatus: (runStatus: GlobalRunStatus) => void
  setBackendStatus: (status: StatusState['backendStatus'], message?: string) => void
}

export const useStatusStore = create<StatusState>((set, get) => {
  const scheduleDismiss = (type: StatusMessageType, revision: number) => {
    cancelDismiss()
    if (get().isActive || isRunStatusBusy(get().runStatus) || AUTO_DISMISS_MS[type] <= 0) return
    dismissTimer = setTimeout(() => {
      if (revision !== messageRevision || get().isActive || isRunStatusBusy(get().runStatus)) return
      dismissTimer = null
      set({ message: '', messageType: null })
    }, AUTO_DISMISS_MS[type])
  }

  return {
    message: '', messageType: null, isActive: false, runStatus: IDLE_RUN_STATUS, backendStatus: 'unknown', backendMessage: '',
    setMessage: (message, type) => {
      if (!message) return messageRevision
      const revision = ++messageRevision
      const messageType = type ?? detectStatusMessageType(message)
      cancelDismiss()
      set({ message, messageType })
      scheduleDismiss(messageType, revision)
      return revision
    },
    clearMessage: () => { messageRevision += 1; cancelDismiss(); set({ message: '', messageType: null }) },
    setActive: (isActive) => {
      if (get().isActive === isActive) return
      set({ isActive })
      if (isActive) { cancelDismiss(); return }
      const { message, messageType } = get()
      if (message && messageType) scheduleDismiss(messageType, messageRevision)
    },
    applyRunStatus: (runStatus) => {
      const prev = get().runStatus
      if (isSameGlobalRunStatus(prev, runStatus)) return
      const wasBusy = isRunStatusBusy(prev)
      const nowBusy = isRunStatusBusy(runStatus)
      const { message, messageType } = get()
      // Drop stale transient 'info' notices (e.g. "开始执行任务流程..." or an old
      // step toast from another tab) whenever the authoritative live Run label
      // advances so the global status bar always reflects the real current step.
      if (nowBusy && runStatus.label !== prev.label && message && messageType === 'info') {
        cancelDismiss()
        messageRevision += 1
        set({ runStatus, message: '', messageType: null })
        return
      }
      set({ runStatus })
      if (nowBusy) { cancelDismiss(); return }
      if (!wasBusy) return
      if (message && messageType) scheduleDismiss(messageType, messageRevision)
    },
    setBackendStatus: (backendStatus, backendMessage = '') => set({ backendStatus, backendMessage }),
  }
})
