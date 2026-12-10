import type { ReactNode } from "react";
export type IslandPresentation =
  | { kind: "idle" }
  | { kind: "compact"; leading?: ReactNode; trailing?: ReactNode }
  | { kind: "minimal"; attached: ReactNode; detached?: ReactNode; split?: { attached: CompactContent; detached: CompactContent } }
  | { kind: "expanded"; leading?: ReactNode; trailing?: ReactNode; center?: ReactNode; bottom?: ReactNode };
export type PresentationKind = IslandPresentation["kind"];
export interface CompactContent { leading?: ReactNode; trailing?: ReactNode; }
export interface ExpandedContent { leading?: ReactNode; trailing?: ReactNode; center?: ReactNode; bottom?: ReactNode; }
export interface ActivityContent { compact?: CompactContent; minimal?: ReactNode; expanded?: ExpandedContent; }
export interface ActivityOptions extends ActivityContent { id: string; label?: string; priority?: number; onPress?: () => void; alert?: boolean; group?: string; }
export interface ActivityUpdate extends ActivityContent { label?: string; priority?: number; onPress?: () => void; alert?: boolean; transition?: "update" | "crossfade"; }
export interface ActivityHandle { readonly id: string; update(update: ActivityUpdate): void; end(): void; }
export interface Activity { id: string; label: string; priority: number; order: number; content: ActivityContent; onPress: (() => void) | null; revision: number; group: string | null; }
export type ExpandReason = "user" | "alert";
export interface IslandApi {
  start(options: ActivityOptions): ActivityHandle; update(id: string, update: ActivityUpdate): void;
  end(id: string): void; expand(id?: string): void; collapse(): void;
  readonly activities: readonly Activity[]; readonly presentation: PresentationKind;
}
export type ReducedMotionSetting = "user" | "always" | "never";
export interface IslandSequence { setup?: (island: SequenceIsland) => void; events: readonly { at: number; run: (island: SequenceIsland) => void }[]; duration: number; }
export interface SequenceIsland extends IslandApi { press(target?: "pill" | "bubble"): void; release(): void; }
