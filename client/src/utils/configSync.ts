export interface ConfigSyncGate {
  nextToken(): string
  enqueue<T>(operation: () => Promise<T>): Promise<T>
  pendingToken(key: string): string | null
  markPending(key: string, token: string): void
  clearPending(key: string): void
  isCurrent(key: string, token: string): boolean
}

export function createConfigSyncGate(): ConfigSyncGate {
  let seq = 0
  let queue: Promise<void> = Promise.resolve()
  return {
    nextToken: () => `${Date.now()}-${++seq}`,
    enqueue<T>(op: () => Promise<T>): Promise<T> {
      const res = queue.then(op, op)
      queue = res.then(() => undefined, () => undefined)
      return res
    },
    pendingToken: key => localStorage.getItem(key),
    markPending: (key, token) => localStorage.setItem(key, token),
    clearPending: key => localStorage.removeItem(key),
    isCurrent: (key, token) => localStorage.getItem(key) === token,
  }
}
