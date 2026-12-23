import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { X } from '@/icons'
import { prefersReducedMotion } from '@/lib/spring'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import './glass-controls.css'

export type GlassInputSize = 'sm' | 'md' | 'lg'

const INPUT_SHAKE = {
  x: [0, -2, 2, -2, 2, 0] as const,
  ms: 200,
  ease: 'cubic-bezier(.42,0,1,1)',
}

export interface GlassInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'size' | 'color'> {
  /** 32, 40 or 48 px tall. Default `md`. */
  size?: GlassInputSize
  /** Leading adornment inside the glass field. */
  start?: ReactNode
  /** Alias for `start`. */
  leadingIcon?: ReactNode
  /** Trailing adornment inside the glass field (before the clear button). */
  end?: ReactNode
  /** Alias for `end`. */
  trailing?: ReactNode
  /** Show a clear droplet button while the field has text. Default `true`. */
  clearable?: boolean
  /** Accessible name for the clear button. Default `'Clear'`. */
  clearLabel?: string
  /** Called when the clear button is pressed. */
  onClear?: () => void
  /** Called with the next string value on edits and clear presses. */
  onValueChange?: (value: string) => void
  /** Marks the field invalid visually and semantically. */
  error?: boolean | string
  /** Shake horizontally when the input fails validation. Default `true`. */
  shake?: boolean
  /** Glass look. Default `clear`. */
  material?: GlassMaterial
  /** Optional CSS token tint override (legacy numeric tint accepted for compatibility). */
  tint?: number | string
  /** Optional backdrop blur override in px. */
  blur?: number
  /** Enable Chromium SVG SDF meniscus optics (boolean or legacy object). */
  optics?: boolean | Record<string, unknown>
  /** On the glass host wrapper. */
  className?: string
  /** On the native `<input>` element inside. */
  inputClassName?: string
}

// 16px on mobile avoids iOS Safari focus auto-zoom at every size.
const SIZES: Record<GlassInputSize, { h: number; pad: number; text: string; icon: string }> = {
  sm: { h: 32, pad: 12, text: 'text-[16px] sm:text-[13px]', icon: '[&_svg]:size-3.5' },
  md: { h: 40, pad: 16, text: 'text-[16px] sm:text-sm', icon: '[&_svg]:size-4' },
  lg: { h: 48, pad: 18, text: 'text-[16px]', icon: '[&_svg]:size-[18px]' },
}

const CLEAR_FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

