import { clamp01, hash, mix, smoothStep, wrap } from "./dot-matrix-field";
import type { DotMatrixLattice } from "./dot-matrix-lattice";

export type SimulationKind = "life" | "sand" | "flock" | "reaction";

export type SimulationParams = Readonly<{
  seed?: number;
  density?: number;
  steps?: number;
  rate?: number;
  count?: number;
  feed?: number;
  kill?: number;
}>;

type Board = {
  cols: number;
  rows: number;
  cells: number;
  frames: number;
  total: number;
  seed: number;
  light: Float32Array;
};

function random(seed: number, n: number): number {
  return hash(n * 1.618034 + seed * 1013.7);
}

function whole(value: number | undefined, fallback: number, least: number): number {
  return Math.max(least, Math.round(Number.isFinite(value) ? (value ?? fallback) : fallback));
}

function ratio(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? (value ?? fallback) : fallback;
}

function lifeStep(boards: Uint8Array, from: number, to: number, cols: number, rows: number): void {
  for (let y = 0; y < rows; y += 1) {
    const up = ((y + rows - 1) % rows) * cols;
    const mid = y * cols;
    const down = ((y + 1) % rows) * cols;
    for (let x = 0; x < cols; x += 1) {
      const left = (x + cols - 1) % cols;
      const right = (x + 1) % cols;
      const near =
        (boards[from + up + left] ?? 0) +
        (boards[from + up + x] ?? 0) +
        (boards[from + up + right] ?? 0) +
        (boards[from + mid + left] ?? 0) +
        (boards[from + mid + right] ?? 0) +
        (boards[from + down + left] ?? 0) +
        (boards[from + down + x] ?? 0) +
        (boards[from + down + right] ?? 0);
      const alive = (boards[from + mid + x] ?? 0) === 1;
      boards[to + mid + x] = near === 3 || (alive && near === 2) ? 1 : 0;
    }
  }
}

function sameBoard(boards: Uint8Array, a: number, b: number, cells: number): boolean {
  for (let c = 0; c < cells; c += 1) {
    if (boards[a + c] !== boards[b + c]) {
      return false;
    }
  }
  return true;
}

function lifeLight(board: Board, params: SimulationParams): void {
  const { cols, rows, cells, frames, total, seed, light } = board;
  const density = clamp01(ratio(params.density, 0.35));
  const steps = whole(params.steps, 12, 1);
  const perGeneration = frames / steps;
  const generations = Math.ceil(total / perGeneration) + 2;
  const boards = new Uint8Array(cells * generations);
  for (let c = 0; c < cells; c += 1) {
    boards[c] = random(seed, c) < density ? 1 : 0;
  }
  const fewest = Math.max(3, Math.round(cells * 0.04));
  for (let g = 1; g < generations; g += 1) {
    const to = g * cells;
    lifeStep(boards, to - cells, to, cols, rows);
    let alive = 0;
    for (let c = 0; c < cells; c += 1) {
      alive += boards[to + c] ?? 0;
    }
    const still = sameBoard(boards, to, to - cells, cells);
    const blinks = g >= 2 && sameBoard(boards, to, to - cells * 2, cells);
    if (alive < fewest || still || blinks) {
      for (let c = 0; c < cells; c += 1) {
        if (random(seed, g * 7919 + c) < density * 0.4) {
          boards[to + c] = 1;
        }
      }
    }
  }
  for (let f = 0; f < total; f += 1) {
    const at = f / perGeneration;
    const g = Math.floor(at);
    const k = smoothStep(0, 1, at - g);
    const from = g * cells;
    const out = f * cells;
    for (let c = 0; c < cells; c += 1) {
      light[out + c] = mix(boards[from + c] ?? 0, boards[from + cells + c] ?? 0, k);
    }
  }
}

const SAND_POUR = 0.55;
const SAND_DRAIN = 0.68;
const SAND_TRAIL = 0.45;
const SAND_TICK = 2;

function sandSlide(sand: Uint8Array, cols: number, here: number, x: number, side: number): boolean {
  const to = here + cols + side;
  if (x + side < 0 || x + side >= cols || sand[to] !== 0) {
    return false;
  }
  sand[here] = 0;
  sand[to] = 1;
  return true;
}

