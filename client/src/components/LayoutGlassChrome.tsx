import { useEffect, useId, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type KeyboardEventHandler, type ReactNode } from 'react'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'

import { GlassCard, GlassTabs as KitGlassTabs } from '@/components/glass'
import {
  GlassMenu as KitGlassMenu,
  GlassMenuContent as KitGlassMenuContent,
  GlassMenuItem as KitGlassMenuItem,
  GlassMenuTrigger as KitGlassMenuTrigger,
} from '@/components/glass'

const HOST = 'lg-host'

export interface GlassMenuItem {
  label: ReactNode
  icon?: ReactNode
  checked?: boolean
  destructive?: boolean
  disabled?: boolean
  onSelect?: () => void
}

export interface GlassMenuProps {
  icon: ReactNode
  items: GlassMenuItem[]
  'aria-label': string
  align?: 'start' | 'center' | 'end'
  size?: 'sm' | 'md' | 'lg'
  className?: string
  menuClassName?: string
  /** Override the trigger geometry (the tabbar More uses the floating height). */
  triggerClassName?: string
  /**
   * Marks a trigger that sits over scrolling content, where the kit's page
   * snapshot would re-capture on a timer. The upstream kit no longer reads
   * `data-glass-plain`; the app CSS paints the trigger surface instead.
   */
  plainTrigger?: boolean
}

const MENU_TRIGGER_SIZES: Record<NonNullable<GlassMenuProps['size']>, string> = {
  sm: '!h-9 !w-9',
  md: '!h-11 !w-11',
  lg: '!h-[3.25rem] !w-[3.25rem]',
}

export function GlassMenu({ icon, items, 'aria-label': ariaLabel, align = 'end', size = 'md', className = '', menuClassName = '', triggerClassName = '', plainTrigger = false }: GlassMenuProps) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!container) return
    const fix = () => {
      container.querySelectorAll<HTMLElement>('[role="menuitem"][aria-checked]').forEach((el) => {
        el.setAttribute('role', 'menuitemradio')
      })
    }
    fix()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(fix)
    observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['role', 'aria-checked'] })
    return () => observer.disconnect()
  }, [container])

  const triggerSizeClass = triggerClassName
    ? `${MENU_TRIGGER_SIZES[size]} ${triggerClassName}`
    : '!px-0'

  if (plainTrigger) {
    return (
      <div ref={setContainer} className={`${HOST} lg-menu relative inline-flex ${className}`.trim()}>
        <Menu container={container}>
          <MenuTrigger
            aria-label={ariaLabel}
            data-icon-only=""
            data-glass-plain=""
            className={`lg-button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full outline-none select-none focus-visible:ring-2 focus-visible:ring-[var(--app-accent)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${triggerSizeClass}`.trim()}
          >
            <span className="inline-flex items-center justify-center">{icon}</span>
          </MenuTrigger>
          <MenuContent
            align={align}
            side="bottom"
            sideOffset={8}
            aria-label={ariaLabel}
            className={`la-pluma-plain-menu-content min-w-44 rounded-3xl p-1.5 text-[15px] text-[var(--app-text)] outline-none ${menuClassName}`.trim()}
          >
            <div className="flex flex-col">
              {items.map((item, index) => {
                const isRadio = typeof item.checked === 'boolean'
                return (
                  <MenuItem
                    key={index}
                    role={isRadio ? 'menuitemradio' : undefined}
                    aria-checked={isRadio ? item.checked : undefined}
                    disabled={item.disabled}
                    onSelect={item.onSelect}
                    className="relative flex h-10 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 font-medium whitespace-nowrap outline-none select-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-current/10 [&_svg]:size-4 [&_svg]:shrink-0"
                  >
                    <span className="inline-flex w-full items-center gap-2">
                      {item.icon}
                      <span>{item.label}</span>
                      {isRadio && (
                        <span aria-hidden="true" className="ml-auto pl-2">{item.checked ? '✓' : ''}</span>
                      )}
                    </span>
                  </MenuItem>
                )
              })}
            </div>
          </MenuContent>
        </Menu>
      </div>
    )
  }

  return (
    <div ref={setContainer} className={`${HOST} lg-menu relative inline-flex ${className}`.trim()}>
      <KitGlassMenu container={container}>
        <KitGlassMenuTrigger
          aria-label={ariaLabel}
          data-icon-only=""
          className={`lg-button ${triggerSizeClass}`.trim()}
        >
          {icon}
        </KitGlassMenuTrigger>
        <KitGlassMenuContent align={align} aria-label={ariaLabel} className={menuClassName}>
          {items.map((item, index) => {
            const isRadio = typeof item.checked === 'boolean'
            return (
              <KitGlassMenuItem
                key={index}
                role={isRadio ? 'menuitemradio' : undefined}
                aria-checked={isRadio ? item.checked : undefined}
                disabled={item.disabled}
                onSelect={item.onSelect}
              >
                <span className="inline-flex items-center gap-2">
                  {item.icon}
                  <span>{item.label}</span>
                  {isRadio && (
                    <span aria-hidden="true" className="ml-auto pl-2">{item.checked ? '✓' : ''}</span>
                  )}
                </span>
              </KitGlassMenuItem>
            )
          })}
        </KitGlassMenuContent>
      </KitGlassMenu>
    </div>
  )
}

