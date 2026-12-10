const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();
export interface CornerShape { rx: number; ry: number; exponent: number; smoothing?: number; }
interface EdgeEase { p: number; a: number; b: number; along: number; across: number; }
interface Vec { x: number; y: number; }
const pt = (p: Vec) => `${fmt(p.x)} ${fmt(p.y)}`;
const polar = (c: Vec, a: number, l: number): Vec => ({ x: c.x + l * Math.cos(a), y: c.y + l * Math.sin(a) });
const edgeEase = (r: number, smoothing: number, room: number): EdgeEase => {
  const s = Math.max(0, Math.min(smoothing, room / r - 1)), a = (Math.PI / 4) * s, p = (1 + s) * r;
  const along = r * (1 - Math.sin(a)), across = r * (1 - Math.cos(a)), c = r * Math.tan(a / 2) * Math.cos(a);
  const b = Math.max(0, (p - c - along) / 3);
  return { p, a: 2 * b, b, along, across };
};
export const continuousRectPath = (x: number, y: number, width: number, height: number, radius: number, smoothing: number, leading = radius): string => {
  const w = Math.max(0, width), h = Math.max(0, height);
  if (w === 0 || h === 0) return "";
  const r = Math.max(0, Math.min(radius, w / 2, h / 2)), rl = Math.max(0, Math.min(leading, w / 2, h / 2));
  if (r < 1e-3 && rl < 1e-3) return `M ${fmt(x)} ${fmt(y)} H ${fmt(x + w)} V ${fmt(y + h)} H ${fmt(x)} Z`;
  const across = edgeEase(r, smoothing, w / 2), down = edgeEase(r, smoothing, h / 2);
  const acrossL = rl === r ? across : edgeEase(rl, smoothing, w / 2), downL = rl === r ? down : edgeEase(rl, smoothing, h / 2);
  const at = (k: Vec, u: Vec, du: number, v: Vec, dv: number) => `${fmt(k.x + u.x * du + v.x * dv)} ${fmt(k.y + u.y * du + v.y * dv)}`;
  const corner = (k: Vec, u: Vec, v: Vec, inc: EdgeEase, out: EdgeEase, rc: number) =>
    `L ${at(k, u, inc.p, v, 0)} C ${at(k, u, inc.p - inc.a, v, 0)} ${at(k, u, inc.p - inc.a - inc.b, v, 0)} ${at(k, u, inc.along, v, inc.across)} ` +
    `A ${fmt(rc)} ${fmt(rc)} 0 0 1 ${at(k, v, out.along, u, out.across)} C ${at(k, v, out.p - out.a - out.b, u, 0)} ${at(k, v, out.p - out.a, u, 0)} ${at(k, v, out.p, u, 0)} `;
  const right = x + w, bottom = y + h;
  return `M ${fmt(x + acrossL.p)} ${fmt(y)} ` +
    corner({ x: right, y }, { x: -1, y: 0 }, { x: 0, y: 1 }, across, down, r) +
    corner({ x: right, y: bottom }, { x: 0, y: -1 }, { x: -1, y: 0 }, down, across, r) +
    corner({ x, y: bottom }, { x: 1, y: 0 }, { x: 0, y: -1 }, acrossL, downL, rl) +
    corner({ x, y }, { x: 0, y: 1 }, { x: 1, y: 0 }, downL, acrossL, rl) + "Z";
};
const cornerPath = (cx: number, cy: number, c: CornerShape, from: number): string => {
  if (c.rx <= 0 || c.ry <= 0) return "";
  if (Math.abs(c.exponent - 2) < 1e-3) {
    const end = from + Math.PI / 2;
    return `A ${fmt(c.rx)} ${fmt(c.ry)} 0 0 1 ${fmt(cx + c.rx * Math.cos(end))} ${fmt(cy + c.ry * Math.sin(end))} `;
  }
  const power = 2 / c.exponent;
  let out = "";
  for (let i = 1; i <= 24; i++) {
    const a = from + (Math.PI / 2) * (i / 24), cos = Math.cos(a), sin = Math.sin(a);
    out += `L ${fmt(cx + c.rx * Math.sign(cos) * Math.abs(cos) ** power)} ${fmt(cy + c.ry * Math.sign(sin) * Math.abs(sin) ** power)} `;
  }
  return out;
};
export const roundedRectPath = (x: number, y: number, width: number, height: number, corner: CornerShape, leading = corner): string => {
  if ((corner.smoothing ?? 0) > 0) return continuousRectPath(x, y, width, height, corner.rx, corner.smoothing ?? 0, leading.rx);
  const w = Math.max(0, width), h = Math.max(0, height);
  if (w === 0 || h === 0) return "";
  const clampC = (k: CornerShape): CornerShape => ({ rx: Math.max(0, Math.min(k.rx, w / 2)), ry: Math.max(0, Math.min(k.ry, h / 2)), exponent: k.exponent });
  const c = clampC(corner), l = leading === corner ? c : clampC(leading), r = x + w, b = y + h;
  return `M ${fmt(x + l.rx)} ${fmt(y)} L ${fmt(r - c.rx)} ${fmt(y)} ` + cornerPath(r - c.rx, y + c.ry, c, -Math.PI / 2) +
    `L ${fmt(r)} ${fmt(b - c.ry)} ` + cornerPath(r - c.rx, b - c.ry, c, 0) +
    `L ${fmt(x + l.rx)} ${fmt(b)} ` + cornerPath(x + l.rx, b - l.ry, l, Math.PI / 2) +
    `L ${fmt(x)} ${fmt(y + l.ry)} ` + cornerPath(x + l.rx, y + l.ry, l, Math.PI) + "Z";
};
export const capsulePath = (x: number, y: number, width: number, height: number, smoothing = 0): string => {
  const r = Math.min(width, height) / 2;
  return roundedRectPath(x, y, width, height, { rx: r, ry: r, exponent: 2, smoothing });
};
interface Circle extends Vec { r: number; }
export const bridgePath = (a: Circle, b: Circle, o: { handleSize: number; spread: number; maxGap: number; power?: number }): string => {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  if (a.r <= 0 || b.r <= 0 || d <= Math.abs(a.r - b.r)) return "";
  const gap = d - a.r - b.r;
  if (gap >= o.maxGap) return "";
  const v = o.spread * (1 - Math.max(0, gap) / o.maxGap) ** (o.power ?? 1.5);
  if (v <= 1e-4) return "";
  const acosClamped = (x: number) => Math.acos(Math.min(1, Math.max(-1, x)));
  let u1 = 0, u2 = 0;
  if (d < a.r + b.r) {
    u1 = acosClamped((a.r * a.r + d * d - b.r * b.r) / (2 * a.r * d));
    u2 = acosClamped((b.r * b.r + d * d - a.r * a.r) / (2 * b.r * d));
  }
  const between = Math.atan2(dy, dx), maxS = acosClamped((a.r - b.r) / d);
  const a1 = between + u1 + (maxS - u1) * v, a2 = between - u1 - (maxS - u1) * v;
  const a3 = between + Math.PI - u2 - (Math.PI - u2 - maxS) * v, a4 = between - Math.PI + u2 + (Math.PI - u2 - maxS) * v;
  const p1 = polar(a, a1, a.r), p2 = polar(a, a2, a.r), p3 = polar(b, a3, b.r), p4 = polar(b, a4, b.r), total = a.r + b.r;
  const handle = Math.min(v * o.handleSize, Math.hypot(p1.x - p3.x, p1.y - p3.y) / total) * Math.min(1, (d * 2) / total);
  return `M ${pt(p1)} C ${pt(polar(p1, a1 - Math.PI / 2, a.r * handle))} ${pt(polar(p3, a3 + Math.PI / 2, b.r * handle))} ${pt(p3)} ` +
    `L ${pt(p4)} C ${pt(polar(p4, a4 - Math.PI / 2, b.r * handle))} ${pt(polar(p2, a2 + Math.PI / 2, a.r * handle))} ${pt(p2)} Z`;
};
export const cuspPath = (c: Circle, toward: Vec, length: number, base = 0.5): string => {
  if (c.r <= 0 || Math.hypot(toward.x - c.x, toward.y - c.y) < 1e-6 || length < 0.01) return "";
  const aim = Math.atan2(toward.y - c.y, toward.x - c.x), tip = polar(c, aim, c.r + length);
  return `M ${pt(polar(c, aim + base, c.r))} Q ${pt(polar(c, aim + base * 0.25, c.r))} ${pt(tip)} Q ${pt(polar(c, aim - base * 0.25, c.r))} ${pt(polar(c, aim - base, c.r))} L ${pt(c)} Z`;
};
export const chamferPath = (x: number, y: number, width: number, height: number, leg: number): string => {
  const w = Math.max(0, width), h = Math.max(0, height);
  if (w === 0 || h === 0) return "";
  const c = Math.max(0, Math.min(leg, w / 2, h / 2)), r = x + w, b = y + h;
  return `M ${fmt(x + c)} ${fmt(y)} L ${fmt(r - c)} ${fmt(y)} L ${fmt(r)} ${fmt(y + c)} L ${fmt(r)} ${fmt(b - c)} ` +
    `L ${fmt(r - c)} ${fmt(b)} L ${fmt(x + c)} ${fmt(b)} L ${fmt(x)} ${fmt(b - c)} L ${fmt(x)} ${fmt(y + c)} Z`;
};
