import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { Search, X } from '@/icons'
import { cn } from '@/lib/utils'
import { GlassSurface, type GlassMaterial } from './GlassSurface'
import { usePopupMorph } from './core/liquidPhysics'
import './glass-overlays.css'

export interface GlassSearchItem {
  value: string
  label: string
  description?: string
  icon?: ReactNode
  keywords?: string[]
  disabled?: boolean
}

export interface GlassSearchLayer {
  value: string
  label: string
  icon: ReactNode
  items?: GlassSearchItem[]
  search?: (query: string, signal: AbortSignal) => Promise<GlassSearchItem[]>
}

export interface GlassSearchProps {
  layers: GlassSearchLayer[]
  label: string
  placeholder?: string
  onAction?: (item: GlassSearchItem, layer: GlassSearchLayer) => unknown
  onQueryChange?: (query: string) => void
  defaultLayer?: string | null
  onLayerChange?: (layer: string | null) => void
  layersAfter?: number
  arrive?: boolean
  empty?: ReactNode
  limit?: number
  material?: GlassMaterial
  tint?: number | string
  blur?: number
  optics?: boolean | Record<string, unknown>
  tempo?: string
  className?: string
}

function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase()
}

function rank(item: GlassSearchItem, typed: string): number {
  if (!typed) return 1
  const text = fold(item.label)
  if (text.startsWith(typed)) return 5
  if (text.split(/[\s\-_./]+/).some((word) => word.startsWith(typed))) return 4
  if (text.includes(typed)) return 3
  if (item.keywords?.some((word) => fold(word).includes(typed))) return 2
  return 0
}

interface SearchRow {
  key: string
  item: GlassSearchItem
  layer: GlassSearchLayer
  score: number
}

