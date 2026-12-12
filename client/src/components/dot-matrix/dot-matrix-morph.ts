import { EASE } from "./dot-matrix-ease";
import { clamp01, hash, mix, smoothStep } from "./dot-matrix-field";
import type { DotMatrixLattice } from "./dot-matrix-lattice";
import { angleOf } from "./dot-matrix-sdf";
import {
  BAKE_FPS,
  CHANNEL_REST,
  valueAt,
  type DotMatrixChannel,
  type DotMatrixTrack,
} from "./dot-matrix-track";

export const DOT_MATRIX_MORPHS = ["wave", "implode", "sweep", "dissolve", "flow", "fly"] as const;

export type DotMatrixMorph = (typeof DOT_MATRIX_MORPHS)[number];

type FadeMorph = Exclude<DotMatrixMorph, "fly">;

type MorphStyle = Readonly<{
  order: (u: number, v: number, lattice: DotMatrixLattice, index: number) => number;
  flash: number;
}>;

function reachOf(lattice: DotMatrixLattice): number {
  return Math.hypot(lattice.width, lattice.height) || 1;
}

const STYLES: Readonly<Record<FadeMorph, MorphStyle>> = {
  wave: {
    order: (u, v, lattice) => {
      return Math.hypot(u, v) / reachOf(lattice);
    },
    flash: 0.45,
  },
  implode: {
    order: (u, v, lattice) => {
      return 1 - Math.hypot(u, v) / reachOf(lattice);
    },
    flash: 0.4,
  },
  sweep: {
    order: (u, _v, lattice) => {
      return (u + lattice.width) / (2 * lattice.width || 1);
    },
    flash: 0.4,
  },
  dissolve: {
    order: (_u, _v, _lattice, index) => {
      return hash(index + 0.5);
    },
    flash: 0.3,
  },
  flow: {
    order: () => {
      return 0;
    },
    flash: 0,
  },
};

const SPREAD = 0.55;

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
    return map.map((_, index) => {
      return index;
    });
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

type MorphClock = Readonly<{
  frames: number;
  total: number;
  span: number;
  old: (frame: number) => number;
  next: (frame: number) => number;
  progress: (frame: number) => number;
}>;

function clockOf(from: DotMatrixShowing, to: DotMatrixTrack, options: MorphOptions): MorphClock {
  const { now, speed, duration } = options;
  const span = duration * speed;
  const total = to.once ? Math.max(span, to.duration) : span;
  const frames = Math.max(2, Math.round((total / 1000) * BAKE_FPS) + 1);
  const msOf = (frame: number) => (frame / (frames - 1)) * total;
  return {
    frames,
    total,
    span,
    old: (frame) => progressOf(from, now + msOf(frame) / speed, speed),
    next: (frame) =>
      to.once ? clamp01(msOf(frame) / to.duration) : (now * speed + msOf(frame)) / to.duration,
    progress: (frame) => clamp01(msOf(frame) / span),
  };
}

function mixLook(
  track: DotMatrixTrack,
  sources: Readonly<{ from: DotMatrixShowing; to: DotMatrixTrack; map: Int32Array }>,
  at: Readonly<{ frame: number; old: number; next: number; input: number }>,
  dot: number,
  k: number,
): void {
  for (const channel of LOOK_CHANNELS) {
    const data = track[channel];
    if (data !== undefined) {
      const source = sources.map[dot] ?? -1;
      const a =
        source < 0
          ? CHANNEL_REST[channel]
          : valueAt(sources.from.track, channel, source, at.old, sources.from.input);
      const b = valueAt(sources.to, channel, dot, at.next, at.input);
      data[dot * track.frames + at.frame] = Math.round(clamp01(mix(a, b, k)) * 255);
    }
  }
}

