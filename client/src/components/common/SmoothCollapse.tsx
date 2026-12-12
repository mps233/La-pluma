import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SPRING_COLLAPSE, createSpring, prefersReducedMotion, type Spring } from '@/lib/spring'

interface SmoothCollapseProps {
  open: boolean
  children: ReactNode
  className?: string
  innerClassName?: string
  /** Keep children mounted in the DOM when collapsed (marked inert + aria-hidden). */
  keepMounted?: boolean
}

/**
 * Animates intentional height & opacity reveals using real damped spring physics
 * (`createSpring` with `SPRING_COLLAPSE`). Interruptible with velocity preservation
 * when toggled mid-flight, switches to `height: auto` once open and settled so
 * window resizing never clips or triggers layout observers, and unmounts closed
 * content cleanly (or snaps immediately under reduced motion / headless layout).
 */
export default function SmoothCollapse({
  open,
  children,
  className = '',
  innerClassName = '',
  keepMounted = false,
}: SmoothCollapseProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const springRef = useRef<Spring | null>(null)
  const hasMountedRef = useRef(false)
  const [prevOpen, setPrevOpen] = useState(open)
  const [closing, setClosing] = useState(false)
  const [settled, setSettled] = useState(open)

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setClosing(false)
      setSettled(prefersReducedMotion())
    } else {
      setSettled(false)
      if (!keepMounted && !prefersReducedMotion()) setClosing(true)
    }
  }

  useLayoutEffect(() => {
    const host = hostRef.current
    const inner = innerRef.current

    if (!hasMountedRef.current) {
      hasMountedRef.current = true
      if (host) {
        if (open) {
          host.style.height = ''
          host.style.opacity = ''
        } else {
          host.style.height = '0px'
          host.style.opacity = '0'
        }
      }
      return
    }

    if (!host || !inner) return

    let cancelled = false
    let fallbackTimer = 0

    const finishOpen = () => {
      if (cancelled) return
      window.clearTimeout(fallbackTimer)
      springRef.current?.stop()
      springRef.current = null
      host.style.height = ''
      host.style.opacity = ''
      setSettled(true)
    }

    const finishClose = () => {
      if (cancelled) return
      window.clearTimeout(fallbackTimer)
      springRef.current?.stop()
      springRef.current = null
      host.style.height = '0px'
      host.style.opacity = '0'
      if (!keepMounted) setClosing(false)
    }

    if (open) {
      const targetH = inner.scrollHeight || host.getBoundingClientRect().height
      if (targetH <= 0 || prefersReducedMotion()) {
        queueMicrotask(finishOpen)
        return () => {
          cancelled = true
        }
      }

      const startH = springRef.current ? Math.max(0, springRef.current.value) : 0
      const carryVel = springRef.current ? springRef.current.velocity : 0
      springRef.current?.stop()

      host.style.height = `${startH.toFixed(2)}px`
      host.style.opacity = `${Math.min(1, startH / targetH).toFixed(3)}`

      const spring = createSpring(startH, SPRING_COLLAPSE, (v, vel) => {
        if (cancelled) return
        const clamped = Math.max(0, v)
        host.style.height = `${clamped.toFixed(2)}px`
        host.style.opacity = `${Math.min(1, clamped / targetH).toFixed(3)}`
        if (Math.abs(v - targetH) < 0.5 && Math.abs(vel) < 4) {
          finishOpen()
        }
      })
      springRef.current = spring
      if (carryVel !== 0) spring.impulse(carryVel)
      spring.set(targetH)
      fallbackTimer = window.setTimeout(finishOpen, 650)

      return () => {
        cancelled = true
        window.clearTimeout(fallbackTimer)
        spring.stop()
      }
    }

    // Closing path
    if (!keepMounted && !closing) return

    const startH = springRef.current
      ? Math.max(0, springRef.current.value)
      : (inner.scrollHeight || host.getBoundingClientRect().height)

    if (startH <= 0 || prefersReducedMotion()) {
      queueMicrotask(finishClose)
      return () => {
        cancelled = true
      }
    }

    const carryVel = springRef.current ? springRef.current.velocity : 0
    springRef.current?.stop()

    host.style.height = `${startH.toFixed(2)}px`
    host.style.opacity = '1'

    const spring = createSpring(startH, SPRING_COLLAPSE, (v, vel) => {
      if (cancelled) return
      const clamped = Math.max(0, v)
      host.style.height = `${clamped.toFixed(2)}px`
      host.style.opacity = `${Math.min(1, clamped / startH).toFixed(3)}`
      if (clamped < 0.5 && Math.abs(vel) < 4) {
        finishClose()
      }
    })
    springRef.current = spring
    if (carryVel !== 0) spring.impulse(carryVel)
    spring.set(0)
    fallbackTimer = window.setTimeout(finishClose, 650)

    return () => {
      cancelled = true
      window.clearTimeout(fallbackTimer)
      spring.stop()
    }
  }, [open, closing, keepMounted])

  if (!keepMounted && !open && !closing) return null

  return (
    <div
      ref={hostRef}
      className={`app-collapse ${className}`.trim()}
      data-spring-collapse="true"
      data-open={open ? 'true' : 'false'}
      data-settled={open && settled ? 'true' : undefined}
      aria-hidden={!open || undefined}
      inert={!open ? true : undefined}
    >
      <div ref={innerRef} className={`app-collapse-inner ${innerClassName}`.trim()}>
        {children}
      </div>
    </div>
  )
}