export interface GlassNavItem {
  id?: string
  label: string
  icon?: ReactNode
}

export interface GlassNavProps {
  items: GlassNavItem[]
  activeIndex: number
  onChange: (index: number) => void
  className?: string
  'aria-label'?: string
  /**
   * Body material. The kit's Tabs draws the track and its travelling lens;
   * tinted lays the fixed app surface under both instead of the kit's
   * translucent track.
   */
  material?: 'clear' | 'tinted'
}

export function GlassNav({ items, activeIndex, onChange, className = '', 'aria-label': ariaLabel = '主导航', material = 'clear' }: GlassNavProps) {
  const navRef = useRef<HTMLElement>(null)
  const valueOf = (index: number) => items[index]?.id ?? `nav-${index}`
  const options = items.map((item, index) => ({
    value: valueOf(index),
    label: item.label,
    icon: item.icon,
    'aria-label': item.label,
  }))
  useEffect(() => {
    // A radio only carries aria-checked; the dock is also the page's primary
    // navigation, so mark the checked entry as the current page.
    navRef.current?.querySelectorAll<HTMLElement>('[role="radio"]').forEach((radio) => {
      if (radio.getAttribute('aria-checked') === 'true') radio.setAttribute('aria-current', 'page')
      else radio.removeAttribute('aria-current')
    })
  }, [activeIndex, items.length])
  return (
    <nav
      ref={navRef}
      className={`${HOST} lg-nav`}
      data-material={material}
      onKeyDownCapture={(event) => {
        const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          const index = event.key === 'Home' ? 0 : radios.length - 1
          if (index < 0) return
          onChange(index)
          window.requestAnimationFrame(() => radios[index]?.focus({ preventScroll: true }))
          return
        }
        if (event.key !== 'Enter') return
        // The kit's radio swallows Enter (it tries to submit a form), so the
        // dock keeps Enter as navigation and as the repeat-tap gesture.
        const radio = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="radio"]') : null
        const index = radio ? radios.indexOf(radio) : -1
        if (index < 0) return
        event.preventDefault()
        onChange(index)
      }}
      onClickCapture={(event) => {
        // The kit reports a change only when another option is pressed; a tap
        // on the current view stays the "back to top" gesture.
        if (activeIndex < 0) return
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="radio"]') : null
        if (target?.getAttribute('aria-checked') !== 'true') return
        onChange(activeIndex)
      }}
    >
      <KitGlassTabs
        aria-label={ariaLabel}
        size="lg"
        value={activeIndex >= 0 ? valueOf(activeIndex) : null}
        onValueChange={(next) => {
          const index = items.findIndex((_, itemIndex) => valueOf(itemIndex) === next)
          if (index >= 0) onChange(index)
        }}
        options={options}
        highlightClassName="bg-[var(--la-pluma-tabbar-active-bg)]"
        className={`lg-track h-[var(--la-pluma-tabbar-floating-height)] w-full text-[var(--app-text)] ${className}`.trim()}
      />
    </nav>
  )
}

export interface GlassInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onKeyDown' | 'type' | 'placeholder' | 'className' | 'aria-label'> {
  value: string
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>
  onClear?: () => void
  placeholder?: string
  type?: string
  'aria-label'?: string
  className?: string
  icon?: ReactNode
}

export function GlassInput({ value, onChange, onKeyDown, onClear, placeholder, type = 'text', 'aria-label': ariaLabel, className = '', icon, ...inputProps }: GlassInputProps) {
  const id = useId()
  return (
    <GlassCard material="clear" blur={8} className={`lg-host lg-card lg-input rounded-full ${className}`.trim()}>
      <label
        htmlFor={id}
        className="lg-input-row flex min-h-9 w-full items-center gap-2 rounded-full px-3 text-sm transition-shadow focus-within:ring-2 focus-within:ring-[var(--app-accent)]"
      >
        {icon ? <span aria-hidden="true" className="lg-input-icon shrink-0 text-[var(--app-text-muted)]">{icon}</span> : null}
        <input
          {...inputProps}
          id={id}
          type={type}
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="lg-input-field min-w-0 flex-1 bg-transparent text-[var(--app-text)] outline-none placeholder:text-[var(--app-text-soft)] [&::-webkit-search-cancel-button]:hidden"
        />
        {value && onClear ? (
          <button
            type="button"
            className="lg-input-clear flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-surface-muted)] hover:text-[var(--app-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]"
            aria-label="Clear"
            onClick={onClear}
          >
            ×
          </button>
        ) : null}
      </label>
    </GlassCard>
  )
}
