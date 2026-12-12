import { programOf, type Program, type Sampler } from "./dot-matrix-compile";
import { atDot, clamp01, sampleContext } from "./dot-matrix-field";
import type { DotMatrixLattice } from "./dot-matrix-lattice";
import type { ScenePattern } from "./dot-matrix-scene";

export type DotMatrixTrack = Readonly<{
  lattice: DotMatrixLattice;
  frames: number;
  duration: number;
  once: boolean;
  steps: number;
  light: Uint8Array;
  scale?: Uint8Array;
  angle?: Uint8Array;
  tint?: Uint8Array;
  hue?: Uint8Array;
}>;

export type DotMatrixChannel = "light" | "scale" | "angle" | "tint" | "hue";

export const SCALE_MAX = 1.6;

export const CHANNEL_REST: Readonly<Record<DotMatrixChannel, number>> = {
  light: 0,
  scale: 1 / SCALE_MAX,
  angle: 0,
  tint: 0,
  hue: 1,
};

export const BAKE_FPS = 30;

type Fill = readonly [Sampler, Uint8Array];

export type Bake = {
  track: DotMatrixTrack;
  program: Program;
  fills: readonly Fill[];
  next: number;
  done: Promise<DotMatrixTrack> | undefined;
};

const bakes = new WeakMap<ScenePattern, Map<string, Bake>>();

function framesOf(scene: ScenePattern): number {
  return Math.max(2, Math.round((scene.duration / 1000) * BAKE_FPS));
}

export function bakeOf(scene: ScenePattern, lattice: DotMatrixLattice): Bake {
  const byLattice = bakes.get(scene) ?? new Map<string, Bake>();
  bakes.set(scene, byLattice);
  const hit = byLattice.get(lattice.key);
  if (hit !== undefined) {
    return hit;
  }
  const program = programOf(scene);
  const frames = framesOf(scene);
  const steps = Math.max(1, Math.round(scene.input ?? 1));
  const size = steps * lattice.count * frames;
  const fills: Fill[] = [];
  const fill = (sampler: Sampler | undefined) => {
    if (sampler === undefined) {
      return undefined;
    }
    const data = new Uint8Array(size);
    fills.push([sampler, data]);
    return data;
  };
  const light = new Uint8Array(size);
  fills.push([program.light, light]);
  const [scale, angle, tint] = [fill(program.scale), fill(program.angle), fill(program.tint)];
  const track: DotMatrixTrack = {
    lattice,
    frames,
    duration: scene.duration,
    once: scene.once === true,
    steps,
    light,
    ...(scale === undefined ? {} : { scale }),
    ...(angle === undefined ? {} : { angle }),
    ...(tint === undefined ? {} : { tint }),
  };
  const bake: Bake = { track, program, fills, next: 0, done: undefined };
  byLattice.set(lattice.key, bake);
  return bake;
}

const CONTEXT = sampleContext();

export function bakeUnit(bake: Bake): void {
  const { track, fills } = bake;
  const { lattice, frames, steps, once } = track;
  const unit = bake.next;
  bake.next += 1;
  if (unit >= steps * lattice.count) {
    return;
  }
  if (unit === 0) {
    bake.program.prepare(lattice, frames);
  }
  const step = Math.floor(unit / lattice.count);
  atDot(CONTEXT, lattice, unit % lattice.count);
  CONTEXT.frames = frames;
  CONTEXT.input = steps > 1 ? step / (steps - 1) : 0;
  const base = unit * frames;
  for (let frame = 0; frame < frames; frame += 1) {
    CONTEXT.t = once ? frame / (frames - 1) : frame / frames;
    for (const [sampler, data] of fills) {
      data[base + frame] = Math.round(clamp01(sampler(CONTEXT)) * 255);
    }
  }
}

export function finished(bake: Bake): boolean {
  return bake.next >= bake.track.steps * bake.track.lattice.count;
}

export function bakeTrack(scene: ScenePattern, lattice: DotMatrixLattice): DotMatrixTrack {
  const bake = bakeOf(scene, lattice);
  while (!finished(bake)) {
    bakeUnit(bake);
  }
  return bake.track;
}

export function bakedTrack(
  scene: ScenePattern,
  lattice: DotMatrixLattice,
): DotMatrixTrack | undefined {
  const bake = bakes.get(scene)?.get(lattice.key);
  return bake !== undefined && finished(bake) ? bake.track : undefined;
}

export function stillTrack(
  scene: ScenePattern,
  lattice: DotMatrixLattice,
  input: number,
): DotMatrixTrack {
  const program = programOf(scene);
  const frames = framesOf(scene);
  program.prepare(lattice, frames);
  const light = new Uint8Array(lattice.count * 2);
  CONTEXT.frames = frames;
  CONTEXT.t = 0;
  CONTEXT.input = clamp01(input);
  for (let dot = 0; dot < lattice.count; dot += 1) {
    atDot(CONTEXT, lattice, dot);
    const value = Math.round(clamp01(program.light(CONTEXT)) * 255);
    light[dot * 2] = value;
    light[dot * 2 + 1] = value;
  }
  return { lattice, frames: 2, duration: scene.duration, once: true, steps: 1, light };
}

function framePlace(track: DotMatrixTrack, t: number): readonly [number, number, number] {
  const { frames, once } = track;
  const at = once ? clamp01(t) * (frames - 1) : (t - Math.floor(t)) * frames;
  const from = Math.floor(at);
  const a = once ? Math.min(from, frames - 1) : from % frames;
  const b = once ? Math.min(from + 1, frames - 1) : (from + 1) % frames;
  return [a, b, at - from];
}

export function valueAt(
  track: DotMatrixTrack,
  channel: DotMatrixChannel,
  dot: number,
  t: number,
  input = 0,
): number {
  const data = track[channel];
  if (data === undefined) {
    return CHANNEL_REST[channel];
  }
  const { frames, steps } = track;
  const { count } = track.lattice;
  const [a, b, share] = framePlace(track, t);
  const at = clamp01(input) * (steps - 1);
  const low = Math.floor(at);
  const high = Math.min(low + 1, steps - 1);
  const sample = (step: number) => {
    const base = (step * count + dot) * frames;
    const from = data[base + a] ?? 0;
    return from + ((data[base + b] ?? 0) - from) * share;
  };
  const lowValue = sample(low);
  return (lowValue + (sample(high) - lowValue) * (at - low)) / 255;
}

export function levelAt(track: DotMatrixTrack, dot: number, t: number, input = 0): number {
  return valueAt(track, "light", dot, t, input);
}

export function frameAt(track: DotMatrixTrack, t: number, input = 0): number[] {
  return Array.from({ length: track.lattice.count }, (_, dot) => {
    return Math.round(levelAt(track, dot, t, input) * 1000) / 1000;
  });
}
