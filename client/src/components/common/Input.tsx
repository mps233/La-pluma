import { useId, useRef, type ChangeEvent, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import { GlassInput, type GlassInputSize } from '@/components/glass'
import { SelectField, CheckboxField } from './fields'

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'size' | 'value' | 'defaultValue'> {
  ref?: Ref<HTMLInputElement>; label?: string; placeholder?: string; value: string | number; onChange: (value: string) => void
  type?: 'text' | 'number' | 'password' | 'email' | 'search' | 'url'; disabled?: boolean; error?: string; hint?: string
  reserveMessage?: boolean; icon?: ReactNode; start?: ReactNode; end?: ReactNode; clearable?: boolean; clearLabel?: string
  size?: GlassInputSize; className?: string; glassClassName?: string; inputClassName?: string
}

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
  label?: string; value: string | number; onChange: (value: string) => void
  options?: Array<{ value: string | number; label: string }>; disabled?: boolean; error?: string; hint?: string
  reserveMessage?: boolean; className?: string
}

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type'> {
  label?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; className?: string
}

function FieldShell({ id, label, error, hint, reserveMessage, className, children }: {
  id: string; label?: string; error?: string; hint?: string; reserveMessage?: boolean; className: string; children: ReactNode
}) {
  const showMessageSlot = reserveMessage || error !== undefined || hint !== undefined
  return (
    <div className={className}>
      {label && <label htmlFor={id} className="mb-2 block text-sm font-medium text-secondary">{label}</label>}
      {children}
      {showMessageSlot && (
        <div className="mt-2 min-h-4 text-xs leading-4">
          {error ? (
            <p id={`${id}-error`} className="form-error-text" role="alert">{error}</p>
          ) : hint ? (
            <p id={`${id}-hint`} className="text-tertiary">{hint}</p>
          ) : (
            <span className="block min-h-4" aria-hidden="true" />
          )}
        </div>
      )}
    </div>
  )
}

export default function Input({
  ref, id, label, placeholder, value, onChange, type = 'text', disabled = false, error, hint, reserveMessage, icon, start, end,
  clearable = true, clearLabel = '清空', size = 'md', className = '', glassClassName = '', inputClassName = '',
  'aria-describedby': ariaDescribedBy, 'aria-errormessage': ariaErrorMessage, 'aria-invalid': ariaInvalid, ...props
}: InputProps) {
  const generatedId = useId()
  const inputId = id ?? `input-${generatedId}`
  const errorId = `${inputId}-error`
  const describedBy = [ariaDescribedBy, error ? errorId : hint ? `${inputId}-hint` : undefined].filter(Boolean).join(' ') || undefined
  const handledRef = useRef<string | null>(null)
  const onValueChange = (next: string) => { handledRef.current = next; queueMicrotask(() => { handledRef.current = null }); onChange(next) }
  const onNativeChange = (e: ChangeEvent<HTMLInputElement>) => { if (handledRef.current !== e.target.value) onChange(e.target.value) }
  const leading = start ?? (icon ? <span className="app-input-leading-icon inline-flex items-center">{icon}</span> : undefined)

  return (
    <FieldShell id={inputId} label={label} error={error} hint={hint} reserveMessage={reserveMessage} className={className}>
      <GlassInput
        ref={ref} id={inputId} type={type} size={size} value={value == null ? '' : String(value)}
        onValueChange={onValueChange} onChange={onNativeChange} placeholder={placeholder} disabled={disabled}
        start={leading} end={end} clearable={clearable} clearLabel={clearLabel}
        aria-invalid={error ? true : ariaInvalid} aria-describedby={describedBy}
        aria-errormessage={error ? (ariaErrorMessage ?? errorId) : ariaErrorMessage}
        className={`app-glass-input w-full ${error ? 'form-error-surface' : ''} ${glassClassName}`.trim()}
        inputClassName={`${icon ? 'app-input-has-icon' : ''} ${inputClassName}`.trim()}
        {...props}
      />
    </FieldShell>
  )
}

export function Select({
  id, label, value, onChange, options = [], disabled = false, error, hint, reserveMessage, className = '',
  'aria-describedby': ariaDescribedBy, 'aria-errormessage': ariaErrorMessage, 'aria-invalid': ariaInvalid, 'aria-label': ariaLabel, ...props
}: SelectProps) {
  const generatedId = useId()
  const selectId = id ?? `select-${generatedId}`
  const errorId = `${selectId}-error`
  const describedBy = [ariaDescribedBy, error ? errorId : hint ? `${selectId}-hint` : undefined].filter(Boolean).join(' ') || undefined
  return (
    <FieldShell id={selectId} label={label} error={error} hint={hint} reserveMessage={reserveMessage} className={className}>
      <SelectField
        id={selectId} name={props.name} label={label ?? ariaLabel} value={value} onChange={onChange} options={options}
        disabled={disabled} describedBy={describedBy} invalid={!!error || !!ariaInvalid}
        errorMessage={error ? (ariaErrorMessage ?? errorId) : ariaErrorMessage}
      />
    </FieldShell>
  )
}

export function Checkbox({ label, checked, onChange, disabled = false, className = '', id, name }: CheckboxProps) {
  return (
    <label className={`app-checkbox group ${disabled ? 'cursor-not-allowed opacity-50' : ''} ${className}`}>
      <CheckboxField id={id} name={name} checked={checked} onChange={onChange} disabled={disabled} label={label} />
      {label && <span className="text-sm text-secondary transition-colors group-hover:text-[var(--app-accent)]">{label}</span>}
    </label>
  )
}
