import { create } from 'zustand'

export type MaaUpdateKind = 'core' | 'cli' | 'resources'
type MaaUpdateState = 'running' | 'success' | 'error'
export const MAA_UPDATE_LABELS: Record<MaaUpdateKind, string> = { core: 'MaaCore', cli: 'MAA CLI', resources: '资源文件' }
export interface MaaUpdateOperation {
  token: number; kind: MaaUpdateKind; state: MaaUpdateState; startedAt: number; finishedAt: number | null; detail: string; message: string
}
interface MaaUpdateStore {
  operation: MaaUpdateOperation | null
  begin: (kind: MaaUpdateKind, detail: string) => number
  finish: (token: number, state: Exclude<MaaUpdateState, 'running'>, message: string) => void
  clear: (token: number) => void
}

let nextToken = 0

export const useMaaUpdateStore = create<MaaUpdateStore>((set, get) => ({
  operation: null,
  begin: (kind, detail) => {
    const token = ++nextToken
    set({ operation: { token, kind, state: 'running', startedAt: Date.now(), finishedAt: null, detail, message: '' } })
    return token
  },
  finish: (token, state, message) => {
    const cur = get().operation
    if (!cur || cur.token !== token || cur.state !== 'running') return
    set({ operation: { ...cur, state, message, finishedAt: Date.now() } })
  },
  clear: (token) => { if (get().operation?.token === token) set({ operation: null }) },
}))
