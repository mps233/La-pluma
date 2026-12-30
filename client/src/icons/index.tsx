import type { ReactElement } from 'react'
import { PrtsIcon, type PrtsIconProps } from './PrtsIcon'
import { SFSymbol, type IconProps, type SFSymbolProps } from './SFSymbol'
import {
  arrow_clockwise,
  arrow_counterclockwise,
  arrow_down,
  arrow_down_right_and_arrow_up_left,
  arrow_down_to_line,
  arrow_left,
  arrow_right,
  arrow_up_left_and_arrow_down_right,
  bell,
  bolt_horizontal_circle,
  cable_connector_slash,
  calendar,
  camera,
  chart_line_uptrend_xyaxis,
  checkmark,
  checkmark_circle,
  chevron_down,
  chevron_right,
  chevron_up,
  circle_grid_2x2_fill,
  circle_lefthalf_filled,
  clipboard,
  clock,
  cpu,
  display,
  doc_on_clipboard,
  doc_on_doc,
  dot_radiowaves_left_and_right,
  ellipsis,
  eraser,
  exclamationmark_circle,
  exclamationmark_triangle,
  eye,
  eye_slash,
  folder,
  globe,
  house,
  info_circle,
  internaldrive,
  iphone,
  key,
  line_3_horizontal_decrease,
  link,
  list_bullet,
  list_clipboard,
  lock,
  magnifyingglass,
  memorychip,
  minus,
  minus_circle,
  moon,
  paintbrush,
  paperplane,
  pause,
  pin,
  play_circle,
  play_fill,
  plus,
  plus_app,
  plus_circle,
  power,
  powerplug,
  progress_indicator,
  puzzlepiece,
  rectangle_3_group,
  rectangle_badge_plus,
  server_rack,
  sidebar_left,
  slider_horizontal_3,
  speedometer,
  square_and_arrow_down,
  square_and_arrow_up,
  stop_fill,
  sun_max,
  thermometer,
  trash,
  wifi_slash,
  xmark,
  type SfSymbolGlyph,
} from './glyphs'
import {
  annihilation,
  automation,
  building,
  combat,
  compass,
  config,
  credit,
  crown,
  dashboard,
  gift,
  logs,
  mastery,
  operator_dossier,
  package_box,
  package_open,
  protocol,
  roguelike,
  sanity,
  shield_check,
  star,
  star_filled,
  statistics,
  store_cart,
  target,
  tools,
  training,
  users,
  type PrtsGlyph,
} from './prtsGlyphs'

export { PrtsIcon, SFSymbol, type IconProps, type PrtsIconProps, type SFSymbolProps }

/**
 * The client's icon set:
 * - Arknights PRTS monochrome geometric glyphs for workspace navigation and
 *   game-domain concepts (dashboard, automation, combat, roguelike, training,
 *   tools, logs, statistics, config, mastery, operators, warehouse, credit, etc.)
 * - SF Symbols for generic Apple/macOS UI controls, hardware/device telemetry,
 *   theme switcher, playback, and navigation arrows.
 */
export interface IconComponent {
  (props: IconProps): ReactElement
  displayName?: string
}

function createSfIcon(glyph: SfSymbolGlyph, symbolName: string, displayName: string): IconComponent {
  function Icon(props: IconProps) {
    return <SFSymbol glyph={glyph} symbolName={symbolName} {...props} />
  }
  Icon.displayName = displayName
  return Icon
}

function createPrtsIcon(glyph: PrtsGlyph, displayName: string): IconComponent {
  function Icon(props: IconProps) {
    return <PrtsIcon glyph={glyph} {...props} />
  }
  Icon.displayName = displayName
  return Icon
}

