"use client";

/* eslint-disable react-refresh/only-export-components -- islandcn exports its glyph map and glyph helper beside the glyph components. */

import type { CSSProperties, ReactNode } from "react";

import { SFSymbol } from "@/icons";
import type { SfSymbolGlyph } from "@/icons/glyphs/types";
import { airplane } from '@/icons/glyphs/airplane'
import { alarm } from '@/icons/glyphs/alarm'
import { arrow_down_to_line } from '@/icons/glyphs/arrow_down_to_line'
import { arrow_triangle_pull } from '@/icons/glyphs/arrow_triangle_pull'
import { arrow_up } from '@/icons/glyphs/arrow_up'
import { arrow_up_circle } from '@/icons/glyphs/arrow_up_circle'
import { backward_end_fill } from '@/icons/glyphs/backward_end_fill'
import { backward_fill } from '@/icons/glyphs/backward_fill'
import { battery_100percent_bolt } from '@/icons/glyphs/battery_100percent_bolt'
import { bell } from '@/icons/glyphs/bell'
import { bicycle } from '@/icons/glyphs/bicycle'
import { bolt_fill } from '@/icons/glyphs/bolt_fill'
import { car_fill } from '@/icons/glyphs/car_fill'
import { checkmark } from '@/icons/glyphs/checkmark'
import { checkmark_circle } from '@/icons/glyphs/checkmark_circle'
import { chevron_left_forwardslash_chevron_right } from '@/icons/glyphs/chevron_left_forwardslash_chevron_right'
import { cup_and_saucer_fill } from '@/icons/glyphs/cup_and_saucer_fill'
import { desktopcomputer } from '@/icons/glyphs/desktopcomputer'
import { doc_badge_plus } from '@/icons/glyphs/doc_badge_plus'
import { exclamationmark_triangle } from '@/icons/glyphs/exclamationmark_triangle'
import { fork_knife } from '@/icons/glyphs/fork_knife'
import { forward_end_fill } from '@/icons/glyphs/forward_end_fill'
import { forward_fill } from '@/icons/glyphs/forward_fill'
import { globe } from '@/icons/glyphs/globe'
import { hammer } from '@/icons/glyphs/hammer'
import { headphones } from '@/icons/glyphs/headphones'
import { heart_fill } from '@/icons/glyphs/heart_fill'
import { house } from '@/icons/glyphs/house'
import { ipad } from '@/icons/glyphs/ipad'
import { iphone } from '@/icons/glyphs/iphone'
import { laptopcomputer } from '@/icons/glyphs/laptopcomputer'
import { location_fill } from '@/icons/glyphs/location_fill'
import { magnifyingglass } from '@/icons/glyphs/magnifyingglass'
import { message_fill } from '@/icons/glyphs/message_fill'
import { mic_fill } from '@/icons/glyphs/mic_fill'
import { music_note } from '@/icons/glyphs/music_note'
import { pause_fill } from '@/icons/glyphs/pause_fill'
import { pencil } from '@/icons/glyphs/pencil'
import { phone_down_fill } from '@/icons/glyphs/phone_down_fill'
import { phone_fill } from '@/icons/glyphs/phone_fill'
import { play_fill } from '@/icons/glyphs/play_fill'
import { record_circle } from '@/icons/glyphs/record_circle'
import { record_circle_fill } from '@/icons/glyphs/record_circle_fill'
import { shippingbox } from '@/icons/glyphs/shippingbox'
import { shippingbox_fill } from '@/icons/glyphs/shippingbox_fill'
import { sparkles } from '@/icons/glyphs/sparkles'
import { speaker_wave_3_fill } from '@/icons/glyphs/speaker_wave_3_fill'
import { star_fill } from '@/icons/glyphs/star_fill'
import { stop_fill } from '@/icons/glyphs/stop_fill'
import { timer } from '@/icons/glyphs/timer'
import { video_fill } from '@/icons/glyphs/video_fill'
import { xmark } from '@/icons/glyphs/xmark'

/**
 * islandcn's glyphs are SF Symbols.
 *
 * The island draws the same iconography the system does, so every glyph names a
 * catalog symbol and lets the shared em frame do the optical sizing: a play
 * triangle and a pause pair read at one weight without hand-tuned geometry.
 */

/** Props every islandcn glyph takes. */
export interface GlyphDrawingProps {
  /** The glyph's square box in pt. Defaults to 22, the compact glyph. */
  size?: number;
  /** Ink colour. Defaults to `currentColor`, so a button's icon colour carries through. */
  color?: string;
  /** Extra style on the svg. Defaults to none. */
  style?: CSSProperties;
}

/** A glyph component, marked so `Glyph` draws it at its own size rather than scaling it like a foreign icon set. */
export type IslandGlyph = ((props: GlyphDrawingProps) => ReactNode) & {
  readonly islandGlyph: true;
  readonly displayName: string;
};