export const GlassInput = forwardRef<HTMLInputElement, GlassInputProps>(function GlassInput(
  {
    size = 'md',
    start,
    leadingIcon,
    end,
    trailing,
    clearable = true,
    clearLabel = 'Clear',
    onClear,
    onValueChange,
    onChange,
    error,
    shake = true,
    material = 'clear',
    tint,
    blur,
    optics = false,
    className = '',
    inputClassName = '',
    value,
    defaultValue,
    disabled,
    readOnly,
    style,
    'aria-invalid': ariaInvalid,
    ...rest
  },
  forwardedRef,
) {
  const s = SIZES[size]
  const hostRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const setInputRef = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node
      if (typeof forwardedRef === 'function') {
        forwardedRef(node)
      } else if (forwardedRef) {
        forwardedRef.current = node
      }
    },
    [forwardedRef],
  )

  const isControlled = value !== undefined
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(() =>
    defaultValue == null ? '' : String(defaultValue),
  )

  const currentText = isControlled
    ? (value == null ? '' : String(value))
    : uncontrolledValue
  const filled = currentText !== ''
  const showClear = clearable && filled && !disabled && !readOnly

  const handleNativeChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const next = event.target.value
      if (!isControlled) {
        setUncontrolledValue(next)
      }
      onValueChange?.(next)
      onChange?.(event)
    },
    [isControlled, onChange, onValueChange],
  )

  const handleClear = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      if (disabled || readOnly) return

      const inputEl = inputRef.current
      if (!isControlled) {
        setUncontrolledValue('')
        if (inputEl) {
          inputEl.value = ''
        }
      }

      onClear?.()

      if (onValueChange) {
        onValueChange('')
      } else if (onChange && inputEl) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
        descriptor?.set?.call(inputEl, '')
        inputEl.dispatchEvent(new Event('input', { bubbles: true }))
      }

      inputEl?.focus()
    },
    [disabled, isControlled, onChange, onClear, onValueChange, readOnly],
  )

  const handleHostMouseDown = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (disabled) return
      const target = event.target as HTMLElement | null
      if (target && (target === inputRef.current || target.closest('button'))) return
      event.preventDefault()
      inputRef.current?.focus()
    },
    [disabled],
  )

  // Validation shake on native `invalid` or `aria-invalid` transition to `"true"`.
  useEffect(() => {
    const host = hostRef.current
    const input = inputRef.current
    if (!host || !input || !shake) return
    const targetEl = host.closest<HTMLElement>('[data-slot="field"]') ?? host

    let running: Animation | undefined
    const playShake = () => {
      if (prefersReducedMotion() || typeof targetEl.animate !== 'function') return
      if (running?.playState === 'running' && Number(running.currentTime ?? 0) < 60) return
      running?.cancel()
      running = targetEl.animate(
        INPUT_SHAKE.x.map((x) => ({ transform: `translateX(${x}px)`, easing: INPUT_SHAKE.ease })),
        { duration: INPUT_SHAKE.ms },
      )
    }

    let wasInvalid = input.getAttribute('aria-invalid') === 'true'
    const observer =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            const nowInvalid = input.getAttribute('aria-invalid') === 'true'
            if (nowInvalid && !wasInvalid) playShake()
            wasInvalid = nowInvalid
          })
        : null
    observer?.observe(input, { attributes: true, attributeFilter: ['aria-invalid'] })
    input.addEventListener('invalid', playShake)

    return () => {
      observer?.disconnect()
      input.removeEventListener('invalid', playShake)
      running?.cancel()
    }
  }, [shake])

  const leading = start ?? leadingIcon
  const trailingNode = end ?? trailing
  const resolvedTint = typeof tint === 'string' ? tint : undefined
  const widthClass = /(^|\s)!?(w-|max-w-full)/.test(className) ? '' : 'w-72 max-w-full'
  const isInvalid = Boolean(error) || ariaInvalid === true || ariaInvalid === 'true'

  return (
    <GlassSurface
      ref={hostRef as React.Ref<HTMLElement>}
      as="div"
      material={material}
      interactive="none"
      meniscus={false}
      caustic={false}
      tint={resolvedTint}
      blur={blur}
      optics={optics === true}
      data-disabled={disabled ? 'true' : undefined}
      onMouseDown={handleHostMouseDown}
      style={{ height: s.h, paddingLeft: s.pad, paddingRight: s.pad, ...style }}
      className={cn(
        'app-glass-input lg-input-host gap-2',
        s.text,
        s.icon,
        widthClass,
        error ? 'form-error-surface' : '',
        className,
      )}
    >
      {leading ? (
        <span className="flex shrink-0 items-center whitespace-nowrap text-[var(--app-text-soft)] select-none">
          {leading}
        </span>
      ) : null}

      <input
        {...rest}
        ref={setInputRef}
        value={isControlled ? currentText : undefined}
        defaultValue={isControlled ? undefined : defaultValue}
        disabled={disabled}
        readOnly={readOnly}
        aria-invalid={isInvalid ? true : ariaInvalid}
        onChange={handleNativeChange}
        className={cn('lg-input-field', inputClassName)}
      />

      {trailingNode ? (
        <span className="flex shrink-0 items-center whitespace-nowrap text-[var(--app-text-soft)] select-none">
          {trailingNode}
        </span>
      ) : null}

      {clearable ? (
        <>
          <span
            aria-hidden="true"
            className="lg-input-spacer -ml-2"
            style={{ width: showClear ? Math.max(0, s.h - s.pad * 0.5) : 0 }}
          />
          <button
            type="button"
            data-glass-drop=""
            data-shown={showClear ? 'true' : 'false'}
            aria-label={clearLabel}
            aria-hidden={!showClear || undefined}
            tabIndex={showClear ? 0 : -1}
            onClick={handleClear}
            style={{ width: s.h, height: s.h }}
            className={cn('lg-input-clear', CLEAR_FOCUS, !showClear && 'pointer-events-none')}
          >
            <span aria-hidden="true" className="lg-input-clear-glyph">
              <X size={13} strokeWidth={2.25} aria-hidden="true" />
            </span>
          </button>
        </>
      ) : null}
    </GlassSurface>
  )
})

export default GlassInput