function sandStep(sand: Uint8Array, cols: number, rows: number, tick: number): void {
  const flip = tick % 2 === 1;
  for (let y = rows - 2; y >= 0; y -= 1) {
    for (let i = 0; i < cols; i += 1) {
      const x = flip ? cols - 1 - i : i;
      const here = y * cols + x;
      if (sand[here] !== 1) {
        continue;
      }
      const below = here + cols;
      if (sand[below] === 0) {
        sand[here] = 0;
        sand[below] = 1;
        continue;
      }
      const side = (x + y + tick) % 2 === 0 ? 1 : -1;
      if (!sandSlide(sand, cols, here, x, side)) {
        sandSlide(sand, cols, here, x, -side);
      }
    }
  }
}

function sandLight(board: Board, params: SimulationParams): void {
  const { cols, rows, cells, frames, total, seed, light } = board;
  const rate = Math.max(0, ratio(params.rate, 0.5));
  const pour = Math.max(1, Math.round(frames * SAND_POUR));
  const drain = Math.round(frames * SAND_DRAIN);
  const chance = clamp01((rate * rows * SAND_TICK) / pour);
  const sand = new Uint8Array(cells);
  const past = new Uint8Array(cells);
  const floor = (rows - 1) * cols;
  for (let f = 0; f < total; f += 1) {
    const sub = f % SAND_TICK;
    if (sub === 0) {
      past.set(sand);
      const phase = f % frames;
      if (phase >= drain) {
        sand.fill(0, floor, cells);
      }
      sandStep(sand, cols, rows, f / SAND_TICK);
      if (phase < pour) {
        for (let x = 0; x < cols; x += 1) {
          if (sand[x] === 0 && random(seed, f * cols + x) < chance) {
            sand[x] = 1;
          }
        }
      }
    }
    const k = (sub + 1) / SAND_TICK;
    const out = f * cells;
    for (let c = 0; c < cells; c += 1) {
      const before = f > 0 ? (light[out - cells + c] ?? 0) * SAND_TRAIL : 0;
      light[out + c] = Math.max(mix(past[c] ?? 0, sand[c] ?? 0, k), before);
    }
  }
}

type Flock = {
  count: number;
  px: Float32Array;
  py: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  spanU: number;
  spanV: number;
  unit: number;
};

function wrapOffset(delta: number, span: number): number {
  return delta - span * Math.round(delta / span);
}

const BOID = {
  see: 4,
  avoid: 1.6,
  fastest: 0.3,
  slowest: 0.14,
  align: 0.06,
  cohere: 0.01,
  separate: 0.05,
  wander: 0.025,
} as const;

function flockStep(flock: Flock, seed: number, tick: number): void {
  const { count, px, py, vx, vy, spanU, spanV, unit } = flock;
  const see = BOID.see * unit;
  const avoid = BOID.avoid * unit;
  for (let i = 0; i < count; i += 1) {
    const x = px[i] ?? 0;
    const y = py[i] ?? 0;
    let near = 0;
    let alignX = 0;
    let alignY = 0;
    let centerX = 0;
    let centerY = 0;
    let awayX = 0;
    let awayY = 0;
    for (let j = 0; j < count; j += 1) {
      if (j === i) {
        continue;
      }
      const dx = wrapOffset((px[j] ?? 0) - x, spanU);
      const dy = wrapOffset((py[j] ?? 0) - y, spanV);
      const d = Math.hypot(dx, dy);
      if (d < see) {
        near += 1;
        alignX += vx[j] ?? 0;
        alignY += vy[j] ?? 0;
        centerX += dx;
        centerY += dy;
      }
      if (d < avoid && d > 0) {
        const push = (avoid - d) / (avoid * d);
        awayX -= dx * push;
        awayY -= dy * push;
      }
    }
    let ax = awayX * BOID.separate * unit;
    let ay = awayY * BOID.separate * unit;
    if (near > 0) {
      ax += (alignX / near - (vx[i] ?? 0)) * BOID.align + (centerX / near) * BOID.cohere;
      ay += (alignY / near - (vy[i] ?? 0)) * BOID.align + (centerY / near) * BOID.cohere;
    }
    const turn = (random(seed, tick * 97 + i) - 0.5) * Math.PI * 2;
    ax += Math.cos(turn) * BOID.wander * unit;
    ay += Math.sin(turn) * BOID.wander * unit;
    let nx = (vx[i] ?? 0) + ax;
    let ny = (vy[i] ?? 0) + ay;
    const speed = Math.hypot(nx, ny) || 1;
    const fit = Math.min(BOID.fastest * unit, Math.max(BOID.slowest * unit, speed)) / speed;
    nx *= fit;
    ny *= fit;
    vx[i] = nx;
    vy[i] = ny;
  }
  for (let i = 0; i < count; i += 1) {
    px[i] = wrap((px[i] ?? 0) + (vx[i] ?? 0) + spanU / 2, spanU) - spanU / 2;
    py[i] = wrap((py[i] ?? 0) + (vy[i] ?? 0) + spanV / 2, spanV) - spanV / 2;
  }
}

