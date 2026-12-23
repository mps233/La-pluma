import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface } from './GlassSurface'
import { useAnchoredOverlay, useControllableState, useRovingFocus } from './core/ariaPrimitives'
import { syncScrollEdgeCues, usePopupMorph } from './core/liquidPhysics'
import './glass-overlays.css'

export interface GlassSelectOption {
  value: string
  label: ReactNode
  disabled?: boolean
}

export interface GlassSelectProps {
  label: ReactNode
  options: GlassSelectOption[]
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string | null) => void
  placeholder?: string
  disabled?: boolean
  name?: string
  tempo?: string
  className?: string
}

function textOfNode(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return ''
}

export function GlassSelect({
  label,
  options,
  value: valueProp,
  defaultValue = null,
  onValueChange,
  placeholder,
  disabled = false,
  name,
  className = '',
}: GlassSelectProps) {
  const [selectedValue, setSelectedValue] = useControllableState<string | null>({
    value: valueProp,
    defaultValue,
    onChange: onValueChange,
  })
  const [open, setOpen] = useState(false)
  const [triggerWidth, setTriggerWidth] = useState(0)

  const labelId = useId()
  const listboxId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const typeaheadRef = useRef<{ buffer: string; time: number }>({ buffer: '', time: 0 })

  const syncTriggerWidth = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    const width = Math.round(el.offsetWidth || el.getBoundingClientRect().width)
    if (width > 0) {
      setTriggerWidth(width)
    }
  }, [])

  const toggleOpen = useCallback(() => {
    if (!open) syncTriggerWidth()
    setOpen((prev) => !prev)
  }, [open, syncTriggerWidth])

  const selectedIndex = useMemo(
    () => (selectedValue == null ? -1 : options.findIndex((o) => o.value === selectedValue)),
    [options, selectedValue],
  )
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined

  const isDisabled = useCallback((index: number) => Boolean(options[index]?.disabled), [options])

  const matchTypeahead = useCallback(
    (char: string): number => {
      const now = Date.now()
      const prev = typeaheadRef.current
      const buffer = now - prev.time < 600 ? prev.buffer + char.toLowerCase() : char.toLowerCase()
      typeaheadRef.current = { buffer, time: now }

      for (let i = 0; i < options.length; i += 1) {
        const opt = options[i]
        if (!opt || opt.disabled) continue
        const text = (textOfNode(opt.label) || opt.value).toLowerCase()
        if (text.startsWith(buffer)) return i
      }
      return -1
    },
    [options],
  )

  const { focusedIndex, focusIndex, getItemProps } = useRovingFocus({
    count: options.length,
    activeIndex: selectedIndex,
    orientation: 'vertical',
    loop: true,
    activateOnFocus: false,
    isDisabled,
    onTypeahead: matchTypeahead,
  })

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !panelRef.current) return
    const width = Math.round(triggerRef.current.offsetWidth || triggerRef.current.getBoundingClientRect().width)
    if (width > 0 && !panelRef.current.hasAttribute('data-morphing')) {
      panelRef.current.style.minWidth = `${width}px`
    }
  }, [open])

  const { position, positionRef } = useAnchoredOverlay({
    open,
    onOpenChange: setOpen,
    anchorRef: triggerRef,
    floatingRef: panelRef,
    placement: 'bottom',
    align: 'start',
    offset: 8,
    closeOnOutsidePress: true,
    closeOnEscape: true,
    restoreFocusOnClose: true,
    applyToDOM: true,
  })

  const getAnchorOrigin = useCallback(() => positionRef.current.transformOrigin, [positionRef])

  const { mounted, phase } = usePopupMorph(open, {
    panelRef,
    contentRef,
    anchorOrigin: position.transformOrigin,
    getAnchorOrigin,
  })

  useEffect(() => {
    if (!open || !mounted) return
    const frame = requestAnimationFrame(() => {
      syncScrollEdgeCues(contentRef.current)
      const startIdx = selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : options.findIndex((o) => !o.disabled)
      if (startIdx >= 0) {
        focusIndex(startIdx)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [focusIndex, mounted, open, options, selectedIndex])

  const selectOption = useCallback(
    (opt: GlassSelectOption) => {
      if (opt.disabled) return
      setSelectedValue(opt.value)
      setOpen(false)
      requestAnimationFrame(() => {
        triggerRef.current?.focus({ preventScroll: true })
      })
    },
    [setSelectedValue],
  )

  const handleTriggerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        toggleOpen()
        return
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const idx = matchTypeahead(event.key)
        if (idx >= 0 && options[idx]) {
          event.preventDefault()
          setSelectedValue(options[idx].value)
        }
      }
    },
    [disabled, matchTypeahead, options, setSelectedValue, toggleOpen],
  )

  const panelStyle: CSSProperties = {
    ...(triggerWidth > 0 ? { minWidth: `${triggerWidth}px` } : {}),
    left: `${Math.round(position.x)}px`,
    top: `${Math.round(position.y)}px`,
  }

  const listboxPanel = mounted ? (
    <GlassSurface
      ref={panelRef}
      as="div"
      aria-hidden={!open || undefined}
      material="regular"
      elevation="menu"
      interactive="none"
      meniscus
      optics
      data-phase={phase}
      className={cn('lg-popup lg-select-panel text-[15px]', !open && 'pointer-events-none')}
      style={panelStyle}
    >
      <div
        ref={contentRef}
        id={listboxId}
        role={open ? 'listbox' : undefined}
        aria-labelledby={labelId}
        className="lg-popup-inner lg-select-scroll flex w-full flex-col gap-0.5 px-2.5 py-2.5"
        onScroll={(event) => syncScrollEdgeCues(event.currentTarget)}
      >
        {options.map((opt, idx) => {
          const isSelected = selectedValue === opt.value
          const roving = getItemProps(idx)
          return (
            <button
              key={opt.value}
              ref={roving.ref}
              type="button"
              role="option"
              aria-selected={isSelected}
              aria-disabled={opt.disabled || undefined}
              disabled={opt.disabled}
              tabIndex={roving.tabIndex}
              data-selected={isSelected ? 'true' : undefined}
              data-highlighted={focusedIndex === idx ? 'true' : undefined}
              className="lg-select-option"
              onFocus={roving.onFocus}
              onPointerEnter={() => {
                if (!opt.disabled && focusedIndex !== idx) {
                  focusIndex(idx)
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  selectOption(opt)
                  return
                }
                roving.onKeyDown(event)
              }}
              onClick={() => selectOption(opt)}
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{opt.label}</span>
              {isSelected ? (
                <Check size={14} strokeWidth={2.3} className="shrink-0 text-[var(--app-accent-strong)]" aria-hidden="true" />
              ) : null}
            </button>
          )
        })}
      </div>
    </GlassSurface>
  ) : null

  return (
    <div className={cn('flex w-64 flex-col gap-2', className)}>
      <span id={labelId} className="text-sm font-medium text-[var(--app-text)]">
        {label}
      </span>
      <GlassSurface
        ref={triggerRef}
        as="button"
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-labelledby={labelId}
        disabled={disabled}
        material="regular"
        elevation="surface"
        interactive="card"
        className="lg-select-trigger"
        onClick={() => {
          if (!disabled) toggleOpen()
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={cn('min-w-0 truncate', !selectedOption && 'text-[var(--app-text-soft)]')}>
          {selectedOption ? selectedOption.label : (placeholder ?? '')}
        </span>
        <ChevronDown size={16} strokeWidth={2} className="shrink-0 opacity-60" aria-hidden="true" />
      </GlassSurface>
      {name ? <input type="hidden" aria-hidden="true" name={name} value={selectedValue ?? ''} /> : null}
      {listboxPanel && typeof document !== 'undefined' && document.body
        ? createPortal(listboxPanel, document.body)
        : listboxPanel}
    </div>
  )
}

export default GlassSelect
