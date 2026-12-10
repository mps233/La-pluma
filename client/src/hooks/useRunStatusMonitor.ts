import { useEffect } from 'react'
import { maaApi } from '../services/api'
import { useRunStore, useStatusStore } from '@/state'
import { IDLE_RUN_STATUS, isActiveRunState, type AgentRun, type CurrentRunSnapshot, type GlobalRunStatus } from '../types/run'
import { applyScheduleProgress } from '../utils/runSnapshot'

function runToGlobalStatus(run: AgentRun | null): GlobalRunStatus {
  if (!run || !isActiveRunState(run.state)) return IDLE_RUN_STATUS
  const msg = typeof run.progress?.message === 'string' ? run.progress.message.trim() : ''
  const task = typeof run.progress?.currentTask === 'string' ? run.progress.currentTask.trim() : ''
  const specific = msg && msg !== '任务执行中' ? msg : ''
  const labelText = specific || task
  const label = run.state === 'stopping' ? '正在停止'
    : run.state === 'waiting' ? (labelText || '等待继续下一关')
    : run.state === 'accepted' ? (labelText || '等待执行')
    : labelText ? (labelText.startsWith('正在') ? labelText : `正在执行: ${labelText}`) : '任务执行中'
  return { phase: run.state === 'stopping' ? 'stopping' : 'running', isRunning: true, runId: run.runId, label, detail: specific || null }
}

export function useRunStatusMonitor() {
  useEffect(() => {
    let disposed = false, timer: number | null = null, controller: AbortController | null = null, inFlight = false, lastActive = false
    const clear = () => { if (timer !== null) { window.clearTimeout(timer); timer = null } }
    const schedule = (delay: number) => { if (!disposed) { clear(); timer = window.setTimeout(() => void request(), delay) } }

    const request = async () => {
      if (disposed || inFlight) return
      if (typeof document !== 'undefined' && document.hidden) { schedule(10_000); return }
      inFlight = true
      const reqCtrl = new AbortController()
      controller = reqCtrl
      try {
        const res = await maaApi.getCurrentRun(reqCtrl.signal)
        if (disposed) return
        if (!res.success) throw new Error(res.message || '获取运行状态失败')
        const snap = res.data as CurrentRunSnapshot | undefined
        const run = applyScheduleProgress(snap?.run ?? null, snap)
        useRunStore.getState().applyRun(run)
        useRunStore.getState().applyLastRun(snap?.lastRun ?? null)
        const base = runToGlobalStatus(run)
        const legacyTask = snap?.schedule?.currentTask || snap?.task?.currentTask || snap?.currentStage || snap?.currentTask || snap?.taskName || snap?.task?.taskName || ''
        const next: GlobalRunStatus = base.phase === 'idle' && snap?.isRunning === true
          ? { phase: 'running', isRunning: true, runId: null, label: legacyTask ? `正在执行: ${legacyTask}` : '任务执行中', detail: snap?.schedule?.currentTask || snap?.currentStage || null }
          : base
        useStatusStore.getState().applyRunStatus(next)
        lastActive = next.isRunning
      } catch (err) {
        if (disposed || (err instanceof Error && err.name === 'AbortError')) return
        const prev = useStatusStore.getState().runStatus
        if (prev.isRunning) useStatusStore.getState().applyRunStatus({ ...prev, phase: 'unknown', label: '执行状态未知', detail: null })
        lastActive = prev.isRunning
      } finally {
        if (!disposed) { inFlight = false; controller = null; schedule(lastActive ? 2_000 : 10_000) }
      }
    }

    const onVis = () => { clear(); if (typeof document !== 'undefined' && document.hidden) schedule(10_000); else void request() }
    const onOnline = () => { clear(); void request() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', onOnline)
    void request()
    return () => {
      disposed = true; clear(); controller?.abort()
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('online', onOnline)
      useStatusStore.getState().applyRunStatus(IDLE_RUN_STATUS)
      useRunStore.getState().applyRun(null)
      useRunStore.getState().applyLastRun(null)
    }
  }, [])
}
