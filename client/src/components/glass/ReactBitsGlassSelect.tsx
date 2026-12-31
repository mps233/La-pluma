import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Check } from '@/icons'
import { cn } from '@/lib/utils'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import RBGlassSurface, { GlassGroup as RBGlassGroup } from '@/components/reactbits/GlassSurface'
import {
  clamp01,
  mix,
  useReactBitsMenu,
  type LiquidMenuLayoutArgs,
  type TrackPoint,
} from './useReactBitsMenu'
import './glass-controls.css'

const MENU_W = 220
const ROW_H = 34
const PAD_Y = 6
const GAP = 8
const SEED = 20
const ROUND = 20

const DIP: TrackPoint[] = [
  [0, null], [0.033, 6.2], [0.067, 22.0], [0.083, 30.8], [0.1, 36.5],
  [0.117, 38.4], [0.133, 37.2], [0.15, 33.4], [0.183, 23.0], [0.217, 12.6],
  [0.25, 5.4], [0.283, 1.2], [0.317, -0.8], [0.367, -1.4], [0.433, -0.7], [0.533, 0],
]
const DUCK: TrackPoint[] = [
  [0, null], [0.017, 11.4], [0.034, 24.0], [0.05, 33.2], [0.067, 36.8],
  [0.084, 36.0], [0.1, 32.5], [0.134, 22.8], [0.167, 13.8], [0.2, 7.6],
  [0.25, 2.8], [0.3, 1.0], [0.4, 0],
]
const HOP: TrackPoint[] = [
  [0, null], [0.025, 3], [0.075, 5.5], [0.13, 3.6], [0.19, 1.4], [0.26, 0.4], [0.33, 0.1], [0.43, 0],
]
const FOG: TrackPoint[] = [[0, null], [0.025, 2], [0.13, 0]]
const HAZE: TrackPoint[] = [[0, null], [0.06, 2], [0.26, 0]]

const easeRadiusOpen = (t: number) => {
  const s = 1 - t
  return 3 * s * s * t * 0.25 + 3 * s * t * t * 0.8 + t * t * t
}
const seedOf = (value: number) => SEED * (1 + clamp01(1 - value * 6))
const mistOf = (shown: number, fog: number, scale: number) => {
  const blur = Math.min(((1 - shown) * 18 + fog) / Math.max(scale, 0.35), 24)
  return blur > 0.08 ? `blur(${blur.toFixed(2)}px)` : 'none'
}

export interface ReactBitsSelectOption {
  key: string
  label: string
  subtitle?: string
  icon?: ReactNode
  checked?: boolean
  role?: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'
  disabled?: boolean
  separatorBefore?: boolean
  onSelect: () => void
}

export interface ReactBitsGlassSelectProps {
  items: ReactBitsSelectOption[]
  triggerContent: ReactNode
  'aria-label': string
  menuLabel?: string
  title?: string
  menuWidth?: number
  className?: string
  triggerClassName?: string
}

