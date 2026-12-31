import { EASE } from "./dot-matrix-ease";
import { clamp01, mix, smoothStep } from "./dot-matrix-field";
import type { DotMatrixLattice } from "./dot-matrix-lattice";
import {
  BAKE_FPS,
  CHANNEL_REST,
  valueAt,
  type DotMatrixChannel,
  type DotMatrixTrack,
} from "./dot-matrix-track";

export const DOT_MATRIX_MORPHS = ["wave"] as const;

export type DotMatrixMorph = (typeof DOT_MATRIX_MORPHS)[number];

const SPREAD = 0.55;
const WAVE_FLASH = 0.45;

export type DotMatrixShowing = Readonly<{
  track: DotMatrixTrack;
  start: number | undefined;
  input: number;
}>;

function progressOf(showing: DotMatrixShowing, now: number, speed: number): number {
  const { track, start } = showing;
  if (start === undefined) {
    const at = (now * speed) / track.duration;
    return at - Math.floor(at);
  }
  return clamp01(((now - start) * speed) / track.duration);
}

function mapping(from: DotMatrixLattice, to: DotMatrixLattice): Int32Array {
  const map = new Int32Array(to.count);
  if (from.key === to.key) {
    return map.map((_, index) => index);
  }
  const reach = Math.max(from.unit, to.unit) * 0.75;
  for (let index = 0; index < to.count; index += 1) {
    const u = to.us[index] ?? 0;
    const v = to.vs[index] ?? 0;
    let nearest = -1;
    let best = reach;
    for (let other = 0; other < from.count; other += 1) {
      const d = Math.hypot((from.us[other] ?? 0) - u, (from.vs[other] ?? 0) - v);
      if (d < best) {
        best = d;
        nearest = other;
      }
    }
    map[index] = nearest;
  }
  return map;
}

export type MorphOptions = Readonly<{
  now: number;
  speed: number;
  kind: DotMatrixMorph;
  duration: number;
  input: number;
}>;

const LOOK_CHANNELS = ["scale", "angle", "tint"] as const;

function morphShell(
  from: DotMatrixTrack,
  to: DotMatrixTrack,
  frames: number,
  total: number,
): DotMatrixTrack {
  const size = to.lattice.count * frames;
  const extra: Partial<Record<DotMatrixChannel, Uint8Array>> = {};
  for (const channel of LOOK_CHANNELS) {
    if (from[channel] !== undefined || to[channel] !== undefined) {
      extra[channel] = new Uint8Array(size);
    }
  }
  return {
    lattice: to.lattice,
    frames,
    duration: total,
    once: true,
    steps: 1,
    light: new Uint8Array(size),
    hue: new Uint8Array(size),
    ...extra,
  };
}

export function morphTrack(
  from: DotMatrixShowing,
  to: DotMatrixTrack,
  options: MorphOptions,
): DotMatrixTrack {
  const { now, speed, duration } = options;
  const span = duration * speed;
  const total = to.once ? Math.max(span, to.duration) : span;
  const frames = Math.max(2, Math.round((total / 1000) * BAKE_FPS) + 1);
  const msOf = (frame: number) => (frame / (frames - 1)) * total;
  const track = morphShell(from.track, to, frames, total);
  const { lattice } = to;
  const reach = Math.hypot(lattice.width, lattice.height) || 1;
  const map = mapping(from.track.lattice, lattice);

  for (let frame = 0; frame < frames; frame += 1) {
    const ms = msOf(frame);
    const oldT = progressOf(from, now + ms / speed, speed);
    const nextT = to.once ? clamp01(ms / to.duration) : (now * speed + ms) / to.duration;
    const progress = clamp01(ms / span);
    for (let dot = 0; dot < lattice.count; dot += 1) {
      const order = Math.hypot(lattice.us[dot] ?? 0, lattice.vs[dot] ?? 0) / reach;
      const k = EASE.inOut(clamp01((progress - order * SPREAD) / (1 - SPREAD)));
      const source = map[dot] ?? -1;
      const a = source < 0 ? 0 : valueAt(from.track, "light", source, oldT, from.input);
      const b = valueAt(to, "light", dot, nextT, options.input);
      const front = WAVE_FLASH * 4 * k * (1 - k);
      track.light[dot * frames + frame] = Math.round(clamp01(mix(a, b, k) + front) * 255);
      if (track.hue !== undefined) {
        track.hue[dot * frames + frame] = Math.round(smoothStep(0.3, 0.7, k) * 255);
      }
      for (const channel of LOOK_CHANNELS) {
        const data = track[channel];
        if (data !== undefined) {
          const ca = source < 0 ? CHANNEL_REST[channel] : valueAt(from.track, channel, source, oldT, from.input);
          const cb = valueAt(to, channel, dot, nextT, options.input);
          data[dot * frames + frame] = Math.round(clamp01(mix(ca, cb, k)) * 255);
        }
      }
    }
  }
  return track;
}

export function darkTrack(lattice: DotMatrixLattice, duration: number): DotMatrixTrack {
  return {
    lattice,
    frames: 2,
    duration,
    once: true,
    steps: 1,
    light: new Uint8Array(lattice.count * 2),
  };
}