/**
 * The catalog's em frame leaves breathing room around the ink. Island glyphs draw
 * a little larger than their box so that ink fills the pill the way the system's
 * own island icons do; the negative margin keeps the box itself unchanged.
 */
const inkScale = 1.18;

/** Turns one SF Symbol into an islandcn glyph. */
const glyph = (name: string, symbol: SfSymbolGlyph, symbolName: string): IslandGlyph => {
  const Drawn = ({ size = 22, color = "currentColor", style }: GlyphDrawingProps) => (
    <SFSymbol
      glyph={symbol}
      symbolName={symbolName}
      size={Math.round(size * inkScale * 100) / 100}
      style={{
        display: "block",
        flex: "none",
        color,
        margin: (-size * (inkScale - 1)) / 2,
        ...style,
      }}
    />
  );

  return Object.assign(Drawn, { islandGlyph: true as const, displayName: name });
};

/** 计时器：一个秒表。 */
export const TimerGlyph = glyph("TimerGlyph", timer, "timer");

/** 播放。 */
export const PlayGlyph = glyph("PlayGlyph", play_fill, "play.fill");

/** 暂停。 */
export const PauseGlyph = glyph("PauseGlyph", pause_fill, "pause.fill");

/** 停止。 */
export const StopGlyph = glyph("StopGlyph", stop_fill, "stop.fill");

/** 关闭。 */
export const CloseGlyph = glyph("CloseGlyph", xmark, "xmark");

/** 下一首。 */
export const NextTrackGlyph = glyph("NextTrackGlyph", forward_end_fill, "forward.end.fill");

/** 上一首。 */
export const PreviousTrackGlyph = glyph("PreviousTrackGlyph", backward_end_fill, "backward.end.fill");

/** 快进。 */
export const ForwardGlyph = glyph("ForwardGlyph", forward_fill, "forward.fill");

/** 快退。 */
export const BackwardGlyph = glyph("BackwardGlyph", backward_fill, "backward.fill");

/** 音乐。 */
export const MusicGlyph = glyph("MusicGlyph", music_note, "music.note");

/** 播放器的暂停。 */
export const PlayerPauseGlyph = glyph("PlayerPauseGlyph", pause_fill, "pause.fill");

/** 播放器的播放。 */
export const PlayerPlayGlyph = glyph("PlayerPlayGlyph", play_fill, "play.fill");

/** 播放器的快进。 */
export const PlayerForwardGlyph = glyph("PlayerForwardGlyph", forward_fill, "forward.fill");

/** 播放器的快退。 */
export const PlayerBackGlyph = glyph("PlayerBackGlyph", backward_fill, "backward.fill");

/** 声音输出。 */
export const AudioOutputGlyph = glyph("AudioOutputGlyph", speaker_wave_3_fill, "speaker.wave.3.fill");

/** 通话中。 */
export const PhoneGlyph = glyph("PhoneGlyph", phone_fill, "phone.fill");

/** 挂断或拒接。 */
export const HangUpGlyph = glyph("HangUpGlyph", phone_down_fill, "phone.down.fill");

/** 完成。 */
export const CheckGlyph = glyph("CheckGlyph", checkmark, "checkmark");

/** 完成并确认。 */
export const CheckCircleGlyph = glyph("CheckCircleGlyph", checkmark_circle, "checkmark.circle");

/** 警告。 */
export const WarningGlyph = glyph("WarningGlyph", exclamationmark_triangle, "exclamationmark.triangle");

/** 通知。 */
export const BellGlyph = glyph("BellGlyph", bell, "bell");

/** 消息。 */
export const MessageGlyph = glyph("MessageGlyph", message_fill, "message.fill");

/** 上传。 */
export const UploadGlyph = glyph("UploadGlyph", arrow_up_circle, "arrow.up.circle");

/** 向上。 */
export const ArrowUpGlyph = glyph("ArrowUpGlyph", arrow_up, "arrow.up");

/** 新建文档。 */
export const DocumentPlusGlyph = glyph("DocumentPlusGlyph", doc_badge_plus, "doc.badge.plus");

/** 包裹。 */
export const PackageGlyph = glyph("PackageGlyph", shippingbox, "shippingbox");

/** 下载。 */
export const DownloadGlyph = glyph("DownloadGlyph", arrow_down_to_line, "arrow.down.to.line");

/** 终端。 */
export const TerminalGlyph = glyph("TerminalGlyph", chevron_left_forwardslash_chevron_right, "chevron.left.forwardslash.chevron.right");

/** 编辑。 */
export const PencilGlyph = glyph("PencilGlyph", pencil, "pencil");

/** 搜索。 */
export const SearchGlyph = glyph("SearchGlyph", magnifyingglass, "magnifyingglass");

/** 网络。 */
export const GlobeGlyph = glyph("GlobeGlyph", globe, "globe");

/** 工具。 */
export const WrenchGlyph = glyph("WrenchGlyph", hammer, "hammer");

/** 合并请求。 */
export const GitMergeRequestGlyph = glyph("GitMergeRequestGlyph", arrow_triangle_pull, "arrow.triangle.pull");

