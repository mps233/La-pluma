import { EASE, valueAtStops } from "./dot-matrix-ease";
import {
  clamp01,
  hash,
  mix,
  noise,
  smoothStep,
  wrap,
  type SampleContext,
} from "./dot-matrix-field";
import { DOT_FONTS, glyphOf } from "./dot-matrix-font";
import { loadImageSamples, sampleImage, type ImageSamples } from "./dot-matrix-image";
import type { DotMatrixLattice } from "./dot-matrix-lattice";
import type {
  FIELD_SPEC,
  FORM_SPEC,
  SceneField,
  SceneForm,
  ScenePattern,
  SceneRef,
  SceneValue,
  VALUE_SPEC,
} from "./dot-matrix-scene";
import {
  angleOf,
  pointAlong,
  sdArc,
  sdBox,
  sdPolygon,
  sdPolyline,
  sdSegment,
  sdStar,
  smoothMin,
} from "./dot-matrix-sdf";
import { simulate, type SimulationKind, type SimulationParams } from "./dot-matrix-simulate";

export type Sampler = (context: SampleContext) => number;
type FormSampler = (context: SampleContext, x: number, y: number) => number;

export type Program = Readonly<{
  light: Sampler;
  scale: Sampler | undefined;
  angle: Sampler | undefined;
  tint: Sampler | undefined;
  prepare: (lattice: DotMatrixLattice, frames: number) => void;
  ready: Promise<void>;
}>;

type Kit = {
  value: (node: SceneValue) => Sampler;
  form: (node: SceneForm) => FormSampler;
  field: (node: SceneField) => Sampler;
  prepares: ((lattice: DotMatrixLattice, frames: number) => void)[];
  loads: Promise<void>[];
};

type ValueNodes = { [Name in keyof typeof VALUE_SPEC]: Extract<SceneValue, { fn: Name }> };
type FormNodes = { [Name in keyof typeof FORM_SPEC]: Extract<SceneForm, { form: Name }> };
type FieldNodes = { [Name in keyof typeof FIELD_SPEC]: Extract<SceneField, { op: Name }> };

const TAU = Math.PI * 2;

const REFS: Readonly<Record<SceneRef, (context: SampleContext) => number>> = {
  t: (context) => context.t,
  input: (context) => context.input,
  u: (context) => context.u,
  v: (context) => context.v,
  r: (context) => Math.hypot(context.u, context.v),
  angle: (context) => wrap(angleOf(context.u, context.v), TAU),
  width: (context) => context.width,
  height: (context) => context.height,
  unit: (context) => context.unit,
  index: (context) => context.index,
  seed: (context) => context.seed,
  i: (context) => context.i,
  count: (context) => context.count,
  col: (context) => context.col,
  row: (context) => context.row,
};

function fold(
  samplers: readonly Sampler[],
  start: number,
  join: (a: number, b: number) => number,
): Sampler {
  return (context) => {
    let total = start;
    for (const sampler of samplers) {
      total = join(total, sampler(context));
    }
    return total;
  };
}

function unary(kit: Kit, node: SceneValue, math: (x: number) => number): Sampler {
  const of = kit.value(node);
  return (context) => math(of(context));
}

function binary(
  kit: Kit,
  a: SceneValue,
  b: SceneValue,
  math: (x: number, y: number) => number,
): Sampler {
  const left = kit.value(a);
  const right = kit.value(b);
  return (context) => math(left(context), right(context));
}

