import { useEffect, useRef, useState, type ReactNode } from 'react'

const prefersReducedMotion = () =>
  typeof window !== 'undefined'
  && (typeof window.matchMedia !== 'function'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches)

interface SmoothCollapseProps {
  open: boolean
  children: ReactNode
  className?: string
  innerClassName?: string
  /** Keep children mounted in the DOM when collapsed (marked inert + aria-hidden). */
  keepMounted?: boolean
}

/**
 * Animates intentional height changes (`grid-template-rows: 0fr <-> 1fr`) on
 * the shared motion tokens. Unmounts closed content after collapse finishes
 * (or immediately under reduced motion / headless test layout) so closed
 * regions stay out of the tab order and accessibility tree.
 */
export default function SmoothCollapse({
  open,
  children,
  className = '',
  innerClassName = '',
  keepMounted = false,
}: SmoothCollapseProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [prevOpen, setPrevOpen] = useState(open)
  const [entering, setEntering] = useState(false)
  const [closing, setClosing] = useState(false)
  const [settled, setSettled] = useState(open)

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setClosing(false)
      if (prefersReducedMotion()) {
        setSettled(true)
      } else {
        setEntering(true)
        setSettled(false)
      }
    } else {
      setEntering(false)
      setSettled(false)
      if (!keepMounted && !prefersReducedMotion()) setClosing(true)
    }
  }

  useEffect(() => {
    if (!entering) return
    const frame = window.requestAnimationFrame(() => setEntering(false))
    return () => window.cancelAnimationFrame(frame)
  }, [entering])

  useEffect(() => {
    if (!open || entering || settled) return
    const el = hostRef.current
    const hasLayout = Boolean(el && el.getBoundingClientRect().height > 0)
    if (!hasLayout || prefersReducedMotion()) {
      let cancelled = false
      queueMicrotask(() => {
        if (!cancelled) setSettled(true)
      })
      return () => { cancelled = true }
    }
    const onEnd = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === 'grid-template-rows') {
        setSettled(true)
      }
    }
    el?.addEventListener('transitionend', onEnd)
    const fallback = window.setTimeout(() => setSettled(true), 260)
    return () => {
      el?.removeEventListener('transitionend', onEnd)
      window.clearTimeout(fallback)
    }
  }, [open, entering, settled])

  useEffect(() => {
    if (open || keepMounted || !closing) return
    const el = hostRef.current
    const hasLayout = Boolean(el && el.getBoundingClientRect().height > 0)
    if (!hasLayout || prefersReducedMotion()) {
      let cancelled = false
      queueMicrotask(() => {
        if (!cancelled) setClosing(false)
      })
      return () => { cancelled = true }
    }
    const onEnd = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === 'grid-template-rows') {
        setClosing(false)
      }
    }
    el?.addEventListener('transitionend', onEnd)
    const fallback = window.setTimeout(() => setClosing(false), 300)
    return () => {
      el?.removeEventListener('transitionend', onEnd)
      window.clearTimeout(fallback)
    }
  }, [open, keepMounted, closing])

  if (!keepMounted && !open && !closing) return null

  return (
    <div
      ref={hostRef}
      className={`app-collapse ${className}`.trim()}
      data-open={open && !entering ? 'true' : 'false'}
      data-settled={open && settled ? 'true' : undefined}
      aria-hidden={!open || undefined}
      inert={!open ? true : undefined}
    >
      <div className={`app-collapse-inner ${innerClassName}`.trim()}>
        {children}
      </div>
    </div>
  )
}
