import { useEffect, useMemo, useRef, useSyncExternalStore, type CSSProperties } from 'react'
import { isWindowResizing, subscribeWindowResizing } from '@/lib/spring'
import './AsciiBackdrop.css'

const CELL = 10
const FIELD_SEED = 3
const ALPHA_BUCKETS = 8
const BAYER_4X4 = [
  0 / 16, 8 / 16, 2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16, 6 / 16,
  3 / 16, 11 / 16, 1 / 16, 9 / 16,
  15 / 16, 7 / 16, 13 / 16, 5 / 16,
]

function subscribeTheme(cb: () => void) {
  const obs = new MutationObserver(cb)
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => obs.disconnect()
}
const getIsDark = () => document.documentElement.classList.contains('dark')

function hash(x: number, y: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function valueNoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  return (hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u) * (1 - v) + (hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u) * v
}

const fbm = (x: number, y: number) =>
  valueNoise(x, y) * 0.56 + valueNoise(x * 2.03 + 3.1, y * 2.03 + 7.7) * 0.28 + valueNoise(x * 4.1 - 1.9, y * 4.1 + 5.3) * 0.12

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0 || 1e-6)))
  return t * t * (3 - 2 * t)
}

function paintHalftoneField(canvas: HTMLCanvasElement, host: HTMLElement, ink: readonly string[], seed: number) {
  const width = host.clientWidth, height = host.clientHeight
  if (width < 2 || height < 2) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetW = Math.round(width * dpr), targetH = Math.round(height * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const halfW = width / 2, halfH = height / 2
  const aspect = width / height
  const TAU = Math.PI * 2
  const inkCount = ink.length
  const multiInk = inkCount > 1
  // Classic 45-degree monochrome print halftone screen angle.
  const cosA = Math.SQRT1_2
  const sinA = Math.SQRT1_2
  const maxStep = Math.ceil(((width + height) * 0.5 * Math.SQRT1_2) / CELL) + 1

  // Batch dots into quantized (ink, alpha) buckets so we issue ~8 ctx.fill()
  // calls instead of ~14,000 individual draw calls on the main thread.
  const bucketCount = inkCount * ALPHA_BUCKETS
  const buckets: number[][] = Array.from({ length: bucketCount }, () => [])

  for (let gy = -maxStep; gy <= maxStep; gy++) {
    const vCoord = gy * CELL
    const bayerRow = (gy & 3) << 2
    for (let gx = -maxStep; gx <= maxStep; gx++) {
      const uCoord = gx * CELL
      const x = halfW + uCoord * cosA - vCoord * sinA
      const y = halfH + uCoord * sinA + vCoord * cosA
      if (x < -CELL || x > width + CELL || y < -CELL || y > height + CELL) continue

      const raw = 0.5 + (fbm((x / width - 0.5) * aspect * 2.15 + seed, (y / height - 0.5) * 2.15 - seed) - 0.44) * 1.5
      const mask = 1 - smoothstep(0.38, 1.28, Math.hypot(((x - halfW) / halfW) * 0.84, (y - halfH) / halfH)) * 0.52
      const v = smoothstep(0.32, 0.9, raw) * mask
      if (v <= 0.03) continue

      // Ordered Bayer dithering aligned with the 45-degree halftone lattice.
      const threshold = BAYER_4X4[bayerRow | (gx & 3)]!
      if (v < 0.24 && v * 4.2 < threshold) continue

      const radius = 0.65 + Math.pow(v, 1.15) * 2.05
      const alphaIdx = Math.min(ALPHA_BUCKETS - 1, Math.floor(v * ALPHA_BUCKETS))
      const inkIdx = multiInk ? Math.min(inkCount - 1, Math.round(v * (inkCount - 1))) : 0
      buckets[inkIdx * ALPHA_BUCKETS + alphaIdx]!.push(x, y, radius)
    }
  }

  for (let inkIdx = 0; inkIdx < inkCount; inkIdx++) {
    ctx.fillStyle = ink[inkIdx]!
    for (let alphaIdx = 0; alphaIdx < ALPHA_BUCKETS; alphaIdx++) {
      const pts = buckets[inkIdx * ALPHA_BUCKETS + alphaIdx]!
      if (pts.length === 0) continue
      const vMid = (alphaIdx + 0.5) / ALPHA_BUCKETS
      ctx.globalAlpha = 0.22 + 0.78 * vMid
      ctx.beginPath()
      for (let i = 0; i < pts.length; i += 3) {
        const x = pts[i]!
        const y = pts[i + 1]!
        const r = pts[i + 2]!
        ctx.moveTo(x + r, y)
        ctx.arc(x, y, r, 0, TAU)
      }
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
}

export default function AsciiFieldBackdrop({ color, colors, background, className, intensity }: {
  color?: string; colors?: readonly string[]; background?: string; className?: string; intensity?: number
}) {
  const dark = useSyncExternalStore(subscribeTheme, getIsDark, () => false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const accent = useMemo(() => {
    if (typeof window === 'undefined') return 'currentColor'
    return window.getComputedStyle(document.documentElement).getPropertyValue(dark ? '--app-accent-strong' : '--app-accent').trim() || 'currentColor'
  }, [dark])
  const ink = useMemo(() => (colors?.length ? colors : [color ?? accent]), [colors, color, accent])

  useEffect(() => {
    const canvas = canvasRef.current, host = canvas?.parentElement
    if (!canvas || !host) return
    let frame = 0, timer = 0
    let paintedW = -1, paintedH = -1
    let pendingResizePaint = false

    const paint = (force = false) => {
      const w = host.clientWidth, h = host.clientHeight
      if (w < 2 || h < 2) return
      if (!force && paintedW > 0 && Math.abs(w - paintedW) < 4 && Math.abs(h - paintedH) < 4) return
      paintedW = w
      paintedH = h
      pendingResizePaint = false
      paintHalftoneField(canvas, host, ink, FIELD_SEED)
    }

    const paintSoon = (force = false) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => paint(force))
    }

    const paintSettled = () => {
      pendingResizePaint = true
      clearTimeout(timer)
      if (isWindowResizing()) return
      timer = window.setTimeout(() => paintSoon(false), 180)
    }

    paintSoon(true)
    const obs = typeof ResizeObserver === 'function' ? new ResizeObserver(paintSettled) : null
    obs?.observe(host)
    const unsubResize = subscribeWindowResizing(() => {
      if (!isWindowResizing() && pendingResizePaint) {
        clearTimeout(timer)
        timer = window.setTimeout(() => paintSoon(false), 60)
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      obs?.disconnect()
      unsubResize()
    }
  }, [ink])

  const style: CSSProperties = {}
  if (background) style.backgroundColor = background
  if (typeof intensity === 'number') (style as CSSProperties & Record<string, string | number>)['--ascii-field-opacity'] = intensity

  return (
    <div aria-hidden="true" className={className ? `ascii-field ${className}` : 'ascii-field'} style={style}>
      <canvas ref={canvasRef} className="ascii-field-canvas" data-glass-static="true" />
    </div>
  )
}
