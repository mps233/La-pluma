export type DotForm =
  | Readonly<{ kind: "box"; corner: number; soft?: boolean }>
  | Readonly<{ kind: "ring"; width: number }>
  | Readonly<{ kind: "polygon"; points: readonly (readonly [number, number])[] }>;

export const DOT_MATRIX_DOTS = [
  "round",
  "square",
  "pixel",
  "triangle",
  "diamond",
  "star",
  "plus",
  "ring",
  "dash",
] as const;

export type DotMatrixDot = (typeof DOT_MATRIX_DOTS)[number];

function starPoints(tips: number, depth: number): (readonly [number, number])[] {
  return Array.from({ length: tips * 2 }, (_, index) => {
    const angle = (index * Math.PI) / tips;
    const r = index % 2 === 0 ? 0.5 : 0.5 * depth;
    return [0.5 + Math.sin(angle) * r, 0.52 - Math.cos(angle) * r] as const;
  });
}

export const DOTS: Readonly<Record<DotMatrixDot, Readonly<{ form: DotForm; fill: number }>>> = {
  round: { form: { kind: "box", corner: 0.5 }, fill: 0.7 },
  square: { form: { kind: "box", corner: 0.28 }, fill: 0.78 },
  pixel: { form: { kind: "box", corner: 0.12, soft: true }, fill: 0.86 },
  triangle: {
    form: {
      kind: "polygon",
      points: [
        [0.5, 0.06],
        [0.98, 0.9],
        [0.02, 0.9],
      ],
    },
    fill: 0.9,
  },
  diamond: {
    form: {
      kind: "polygon",
      points: [
        [0.5, 0],
        [1, 0.5],
        [0.5, 1],
        [0, 0.5],
      ],
    },
    fill: 0.86,
  },
  star: { form: { kind: "polygon", points: starPoints(5, 0.46) }, fill: 0.98 },
  plus: {
    form: {
      kind: "polygon",
      points: [
        [0.34, 0],
        [0.66, 0],
        [0.66, 0.34],
        [1, 0.34],
        [1, 0.66],
        [0.66, 0.66],
        [0.66, 1],
        [0.34, 1],
        [0.34, 0.66],
        [0, 0.66],
        [0, 0.34],
        [0.34, 0.34],
      ],
    },
    fill: 0.82,
  },
  ring: { form: { kind: "ring", width: 0.3 }, fill: 0.78 },
  dash: {
    form: {
      kind: "polygon",
      points: [
        [0, 0.34],
        [1, 0.34],
        [1, 0.66],
        [0, 0.66],
      ],
    },
    fill: 0.84,
  },
};

export function polygonOf(
  points: readonly (readonly [number, number])[],
  size: number | "%",
): string {
  return points
    .map(([x, y]) => {
      return size === "%"
        ? `${(x * 100).toFixed(1)}% ${(y * 100).toFixed(1)}%`
        : `${(x * size).toFixed(2)},${(y * size).toFixed(2)}`;
    })
    .join(size === "%" ? ", " : " ");
}
