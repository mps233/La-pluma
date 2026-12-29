import { create } from 'zustand'

export type MaaUpdateKind = 'core' | 'resources'
type MaaUpdateState = 'running' | 'success' | 'error'
export const MAA_UPDATE_LABELS: Record<MaaUpdateKind, string> = { core: 'MaaCore', resources: '资源文件' }
export interface MaaUpdateOperation {
  token: number; kind: MaaUpdateKind; state: MaaUpdateState; startedAt: number; finishedAt: number | null; detail: string; message: string
  percent?: number | null; phase?: string; bytesDownloaded?: number; totalBytes?: number
}
type MaaUpdateProgressPatch = Partial<Pick<MaaUpdateOperation, 'detail' | 'percent' | 'phase' | 'bytesDownloaded' | 'totalBytes'>>
interface MaaUpdateStore {
  operation: MaaUpdateOperation | null
  begin: (kind: MaaUpdateKind, detail: string) => number
  update: (token: number, patch: MaaUpdateProgressPatch) => void
  finish: (token: number, state: Exclude<MaaUpdateState, 'running'>, message: string) => void
  clear: (token: number) => void
}

let nextToken = 0

export const useMaaUpdateStore = create<MaaUpdateStore>((set, get) => ({
  operation: null,
  begin: (kind, detail) => {
    const token = ++nextToken
    set({ operation: { token, kind, state: 'running', startedAt: Date.now(), finishedAt: null, detail, message: '', percent: null } })
    return token
  },
  update: (token, patch) => {
    const cur = get().operation
    if (!cur || cur.token !== token || cur.state !== 'running') return
    set({ operation: { ...cur, ...patch } })
  },
  finish: (token, state, message) => {
    const cur = get().operation
    if (!cur || cur.token !== token || cur.state !== 'running') return
    set({ operation: { ...cur, state, message, percent: state === 'success' ? 100 : cur.percent, finishedAt: Date.now() } })
  },
  clear: (token) => { if (get().operation?.token === token) set({ operation: null }) },
}))
