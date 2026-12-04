import type { ReactElement } from 'react'

import { SFSymbol, type IconProps } from './SFSymbol'
import type { SfSymbolGlyph } from './glyphs/types'
import { archivebox } from './glyphs/archivebox'
import { arrow_clockwise } from './glyphs/arrow_clockwise'
import { arrow_counterclockwise } from './glyphs/arrow_counterclockwise'
import { arrow_down } from './glyphs/arrow_down'
import { arrow_down_right_and_arrow_up_left } from './glyphs/arrow_down_right_and_arrow_up_left'
import { arrow_down_to_line } from './glyphs/arrow_down_to_line'
import { arrow_left } from './glyphs/arrow_left'
import { arrow_right } from './glyphs/arrow_right'
import { arrow_up_left_and_arrow_down_right } from './glyphs/arrow_up_left_and_arrow_down_right'
import { bag } from './glyphs/bag'
import { bell } from './glyphs/bell'
import { bolt_horizontal_circle } from './glyphs/bolt_horizontal_circle'
import { book } from './glyphs/book'
import { building_2 } from './glyphs/building_2'
import { cable_connector_slash } from './glyphs/cable_connector_slash'
import { calendar } from './glyphs/calendar'
import { camera } from './glyphs/camera'
import { chart_bar } from './glyphs/chart_bar'
import { chart_line_uptrend_xyaxis } from './glyphs/chart_line_uptrend_xyaxis'
import { checkmark } from './glyphs/checkmark'
import { checkmark_circle } from './glyphs/checkmark_circle'
import { checkmark_shield } from './glyphs/checkmark_shield'
import { chevron_down } from './glyphs/chevron_down'
import { chevron_right } from './glyphs/chevron_right'
import { chevron_up } from './glyphs/chevron_up'
import { circle_grid_2x2_fill } from './glyphs/circle_grid_2x2_fill'
import { clipboard } from './glyphs/clipboard'
import { clock } from './glyphs/clock'
import { clock_arrow_circlepath } from './glyphs/clock_arrow_circlepath'
import { cpu } from './glyphs/cpu'
import { crown } from './glyphs/crown'
import { die_face_5 } from './glyphs/die_face_5'
import { display } from './glyphs/display'
import { doc_on_clipboard } from './glyphs/doc_on_clipboard'
import { doc_on_doc } from './glyphs/doc_on_doc'
import { doc_text } from './glyphs/doc_text'
import { dollarsign_circle } from './glyphs/dollarsign_circle'
import { dot_radiowaves_left_and_right } from './glyphs/dot_radiowaves_left_and_right'
import { ellipsis } from './glyphs/ellipsis'
import { eraser } from './glyphs/eraser'
import { exclamationmark_circle } from './glyphs/exclamationmark_circle'
import { exclamationmark_triangle } from './glyphs/exclamationmark_triangle'
import { eye } from './glyphs/eye'
import { eye_slash } from './glyphs/eye_slash'
import { flask } from './glyphs/flask'
import { folder } from './glyphs/folder'
import { gamecontroller_fill } from './glyphs/gamecontroller_fill'
import { gearshape } from './glyphs/gearshape'
import { gearshape_2 } from './glyphs/gearshape_2'
import { gift } from './glyphs/gift'
import { globe } from './glyphs/globe'
import { graduationcap } from './glyphs/graduationcap'
import { hammer } from './glyphs/hammer'
import { house } from './glyphs/house'
import { info_circle } from './glyphs/info_circle'
import { internaldrive } from './glyphs/internaldrive'
import { iphone } from './glyphs/iphone'
import { key } from './glyphs/key'
import { line_3_horizontal_decrease } from './glyphs/line_3_horizontal_decrease'
import { link } from './glyphs/link'
import { list_bullet } from './glyphs/list_bullet'
import { list_clipboard } from './glyphs/list_clipboard'
import { lock } from './glyphs/lock'
import { magnifyingglass } from './glyphs/magnifyingglass'
import { memorychip } from './glyphs/memorychip'
import { minus } from './glyphs/minus'
import { minus_circle } from './glyphs/minus_circle'
import { moon } from './glyphs/moon'
import { paintbrush } from './glyphs/paintbrush'
import { paperplane } from './glyphs/paperplane'
import { pause } from './glyphs/pause'
import { person_2 } from './glyphs/person_2'
import { person_crop_circle_badge_questionmark } from './glyphs/person_crop_circle_badge_questionmark'
import { pin } from './glyphs/pin'
import { play_circle } from './glyphs/play_circle'
import { play_fill } from './glyphs/play_fill'
import { plus } from './glyphs/plus'
import { plus_app } from './glyphs/plus_app'
import { plus_circle } from './glyphs/plus_circle'
import { power } from './glyphs/power'
import { powerplug } from './glyphs/powerplug'
import { progress_indicator } from './glyphs/progress_indicator'
import { puzzlepiece } from './glyphs/puzzlepiece'
import { rectangle_3_group } from './glyphs/rectangle_3_group'
import { rectangle_badge_plus } from './glyphs/rectangle_badge_plus'
import { server_rack } from './glyphs/server_rack'
import { shippingbox } from './glyphs/shippingbox'
import { sidebar_left } from './glyphs/sidebar_left'
import { slider_horizontal_3 } from './glyphs/slider_horizontal_3'
import { sparkles } from './glyphs/sparkles'
import { speedometer } from './glyphs/speedometer'
import { square_and_arrow_down } from './glyphs/square_and_arrow_down'
import { square_and_arrow_up } from './glyphs/square_and_arrow_up'
import { square_grid_2x2 } from './glyphs/square_grid_2x2'
import { star } from './glyphs/star'
import { star_fill } from './glyphs/star_fill'
import { stop_fill } from './glyphs/stop_fill'
import { sun_max } from './glyphs/sun_max'
import { target } from './glyphs/target'
import { thermometer } from './glyphs/thermometer'
import { trash } from './glyphs/trash'
import { wifi_slash } from './glyphs/wifi_slash'
import { xmark } from './glyphs/xmark'