export function GlassSearch({
  layers,
  label,
  placeholder,
  onAction,
  onQueryChange,
  defaultLayer = null,
  onLayerChange,
  empty = '无匹配结果',
  limit = 50,
  material = 'regular',
  blur,
  className = '',
}: GlassSearchProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const revisionRef = useRef(0)
  const listId = useId()

  const [query, setQuery] = useState('')
  const [layer, setLayer] = useState<string | null>(defaultLayer)
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [remote, setRemote] = useState<Record<string, GlassSearchItem[]>>({})
  const [waitingKey, setWaitingKey] = useState<string | null>(null)

  const chosen = useMemo(() => layers.find((l) => l.value === layer) ?? null, [layer, layers])
  const active = query !== '' || chosen !== null
  const searchRequestKey = active ? `${layer ?? ''}:${query}` : null

  const layersRef = useRef(layers)
  useEffect(() => {
    layersRef.current = layers
  }, [layers])

  const updateQuery = useCallback(
    (next: string) => {
      revisionRef.current += 1
      setQuery(next)
      setHighlightedIndex(0)
      if (!next && !layer) setRemote({})
      onQueryChange?.(next)
    },
    [layer, onQueryChange],
  )

  const pickLayer = useCallback(
    (next: string | null) => {
      revisionRef.current += 1
      setLayer(next)
      setHighlightedIndex(0)
      if (!next && !query) setRemote({})
      onLayerChange?.(next)
      inputRef.current?.focus({ preventScroll: true })
    },
    [onLayerChange, query],
  )

  useEffect(() => {
    if (!searchRequestKey) return
    const asked = layersRef.current.filter((l) => l.search && (!layer || l.value === layer))
    if (asked.length === 0) return

    const controller = new AbortController()
    let live = true
    let pending = asked.length
    Promise.resolve().then(() => {
      if (live) setWaitingKey(searchRequestKey)
    })
    for (const l of asked) {
      Promise.resolve()
        .then(() => l.search!(query, controller.signal))
        .then(
          (items) => {
            if (live) setRemote((prev) => ({ ...prev, [l.value]: items }))
          },
          () => {},
        )
        .finally(() => {
          pending -= 1
          if (live && pending <= 0) {
            setWaitingKey((prev) => (prev === searchRequestKey ? null : prev))
          }
        })
    }
    return () => {
      live = false
      controller.abort()
    }
  }, [layer, query, searchRequestKey])

  const { rows, answered } = useMemo<{ rows: SearchRow[]; answered: Set<GlassSearchLayer> }>(() => {
    if (!active) return { rows: [], answered: new Set() }
    const typed = fold(query.trim())
    const seen = new Set<string>()
    const found: SearchRow[] = []
    for (const l of layers) {
      if (chosen && l !== chosen) continue
      const own = (l.items ?? []).map((item) => ({ item, score: rank(item, typed) }))
      const sent = (remote[l.value] ?? []).map((item) => ({ item, score: Math.max(1, rank(item, typed)) }))
      for (const { item, score } of [...own, ...sent]) {
        const key = `${l.value}:${item.value}`
        if (score <= 0 || seen.has(key)) continue
        seen.add(key)
        found.push({ key, item, layer: l, score })
      }
    }
    found.sort((a, b) => b.score - a.score)
    return {
      rows: found.slice(0, Math.max(1, limit)),
      answered: new Set(found.map((row) => row.layer)),
    }
  }, [active, chosen, layers, limit, query, remote])

  const chips = useMemo(() => (chosen ? [] : layers.filter((l) => answered.has(l))), [answered, chosen, layers])
  const loading = searchRequestKey !== null && waitingKey === searchRequestKey
  const open = active && (rows.length > 0 || !loading)

  const { mounted, phase } = usePopupMorph(open, {
    panelRef,
    contentRef,
    anchorOrigin: 'top center',
  })

  // Close results when clicking outside the search container.
  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const handleOutside = (event: globalThis.PointerEvent) => {
      const root = rootRef.current
      if (!root) return
      const target = event.target as Node | null
      if (target && root.contains(target)) return
      updateQuery('')
      if (chosen) pickLayer(null)
    }
    document.addEventListener('pointerdown', handleOutside, true)
    return () => document.removeEventListener('pointerdown', handleOutside, true)
  }, [chosen, open, pickLayer, updateQuery])

  const clampedHighlight = rows.length > 0 ? Math.min(highlightedIndex, rows.length - 1) : -1

  const runAction = useCallback(
    (row: SearchRow) => {
      if (row.item.disabled) return
      const selected = ++revisionRef.current
      const result = onAction?.(row.item, row.layer)
      Promise.resolve(result).then(
        () => {
          if (selected === revisionRef.current) {
            updateQuery('')
            if (chosen) pickLayer(null)
          }
        },
        () => {},
      )
    },
    [chosen, onAction, pickLayer, updateQuery],
  )

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'ArrowDown' && rows.length > 0) {
        event.preventDefault()
        setHighlightedIndex((prev) => (prev + 1) % rows.length)
        return
      }
      if (event.key === 'ArrowUp' && rows.length > 0) {
        event.preventDefault()
        setHighlightedIndex((prev) => (prev - 1 + rows.length) % rows.length)
        return
      }
      if (event.key === 'Enter' && open && clampedHighlight >= 0 && rows[clampedHighlight]) {
        event.preventDefault()
        runAction(rows[clampedHighlight])
        return
      }
      if (event.key === 'Backspace' && !query && chosen) {
        event.preventDefault()
        pickLayer(null)
        return
      }
      if (event.key === 'Escape' && (query || chosen)) {
        event.preventDefault()
        if (query) updateQuery('')
        else pickLayer(null)
      }
    },
    [chosen, clampedHighlight, open, pickLayer, query, rows, runAction, updateQuery],
  )

  const handleBarPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest('button, input')) return
    event.preventDefault()
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <div ref={rootRef} className={cn('lg-search-root', open && 'z-20', className)}>
      <GlassSurface
        as="div"
        material={material}
        elevation="surface"
        interactive="none"
        blur={blur}
        data-state={open ? 'open' : 'closed'}
        className="lg-search-bar"
        onPointerDown={handleBarPointerDown}
      >
        <Search size={16} strokeWidth={1.9} className="shrink-0 opacity-60" aria-hidden="true" />
        {chosen ? (
          <button
            type="button"
            aria-label={chosen.label}
            aria-pressed="true"
            onClick={() => pickLayer(null)}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[var(--app-surface-muted)] px-2 text-xs font-medium text-[var(--app-text)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
          >
            {chosen.icon}
            <span>{chosen.label}</span>
          </button>
        ) : null}
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          placeholder={placeholder}
          value={query}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className="lg-search-input"
          onChange={(e) => updateQuery(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {query ? (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => {
              updateQuery('')
              inputRef.current?.focus({ preventScroll: true })
            }}
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--app-text-muted)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
          >
            <X size={13} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : null}
      </GlassSurface>

      {mounted ? (
        <GlassSurface
          ref={panelRef}
          as="div"
          material="regular"
          elevation="menu"
          interactive="none"
          meniscus
          optics
          data-phase={phase}
          className="lg-popup lg-search-results"
        >
          <div ref={contentRef} className="lg-popup-inner flex w-full flex-col p-2">
            {chips.length > 1 ? (
              <div className="flex gap-1.5 overflow-x-auto px-1.5 pb-1.5 [scrollbar-width:none]">
                {chips.map((l) => (
                  <button
                    key={l.value}
                    type="button"
                    aria-pressed="false"
                    onClick={() => pickLayer(l.value)}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--app-surface-muted)] px-2.5 text-xs font-medium text-[var(--app-text)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
                  >
                    {l.icon}
                    <span>{l.label}</span>
                  </button>
                ))}
              </div>
            ) : null}

            <div id={listId} role="listbox" aria-label={label} className="lg-search-list flex flex-col">
              {rows.map((row, idx) => (
                <button
                  key={row.key}
                  type="button"
                  role="option"
                  aria-selected={idx === clampedHighlight}
                  aria-disabled={row.item.disabled || undefined}
                  disabled={row.item.disabled}
                  data-glass-item=""
                  data-highlighted={idx === clampedHighlight ? 'true' : undefined}
                  className="lg-search-item"
                  onPointerEnter={() => setHighlightedIndex(idx)}
                  onClick={() => runAction(row)}
                >
                  <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center [&_svg]:size-4">
                    {row.item.icon ?? row.layer.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] leading-5 font-medium">{row.item.label}</span>
                    {row.item.description ? (
                      <span className="block truncate text-xs leading-4 text-[var(--app-text-soft)]">
                        {row.item.description}
                      </span>
                    ) : null}
                  </span>
                  {!chosen && layers.length > 1 ? (
                    <span className="shrink-0 pr-1 text-xs text-[var(--app-text-soft)]">{row.layer.label}</span>
                  ) : null}
                </button>
              ))}
              {!loading && rows.length === 0 ? (
                <div className="px-4 py-5 text-center text-sm text-[var(--app-text-soft)]">{empty}</div>
              ) : null}
            </div>
          </div>
        </GlassSurface>
      ) : null}
    </div>
  )
}

export default GlassSearch
