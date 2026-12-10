import { useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import Tooltip from './Tooltip'

type TagName = 'span' | 'div' | 'strong' | 'small' | 'p' | 'h3' | 'h4'
interface TruncatedTextProps extends HTMLAttributes<HTMLElement> {
  as?: TagName; children: ReactNode; tooltip?: ReactNode; side?: 'top' | 'bottom'
  triggerClassName?: string; triggerAs?: 'span' | 'div'; tooltipClassName?: string; disabled?: boolean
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
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    obs?.observe(node)
    let cancelled = false
    if (typeof document !== 'undefined') document.fonts?.ready.then(() => { if (!cancelled) measure() }).catch(() => undefined)
    return () => { cancelled = true; obs?.disconnect() }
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
