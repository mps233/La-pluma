'use client'

import { createContext, useEffect, useMemo, useRef } from 'react'
import { drawAround, drawDom } from './dom-snapshot'
import { GLOW, GLOW_SMALL, GOOEY, HANDED_ON, QUICK, SPRINGS, TEMPO_CSS, clamp, getGlassEngine, lerp, mixRgb, rgbCss, smooth, stepSpring, surfaceColorOf, tempoOf, type GlassEngine, type GlassTempo, type GlassLens, type GlassView, type Rgb, type Spring } from './engine'
import { GlassStyles, whenSettled } from './glass-layer'

const DESIGN_HEIGHT = 120
const TINT = 0.6
const CARD = { tint: 0.6, darkTint: 0.6, dark: [0, 0, 0] as Rgb, blur: 10.25, frostMix: 0.89, frostEdge: 1.15, saturation: 1.5, bendCurve: 12, bendDepth: 0.7 }
const FILLED = 0.92
const LINE = { alpha: 0.08, darkAlpha: 0.79, width: 0.3 }
const TRIGGER_PAD = 16
const SEAM_OVERLAP = 1
const PAD = 28
const PAD_BOTTOM = 56
const TUNE = GOOEY
const ITEMS = ':is([role=option],[role=menuitem],[data-glass-item])'
const PICKS = ':is([role=option],[role=menuitem],[data-glass-item],[data-glass-pick])'
const LIST = ':is([role=listbox],[role=menu],[data-glass-list])'
const LIST_OUT = 0.07
const ATTACH = { omega: 28, zeta: 1 }
const LET_GO = { omega: 16, zeta: 1 }
const NEAR_EDGE = 0.3
const PRESS_SCALE = 1.08
const HOVER_SCALE = 1.04
const HOVER_GROW = 0.08
const MAX_GROW_PX = 6
const SETTLE = 0.16

const CSS = `
${TEMPO_CSS}
@property --glass-ride-y{syntax:'*';inherits:false}
[data-glass-popup]{isolation:isolate;overflow:visible!important;background:transparent}
[data-glass-popup][data-glass-off]{background:rgb(255 255 255 / .86);border:1px solid rgb(0 0 0 / .1);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}
:is(.dark,[data-theme=dark]) [data-glass-popup][data-glass-off]{background:rgb(23 23 23 / .86);border-color:rgb(255 255 255 / .14)}
[data-glass-popup]:not([data-glass-off]) :is([role=listbox],[role=menu],[data-glass-list]){opacity:var(--glass-out,0);translate:0 var(--glass-ride-y,0px)}
[data-glass-popup]:not([data-glass-off]) :is([role=option],[role=menuitem],[data-glass-item]){--glass-in:clamp(0,calc((var(--glass-items,0) - var(--glass-i,0) * var(--glass-gap)) / var(--glass-fade)),1);opacity:calc(var(--glass-base,1) * var(--glass-in));translate:0 calc((1 - var(--glass-in)) * 6px)}
[data-glass-popup] :is([role=option],[role=menuitem],[data-glass-item])[data-disabled]{--glass-base:.4}
[data-glass-popup][data-glass-arriving] :is([role=listbox],[role=menu],[data-glass-list]){overflow:hidden}
[data-glass-popup][data-glass-off] :is([role=listbox],[role=menu],[data-glass-list]){transition:opacity .16s ease}
[data-glass-popup][data-glass-off]:is([data-starting-style],[data-ending-style]) :is([role=listbox],[role=menu],[data-glass-list]){opacity:0}
[data-glass-anchor]>:not(canvas){translate:0 var(--glass-sway-y,0px);scale:var(--glass-sway-sx,1) var(--glass-sway-sy,1)}
[data-glass-hold]{position:absolute;width:0;height:0;opacity:1;pointer-events:none}
[data-glass-card-shadow]{position:absolute;inset:0;z-index:-2;border-radius:inherit;pointer-events:none;opacity:0;will-change:transform,opacity;box-shadow:0 20px 48px oklch(0 0 0 / .105),0 3px 10px oklch(0 0 0 / .045)}
[data-glass-popup][data-glass-tone=dark]>[data-glass-card-shadow]{box-shadow:0 22px 55px oklch(0 0 0 / .34)}
[data-glass-popup][data-glass-off]>[data-glass-card-shadow]{opacity:1!important}
@keyframes glass-hold{to{opacity:0}}
[data-glass-popup]:not([data-glass-off])[data-ending-style]>[data-glass-hold]{animation:glass-hold 60s linear forwards}
@media (prefers-reduced-motion:reduce){
[data-glass-popup]:not([data-glass-off])[data-ending-style]>[data-glass-hold]{animation:none}
}
`

type Box = { L: number; T: number; W: number; H: number }
type Page = {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D | null
  key: string
  at: number
  stale: boolean
  fill: string
  size: string
  left: number
  top: number
  sx: number
  sy: number
  pinned: Element[]
  rigid: boolean
  scrolled: boolean
  timer: number
}

const newPage = (): Page => ({ canvas: document.createElement('canvas'), ctx: null, key: '', at: 0, stale: true, fill: '', size: '', left: 0, top: 0, sx: 0, sy: 0, pinned: [], rigid: false, scrolled: false, timer: 0 })

