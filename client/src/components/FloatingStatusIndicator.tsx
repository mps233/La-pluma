import { DEFAULT_RANDOM_OPERATOR_QUOTE, loadRandomOperatorQuote, type OperatorQuote } from '../services/operatorQuotes'
import { useShallow } from 'zustand/react/shallow'
import { useStatusStore } from '@/state'
import { detectStatusMessageType, getStatusVisualConfig } from '../utils/statusMessage'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { AlertCircle, AlertTriangle, CheckCircle2 } from '@/icons'

export default function FloatingStatusIndicator({ className = '', textClassName = '', floating = true }: {
  className?: string; textClassName?: string; floating?: boolean
}) {
  const { message, messageType, isActive, runStatus, backendStatus, backendMessage } = useStatusStore(useShallow(s => ({
    message: s.message, messageType: s.messageType, isActive: s.isActive,
    runStatus: s.runStatus, backendStatus: s.backendStatus, backendMessage: s.backendMessage,
  })))
  const isOnline = useOnlineStatus()
  const [readyQuote, setReadyQuote] = useState<OperatorQuote>(DEFAULT_RANDOM_OPERATOR_QUOTE)
  const [isDockedOutOfView, setIsDockedOutOfView] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    void loadRandomOperatorQuote().then(q => { if (active) setReadyQuote(q) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const anchor = anchorRef.current
    if (!floating || !anchor) return
    const scrollHost = anchor.closest<HTMLElement>('.la-pluma-scroll-host')
    const navbar = anchor.closest<HTMLElement>('.la-pluma-page')?.querySelector<HTMLElement>('.la-pluma-navbar') ?? document.querySelector<HTMLElement>('.la-pluma-navbar')
    let lastFloating: boolean | null = null
    const measure = () => {
      const rect = anchor.getBoundingClientRect()
      const visibleTop = scrollHost?.getBoundingClientRect().top ?? navbar?.getBoundingClientRect().bottom ?? 0
      const next = rect.width > 0 && rect.height > 0 && rect.bottom <= visibleTop + 1
      if (next !== lastFloating) { lastFloating = next; setIsDockedOutOfView(next) }
    }
    measure()
    const target: HTMLElement | Window = scrollHost ?? window
    target.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure, { passive: true })
    return () => { target.removeEventListener('scroll', measure); window.removeEventListener('resize', measure) }
  }, [floating])

  const isChecking = isOnline && (backendStatus === 'unknown' || backendStatus === 'checking')
  const connMsg = !isOnline ? '网络连接已断开，页面控制暂不可用'
    : isChecking ? '正在检查后端服务'
    : backendStatus === 'unavailable' ? (backendMessage || '无法连接后端服务，请确认服务已启动') : ''
  const hasRun = runStatus.phase !== 'idle'
  const runType = runStatus.phase === 'running' ? 'info' : (runStatus.phase === 'stopping' || runStatus.phase === 'unknown') ? 'warning' : 'default'
  const displayText = connMsg || message || (hasRun ? (runStatus.label || '任务执行中') : isActive ? '任务执行中' : `${readyQuote.operator}：${readyQuote.quote}`)
  const isReady = !connMsg && !message && !hasRun && !isActive
  const detectedType = isChecking ? 'info' : connMsg ? (isOnline ? 'error' : 'warning') : messageType ?? (message ? detectStatusMessageType(message) : hasRun ? runType : isActive ? 'info' : 'default')
  const config = getStatusVisualConfig(detectedType)

  const statusIcon = detectedType === 'error'
    ? <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    : detectedType === 'warning'
      ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      : detectedType === 'success'
        ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        : null

  const pill = (
    <div className={`floating-status-indicator inline-flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium sm:max-w-sm sm:px-4 sm:py-2 sm:text-sm ${config.className} ${className}`}>
      <div className={`floating-status-dot h-2 w-2 shrink-0 rounded-full${isReady ? '' : ' is-pulsing'}`} style={{ backgroundColor: config.dotColor, '--status-pulse-rgb': config.pulseRgb } as CSSProperties} />
      {statusIcon}
      <div className={`floating-status-text min-w-0 flex-1 truncate leading-5 ${textClassName}`} title={displayText}>
        {isReady ? <><span>{readyQuote.operator}：</span><span>{readyQuote.quote}</span></> : displayText}
      </div>
    </div>
  )

  return (
    <>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{displayText}</span>
      <div ref={anchorRef} className="floating-status-anchor inline-block min-h-[1px] min-w-[1px]">{pill}</div>
      {floating && !isReady && isDockedOutOfView && <div className="floating-status-overlay" aria-hidden="true">{pill}</div>}
    </>
  )
}
