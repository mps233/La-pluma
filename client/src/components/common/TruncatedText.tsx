import { useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { isWindowResizing, subscribeWindowResizing } from '@/lib/spring'
import Tooltip from './Tooltip'

type TagName = 'span' | 'div' | 'strong' | 'small' | 'p' | 'h3' | 'h4'
interface TruncatedTextProps extends HTMLAttributes<HTMLElement> {
  as?: TagName; children: ReactNode; tooltip?: ReactNode; side?: 'top' | 'bottom'
  triggerClassName?: string; triggerAs?: 'span' | 'div'; tooltipClassName?: string; disabled?: boolean
}

const observedNodes = new Map<HTMLElement, () => void>()
const dirtyNodes = new Set<HTMLElement>()
let sharedObserver: ResizeObserver | null = null
let sharedRaf = 0
let sharedResizeUnsub: (() => void) | null = null

function flushTruncatedMeasures() {
  sharedRaf = 0
  if (isWindowResizing()) return
  const batch = [...dirtyNodes]
  dirtyNodes.clear()
  for (const node of batch) {
    observedNodes.get(node)?.()
  }
}

function scheduleTruncatedFlush() {
  if (isWindowResizing() || sharedRaf || dirtyNodes.size === 0) return
  if (typeof requestAnimationFrame === 'function') {
    sharedRaf = requestAnimationFrame(flushTruncatedMeasures)
  } else {
    flushTruncatedMeasures()
  }
}

function observeTruncatedNode(node: HTMLElement, onMeasure: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  if (!sharedObserver) {
    sharedObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement && observedNodes.has(entry.target)) {
          dirtyNodes.add(entry.target)
        }
      }
      scheduleTruncatedFlush()
    })
  }
  if (!sharedResizeUnsub) {
    sharedResizeUnsub = subscribeWindowResizing(() => {
      if (!isWindowResizing() && dirtyNodes.size > 0) {
        scheduleTruncatedFlush()
      }
    })
  }
  observedNodes.set(node, onMeasure)
  sharedObserver.observe(node)
  return () => {
    observedNodes.delete(node)
    dirtyNodes.delete(node)
    sharedObserver?.unobserve(node)
    if (observedNodes.size === 0) {
      sharedObserver?.disconnect()
      sharedObserver = null
      if (sharedRaf) {
        cancelAnimationFrame(sharedRaf)
        sharedRaf = 0
      }
      sharedResizeUnsub?.()
      sharedResizeUnsub = null
    }
  }
}

export default function TruncatedText({
  as = 'span', children, tooltip, side = 'top', className = '', triggerClassName = 'flex w-full min-w-0',
  triggerAs, tooltipClassName, disabled = false, ...rest
}: TruncatedTextProps) {
  const textRef = useRef<HTMLElement | null>(null)
  const [truncated, setTruncated] = useState(false)
  const tooltipContent = tooltip ?? (typeof children === 'string' || typeof children === 'number' ? String(children) : null)

  const measure = useCallback(() => {
    const node = textRef.current
    if (!node) return
    const next = node.clientWidth > 0 && node.scrollWidth - node.clientWidth > 1
    setTruncated(cur => (cur === next ? cur : next))
  }, [])

  useLayoutEffect(() => {
    const node = textRef.current
    if (!node) return undefined
    queueMicrotask(measure)
    const unobserve = observeTruncatedNode(node, measure)
    let cancelled = false
    if (typeof document !== 'undefined') document.fonts?.ready.then(() => { if (!cancelled) measure() }).catch(() => undefined)
    return () => { cancelled = true; unobserve() }
  }, [measure, children, tooltip])

  const setTextRef = useCallback((node: HTMLElement | null) => { textRef.current = node }, [])
  const Tag = as
  const isBlock = as === 'div' || as === 'p' || as === 'h3' || as === 'h4'

  return (
    <Tooltip
      content={tooltipContent} side={side} disabled={disabled || !truncated || !tooltipContent}
      triggerAs={triggerAs ?? (isBlock ? 'div' : 'span')}
      triggerClassName={`app-truncate-trigger ${triggerClassName}`.trim()}
      className={tooltipClassName}
    >
      <Tag {...rest} ref={setTextRef} className={`app-truncate ${className}`.trim()} data-truncated={truncated ? 'true' : undefined}>
        {children}
      </Tag>
    </Tooltip>
  )
}
