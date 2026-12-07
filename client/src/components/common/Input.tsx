import { useId, useRef, type ChangeEvent, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import { GlassInput, type GlassInputSize } from '@/components/glass'
import { SelectField, CheckboxField } from './fields'

/**
 * 输入框组件 Props
 */
export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'size' | 'value' | 'defaultValue'> {
  ref?: Ref<HTMLInputElement>
  label?: string
  placeholder?: string
  value: string | number
  onChange: (value: string) => void
  type?: 'text' | 'number' | 'password' | 'email' | 'search' | 'url'
  disabled?: boolean
  error?: string
  hint?: string
  icon?: ReactNode
  start?: ReactNode
  end?: ReactNode
  clearable?: boolean
  clearLabel?: string
  size?: GlassInputSize
  className?: string
  glassClassName?: string
  inputClassName?: string
}

/**
 * 选择框组件 Props
 */
interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
  label?: string
  value: string | number
  onChange: (value: string) => void
  options?: Array<{ value: string | number; label: string }>
  disabled?: boolean
  error?: string
  hint?: string
  className?: string
}

/**
 * 复选框组件 Props
 */
interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type'> {
  label?: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  className?: string
}

/**
 * 输入框组件
 * 基于官方 Liquid Glass GlassInput，自带水滴清除按钮与校验反馈。
 */
export default function Input({
  ref,
  id,
  label,
  placeholder,
  value,
  onChange,
  type = 'text',
  disabled = false,
  error,
  hint,
  icon,
  start,
  end,
  clearable = true,
  clearLabel = '清空',
  size = 'md',
  className = '',
  glassClassName = '',
  inputClassName = '',
  'aria-describedby': ariaDescribedBy,
  'aria-errormessage': ariaErrorMessage,
  'aria-invalid': ariaInvalid,
  ...props
}: InputProps) {
  const generatedId = useId()
  const inputId = id ?? `input-${generatedId}`
  const errorId = `${inputId}-error`
  const hintId = `${inputId}-hint`
  const describedBy = [ariaDescribedBy, error ? errorId : hint ? hintId : undefined]
    .filter(Boolean)
    .join(' ') || undefined

  const stringValue = value === null || value === undefined ? '' : String(value)
  const handledInTickRef = useRef<string | null>(null)

  const handleValueChange = (next: string) => {
    handledInTickRef.current = next
    queueMicrotask(() => {
      handledInTickRef.current = null
    })
    onChange(next)
  }

  const handleNativeChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value
    if (handledInTickRef.current === next) return
    onChange(next)
  }

  const leading = start ?? (icon
    ? <span className="app-input-leading-icon inline-flex items-center">{icon}</span>
    : undefined)

  return (
    <div className={className}>
      {label && (
        <label htmlFor={inputId} className="mb-2 block text-sm font-medium text-secondary">
          {label}
        </label>
      )}

      <GlassInput
        ref={ref}
        id={inputId}
        type={type}
        size={size}
        value={stringValue}
        onValueChange={handleValueChange}
        onChange={handleNativeChange}
        placeholder={placeholder}
        disabled={disabled}
        start={leading}
        end={end}
        clearable={clearable}
        clearLabel={clearLabel}
        aria-invalid={error ? true : ariaInvalid}
        aria-describedby={describedBy}
        aria-errormessage={error ? (ariaErrorMessage ?? errorId) : ariaErrorMessage}
        className={`app-glass-input w-full ${error ? 'form-error-surface' : ''} ${glassClassName}`.trim()}
        inputClassName={`${icon ? 'app-input-has-icon' : ''} ${inputClassName}`.trim()}
        {...props}
      />

      {error && (
        <p id={errorId} className="form-error-text mt-2 text-xs" role="alert">
          {error}
        </p>
      )}

      {hint && !error && (
        <p id={hintId} className="mt-2 text-xs text-tertiary">
          {hint}
        </p>
      )}
    </div>
  )
}

/**
 * 选择框组件
 */
export function Select({
  id,
  label,
  value,
  onChange,
  options = [],
  disabled = false,
  error,
  hint,
  className = '',
  'aria-describedby': ariaDescribedBy,
  'aria-errormessage': ariaErrorMessage,
  'aria-invalid': ariaInvalid,
  'aria-label': ariaLabel,
  ...props
}: SelectProps) {
  const generatedId = useId()
  const selectId = id ?? `select-${generatedId}`
  const errorId = `${selectId}-error`
  const hintId = `${selectId}-hint`
  const describedBy = [ariaDescribedBy, error ? errorId : hint ? hintId : undefined]
    .filter(Boolean)
    .join(' ') || undefined
  return (
    <div className={className}>
      {label && (
        <label htmlFor={selectId} className="mb-2 block text-sm font-medium text-secondary">
          {label}
        </label>
      )}

      <SelectField
        id={selectId}
        name={props.name}
        label={label ?? ariaLabel}
        value={value}
        onChange={onChange}
        options={options}
        disabled={disabled}
        describedBy={describedBy}
        invalid={!!error || !!ariaInvalid}
        errorMessage={error ? (ariaErrorMessage ?? errorId) : ariaErrorMessage}
      />

      {error && (
        <p id={errorId} className="form-error-text mt-2 text-xs" role="alert">
          {error}
        </p>
      )}

      {hint && !error && (
        <p id={hintId} className="mt-2 text-xs text-tertiary">
          {hint}
        </p>
      )}
    </div>
  )
}

/**
 * 复选框组件
 */
export function Checkbox({
  label,
  checked,
  onChange,
  disabled = false,
  className = '',
  id,
  name,
}: CheckboxProps) {
  return (
    <label className={`app-checkbox group ${disabled ? 'cursor-not-allowed opacity-50' : ''} ${className}`}>
      <CheckboxField
        id={id}
        name={name}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        label={label}
      />
      {label && (
        <span className="text-sm text-secondary transition-colors group-hover:text-[var(--app-accent)]">
          {label}
        </span>
      )}
    </label>
  )
}
