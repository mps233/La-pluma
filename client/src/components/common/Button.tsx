import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { GlassButton, ReactBitsGlassButton, type GlassMaterial } from '@/components/glass'
import ActivityIndicator from './ActivityIndicator'
import Tooltip from './Tooltip'

type BaseBtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'onClick' | 'onAnimationStart' | 'onDrag' | 'onDragEnd' | 'onDragStart'>

interface ButtonProps extends BaseBtnProps {
  children?: ReactNode; variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'outline'
  size?: 'sm' | 'md' | 'lg'; disabled?: boolean; loading?: boolean; loadingText?: ReactNode
  statusKey?: string | number; fullWidth?: boolean; icon?: ReactNode; type?: 'button' | 'submit' | 'reset'
  liquid?: boolean
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void
}

interface IconButtonProps extends BaseBtnProps {
  icon: ReactNode; variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md' | 'lg'
  disabled?: boolean; title?: string; tooltip?: ReactNode; tooltipSide?: 'top' | 'bottom'
  liquid?: boolean
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void
}

const SURFACE = 'text-[var(--app-text)]'
const GLASS_VARIANT_CLASS: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'text-[var(--app-on-accent)]',
  secondary: SURFACE,
  danger: 'text-[var(--app-on-accent)]',
  success: 'text-[var(--app-on-accent)]',
  ghost: SURFACE,
  outline: SURFACE,
}
const GLASS_VARIANT_MATERIAL: Record<NonNullable<ButtonProps['variant']>, GlassMaterial> = {
  primary: 'prominent',
  secondary: 'regular',
  danger: 'prominent',
  success: 'prominent',
  ghost: 'clear',
  outline: 'regular',
}
const GLASS_VARIANT_TINT: Partial<Record<NonNullable<ButtonProps['variant']>, string>> = {
  primary: 'var(--app-glass-prominent-bg)',
  danger: 'var(--app-danger-action)',
  success: 'var(--app-success-action)',
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function Button({
  children, variant = 'primary', size = 'md', disabled = false, loading = false, loadingText = '加载中...',
  statusKey, fullWidth = false, liquid = false, onClick, className = '', icon, type = 'button', tabIndex, style, ...props
}: ButtonProps) {
  const isDisabled = disabled || loading
  const buttonRef = useRef<HTMLButtonElement>(null)
  const measuredWidthRef = useRef<number | null>(null)
  const wasLoadingRef = useRef(loading)
  const prevLabelRef = useRef<{ sig: string; node: ReactNode } | null>(null)
  const [exitingLabel, setExitingLabel] = useState<ReactNode>(null)
  const [swapCount, setSwapCount] = useState(0)

  const labelSig = statusKey != null
    ? String(statusKey)
    : (typeof children === 'string' || typeof children === 'number' ? String(children) : '')

  useLayoutEffect(() => {
    const el = buttonRef.current
    if (!el || fullWidth) {
      wasLoadingRef.current = loading
      return
    }

    let cleanupTimer: number | null = null
    let fadeTimer: number | null = null
    const clearWidthLock = () => {
      el.style.width = ''
      el.style.transition = ''
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === 'width') clearWidthLock()
    }

    if (loading) {
      if (measuredWidthRef.current !== null && measuredWidthRef.current > 0) {
        el.style.transition = ''
        el.style.width = `${measuredWidthRef.current}px`
      }
      wasLoadingRef.current = true
      return
    }

    const prevWidth = measuredWidthRef.current
    const prevLabel = prevLabelRef.current
    el.style.transition = 'none'
    el.style.width = ''
    const nextWidth = el.getBoundingClientRect().width
    if (nextWidth > 0) measuredWidthRef.current = nextWidth

    const labelChanged = prevLabel !== null && labelSig !== '' && prevLabel.sig !== '' && prevLabel.sig !== labelSig
    const widthDelta = prevWidth !== null && nextWidth > 0 ? Math.abs(nextWidth - prevWidth) : 0
    const shouldAnimate = !prefersReducedMotion() && prevWidth !== null && prevWidth > 0 && nextWidth > 0 && (widthDelta >= 1 || (wasLoadingRef.current && labelChanged))

    if (shouldAnimate && widthDelta >= 1) {
      el.style.width = `${prevWidth}px`
      void el.offsetWidth
      el.addEventListener('transitionend', onTransitionEnd)
      el.style.transition = 'width var(--app-duration-slow) var(--app-ease-emphasized)'
      el.style.width = `${nextWidth}px`
      cleanupTimer = window.setTimeout(clearWidthLock, 320)
    } else {
      clearWidthLock()
    }

    if (!prefersReducedMotion() && nextWidth > 0 && labelChanged && !wasLoadingRef.current) {
      setExitingLabel(prevLabel.node)
      setSwapCount(c => c + 1)
      fadeTimer = window.setTimeout(() => setExitingLabel(null), 260)
    }

    prevLabelRef.current = { sig: labelSig, node: children }
    wasLoadingRef.current = false

    return () => {
      el.removeEventListener('transitionend', onTransitionEnd)
      if (cleanupTimer !== null) window.clearTimeout(cleanupTimer)
      if (fadeTimer !== null) window.clearTimeout(fadeTimer)
    }
  }, [loading, labelSig, children, size, fullWidth])

  const content = loading ? (
    <span className="app-glass-button-busy inline-flex items-center justify-center">
      <ActivityIndicator size={size === 'sm' ? 'xs' : 'sm'} />
      <span className="sr-only">{loadingText}</span>
    </span>
  ) : (
    <span className="app-glass-button-label-box relative inline-flex items-center justify-center">
      {exitingLabel !== null && (
        <span aria-hidden="true" className="app-glass-button-label-exit pointer-events-none absolute inset-0 inline-flex items-center justify-center whitespace-nowrap">
          {exitingLabel}
        </span>
      )}
      <span key={swapCount} className={swapCount > 0 ? 'app-glass-button-label-enter inline-flex items-center justify-center whitespace-nowrap' : 'inline-flex items-center justify-center whitespace-nowrap'}>
        {children}
      </span>
    </span>
  )

  const sharedClassName = `app-glass-button app-glass-button-${size} relative ${GLASS_VARIANT_CLASS[variant]} ${fullWidth ? 'w-full' : ''} ${loading ? 'is-loading' : ''} ${className}`.trim()

  if (liquid) {
    return (
      <ReactBitsGlassButton
        {...props}
        ref={buttonRef}
        type={type}
        disabled={isDisabled}
        loading={loading}
        tabIndex={isDisabled ? -1 : tabIndex}
        style={style}
        onClick={isDisabled ? undefined : onClick}
        aria-disabled={isDisabled || undefined}
        aria-busy={loading || undefined}
        data-status-key={statusKey ?? undefined}
        icon={loading ? undefined : icon}
        tint={GLASS_VARIANT_TINT[variant] ?? 'auto'}
        borderRadius={25}
        size={size}
        fullWidth={fullWidth}
        className={sharedClassName}
      >
        {content}
      </ReactBitsGlassButton>
    )
  }

  return (
    <GlassButton
      {...props} ref={buttonRef} type={type} disabled={isDisabled} tabIndex={isDisabled ? -1 : tabIndex}
      style={style}
      onClick={isDisabled ? undefined : (e: React.MouseEvent<HTMLElement>) => onClick?.(e as unknown as React.MouseEvent<HTMLButtonElement>)}
      aria-disabled={isDisabled || undefined} aria-busy={loading || undefined} data-status-key={statusKey ?? undefined}
      icon={loading ? undefined : icon} iconPosition="start"
      material={GLASS_VARIANT_MATERIAL[variant]} tint={GLASS_VARIANT_TINT[variant]} size={size}
      className={sharedClassName}
    >
      {content}
    </GlassButton>
  )
}

