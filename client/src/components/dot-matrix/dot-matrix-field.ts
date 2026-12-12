import type { DotMatrixLattice } from "./dot-matrix-lattice";

export type SampleContext = {
  t: number;
  input: number;
  u: number;
  v: number;
  unit: number;
  width: number;
  height: number;
  index: number;
  col: number;
  row: number;
  i: number;
  count: number;
  seed: number;
  lattice: DotMatrixLattice | undefined;
  frames: number;
};

export function sampleContext(): SampleContext {
  return {
    t: 0,
    input: 0,
    u: 0,
    v: 0,
    unit: 1,
    width: 1,
    height: 1,
    index: 0,
    col: 0,
    row: 0,
    i: 0,
    count: 1,
    seed: 0,
    lattice: undefined,
    frames: 1,
  };
}

export function atDot(context: SampleContext, lattice: DotMatrixLattice, index: number): void {
  context.lattice = lattice;
  context.index = index;
  context.u = lattice.us[index] ?? 0;
  context.v = lattice.vs[index] ?? 0;
  context.col = lattice.xs[index] ?? 0;
  context.row = lattice.ys[index] ?? 0;
  context.unit = lattice.unit;
  context.width = lattice.width;
  context.height = lattice.height;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function smoothStep(from: number, to: number, value: number): number {
  const k = clamp01((value - from) / (to - from || 1));
  return k * k * (3 - 2 * k);
}

export function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}

export function mix(from: number, to: number, k: number): number {
  return from + (to - from) * k;
}

export function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43_758.5453;
  return x - Math.floor(x);
}

function corner(x: number, y: number, z: number): number {
  return hash(x * 57 + y * 113 + z * 199);
}

function fade(k: number): number {
  return 0.5 - Math.cos(Math.PI * k) / 2;
}

export function noise(x: number, y: number, z: number, period = 0): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const fz = Math.floor(z);
  const sx = fade(x - fx);
  const sy = fade(y - fy);
  const z0 = period > 0 ? wrap(fz, period) : fz;
  const z1 = period > 0 ? wrap(fz + 1, period) : fz + 1;
  const layer = (w: number) => {
    const top = mix(corner(fx, fy, w), corner(fx + 1, fy, w), sx);
    const bottom = mix(corner(fx, fy + 1, w), corner(fx + 1, fy + 1, w), sx);
    return mix(top, bottom, sy);
  };
  return mix(layer(z0), layer(z1), fade(z - fz));
}