function createMorph(matchWidth: boolean) {
  let tempo: GlassTempo | undefined
  const quick = () => tempoOf(tempo) === 'quick'
  let engine: GlassEngine | null = null
  let host: HTMLElement | null = null
  let content: HTMLElement | null = null
  let holdEl: HTMLElement | null = null
  let triggerView: GlassView | null = null
  let panelView: GlassView | null = null

  const open: Spring = { x: 0, v: 0 }
  const bridge: Spring = { x: 0, v: 0 }
  const recoil: Spring = { x: 0, v: 0 }
  const swPress: Spring = { x: 0, v: 0 }
  const swX: Spring = { x: 0, v: 0 }
  const swY: Spring = { x: 0, v: 0 }
  const swScale: Spring = { x: 1, v: 0 }
  const glow: Spring = { x: 0, v: 0 }
  const glowSpread: Spring = { x: 0, v: 0 }
  const glowAt = { x: 0, y: 0 }
  let glowHold = 0, glowWide = false, glowList = false, glowSmall = 0, glowLevel = 0
  let hovered = false, pressed = false, byKey = false, wasOpen = false, settle = 0, wasShut = true
  let moving = false, joined = false, wasJoined = false, pushed = false, snapped = false
  let rec: { t: number; open: number; bridge: number; rc: number; reveal: number; snapped: boolean }[] = []
  let recT = 0, rewind: number | null = null, panelDrawn = false, ready = false, dir = 1
  let surface: Rgb = [1, 1, 1], tint: Rgb = [1, 1, 1], cover = TINT, cardCover = CARD.tint, cardTint: Rgb = [1, 1, 1], lightTone = true, panelRadius = 24

  const smallness = (w: number, h: number) => 1 - smooth(2, 2.4, w / Math.max(h, 1))
  const glowTune = (): typeof GLOW => {
    if (glowSmall <= 0) return GLOW
    if (glowSmall >= 1) return GLOW_SMALL
    const mixed = { ...GLOW }
    for (const key of Object.keys(mixed) as (keyof typeof GLOW)[]) mixed[key] = lerp(GLOW[key], GLOW_SMALL[key], glowSmall)
    return mixed
  }
  const isOpen = () => !!content && content.hasAttribute('data-open') && !content.hasAttribute('data-ending-style')
  const release = () => holdEl?.getAnimations().forEach((a) => a.finish())

  let reveal = 0, out = 0, lastPlace = -1, placed = -1
  const stepItems = (goal: number, dt: number, still: boolean, fixed?: number) => {
    if (!content) return false
    if (fixed !== undefined) {
      reveal = fixed
      out = Math.max(0, out - dt / LIST_OUT)
    } else if (still) {
      reveal = goal ? 99 : 0
      out = goal
    } else if (goal) {
      out = 1
      if (open.x > TUNE.itemsAt) reveal = Math.min(reveal + dt, 99)
    } else {
      out = Math.max(0, out - dt / LIST_OUT)
      if (!out) reveal = 0
    }
    const st = content.style
    const put = (name: string, value: string) => { if (st.getPropertyValue(name) !== value) st.setProperty(name, value) }
    if (reveal === 0) {
      lastPlace = -1
      placed = -1
    } else if (lastPlace < 0 || placed < 0) {
      const items = content.querySelectorAll<HTMLElement>(ITEMS)
      placed = items.length
      lastPlace = 0
      for (const el of items) lastPlace = Math.max(lastPlace, parseFloat(el.style.getPropertyValue('--glass-i') || getComputedStyle(el).getPropertyValue('--glass-i')) || 0)
    }
    const count = Math.max(placed, 0)
    const fade = Math.max(TUNE.itemsFade, 0.01)
    put('--glass-items', (lastPlace < 0 ? reveal : Math.min(reveal, Math.max(lastPlace, count) * TUNE.itemsGap + fade)).toFixed(3))
    put('--glass-out', out.toFixed(3))
    put('--glass-gap', String(TUNE.itemsGap))
    put('--glass-fade', String(fade))
    const arriving = (!!goal || fixed !== undefined) && reveal < count * TUNE.itemsGap + TUNE.itemsFade
    if (arriving !== ('glassArriving' in content.dataset)) {
      if (arriving) content.dataset.glassArriving = ''
      else delete content.dataset.glassArriving
    }
    return goal ? arriving : out > 0
  }

  const written = new WeakMap<HTMLElement, Record<string, string>>()
  const write = (el: HTMLElement, name: string, value: string) => {
    let last = written.get(el)
    if (!last) written.set(el, (last = {}))
    if (last[name] === value) return
    last[name] = value
    el.style.setProperty(name, value)
  }
  let listEl: HTMLElement | null = null
  const listOf = () => (listEl?.isConnected && content?.contains(listEl) ? listEl : (listEl = content?.querySelector<HTMLElement>(LIST) ?? null))
  let cachedHostRect: DOMRect | null = null
  let cachedPanelRect: DOMRect | null = null
  let cachedHostMeta: { w: number; h: number; cl: number; ct: number } | null = null
  let cachedPanelEdge: { cl: number; ct: number } | null = null
  const invalidateRects = () => { cachedHostRect = cachedPanelRect = cachedHostMeta = cachedPanelEdge = null }
  const panelRect = () => {
    if (moving && cachedPanelRect) return cachedPanelRect
    const c = content?.getBoundingClientRect()
    const valid = c && c.width > 2 && c.height > 2 ? c : null
    if (moving && valid) cachedPanelRect = valid
    return valid
  }
  const dirty = () => { invalidateRects(); if (triggerView) triggerView.dirty = true; if (panelView) panelView.dirty = true; engine?.wake() }

  const light = (x?: number, y?: number, gain = 1, inList = false, wide = !inList && !isOpen()) => {
    if (!host) return
    const r = host.getBoundingClientRect()
    if (glow.x < 0.08) glowSpread.x = glowSpread.v = 0
    const reach = inList ? Infinity : 0.5
    glowAt.x = x === undefined ? 0 : clamp(x - (r.left + r.width / 2), -r.width * reach, r.width * reach)
    glowAt.y = y === undefined ? 0 : clamp(y - (r.top + r.height / 2), -r.height * reach, r.height * reach)
    glowSmall = smallness(host.offsetWidth, host.offsetHeight)
    const tune = glowTune()
    glowLevel = Math.min(Math.max(glow.x, 0) + gain * (inList ? tune.select : 1), tune.stack)
    glowWide = wide
    glowList = inList
    glowHold = tune.hold
  }

  const stepGlow = (dt: number) => {
    const opening = glowWide && isOpen()
    const tune = glowTune()
    const on = opening ? open.x < tune.coverUntil : pressed || triggerView?.held === true || glowHold > 0
    glowHold = Math.max(0, glowHold - dt)
    const a = stepSpring(glow, on ? glowLevel : 0, { omega: on ? tune.riseSpeed : opening ? tune.coverFadeSpeed : tune.fadeSpeed, zeta: 1 }, dt)
    const b = stepSpring(glowSpread, on || glow.x > 0.004 ? 1 : 0, { omega: tune.spreadSpeed, zeta: 1 }, dt)
    return glowHold > 0 || a || (b && glow.x > 0.004)
  }

  const maxScale = () => 1 + (2 * MAX_GROW_PX) / Math.max(host?.offsetWidth ?? 1, 1)
  const stepSwell = (dt: number, still: boolean) => {
    if (!host) return false
    const shut = !isOpen() && open.x < 0.004
    if (still) {
      swPress.x = swX.x = swY.x = swPress.v = swX.v = swY.v = swScale.v = glow.x = glow.v = glowSpread.x = glowSpread.v = glowHold = settle = 0
      swScale.x = 1
      if (triggerView) triggerView.grow = 1
      wasShut = shut
      return false
    }
    if (shut && !wasShut) settle = SETTLE
    wasShut = shut
    const greeting = settle > 0
    settle = Math.max(0, settle - dt)
    const hov = (hovered || greeting) && shut ? 1 : 0
    if (triggerView) triggerView.pull = shut
    const down = (pressed || triggerView?.held === true) && shut
    const target = down ? Math.min(PRESS_SCALE, maxScale()) : hov ? Math.min(HOVER_SCALE, maxScale()) : 1
    const a = stepSpring(swPress, down ? 1 : 0, SPRINGS.press, dt)
    const b = stepSpring(swX, hov, SPRINGS.hoverX, dt)
    const c = stepSpring(swY, hov, SPRINGS.hoverY, dt)
    const d = stepSpring(swScale, target, SPRINGS.press, dt)
    if (triggerView) triggerView.grow = swScale.x
    return a || b || c || d || stepGlow(dt) || greeting
  }

  const surfaceGlass = () => ({
    frost: cardCover,
    blur: CARD.blur,
    bendCurve: CARD.bendCurve,
    bendDepth: CARD.bendDepth,
    borderAlpha: lightTone ? LINE.alpha : LINE.darkAlpha,
    borderWidth: LINE.width,
    color: cardTint,
    saturation: CARD.saturation,
    borderShade: lightTone ? 0 : 1,
  })

  const measure = () => {
    if (!host) return null
    const r = (moving && cachedHostRect) || host.getBoundingClientRect()
    const meta = (moving && cachedHostMeta) || { w: host.offsetWidth, h: host.offsetHeight, cl: host.clientLeft, ct: host.clientTop }
    if (moving) { cachedHostRect = r; cachedHostMeta = meta }
    const sc = Math.max(0.5, Number(swScale.x.toFixed(4)))
    const stretch = { x: triggerView?.pulled?.sx ?? 1, y: triggerView?.pulled?.sy ?? 1 }
    const a = sc === 1 && stretch.x === 1 && stretch.y === 1 ? r : new DOMRect(r.left + (r.width - meta.w) / 2, r.top + (r.height - meta.h) / 2, meta.w, meta.h)
    if (a.width < 2 || a.height < 2) return null
    glowSmall = smallness(a.width, a.height)
    const sk = lerp(1, Math.min(PRESS_SCALE, maxScale()), clamp(swPress.x, -0.12, 1.15))
    const grow = a.height * HOVER_GROW
    const c = panelRect()
    const b = clamp(bridge.x, 0, 1.1)
    const rc = Math.round(recoil.x * 128) / 128
    if (c) dir = c.top < a.top ? -1 : 1
    const hold = c ? b * smooth(0, 0.6, clamp(open.x)) : 0
    const body = {
      cx: a.left + a.width / 2,
      cy: a.top + a.height / 2 + dir * (TUNE.triggerSag * hold - TUNE.triggerJolt * rc),
      hx: ((a.width / 2) * sk + grow * swX.x) * stretch.x - 1.5 * hold + 3.2 * rc,
      hy: ((a.height / 2) * sk + grow * swY.x) * stretch.y + hold - 2 * rc,
    }
    let blob: GlassLens['blob']
    let outVal = 0
    joined = false
    if (c) {
      const y = clamp(open.x, -0.04, 1.08)
      const t = clamp(y)
      const edge = dir < 0 ? a.top : a.bottom
      const panelNear = dir < 0 ? c.bottom : c.top
      const panelFar = dir < 0 ? c.top : c.bottom
      const jolt = dir * TUNE.panelJolt * rc * smooth(0, 0.35, t)
      const near = lerp(edge - dir * 6, panelNear - dir * TUNE.neckPull * b, smooth(0, NEAR_EDGE, t)) + jolt
      const far = lerp(edge - dir, panelFar, y) + jolt * 0.5
      const hx = lerp(a.width * 0.3, c.width / 2, y) * (1 - 0.012 * rc)
      const hy = Math.max(Math.abs(far - near) / 2, 0.5)
      outVal = smooth(0, 48, dir * (far - edge))
      const small = 1 - smooth(2, 2.4, a.width / a.height)
      const k = Math.max(lerp(TUNE.neckSoftness, TUNE.smallNeckSoftness, small) * b * smooth(0, 90, dir * (far - edge)), 0.05)
      joined = k > 2 * Math.max(dir * (near - (body.cy + dir * body.hy)), 0)
      blob = {
        x: lerp(body.cx, c.left + c.width / 2, t) - body.cx,
        y: (near + far) / 2 - body.cy,
        hx,
        hy,
        r: Math.min(lerp(panelRadius, panelRadius * 1.8, b), hx, hy),
        k,
        neck: { x: 0, w: Math.max(a.width * lerp(0.2, 0.6, clamp(b)), small * a.height * lerp(TUNE.smallNeck, TUNE.smallNeckWide, clamp(b))) },
        fade: { amount: clamp(TUNE.smallEdgeFade) * small, reach: TUNE.smallEdgeReach },
        material: surfaceGlass(),
      }
    }
    const t = clamp(open.x)
    const card = c ? (1 - smooth(0, 0.35, clamp(b))) * smooth(0.35, 0.8, t) : 0
    const sway = { y: body.cy - (a.top + a.height / 2), sx: 1 + (3.2 * rc - 1.5 * hold) / (a.width / 2), sy: 1 + (hold - 2 * rc) / (a.height / 2) }
    const ride = c ? 0.75 * dir * TUNE.panelJolt * rc * smooth(0, 0.35, clamp(open.x)) : 0
    const tune = glowTune()
    const wide = glowWide && blob && tune.cover > 0 ? smooth(0, 1, t) : 0
    const spreading = clamp(glowSpread.x)
    const reach = a.height * sc * (glowList ? tune.selectReach + tune.selectSpread * spreading : tune.reach + tune.spread * spreading)
    const lit =
      glow.x > 0.004
        ? {
            x: lerp(glowAt.x, blob?.x ?? 0, wide),
            y: lerp(glowAt.y - sway.y, blob?.y ?? 0, wide),
            r: lerp(reach, Math.max(reach, 2 * tune.cover * Math.hypot(blob?.hx ?? 0, blob?.hy ?? 0)), wide),
            amount: Math.max(0, glow.x) * tune.amount * (glowList ? smooth(Math.min(tune.selectLeave, 0.99), 1, t) : 1),
            blob: glowWide || glowList ? 1 : 0,
            spill: tune.halo,
          }
        : undefined
    const pEdge = (moving && cachedPanelEdge) || { cl: content?.clientLeft ?? 0, ct: content?.clientTop ?? 0 }
    if (moving) cachedPanelEdge = pEdge
    const edge = { hostLeft: meta.cl, hostTop: meta.ct, left: pEdge.cl, top: pEdge.ct }
    const dpr = window.devicePixelRatio || 1
    const snap = (v: number) => Math.round(v * dpr) / dpr
    const seam = { left: snap(a.left), top: snap(a.top), right: snap(a.right), bottom: snap(a.bottom) }
    return { a, c, sc, stretch, seam, body, blob, t, card, out: outVal, sway, ride, lit, edge, parted: card > 0 && !joined }
  }

  let measured: ReturnType<typeof measure> = null
  let fresh = false
  const shape = () => {
    if (!fresh) { fresh = true; measured = measure(); queueMicrotask(() => (fresh = false)) }
    return measured
  }

  const carry = (s: NonNullable<ReturnType<typeof shape>>) => {
    const set = (el: HTMLElement | null, name: string, value: string, rest: string) => {
      if (!el) return
      if (value === rest) el.style.removeProperty(name)
      else if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
    }
    set(host, '--glass-sway-y', `${s.sway.y.toFixed(2)}px`, '0.00px')
    set(host, '--glass-sway-sx', s.sway.sx.toFixed(4), '1.0000')
    set(host, '--glass-sway-sy', s.sway.sy.toFixed(4), '1.0000')
    set(listOf(), '--glass-ride-y', `${s.ride.toFixed(2)}px`, '0.00px')
  }

  const lensFor = (box: Box, s: NonNullable<ReturnType<typeof shape>>, page: Page, repaint: () => void, card = 0, maxSkip?: number): Omit<GlassLens, 'left' | 'top'> => ({
    width: box.W,
    height: box.H,
    unit: (s.a.height * s.sc) / DESIGN_HEIGHT,
    cx: s.body.cx - box.L,
    cy: s.body.cy - box.T,
    hx: s.body.hx,
    hy: s.body.hy,
    radius: 999,
    bodyX: 0,
    blob: s.blob,
    bevel: DESIGN_HEIGHT * 0.42,
    shadow: 0.12 * lerp(0.55, 1, s.t),
    shadowSoftness: 34 * lerp(0.6, 1, s.t),
    shadowOffset: 22 * lerp(0.5, 1, s.t),
    strength: 1 - card,
    tune: { bendCurve: lerp(1.6, CARD.bendCurve, card), bendDepth: lerp(1, CARD.bendDepth, card), saturation: lerp(1, CARD.saturation, card), frostEdge: CARD.frostEdge, fresnel: 1 - card },
    color: card > 0 ? mixRgb(tint, cardTint, card) : tint,
    border: card > 0 ? (lightTone ? [0, 0, 0] : [1, 1, 1]) : undefined,
    borderAlpha: card > 0 ? card * (lightTone ? LINE.alpha : LINE.darkAlpha) : undefined,
    borderWidth: card > 0 ? LINE.width : undefined,
    surface,
    edgeClear: 0.2,
    cursorLight: card < 0.5,
    glow: s.lit && (s.blob && !s.parted && s.lit.blob ? { ...s.lit, halo: { around: 'blob' as const, amount: s.out * s.lit.spill } } : s.lit),
    refraction: {
      maxSkip,
      unchanged: () => {
        if (page.stale || page.key === '' || rgbCss(surface) !== page.fill) return false
        if (!moving && performance.now() - page.at > 120) return false
        if (Math.abs(box.L - page.left) >= 0.05 || Math.abs(box.T - page.top) >= 0.05) return false
        if (Math.abs(scrollX - page.sx) >= 0.5 || Math.abs(scrollY - page.sy) >= 0.5) return false
        return true
      },
      paint: (back) => {
        const fill = rgbCss(surface)
        const recoloured = fill !== page.fill
        page.fill = fill
        back.fillStyle = fill
        back.fillRect(0, 0, box.W, box.H)
        const target = back.canvas
        const key = `${target.width}:${target.height}:${box.L}:${box.T}:${Math.round(scrollX)}:${Math.round(scrollY)}`
        const now = performance.now()
        if (!page.ctx) page.ctx = page.canvas.getContext('2d')
        const region = { left: box.L, top: box.T, right: box.L + box.W, bottom: box.T + box.H }
        const rides =
          page.rigid &&
          page.size === `${target.width}:${target.height}` &&
          Math.abs(box.L - page.left + scrollX - page.sx) < 0.05 &&
          Math.abs(box.T - page.top + scrollY - page.sy) < 0.05 &&
          !page.pinned.some((el) => {
            const b = el.getBoundingClientRect()
            return b.width > 0 && b.height > 0 && b.right > region.left && b.left < region.right && b.bottom > region.top && b.top < region.bottom
          })
        const aged = now - page.at > 120
        const carried = rides && page.scrolled
        page.scrolled = false
        const again = !!page.ctx && (page.stale || (key !== page.key && !rides) || (!moving && aged && !carried))
        clearTimeout(page.timer)
        page.timer = 0
        if (carried && aged && !again && !moving) {
          whenSettled((timer) => (page.timer = timer), () => {
            page.stale = true
            if (triggerView) triggerView.repaint = true
            if (panelView) panelView.repaint = true
            engine?.wake()
          })
        }
        if (page.ctx && again) {
          page.stale = false; page.key = key; page.at = now
          page.size = `${target.width}:${target.height}`; page.left = box.L; page.top = box.T; page.sx = scrollX; page.sy = scrollY
          if (page.canvas.width !== target.width || page.canvas.height !== target.height) { page.canvas.width = target.width; page.canvas.height = target.height }
          page.ctx.setTransform(1, 0, 0, 1, 0, 0)
          page.ctx.clearRect(0, 0, target.width, target.height)
          page.ctx.setTransform(back.getTransform())
          const found = { pinned: [] as Element[], touched: false, loose: false }
          drawDom(page.ctx, document.body, {
            origin: { left: box.L, top: box.T },
            region,
            skip: (el) => el === host || el === content || el.hasAttribute('data-glass-skip'),
            onStale: () => { page.stale = true; repaint() },
            found,
          })
          page.pinned = found.pinned
          page.rigid = !found.loose && !found.touched
        }
        back.save()
        back.setTransform(1, 0, 0, 1, 0, 0)
        back.drawImage(page.canvas, 0, 0)
        back.restore()
        return again || recoloured
      },
      refract: 44,
      magnify: 0,
      dispersion: lerp(0.12, 0, card),
      blurCenter: 0.35,
      blurEdge: 2.2,
      frost: lerp(cover, cardCover, card),
      blur: CARD.blur * card,
      blurMix: CARD.frostMix,
    },
    screenX: s.body.cx,
    screenY: s.body.cy,
  })

  const mirrorOf = (box: Box, height: number): NonNullable<GlassLens['reflection']> => ({
    height,
    paint: (around, reach) => {
      drawAround(around, document.body, { left: box.L, top: box.T, width: box.W, height: box.H }, reach, {
        skip: (el) => el === host || el === content || el.hasAttribute('data-glass-skip'),
        onStale: dirty,
      })
    },
  })

  const readColours = () => {
    if (!host || !engine) return
    const s = engine.resolveColor(surfaceColorOf(host.parentElement))
    surface = [s[0], s[1], s[2]]
    let lightVal = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2] > 0.5
    tint = lightVal ? [1, 1, 1] : [0, 0, 0]
    cover = TINT
    cardCover = lightVal ? CARD.tint : CARD.darkTint
    cardTint = lightVal ? [1, 1, 1] : CARD.dark
    if ('glassFill' in host.dataset) {
      const had = 'glassReady' in host.dataset
      if (had) delete host.dataset.glassReady
      const fill = engine.resolveColor(getComputedStyle(host).backgroundColor)
      if (had) host.dataset.glassReady = ''
      if (fill[3] > 0.02) {
        tint = [fill[0], fill[1], fill[2]]
        cover = 1
        cardCover = FILLED
        cardTint = tint
        lightVal = 0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2] > 0.5
      }
    }
    lightTone = lightVal
    const tone = lightVal ? 'light' : 'dark'
    if (host.dataset.glassTone !== tone) host.dataset.glassTone = tone
    if (content) {
      if (content.dataset.glassTone !== tone) content.dataset.glassTone = tone
      panelRadius = parseFloat(getComputedStyle(content).borderTopLeftRadius) || 24
      const width = `${host.offsetWidth}px`
      if (matchWidth && content.style.width !== width) content.style.width = width
    }
  }

  let panelPage: Page | null = null
  const setTrigger = (canvas: HTMLCanvasElement | null) => {
    const el = canvas?.parentElement
    const ctx = canvas?.getContext('2d')
    engine = getGlassEngine()
    if (!canvas || !el || !ctx || !engine) return () => {}
    const e = engine
    host = el
    el.dataset.glassAnchor = ''
    if (tempo) el.dataset.glassTempo = tempo
    const page = newPage()
    const pages = [page]
    const advance = (dt: number, still: boolean): boolean => {
      const goal = isOpen() ? 1 : 0
      const live = !!panelRect()
      if (still) {
        open.x = goal; open.v = bridge.x = bridge.v = recoil.x = recoil.v = 0
        stepItems(goal, dt, true); rec = []; rewind = null
        if (!goal) release()
        return (moving = false)
      }
      if (goal && open.x === 0 && !pushed) {
        if (!pressed && !glowHold && glow.x < 0.08) light(undefined, undefined, 1, false, true)
        for (const p of [...pages, panelPage]) if (p) p.stale = true
        rec = []; recT = 0
      }
      if (quick()) dt *= goal ? QUICK.stretch.open : QUICK.stretch.close
      if (!goal && rewind === null && rec.length > 1 && open.x > 0.004) {
        const shown = (content?.querySelectorAll(ITEMS).length ?? 0) * TUNE.itemsGap + TUNE.itemsFade
        let i = rec.length - 1
        while (i > 0 && rec[i].open >= 0.995 && rec[i].bridge <= 0.02 && rec[i].reveal >= shown) i--
        rewind = rec[Math.min(i + 1, rec.length - 1)].t
      }
      if (goal && rewind !== null) {
        const at = rewind
        rec = rec.filter((f) => f.t <= at)
        recT = at; rewind = null; open.v = bridge.v = recoil.v = 0; pushed = open.x > 0.02
      }
      if (rewind !== null) {
        rewind -= dt * (TUNE.closeSpeed / Math.max(TUNE.openSpeed, 0.1))
        if (rewind <= 0) {
          rewind = null; rec = []; open.x = open.v = bridge.x = bridge.v = recoil.x = recoil.v = 0
          pushed = snapped = wasJoined = false
          stepItems(0, dt, true); release(); dirty()
          return (moving = false)
        }
        let j = rec.length - 2
        while (j > 0 && rec[j].t > rewind) j--
        const f0 = rec[j], f1 = rec[j + 1]
        const u = clamp((rewind - f0.t) / Math.max(f1.t - f0.t, 1e-4))
        open.x = lerp(f0.open, f1.open, u); bridge.x = lerp(f0.bridge, f1.bridge, u); recoil.x = lerp(f0.rc, f1.rc, u)
        open.v = bridge.v = recoil.v = 0; snapped = f0.snapped; wasJoined = joined
        stepItems(0, dt, false, lerp(f0.reveal, f1.reveal, u))
        return (moving = true)
      }
      const weight = Math.max(TUNE.weight, 0.1)
      const kick = TUNE.kick / weight
      const m1 = stepSpring(open, goal, goal ? { omega: TUNE.openSpeed, zeta: TUNE.openDamping } : { omega: TUNE.closeSpeed, zeta: 0.7 }, dt)
      const attached = live && (goal ? open.x < TUNE.detachAt : true)
      const m2 = stepSpring(bridge, attached ? 1 : 0, attached || !goal ? ATTACH : snapped ? LET_GO : { omega: TUNE.snapSpeed, zeta: 1 }, dt)
      if (goal && !pushed && open.x > 0.02) { pushed = true; recoil.v += kick * 0.5 }
      if (!goal) pushed = snapped = false
      if (wasJoined && !joined && goal && !snapped) { snapped = true; recoil.v += kick }
      if (!wasJoined && joined && !goal) recoil.v += kick * 0.5
      wasJoined = joined
      let m3 = stepSpring(recoil, 0, { omega: TUNE.recoilSpeed / Math.sqrt(weight), zeta: Math.min(TUNE.recoilDamping, 0.999) }, dt)
      if (m3 && Math.abs(recoil.x) < 0.006 && Math.abs(recoil.v) < 0.02) { recoil.x = recoil.v = 0; m3 = false }
      const m4 = stepItems(goal, dt, false)
      if (!goal && open.x < 0.004) release()
      moving = m1 || m2 || m3 || m4
      if (goal && moving && rec.length < 1500) { recT += dt; rec.push({ t: recT, open: open.x, bridge: bridge.x, rc: recoil.x, reveal, snapped }) }
      return moving
    }
    const view: GlassView = {
      canvas, ctx, dirty: true, visible: false, choices: false, pull: true, grow: 1,
      step: (dt, still) => {
        const now = isOpen()
        if (now !== wasOpen) { invalidateRects(); placed = -1 }
        const snap = still || (now !== wasOpen && byKey)
        wasOpen = now
        const morphing = advance(dt, snap)
        if (!morphing) invalidateRects()
        return stepSwell(dt, snap) || morphing
      },
      lens: (refresh) => {
        if (refresh) { invalidateRects(); readColours() }
        const s = shape()
        if (!s) return null
        carry(s)
        const { a } = s
        const longX = Math.ceil(Math.max(0, s.stretch.x - 1) * a.width * 0.5)
        const longY = Math.ceil(Math.max(0, s.stretch.y - 1) * a.height * 0.5)
        const box = { L: Math.floor(a.left - TRIGGER_PAD - longX), T: Math.floor(a.top - TRIGGER_PAD - longY), W: Math.ceil(a.width + 2 * (TRIGGER_PAD + longX)) + 1, H: Math.ceil(a.height * 1.8 + 2 * (TRIGGER_PAD + longY)) + 1 }
        const kx = s.sc * s.stretch.x, ky = s.sc * s.stretch.y
        write(canvas, 'transform-origin', `${a.left + a.width / 2 - box.L}px ${a.top + a.height / 2 - box.T}px`)
        write(canvas, 'scale', kx === 1 && ky === 1 ? '' : kx === ky ? (1 / kx).toFixed(6) : `${(1 / kx).toFixed(6)} ${(1 / ky).toFixed(6)}`)
        const o = SEAM_OVERLAP
        write(canvas, 'clip-path', s.c && panelDrawn && !s.parted ? `inset(${s.seam.top - box.T - o}px ${box.L + box.W - s.seam.right - o}px ${box.T + box.H - s.seam.bottom - o}px ${s.seam.left - box.L - o}px)` : '')
        return { ...lensFor(box, s, page, dirty, 0, 0), reflection: mirrorOf(box, a.height), blob: s.parted ? undefined : s.blob, left: box.L - a.left - s.edge.hostLeft, top: box.T - a.top - s.edge.hostTop }
      },
      drawn: () => { if (!ready) { ready = true; el.dataset.glassReady = '' } },
      lost: () => { ready = false; delete el.dataset.glassReady; view.grow = 1; if (content) content.dataset.glassOff = ''; release() },
    }
    triggerView = view
    const off = () => el.matches(":disabled, [aria-disabled='true']")
    const onDown = (ev: PointerEvent) => { if (off() || ev.button > 0 || HANDED_ON.has(ev)) return; pressed = true; light(ev.clientX, ev.clientY); dirty() }
    const onUp = () => { pressed = false; dirty() }
    let waiting: { id: number; control: Element } | null = null
    const onGate = (ev: PointerEvent) => {
      if (HANDED_ON.has(ev) || ev.button !== 0 || ev.pointerType === 'touch' || !(ev.target instanceof Element)) return
      const control = ev.target.closest('[aria-haspopup]')
      if (!control || !el.contains(control) || control.matches(":disabled, [data-disabled], [aria-disabled='true']")) return
      if (control.getAttribute('aria-expanded') === 'true' || isOpen()) return
      ev.stopPropagation()
      waiting = { id: ev.pointerId, control }
      onDown(ev)
    }
    const onRelease = (ev: PointerEvent) => {
      const held = waiting
      if (!held || ev.pointerId !== held.id) return
      waiting = null; pressed = false; dirty()
      if (ev.type !== 'pointerup' || !(ev.target instanceof Node) || !held.control.contains(ev.target)) return
      const press = new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, composed: true, view: window, pointerId: ev.pointerId, pointerType: ev.pointerType, isPrimary: ev.isPrimary, button: 0, buttons: 1, pressure: 0.5,
        width: ev.width, height: ev.height, clientX: ev.clientX, clientY: ev.clientY, screenX: ev.screenX, screenY: ev.screenY, ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey, altKey: ev.altKey, metaKey: ev.metaKey,
      })
      HANDED_ON.add(press)
      held.control.dispatchEvent(press)
      dirty()
    }
    const onEnter = (ev: PointerEvent) => { if (ev.pointerType !== 'mouse' || off()) return; hovered = true; dirty() }
    const onLeave = () => { pressed = hovered = false; dirty() }
    const onKey = () => { byKey = true }
    const onPointer = () => { byKey = false }
    addEventListener('keydown', onKey, { capture: true })
    addEventListener('pointerdown', onPointer, { capture: true })
    el.addEventListener('pointerdown', onGate, { capture: true })
    addEventListener('pointerup', onRelease, { capture: true })
    addEventListener('pointercancel', onRelease, { capture: true })
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    el.addEventListener('pointerenter', onEnter)
    el.addEventListener('pointerleave', onLeave)
    const io = new IntersectionObserver(([entry]) => { view.visible = entry.isIntersecting; dirty() })
    io.observe(el)
    const ro = new ResizeObserver(dirty)
    ro.observe(el)
    const onScroll = (ev: Event) => {
      invalidateRects()
      if (!(ev.target instanceof Element)) for (const p of [...pages, panelPage]) if (p) p.scrolled = true
      if (triggerView) triggerView.repaint = true
      if (panelView) panelView.repaint = true
      e.wake()
    }
    addEventListener('scroll', onScroll, { passive: true, capture: true })
    e.add(view)
    return () => {
      removeEventListener('keydown', onKey, { capture: true })
      removeEventListener('pointerdown', onPointer, { capture: true })
      el.removeEventListener('pointerdown', onGate, { capture: true })
      removeEventListener('pointerup', onRelease, { capture: true })
      removeEventListener('pointercancel', onRelease, { capture: true })
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('pointerenter', onEnter)
      el.removeEventListener('pointerleave', onLeave)
      for (const name of ['--glass-sway-y', '--glass-sway-sx', '--glass-sway-sy']) el.style.removeProperty(name)
      delete el.dataset.glassAnchor
      pressed = hovered = false
      e.remove(view)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      io.disconnect(); ro.disconnect()
      removeEventListener('scroll', onScroll, { capture: true })
      for (const p of pages) clearTimeout(p.timer)
      delete el.dataset.glassReady; delete el.dataset.glassTone
      triggerView = null; host = null
    }
  }

  const setPanel = (canvas: HTMLCanvasElement | null, hold: HTMLElement | null, cardShadow: HTMLElement | null) => {
    const el = canvas?.parentElement
    const ctx = canvas?.getContext('2d')
    if (!canvas || !el || !ctx) return () => {}
    const e = getGlassEngine()
    if (!e) { el.dataset.glassOff = ''; return () => {} }
    engine = e; content = el; holdEl = hold
    invalidateRects(); placed = -1
    const page = (panelPage = newPage())
    const view: GlassView = {
      canvas, ctx, dirty: true, visible: el.hasAttribute('data-open'), choices: false, step: () => moving,
      lens: (refresh) => {
        if (refresh) { invalidateRects(); readColours() }
        const s = shape()
        if (!s?.c || (s.t < 0.004 && !isOpen())) { panelDrawn = false; return null }
        const { a, c } = s
        const L = Math.floor(Math.min(a.left, c.left) - PAD)
        const T = Math.floor(Math.min(a.top, c.top) - PAD)
        const box = { L, T, W: Math.ceil(Math.max(a.right, c.right) + PAD - L), H: Math.ceil(Math.max(a.bottom, c.bottom) + PAD_BOTTOM - T) }
        const x0 = s.seam.left - L, y0 = s.seam.top - T
        write(canvas, 'clip-path', s.parted ? '' : `path(evenodd,"M0 0H${box.W}V${box.H}H0Z M${x0} ${y0}H${s.seam.right - L}V${s.seam.bottom - T}H${x0}Z")`)
        if (cardShadow && s.blob) {
          const bx = s.body.cx + s.blob.x, by = s.body.cy + s.blob.y
          const dx = bx - (c.left + c.width / 2)
          const dy = by - (c.top + c.height / 2)
          const sx = Math.max(0.05, (2 * s.blob.hx) / Math.max(c.width, 1))
          const sy = Math.max(0.05, (2 * s.blob.hy) / Math.max(c.height, 1))
          write(cardShadow, 'transform', `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`)
          write(cardShadow, 'opacity', s.out.toFixed(3))
        }
        const alone = s.parted && s.blob ? {
          cx: s.body.cx + s.blob.x - box.L, cy: s.body.cy + s.blob.y - box.T, hx: s.blob.hx, hy: s.blob.hy, radius: s.blob.r, blob: undefined,
          glow: s.lit && s.lit.blob ? { ...s.lit, x: s.lit.x - s.blob.x, y: s.lit.y - s.blob.y, halo: { around: 'body' as const, amount: s.out * s.lit.spill } } : undefined,
          screenX: s.body.cx + s.blob.x, screenY: s.body.cy + s.blob.y,
        } : {}
        const lightOf = !s.parted && triggerView ? triggerView : undefined
        return { ...lensFor(box, s, page, dirty, s.parted ? 1 : 0, 1), ...alone, lightOf, left: L - c.left - s.edge.left, top: T - c.top - s.edge.top }
      },
      drawn: () => { if (!panelDrawn) { panelDrawn = true; if (triggerView) triggerView.dirty = true } },
      lost: () => { el.dataset.glassOff = '' },
    }
    panelView = view
    const chosen = (item: Element | null | undefined): item is Element => !!item && !item.matches("[data-disabled], [aria-disabled='true']")
    const onPick = (ev: PointerEvent) => { if (ev.button > 0 || !(ev.target instanceof Element) || !chosen(ev.target.closest(PICKS))) return; light(ev.clientX, ev.clientY, 1, true); dirty() }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return
      const item = document.activeElement?.closest(PICKS) ?? el.querySelector(`${ITEMS}[data-highlighted]`)
      if (!chosen(item) || !el.contains(item)) return
      const r = item.getBoundingClientRect()
      light(r.left + r.width / 2, r.top + r.height / 2, 1, true); dirty()
    }
    el.addEventListener('pointerdown', onPick)
    el.addEventListener('keydown', onKey)
    const own = /--glass-(?:items|out|gap|fade|ride-y)\s*:[^;]*;?\s*/g
    const mo = new MutationObserver((records) => {
      const now = (el.getAttribute('style') ?? '').replace(own, '')
      if (records.every((r) => r.attributeName === 'style')) {
        if (records.some((r) => (r.oldValue ?? '').replace(own, '') !== now)) { if (triggerView) triggerView.repaint = true; view.repaint = true; e.wake() }
        return
      }
      if (isOpen()) view.visible = true
      dirty()
    })
    mo.observe(el, { attributes: true, attributeOldValue: true, attributeFilter: ['data-open', 'data-closed', 'data-ending-style', 'data-side', 'style'] })
    const ro = new ResizeObserver(dirty)
    ro.observe(el)
    const io = new IntersectionObserver(([entry]) => { view.visible = entry.isIntersecting; dirty() })
    io.observe(el)
    e.add(view)
    dirty()
    return () => {
      e.remove(view); el.removeEventListener('pointerdown', onPick); el.removeEventListener('keydown', onKey)
      ctx.clearRect(0, 0, canvas.width, canvas.height); mo.disconnect(); ro.disconnect(); io.disconnect()
      delete el.dataset.glassTone; panelView = null; clearTimeout(page.timer); panelPage = null; panelDrawn = false; content = null; holdEl = null; dirty()
    }
  }

  const setTempo = (next: GlassTempo | undefined) => {
    tempo = next
    if (!host) return
    if (next) host.dataset.glassTempo = next
    else delete host.dataset.glassTempo
  }
  return { setTrigger, setPanel, setTempo }
}

