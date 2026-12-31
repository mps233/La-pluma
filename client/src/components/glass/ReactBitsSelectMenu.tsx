import { useCallback, useRef, type ReactNode, type RefObject } from 'react'
import { Check } from '@/icons'
import RBGlassSurface, { GlassGroup as RBGlassGroup } from '@/components/reactbits/GlassSurface'
import type { GlassMenuEntry } from './GlassMenu'
import {
  clamp01,
  mix,
  useReactBitsMenu,
  type LiquidMenuLayoutArgs,
  type TrackPoint,
} from './useReactBitsMenu'

const BTN = 68
const MENU = 228
const ROW = 44
const PAD = 10
const GAP = 12
const SEED = 24
const ROUND = 28

const DIP: TrackPoint[] = [
  [0, null], [0.033, 7.8], [0.067, 28.4], [0.083, 39.7], [0.1, 48.2],
  [0.117, 51.6], [0.133, 50.5], [0.15, 46], [0.183, 32], [0.217, 18],
  [0.25, 7.7], [0.283, 1.7], [0.317, -1.1], [0.367, -2], [0.433, -1.1], [0.533, 0],
]
const DUCK: TrackPoint[] = [
  [0, null], [0.017, 15.6], [0.034, 33.2], [0.05, 45.8], [0.067, 50.9],
  [0.084, 50.1], [0.1, 45.5], [0.134, 32], [0.167, 19.6], [0.2, 10.9],
  [0.25, 4], [0.3, 1.4], [0.4, 0],
]
const HOP: TrackPoint[] = [
  [0, null], [0.034, -0.8], [0.067, -3.8], [0.1, -9.1], [0.117, -11.8],
  [0.134, -13.8], [0.167, -15.3], [0.2, -14.4], [0.234, -12], [0.267, -9.1],
  [0.3, -6.4], [0.35, -3.2], [0.4, -1.2], [0.45, -0.2], [0.55, 0],
]
const FOG: TrackPoint[] = [
  [0, null], [0.03, 1.05], [0.06, 1.8], [0.09, 2.8], [0.12, 2.9], [0.16, 2.1], [0.21, 1], [0.29, 0.1], [0.32, 0],
]
const HAZE: TrackPoint[] = [
  [0, null], [0.02, 1.05], [0.05, 2.4], [0.08, 2.6], [0.11, 2], [0.15, 1.3], [0.2, 0.5], [0.27, 0],
]

const easeRadiusOpen = (t: number) => {
  const u = 1 - t
  return 3 * u * t * t + t * t * t
}
const seedOf = (grown: number) => SEED * clamp01(grown / 0.15)
const mistOf = (shown: number, fogVal: number, scale: number) => {
  const size = Math.hypot((1 - shown) * 4, fogVal / Math.max(scale, 0.2))
  return size < 0.05 || shown < 0.005 ? 'none' : `blur(${size.toFixed(2)}px)`
}

export interface ReactBitsSelectMenuProps {
  items: GlassMenuEntry[]
  icon: ReactNode
  active: boolean
  folded: boolean
  tintOpacity: number
  dataTheme?: 'light' | 'dark'
  backdropRef: RefObject<HTMLElement | null>
  'aria-label': string
}

