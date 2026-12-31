import { EASE, valueAtStops } from "./dot-matrix-ease";
import { clamp01, hash, mix, wrap, type SampleContext } from "./dot-matrix-field";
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
import { angleOf, sdArc, sdPolyline } from "./dot-matrix-sdf";

export type Sampler = (context: SampleContext) => number;
type FormSampler = (context: SampleContext, x: number, y: number) => number;

export type Program = Readonly<{
  light: Sampler;
  scale: Sampler | undefined;
  angle: Sampler | undefined;
  tint: Sampler | undefined;
}>;

type Kit = {
  value: (node: SceneValue) => Sampler;
  form: (node: SceneForm) => FormSampler;
  field: (node: SceneField) => Sampler;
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
  seed: (context) => context.seed,
  i: (context) => context.i,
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
  floor: (node, kit) => unary(kit, node.of, Math.floor),
  clamp: (node, kit) => unary(kit, node.of, clamp01),
  ease: (node, kit) => {
    const curve = EASE[node.name];
    return unary(kit, node.of, (x) => curve(clamp01(x)));
  },
};

const FORMS: { [Name in keyof FormNodes]: (node: FormNodes[Name], kit: Kit) => FormSampler } = {
  circle: (node, kit) => {
    const radius = kit.value(node.radius);
    return (context, x, y) => Math.hypot(x, y) - radius(context);
  },
  polyline: (node, kit) => {
    const width = kit.value(node.width);
    const upTo = kit.value(node.upTo ?? 1);
    return (context, x, y) => sdPolyline(x, y, node.points, upTo(context)) - width(context) / 2;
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
  union: (node, kit) => {
    const list = node.of.map(kit.form);
    return (context, x, y) => {
      let d = Number.POSITIVE_INFINITY;
      for (const each of list) {
        d = Math.min(d, each(context, x, y));
      }
      return d;
    };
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
    value: (node: SceneValue) => (typeof node === "number" ? () => node : compileValue(node.fn, node, kit)),
    form: (node: SceneForm) => compileForm(node.form, node, kit),
    field: (node: SceneField) => compileField(node.op, node, kit),
  };
  const optional = (node: SceneField | undefined) => (node === undefined ? undefined : kit.field(node));
  return {
    light: kit.field(scene.light),
    scale: optional(scene.scale),
    angle: optional(scene.angle),
    tint: optional(scene.tint),
  };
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
