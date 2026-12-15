import { useState } from 'react'
import { Eye, EyeOff } from '@/icons'
import { Input } from './common'
import type { InputProps } from './common/Input'

export interface PasswordInputProps extends Omit<InputProps, 'type' | 'end'> {
  showStrength?: boolean
}

function evaluateStrength(password: string): { level: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!password) return { level: 0, label: '' }
  let score = 0
  if (password.length >= 6) score += 1
  if (password.length >= 10) score += 1
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1
  if (/\d/.test(password)) score += 1
  if (/[^a-zA-Z0-9]/.test(password)) score += 1
  if (password.length < 6) return { level: 1, label: '过短（至少 6 位）' }
  if (score <= 2) return { level: 2, label: '较弱' }
  if (score <= 3) return { level: 3, label: '中等' }
  return { level: 4, label: '较强' }
}

export default function PasswordInput({ showStrength = false, value, disabled, ...rest }: PasswordInputProps) {
  const [visible, setVisible] = useState(false)
  const str = String(value ?? '')
  const strength = showStrength ? evaluateStrength(str) : null

  return (
    <div className="space-y-1.5">
      <Input
        {...rest}
        value={value}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        end={
          <button
            type="button"
            className="la-pluma-password-toggle"
            aria-label={visible ? '隐藏密码' : '显示密码'}
            onClick={() => setVisible(v => !v)}
            disabled={disabled}
            tabIndex={-1}
          >
            {visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
        }
      />
      {strength && strength.level > 0 && (
        <div className="la-pluma-strength-row" aria-live="polite">
          <div className="la-pluma-strength-bars" aria-hidden="true">
            {[1, 2, 3, 4].map(step => (
              <span
                key={step}
                className={`la-pluma-strength-bar${step <= strength.level ? ` is-level-${strength.level}` : ''}`}
              />
            ))}
          </div>
          <span className="text-[11px] text-tertiary">强度：{strength.label}</span>
        </div>
      )}
    </div>
  )
}