export function ReactBitsSelectMenu({
  items,
  icon,
  active,
  folded,
  tintOpacity,
  dataTheme,
  backdropRef,
  'aria-label': ariaLabel,
}: ReactBitsSelectMenuProps) {
  const btnIconRef = useRef<HTMLSpanElement>(null)

  const applyLayout = useCallback(
    ({ grown: v, dip, hop, fog, row, menuDeep, btnPiece, menuPiece, list, light }: LiquidMenuLayoutArgs) => {
      if (btnPiece) {
        btnPiece.style.transform = `translate3d(0px, ${(-hop * 0.35).toFixed(2)}px, 0)`
        btnPiece.style.width = `${BTN}px`
        btnPiece.style.height = `${BTN}px`
      }
      if (btnIconRef.current) {
        btnIconRef.current.style.transform = ''
        btnIconRef.current.style.opacity = '1'
        btnIconRef.current.style.filter = 'none'
      }
      const mw = Math.max(mix(seedOf(v), MENU, v), 1)
      const mh = Math.max(mix(seedOf(v), menuDeep, v), 1)
      const mx = mix(BTN / 2, BTN - MENU / 2, v) - mw / 2
      const my = mix(16, -GAP - menuDeep / 2, v) - dip * 0.45 - mh / 2
      if (menuPiece) {
        menuPiece.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0)`
        menuPiece.style.width = `${mw.toFixed(2)}px`
        menuPiece.style.height = `${mh.toFixed(2)}px`
      }
      const mShown = clamp01(v) ** 1.6
      const mScale = mw / MENU
      if (list) {
        list.style.transform = `scale(${mScale.toFixed(4)})`
        list.style.opacity = mShown.toFixed(3)
        list.style.filter = mistOf(mShown, fog, mScale)
      }
      if (light) light.style.transform = `translate3d(0, ${(row * ROW).toFixed(2)}px, 0)`
    },
    [],
  )

  const onChoose = useCallback(
    (index: number) => {
      const entry = items[index]
      if (entry && !entry.disabled) entry.onSelect?.()
    },
    [items],
  )

  const {
    id,
    open,
    mounted,
    hoverIdx,
    corner,
    mergeVal,
    groupRef,
    triggerRef,
    btnPieceRef,
    menuPieceRef,
    listRef,
    lightRef,
    show,
    hide,
    choose,
    onTriggerPointerDown,
    onRowPointerDown,
    onTriggerKeyDown,
    onListKeyDown,
  } = useReactBitsMenu({
    itemCount: items.length,
    checkedIndex: items.findIndex((item) => item.checked),
    rowHeight: ROW,
    padY: PAD,
    round: ROUND,
    folded,
    dipTrack: DIP,
    duckTrack: DUCK,
    hopTrack: HOP,
    fogTrack: FOG,
    hazeTrack: HAZE,
    easeRadiusOpen,
    onChoose,
    applyLayout,
  })

  const surfaceProps = {
    tint: 'auto' as const,
    tintOpacity,
    adaptive: false,
    interactive: !folded,
    elasticity: 0.9,
    width: '100%' as const,
    height: '100%' as const,
  }

  return (
    <RBGlassGroup
      ref={groupRef}
      className={`la-pluma-tabbar-more-anchor la-pluma-rb-select${active ? ' is-active' : ''}${mounted ? ' is-mounted' : ''}`}
      data-theme={dataTheme}
      backdrop={backdropRef}
      merge={mergeVal}
      refraction={0.9}
      depth={18}
      dispersion={0}
      frost={18}
      saturation={1.18}
      brightness={1}
      shine={1.08}
      shadow={0.55}
    >
      <div ref={btnPieceRef} className="la-pluma-rb-select-piece" style={{ width: BTN, height: BTN }}>
        <RBGlassSurface {...surfaceProps} borderRadius={BTN / 2} intro={false}>
          <button
            ref={triggerRef}
            type="button"
            className="lg-button la-pluma-rb-select-trigger"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={ariaLabel}
            tabIndex={0}
            onPointerDown={onTriggerPointerDown}
            onKeyDown={onTriggerKeyDown}
            onClick={({ detail }) => {
              if (!detail) (open ? hide : show)(true)
            }}
          >
            <span ref={btnIconRef} className="la-pluma-rb-select-icon">{icon}</span>
          </button>
        </RBGlassSurface>
      </div>

      {mounted && (
        <div ref={menuPieceRef} className="la-pluma-rb-select-piece la-pluma-rb-select-menu-piece" inert={open ? undefined : true}>
          <RBGlassSurface {...surfaceProps} borderRadius={corner} intro={false}>
            <div className="la-pluma-rb-select-clip">
              <div
                ref={listRef}
                id={id}
                className="la-pluma-rb-select-list"
                role="menu"
                aria-label={ariaLabel}
                aria-activedescendant={hoverIdx < 0 ? undefined : `${id}-${hoverIdx}`}
                tabIndex={-1}
                onKeyDown={onListKeyDown}
              >
                <span ref={lightRef} className="la-pluma-rb-select-light" data-on={hoverIdx >= 0 ? 'true' : undefined} />
                {items.map((item, i) => {
                  const isRadio = typeof item.checked === 'boolean'
                  return (
                    <div
                      key={typeof item.label === 'string' ? item.label : i}
                      id={`${id}-${i}`}
                      className="la-pluma-rb-select-row"
                      role={isRadio ? 'menuitemradio' : 'menuitem'}
                      aria-checked={isRadio ? item.checked : undefined}
                      aria-disabled={item.disabled || undefined}
                      onPointerDown={(event) => onRowPointerDown(event, i)}
                      onClick={({ detail }) => {
                        if (open) choose(i, detail === 0)
                      }}
                    >
                      <span className="la-pluma-rb-select-row-icon" aria-hidden="true">{item.icon}</span>
                      <span className="la-pluma-rb-select-row-label">{item.label}</span>
                      {item.checked && (
                        <span className="la-pluma-rb-select-row-check" aria-hidden="true">
                          <Check className="h-4 w-4" strokeWidth={2.2} />
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </RBGlassSurface>
        </div>
      )}
    </RBGlassGroup>
  )
}

export default ReactBitsSelectMenu