const VALUES: { [Name in keyof ValueNodes]: (node: ValueNodes[Name], kit: Kit) => Sampler } = {
  keys: (node) => {
    const ease = EASE[node.ease ?? "inOut"];
    return (context) => valueAtStops(node.stops, ease, context.t);
  },
  spin: (node, kit) => {
    const offset = kit.value(node.offset ?? 0);
    return (context) => context.t * TAU * node.turns + offset(context);
  },
  pulse: (node, kit) => {
    const low = kit.value(node.low);
    const high = kit.value(node.high);
    const phase = kit.value(node.phase ?? 0);
    const beats = node.beats ?? 1;
    return (context) => {
      const k = 0.5 - Math.cos(TAU * (context.t * beats + phase(context))) / 2;
      return mix(low(context), high(context), k);
    };
  },
  ref: (node) => REFS[node.name],
  add: (node, kit) => fold(node.of.map(kit.value), 0, (a, b) => a + b),
  mul: (node, kit) => fold(node.of.map(kit.value), 1, (a, b) => a * b),
  min: (node, kit) => fold(node.of.map(kit.value), Number.POSITIVE_INFINITY, Math.min),
  max: (node, kit) => fold(node.of.map(kit.value), Number.NEGATIVE_INFINITY, Math.max),
  sub: (node, kit) => binary(kit, node.a, node.b, (a, b) => a - b),
  div: (node, kit) => binary(kit, node.a, node.b, (a, b) => (b === 0 ? 0 : a / b)),
  pow: (node, kit) => binary(kit, node.a, node.b, (a, b) => Math.abs(a) ** b),
  mod: (node, kit) => binary(kit, node.a, node.b, (a, b) => (b === 0 ? 0 : wrap(a, b))),
  sin: (node, kit) => unary(kit, node.of, Math.sin),
  cos: (node, kit) => unary(kit, node.of, Math.cos),
  abs: (node, kit) => unary(kit, node.of, Math.abs),
  exp: (node, kit) => unary(kit, node.of, Math.exp),
  floor: (node, kit) => unary(kit, node.of, Math.floor),
  clamp: (node, kit) => unary(kit, node.of, clamp01),
  hash: (node, kit) => unary(kit, node.of, hash),
  mix: (node, kit) => {
    const from = kit.value(node.from);
    const to = kit.value(node.to);
    const k = kit.value(node.k);
    return (context) => mix(from(context), to(context), k(context));
  },
  smooth: (node, kit) => {
    const from = kit.value(node.from);
    const to = kit.value(node.to);
    const of = kit.value(node.of);
    return (context) => smoothStep(from(context), to(context), of(context));
  },
  ease: (node, kit) => {
    const curve = EASE[node.name];
    return unary(kit, node.of, (x) => curve(clamp01(x)));
  },
  noise: (node, kit) => {
    const x = kit.value(node.x);
    const y = kit.value(node.y);
    const z = kit.value(node.z);
    return (context) => noise(x(context), y(context), z(context), node.period ?? 0);
  },
};

function forms(kit: Kit, list: readonly SceneForm[]): FormSampler[] {
  return list.map(kit.form);
}

