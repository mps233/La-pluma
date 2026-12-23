import { useEffect, type RefObject } from 'react'
import { isWindowResizing, prefersReducedMotion, subscribeWindowResizing } from '@/lib/spring'

const SVG_NS = 'http://www.w3.org/2000/svg'
const OPTICS_DEFS_ID = 'lg-optics-defs'
const PROXIMITY_RADIUS_PX = 96
const CHROME_BRIDGE_GAP_PX = 28

export type OpticsFilterKind = 'meniscus' | 'droplet'

export interface OpticsFilterSpec {
  width: number
  height: number
  radius: number
  kind: OpticsFilterKind
}

export interface AcquiredOpticsFilter {
  readonly id: string
  readonly cssValue: string
  release: () => void
}

export interface GlassLightSurfaceOptions {
  /** Mark surface as a standalone chrome circular/pill button participating in neighbor-bridge glow. */
  chrome?: boolean
}

export interface UseOpticsFilterOptions {
  enabled?: boolean
  kind?: OpticsFilterKind
  /** Fixed corner radius override in px; otherwise reads computed borderRadius. */
  radius?: number
}

// ============================================================================
// Engine Detection (Strict WebKit vs Chromium Separation)
// ============================================================================

export function isWebKitEngine(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  // iOS browsers (Safari, CriOS, FxiOS, EdgiOS) all run on WebKit.
  if (/iPhone|iPad|iPod|CriOS|FxiOS|EdgiOS/i.test(ua)) return true
  // macOS Safari & WKWebView contain AppleWebKit without Chrome/Chromium/Edg.
  return /AppleWebKit/i.test(ua) && !/(?:Chrome|Chromium|Edg|OPR)\//i.test(ua)
}

/**
 * Returns true ONLY on Chromium-family engines that support `backdrop-filter: url(#filter)`.
 * Strictly returns false on WebKit (Safari / iOS Safari / macOS WKWebView) so we never
 * inject SVG URL backdrop-filters that would invalidate `-webkit-backdrop-filter`.
 */
export function supportsBackdropSvgFilter(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (isWebKitEngine()) return false
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isChromium = /(?:Chrome|Chromium|Edg|OPR)\//i.test(ua)
  if (!isChromium) return false
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return false
  return CSS.supports('backdrop-filter', 'url(#lg-opt-probe)')
}

function prefersReducedTransparencyOrContrast(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return (
    window.matchMedia('(prefers-reduced-transparency: reduce)').matches
    || window.matchMedia('(prefers-contrast: more)').matches
  )
}

// ============================================================================
// Pooled Analytical Superellipse SDF SVG <filter> Generator (Chromium Only)
// ============================================================================

interface PooledFilterEntry {
  id: string
  refCount: number
  node: SVGFilterElement
}

const filterPool = new Map<string, PooledFilterEntry>()
let defsHost: SVGSVGElement | null = null

function quantize(value: number, step: number, min: number, max: number): number {
  const clamped = Math.max(min, Math.min(max, Math.round(value)))
  return Math.max(min, Math.round(clamped / step) * step)
}

function getOrCreateDefsHost(): SVGDefsElement | null {
  if (typeof document === 'undefined' || !document.body) return null
  if (defsHost && defsHost.isConnected) {
    return defsHost.querySelector('defs')
  }
  const existing = document.getElementById(OPTICS_DEFS_ID)
  if (existing instanceof SVGSVGElement) {
    defsHost = existing
    return defsHost.querySelector('defs')
  }

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('id', OPTICS_DEFS_ID)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.style.position = 'fixed'
  svg.style.width = '0'
  svg.style.height = '0'
  svg.style.overflow = 'hidden'
  svg.style.pointerEvents = 'none'

  const defs = document.createElementNS(SVG_NS, 'defs')
  svg.appendChild(defs)
  document.body.appendChild(svg)
  defsHost = svg
  return defs
}

function pruneDefsHostIfEmpty(): void {
  if (filterPool.size > 0 || !defsHost) return
  defsHost.remove()
  defsHost = null
}