// === Arknights PRTS Navigation & Domain Icons ===
export const Activity = /* @__PURE__ */ createPrtsIcon(protocol, 'Activity')
export const AnnihilationIcon = /* @__PURE__ */ createPrtsIcon(annihilation, 'AnnihilationIcon')
export const BarChart3 = /* @__PURE__ */ createPrtsIcon(statistics, 'BarChart3')
export const Bot = /* @__PURE__ */ createPrtsIcon(automation, 'Bot')
export const Building2 = /* @__PURE__ */ createPrtsIcon(building, 'Building2')
export const CircleDollarSign = /* @__PURE__ */ createPrtsIcon(credit, 'CircleDollarSign')
export const Compass = /* @__PURE__ */ createPrtsIcon(compass, 'Compass')
export const Crown = /* @__PURE__ */ createPrtsIcon(crown, 'Crown')
export const Dices = /* @__PURE__ */ createPrtsIcon(roguelike, 'Dices')
export const FileText = /* @__PURE__ */ createPrtsIcon(logs, 'FileText')
export const FlaskConical = /* @__PURE__ */ createPrtsIcon(sanity, 'FlaskConical')
export const Gift = /* @__PURE__ */ createPrtsIcon(gift, 'Gift')
export const GraduationCap = /* @__PURE__ */ createPrtsIcon(training, 'GraduationCap')
export const LayoutGrid = /* @__PURE__ */ createPrtsIcon(dashboard, 'LayoutGrid')
export const Package = /* @__PURE__ */ createPrtsIcon(package_box, 'Package')
export const PackageOpen = /* @__PURE__ */ createPrtsIcon(package_open, 'PackageOpen')
export const Settings2 = /* @__PURE__ */ createPrtsIcon(config, 'Settings2')
export const ShieldCheck = /* @__PURE__ */ createPrtsIcon(shield_check, 'ShieldCheck')
export const ShoppingBag = /* @__PURE__ */ createPrtsIcon(store_cart, 'ShoppingBag')
export const Sparkles = /* @__PURE__ */ createPrtsIcon(mastery, 'Sparkles')
export const Star = /* @__PURE__ */ createPrtsIcon(star, 'Star')
export const StarFilled = /* @__PURE__ */ createPrtsIcon(star_filled, 'StarFilled')
export const Swords = /* @__PURE__ */ createPrtsIcon(combat, 'Swords')
export const Target = /* @__PURE__ */ createPrtsIcon(target, 'Target')
export const UserRoundSearch = /* @__PURE__ */ createPrtsIcon(operator_dossier, 'UserRoundSearch')
export const Users = /* @__PURE__ */ createPrtsIcon(users, 'Users')
export const Wrench = /* @__PURE__ */ createPrtsIcon(tools, 'Wrench')