export function ReactBitsGlassSelect({
  items,
  triggerContent,
  'aria-label': ariaLabel,
  menuLabel,
  title,
  menuWidth = MENU_W,
  className,
  triggerClassName,
}: ReactBitsGlassSelectProps) {
  const isDark = useResolvedTheme() === 'dark'
  const btnSizeRef = useRef({ w: 72, h: 28 })

  const applyLayout = useCallback(
    ({ grown: v, dip, hop, fog, row, menuDeep, btnPiece, menuPiece, list, light }: LiquidMenuLayoutArgs) => {
      const { w: btnW, h: btnH } = btnSizeRef.current
      if (btnPiece) btnPiece.style.transform = `translate3d(0px, ${(hop * 0.25).toFixed(2)}px, 0)`

      const mw = Math.max(mix(seedOf(v), menuWidth, v), 1)
      const mh = Math.max(mix(seedOf(v), menuDeep, v), 1)
      const mx = mix(btnW / 2, btnW - menuWidth / 2, v) - mw / 2
      const my = mix(btnH * 0.65, btnH + GAP + menuDeep / 2, v) + dip * 0.35 - mh / 2
      if (menuPiece) {
        menuPiece.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0)`
        menuPiece.style.width = `${mw.toFixed(2)}px`
        menuPiece.style.height = `${mh.toFixed(2)}px`
      }
      const mShown = clamp01(v) ** 1.6
      const mScale = mw / menuWidth
      if (list) {
        list.style.transform = `scale(${mScale.toFixed(4)})`
        list.style.opacity = mShown.toFixed(3)
        list.style.filter = mistOf(mShown, fog, mScale)
      }
      if (light) light.style.transform = `translate3d(0, ${(row * ROW_H).toFixed(2)}px, 0)`
    },
    [menuWidth],
  )

  const onChoose = useCallback(
    (index: number) => {
      const entry = items[index]
      if (entry && !entry.disabled) entry.onSelect()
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
    rowHeight: ROW_H,
    padY: PAD_Y,
    round: ROUND,
    dipTrack: DIP,
    duckTrack: DUCK,
    hopTrack: HOP,
    fogTrack: FOG,
    hazeTrack: HAZE,
    easeRadiusOpen,
    onBeforeShow: (btnPiece) => {
      const rect = btnPiece?.getBoundingClientRect()
      if (rect && rect.width > 0 && rect.height > 0) btnSizeRef.current = { w: rect.width, h: rect.height }
    },
    onChoose,
    applyLayout,
  })

  useLayoutEffect(() => {
    const rect = btnPieceRef.current?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0) btnSizeRef.current = { w: rect.width, h: rect.height }
  }, [btnPieceRef, triggerContent])

  return (
    <RBGlassGroup
      ref={groupRef}
      className={cn('lg-rb-select-group', mounted && 'is-mounted', className)}
      merge={mergeVal}
      refraction={0.9}
      depth={16}
      dispersion={0}
      frost={16}
      saturation={1.18}
      brightness={1}
      shine={1.08}
      shadow={0.5}
    >
      <div ref={btnPieceRef} className="lg-rb-select-trigger-piece">
        <RBGlassSurface
          tint="auto"
          tintOpacity={isDark ? 0.42 : 0.52}
          adaptive={false}
          interactive
          elasticity={0.9}
          width="auto"
          height="auto"
          borderRadius={25}
          intro={false}
        >
          <button
            ref={triggerRef}
            type="button"
            className={cn('lg-rb-select-trigger', triggerClassName)}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={ariaLabel}
            title={title}
            tabIndex={0}
            onPointerDown={onTriggerPointerDown}
            onKeyDown={onTriggerKeyDown}
            onClick={({ detail }) => {
              if (!detail) (open ? hide : show)(true)
            }}
          >
            {triggerContent}
          </button>
        </RBGlassSurface>
      </div>

      {mounted && (
        <div ref={menuPieceRef} className="lg-rb-select-menu-piece" inert={open ? undefined : true}>
          <RBGlassSurface
            tint="auto"
            tintOpacity={isDark ? 0.62 : 0.72}
            adaptive={false}
            interactive={false}
            elasticity={0.9}
            width="100%"
            height="100%"
            borderRadius={corner}
            intro={false}
          >
            <div className="lg-rb-select-clip">
              <div
                ref={listRef}
                id={id}
                className="lg-rb-select-list"
                style={{ width: menuWidth }}
                role="menu"
                aria-label={menuLabel ?? ariaLabel}
                aria-activedescendant={hoverIdx < 0 ? undefined : `${id}-${hoverIdx}`}
                tabIndex={-1}
                onKeyDown={onListKeyDown}
              >
                <span ref={lightRef} className="lg-rb-select-light" data-on={hoverIdx >= 0 ? 'true' : undefined} />
                {items.map((item, i) => {
                  const role = item.role ?? (typeof item.checked === 'boolean' ? 'menuitemradio' : 'menuitem')
                  const isCheckable = role === 'menuitemradio' || role === 'menuitemcheckbox'
                  return (
                    <div
                      key={item.key}
                      id={`${id}-${i}`}
                      className={cn('lg-rb-select-row', item.separatorBefore && 'has-separator')}
                      role={role}
                      aria-checked={isCheckable ? Boolean(item.checked) : undefined}
                      aria-disabled={item.disabled || undefined}
                      onPointerDown={(event) => onRowPointerDown(event, i)}
                      onClick={({ detail }) => {
                        if (open) choose(i, detail === 0)
                      }}
                    >
                      {item.icon ? <span className="lg-rb-select-row-icon" aria-hidden="true">{item.icon}</span> : null}
                      <span className="lg-rb-select-row-copy">
                        <span className="lg-rb-select-row-label">{item.label}</span>
                        {item.subtitle ? <span className="lg-rb-select-row-sub">{item.subtitle}</span> : null}
                      </span>
                      {item.checked ? (
                        <span className="lg-rb-select-row-check" aria-hidden="true">
                          <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                        </span>
                      ) : null}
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

export default ReactBitsGlassSelect
