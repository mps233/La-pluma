import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface TooltipProps {
  content: ReactNode; children: ReactElement; side?: 'top' | 'bottom'; delay?: number; warmWindow?: number
  longPress?: number; disabled?: boolean; className?: string; triggerClassName?: string; triggerAs?: 'span' | 'div'
}

const GAP = 8
let lastClosedAt = 0

export default function Tooltip({
  content, children, side = 'top', delay = 400, warmWindow = 400, longPress = 450,
  disabled = false, className = '', triggerClassName = '', triggerAs = 'span',
}: TooltipProps) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const pressCleanupRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const lastPointerTypeRef = useRef<string | null>(null)
  const hasContent = content !== null && content !== undefined && content !== ''

  const setTriggerRef = useCallback((node: HTMLElement | null) => { triggerRef.current = node }, [])
  const clearHover = useCallback(() => { if (hoverTimerRef.current !== null) { window.clearTimeout(hoverTimerRef.current); hoverTimerRef.current = null } }, [])
  const endPress = useCallback(() => {
    if (longPressTimerRef.current !== null) { window.clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null }
    pressCleanupRef.current?.()
    pressCleanupRef.current = null
  }, [])
  const close = useCallback(() => { clearHover(); endPress(); setOpen(false); setPosition(null); lastClosedAt = Date.now() }, [clearHover, endPress])
  const show = useCallback(() => { if (!disabled && hasContent) { clearHover(); setOpen(true) } }, [clearHover, disabled, hasContent])

  const onPointerEnter = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch' || disabled || !hasContent || open) return
    clearHover()
    if (Date.now() - lastClosedAt < warmWindow) { show(); return }
    hoverTimerRef.current = window.setTimeout(show, delay)
  }
  const onPointerLeave = (e: ReactPointerEvent<HTMLElement>) => { if (e.pointerType !== 'touch') { clearHover(); if (open) close() } }
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    lastPointerTypeRef.current = e.pointerType
    if (e.pointerType !== 'touch' || disabled || !hasContent) return
    endPress()
    const startX = e.clientX, startY = e.clientY
    longPressTimerRef.current = window.setTimeout(() => { suppressClickRef.current = true; setOpen(true); endPress() }, longPress)
    const onMove = (m: PointerEvent) => { if (m.pointerId === e.pointerId && (Math.abs(m.clientX - startX) > 10 || Math.abs(m.clientY - startY) > 10)) endPress() }
    const onEnd = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) endPress() }
    pressCleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }
  const onClickCapture = (e: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false; e.preventDefault(); e.stopPropagation()
  }

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    const onDown = (e: PointerEvent) => { if (!triggerRef.current?.contains(e.target as Node)) close() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open, close])

  useEffect(() => () => { clearHover(); endPress() }, [clearHover, endPress])

  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current, tooltip = tooltipRef.current
    if (!trigger || !tooltip) return
    const tr = trigger.getBoundingClientRect(), tp = tooltip.getBoundingClientRect()
    let top = side === 'bottom' ? tr.bottom + GAP : tr.top - tp.height - GAP
    if (top < GAP) top = tr.bottom + GAP
    if (top + tp.height > window.innerHeight - GAP) top = Math.max(GAP, tr.top - tp.height - GAP)
    top = Math.max(GAP, Math.min(top, window.innerHeight - GAP - tp.height))
    const left = Math.min(Math.max(GAP, tr.left + tr.width / 2 - tp.width / 2), Math.max(GAP, window.innerWidth - tp.width - GAP))
    setPosition({ top, left })
  }, [open, side, content])

  const Trigger = triggerAs
  return (
    <>
      <Trigger
        ref={setTriggerRef}
        className={`inline-flex${triggerClassName ? ` ${triggerClassName}` : ''}`}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onPointerDown={onPointerDown}
        onFocus={() => { if (lastPointerTypeRef.current !== 'touch') show() }}
        onBlur={() => { if (open) close() }}
        onClickCapture={onClickCapture}
      >
        {children}
      </Trigger>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={tooltipRef}
          role="tooltip"
          className={`app-tooltip${position ? ' is-visible' : ''}${className ? ` ${className}` : ''}`}
          style={{ top: position?.top ?? -9999, left: position?.left ?? -9999, visibility: position ? 'visible' : 'hidden' }}
        >
          {content}
        </div>,
        document.body,
      )}
    </>
  )
}
