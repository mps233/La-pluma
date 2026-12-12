import type { DotMatrixDot } from "./dot-matrix-dots";
import type { DotMatrixTrack } from "./dot-matrix-track";

export type DotMatrixScene = Readonly<{
  track: DotMatrixTrack;
  dot: DotMatrixDot;
  glow: number;
  floor: number;
  speed: number;
  size: number;
  colors?: readonly string[];
  from?: string;
  input: number;
}>;

export type DotMatrixPlayer = Readonly<{
  play: () => void;
  pause: () => void;
  setSpeed: (speed: number) => void;
  setInput: (input: number) => void;
  destroy: () => void;
}>;

export type DotMatrixRenderer = Readonly<{
  name: string;
  mount: (layer: HTMLElement, scene: DotMatrixScene) => DotMatrixPlayer;
}>;
