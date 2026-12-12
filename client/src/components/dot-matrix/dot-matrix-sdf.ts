import { clamp01, wrap } from "./dot-matrix-field";


export type Point = readonly [number, number];

export function angleOf(u: number, v: number): number {
  return Math.atan2(u, -v);
}

export function sdBox(x: number, y: number, w: number, h: number, r: number): number {
  const qx = Math.abs(x) - w + r;
  const qy = Math.abs(y) - h + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

export function sdSegment(x: number, y: number, [ax, ay]: Point, [bx, by]: Point): number {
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

export function pointAlong(points: readonly Point[], k: number, closed: boolean): Point {
  const path = closed && points[0] !== undefined ? [...points, points[0]] : points;
  let left = lengthOf(path) * wrap(k, 1);
  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1];
    const b = path[index];
    if (a === undefined || b === undefined) {
      break;
    }
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= length) {
      const share = left / (length || 1);
      return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
    }
    left -= length;
  }
  return path.at(-1) ?? [0, 0];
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

export function sdPolygon(x: number, y: number, sides: number, radius: number): number {
  const wedge = (Math.PI * 2) / Math.max(3, sides);
  const angle = wrap(angleOf(x, y), wedge) - wedge / 2;
  return Math.hypot(x, y) * Math.cos(angle) - radius * Math.cos(wedge / 2);
}

export function sdStar(x: number, y: number, tips: number, radius: number, depth: number): number {
  const wedge = (Math.PI * 2) / Math.max(2, tips);
  const angle = Math.abs(wrap(angleOf(x, y) + wedge / 2, wedge) - wedge / 2);
  const r = Math.hypot(x, y);
  const px = Math.sin(angle) * r;
  const py = Math.cos(angle) * r;
  const notch: Point = [Math.sin(wedge / 2) * radius * depth, Math.cos(wedge / 2) * radius * depth];
  const d = sdSegment(px, py, [0, radius], notch);
  const side = px * (notch[1] - radius) - (py - radius) * notch[0];
  return side > 0 ? -d : d;
}

export function smoothMin(a: number, b: number, k: number): number {
  const h = clamp01(0.5 + (0.5 * (b - a)) / (k || 1e-6));
  return b + (a - b) * h - k * h * (1 - h);
}
