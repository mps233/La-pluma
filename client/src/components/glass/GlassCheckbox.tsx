import { forwardRef, useId } from 'react'
import { Check } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface } from './GlassSurface'
import { useControllableState } from './core/ariaPrimitives'
import './glass-controls.css'

export interface GlassCheckboxProps {
  id?: string
  checked?: boolean
  defaultChecked?: boolean
  onChange?: (checked: boolean) => void
  label?: string
  description?: string
  'aria-label'?: string
  theme?: 'light' | 'dark'
  color?: string
  shape?: 'rounded' | 'circle'
  size?: 'sm' | 'md' | 'lg'
  disabled?: boolean
  name?: string
  /** Retained for call-site compatibility. */
  swell?: number
  className?: string
}

export type CheckboxProps = GlassCheckboxProps

const BOX_SIZES: Record<'sm' | 'md' | 'lg', { box: number; icon: number }> = {
  sm: { box: 18, icon: 11 },
  md: { box: 22, icon: 13 },
  lg: { box: 28, icon: 16 },
}

const FOCUS_OUTLINE =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'

export const GlassCheckbox = forwardRef<HTMLButtonElement, GlassCheckboxProps>(
  function GlassCheckbox(
    {
      id,
      checked,
      defaultChecked = false,
      onChange,
      label = '',
      description,
      'aria-label': ariaLabel,
      theme,
      color,
      shape = 'rounded',
      size = 'md',
      disabled = false,
      name,
      swell: _swell,
      className = '',
    },
    ref,
  ) {
    void _swell
    const generatedId = useId()
    const controlId = id ?? generatedId
    const dims = BOX_SIZES[size]

    const [on, setOn] = useControllableState<boolean>({
      value: checked,
      defaultValue: defaultChecked,
      onChange,
    })

    const toggle = () => {
      if (disabled) return
      setOn(!on)
    }

    const control = (
      <>
        <GlassSurface
          ref={ref as React.Ref<HTMLElement>}
          as="button"
          id={controlId}
          type="button"
          role="checkbox"
          aria-checked={on}
          aria-label={ariaLabel}
          disabled={disabled}
          material={on ? 'prominent' : 'regular'}
          interactive="card"
          meniscus={false}
          caustic
          tint={on ? (color ?? 'var(--app-accent-action)') : undefined}
          data-shape={shape}
          data-state={on ? 'checked' : 'unchecked'}
          onClick={toggle}
          style={{ width: dims.box, height: dims.box }}
          className={cn('lg-checkbox', FOCUS_OUTLINE, className)}
        >
          <span aria-hidden="true" className="lg-checkbox-mark">
            <Check size={dims.icon} strokeWidth={2.5} aria-hidden="true" />
          </span>
        </GlassSurface>
        {name && on && !disabled ? <input type="hidden" aria-hidden="true" name={name} value="on" /> : null}
      </>
    )

    if (!label) {
      return (
        <span data-theme={theme} className="inline-flex items-center">
          {control}
        </span>
      )
    }

    return (
      <div data-theme={theme} className="inline-flex items-start gap-3">
        {control}
        <label
          htmlFor={controlId}
          className="relative flex cursor-pointer flex-col justify-center select-none"
          style={{ minHeight: dims.box }}
        >
          <span className="text-[13px] leading-5 font-medium text-[var(--app-text)]">{label}</span>
          {description ? <span className="text-[12px] text-[var(--app-text-soft)]">{description}</span> : null}
        </label>
      </div>
    )
  },
)

export { GlassCheckbox as Checkbox }
export default GlassCheckbox