/**
 * Generates an analytical superellipse (n = 4.6) SDF displacement normal map
 * encoded into ImageData R/G channels (128 = zero displacement).
 */
export function buildSuperellipseDisplacementDataUrl(
  width: number,
  height: number,
  radius: number,
  kind: OpticsFilterKind,
): string | null {
  if (typeof document === 'undefined') return null
  const w = Math.max(16, Math.min(256, Math.round(width)))
  const h = Math.max(16, Math.min(256, Math.round(height)))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const img = ctx.createImageData(w, h)
  const data = img.data
  const halfW = w * 0.5
  const halfH = h * 0.5
  const r = Math.max(4, Math.min(radius, Math.min(halfW, halfH)))
  const innerW = Math.max(0, halfW - r)
  const innerH = Math.max(0, halfH - r)
  const bevel = kind === 'droplet'
    ? Math.min(13, Math.min(halfW, halfH) * 0.48)
    : Math.min(13, Math.min(halfW, halfH) * 0.36)
  const exponent = 4.6
  const invExponent = 1 / exponent

  for (let y = 0; y < h; y += 1) {
    const py = y + 0.5 - halfH
    const ay = Math.abs(py)
    const qy = Math.max(0, ay - innerH)
    for (let x = 0; x < w; x += 1) {
      const px = x + 0.5 - halfW
      const ax = Math.abs(px)
      const qx = Math.max(0, ax - innerW)

      let distFromEdge: number
      let nx = 0
      let ny = 0

      if (qx > 0 && qy > 0) {
        const superLen = Math.pow(Math.pow(qx, exponent) + Math.pow(qy, exponent), invExponent)
        distFromEdge = r - superLen
        const gx = Math.pow(qx, exponent - 1)
        const gy = Math.pow(qy, exponent - 1)
        const gLen = Math.hypot(gx, gy) || 1
        nx = (gx / gLen) * (px >= 0 ? 1 : -1)
        ny = (gy / gLen) * (py >= 0 ? 1 : -1)
      } else {
        const dx = halfW - ax
        const dy = halfH - ay
        if (dx < dy) {
          distFromEdge = dx
          nx = px >= 0 ? 1 : -1
        } else {
          distFromEdge = dy
          ny = py >= 0 ? 1 : -1
        }
      }

      let mag = 0
      if (distFromEdge >= 0 && distFromEdge < bevel) {
        const t = 1 - distFromEdge / bevel
        // Calibrated 2.5th-power edge pull profile (smooth inward refraction with optical depth)
        mag = kind === 'droplet' ? Math.pow(t, 1.85) : Math.pow(t, 2.5)
      }

      const idx = (y * w + x) * 4
      data[idx] = Math.max(0, Math.min(255, Math.round(128 - nx * mag * 127)))
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 - ny * mag * 127)))
      data[idx + 2] = 128
      data[idx + 3] = 255
    }
  }

  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

