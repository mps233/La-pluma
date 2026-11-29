import type { ReactElement } from 'react'

import { SFSymbol, type IconProps } from './SFSymbol'
import type { SfSymbolName } from './sfSymbolData'

export { SFSymbol, type IconProps, type SFSymbolProps } from './SFSymbol'
export type { SfSymbolName } from './sfSymbolData'

/**
 * The client's icon set, drawn from SF Symbols.
 *
 * Each export keeps the name it had in the previous stroke icon set so call
 * sites read the same way, and draws the catalog symbol that carries the same
 * meaning. Every icon takes the same props as `SFSymbol`.
 */
export interface IconComponent {
  (props: IconProps): ReactElement
  displayName?: string
}

function createIcon(name: SfSymbolName, displayName: string): IconComponent {
  function Icon(props: IconProps) {
    return <SFSymbol name={name} {...props} />
  }

  Icon.displayName = displayName
  return Icon
}

export const Activity = /* @__PURE__ */ createIcon('clock.arrow.circlepath', 'Activity')
export const AlertCircle = /* @__PURE__ */ createIcon('exclamationmark.circle', 'AlertCircle')
export const AlertTriangle = /* @__PURE__ */ createIcon('exclamationmark.triangle', 'AlertTriangle')
export const ArrowDown = /* @__PURE__ */ createIcon('arrow.down', 'ArrowDown')
export const ArrowLeft = /* @__PURE__ */ createIcon('arrow.left', 'ArrowLeft')
export const ArrowRight = /* @__PURE__ */ createIcon('arrow.right', 'ArrowRight')
export const BarChart3 = /* @__PURE__ */ createIcon('chart.bar', 'BarChart3')
export const Bell = /* @__PURE__ */ createIcon('bell', 'Bell')
export const Bot = /* @__PURE__ */ createIcon('gearshape.2', 'Bot')
export const Building2 = /* @__PURE__ */ createIcon('building.2', 'Building2')
export const Cable = /* @__PURE__ */ createIcon('link', 'Cable')
export const CalendarDays = /* @__PURE__ */ createIcon('calendar', 'CalendarDays')
export const Camera = /* @__PURE__ */ createIcon('camera', 'Camera')
export const Check = /* @__PURE__ */ createIcon('checkmark', 'Check')
export const CheckCircle2 = /* @__PURE__ */ createIcon('checkmark.circle', 'CheckCircle2')
export const ChevronDown = /* @__PURE__ */ createIcon('chevron.down', 'ChevronDown')
export const ChevronRight = /* @__PURE__ */ createIcon('chevron.right', 'ChevronRight')
export const ChevronUp = /* @__PURE__ */ createIcon('chevron.up', 'ChevronUp')
export const CircleDollarSign = /* @__PURE__ */ createIcon('dollarsign.circle', 'CircleDollarSign')
export const CircleMinus = /* @__PURE__ */ createIcon('minus.circle', 'CircleMinus')
export const CirclePlus = /* @__PURE__ */ createIcon('plus.circle', 'CirclePlus')
export const Clipboard = /* @__PURE__ */ createIcon('clipboard', 'Clipboard')
export const ClipboardList = /* @__PURE__ */ createIcon('list.clipboard', 'ClipboardList')
export const ClipboardPaste = /* @__PURE__ */ createIcon('doc.on.clipboard', 'ClipboardPaste')
export const Clock3 = /* @__PURE__ */ createIcon('clock', 'Clock3')
export const Compass = /* @__PURE__ */ createIcon('book', 'Compass')
export const Copy = /* @__PURE__ */ createIcon('doc.on.doc', 'Copy')
export const Cpu = /* @__PURE__ */ createIcon('cpu', 'Cpu')
export const Crown = /* @__PURE__ */ createIcon('crown', 'Crown')
export const Memorychip = /* @__PURE__ */ createIcon('memorychip', 'Memorychip')
export const Dices = /* @__PURE__ */ createIcon('die.face.5', 'Dices')
export const Download = /* @__PURE__ */ createIcon('arrow.down.to.line', 'Download')
export const Ellipsis = /* @__PURE__ */ createIcon('ellipsis', 'Ellipsis')
export const Eraser = /* @__PURE__ */ createIcon('eraser', 'Eraser')
export const Eye = /* @__PURE__ */ createIcon('eye', 'Eye')
export const EyeOff = /* @__PURE__ */ createIcon('eye.slash', 'EyeOff')
export const FileText = /* @__PURE__ */ createIcon('doc.text', 'FileText')
export const Filter = /* @__PURE__ */ createIcon('line.3.horizontal.decrease', 'Filter')
export const FlaskConical = /* @__PURE__ */ createIcon('flask', 'FlaskConical')
export const FolderOpen = /* @__PURE__ */ createIcon('folder', 'FolderOpen')
export const Gauge = /* @__PURE__ */ createIcon('speedometer', 'Gauge')
export const Gift = /* @__PURE__ */ createIcon('gift', 'Gift')
export const GraduationCap = /* @__PURE__ */ createIcon('graduationcap', 'GraduationCap')
export const GripVertical = /* @__PURE__ */ createIcon('circle.grid.2x2.fill', 'GripVertical')
export const HardDrive = /* @__PURE__ */ createIcon('internaldrive', 'HardDrive')
export const Home = /* @__PURE__ */ createIcon('house', 'Home')
export const Info = /* @__PURE__ */ createIcon('info.circle', 'Info')
export const KeyRound = /* @__PURE__ */ createIcon('key', 'KeyRound')
export const LayoutGrid = /* @__PURE__ */ createIcon('square.grid.2x2', 'LayoutGrid')
export const List = /* @__PURE__ */ createIcon('list.bullet', 'List')
export const ListPlus = /* @__PURE__ */ createIcon('rectangle.badge.plus', 'ListPlus')
export const LoaderCircle = /* @__PURE__ */ createIcon('progress.indicator', 'LoaderCircle')
export const LockKeyhole = /* @__PURE__ */ createIcon('lock', 'LockKeyhole')
export const Maximize2 = /* @__PURE__ */ createIcon('arrow.up.left.and.arrow.down.right', 'Maximize2')
export const Minimize2 = /* @__PURE__ */ createIcon('arrow.down.right.and.arrow.up.left', 'Minimize2')
export const Minus = /* @__PURE__ */ createIcon('minus', 'Minus')
export const Monitor = /* @__PURE__ */ createIcon('display', 'Monitor')
export const MonitorSmartphone = /* @__PURE__ */ createIcon('link', 'MonitorSmartphone')
export const Moon = /* @__PURE__ */ createIcon('moon', 'Moon')
export const Package = /* @__PURE__ */ createIcon('shippingbox', 'Package')
export const PackageOpen = /* @__PURE__ */ createIcon('archivebox', 'PackageOpen')
export const Paintbrush = /* @__PURE__ */ createIcon('paintbrush', 'Paintbrush')
export const PanelLeftClose = /* @__PURE__ */ createIcon('sidebar.left', 'PanelLeftClose')
export const PanelLeftOpen = /* @__PURE__ */ createIcon('sidebar.left', 'PanelLeftOpen')
export const PanelsTopLeft = /* @__PURE__ */ createIcon('rectangle.3.group', 'PanelsTopLeft')
export const Pause = /* @__PURE__ */ createIcon('pause', 'Pause')
export const Pin = /* @__PURE__ */ createIcon('pin', 'Pin')
export const Play = /* @__PURE__ */ createIcon('play.fill', 'Play')
export const PlayCircle = /* @__PURE__ */ createIcon('play.circle', 'PlayCircle')
export const Plug = /* @__PURE__ */ createIcon('powerplug', 'Plug')
export const Plus = /* @__PURE__ */ createIcon('plus', 'Plus')
export const Power = /* @__PURE__ */ createIcon('power', 'Power')
export const Puzzle = /* @__PURE__ */ createIcon('puzzlepiece', 'Puzzle')
export const Radio = /* @__PURE__ */ createIcon('dot.radiowaves.left.and.right', 'Radio')
export const RefreshCw = /* @__PURE__ */ createIcon('arrow.clockwise', 'RefreshCw')
export const RotateCcw = /* @__PURE__ */ createIcon('arrow.counterclockwise', 'RotateCcw')
export const RotateCw = /* @__PURE__ */ createIcon('arrow.clockwise', 'RotateCw')
export const Save = /* @__PURE__ */ createIcon('square.and.arrow.down', 'Save')
export const Search = /* @__PURE__ */ createIcon('magnifyingglass', 'Search')
export const Send = /* @__PURE__ */ createIcon('paperplane', 'Send')
export const Server = /* @__PURE__ */ createIcon('server.rack', 'Server')
export const ServerOff = /* @__PURE__ */ createIcon('bolt.horizontal.circle', 'ServerOff')
export const Settings2 = /* @__PURE__ */ createIcon('gearshape', 'Settings2')
export const Share2 = /* @__PURE__ */ createIcon('square.and.arrow.up', 'Share2')
export const ShieldCheck = /* @__PURE__ */ createIcon('checkmark.shield', 'ShieldCheck')
export const ShoppingBag = /* @__PURE__ */ createIcon('bag', 'ShoppingBag')
export const SlidersHorizontal = /* @__PURE__ */ createIcon('slider.horizontal.3', 'SlidersHorizontal')
export const Smartphone = /* @__PURE__ */ createIcon('iphone', 'Smartphone')
export const Sparkles = /* @__PURE__ */ createIcon('sparkles', 'Sparkles')
export const Square = /* @__PURE__ */ createIcon('stop.fill', 'Square')
export const SquarePlus = /* @__PURE__ */ createIcon('plus.app', 'SquarePlus')
export const Star = /* @__PURE__ */ createIcon('star', 'Star')
export const StarFilled = /* @__PURE__ */ createIcon('star.fill', 'StarFilled')
export const Sun = /* @__PURE__ */ createIcon('sun.max', 'Sun')
export const Swords = /* @__PURE__ */ createIcon('gamecontroller.fill', 'Swords')
export const Target = /* @__PURE__ */ createIcon('target', 'Target')
export const Thermometer = /* @__PURE__ */ createIcon('thermometer', 'Thermometer')
export const Trash2 = /* @__PURE__ */ createIcon('trash', 'Trash2')
export const TrendingUp = /* @__PURE__ */ createIcon('chart.line.uptrend.xyaxis', 'TrendingUp')
export const Unplug = /* @__PURE__ */ createIcon('cable.connector.slash', 'Unplug')
export const UserRoundSearch = /* @__PURE__ */ createIcon('person.crop.circle.badge.questionmark', 'UserRoundSearch')
export const Users = /* @__PURE__ */ createIcon('person.2', 'Users')
export const WifiOff = /* @__PURE__ */ createIcon('wifi.slash', 'WifiOff')
export const Wrench = /* @__PURE__ */ createIcon('hammer', 'Wrench')
export const X = /* @__PURE__ */ createIcon('xmark', 'X')