const FLOCK_WARM = 60;
const BOID_RADIUS = 0.8;
const BOID_EDGE = 0.5;
const FLOCK_TRAIL = 0.6;

function flockLight(board: Board, lattice: DotMatrixLattice, params: SimulationParams): void {
  const { cols, cells, total, seed, light } = board;
  const count = whole(params.count, 6, 1);
  const { unit } = lattice;
  const flock: Flock = {
    count,
    px: new Float32Array(count),
    py: new Float32Array(count),
    vx: new Float32Array(count),
    vy: new Float32Array(count),
    spanU: lattice.width * 2 + unit,
    spanV: lattice.height * 2 + unit * lattice.rowStep,
    unit,
  };
  for (let i = 0; i < count; i += 1) {
    flock.px[i] = (random(seed, i * 4) - 0.5) * flock.spanU;
    flock.py[i] = (random(seed, i * 4 + 1) - 0.5) * flock.spanV;
    const angle = random(seed, i * 4 + 2) * Math.PI * 2;
    flock.vx[i] = Math.cos(angle) * BOID.fastest * unit;
    flock.vy[i] = Math.sin(angle) * BOID.fastest * unit;
  }
  for (let tick = 0; tick < FLOCK_WARM; tick += 1) {
    flockStep(flock, seed, tick - FLOCK_WARM);
  }
  const inner = (BOID_RADIUS - BOID_EDGE) * unit;
  const outer = (BOID_RADIUS + BOID_EDGE) * unit;
  for (let f = 0; f < total; f += 1) {
    flockStep(flock, seed, f);
    const out = f * cells;
    for (let dot = 0; dot < lattice.count; dot += 1) {
      const c = (lattice.ys[dot] ?? 0) * cols + (lattice.xs[dot] ?? 0);
      const u = lattice.us[dot] ?? 0;
      const v = lattice.vs[dot] ?? 0;
      let lit = f > 0 ? (light[out - cells + c] ?? 0) * FLOCK_TRAIL : 0;
      for (let i = 0; i < count; i += 1) {
        const dx = wrapOffset(u - (flock.px[i] ?? 0), flock.spanU);
        const dy = wrapOffset(v - (flock.py[i] ?? 0), flock.spanV);
        lit = Math.max(lit, 1 - smoothStep(inner, outer, Math.hypot(dx, dy)));
      }
      light[out + c] = lit;
    }
  }
}

const REACTION_SCALE = 3;
const REACTION_WARM = 250;
const REACTION_DROPS = 3;
const ERASER = { radius: 2.2, speed: 0.12, bite: 0.25 } as const;
const LIGHT_BINS = 256;
const LIGHT_LOW = 0.35;
const LIGHT_HIGH = 0.985;

type Reaction = {
  cols: number;
  rows: number;
  a: Float32Array;
  b: Float32Array;
  nextA: Float32Array;
  nextB: Float32Array;
  left: Int32Array;
  right: Int32Array;
  up: Int32Array;
  down: Int32Array;
  feed: number;
  kill: number;
};