/** Arknights Daily Mission glyph: two clockwise cycle arrows around "24". */
export function DailyMissionIcon({ size = 16, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} fill="none" {...rest}>
      <path d="M12.2 3.2A8.8 8.8 0 0 1 20.6 10.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M22.8 9.6L20.4 13.4L17.6 10.2Z" fill="currentColor" />
      <path d="M11.8 20.8A8.8 8.8 0 0 1 3.4 13.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M1.2 14.4L3.6 10.6L6.4 13.8Z" fill="currentColor" />
      <path d="M7.2 10.1C7.3 9.2 8.1 8.6 9.2 8.6C10.3 8.6 11.1 9.2 11.1 10.2C11.1 11 10.6 11.6 9.5 12.5L7.3 14.3V15.3H11.3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16.2 15.3V8.7L12.9 13.2H17.3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
DailyMissionIcon.displayName = 'DailyMissionIcon'

/** Arknights Weekly Mission glyph: calendar with top rings and "7". */
export function WeeklyMissionIcon({ size = 16, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} fill="none" {...rest}>
      <rect x="3.2" y="5" width="17.6" height="15.8" rx="3" stroke="currentColor" strokeWidth="2" />
      <path d="M3.2 9.4H20.8" stroke="currentColor" strokeWidth="2" />
      <path d="M8 2.8V6.2M16 2.8V6.2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M9.4 12.2H14.8L11.1 18" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
WeeklyMissionIcon.displayName = 'WeeklyMissionIcon'

/** Arknights Annihilation (剿灭作战) emblem: nested diamond with 4 corner sword hilts. */
export function CampaignIcon({ size = 16, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} fill="none" {...rest}>
      <path d="M12 3.2L20.8 12L12 20.8L3.2 12Z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
      <path d="M12 8.4L15.6 12L12 15.6L8.4 12Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3.5 3.5L7.6 7.6M20.5 3.5L16.4 7.6M3.5 20.5L7.6 16.4M20.5 20.5L16.4 16.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M4.8 7.6L7.6 4.8M16.4 4.8L19.2 7.6M4.8 16.4L7.6 19.2M16.4 19.2L19.2 16.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}
CampaignIcon.displayName = 'CampaignIcon'

/** Arknights Rhodes Island Base Drone glyph: X-frame quadcopter with 4 rotor bars. */
export function DroneIcon({ size = 16, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} fill="none" {...rest}>
      <rect x="8.3" y="8.3" width="7.4" height="7.4" rx="1.8" fill="currentColor" />
      <path d="M9.2 9.2L4.6 4.6M14.8 9.2L19.4 4.6M9.2 14.8L4.6 19.4M14.8 14.8L19.4 19.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M2.6 6.6L6.6 2.6M17.4 2.6L21.4 6.6M2.6 17.4L6.6 21.4M17.4 21.4L21.4 17.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  )
}
DroneIcon.displayName = 'DroneIcon'

export interface ElitePhaseIconProps extends IconProps {
  /** Arknights operator elite phase: 0 (E0), 1 (E1), or 2 (E2). */
  phase: number
}

/** Arknights Elite promotion emblem (E0 hollow diamond, E1 single chevron crest, E2 PRTS wings). */
export function ElitePhaseIcon({ phase, size = 14, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: ElitePhaseIconProps) {
  const clamped = Math.max(0, Math.min(2, Math.floor(phase)))
  if (clamped === 2) {
    return (
      <PrtsIcon
        glyph={training}
        size={size}
        className={className ? `shrink-0 ${className}` : 'shrink-0'}
        data-elite-icon="2"
        aria-hidden="true"
        {...rest}
      />
    )
  }
  if (clamped === 1) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        className={className ? `shrink-0 ${className}` : 'shrink-0'}
        fill="none"
        data-elite-icon="1"
        aria-hidden="true"
        {...rest}
      >
        <path d="M3.6 13.6L12 5.4L20.4 13.6L18.1 15.9L12 9.9L5.9 15.9Z" fill="currentColor" />
        <path d="M12 13.2L15.4 16.6L12 20L8.6 16.6Z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
      fill="none"
      data-elite-icon="0"
      aria-hidden="true"
      {...rest}
    >
      <path d="M12 5.4L18.6 12L12 18.6L5.4 12Z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
    </svg>
  )
}
ElitePhaseIcon.displayName = 'ElitePhaseIcon'

export interface MasteryPipsIconProps extends Omit<IconProps, 'target'> {
  confirmed?: number
  target?: number
  training?: boolean
}

/** Official Arknights 3-pip triangular skill mastery emblem (M1 / M2 / M3). */
export function MasteryPipsIcon({ confirmed = 0, target = 3, training = false, size = 13, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: MasteryPipsIconProps) {
  const c = Math.max(0, Math.min(3, Math.floor(confirmed)))
  const t = Math.max(c, Math.min(3, Math.floor(target)))
  const activeRank = training ? Math.min(3, c + 1) : 0
  const centers: Array<[number, number]> = [[8, 3.4], [3.8, 11.4], [12.2, 11.4]]
  const r = 2.4
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
      fill="none"
      aria-hidden="true"
      {...rest}
    >
      {centers.map(([cx, cy], idx) => {
        const rank = idx + 1
        const d = `M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z`
        if (rank <= c) {
          return <path key={rank} d={d} fill="currentColor" />
        }
        if (rank === activeRank) {
          return <path key={rank} d={d} fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
        }
        return (
          <path
            key={rank}
            d={d}
            stroke="currentColor"
            strokeOpacity={rank <= t ? 0.58 : 0.24}
            strokeWidth={rank <= t ? 1.1 : 0.9}
            strokeLinejoin="round"
          />
        )
      })}
    </svg>
  )
}
MasteryPipsIcon.displayName = 'MasteryPipsIcon'

/** Solid Arknights chess rook glyph for the operator filter bar (tall 22:28 monolith). */
export function ChessRook({ size = 28, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  const numericHeight = typeof size === 'number' ? size : Number.parseFloat(size) || 28
  const width = Math.round((numericHeight * 22) / 28)
  return (
    <svg viewBox="0 0 22 28" width={width} height={numericHeight} className={className} fill="currentColor" {...rest}>
      <path d="M3.4 1.5h2.7v3.6h2.2V1.5h5.4v3.6h2.2V1.5h2.7v5.3l-2.1 2.2-1.1 1.4 0.9 10.1 2.1 2.1 2.1 2.6V26.8H1.5v-1.6l2.1-2.6 2.1-2.1 0.9-10.1-1.1-1.4-2.1-2.2V1.5z" />
    </svg>
  )
}
ChessRook.displayName = 'ChessRook'

/** Deep 90-degree Arknights V-chevron nested directly under active sort labels. */
export function ArkSortChevron({ size = 34, className, strokeWidth = 3, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  const numericWidth = typeof size === 'number' ? size : Number.parseFloat(size) || 34
  const height = Math.round((numericWidth * 18) / 36)
  return (
    <svg
      viewBox="0 0 36 18"
      width={numericWidth}
      height={height}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="butt"
      strokeLinejoin="miter"
      {...rest}
    >
      <path d="M2.5 2L18 15.8L33.5 2" />
    </svg>
  )
}
ArkSortChevron.displayName = 'ArkSortChevron'

/** Crisp 3-bar horizontal list glyph paired with the Arknights profession selector. */
export function MenuBars({ size = 18, className, strokeWidth: _sw, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  const numericWidth = typeof size === 'number' ? size : Number.parseFloat(size) || 18
  const height = Math.round((numericWidth * 14) / 18)
  return (
    <svg viewBox="0 0 18 14" width={numericWidth} height={height} className={className} fill="currentColor" {...rest}>
      <rect x="0.5" y="1" width="17" height="2.1" />
      <rect x="0.5" y="5.95" width="17" height="2.1" />
      <rect x="0.5" y="10.9" width="17" height="2.1" />
    </svg>
  )
}
MenuBars.displayName = 'MenuBars'

/** Refined Android 3-button navigation Back chevron (<), aligned with iOS AndroidNavGlyph. */
export function AndroidNavBack({ size = 16, className, strokeWidth = 1.85, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 18 18" width={size} height={size} className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <path d="M11.6 3.5L5.4 9L11.6 14.5" />
    </svg>
  )
}
AndroidNavBack.displayName = 'AndroidNavBack'

/** Refined Android 3-button navigation Home circle (○), aligned with iOS AndroidNavGlyph. */
export function AndroidNavHome({ size = 16, className, strokeWidth = 1.85, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 18 18" width={size} height={size} className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} {...rest}>
      <circle cx="9" cy="9" r="5.4" />
    </svg>
  )
}
AndroidNavHome.displayName = 'AndroidNavHome'

/** Refined Android 3-button navigation Recents rounded square (□), aligned with iOS AndroidNavGlyph. */
export function AndroidNavRecents({ size = 16, className, strokeWidth = 1.85, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 18 18" width={size} height={size} className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} {...rest}>
      <rect x="3.9" y="3.9" width="10.2" height="10.2" rx="2.6" />
    </svg>
  )
}
AndroidNavRecents.displayName = 'AndroidNavRecents'

/** Landscape device glyph matching iOS SF Symbol `iphone.landscape`. */
export function SmartphoneLandscape({ size = 16, className, strokeWidth = 1.75, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 14" width={size} height={Math.round((Number(size) || 16) * 14 / 20)} className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <rect x="1.25" y="1.25" width="17.5" height="11.5" rx="2.75" />
      <line x1="4.25" y1="5.25" x2="4.25" y2="8.75" strokeWidth={Math.max(1.5, Number(strokeWidth) || 1.75)} />
    </svg>
  )
}
SmartphoneLandscape.displayName = 'SmartphoneLandscape'

/** Landscape fullscreen rotate glyph matching iOS SF Symbol `rectangle.landscape.rotate`. */
export function LandscapeRotate({ size = 16, className, strokeWidth = 1.7, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <rect x="2.5" y="5.5" width="15" height="9.5" rx="2.2" />
      <path d="M13.5 3.1a6.6 6.6 0 0 1 3.7 2.2" />
      <path d="M17.2 3.1v2.2H15" />
    </svg>
  )
}
LandscapeRotate.displayName = 'LandscapeRotate'

/** Compact up-down chevron pair matching iOS `chevron.up.chevron.down`. */
export function ChevronsUpDown({ size = 12, className, strokeWidth = 2, absoluteStrokeWidth: _asw, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 14 14" width={size} height={size} className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <path d="M4.2 5.2L7 2.5L9.8 5.2" />
      <path d="M4.2 8.8L7 11.5L9.8 8.8" />
    </svg>
  )
}
ChevronsUpDown.displayName = 'ChevronsUpDown'

// === Generic System & macOS UI Controls (SF Symbols) ===
export const AlertCircle = /* @__PURE__ */ createSfIcon(exclamationmark_circle, 'exclamationmark.circle', 'AlertCircle')
export const AlertTriangle = /* @__PURE__ */ createSfIcon(exclamationmark_triangle, 'exclamationmark.triangle', 'AlertTriangle')
export const ArrowDown = /* @__PURE__ */ createSfIcon(arrow_down, 'arrow.down', 'ArrowDown')
export const ArrowLeft = /* @__PURE__ */ createSfIcon(arrow_left, 'arrow.left', 'ArrowLeft')
export const ArrowRight = /* @__PURE__ */ createSfIcon(arrow_right, 'arrow.right', 'ArrowRight')
export const Bell = /* @__PURE__ */ createSfIcon(bell, 'bell', 'Bell')
export const Cable = /* @__PURE__ */ createSfIcon(link, 'link', 'Cable')
export const CalendarDays = /* @__PURE__ */ createSfIcon(calendar, 'calendar', 'CalendarDays')
export const Camera = /* @__PURE__ */ createSfIcon(camera, 'camera', 'Camera')
export const Check = /* @__PURE__ */ createSfIcon(checkmark, 'checkmark', 'Check')
export const CheckCircle2 = /* @__PURE__ */ createSfIcon(checkmark_circle, 'checkmark.circle', 'CheckCircle2')
export const ChevronDown = /* @__PURE__ */ createSfIcon(chevron_down, 'chevron.down', 'ChevronDown')
export const ChevronRight = /* @__PURE__ */ createSfIcon(chevron_right, 'chevron.right', 'ChevronRight')
export const ChevronUp = /* @__PURE__ */ createSfIcon(chevron_up, 'chevron.up', 'ChevronUp')
export const CircleMinus = /* @__PURE__ */ createSfIcon(minus_circle, 'minus.circle', 'CircleMinus')
export const CirclePlus = /* @__PURE__ */ createSfIcon(plus_circle, 'plus.circle', 'CirclePlus')
export const Clipboard = /* @__PURE__ */ createSfIcon(clipboard, 'clipboard', 'Clipboard')
export const ClipboardList = /* @__PURE__ */ createSfIcon(list_clipboard, 'list.clipboard', 'ClipboardList')
export const ClipboardPaste = /* @__PURE__ */ createSfIcon(doc_on_clipboard, 'doc.on.clipboard', 'ClipboardPaste')
export const Clock3 = /* @__PURE__ */ createSfIcon(clock, 'clock', 'Clock3')
export const Copy = /* @__PURE__ */ createSfIcon(doc_on_doc, 'doc.on.doc', 'Copy')
export const Cpu = /* @__PURE__ */ createSfIcon(cpu, 'cpu', 'Cpu')
export const Download = /* @__PURE__ */ createSfIcon(arrow_down_to_line, 'arrow.down.to.line', 'Download')
export const Ellipsis = /* @__PURE__ */ createSfIcon(ellipsis, 'ellipsis', 'Ellipsis')
export const Eraser = /* @__PURE__ */ createSfIcon(eraser, 'eraser', 'Eraser')
export const Eye = /* @__PURE__ */ createSfIcon(eye, 'eye', 'Eye')
export const EyeOff = /* @__PURE__ */ createSfIcon(eye_slash, 'eye.slash', 'EyeOff')
export const Filter = /* @__PURE__ */ createSfIcon(line_3_horizontal_decrease, 'line.3.horizontal.decrease', 'Filter')
export const FolderOpen = /* @__PURE__ */ createSfIcon(folder, 'folder', 'FolderOpen')
export const Gauge = /* @__PURE__ */ createSfIcon(speedometer, 'speedometer', 'Gauge')
export const Globe = /* @__PURE__ */ createSfIcon(globe, 'globe', 'Globe')
export const GripVertical = /* @__PURE__ */ createSfIcon(circle_grid_2x2_fill, 'circle.grid.2x2.fill', 'GripVertical')
export const HardDrive = /* @__PURE__ */ createSfIcon(internaldrive, 'internaldrive', 'HardDrive')
export const Home = /* @__PURE__ */ createSfIcon(house, 'house', 'Home')
export const Info = /* @__PURE__ */ createSfIcon(info_circle, 'info.circle', 'Info')
export const KeyRound = /* @__PURE__ */ createSfIcon(key, 'key', 'KeyRound')
export const List = /* @__PURE__ */ createSfIcon(list_bullet, 'list.bullet', 'List')
export const ListPlus = /* @__PURE__ */ createSfIcon(rectangle_badge_plus, 'rectangle.badge.plus', 'ListPlus')
export const LoaderCircle = /* @__PURE__ */ createSfIcon(progress_indicator, 'progress.indicator', 'LoaderCircle')
export const LockKeyhole = /* @__PURE__ */ createSfIcon(lock, 'lock', 'LockKeyhole')
export const Maximize2 = /* @__PURE__ */ createSfIcon(arrow_up_left_and_arrow_down_right, 'arrow.up.left.and.arrow.down.right', 'Maximize2')
export const Memorychip = /* @__PURE__ */ createSfIcon(memorychip, 'memorychip', 'Memorychip')
export const Minimize2 = /* @__PURE__ */ createSfIcon(arrow_down_right_and_arrow_up_left, 'arrow.down.right.and.arrow.up.left', 'Minimize2')
export const Minus = /* @__PURE__ */ createSfIcon(minus, 'minus', 'Minus')
export const Monitor = /* @__PURE__ */ createSfIcon(display, 'display', 'Monitor')
export const MonitorSmartphone = /* @__PURE__ */ createSfIcon(link, 'link', 'MonitorSmartphone')
export const Moon = /* @__PURE__ */ createSfIcon(moon, 'moon', 'Moon')
export const Paintbrush = /* @__PURE__ */ createSfIcon(paintbrush, 'paintbrush', 'Paintbrush')
export const PanelLeftClose = /* @__PURE__ */ createSfIcon(sidebar_left, 'sidebar.left', 'PanelLeftClose')
export const PanelLeftOpen = /* @__PURE__ */ createSfIcon(sidebar_left, 'sidebar.left', 'PanelLeftOpen')
export const PanelsTopLeft = /* @__PURE__ */ createSfIcon(rectangle_3_group, 'rectangle.3.group', 'PanelsTopLeft')
export const Pause = /* @__PURE__ */ createSfIcon(pause, 'pause', 'Pause')
export const Pin = /* @__PURE__ */ createSfIcon(pin, 'pin', 'Pin')
export const Play = /* @__PURE__ */ createSfIcon(play_fill, 'play.fill', 'Play')
export const PlayCircle = /* @__PURE__ */ createSfIcon(play_circle, 'play.circle', 'PlayCircle')
export const Plug = /* @__PURE__ */ createSfIcon(powerplug, 'powerplug', 'Plug')
export const Plus = /* @__PURE__ */ createSfIcon(plus, 'plus', 'Plus')
export const Power = /* @__PURE__ */ createSfIcon(power, 'power', 'Power')
export const Puzzle = /* @__PURE__ */ createSfIcon(puzzlepiece, 'puzzlepiece', 'Puzzle')
export const Radio = /* @__PURE__ */ createSfIcon(dot_radiowaves_left_and_right, 'dot.radiowaves.left.and.right', 'Radio')
export const RefreshCw = /* @__PURE__ */ createSfIcon(arrow_clockwise, 'arrow.clockwise', 'RefreshCw')
export const RotateCcw = /* @__PURE__ */ createSfIcon(arrow_counterclockwise, 'arrow.counterclockwise', 'RotateCcw')
export const RotateCw = /* @__PURE__ */ createSfIcon(arrow_clockwise, 'arrow.clockwise', 'RotateCw')
export const Save = /* @__PURE__ */ createSfIcon(square_and_arrow_down, 'square.and.arrow.down', 'Save')
export const Search = /* @__PURE__ */ createSfIcon(magnifyingglass, 'magnifyingglass', 'Search')
export const Send = /* @__PURE__ */ createSfIcon(paperplane, 'paperplane', 'Send')
export const Server = /* @__PURE__ */ createSfIcon(server_rack, 'server.rack', 'Server')
export const ServerOff = /* @__PURE__ */ createSfIcon(bolt_horizontal_circle, 'bolt.horizontal.circle', 'ServerOff')
export const Share2 = /* @__PURE__ */ createSfIcon(square_and_arrow_up, 'square.and.arrow.up', 'Share2')
export const SlidersHorizontal = /* @__PURE__ */ createSfIcon(slider_horizontal_3, 'slider.horizontal.3', 'SlidersHorizontal')
export const Smartphone = /* @__PURE__ */ createSfIcon(iphone, 'iphone', 'Smartphone')
export const Square = /* @__PURE__ */ createSfIcon(stop_fill, 'stop.fill', 'Square')
export const SquarePlus = /* @__PURE__ */ createSfIcon(plus_app, 'plus.app', 'SquarePlus')
export const Sun = /* @__PURE__ */ createSfIcon(sun_max, 'sun.max', 'Sun')
export const SystemTheme = /* @__PURE__ */ createSfIcon(circle_lefthalf_filled, 'circle.lefthalf.filled', 'SystemTheme')
export const Thermometer = /* @__PURE__ */ createSfIcon(thermometer, 'thermometer', 'Thermometer')
export const Trash2 = /* @__PURE__ */ createSfIcon(trash, 'trash', 'Trash2')
export const TrendingUp = /* @__PURE__ */ createSfIcon(chart_line_uptrend_xyaxis, 'chart.line.uptrend.xyaxis', 'TrendingUp')
export const Unplug = /* @__PURE__ */ createSfIcon(cable_connector_slash, 'cable.connector.slash', 'Unplug')
export const WifiOff = /* @__PURE__ */ createSfIcon(wifi_slash, 'wifi.slash', 'WifiOff')
export const X = /* @__PURE__ */ createSfIcon(xmark, 'xmark', 'X')
