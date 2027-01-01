import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Moon, Sun, SystemTheme, type IconComponent } from '@/icons'
import RBGlassSurface, { GlassLens as RBGlassLens } from '@/components/reactbits/GlassSurface'
import {
  GlassMenu,
  sweepThemeChange,
  type ResolvedTheme,
} from '@/components/glass'
import { desktopBridge, isDesktopRuntime } from '@/desktop/bridge'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { getSystemPrefersDark, syncDesktopSystemTheme, useUIStore, type ThemeMode } from '@/state'

function resolveThemeAppearance(mode: ThemeMode, systemDarkOverride?: boolean): ResolvedTheme {
  if (mode === 'dark' || mode === 'light') return mode
  if (typeof systemDarkOverride === 'boolean') return systemDarkOverride ? 'dark' : 'light'
  return getSystemPrefersDark() ? 'dark' : 'light'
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
  const resolvedTheme = useResolvedTheme()
  const isDark = resolvedTheme === 'dark'

  const activeIndex = useMemo(() => {
    const idx = themeOptions.findIndex(option => option.value === theme)
    return idx >= 0 ? idx : themeOptions.length - 1
  }, [theme])

  const [hasLayout, setHasLayout] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const itemElsRef = useRef<Array<HTMLButtonElement | null>>([])
  const lastLensCommitRef = useRef<{ index: number; at: number } | null>(null)
  const selectionTokenRef = useRef(0)

  const currentTheme = themeOptions[activeIndex] ?? systemThemeOption
  const CurrentThemeIcon = currentTheme.icon

  const commitThemeSelection = useCallback((nextMode: ThemeMode, control: Element | null, systemDarkOverride?: boolean) => {
    const currentAppearance = getCurrentThemeAppearance(theme)
    const nextAppearance = resolveThemeAppearance(nextMode, systemDarkOverride)
    const apply = () => {
      if (nextMode === 'system' && typeof systemDarkOverride === 'boolean') {
        syncDesktopSystemTheme(systemDarkOverride)
      }
      setTheme(nextMode)
    }
    if (currentAppearance === nextAppearance) {
      apply()
      return
    }
    sweepThemeChange({
      nextAppearance,
      control,
      apply,
    })
  }, [setTheme, theme])

  const handleSelectTheme = useCallback((nextMode: ThemeMode, control: Element | null) => {
    const token = ++selectionTokenRef.current
    if (nextMode === 'system' && isDesktopRuntime()) {
      void desktopBridge.setWindowTheme('system').then(
        (resolvedDark) => {
          if (selectionTokenRef.current !== token) return
          commitThemeSelection('system', control, typeof resolvedDark === 'boolean' ? resolvedDark : undefined)
        },
        () => {
          if (selectionTokenRef.current !== token) return
          commitThemeSelection('system', control)
        },
      )
      return
    }
    commitThemeSelection(nextMode, control)
  }, [commitThemeSelection])

  const handleSelectThemeRef = useRef(handleSelectTheme)
  useEffect(() => {
    handleSelectThemeRef.current = handleSelectTheme
  }, [handleSelectTheme])

  useEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    const check = () => {
      const rect = track.getBoundingClientRect()
      setHasLayout(rect.width > 0 && rect.height > 0)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(track)
    return () => ro.disconnect()
  }, [])

  const handleLensChange = useCallback((nextIndex: number) => {
    const opt = themeOptions[nextIndex]
    if (!opt) return
    lastLensCommitRef.current = { index: nextIndex, at: Date.now() }
    handleSelectThemeRef.current(opt.value, itemElsRef.current[nextIndex] ?? shellRef.current)
  }, [])

  const handleToolbarKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return
    const buttons = itemElsRef.current.filter((node): node is HTMLButtonElement => node !== null)
    if (buttons.length === 0) return
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const currentIdx = active ? buttons.indexOf(active as HTMLButtonElement) : -1
    if (currentIdx < 0) return

    let targetIdx = -1
    if (event.key === 'ArrowRight') {
      targetIdx = (currentIdx + 1) % buttons.length
    } else if (event.key === 'ArrowLeft') {
      targetIdx = (currentIdx - 1 + buttons.length) % buttons.length
    } else if (event.key === 'Home') {
      targetIdx = 0
    } else if (event.key === 'End') {
      targetIdx = buttons.length - 1
    }

    if (targetIdx >= 0 && targetIdx < buttons.length) {
      event.preventDefault()
      buttons[targetIdx]?.focus()
    }
  }, [])

  const mirrorTrack = useMemo(
    () => (
      <div className="la-pluma-theme-mirror">
        {themeOptions.map(option => {
          const ThemeIcon = option.icon
          return (
            <span key={option.value} className="la-pluma-theme-mirror-item">
              <ThemeIcon strokeWidth={1.85} aria-hidden="true" />
            </span>
          )
        })}
      </div>
    ),
    [],
  )

  return (
    <>
      <div
        ref={shellRef}
        className="la-pluma-theme-desktop text-[var(--app-text)]"
        data-sweep-keep=""
        data-theme={theme}
      >
        <RBGlassSurface
          width="auto"
          height="100%"
          borderRadius={999}
          tint="auto"
          tintOpacity={isDark ? 0.42 : 0.52}
          adaptive={false}
          interactive={false}
          elasticity={0.9}
          intro={false}
          frost={14}
          refraction={0.9}
          depth={14}
          dispersion={0}
          saturation={1.18}
          brightness={1}
          shine={1.08}
          shadow={0.48}
          className="la-pluma-theme-rb-surface"
        >
          <div
            ref={trackRef}
            role="toolbar"
            aria-label="界面主题"
            data-theme={theme}
            onKeyDown={handleToolbarKeyDown}
            className="la-pluma-theme-track"
          >
            {themeOptions.map((option, index) => {
              const ThemeIcon = option.icon
              const selected = index === activeIndex
              return (
                <button
                  key={option.value}
                  ref={node => { itemElsRef.current[index] = node }}
                  type="button"
                  onClick={event => {
                    const recent = lastLensCommitRef.current
                    if (recent && recent.index === index && Date.now() - recent.at < 160) {
                      lastLensCommitRef.current = null
                      return
                    }
                    handleSelectTheme(option.value, event.currentTarget)
                  }}
                  className={`theme-toggle-btn ${selected ? 'is-active' : ''}`}
                  title={option.label}
                  aria-label={option.label}
                  aria-pressed={selected}
                >
                  <ThemeIcon strokeWidth={1.85} aria-hidden="true" />
                </button>
              )
            })}
          </div>
          {hasLayout && activeIndex >= 0 ? (
            <RBGlassLens
              control="segments"
              value={activeIndex}
              inset={3}
              tint="auto"
              onChange={handleLensChange}
            >
              {mirrorTrack}
            </RBGlassLens>
          ) : null}
        </RBGlassSurface>
      </div>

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
        menuLabel="选择界面主题"
        align="end"
        size="md"
        interactive="chrome"
        plainTrigger
        className="la-pluma-theme-mobile flex-none"
        triggerClassName="la-pluma-theme-trigger !px-0"
      />
    </>
  )
}
