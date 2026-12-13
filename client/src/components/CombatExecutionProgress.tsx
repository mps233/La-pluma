import { useEffect, useState } from 'react'
import { SpringPresence } from '@/components/motion'
import { isActiveRunState, type AgentRun } from '../types/run'
import { formatElapsedDuration, parseTimestamp } from '../utils/format'
import { resolveRunCurrentMode } from '../utils/copilotDifficulty'

interface CombatExecutionProgressProps {
  run: AgentRun | null
  visible: boolean
}

const GENERIC_MESSAGES = new Set(['正在执行作业集', '准备执行'])

/**
 * 本次执行进度：呈现当前关卡、普通/突袭模式、队列位置与已用时。
 */
export default function CombatExecutionProgress({ run, visible }: CombatExecutionProgressProps) {
  const active = Boolean(run && isActiveRunState(run.state)) && visible
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active) return undefined
    const alignTimer = window.setTimeout(() => setNow(Date.now()), 0)
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => {
      window.clearTimeout(alignTimer)
      window.clearInterval(timer)
    }
  }, [active])

  const progress = active && run ? (run.progress || {}) : {}
  const currentStep = typeof progress.currentStep === 'number' && progress.currentStep > 0
    ? Math.trunc(progress.currentStep)
    : null
  const totalSteps = typeof progress.totalSteps === 'number' && progress.totalSteps > 0
    ? Math.trunc(progress.totalSteps)
    : null
  const stage = typeof progress.currentStage === 'string' && progress.currentStage.trim()
    ? progress.currentStage.trim()
    : null
  const mode = active && run ? resolveRunCurrentMode(run) : null
  const message = typeof progress.message === 'string' && progress.message.trim()
    ? progress.message.trim()
    : null
  const showProgress = Boolean(active && run && (currentStep !== null || stage || mode || message))

  const startedAt = active && run ? parseTimestamp(run.startedAt) : null
  const elapsed = formatElapsedDuration(startedAt === null ? null : Math.max(0, now - startedAt))
  const isStopping = run?.state === 'stopping'
  const showMessage = Boolean(
    message
    && !GENERIC_MESSAGES.has(message)
    && message !== `正在执行 ${stage || ''}`.trim(),
  )

  return (
    <SpringPresence show={showProgress} preset="collapse" spring="collapse" presenceKey="combat-execution-progress" className="shrink-0">
      <section
        className="combat-live-banner mb-3 rounded-xl border border-[var(--app-border)] px-3 py-2.5"
        aria-label="本次执行进度"
        aria-live="polite"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${isStopping ? 'bg-[var(--app-warning)]' : 'bg-[var(--app-accent)] motion-safe:animate-pulse'}`} aria-hidden="true" />
            <span className="sr-only">本次执行进度</span>
            {currentStep !== null ? (
              <span className="truncate font-semibold tabular-nums brand-text">
                {isStopping ? '正在停止' : '正在执行'} 第 {currentStep}
                {totalSteps !== null ? ` / ${totalSteps}` : ''} 项
              </span>
            ) : (
              <span className="truncate font-semibold brand-text">
                {isStopping ? '正在停止' : '正在执行'}
              </span>
            )}
          </div>
          {elapsed && (
            <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-tertiary">
              已用时 {elapsed}
            </span>
          )}
        </div>

        {(stage || mode) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {stage && (
              <span className="text-sm font-semibold tracking-tight text-primary">
                关卡 {stage}
              </span>
            )}
            {mode && (
              <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ${mode === 'raid' ? 'status-warning' : 'brand-chip'}`}>
                {mode === 'raid' ? '突袭模式' : '普通模式'}
              </span>
            )}
          </div>
        )}

        <SpringPresence show={showMessage} preset="collapse" spring="collapse" presenceKey="combat-execution-message">
          <p className="mt-1.5 truncate text-xs text-tertiary">{message}</p>
        </SpringPresence>
      </section>
    </SpringPresence>
  )
}
