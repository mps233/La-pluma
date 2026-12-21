import { useEffect, useRef } from 'react'
import { maaApi, type TaskStatusData } from '../services/api'
import type { StatusMessageType } from '../utils/statusMessage'
import { keepNumberWithUnit } from '../utils/typography'

export interface TaskRestoreMonitorOptions {
  taskType: string | readonly string[]; setRunning: (running: boolean) => void; setActiveStatus: (active: boolean) => void
  setStatusMessage: (message: string, type?: StatusMessageType) => unknown; unreachableWarning: string
  onStatus?: (data: TaskStatusData) => void
}

function matchesTaskType(actual: string | null | undefined, expected: string | readonly string[]): boolean {
  if (!actual) return false
  const normalized = actual.toLowerCase()
  return typeof expected === 'string'
    ? normalized === expected.toLowerCase()
    : expected.some(candidate => candidate.toLowerCase() === normalized)
}

export function useTaskRestoreMonitor({ taskType, setRunning, setActiveStatus, setStatusMessage, unreachableWarning, onStatus }: TaskRestoreMonitorOptions) {
  const onStatusRef = useRef(onStatus)
  useEffect(() => { onStatusRef.current = onStatus }, [onStatus])

  const taskTypeKey = typeof taskType === 'string' ? taskType : taskType.join('\0')

  useEffect(() => {
    let cancelled = false, poll: ReturnType<typeof setInterval> | null = null, failures = 0, inFlight = false
    const controller = new AbortController()
    const stopPoll = () => { if (poll) { clearInterval(poll); poll = null } }
    const expectedTypes = taskTypeKey.includes('\0') ? taskTypeKey.split('\0') : taskTypeKey

    void (async () => {
      try {
        const res = await maaApi.getTaskStatus(controller.signal)
        if (cancelled || !res.success) return
        const data = res.data
        if (data) onStatusRef.current?.(data)
        const running = Boolean(data?.isRunning)
        setActiveStatus(running)
        if (!running || !data || !matchesTaskType(data.taskType, expectedTypes)) { setRunning(false); return }
        const elapsedMin = (Date.now() - (data.startTime ?? 0)) / 60_000
        setRunning(true)
        setStatusMessage(elapsedMin > 5
          ? `${data.taskName} 可能已完成（${keepNumberWithUnit(`已运行 ${Math.floor(elapsedMin)} 分钟`)}）`
          : `正在执行: ${data.taskName}`)

        poll = setInterval(async () => {
          if (inFlight || document.hidden) return
          inFlight = true
          try {
            const st = await maaApi.getTaskStatus(controller.signal)
            if (cancelled || !st.success) return
            if (st.data) onStatusRef.current?.(st.data)
            setActiveStatus(Boolean(st.data?.isRunning))
            if (st.data?.isRunning === false) { setRunning(false); setStatusMessage('任务已完成'); stopPoll() }
            else failures = 0
          } catch (err) {
            if (cancelled || (err instanceof Error && err.name === 'AbortError')) return
            if (++failures === 3) setStatusMessage(unreachableWarning, 'warning')
          } finally { inFlight = false }
        }, 2_000)
      } catch { /* silent */ }
    })()

    return () => { cancelled = true; controller.abort(); stopPoll() }
  }, [setActiveStatus, setRunning, setStatusMessage, taskTypeKey, unreachableWarning])
}
