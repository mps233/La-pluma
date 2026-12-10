import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { GlassTabs as KitGlassTabs } from '@/components/glass'

export interface GlassMenuItem { label: ReactNode; icon?: ReactNode; checked?: boolean; destructive?: boolean; disabled?: boolean; onSelect?: () => void }
export interface GlassMenuProps {
  icon: ReactNode; items: GlassMenuItem[]; 'aria-label': string; align?: 'start' | 'center' | 'end'
  size?: 'sm' | 'md' | 'lg'; className?: string; menuClassName?: string; triggerClassName?: string; plainTrigger?: boolean
}
const MENU_SIZES: Record<NonNullable<GlassMenuProps['size']>, string> = { sm: '!h-9 !w-9', md: '!h-11 !w-11', lg: '!h-[3.25rem] !w-[3.25rem]' }

export function GlassMenu({ icon, items, 'aria-label': ariaLabel, align = 'end', size = 'md', className = '', menuClassName = '', triggerClassName = '' }: GlassMenuProps) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!container) return
    const fix = () => container.querySelectorAll<HTMLElement>('[role="menuitem"][aria-checked]').forEach(el => el.setAttribute('role', 'menuitemradio'))
    fix()
    if (typeof MutationObserver === 'undefined') return
    const obs = new MutationObserver(fix)
    obs.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['role', 'aria-checked'] })
    return () => obs.disconnect()
  }, [container])

  return (
    <div ref={setContainer} className={`lg-host lg-menu relative inline-flex ${className}`.trim()}>
      <Menu container={container}>
        <MenuTrigger
          aria-label={ariaLabel} data-icon-only="" data-glass-plain=""
          className={`lg-button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-40 ${triggerClassName ? `${MENU_SIZES[size]} ${triggerClassName}` : '!px-0'}`.trim()}
        >
          <span className="inline-flex items-center justify-center">{icon}</span>
        </MenuTrigger>
        <MenuContent align={align} side="bottom" sideOffset={8} aria-label={ariaLabel} className={`la-pluma-plain-menu-content min-w-44 rounded-3xl p-1.5 text-[15px] text-[var(--app-text)] outline-none ${menuClassName}`.trim()}>
          <div className="flex flex-col">
            {items.map((item, idx) => {
              const isRadio = typeof item.checked === 'boolean'
              return (
                <MenuItem
                  key={idx} role={isRadio ? 'menuitemradio' : undefined} aria-checked={isRadio ? item.checked : undefined}
                  disabled={item.disabled} onSelect={item.onSelect}
                  className="relative flex h-10 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 font-medium whitespace-nowrap outline-none select-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-current/10 [&_svg]:size-4 [&_svg]:shrink-0"
                >
                  <span className="inline-flex w-full items-center gap-2">
                    {item.icon}<span>{item.label}</span>
                    {isRadio && <span aria-hidden="true" className="ml-auto pl-2">{item.checked ? '✓' : ''}</span>}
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

export interface GlassNavItem { id?: string; label: string; icon?: ReactNode }
export interface GlassNavProps { items: GlassNavItem[]; activeIndex: number; onChange: (index: number) => void; className?: string; 'aria-label'?: string; material?: 'clear' | 'tinted' }

export function GlassNav({ items, activeIndex, onChange, className = '', 'aria-label': ariaLabel = '主导航', material = 'clear' }: GlassNavProps) {
  const navRef = useRef<HTMLElement>(null)
  const valueOf = (i: number) => items[i]?.id ?? `nav-${i}`

  useEffect(() => {
    navRef.current?.querySelectorAll<HTMLElement>('[role="radio"]').forEach(r => {
      if (r.getAttribute('aria-checked') === 'true') r.setAttribute('aria-current', 'page')
      else r.removeAttribute('aria-current')
    })
  }, [activeIndex, items.length])

  return (
    <nav
      ref={navRef} className="lg-host lg-nav" data-material={material}
      onKeyDownCapture={(e) => {
        const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
        if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault()
          const i = e.key === 'Home' ? 0 : radios.length - 1
          if (i >= 0) { onChange(i); window.requestAnimationFrame(() => radios[i]?.focus({ preventScroll: true })) }
          return
        }
        if (e.key !== 'Enter') return
        const radio = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="radio"]') : null
        const i = radio ? radios.indexOf(radio) : -1
        if (i >= 0) { e.preventDefault(); onChange(i) }
      }}
      onClickCapture={(e) => {
        if (activeIndex < 0) return
        const target = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="radio"]') : null
        if (target?.getAttribute('aria-checked') === 'true') onChange(activeIndex)
      }}
    >
      <KitGlassTabs
        aria-label={ariaLabel} size="lg"
        value={activeIndex >= 0 ? valueOf(activeIndex) : null}
        onValueChange={next => { const i = items.findIndex((_, idx) => valueOf(idx) === next); if (i >= 0) onChange(i) }}
        options={items.map((item, i) => ({ value: valueOf(i), label: item.label, icon: item.icon, 'aria-label': item.label }))}
        highlightClassName="bg-[var(--la-pluma-tabbar-active-bg)]"
        className={`lg-track h-[var(--la-pluma-tabbar-floating-height)] w-full text-[var(--app-text)] ${className}`.trim()}
      />
    </nav>
  )
}