const FORMS: { [Name in keyof FormNodes]: (node: FormNodes[Name], kit: Kit) => FormSampler } = {
  circle: (node, kit) => {
    const radius = kit.value(node.radius);
    return (context, x, y) => Math.hypot(x, y) - radius(context);
  },
  box: (node, kit) => {
    const w = kit.value(node.w);
    const h = kit.value(node.h);
    const r = kit.value(node.r ?? 0);
    return (context, x, y) => sdBox(x, y, w(context), h(context), r(context));
  },
  segment: (node, kit) => {
    const [x1, y1, x2, y2, width] = [node.x1, node.y1, node.x2, node.y2, node.width].map(kit.value);
    return (context, x, y) => {
      const a = [x1?.(context) ?? 0, y1?.(context) ?? 0] as const;
      const b = [x2?.(context) ?? 0, y2?.(context) ?? 0] as const;
      return sdSegment(x, y, a, b) - (width?.(context) ?? 0) / 2;
    };
  },
  polyline: (node, kit) => {
    const width = kit.value(node.width);
    const upTo = kit.value(node.upTo ?? 1);
    return (context, x, y) => sdPolyline(x, y, node.points, upTo(context)) - width(context) / 2;
  },
  dot: (node, kit) => {
    const radius = kit.value(node.radius);
    const at = kit.value(node.at);
    const closed = node.closed === true;
    const stretch = node.stretch === true;
    return (context, x, y) => {
      const [px, py] = pointAlong(node.along, at(context), closed);
      const sx = stretch ? px * context.width : px;
      const sy = stretch ? py * context.height : py;
      return Math.hypot(x - sx, y - sy) - radius(context);
    };
  },
  arc: (node, kit) => {
    const [radius, start, sweep, width] = [node.radius, node.start, node.sweep, node.width].map(
      kit.value,
    );
    return (context, x, y) => {
      const d = sdArc(x, y, radius?.(context) ?? 0, start?.(context) ?? 0, sweep?.(context) ?? 0);
      return d - (width?.(context) ?? 0) / 2;
    };
  },
  polygon: (node, kit) => {
    const radius = kit.value(node.radius);
    return (context, x, y) => sdPolygon(x, y, node.sides, radius(context));
  },
  star: (node, kit) => {
    const radius = kit.value(node.radius);
    const depth = kit.value(node.depth ?? 0.45);
    return (context, x, y) => sdStar(x, y, node.tips, radius(context), depth(context));
  },
  cross: (node, kit) => {
    const size = kit.value(node.size);
    const width = kit.value(node.width);
    return (context, x, y) => {
      const arm = size(context);
      const half = width(context) / 2;
      return Math.min(sdBox(x, y, arm, half, half), sdBox(x, y, half, arm, half));
    };
  },
  union: (node, kit) => {
    const list = forms(kit, node.of);
    return (context, x, y) => {
      let d = Number.POSITIVE_INFINITY;
      for (const each of list) {
        d = Math.min(d, each(context, x, y));
      }
      return d;
    };
  },
  smoothUnion: (node, kit) => {
    const list = forms(kit, node.of);
    const k = kit.value(node.k);
    return (context, x, y) => {
      const soft = k(context);
      let d = Number.POSITIVE_INFINITY;
      for (const each of list) {
        const next = each(context, x, y);
        d = d === Number.POSITIVE_INFINITY ? next : smoothMin(d, next, soft);
      }
      return d;
    };
  },
  subtract: (node, kit) => {
    const a = kit.form(node.a);
    const b = kit.form(node.b);
    return (context, x, y) => Math.max(a(context, x, y), -b(context, x, y));
  },
  morph: (node, kit) => {
    const a = kit.form(node.a);
    const b = kit.form(node.b);
    const k = kit.value(node.k);
    return (context, x, y) => mix(a(context, x, y), b(context, x, y), k(context));
  },
  cycle: (node, kit) => {
    const list = forms(kit, node.of);
    const hold = node.hold ?? 0.45;
    return (context, x, y) => {
      const stage = context.t * list.length;
      const from = Math.floor(stage);
      const k = EASE.inOut(smoothStep(hold, 1, stage - from));
      const a = list[from % list.length];
      const b = list[(from + 1) % list.length];
      return mix(a?.(context, x, y) ?? 1, b?.(context, x, y) ?? 1, k);
    };
  },
  outline: (node, kit) => {
    const of = kit.form(node.of);
    const width = kit.value(node.width);
    return (context, x, y) => Math.abs(of(context, x, y)) - width(context) / 2;
  },
  place: (node, kit) => {
    const of = kit.form(node.of);
    const [px, py, angle, scale] = [node.x ?? 0, node.y ?? 0, node.angle ?? 0, node.scale ?? 1].map(
      kit.value,
    );
    return (context, x, y) => {
      const grown = scale?.(context) ?? 1;
      const s = grown === 0 ? 1 : grown;
      const turn = angle?.(context) ?? 0;
      const dx = (x - (px?.(context) ?? 0)) / s;
      const dy = (y - (py?.(context) ?? 0)) / s;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      return of(context, dx * cos + dy * sin, -dx * sin + dy * cos) * s;
    };
  },
  repeat: (node, kit) => {
    const of = kit.form(node.of);
    return (context, x, y) => {
      const saved = [context.i, context.count, context.seed] as const;
      let d = Number.POSITIVE_INFINITY;
      for (let copy = 0; copy < node.count; copy += 1) {
        context.i = copy;
        context.count = node.count;
        context.seed = hash(copy + 1);
        d = Math.min(d, of(context, x, y));
      }
      [context.i, context.count, context.seed] = saved;
      return d;
    };
  },
};

function atTime(context: SampleContext, t: number, sample: Sampler): number {
  const saved = context.t;
  context.t = t;
  const light = sample(context);
  context.t = saved;
  return light;
}

function simulationField(kind: SimulationKind, params: SimulationParams, kit: Kit): Sampler {
  const baked = new Map<string, Float32Array>();
  kit.prepares.push((lattice, frames) => {
    const key = `${lattice.key}:${frames}`;
    if (!baked.has(key)) {
      baked.set(key, simulate(kind, lattice, frames, params));
    }
  });
  return (context) => {
    const data =
      context.lattice === undefined
        ? undefined
        : baked.get(`${context.lattice.key}:${context.frames}`);
    const frame = Math.round(wrap(context.t, 1) * context.frames) % context.frames;
    return data?.[context.index * context.frames + frame] ?? 0;
  };
}