/** 智能生成。 */
export const SparkleGlyph = glyph("SparkleGlyph", sparkles, "sparkles");

/** 麦克风。 */
export const MicrophoneGlyph = glyph("MicrophoneGlyph", mic_fill, "mic.fill");

/** 录屏。 */
export const ScreenRecordGlyph = glyph("ScreenRecordGlyph", record_circle, "record.circle");

/** 视频。 */
export const VideoGlyph = glyph("VideoGlyph", video_fill, "video.fill");

/** 录制中。 */
export const RecordGlyph = glyph("RecordGlyph", record_circle_fill, "record.circle.fill");

/** 耳机。 */
export const HeadphonesGlyph = glyph("HeadphonesGlyph", headphones, "headphones");

/** 驾车。 */
export const CarGlyph = glyph("CarGlyph", car_fill, "car.fill");

/** 位置。 */
export const PinGlyph = glyph("PinGlyph", location_fill, "location.fill");

/** 到家。 */
export const HouseGlyph = glyph("HouseGlyph", house, "house");

/** 取件。 */
export const ParcelGlyph = glyph("ParcelGlyph", shippingbox_fill, "shippingbox.fill");

/** 骑行。 */
export const BicycleGlyph = glyph("BicycleGlyph", bicycle, "bicycle");

/** 航班。 */
export const AirplaneGlyph = glyph("AirplaneGlyph", airplane, "airplane");

/** 咖啡。 */
export const CoffeeGlyph = glyph("CoffeeGlyph", cup_and_saucer_fill, "cup.and.saucer.fill");

/** 用餐。 */
export const ForkKnifeGlyph = glyph("ForkKnifeGlyph", fork_knife, "fork.knife");

/** 手机。 */
export const PhoneDeviceGlyph = glyph("PhoneDeviceGlyph", iphone, "iphone");

/** 平板。 */
export const TabletGlyph = glyph("TabletGlyph", ipad, "ipad");

/** 笔记本。 */
export const LaptopGlyph = glyph("LaptopGlyph", laptopcomputer, "laptopcomputer");

/** 台式机。 */
export const DesktopGlyph = glyph("DesktopGlyph", desktopcomputer, "desktopcomputer");

/** 充电或加速。 */
export const BoltGlyph = glyph("BoltGlyph", bolt_fill, "bolt.fill");

/** 充电中。 */
export const BatteryChargingGlyph = glyph("BatteryChargingGlyph", battery_100percent_bolt, "battery.100percent.bolt");

/** 闹钟。 */
export const AlarmGlyph = glyph("AlarmGlyph", alarm, "alarm");

/** 喜欢。 */
export const HeartGlyph = glyph("HeartGlyph", heart_fill, "heart.fill");

/** 评分。 */
export const StarGlyph = glyph("StarGlyph", star_fill, "star.fill");

/** Every glyph by name, for the quality probe and for apps that pick one at run time. */
export const islandGlyphs = {
  timer: TimerGlyph,
  play: PlayGlyph,
  pause: PauseGlyph,
  stop: StopGlyph,
  close: CloseGlyph,
  nextTrack: NextTrackGlyph,
  previousTrack: PreviousTrackGlyph,
  forward: ForwardGlyph,
  backward: BackwardGlyph,
  music: MusicGlyph,
  phone: PhoneGlyph,
  hangUp: HangUpGlyph,
  check: CheckGlyph,
  checkCircle: CheckCircleGlyph,
  warning: WarningGlyph,
  bell: BellGlyph,
  message: MessageGlyph,
  upload: UploadGlyph,
  arrowUp: ArrowUpGlyph,
  documentPlus: DocumentPlusGlyph,
  package: PackageGlyph,
  download: DownloadGlyph,
  terminal: TerminalGlyph,
  pencil: PencilGlyph,
  search: SearchGlyph,
  globe: GlobeGlyph,
  wrench: WrenchGlyph,
  mergeRequest: GitMergeRequestGlyph,
  sparkle: SparkleGlyph,
  microphone: MicrophoneGlyph,
  screenRecord: ScreenRecordGlyph,
  video: VideoGlyph,
  record: RecordGlyph,
  headphones: HeadphonesGlyph,
  car: CarGlyph,
  pin: PinGlyph,
  house: HouseGlyph,
  parcel: ParcelGlyph,
  bicycle: BicycleGlyph,
  airplane: AirplaneGlyph,
  coffee: CoffeeGlyph,
  forkKnife: ForkKnifeGlyph,
  phoneDevice: PhoneDeviceGlyph,
  tablet: TabletGlyph,
  laptop: LaptopGlyph,
  desktop: DesktopGlyph,
  bolt: BoltGlyph,
  batteryCharging: BatteryChargingGlyph,
  alarm: AlarmGlyph,
  heart: HeartGlyph,
  star: StarGlyph,
} as const satisfies Record<string, IslandGlyph>;

export type IslandGlyphName = keyof typeof islandGlyphs;