function reactionStep(state: Reaction): void {
  const { cols, rows, a, b, nextA, nextB, left, right, feed, kill } = state;
  for (let y = 0; y < rows; y += 1) {
    const up = state.up[y] ?? 0;
    const mid = y * cols;
    const down = state.down[y] ?? 0;
    for (let x = 0; x < cols; x += 1) {
      const l = left[x] ?? 0;
      const r = right[x] ?? 0;
      const ca = a[mid + x] ?? 0;
      const cb = b[mid + x] ?? 0;
      const lapA =
        ((a[up + x] ?? 0) + (a[down + x] ?? 0) + (a[mid + l] ?? 0) + (a[mid + r] ?? 0)) * 0.2 +
        ((a[up + l] ?? 0) + (a[up + r] ?? 0) + (a[down + l] ?? 0) + (a[down + r] ?? 0)) * 0.05 -
        ca;
      const lapB =
        ((b[up + x] ?? 0) + (b[down + x] ?? 0) + (b[mid + l] ?? 0) + (b[mid + r] ?? 0)) * 0.2 +
        ((b[up + l] ?? 0) + (b[up + r] ?? 0) + (b[down + l] ?? 0) + (b[down + r] ?? 0)) * 0.05 -
        cb;
      const react = ca * cb * cb;
      nextA[mid + x] = clamp01(ca + lapA - react + feed * (1 - ca));
      nextB[mid + x] = clamp01(cb + lapB * 0.5 + react - (kill + feed) * cb);
    }
  }
  state.a = nextA;
  state.b = nextB;
  state.nextA = a;
  state.nextB = b;
}

function reactionDrop(state: Reaction, seed: number, n: number, size: number): void {
  const x0 = Math.floor(random(seed, n * 2) * state.cols);
  const y0 = Math.floor(random(seed, n * 2 + 1) * state.rows);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const at = ((y0 + y) % state.rows) * state.cols + ((x0 + x) % state.cols);
      state.a[at] = 0;
      state.b[at] = 1;
    }
  }
}

function reactionErase(state: Reaction, cx: number, cy: number, radius: number): void {
  const { cols, rows, a, b } = state;
  const reach = Math.ceil(radius);
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const x = Math.floor(cx) + dx;
      const y = Math.floor(cy) + dy;
      const fall = 1 - smoothStep(radius * 0.5, radius, Math.hypot(x - cx, y - cy));
      if (fall <= 0) {
        continue;
      }
      const at = wrap(y, rows) * cols + wrap(x, cols);
      const k = ERASER.bite * fall;
      b[at] = (b[at] ?? 0) * (1 - k);
      a[at] = mix(a[at] ?? 0, 1, k);
    }
  }
}

function neighbors(size: number, step: number, stride: number): Int32Array {
  const table = new Int32Array(size);
  for (let i = 0; i < size; i += 1) {
    table[i] = ((i + step + size) % size) * stride;
  }
  return table;
}

function stretchLight(light: Float32Array, low: number, high: number): void {
  const span = high - low || 1;
  const bins = new Uint32Array(LIGHT_BINS);
  for (let i = 0; i < light.length; i += 1) {
    const bin = Math.floor((((light[i] ?? 0) - low) / span) * (LIGHT_BINS - 1));
    bins[bin] = (bins[bin] ?? 0) + 1;
  }
  let seen = 0;
  let from = -1;
  let to = LIGHT_BINS - 1;
  for (let bin = 0; bin < LIGHT_BINS; bin += 1) {
    seen += bins[bin] ?? 0;
    if (from < 0 && seen >= light.length * LIGHT_LOW) {
      from = bin;
    }
    if (seen >= light.length * LIGHT_HIGH) {
      to = bin;
      break;
    }
  }
  const lo = low + (Math.max(from, 0) / (LIGHT_BINS - 1)) * span;
  const hi = Math.max(low + (to / (LIGHT_BINS - 1)) * span, lo + span * 0.05);
  for (let i = 0; i < light.length; i += 1) {
    light[i] = smoothStep(lo, hi, light[i] ?? 0);
  }
}