function imageField(sources: readonly string[], invert: boolean, kit: Kit): Sampler {
  const images: (ImageSamples | undefined)[] = sources.map(() => undefined);
  kit.loads.push(
    Promise.all(
      sources.map(async (src, place) => {
        images[place] = await loadImageSamples(src);
      }),
    ).then(() => undefined),
  );
  return (context) => {
    const image = images[Math.floor(wrap(context.t, 1) * images.length) % images.length];
    const light = image === undefined ? 0 : sampleImage(image, context);
    return invert ? 1 - light : light;
  };
}

const GRAPHEMES = new Intl.Segmenter();

const FIELDS: { [Name in keyof FieldNodes]: (node: FieldNodes[Name], kit: Kit) => Sampler } = {
  paint: (node, kit) => {
    const form = kit.form(node.form);
    const light = kit.value(node.light ?? 1);
    const glow = node.glow ?? 0;
    const bold = node.bold ?? 0.25;
    return (context) => {
      const d = form(context, context.u, context.v) / context.unit - bold;
      const fill = clamp01(0.5 - d);
      const halo = glow > 0 && d > 0 ? Math.exp(-d / glow) * 0.45 : 0;
      return Math.max(fill, halo) * light(context);
    };
  },
  light: (node, kit) => {
    const value = kit.value(node.value);
    return (context) => clamp01(value(context));
  },
  trail: (node, kit) => {
    const of = kit.field(node.of);
    const length = node.length ?? 0.12;
    const samples = Math.max(1, node.samples ?? 6);
    return (context) => {
      let light = of(context);
      for (let step = 1; step <= samples; step += 1) {
        const back = atTime(context, wrap(context.t - (length * step) / samples, 1), of);
        light = Math.max(light, back * (1 - step / (samples + 1)) ** 1.6);
      }
      return light;
    };
  },
  brightest: (node, kit) => fold(node.of.map(kit.field), 0, Math.max),
  sum: (node, kit) => {
    const total = fold(node.of.map(kit.field), 0, (a, b) => a + b);
    return (context) => clamp01(total(context));
  },
  gain: (node, kit) => {
    const of = kit.field(node.of);
    const by = kit.value(node.by);
    return (context) => clamp01(of(context) * by(context));
  },
  fit: (node, kit) => {
    const of = kit.field(node.of);
    return (context) => {
      const scale = Math.min(context.width, context.height) || 1;
      const saved = [context.u, context.v, context.unit, context.width, context.height] as const;
      context.u /= scale;
      context.v /= scale;
      context.unit /= scale;
      context.width /= scale;
      context.height /= scale;
      const light = of(context);
      [context.u, context.v, context.unit, context.width, context.height] = saved;
      return light;
    };
  },
  time: (node, kit) => {
    const of = kit.field(node.of);
    const speed = kit.value(node.speed ?? 1);
    const offset = kit.value(node.offset ?? 0);
    return (context) => atTime(context, wrap(context.t * speed(context) + offset(context), 1), of);
  },
  sequence: (node, kit) => {
    const list = node.of.map(kit.field);
    const blend = node.blend ?? 0.15;
    return (context) => {
      const stage = wrap(context.t, 1) * list.length;
      const from = Math.floor(stage) % list.length;
      const local = stage - Math.floor(stage);
      const now = atTime(context, local, list[from] ?? (() => 0));
      if (blend <= 0 || local < 1 - blend) {
        return now;
      }
      const next = atTime(context, 0, list[(from + 1) % list.length] ?? (() => 0));
      return mix(now, next, smoothStep(1 - blend, 1, local));
    };
  },
  particles: (node, kit) => {
    const [x, y, size, light] = [node.x, node.y, node.size, node.light ?? 1].map(kit.value);
    return (context) => {
      const saved = [context.i, context.count, context.seed] as const;
      let total = 0;
      for (let copy = 0; copy < node.count; copy += 1) {
        context.i = copy;
        context.count = node.count;
        context.seed = hash(copy + 1);
        const px = x?.(context) ?? 0;
        const py = y?.(context) ?? 0;
        const d =
          (Math.hypot(context.u - px, context.v - py) - (size?.(context) ?? 0)) / context.unit;
        total = Math.max(total, clamp01(0.5 - d) * (light?.(context) ?? 1));
      }
      [context.i, context.count, context.seed] = saved;
      return total;
    };
  },
  sparkle: (node) => {
    const density = node.density ?? 0.15;
    const speed = Math.max(1, Math.round(node.speed ?? 2));
    return (context) => {
      const beat = context.t * speed + hash(context.index + 7);
      const round = Math.floor(beat);
      const lit = hash(context.index * 3 + wrap(round, speed)) < density;
      return lit ? Math.sin((beat - round) * Math.PI) ** 2 : 0;
    };
  },
  text: (node, kit) => {
    const font = DOT_FONTS[node.font ?? "5x7"];
    const chars = Array.from(GRAPHEMES.segment(node.text), (part) => part.segment);
    const advance = font.width + 1;
    const span = Math.max(0, chars.length * advance - 1);
    const x = kit.value(node.x ?? 0);
    const y = kit.value(node.y ?? 0);
    const scroll = node.scroll ?? 0;
    const litAt = (gx: number, gy: number) => {
      if (gx < 0 || gy < 0 || gy >= font.height || gx >= span) {
        return 0;
      }
      const glyph = glyphOf(font, chars[Math.floor(gx / advance)] ?? " ");
      return glyph[gy]?.[gx % advance] === "1" ? 1 : 0;
    };
    return (context) => {
      const cols = context.lattice?.cols ?? 1;
      const rows = context.lattice?.rows ?? 1;
      const left =
        scroll > 0 ? cols - wrap(context.t * scroll, 1) * (span + cols) : (cols - span) / 2;
      const gx = context.col - left - x(context);
      const gy = Math.round(context.row - (rows - font.height) / 2 - y(context));
      const base = Math.floor(gx);
      return mix(litAt(base, gy), litAt(base + 1, gy), gx - base);
    };
  },
  image: (node, kit) => imageField([node.src], node.invert === true, kit),
  frames: (node, kit) => imageField(node.src, node.invert === true, kit),
  life: (node, kit) => simulationField("life", node, kit),
  sand: (node, kit) => simulationField("sand", node, kit),
  flock: (node, kit) => simulationField("flock", node, kit),
  reaction: (node, kit) => simulationField("reaction", node, kit),
};