export type GlassPopup = ReturnType<typeof createMorph>
export const GlassPopupContext = createContext<GlassPopup | null>(null)
const canvasStyle = { position: 'absolute', zIndex: -1, maxWidth: 'none', pointerEvents: 'none', width: 0, height: 0 } as const

export function GlassPopupSurface({ popup: morph }: { popup: GlassPopup }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const holdRef = useRef<HTMLSpanElement>(null)
  const shadowRef = useRef<HTMLSpanElement>(null)
  useEffect(() => morph.setPanel(canvasRef.current, holdRef.current, shadowRef.current), [morph])
  return (
    <>
      <canvas ref={canvasRef} aria-hidden style={canvasStyle} />
      <span ref={holdRef} aria-hidden data-glass-hold="" />
      <span ref={shadowRef} aria-hidden data-glass-card-shadow="" />
    </>
  )
}

export function GlassPopupAnchor({ popup }: { popup: GlassPopup }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => popup.setTrigger(canvasRef.current), [popup])
  return (
    <>
      <GlassStyles />
      <style href="liquid-glass-popup" precedence="default">{CSS}</style>
      <canvas ref={canvasRef} aria-hidden style={canvasStyle} />
    </>
  )
}

export function useGlassPopup({ matchWidth = false, tempo }: { matchWidth?: boolean; tempo?: GlassTempo } = {}): GlassPopup {
  const popup = useMemo(() => createMorph(matchWidth), [matchWidth])
  popup.setTempo(tempo)
  return popup
}
