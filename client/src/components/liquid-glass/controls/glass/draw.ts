export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, Math.max(w, 0), Math.max(h, 0), Math.max(0, Math.min(r, w / 2, h / 2)))
}
export function drawTrack(ctx: CanvasRenderingContext2D, o: { x: number; y: number; length: number; height: number; fillEnd: number; track: string; accent: string; fillOpacity?: number }) {
  const { x, y, length, height, fillEnd } = o
  roundRect(ctx, x, y - height / 2, length, height, height / 2)
  ctx.fillStyle = o.track
  ctx.fill()
  if (fillEnd <= x || (o.fillOpacity ?? 1) <= 0) return
  ctx.save()
  ctx.globalAlpha = o.fillOpacity ?? 1
  roundRect(ctx, x, y - height / 2, Math.max(x + height, fillEnd) - x, height, height / 2)
  ctx.fillStyle = o.accent
  ctx.fill()
  ctx.restore()
}
export function scaleOptics<T extends { refraction: number; restRefraction: number; bevelWidth: number; shadowSoftness: number; shadowOffset: number }>(o: T, k: number): T {
  return { ...o, refraction: o.refraction * k, restRefraction: o.restRefraction * k, bevelWidth: o.bevelWidth * k, shadowSoftness: o.shadowSoftness * k, shadowOffset: o.shadowOffset * k }
}
