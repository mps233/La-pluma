import { motion, useReducedMotion } from 'framer-motion'
import { Moon, Sun, SystemTheme, type IconComponent } from '@/icons'
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  sweepThemeChange,
  type ResolvedTheme,
} from '@/components/glass'
import { GlassMenu } from './LayoutGlassChrome'
import { SPRING_REDUCED, SPRING_SNAPPY } from './shellMotion'
import { useUIStore } from '@/state'

type ThemeMode = 'light' | 'dark' | 'system'

function resolveThemeAppearance(mode: ThemeMode): ResolvedTheme {
  if (mode === 'dark' || mode === 'light') return mode
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

function getCurrentThemeAppearance(fallback: ThemeMode): ResolvedTheme {
  if (typeof document !== 'undefined') {
    if (document.documentElement.dataset.theme === 'dark' || document.documentElement.classList.contains('dark')) {
      return 'dark'
    }
    if (document.documentElement.dataset.theme === 'light') {
      return 'light'
    }
  }
  return resolveThemeAppearance(fallback)
}

const systemThemeOption: { value: ThemeMode; label: string; icon: IconComponent } = {
  value: 'system',
  label: '跟随系统',
  icon: SystemTheme,
}

const themeOptions: Array<{ value: ThemeMode; label: string; icon: IconComponent }> = [
  { value: 'light', label: '亮色模式', icon: Sun },
  { value: 'dark', label: '暗色模式', icon: Moon },
  systemThemeOption,
]

export default function ThemeToggle() {
  // 使用 UI Store 管理主题
  const theme = useUIStore(state => state.theme)
  const setTheme = useUIStore(state => state.setTheme)
  const prefersReducedMotion = Boolean(useReducedMotion())

  const currentTheme = themeOptions.find(option => option.value === theme) ?? systemThemeOption
  const CurrentThemeIcon = currentTheme.icon

  const handleSelectTheme = (nextMode: ThemeMode, control: Element | null) => {
    const currentAppearance = getCurrentThemeAppearance(theme)
    const nextAppearance = resolveThemeAppearance(nextMode)
    if (currentAppearance === nextAppearance) {
      setTheme(nextMode)
      return
    }
    sweepThemeChange({
      nextAppearance,
      control,
      apply: () => setTheme(nextMode),
    })
  }

  return (
    <>
      <GlassButtonGroup
        className="la-pluma-theme-desktop bg-[var(--app-surface-muted)] text-[var(--app-text)]"
        data-pill
        data-sweep-keep=""
        aria-label="界面主题"
        data-theme={theme}
        material="tinted"
        size="md"
      >
        {themeOptions.map(option => {
          const ThemeIcon = option.icon
          const selected = theme === option.value
          return (
            <GlassButtonGroupItem
              key={option.value}
              type="button"
              onClick={event => handleSelectTheme(option.value, event.currentTarget)}
              className={`theme-toggle-btn motion-safe:active:scale-[0.94] transition-transform ${selected ? 'is-active' : ''}`}
              title={option.label}
              aria-label={option.label}
              aria-pressed={selected}
            >
              {selected && (
                <motion.div
                  layoutId="la-pluma-theme-pill"
                  className="la-pluma-theme-indicator"
                  transition={prefersReducedMotion ? SPRING_REDUCED : SPRING_SNAPPY}
                  aria-hidden="true"
                />
              )}
              <ThemeIcon strokeWidth={1.8} aria-hidden="true" />
            </GlassButtonGroupItem>
          )
        })}
      </GlassButtonGroup>

      <GlassMenu
        icon={<CurrentThemeIcon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />}
        items={themeOptions.map(option => {
          const ThemeIcon = option.icon
          return {
            label: option.label,
            icon: <ThemeIcon className="!h-[1rem] !w-[1rem] shrink-0" strokeWidth={1.8} aria-hidden="true" />,
            checked: theme === option.value,
            onSelect: () => handleSelectTheme(option.value, document.querySelector('.la-pluma-theme-trigger')),
          }
        })}
        aria-label={`切换界面主题，当前${currentTheme.label}`}
        align="end"
        size="md"
        plainTrigger
        className="la-pluma-theme-mobile flex-none"
        triggerClassName="la-pluma-theme-trigger !px-0"
      />
    </>
  )
}
