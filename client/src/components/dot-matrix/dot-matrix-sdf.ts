import { clamp01, wrap } from "./dot-matrix-field";

export type Point = readonly [number, number];

export function angleOf(u: number, v: number): number {
  return Math.atan2(u, -v);
}

function sdSegment(x: number, y: number, [ax, ay]: Point, [bx, by]: Point): number {
  const px = x - ax;
  const py = y - ay;
  const dx = bx - ax;
  const dy = by - ay;
  const along = clamp01((px * dx + py * dy) / (dx * dx + dy * dy || 1));
  return Math.hypot(px - dx * along, py - dy * along);
}

function lengthOf(points: readonly Point[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    if (a !== undefined && b !== undefined) {
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  return total;
}

export function sdPolyline(x: number, y: number, points: readonly Point[], upTo: number): number {
  let left = lengthOf(points) * clamp01(upTo);
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length && left > 0; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    if (a === undefined || b === undefined) {
      break;
    }
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const share = Math.min(1, left / (length || 1));
    nearest = Math.min(
      nearest,
      sdSegment(x, y, a, [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]),
    );
    left -= length;
  }
  return nearest;
}

export function sdArc(x: number, y: number, radius: number, start: number, sweep: number): number {
  const half = Math.min(Math.abs(sweep), Math.PI * 2) / 2;
  const angle = wrap(angleOf(x, y) - start + Math.PI, Math.PI * 2) - Math.PI;
  if (Math.abs(angle) <= half) {
    return Math.abs(Math.hypot(x, y) - radius);
  }
  const end = start + Math.sign(angle) * half;
  return Math.hypot(x - Math.sin(end) * radius, y + Math.cos(end) * radius);
}
