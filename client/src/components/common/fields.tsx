import { useEffect, useRef, type ComponentProps } from 'react'
import { GlassCheckbox as KitCheckbox, GlassSelect as KitSelect, type GlassSelectOption } from '@/components/glass'

export interface SelectFieldOption { value: string | number; label: string; disabled?: boolean }
export interface SelectFieldProps {
  id?: string; name?: string; label?: string; value: string | number; onChange: (value: string) => void
  options: SelectFieldOption[]; placeholder?: string; disabled?: boolean; className?: string
  describedBy?: string; invalid?: boolean; errorMessage?: string
}
export interface CheckboxFieldProps {
  id?: string; name?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean
  className?: string; label?: string; size?: 'sm' | 'md' | 'lg'; shape?: 'rounded' | 'circle'
}

const syncAttr = (el: HTMLElement, name: string, value: string | undefined) => {
  if (value) el.setAttribute(name, value)
  else el.removeAttribute(name)
}

export function SelectField({ id, name, label, value, onChange, options, placeholder, disabled = false, className = '', describedBy, invalid = false, errorMessage }: SelectFieldProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const trigger = hostRef.current?.querySelector<HTMLElement>('[role="combobox"]')
    if (!trigger) return
    trigger.setAttribute('data-glass-fill', '')
    trigger.style.backgroundColor = 'var(--app-surface-solid)'
    syncAttr(trigger, 'id', id)
    syncAttr(trigger, 'aria-label', label)
    syncAttr(trigger, 'aria-describedby', describedBy)
    syncAttr(trigger, 'aria-invalid', invalid ? 'true' : undefined)
    syncAttr(trigger, 'aria-errormessage', errorMessage)
  }, [id, label, describedBy, invalid, errorMessage])

  const placeholderOpt = options.find(o => String(o.value) === '')
  const selectOptions: GlassSelectOption[] = options.filter(o => String(o.value) !== '').map(o => ({ value: String(o.value), label: o.label, disabled: o.disabled }))
  return (
    <span ref={hostRef} className={`glass-select-field ${className}`.trim()}>
      <KitSelect
        label={<span className="sr-only">{label ?? ''}</span>}
        placeholder={placeholder ?? placeholderOpt?.label ?? ''}
        options={selectOptions}
        value={value === '' || value == null ? null : String(value)}
        onValueChange={(next) => onChange(next ?? '')}
        disabled={disabled} name={name} className="!w-full !gap-0"
      />
    </span>
  )
}

export function GlassSelectWithFill({ className = '', ...props }: ComponentProps<typeof KitSelect>) {
  const hostRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const trigger = hostRef.current?.querySelector<HTMLElement>('[role="combobox"]')
    if (!trigger) return
    trigger.setAttribute('data-glass-fill', '')
    trigger.style.backgroundColor = 'var(--app-surface-solid)'
  }, [])
  return <span ref={hostRef} className="glass-select-field"><KitSelect {...props} className={className} /></span>
}

export function CheckboxField({ id, name, checked, onChange, disabled = false, className = '', label, size = 'md', shape = 'circle' }: CheckboxFieldProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const control = hostRef.current?.querySelector<HTMLElement>('[role="checkbox"]')
    if (!control) return
    syncAttr(control, 'id', id)
    syncAttr(control, 'aria-label', label)
  }, [id, label])
  return (
    <span ref={hostRef} className={`glass-checkbox-field inline-flex ${className}`.trim()}>
      <KitCheckbox checked={checked} onChange={onChange} disabled={disabled} name={name} label="" size={size} shape={shape} />
    </span>
  )
}