export function IconButton({
  icon, variant = 'ghost', size = 'md', disabled = false, liquid = false, onClick, className = '', title, tooltip, tooltipSide, ...props
}: IconButtonProps) {
  const iconClassName = `app-glass-icon-button app-glass-icon-button-${size} !p-0 ${GLASS_VARIANT_CLASS[variant]} ${className}`.trim()
  const button = liquid ? (
    <ReactBitsGlassButton
      {...props}
      type="button"
      disabled={disabled}
      title={tooltip ? undefined : title}
      aria-label={props['aria-label'] ?? title}
      icon={icon}
      iconOnly
      tint={GLASS_VARIANT_TINT[variant] ?? 'auto'}
      borderRadius={25}
      size={size}
      onClick={onClick}
      className={iconClassName}
    />
  ) : (
    <GlassButton
      {...props} type="button" disabled={disabled} title={tooltip ? undefined : title}
      aria-label={props['aria-label'] ?? title} icon={icon}
      material={GLASS_VARIANT_MATERIAL[variant]} tint={GLASS_VARIANT_TINT[variant]} size={size}
      onClick={onClick ? (e: React.MouseEvent<HTMLElement>) => onClick(e as unknown as React.MouseEvent<HTMLButtonElement>) : undefined}
      className={iconClassName}
    />
  )
  return tooltip ? <Tooltip content={tooltip} side={tooltipSide}>{button}</Tooltip> : button
}