function compileValue<Name extends keyof ValueNodes>(
  name: Name,
  node: ValueNodes[Name],
  kit: Kit,
): Sampler {
  return VALUES[name](node, kit);
}
function compileForm<Name extends keyof FormNodes>(
  name: Name,
  node: FormNodes[Name],
  kit: Kit,
): FormSampler {
  return FORMS[name](node, kit);
}
function compileField<Name extends keyof FieldNodes>(
  name: Name,
  node: FieldNodes[Name],
  kit: Kit,
): Sampler {
  return FIELDS[name](node, kit);
}

function compileScene(scene: ScenePattern): Program {
  const kit: Kit = {
    value: (node: SceneValue) => {
      if (typeof node === "number") {
        return () => node;
      }
      return compileValue(node.fn, node, kit);
    },
    form: (node: SceneForm) => compileForm(node.form, node, kit),
    field: (node: SceneField) => compileField(node.op, node, kit),
    prepares: [],
    loads: [],
  };
  const optional = (node: SceneField | undefined) =>
    node === undefined ? undefined : kit.field(node);
  const program: Program = {
    light: kit.field(scene.light),
    scale: optional(scene.scale),
    angle: optional(scene.angle),
    tint: optional(scene.tint),
    prepare: (lattice, frames) => {
      for (const prepare of kit.prepares) {
        prepare(lattice, frames);
      }
    },
    ready: Promise.all(kit.loads).then(() => undefined),
  };
  return program;
}

const PROGRAMS = new WeakMap<ScenePattern, Program>();

export function programOf(scene: ScenePattern): Program {
  const hit = PROGRAMS.get(scene);
  if (hit !== undefined) {
    return hit;
  }
  const program = compileScene(scene);
  PROGRAMS.set(scene, program);
  return program;
}
