export type DotMatrixMask = "rect" | "circle" | "rounded" | "capsule" | "ring";

export type DotMatrixLatticeSpec = Readonly<{
  cols: number;
  rows: number;
  mask?: DotMatrixMask;
  hex?: boolean;
}>;

export type DotMatrixLattice = Readonly<{
  cols: number;
  rows: number;
  mask: DotMatrixMask;
  hex: boolean;
  count: number;
  xs: Int16Array;
  ys: Int16Array;
  us: Float32Array;
  vs: Float32Array;
  unit: number;
  width: number;
  height: number;
  rowStep: number;
  key: string;
}>;

export type DotMatrixBox = Readonly<{ width: number; height: number }>;

const HEX_ROW = Math.sqrt(3) / 2;

type MaskTest = (u: number, v: number, hu: number, hv: number, slack: number) => boolean;

function roundedTest(share: number): MaskTest {
  return (u, v, hu, hv, slack) => {
    const corner = (Math.min(hu, hv) + slack) * share;
    const dx = Math.max(Math.abs(u) - (hu + slack - corner), 0);
    const dy = Math.max(Math.abs(v) - (hv + slack - corner), 0);
    return Math.hypot(dx, dy) <= corner;
  };
}

const MASKS: Readonly<Record<DotMatrixMask, MaskTest>> = {
  rect: () => {
    return true;
  },
  circle: (u, v, hu, hv, slack) => {
    return Math.hypot(u, v) <= Math.min(hu, hv) + slack;
  },
  ring: (u, v, hu, hv, slack) => {
    const radius = Math.min(hu, hv) + slack;
    const r = Math.hypot(u, v);
    return r <= radius && r >= radius * 0.5;
  },
  rounded: roundedTest(0.55),
  capsule: roundedTest(1),
};

const cache = new Map<string, DotMatrixLattice>();

export function latticeOf(spec: DotMatrixLatticeSpec): DotMatrixLattice {
  const cols = Math.max(1, Math.round(spec.cols));
  const rows = Math.max(1, Math.round(spec.rows));
  const mask = spec.mask ?? "rect";
  const hex = spec.hex === true;
  const key = `${cols}x${rows}:${mask}${hex ? ":hex" : ""}`;
  const hit = cache.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const rowStep = hex ? HEX_ROW : 1;
  const center = hex ? 0.25 : 0;
  const unit = 2 / Math.max(cols - 1 + center * 2, (rows - 1) * rowStep, 1);
  const hu = ((cols - 1) / 2 + center) * unit;
  const hv = ((rows - 1) / 2) * unit * rowStep;
  const xs: number[] = [];
  const ys: number[] = [];
  const us: number[] = [];
  const vs: number[] = [];
  for (let y = 0; y < rows; y += 1) {
    const shift = (hex && y % 2 === 1 ? 0.5 : 0) - center;
    for (let x = 0; x < cols; x += 1) {
      const u = (x + shift - (cols - 1) / 2) * unit;
      const v = (y - (rows - 1) / 2) * unit * rowStep;
      if (MASKS[mask](u, v, hu, hv, unit * 0.5)) {
        xs.push(x);
        ys.push(y);
        us.push(u);
        vs.push(v);
      }
    }
  }
  const lattice: DotMatrixLattice = {
    cols,
    rows,
    mask,
    hex,
    count: us.length,
    xs: Int16Array.from(xs),
    ys: Int16Array.from(ys),
    us: Float32Array.from(us),
    vs: Float32Array.from(vs),
    unit,
    width: hu,
    height: hv,
    rowStep,
    key,
  };
  cache.set(key, lattice);
  return lattice;
}

export function pitchOf(lattice: DotMatrixLattice, size: number): number {
  return size / ((lattice.rows - 1) * lattice.rowStep + 1);
}

export function boxOf(lattice: DotMatrixLattice, size: number): DotMatrixBox {
  const pitch = pitchOf(lattice, size);
  return { width: (lattice.cols + (lattice.hex ? 0.5 : 0)) * pitch, height: size };
}

export function placeOf(lattice: DotMatrixLattice, index: number): readonly [number, number] {
  const spanU = lattice.width + lattice.unit / 2;
  const spanV = lattice.height + lattice.unit / 2;
  return [
    ((lattice.us[index] ?? 0) + spanU) / (2 * spanU),
    ((lattice.vs[index] ?? 0) + spanV) / (2 * spanV),
  ];
}

export const DOT_MATRIX_LATTICES = [
  "square",
  "circle",
  "rounded",
  "ring",
  "capsule",
  "bar",
  "hex",
] as const;

export type DotMatrixLatticeName = (typeof DOT_MATRIX_LATTICES)[number];

const LAYOUTS: Readonly<Record<DotMatrixLatticeName, (n: number) => DotMatrixLatticeSpec>> = {
  square: (n) => {
    return { cols: n, rows: n };
  },
  circle: (n) => {
    return { cols: n, rows: n, mask: "circle" };
  },
  rounded: (n) => {
    return { cols: n, rows: n, mask: "rounded" };
  },
  ring: (n) => {
    return { cols: n, rows: n, mask: "ring" };
  },
  capsule: (n) => {
    return { cols: n * 2 + 1, rows: n, mask: "capsule" };
  },
  bar: (n) => {
    return { cols: n * 3, rows: n };
  },
  hex: (n) => {
    return { cols: n, rows: n + 2, mask: "circle", hex: true };
  },
};

const MIN_PITCH = 4;

export function densityFor(size: number, most: number): number {
  const fit = Math.floor(size / MIN_PITCH);
  return Math.max(3, Math.min(most % 2 === 0 ? most - 1 : most, fit % 2 === 0 ? fit - 1 : fit));
}

export function latticeFor(
  layout: DotMatrixLatticeName | DotMatrixLatticeSpec,
  n: number,
): DotMatrixLattice {
  return latticeOf(typeof layout === "string" ? LAYOUTS[layout](n) : layout);
}
