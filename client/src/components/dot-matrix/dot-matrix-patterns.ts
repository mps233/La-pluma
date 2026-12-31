import type { SceneField, SceneForm, ScenePattern, SceneRef, SceneValue } from "./dot-matrix-scene";

const TAU = Math.PI * 2;

function ref(name: SceneRef): SceneValue {
  return { fn: "ref", name };
}

const T = ref("t");
const UNIT = ref("unit");
const WIDTH = ref("width");
const HEIGHT = ref("height");

function add(...of: SceneValue[]): SceneValue {
  return { fn: "add", of };
}
function mul(...of: SceneValue[]): SceneValue {
  return { fn: "mul", of };
}
function sub(a: SceneValue, b: SceneValue): SceneValue {
  return { fn: "sub", a, b };
}
function div(a: SceneValue, b: SceneValue): SceneValue {
  return { fn: "div", a, b };
}
function sin(of: SceneValue): SceneValue {
  return { fn: "sin", of };
}
function cos(of: SceneValue): SceneValue {
  return { fn: "cos", of };
}
function keys(
  stops: readonly (readonly [number, number])[],
  ease: "inOut" | "out" = "inOut",
): SceneValue {
  return { fn: "keys", stops, ease };
}

function orbiting(size: SceneValue, radius: SceneValue, angle: SceneValue): SceneForm {
  return {
    form: "place",
    of: { form: "circle", radius: size },
    x: mul(sin(angle), radius),
    y: mul(-1, cos(angle), radius),
  };
}

type PaintExtra = Omit<Extract<SceneField, { op: "paint" }>, "op" | "form">;

function fitted(form: SceneForm, extra: PaintExtra = {}): SceneField {
  return { op: "fit", of: { op: "paint", form, ...extra } };
}

function trail(of: SceneField, length: number, samples: number): SceneField {
  return { op: "trail", of, length, samples };
}

function coverage(d: SceneValue): SceneValue {
  return { fn: "clamp", of: sub(0.75, div(d, UNIT)) };
}

const orbit: ScenePattern = {
  duration: 1400,
  light: {
    op: "fit",
    of: trail(
      {
        op: "paint",
        form: {
          form: "repeat",
          count: 2,
          of: orbiting(0.17, 0.62, add({ fn: "spin", turns: 1 }, mul(ref("i"), Math.PI))),
        },
      },
      0.3,
      8,
    ),
  },
};

const GROWTH = 3.9;
const SWEEP = keys([
  [0, 0.5],
  [0.5, 0.5 + GROWTH],
  [1, 0.5],
]);
const TAIL = add(
  mul(T, TAU * 2 - GROWTH),
  keys([
    [0, 0],
    [0.5, 0],
    [1, GROWTH],
  ]),
);
const spinner: ScenePattern = {
  duration: 1600,
  light: fitted({
    form: "arc",
    radius: 0.62,
    start: add(TAIL, mul(SWEEP, 0.5)),
    sweep: SWEEP,
    width: 0.26,
  }),
};

function ringAt(offset: number): SceneField {
  const k: SceneValue = { fn: "mod", a: add(T, offset), b: 1 };
  return {
    op: "paint",
    form: { form: "arc", radius: add(0.08, mul(k, 0.92)), start: 0, sweep: TAU, width: 0.3 },
    light: { fn: "pow", a: sub(1, k), b: 0.8 },
  };
}

const pulse: ScenePattern = {
  duration: 1800,
  light: { op: "fit", of: { op: "brightest", of: [ringAt(0), ringAt(0.5)] } },
};

const breathe: ScenePattern = {
  duration: 2400,
  light: fitted(
    { form: "circle", radius: { fn: "pulse", low: 0.22, high: 0.62 } },
    { light: { fn: "pulse", low: 0.45, high: 1 }, glow: 1.2 },
  ),
};

const BEHIND: SceneValue = { fn: "mod", a: sub(mul(T, TAU), ref("angle")), b: TAU };

const radar: ScenePattern = {
  duration: 2000,
  light: {
    op: "fit",
    of: {
      op: "light",
      value: mul(
        { fn: "clamp", of: add(0.5, div(sub(0.95, ref("r")), UNIT)) },
        {
          fn: "max",
          of: [
            coverage(mul({ fn: "min", of: [BEHIND, sub(TAU, BEHIND)] }, ref("r"))),
            mul(0.7, {
              fn: "pow",
              a: { fn: "clamp", of: sub(1, div(BEHIND, Math.PI * 0.9)) },
              b: 3,
            }),
          ],
        },
      ),
    },
  },
};

