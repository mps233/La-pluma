import type { ButtonHTMLAttributes } from 'react'

import { GlassSwitch } from '@/components/glass'

interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'type' | 'value'> {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
  compact?: boolean
}

/**
 * First-party iOS 27 Liquid Glass switch with native button semantics. `label`
 * is the accessible name only; visible titles stay in the surrounding row.
 */
export default function Switch({
  id,
  checked,
  label,
  onChange,
  compact = false,
  disabled = false,
  name,
  className = '',
}: SwitchProps) {
  return (
    <span
      className={`app-switch${compact ? ' app-switch-compact' : ''}${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
    >
      <span className="lg-host lg-switch app-switch-control inline-flex items-center">
        <GlassSwitch
          id={id}
          checked={checked}
          onChange={onChange}
          disabled={disabled}
          size={compact ? 'sm' : 'md'}
          color="var(--app-accent)"
          aria-label={label}
          label=""
          name={name}
        />
      </span>
    </span>
  )
}
