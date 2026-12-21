import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { ArrowRight, Check, LoaderCircle } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import type { GlassInteractiveMode } from './core/liquidPhysics'
import './glass-controls.css'

export type GlassActionState = 'idle' | 'pending' | 'success'

export interface GlassActionSweep {
  change?: () => unknown
  from?: string
  colors?: readonly string[] | null
  tune?: Record<string, unknown>
}

export interface GlassActionButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'onClick' | 'color'> {
  children: ReactNode
  onAction: () => unknown
  onActionError?: (error: unknown) => void
  pendingLabel?: ReactNode
  successLabel?: ReactNode
  errorLabel?: ReactNode
  resetAfter?: number
  resetKey?: unknown
  icon?: ReactNode
  sweep?: boolean | GlassActionSweep
  material?: GlassMaterial
  interactive?: GlassInteractiveMode
  size?: 'sm' | 'md' | 'lg'
  tint?: number | string
  variant?: 'primary' | 'secondary' | 'danger' | 'success'
  loading?: boolean
  className?: string
}

const SIZES = {
  sm: { host: 'h-8 pl-4 text-[13px]', drop: 'size-8 [&_svg]:size-3.5', apart: 46, merged: 32, dividerRight: 32 },
  md: { host: 'h-10 pl-5 text-sm', drop: 'size-10 [&_svg]:size-4', apart: 56, merged: 38, dividerRight: 40 },
  lg: { host: 'h-12 pl-6 text-[15px]', drop: 'size-12 [&_svg]:size-[18px]', apart: 66, merged: 44, dividerRight: 48 },
} as const

const VARIANT_CLASSES: Record<NonNullable<GlassActionButtonProps['variant']>, string> = {
  primary: 'bg-[var(--app-accent-action)] text-[var(--app-on-accent)]',
  secondary: 'text-[var(--app-text)]',
  danger: 'bg-[var(--app-danger-action)] text-[var(--app-on-accent)]',
  success: 'bg-[var(--app-success-action)] text-[var(--app-on-accent)]',
}

export const GlassActionButton = forwardRef<HTMLButtonElement, GlassActionButtonProps>(
  function GlassActionButton(
    {
      children,
      onAction,
      onActionError,
      pendingLabel,
      successLabel,
      errorLabel,
      resetAfter = 0,
      resetKey,
      icon,
      sweep = false,
      material = 'clear',
      interactive = 'card',
      size = 'md',
      tint,
      variant,
      loading = false,
      disabled = false,
      className = '',
      style,
      type = 'button',
      ...rest
    },
    ref,
  ) {
    const s = SIZES[size]
    const [prevResetKey, setPrevResetKey] = useState(resetKey)
    const [state, setState] = useState<GlassActionState>('idle')
    const [failed, setFailed] = useState(false)
    const aliveRef = useRef(true)
    const runIdRef = useRef(0)

    if (!Object.is(prevResetKey, resetKey)) {
      setPrevResetKey(resetKey)
      setState('idle')
      setFailed(false)
    }

    useEffect(() => {
      aliveRef.current = true
      return () => {
        aliveRef.current = false
      }
    }, [])

    useEffect(() => {
      runIdRef.current += 1
    }, [resetKey])

    useEffect(() => {
      if (state !== 'success' || !resetAfter) return
      const timer = setTimeout(() => setState('idle'), resetAfter)
      return () => clearTimeout(timer)
    }, [state, resetAfter])

    const effectiveState: GlassActionState = loading ? 'pending' : state
    const isBusy = effectiveState === 'pending'
    const isIdle = effectiveState === 'idle'

    const visibleLabel =
      effectiveState === 'pending'
        ? (pendingLabel ?? children)
        : effectiveState === 'success'
          ? (successLabel ?? children)
          : failed
            ? (errorLabel ?? children)
            : children

    const handlePress = () => {
      if (!isIdle || disabled) return
      const id = ++runIdRef.current
      const isCurrent = () => aliveRef.current && id === runIdRef.current
      setFailed(false)
      setState('pending')

      const work = new Promise<unknown>((resolve) => {
        resolve(onAction())
      })

      const land = () => {
        if (!isCurrent()) return
        setState('success')
      }

      const fail = (error: unknown) => {
        if (isCurrent()) {
          setState('idle')
          setFailed(true)
        }
        onActionError?.(error)
      }

      const turn = sweep === true ? {} : sweep || null
      if (!turn || !turn.change) {
        void work.then(land, fail)
        return
      }

      void work.then(() => {
        if (!isCurrent()) return
        const applyChange = () => {
          flushSync(() => {
            land()
            turn.change?.()
          })
        }
        const doc = typeof document !== 'undefined'
          ? (document as Document & { startViewTransition?: (cb: () => void) => unknown })
          : null
        if (doc?.startViewTransition) {
          doc.startViewTransition(applyChange)
        } else {
          applyChange()
        }
      }, fail)
    }

    const variantClass = variant ? VARIANT_CLASSES[variant] : ''
    const hasOwnBg =
      /(^|\s)!?bg-/.test(`${className} ${variantClass}`)
      || Boolean(style?.backgroundColor || style?.background)
    const resolvedTint = typeof tint === 'string' ? tint : undefined
    const defaultText = /(^|\s)!?text-/.test(`${className} ${variantClass}`) || style?.color
      ? ''
      : 'text-[var(--app-text)]'

    return (
      <GlassSurface
        {...rest}
        ref={ref as React.Ref<HTMLElement>}
        as="button"
        type={type}
        disabled={disabled}
        material={material}
        interactive={interactive}
        tint={resolvedTint}
        data-state={effectiveState}
        data-has-own-bg={hasOwnBg && material === 'tinted' ? 'true' : undefined}
        aria-busy={isBusy || undefined}
        aria-disabled={!isIdle || disabled || undefined}
        onClick={handlePress}
        style={{
          paddingRight: isIdle ? s.apart : s.merged,
          ...style,
        }}
        className={cn(
          'lg-action-button lg-button rounded-full font-semibold whitespace-nowrap select-none',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]',
          s.host,
          defaultText,
          variantClass,
          className,
        )}
      >
        <span aria-hidden="true" className="lg-action-button-label inline-flex items-center">
          {visibleLabel}
        </span>

        {isIdle ? (
          <span
            aria-hidden="true"
            className="lg-action-button-divider"
            style={{ right: s.dividerRight }}
          />
        ) : null}

        <span
          aria-hidden="true"
          data-glass-drop=""
          className={cn('lg-action-button-drop [&_svg]:shrink-0', s.drop)}
          style={{
            transform: isIdle ? 'translateX(0)' : 'translateX(-3px)',
          }}
        >
          {effectiveState === 'pending' ? (
            <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
          ) : effectiveState === 'success' ? (
            <Check aria-hidden="true" />
          ) : (
            icon ?? <ArrowRight aria-hidden="true" />
          )}
        </span>

        <span className="sr-only">{children}</span>
        <span role="status" className="sr-only">
          {effectiveState === 'pending'
            ? (pendingLabel ?? '')
            : effectiveState === 'success'
              ? (successLabel ?? '')
              : failed
                ? (errorLabel ?? '')
                : ''}
        </span>
      </GlassSurface>
    )
  },
)

export default GlassActionButton