const wave: ScenePattern = {
  duration: 1800,
  light: {
    op: "light",
    value: coverage(
      sub(
        {
          fn: "abs",
          of: sub(
            ref("v"),
            mul({ fn: "max", of: [HEIGHT, UNIT] }, 0.7, sin(sub(mul(ref("u"), 2.6), mul(T, TAU)))),
          ),
        },
        mul(UNIT, 0.45),
      ),
    ),
  },
};

const DROP: SceneValue = {
  fn: "mod",
  a: add(mul(T, add(1, { fn: "floor", of: mul(ref("seed"), 2) })), ref("seed")),
  b: 1,
};

const rain: ScenePattern = {
  duration: 1600,
  light: trail(
    {
      op: "particles",
      count: 7,
      x: sub(
        mul({ fn: "floor", of: add(0.5, mul(div(ref("i"), 6), 2, div(WIDTH, UNIT))) }, UNIT),
        WIDTH,
      ),
      y: add(sub(-0.5, HEIGHT), mul(DROP, add(mul(HEIGHT, 2), 1))),
      size: mul(UNIT, 0.4),
    },
    0.08,
    5,
  ),
};

const FILLED: SceneValue = sub(
  mul(ref("input"), add(mul(WIDTH, 2), UNIT)),
  add(WIDTH, mul(UNIT, 0.5)),
);

const progress: ScenePattern = {
  duration: 1600,
  input: 33,
  light: {
    op: "brightest",
    of: [
      { op: "light", value: coverage(sub(ref("u"), FILLED)) },
      { op: "gain", of: { op: "sparkle", density: 0.12, speed: 2 }, by: 0.35 },
    ],
  },
};

const progressRing: ScenePattern = {
  duration: 1600,
  input: 33,
  light: fitted(
    {
      form: "arc",
      radius: 0.66,
      start: mul(ref("input"), Math.PI),
      sweep: mul(ref("input"), TAU),
      width: 0.24,
    },
    { light: add(0.75, mul(0.25, { fn: "pulse", low: 0, high: 1, beats: 2 })) },
  ),
};

const check: ScenePattern = {
  duration: 900,
  once: true,
  outcome: "success",
  light: fitted(
    {
      form: "polyline",
      points: [
        [-0.58, 0.02],
        [-0.16, 0.44],
        [0.6, -0.42],
      ],
      width: 0.27,
      upTo: keys(
        [
          [0.05, 0],
          [0.55, 1],
        ],
        "out",
      ),
    },
    {
      light: keys([
        [0, 0.75],
        [0.55, 1],
        [1, 0.92],
      ]),
      glow: 0.5,
    },
  ),
};

const LATE: SceneValue = { fn: "max", of: [0, sub(T, 0.6)] };

function stroke(
  a: readonly [number, number],
  b: readonly [number, number],
  from: number,
  to: number,
): SceneForm {
  return {
    form: "polyline",
    points: [a, b],
    width: 0.27,
    upTo: keys(
      [
        [from, 0],
        [to, 1],
      ],
      "out",
    ),
  };
}

const cross: ScenePattern = {
  duration: 900,
  once: true,
  outcome: "failure",
  light: fitted(
    {
      form: "place",
      x: mul(sin(mul(LATE, 40)), 0.12, sub(1, { fn: "ease", name: "out", of: div(LATE, 0.4) })),
      of: {
        form: "union",
        of: [
          stroke([-0.5, -0.5], [0.5, 0.5], 0.05, 0.35),
          stroke([0.5, -0.5], [-0.5, 0.5], 0.3, 0.6),
        ],
      },
    },
    { glow: 0.5 },
  ),
};

export const DOT_MATRIX_PATTERNS = {
  orbit,
  spinner,
  pulse,
  breathe,
  radar,
  wave,
  rain,
  progress,
  progressRing,
  check,
  cross,
} as const satisfies Readonly<Record<string, ScenePattern>>;

export type DotMatrixPatternName = keyof typeof DOT_MATRIX_PATTERNS;

export const DOT_MATRIX_PATTERN_NAMES = Object.keys(DOT_MATRIX_PATTERNS).filter(
  (name): name is DotMatrixPatternName => name in DOT_MATRIX_PATTERNS,
);

export function patternOf(pattern: DotMatrixPatternName | ScenePattern): ScenePattern {
  return typeof pattern === "string" ? DOT_MATRIX_PATTERNS[pattern] : pattern;
}