export { SFSymbol, type IconProps, type SFSymbolProps } from './SFSymbol'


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

function createIcon(glyph: SfSymbolGlyph, symbolName: string, displayName: string): IconComponent {
  function Icon(props: IconProps) {
    return <SFSymbol glyph={glyph} symbolName={symbolName} {...props} />
  }

  Icon.displayName = displayName
  return Icon
}

export const Activity = /* @__PURE__ */ createIcon(clock_arrow_circlepath, 'clock.arrow.circlepath', 'Activity')
export const AlertCircle = /* @__PURE__ */ createIcon(exclamationmark_circle, 'exclamationmark.circle', 'AlertCircle')
export const AlertTriangle = /* @__PURE__ */ createIcon(exclamationmark_triangle, 'exclamationmark.triangle', 'AlertTriangle')
export const ArrowDown = /* @__PURE__ */ createIcon(arrow_down, 'arrow.down', 'ArrowDown')
export const ArrowLeft = /* @__PURE__ */ createIcon(arrow_left, 'arrow.left', 'ArrowLeft')
export const ArrowRight = /* @__PURE__ */ createIcon(arrow_right, 'arrow.right', 'ArrowRight')
export const BarChart3 = /* @__PURE__ */ createIcon(chart_bar, 'chart.bar', 'BarChart3')
export const Bell = /* @__PURE__ */ createIcon(bell, 'bell', 'Bell')
export const Bot = /* @__PURE__ */ createIcon(gearshape_2, 'gearshape.2', 'Bot')
export const Building2 = /* @__PURE__ */ createIcon(building_2, 'building.2', 'Building2')
export const Cable = /* @__PURE__ */ createIcon(link, 'link', 'Cable')
export const CalendarDays = /* @__PURE__ */ createIcon(calendar, 'calendar', 'CalendarDays')
export const Camera = /* @__PURE__ */ createIcon(camera, 'camera', 'Camera')
export const Check = /* @__PURE__ */ createIcon(checkmark, 'checkmark', 'Check')
export const CheckCircle2 = /* @__PURE__ */ createIcon(checkmark_circle, 'checkmark.circle', 'CheckCircle2')
export const ChevronDown = /* @__PURE__ */ createIcon(chevron_down, 'chevron.down', 'ChevronDown')
export const ChevronRight = /* @__PURE__ */ createIcon(chevron_right, 'chevron.right', 'ChevronRight')
export const ChevronUp = /* @__PURE__ */ createIcon(chevron_up, 'chevron.up', 'ChevronUp')
export const CircleDollarSign = /* @__PURE__ */ createIcon(dollarsign_circle, 'dollarsign.circle', 'CircleDollarSign')
export const CircleMinus = /* @__PURE__ */ createIcon(minus_circle, 'minus.circle', 'CircleMinus')
export const CirclePlus = /* @__PURE__ */ createIcon(plus_circle, 'plus.circle', 'CirclePlus')
export const Clipboard = /* @__PURE__ */ createIcon(clipboard, 'clipboard', 'Clipboard')
export const ClipboardList = /* @__PURE__ */ createIcon(list_clipboard, 'list.clipboard', 'ClipboardList')
export const ClipboardPaste = /* @__PURE__ */ createIcon(doc_on_clipboard, 'doc.on.clipboard', 'ClipboardPaste')
export const Clock3 = /* @__PURE__ */ createIcon(clock, 'clock', 'Clock3')
export const Compass = /* @__PURE__ */ createIcon(book, 'book', 'Compass')
export const Copy = /* @__PURE__ */ createIcon(doc_on_doc, 'doc.on.doc', 'Copy')
export const Cpu = /* @__PURE__ */ createIcon(cpu, 'cpu', 'Cpu')
export const Crown = /* @__PURE__ */ createIcon(crown, 'crown', 'Crown')
export const Memorychip = /* @__PURE__ */ createIcon(memorychip, 'memorychip', 'Memorychip')
export const Dices = /* @__PURE__ */ createIcon(die_face_5, 'die.face.5', 'Dices')
export const Download = /* @__PURE__ */ createIcon(arrow_down_to_line, 'arrow.down.to.line', 'Download')
export const Ellipsis = /* @__PURE__ */ createIcon(ellipsis, 'ellipsis', 'Ellipsis')
export const Eraser = /* @__PURE__ */ createIcon(eraser, 'eraser', 'Eraser')
export const Eye = /* @__PURE__ */ createIcon(eye, 'eye', 'Eye')
export const EyeOff = /* @__PURE__ */ createIcon(eye_slash, 'eye.slash', 'EyeOff')
export const FileText = /* @__PURE__ */ createIcon(doc_text, 'doc.text', 'FileText')
export const Filter = /* @__PURE__ */ createIcon(line_3_horizontal_decrease, 'line.3.horizontal.decrease', 'Filter')
export const FlaskConical = /* @__PURE__ */ createIcon(flask, 'flask', 'FlaskConical')
export const FolderOpen = /* @__PURE__ */ createIcon(folder, 'folder', 'FolderOpen')
export const Gauge = /* @__PURE__ */ createIcon(speedometer, 'speedometer', 'Gauge')
export const Gift = /* @__PURE__ */ createIcon(gift, 'gift', 'Gift')
export const Globe = /* @__PURE__ */ createIcon(globe, 'globe', 'Globe')
export const GraduationCap = /* @__PURE__ */ createIcon(graduationcap, 'graduationcap', 'GraduationCap')
export const GripVertical = /* @__PURE__ */ createIcon(circle_grid_2x2_fill, 'circle.grid.2x2.fill', 'GripVertical')
export const HardDrive = /* @__PURE__ */ createIcon(internaldrive, 'internaldrive', 'HardDrive')
export const Home = /* @__PURE__ */ createIcon(house, 'house', 'Home')
export const Info = /* @__PURE__ */ createIcon(info_circle, 'info.circle', 'Info')
export const KeyRound = /* @__PURE__ */ createIcon(key, 'key', 'KeyRound')
export const LayoutGrid = /* @__PURE__ */ createIcon(square_grid_2x2, 'square.grid.2x2', 'LayoutGrid')
export const List = /* @__PURE__ */ createIcon(list_bullet, 'list.bullet', 'List')
export const ListPlus = /* @__PURE__ */ createIcon(rectangle_badge_plus, 'rectangle.badge.plus', 'ListPlus')
export const LoaderCircle = /* @__PURE__ */ createIcon(progress_indicator, 'progress.indicator', 'LoaderCircle')
export const LockKeyhole = /* @__PURE__ */ createIcon(lock, 'lock', 'LockKeyhole')
export const Maximize2 = /* @__PURE__ */ createIcon(arrow_up_left_and_arrow_down_right, 'arrow.up.left.and.arrow.down.right', 'Maximize2')
export const Minimize2 = /* @__PURE__ */ createIcon(arrow_down_right_and_arrow_up_left, 'arrow.down.right.and.arrow.up.left', 'Minimize2')
export const Minus = /* @__PURE__ */ createIcon(minus, 'minus', 'Minus')
export const Monitor = /* @__PURE__ */ createIcon(display, 'display', 'Monitor')
export const MonitorSmartphone = /* @__PURE__ */ createIcon(link, 'link', 'MonitorSmartphone')
export const Moon = /* @__PURE__ */ createIcon(moon, 'moon', 'Moon')
export const Package = /* @__PURE__ */ createIcon(shippingbox, 'shippingbox', 'Package')
export const PackageOpen = /* @__PURE__ */ createIcon(archivebox, 'archivebox', 'PackageOpen')
export const Paintbrush = /* @__PURE__ */ createIcon(paintbrush, 'paintbrush', 'Paintbrush')
export const PanelLeftClose = /* @__PURE__ */ createIcon(sidebar_left, 'sidebar.left', 'PanelLeftClose')
export const PanelLeftOpen = /* @__PURE__ */ createIcon(sidebar_left, 'sidebar.left', 'PanelLeftOpen')
export const PanelsTopLeft = /* @__PURE__ */ createIcon(rectangle_3_group, 'rectangle.3.group', 'PanelsTopLeft')
export const Pause = /* @__PURE__ */ createIcon(pause, 'pause', 'Pause')
export const Pin = /* @__PURE__ */ createIcon(pin, 'pin', 'Pin')
export const Play = /* @__PURE__ */ createIcon(play_fill, 'play.fill', 'Play')
export const PlayCircle = /* @__PURE__ */ createIcon(play_circle, 'play.circle', 'PlayCircle')
export const Plug = /* @__PURE__ */ createIcon(powerplug, 'powerplug', 'Plug')
export const Plus = /* @__PURE__ */ createIcon(plus, 'plus', 'Plus')
export const Power = /* @__PURE__ */ createIcon(power, 'power', 'Power')
export const Puzzle = /* @__PURE__ */ createIcon(puzzlepiece, 'puzzlepiece', 'Puzzle')
export const Radio = /* @__PURE__ */ createIcon(dot_radiowaves_left_and_right, 'dot.radiowaves.left.and.right', 'Radio')
export const RefreshCw = /* @__PURE__ */ createIcon(arrow_clockwise, 'arrow.clockwise', 'RefreshCw')
export const RotateCcw = /* @__PURE__ */ createIcon(arrow_counterclockwise, 'arrow.counterclockwise', 'RotateCcw')
export const RotateCw = /* @__PURE__ */ createIcon(arrow_clockwise, 'arrow.clockwise', 'RotateCw')
export const Save = /* @__PURE__ */ createIcon(square_and_arrow_down, 'square.and.arrow.down', 'Save')
export const Search = /* @__PURE__ */ createIcon(magnifyingglass, 'magnifyingglass', 'Search')
export const Send = /* @__PURE__ */ createIcon(paperplane, 'paperplane', 'Send')
export const Server = /* @__PURE__ */ createIcon(server_rack, 'server.rack', 'Server')
export const ServerOff = /* @__PURE__ */ createIcon(bolt_horizontal_circle, 'bolt.horizontal.circle', 'ServerOff')
export const Settings2 = /* @__PURE__ */ createIcon(gearshape, 'gearshape', 'Settings2')
export const Share2 = /* @__PURE__ */ createIcon(square_and_arrow_up, 'square.and.arrow.up', 'Share2')
export const ShieldCheck = /* @__PURE__ */ createIcon(checkmark_shield, 'checkmark.shield', 'ShieldCheck')
export const ShoppingBag = /* @__PURE__ */ createIcon(bag, 'bag', 'ShoppingBag')
export const SlidersHorizontal = /* @__PURE__ */ createIcon(slider_horizontal_3, 'slider.horizontal.3', 'SlidersHorizontal')
export const Smartphone = /* @__PURE__ */ createIcon(iphone, 'iphone', 'Smartphone')
export const Sparkles = /* @__PURE__ */ createIcon(sparkles, 'sparkles', 'Sparkles')
export const Square = /* @__PURE__ */ createIcon(stop_fill, 'stop.fill', 'Square')
export const SquarePlus = /* @__PURE__ */ createIcon(plus_app, 'plus.app', 'SquarePlus')
export const Star = /* @__PURE__ */ createIcon(star, 'star', 'Star')
export const StarFilled = /* @__PURE__ */ createIcon(star_fill, 'star.fill', 'StarFilled')
export const Sun = /* @__PURE__ */ createIcon(sun_max, 'sun.max', 'Sun')
export const Swords = /* @__PURE__ */ createIcon(gamecontroller_fill, 'gamecontroller.fill', 'Swords')
export const Target = /* @__PURE__ */ createIcon(target, 'target', 'Target')
export const Thermometer = /* @__PURE__ */ createIcon(thermometer, 'thermometer', 'Thermometer')
export const Trash2 = /* @__PURE__ */ createIcon(trash, 'trash', 'Trash2')
export const TrendingUp = /* @__PURE__ */ createIcon(chart_line_uptrend_xyaxis, 'chart.line.uptrend.xyaxis', 'TrendingUp')
export const Unplug = /* @__PURE__ */ createIcon(cable_connector_slash, 'cable.connector.slash', 'Unplug')
export const UserRoundSearch = /* @__PURE__ */ createIcon(person_crop_circle_badge_questionmark, 'person.crop.circle.badge.questionmark', 'UserRoundSearch')
export const Users = /* @__PURE__ */ createIcon(person_2, 'person.2', 'Users')
export const WifiOff = /* @__PURE__ */ createIcon(wifi_slash, 'wifi.slash', 'WifiOff')
export const Wrench = /* @__PURE__ */ createIcon(hammer, 'hammer', 'Wrench')
export const X = /* @__PURE__ */ createIcon(xmark, 'xmark', 'X')
