import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { Ellipsis } from '@/icons'
import { useRovingFocus } from './core/ariaPrimitives'
import type { GlassMenuEntry } from './GlassMenu'
import { ReactBitsSelectMenu } from './ReactBitsSelectMenu'
import RBGlassSurface, {
  GlassGroup as RBGlassGroup,
  GlassLens as RBGlassLens,
} from '@/components/reactbits/GlassSurface'
import './glass-overlays.css'
import './ReactBitsDock.css'

const LENS_COMMIT_DELAY_MS = 150

export interface GlassNavItem<T extends string = string> {
  id?: T
  label: string
  icon?: ReactNode
}

export interface ReactBitsDockProps<T extends string = string> {
  items: GlassNavItem<T>[]
  activeIndex: number
  onSelect: (index: number) => void
  onPreload?: (index: number) => void
  overflowItems: GlassMenuEntry[]
  overflowActive: boolean
  folded: boolean
  resolvedTheme: 'light' | 'dark'
  dataTheme?: 'light' | 'dark'
  backdropRef: RefObject<HTMLElement | null>
  'aria-label'?: string
}

export function ReactBitsDock<T extends string = string>({
  items,
  activeIndex,
  onSelect,
  onPreload,
  overflowItems,
  overflowActive,
  folded,
  resolvedTheme,
  dataTheme,
  backdropRef,
  'aria-label': ariaLabel = '主要功能',
}: ReactBitsDockProps<T>) {
  const isDark = resolvedTheme === 'dark'
  const resolvedIndex = activeIndex >= 0 && activeIndex < items.length ? activeIndex : -1
  const [pendingTarget, setPendingTarget] = useState<{ index: number; from: number } | null>(null)
  const displayIndex = pendingTarget && pendingTarget.from === resolvedIndex ? pendingTarget.index : resolvedIndex
  const lastLensCommitRef = useRef<{ index: number; at: number } | null>(null)
  const commitTimerRef = useRef<number | null>(null)
  const resetPendingTimerRef = useRef<number | null>(null)
  const onSelectRef = useRef(onSelect)
  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    return () => {
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current)
        commitTimerRef.current = null
      }
      if (resetPendingTimerRef.current !== null) {
        window.clearTimeout(resetPendingTimerRef.current)
        resetPendingTimerRef.current = null
      }
    }
  }, [resolvedIndex])

  const handleLensChange = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= items.length) return
      lastLensCommitRef.current = { index: nextIndex, at: Date.now() }
      const hadPending = commitTimerRef.current !== null
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current)
        commitTimerRef.current = null
      }
      if (resetPendingTimerRef.current !== null) {
        window.clearTimeout(resetPendingTimerRef.current)
        resetPendingTimerRef.current = null
      }
      if (nextIndex === resolvedIndex) {
        setPendingTarget(null)
        if (!hadPending) onSelectRef.current(nextIndex)
        return
      }
      onPreload?.(nextIndex)
      setPendingTarget({ index: nextIndex, from: resolvedIndex })
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null
        onSelectRef.current(nextIndex)
        resetPendingTimerRef.current = window.setTimeout(() => {
          resetPendingTimerRef.current = null
          setPendingTarget(null)
        }, 450)
      }, LENS_COMMIT_DELAY_MS)
    },
    [items.length, onPreload, resolvedIndex],
  )

  const { getItemProps, handleKeyDown: rovingKeyDown } = useRovingFocus({
    count: items.length,
    activeIndex: displayIndex,
    orientation: 'horizontal',
    loop: true,
    activateOnFocus: true,
    onActiveIndexChange: (nextIdx) => {
      onSelect(nextIdx)
    },
  })

  const handleItemKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onSelect(idx)
        return
      }
      rovingKeyDown(event, idx)
    },
    [onSelect, rovingKeyDown],
  )

  const handleItemClick = useCallback(
    (idx: number) => {
      const recent = lastLensCommitRef.current
      if (recent && recent.index === idx && Date.now() - recent.at < 160) {
        lastLensCommitRef.current = null
        return
      }
      onSelect(idx)
    },
    [onSelect],
  )

  const mirrorTrack = useMemo<ReactNode>(
    () => (
      <div className="lg-nav-mirror-track la-pluma-rb-lens-mirror">
        {items.map((item, idx) => (
          <div key={item.id ?? idx} className="lg-nav-mirror-item">
            {item.icon ? <span className="inline-flex items-center justify-center">{item.icon}</span> : null}
            <span data-glass-tab-label="">{item.label}</span>
          </div>
        ))}
      </div>
    ),
    [items],
  )

  const surfaceTintOpacity = isDark ? 0.5 : 0.56

  return (
    <div className="la-pluma-tabbar-inner la-pluma-rb-dock">
      <RBGlassGroup
        className="la-pluma-tabbar-nav"
        data-theme={dataTheme}
        backdrop={backdropRef}
        merge={0}
        refraction={0.9}
        depth={18}
        dispersion={0}
        frost={18}
        saturation={1.18}
        brightness={1}
        shine={1.08}
        shadow={0.55}
      >
        <nav className="lg-host lg-nav" data-material="tinted">
          <RBGlassSurface
            width="100%"
            height="100%"
            borderRadius={999}
            tint="auto"
            tintOpacity={surfaceTintOpacity}
            adaptive={false}
            interactive={!folded}
            elasticity={0.9}
            intro={false}
            className="la-pluma-rb-dock-pill"
          >
            <div
              role="radiogroup"
              aria-label={ariaLabel}
              data-glass-host=""
              className="lg-track lg-nav-track la-pluma-tabbar-glass la-pluma-rb-dock-track text-[var(--app-text)]"
            >
              {items.map((item, idx) => {
                const isActive = idx === displayIndex
                const roving = getItemProps(idx)
                return (
                  <button
                    key={item.id ?? idx}
                    ref={roving.ref}
                    type="button"
                    role="radio"
                    aria-label={item.label}
                    aria-checked={isActive}
                    aria-current={isActive ? 'page' : undefined}
                    tabIndex={roving.tabIndex}
                    className="lg-nav-item"
                    onPointerDown={() => onPreload?.(idx)}
                    onFocus={roving.onFocus}
                    onKeyDown={(e) => handleItemKeyDown(e, idx)}
                    onClick={() => handleItemClick(idx)}
                  >
                    {item.icon ? (
                      <span className="inline-flex items-center justify-center" aria-hidden="true">
                        {item.icon}
                      </span>
                    ) : null}
                    <span data-glass-tab-label="">{item.label}</span>
                  </button>
                )
              })}
            </div>
            {!folded && displayIndex >= 0 && (
              <RBGlassLens
                control="tabs"
                value={displayIndex}
                onChange={handleLensChange}
                inset={5}
                tint="auto"
                vibrant
              >
                {mirrorTrack}
              </RBGlassLens>
            )}
          </RBGlassSurface>
        </nav>
      </RBGlassGroup>

      <ReactBitsSelectMenu
        items={overflowItems}
        icon={<Ellipsis strokeWidth={2.1} aria-hidden="true" />}
        active={overflowActive}
        folded={folded}
        tintOpacity={surfaceTintOpacity}
        dataTheme={dataTheme}
        backdropRef={backdropRef}
        aria-label="更多工作区"
      />
    </div>
  )
}

export default ReactBitsDock
