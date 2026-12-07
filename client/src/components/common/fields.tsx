import { useEffect, useRef, type ComponentProps } from 'react'

import { GlassCheckbox as KitCheckbox, GlassSelect as KitSelect, type GlassSelectOption } from '@/components/glass'

export interface SelectFieldOption {
  value: string | number
  label: string
  disabled?: boolean
}

export interface SelectFieldProps {
  id?: string
  name?: string
  /** Accessible name; the visible label stays with the caller. */
  label?: string
  value: string | number
  onChange: (value: string) => void
  options: SelectFieldOption[]
  placeholder?: string
  disabled?: boolean
  className?: string
  describedBy?: string
  invalid?: boolean
  errorMessage?: string
}

/**
 * Application select wrapper over the Liquid Glass `GlassSelect` primitive.
 */
export function SelectField({
  id,
  name,
  label,
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  className = '',
  describedBy,
  invalid = false,
  errorMessage,
}: SelectFieldProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const trigger = hostRef.current?.querySelector<HTMLElement>('[role="combobox"]')
    if (!trigger) return
    // Fill clear glass with the app's solid surface so light cards do not sample the dark backdrop.
    trigger.setAttribute('data-glass-fill', '')
    trigger.style.backgroundColor = 'var(--app-surface-solid)'
    if (id) trigger.id = id
    else trigger.removeAttribute('id')
    if (label) trigger.setAttribute('aria-label', label)
    else trigger.removeAttribute('aria-label')
    if (describedBy) trigger.setAttribute('aria-describedby', describedBy)
    else trigger.removeAttribute('aria-describedby')
    if (invalid) trigger.setAttribute('aria-invalid', 'true')
    else trigger.removeAttribute('aria-invalid')
    if (errorMessage) trigger.setAttribute('aria-errormessage', errorMessage)
    else trigger.removeAttribute('aria-errormessage')
  }, [id, label, describedBy, invalid, errorMessage])

  const placeholderOption = options.find((option) => String(option.value) === '')
  const selectOptions: GlassSelectOption[] = options
    .filter((option) => String(option.value) !== '')
    .map((option) => ({ value: String(option.value), label: option.label, disabled: option.disabled }))
  const current = value === '' || value === null || value === undefined ? null : String(value)

  return (
    <span ref={hostRef} className={`glass-select-field ${className}`.trim()}>
      <KitSelect
        label={<span className="sr-only">{label ?? ''}</span>}
        placeholder={placeholder ?? placeholderOption?.label ?? ''}
        options={selectOptions}
        value={current}
        onValueChange={(next) => onChange(next ?? '')}
        disabled={disabled}
        name={name}
        className="!w-full !gap-0"
      />
    </span>
  )
}

/**
 * Official GlassSelect for call sites that need a richer option label than
 * SelectField's plain string. It applies the same solid-fill treatment so the
 * trigger and its popup do not sample the dark backdrop in day mode.
 */
export function GlassSelectWithFill({ className = '', ...props }: ComponentProps<typeof KitSelect>) {
  const hostRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const trigger = hostRef.current?.querySelector<HTMLElement>('[role="combobox"]')
    if (!trigger) return
    trigger.setAttribute('data-glass-fill', '')
    trigger.style.backgroundColor = 'var(--app-surface-solid)'
  }, [])

  return (
    <span ref={hostRef} className="glass-select-field">
      <KitSelect {...props} className={className} />
    </span>
  )
}

export interface CheckboxFieldProps {
  id?: string
  name?: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  className?: string
  /** Accessible name when the caller has no wrapping label. */
  label?: string
  size?: 'sm' | 'md' | 'lg'
  shape?: 'rounded' | 'circle'
}

/**
 * Application checkbox wrapper over the Liquid Glass `Checkbox` primitive.
 */
export function CheckboxField({
  id,
  name,
  checked,
  onChange,
  disabled = false,
  className = '',
  label,
  size = 'md',
  shape = 'circle',
}: CheckboxFieldProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const control = hostRef.current?.querySelector<HTMLElement>('[role="checkbox"]')
    if (!control) return
    if (id) control.id = id
    else control.removeAttribute('id')
    if (label) control.setAttribute('aria-label', label)
    else control.removeAttribute('aria-label')
  }, [id, label])

  return (
    <span ref={hostRef} className={`glass-checkbox-field inline-flex ${className}`.trim()}>
      <KitCheckbox
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        name={name}
        label=""
        size={size}
        shape={shape}
      />
    </span>
  )
}