function reactionLight(board: Board, params: SimulationParams): void {
  const { cols, rows, cells, total, seed, light } = board;
  const steps = whole(params.steps, 8, 1);
  const width = cols * REACTION_SCALE;
  const height = rows * REACTION_SCALE;
  const places = width * height;
  const state: Reaction = {
    cols: width,
    rows: height,
    a: new Float32Array(places).fill(1),
    b: new Float32Array(places),
    nextA: new Float32Array(places),
    nextB: new Float32Array(places),
    left: neighbors(width, -1, 1),
    right: neighbors(width, 1, 1),
    up: neighbors(height, -1, width),
    down: neighbors(height, 1, width),
    feed: ratio(params.feed, 0.037),
    kill: ratio(params.kill, 0.06),
  };
  const drops = REACTION_DROPS;
  for (let n = 0; n < drops; n += 1) {
    reactionDrop(state, seed, n, 3);
  }
  for (let i = 0; i < REACTION_WARM; i += 1) {
    reactionStep(state);
  }
  const heading = random(seed, drops * 2 + 1) * Math.PI * 2;
  const speed = ERASER.speed * REACTION_SCALE;
  const startX = random(seed, drops * 2 + 2) * width;
  const startY = random(seed, drops * 2 + 3) * height;
  const share = 1 / (REACTION_SCALE * REACTION_SCALE);
  let low = 1;
  let high = 0;
  let alive = 1;
  for (let f = 0; f < total; f += 1) {
    const cx = startX + Math.cos(heading) * speed * f;
    const cy = startY + Math.sin(heading) * speed * f;
    if (alive < 0.01) {
      reactionDrop(state, seed, drops + f, REACTION_SCALE * 2);
    }
    reactionErase(state, wrap(cx, width), wrap(cy, height), ERASER.radius * REACTION_SCALE);
    for (let i = 0; i < steps; i += 1) {
      reactionStep(state);
    }
    alive = 0;
    const out = f * cells;
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        let sum = 0;
        for (let sy = 0; sy < REACTION_SCALE; sy += 1) {
          const row = (y * REACTION_SCALE + sy) * width + x * REACTION_SCALE;
          for (let sx = 0; sx < REACTION_SCALE; sx += 1) {
            sum += state.b[row + sx] ?? 0;
          }
        }
        const mean = sum * share;
        light[out + y * cols + x] = mean;
        alive = Math.max(alive, mean);
        low = Math.min(low, mean);
        high = Math.max(high, mean);
      }
    }
  }
  stretchLight(light, low, high);
}

const JOIN_SHARE = 0.25;

export function simulate(
  kind: SimulationKind,
  lattice: DotMatrixLattice,
  frames: number,
  params: SimulationParams,
): Float32Array {
  const loop = Math.max(1, Math.round(frames));
  const join = Math.max(1, Math.round(loop * JOIN_SHARE));
  const cells = lattice.cols * lattice.rows;
  const board: Board = {
    cols: lattice.cols,
    rows: lattice.rows,
    cells,
    frames: loop,
    total: loop + join,
    seed: ratio(params.seed, 1),
    light: new Float32Array(cells * (loop + join)),
  };
  if (kind === "life") {
    lifeLight(board, params);
  } else if (kind === "sand") {
    sandLight(board, params);
  } else if (kind === "flock") {
    flockLight(board, lattice, params);
  } else {
    reactionLight(board, params);
  }
  const data = new Float32Array(lattice.count * loop);
  const { light } = board;
  for (let dot = 0; dot < lattice.count; dot += 1) {
    const c = (lattice.ys[dot] ?? 0) * lattice.cols + (lattice.xs[dot] ?? 0);
    const row = dot * loop;
    for (let f = 0; f < loop; f += 1) {
      const head = light[f * cells + c] ?? 0;
      if (f < join) {
        const tail = light[(loop + f) * cells + c] ?? 0;
        data[row + f] = clamp01(mix(tail, head, smoothStep(0, 1, (f + 1) / (join + 1))));
      } else {
        data[row + f] = clamp01(head);
      }
    }
  }
  return data;
}
