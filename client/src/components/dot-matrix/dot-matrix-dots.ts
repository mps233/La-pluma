export type DotForm =
  | Readonly<{ kind: "box"; corner: number }>
  | Readonly<{ kind: "polygon"; points: readonly (readonly [number, number])[] }>;

export const DOT_MATRIX_DOTS = ["round", "square", "diamond"] as const;

export type DotMatrixDot = (typeof DOT_MATRIX_DOTS)[number];

export const DOTS: Readonly<Record<DotMatrixDot, Readonly<{ form: DotForm; fill: number }>>> = {
  round: { form: { kind: "box", corner: 0.5 }, fill: 0.7 },
  square: { form: { kind: "box", corner: 0.28 }, fill: 0.78 },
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
};

export function polygonOf(points: readonly (readonly [number, number])[], size: number | "%"): string {
  return points
    .map(([x, y]) =>
      size === "%" ? `${(x * 100).toFixed(1)}% ${(y * 100).toFixed(1)}%` : `${(x * size).toFixed(2)},${(y * size).toFixed(2)}`,
    )
    .join(size === "%" ? ", " : " ");
}