function fadeMorph(
  from: DotMatrixShowing,
  to: DotMatrixTrack,
  options: MorphOptions,
  kind: FadeMorph,
): DotMatrixTrack {
  const style = STYLES[kind];
  const clock = clockOf(from, to, options);
  const track = morphShell(from.track, to, clock.frames, clock.total);
  const { lattice } = to;
  const map = mapping(from.track.lattice, lattice);
  for (let frame = 0; frame < clock.frames; frame += 1) {
    const at = { frame, old: clock.old(frame), next: clock.next(frame), input: options.input };
    const progress = clock.progress(frame);
    for (let dot = 0; dot < lattice.count; dot += 1) {
      const order = style.order(lattice.us[dot] ?? 0, lattice.vs[dot] ?? 0, lattice, dot);
      const k = EASE.inOut(clamp01((progress - order * SPREAD) / (1 - SPREAD)));
      const source = map[dot] ?? -1;
      const a = source < 0 ? 0 : valueAt(from.track, "light", source, at.old, from.input);
      const b = valueAt(to, "light", dot, at.next, options.input);
      const front = style.flash * 4 * k * (1 - k);
      track.light[dot * clock.frames + frame] = Math.round(clamp01(mix(a, b, k) + front) * 255);
      if (track.hue !== undefined) {
        track.hue[dot * clock.frames + frame] = Math.round(smoothStep(0.3, 0.7, k) * 255);
      }
      mixLook(track, { from, to, map }, at, dot, k);
    }
  }
  return track;
}

type Spark = Readonly<{ u: number; v: number; light: number }>;

function sparkOrder(a: Spark, b: Spark): number {
  return angleOf(a.u, a.v) - angleOf(b.u, b.v) || Math.hypot(a.u, a.v) - Math.hypot(b.u, b.v);
}

function sparksOf(lattice: DotMatrixLattice, lightOf: (dot: number) => number): Spark[] {
  const sparks: Spark[] = [];
  for (let dot = 0; dot < lattice.count; dot += 1) {
    const light = lightOf(dot);
    if (light > 0.12) {
      const spark = { u: lattice.us[dot] ?? 0, v: lattice.vs[dot] ?? 0, light };
      let low = 0;
      let high = sparks.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        const there = sparks[middle];
        if (there !== undefined && sparkOrder(there, spark) <= 0) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      sparks.splice(low, 0, spark);
    }
  }
  return sparks;
}

function flyMorph(
  from: DotMatrixShowing,
  to: DotMatrixTrack,
  options: MorphOptions,
): DotMatrixTrack {
  const clock = clockOf(from, to, options);
  const { lattice } = to;
  const before = sparksOf(from.track.lattice, (dot) =>
    valueAt(from.track, "light", dot, clock.old(0), from.input),
  );
  const after = sparksOf(lattice, (dot) =>
    valueAt(to, "light", dot, clock.next(clock.frames - 1), options.input),
  );
  if (before.length === 0 || after.length === 0) {
    return fadeMorph(from, to, options, "flow");
  }
  const track = morphShell(from.track, to, clock.frames, clock.total);
  const map = mapping(from.track.lattice, lattice);
  const pairs = Math.max(before.length, after.length);
  const radius = lattice.unit * 0.55;
  for (let frame = 0; frame < clock.frames; frame += 1) {
    const k = EASE.inOut(clock.progress(frame));
    const at = { frame, old: clock.old(frame), next: clock.next(frame), input: options.input };
    for (let dot = 0; dot < lattice.count; dot += 1) {
      const u = lattice.us[dot] ?? 0;
      const v = lattice.vs[dot] ?? 0;
      let light = 0;
      for (let pair = 0; pair < pairs; pair += 1) {
        const a = before[Math.floor((pair * before.length) / pairs)];
        const b = after[Math.floor((pair * after.length) / pairs)];
        if (a !== undefined && b !== undefined) {
          const d =
            (Math.hypot(u - mix(a.u, b.u, k), v - mix(a.v, b.v, k)) - radius) / lattice.unit;
          light = Math.max(light, clamp01(0.5 - d) * mix(a.light, b.light, k));
        }
      }
      const settle = smoothStep(0.8, 1, clock.progress(frame));
      const live = valueAt(to, "light", dot, at.next, options.input);
      track.light[dot * clock.frames + frame] = Math.round(clamp01(mix(light, live, settle)) * 255);
      if (track.hue !== undefined) {
        track.hue[dot * clock.frames + frame] = Math.round(smoothStep(0.3, 0.7, k) * 255);
      }
      mixLook(track, { from, to, map }, at, dot, k);
    }
  }
  return track;
}

export function morphTrack(
  from: DotMatrixShowing,
  to: DotMatrixTrack,
  options: MorphOptions,
): DotMatrixTrack {
  return options.kind === "fly"
    ? flyMorph(from, to, options)
    : fadeMorph(from, to, options, options.kind);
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
