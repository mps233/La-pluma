const waitDelay = (ms: number, signal?: AbortSignal) => new Promise<boolean>(resolve => {
  if (signal?.aborted) { resolve(false); return }
  const onAbort = () => { window.clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(false) }
  const timer = window.setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(true) }, ms)
  signal?.addEventListener('abort', onAbort, { once: true })
})

export async function waitForTaskIdle(
  getStatus: (signal?: AbortSignal) => Promise<{ success?: boolean; data?: { isRunning?: boolean } }>,
  { signal, pollIntervalMs = 400, timeoutMs = 15_000 }: { signal?: AbortSignal; pollIntervalMs?: number; timeoutMs?: number } = {},
) {
  const deadline = Date.now() + timeoutMs
  while (!signal?.aborted && Date.now() <= deadline) {
    try {
      const res = await getStatus(signal)
      if (res.success && res.data?.isRunning === false) return true
    } catch (e) {
      if (signal?.aborted || (e instanceof Error && e.name === 'AbortError')) return false
    }
    const rem = deadline - Date.now()
    if (rem <= 0 || !await waitDelay(Math.min(pollIntervalMs, rem), signal)) return false
  }
  return false
}