function buildSvgFilterNode(
  id: string,
  width: number,
  height: number,
  dataUrl: string,
  kind: OpticsFilterKind,
): SVGFilterElement {
  const filter = document.createElementNS(SVG_NS, 'filter')
  filter.setAttribute('id', id)
  filter.setAttribute('x', '0%')
  filter.setAttribute('y', '0%')
  filter.setAttribute('width', '100%')
  filter.setAttribute('height', '100%')
  filter.setAttribute('color-interpolation-filters', 'sRGB')

  const feImage = document.createElementNS(SVG_NS, 'feImage')
  feImage.setAttribute('href', dataUrl)
  feImage.setAttribute('x', '0')
  feImage.setAttribute('y', '0')
  feImage.setAttribute('width', String(width))
  feImage.setAttribute('height', String(height))
  feImage.setAttribute('preserveAspectRatio', 'none')
  feImage.setAttribute('result', 'lg-map')
  filter.appendChild(feImage)

  if (kind === 'meniscus') {
    const disp = document.createElementNS(SVG_NS, 'feDisplacementMap')
    disp.setAttribute('in', 'SourceGraphic')
    disp.setAttribute('in2', 'lg-map')
    disp.setAttribute('scale', '9')
    disp.setAttribute('xChannelSelector', 'R')
    disp.setAttribute('yChannelSelector', 'G')
    filter.appendChild(disp)
    return filter
  }

  // Droplet lens: physical liquid-edge refraction with 22% R/B chromatic dispersion split
  const baseScale = 6
  const channels: ReadonlyArray<{
    name: string
    matrix: string
    scale: number
  }> = [
    { name: 'r', matrix: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', scale: baseScale * 0.89 },
    { name: 'g', matrix: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', scale: baseScale * 1.0 },
    { name: 'b', matrix: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', scale: baseScale * 1.11 },
  ]

  for (const ch of channels) {
    const mat = document.createElementNS(SVG_NS, 'feColorMatrix')
    mat.setAttribute('in', 'SourceGraphic')
    mat.setAttribute('type', 'matrix')
    mat.setAttribute('values', ch.matrix)
    mat.setAttribute('result', `lg-ch-${ch.name}`)
    filter.appendChild(mat)

    const disp = document.createElementNS(SVG_NS, 'feDisplacementMap')
    disp.setAttribute('in', `lg-ch-${ch.name}`)
    disp.setAttribute('in2', 'lg-map')
    disp.setAttribute('scale', ch.scale.toFixed(2))
    disp.setAttribute('xChannelSelector', 'R')
    disp.setAttribute('yChannelSelector', 'G')
    disp.setAttribute('result', `lg-disp-${ch.name}`)
    filter.appendChild(disp)
  }

  const blendRG = document.createElementNS(SVG_NS, 'feBlend')
  blendRG.setAttribute('in', 'lg-disp-r')
  blendRG.setAttribute('in2', 'lg-disp-g')
  blendRG.setAttribute('mode', 'screen')
  blendRG.setAttribute('result', 'lg-disp-rg')
  filter.appendChild(blendRG)

  const blendRGB = document.createElementNS(SVG_NS, 'feBlend')
  blendRGB.setAttribute('in', 'lg-disp-rg')
  blendRGB.setAttribute('in2', 'lg-disp-b')
  blendRGB.setAttribute('mode', 'screen')
  filter.appendChild(blendRGB)

  return filter
}

export function acquireOpticsFilter(spec: OpticsFilterSpec): AcquiredOpticsFilter | null {
  if (!supportsBackdropSvgFilter() || isWindowResizing() || prefersReducedTransparencyOrContrast()) {
    return null
  }
  const qw = quantize(spec.width, 16, 32, 256)
  const qh = quantize(spec.height, 16, 24, 256)
  const qr = quantize(spec.radius, 4, 8, Math.min(qw, qh) / 2)
  const key = `${spec.kind}-${qw}x${qh}-r${qr}`
  const id = `lg-opt-${key}`

  let entry = filterPool.get(key)
  if (!entry) {
    const defs = getOrCreateDefsHost()
    if (!defs) return null
    const dataUrl = buildSuperellipseDisplacementDataUrl(qw, qh, qr, spec.kind)
    if (!dataUrl) return null
    const node = buildSvgFilterNode(id, qw, qh, dataUrl, spec.kind)
    defs.appendChild(node)
    entry = { id, refCount: 0, node }
    filterPool.set(key, entry)
  }

  entry.refCount += 1
  let released = false
  return {
    id: entry.id,
    cssValue: `url(#${entry.id})`,
    release() {
      if (released) return
      released = true
      const current = filterPool.get(key)
      if (!current) return
      current.refCount -= 1
      if (current.refCount <= 0) {
        current.node.remove()
        filterPool.delete(key)
        pruneDefsHostIfEmpty()
      }
    },
  }
}

export function useOpticsFilter(
  ref: RefObject<HTMLElement | null>,
  options: UseOpticsFilterOptions = {},
): void {
  const { enabled = false, kind = 'meniscus', radius } = options

  useEffect(() => {
    if (!enabled || !supportsBackdropSvgFilter()) return
    const el = ref.current
    if (!el) return

    const cssVar = kind === 'droplet' ? '--lg-droplet-optics-filter' : '--lg-optics-filter'
    const baseFilterVar = kind === 'droplet' ? 'var(--app-glass-clear-filter)' : 'var(--app-glass-meniscus-filter)'
    let active: AcquiredOpticsFilter | null = null

    const releaseCurrent = () => {
      if (active) {
        active.release()
        active = null
      }
      el.style.removeProperty(cssVar)
    }

    const sync = () => {
      if (!el.isConnected || el.offsetParent === null || isWindowResizing()) {
        releaseCurrent()
        return
      }
      const rect = el.getBoundingClientRect()
      if (rect.width < 16 || rect.height < 16) {
        releaseCurrent()
        return
      }
      const computedRadius = radius ?? (Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || rect.height * 0.5)
      const next = acquireOpticsFilter({
        width: rect.width,
        height: rect.height,
        radius: computedRadius,
        kind,
      })
      if (!next) {
        releaseCurrent()
        return
      }
      if (active && active.id !== next.id) {
        active.release()
      }
      active = next
      el.style.setProperty(cssVar, `${next.cssValue} ${baseFilterVar}`)
    }

    sync()

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(sync)
      ro.observe(el)
    }
    const unsubResize = subscribeWindowResizing(sync)

    return () => {
      ro?.disconnect()
      unsubResize()
      releaseCurrent()
    }
  }, [enabled, kind, radius, ref])
}

// ============================================================================
// Shared 96px Proximity Pointer/Touch Light Tracker (0 Idle rAF, Hidden-Safe)
// ============================================================================

interface LightSurfaceEntry {
  chrome: boolean
  active: boolean
}

const lightSurfaces = new Map<HTMLElement, LightSurfaceEntry>()
let pointerListening = false
let pointerRaf = 0
let lastPointerX = 0
let lastPointerY = 0
let pointerPresent = false

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function flushPointerLight(): void {
  pointerRaf = 0
  if (isWindowResizing() || prefersReducedMotion()) {
    for (const [el, entry] of lightSurfaces) {
      if (entry.active) {
        entry.active = false
        el.style.setProperty('--lg-prox', '0')
      }
    }
    return
  }

  for (const [el, entry] of lightSurfaces) {
    // offsetParent !== null skips display:none and React <Activity mode="hidden"> subtrees.
    if (!el.isConnected || el.offsetParent === null) {
      if (entry.active) {
        entry.active = false
        el.style.setProperty('--lg-prox', '0')
      }
      continue
    }

    if (!pointerPresent) {
      if (entry.active) {
        entry.active = false
        el.style.setProperty('--lg-prox', '0')
      }
      continue
    }

    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue

    const dx = lastPointerX < rect.left
      ? rect.left - lastPointerX
      : lastPointerX > rect.right
        ? lastPointerX - rect.right
        : 0
    const dy = lastPointerY < rect.top
      ? rect.top - lastPointerY
      : lastPointerY > rect.bottom
        ? lastPointerY - rect.bottom
        : 0
    const dist = Math.hypot(dx, dy)

    if (dist <= PROXIMITY_RADIUS_PX) {
      const prox = clamp01(1 - dist / PROXIMITY_RADIUS_PX)
      const px = clamp01((lastPointerX - rect.left) / rect.width) * 100
      const py = clamp01((lastPointerY - rect.top) / rect.height) * 100
      entry.active = true
      el.style.setProperty('--lg-px', `${px.toFixed(1)}%`)
      el.style.setProperty('--lg-py', `${py.toFixed(1)}%`)
      el.style.setProperty('--lg-prox', prox.toFixed(3))
    } else if (entry.active) {
      entry.active = false
      el.style.setProperty('--lg-prox', '0')
    }
  }
}

function schedulePointerFlush(): void {
  if (pointerRaf || typeof requestAnimationFrame !== 'function') return
  pointerRaf = requestAnimationFrame(flushPointerLight)
}

function handlePointerMove(event: PointerEvent): void {
  pointerPresent = true
  lastPointerX = event.clientX
  lastPointerY = event.clientY
  schedulePointerFlush()
}

function handlePointerEnd(): void {
  pointerPresent = false
  schedulePointerFlush()
}

function attachPointerListeners(): void {
  if (pointerListening || typeof window === 'undefined') return
  pointerListening = true
  window.addEventListener('pointermove', handlePointerMove, { passive: true })
  window.addEventListener('pointerdown', handlePointerMove, { passive: true })
  window.addEventListener('pointercancel', handlePointerEnd, { passive: true })
  window.addEventListener('pointerleave', handlePointerEnd, { passive: true })
  window.addEventListener('blur', handlePointerEnd, { passive: true })
}

function detachPointerListenersIfUnused(): void {
  if (!pointerListening || lightSurfaces.size > 0 || typeof window === 'undefined') return
  pointerListening = false
  window.removeEventListener('pointermove', handlePointerMove)
  window.removeEventListener('pointerdown', handlePointerMove)
  window.removeEventListener('pointercancel', handlePointerEnd)
  window.removeEventListener('pointerleave', handlePointerEnd)
  window.removeEventListener('blur', handlePointerEnd)
  if (pointerRaf) {
    cancelAnimationFrame(pointerRaf)
    pointerRaf = 0
  }
  pointerPresent = false
}

/**
 * Registers a glass surface with the shared 96px proximity pointer/touch light tracker.
 * Consumes zero idle rAF when no pointer events occur and skips hidden `<Activity>` nodes.
 */
export function registerGlassLightSurface(
  el: HTMLElement,
  options: GlassLightSurfaceOptions = {},
): () => void {
  lightSurfaces.set(el, { chrome: Boolean(options.chrome), active: false })
  attachPointerListeners()
  return () => {
    lightSurfaces.delete(el)
    detachPointerListenersIfUnused()
  }
}

/**
 * Propagates subtle neighbor-bridge proximity glow to adjacent `chrome` buttons
 * (e.g., ThemeToggle and UserAccountMenu sitting 12px apart on the mobile navbar).
 */
export function notifyChromePress(sourceEl: HTMLElement, active: boolean): void {
  if (prefersReducedMotion()) return
  const sourceRect = active && sourceEl.isConnected && sourceEl.offsetParent !== null
    ? sourceEl.getBoundingClientRect()
    : null

  for (const [el, entry] of lightSurfaces) {
    if (!entry.chrome || el === sourceEl) continue
    if (!active || !sourceRect || !el.isConnected || el.offsetParent === null) {
      el.style.setProperty('--lg-bridge', '0')
      continue
    }
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue

    const dx = sourceRect.right < rect.left
      ? rect.left - sourceRect.right
      : rect.right < sourceRect.left
        ? sourceRect.left - rect.right
        : 0
    const dy = sourceRect.bottom < rect.top
      ? rect.top - sourceRect.bottom
      : rect.bottom < sourceRect.top
        ? sourceRect.top - rect.bottom
        : 0
    const gap = Math.hypot(dx, dy)

    if (gap <= CHROME_BRIDGE_GAP_PX) {
      const strength = clamp01(1 - gap / CHROME_BRIDGE_GAP_PX)
      const sourceCx = sourceRect.left + sourceRect.width * 0.5
      const sourceCy = sourceRect.top + sourceRect.height * 0.5
      const bx = clamp01((sourceCx - rect.left) / rect.width) * 100
      const by = clamp01((sourceCy - rect.top) / rect.height) * 100
      el.style.setProperty('--lg-bridge', strength.toFixed(3))
      el.style.setProperty('--lg-bridge-x', `${bx.toFixed(1)}%`)
      el.style.setProperty('--lg-bridge-y', `${by.toFixed(1)}%`)
    } else {
      el.style.setProperty('--lg-bridge', '0')
    }
  }
}

/** Internal test helper to inspect active registered light surface count. */
export function getRegisteredGlassLightSurfaceCount(): number {
  return lightSurfaces.size
}
