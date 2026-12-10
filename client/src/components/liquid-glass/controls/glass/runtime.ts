import { HANDED_ON, LIGHT, stepSpring, type Spring } from '../../engine'
import type { LensState } from './physics'
import { glassTokens, hexToRgb, type GlassThemeName, type GlassTokens } from './tokens'
export type GlassViewSpec = {
  width: number; height: number; unit: number; step?: (dt: number, reducedMotion: boolean) => boolean
  draw: (bg: CanvasRenderingContext2D, fg: CanvasRenderingContext2D, tokens: GlassTokens, theme: GlassThemeName) => LensState
  fgUnderLens?: number; cursorLight?: boolean; alwaysRender?: boolean
}
export type GlassViewStats = { renders: number; ms: number }
export type GlassViewHandle = { invalidate: () => void; dispose: () => void; stats: () => GlassViewStats }
type Vec2 = [number, number]
type Vec3 = [number, number, number]
type Vec4 = [number, number, number, number]
type Uniforms = {
  size: Vec2; unit: number; devicePx: number; blurShift: number; center: Vec2; half: Vec2; radius: number; bevel: number
  refract: number; mag: number; disp: number; blurC: number; blurE: number; frost: number; rim: number; caustic: number
  inner: number; topRefl: number; shOp: number; shSoft: number; shOff: number; stretch: Vec2; shift: Vec2
  frostCenter: Vec3; frostEdge: Vec3; surface: Vec3; lensOn: number; lightDir: Vec2; lightMix: number; light: Vec4; fgHide: number
}
type View = {
  canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; spec: () => GlassViewSpec; bgCanvas: HTMLCanvasElement; fgCanvas: HTMLCanvasElement
  bgTex: WebGLTexture | null; fgTex: WebGLTexture | null; u: Uniforms; devW: number; devH: number; dpr: number; dirty: boolean; visible: boolean
  surface: string; lensX: number; lensY: number; aim: number; lensHx: number; lensHy: number
  light: { glow: Spring; x: number; y: number; press: boolean; key: boolean }; renders: number; renderMs: number
}
const createUniforms = (): Uniforms => ({
  size: [1, 1], unit: 1, devicePx: 1, blurShift: 0, center: [0, 0], half: [1, 1], radius: 1, bevel: 1, refract: 0, mag: 0, disp: 0,
  blurC: 0.35, blurE: 2.2, frost: 0, rim: 0.55, caustic: 0.08, inner: 0.1, topRefl: 0.3, shOp: 0.12, shSoft: 34, shOff: 22,
  stretch: [1, 1], shift: [0, 0], frostCenter: [0.98, 0.98, 0.99], frostEdge: [0.89, 0.89, 0.91], surface: [0.87, 0.87, 0.89],
  lensOn: 1, lightDir: [0, -1], lightMix: 0, light: [0, 0, 1, 0], fgHide: 0,
})
const QUAD = new Float32Array([-1, 1, 0, 1, -1, -1, 0, 0, 1, 1, 1, 1, -1, -1, 0, 0, 1, -1, 1, 0, 1, 1, 1, 1])
const VERTEX = `#version 300 es
in vec2 aPos; in vec2 aUv; out vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4(aPos, 0.0, 1.0); }`
const FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(std140) uniform Lens {
  vec2 uSize; float uUnit; vec2 uCenter; vec2 uStretch; vec2 uHalf; float uRadius; float uBevel; float uRefract; vec2 uShift;
  float uMag; float uDisp; float uBlurC; float uBlurE; float uBlurShift; vec3 uSurface; float uTopRefl; vec3 uFrostCenter;
  vec3 uFrostEdge; float uFrost; float uInner; vec2 uLightDir; float uLightMix; float uDevicePx; float uRim; float uCaustic;
  vec4 uLight; float uLensOn; float uFgHide; float uShSoft; float uShOff; float uShOp;
};
uniform sampler2D uBack, uFront;
in vec2 vUv; out vec4 outColor;
float rr(vec2 p) { vec2 q = abs(p) - uHalf + uRadius; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius; }
float dome(float d) { return sqrt(1.0 - pow(1.0 - pow(clamp(-d / uBevel, 0.0, 1.0), 0.7142857142857143), 2.0)); }
vec2 toSt(vec2 pt) { vec2 a = pt * uUnit; return clamp(vec2(a.x / uSize.x, 1.0 - a.y / uSize.y), vec2(0.0005), vec2(0.9995)); }
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uSize, p = px / uUnit, local = (p - uCenter) / uStretch;
  vec4 base = texture(uBack, vUv);
  float dist = rr(local), h = dome(dist), dx = rr(local + vec2(1.25, 0.0)), dy = rr(local + vec2(0.0, 1.25));
  vec3 normal = normalize(vec3(-(vec2(dome(dx) - h, dome(dy) - h) / 1.25) * 42.0, 1.0));
  float depth = clamp(1.0 - h, 0.0, 1.0), edge = smoothstep(uBevel * 0.35, 0.0, -dist);
  vec2 sdfDir = normalize(vec2(dx - dist, dy - dist)), refr = -(sdfDir * uRefract * pow(edge, 1.6));
  vec2 basePt = uCenter + uShift + local / (uMag * h + 1.0);
  float disp = uDisp * 0.35, lod = max(mix(uBlurC, uBlurE, pow(edge, 1.3)) + uBlurShift, 0.0);
  vec4 tR = textureLod(uBack, toSt(basePt + refr * (1.0 + disp)), lod), tG = textureLod(uBack, toSt(basePt + refr), lod), tB = textureLod(uBack, toSt(basePt + refr * (1.0 - disp)), lod);
  vec3 glass = vec3((tR.xyz + (1.0 - tR.w) * uSurface).x, (tG.xyz + (1.0 - tG.w) * uSurface).y, (tB.xyz + (1.0 - tB.w) * uSurface).z);
  float nx = local.x / uHalf.x;
  glass *= pow(clamp(vec3(1.0) - vec3(1.0, 1.0, 0.72) * (smoothstep(0.75, -0.05, local.y / uHalf.y) * (nx * -0.12 + 1.0) * uTopRefl * 0.6 + 0.02), vec3(0.0), vec3(1.0)), vec3(0.45454545454545453));
  glass = mix(glass, mix(uFrostCenter, uFrostEdge, pow(depth, 1.6)), uFrost);
  float up = clamp(-sdfDir.y, 0.0, 1.0), left = clamp(-sdfDir.x, 0.0, 1.0), right = clamp(sdfDir.x, 0.0, 1.0), down = clamp(sdfDir.y, 0.0, 1.0);
  glass *= pow(clamp(1.0 - smoothstep(uBevel * -0.19, uBevel * -0.024, dist) * (up + left * 0.6 + right * 0.3 + down * 0.15) * uInner * 2.2, 0.0, 1.0), 0.45454545454545453);
  glass *= pow(clamp(1.0 - smoothstep(uBevel * -0.73, uBevel * -0.13, dist) * left * uInner * 2.0, 0.0, 1.0), 0.45454545454545453);
  glass *= pow(clamp(1.0 - exp(-pow((dist + uBevel * 0.45) / (uBevel * 0.26), 2.0)) * (right * 0.9 + up * 0.5 + left * 0.4 + down * 0.3) * uInner * 1.5, 0.0, 1.0), 0.45454545454545453);
  float lightCos = dot(sdfDir, uLightDir), facing = clamp(lightCos, 0.0, 1.0), away = clamp(-lightCos, 0.0, 1.0), lean = uLightMix * 0.4, rimW = max(uDevicePx * 1.1, 1.0);
  vec3 rimCol = mix(vec3(1.0), mix(vec3(0.82, 0.9, 1.08), vec3(1.2, 0.95, 0.78), smoothstep(0.1, -0.5, nx)), down * 0.6);
  rimCol = mix(rimCol, vec3(0.12, 0.6, 1.2), mix(left, away, lean) * 0.85);
  glass += rimCol * (smoothstep(rimW * 1.6, 0.0, abs(dist + rimW * 1.8)) * mix(pow(right, 2.0) * exp(-pow(local.y / 30.0, 2.0)) * 0.9 + pow(down, 2.0) * 0.2 + pow(left, 2.0) * 0.55, pow(facing, 2.0) * 0.9 + pow(away, 2.0) * 0.55, lean) * uRim + pow(clamp(1.0 - normal.z, 0.0, 1.0), 6.0) * mix(right, facing, lean) * 0.02);
  glass += vec3(1.0, 0.92, 0.86) * smoothstep(0.72, 0.98, depth) * down * uCaustic;
  glass = mix(glass, vec3(1.0), uLight.w * max(1.0 - length(p - uCenter - uLight.xy) / max(uLight.z, 0.001), 0.0));
  float aa = max(fwidth(dist), 0.0001), mask = smoothstep(aa, -aa, dist) * uLensOn;
  vec4 fg = texture(uFront, vUv) * (1.0 - mask * (1.0 - uFrost) * uFgHide);
  float shNear = (1.0 - smoothstep(-6.0, uShSoft, rr(local - vec2(0.0, uShOff)))) * uShOp;
  float shFar = (1.0 - smoothstep(-10.0, uShSoft * 1.5, rr(local - vec2(0.0, uShOff * 1.6)))) * uShOp;
  float keep = pow(clamp(1.0 - clamp((shNear + shFar) * (smoothstep(-0.1, 0.9, local.y / uHalf.y) * 0.92 + 0.08) * smoothstep(-4.0, 14.0, dist), 0.0, 0.85) * smoothstep(0.0, 14.0, min(min(px.x, px.y), min(uSize.x - px.x, uSize.y - px.y))) * uLensOn, 0.0, 1.0), 0.45454545454545453);
  outColor = max(fg + mix(vec4(base.xyz * keep, base.w + (1.0 - base.w) * (1.0 - keep)), vec4(clamp(glass, 0.0, 1.0), 1.0), mask) * (1.0 - fg.w), 0.0);
}`
const UNIFORMS = ['uSize', 'uUnit', 'uCenter', 'uStretch', 'uHalf', 'uRadius', 'uBevel', 'uRefract', 'uShift', 'uMag', 'uDisp', 'uBlurC', 'uBlurE', 'uBlurShift', 'uSurface', 'uTopRefl', 'uFrostCenter', 'uFrostEdge', 'uFrost', 'uInner', 'uLightDir', 'uLightMix', 'uDevicePx', 'uRim', 'uCaustic', 'uLight', 'uLensOn', 'uFgHide', 'uShSoft', 'uShOff', 'uShOp'] as const
const UNIFORM_KEYS: readonly [keyof Uniforms, (typeof UNIFORMS)[number]][] = [
  ['size', 'uSize'], ['unit', 'uUnit'], ['devicePx', 'uDevicePx'], ['blurShift', 'uBlurShift'], ['center', 'uCenter'], ['half', 'uHalf'],
  ['radius', 'uRadius'], ['bevel', 'uBevel'], ['refract', 'uRefract'], ['mag', 'uMag'], ['disp', 'uDisp'], ['blurC', 'uBlurC'], ['blurE', 'uBlurE'],
  ['frost', 'uFrost'], ['rim', 'uRim'], ['caustic', 'uCaustic'], ['inner', 'uInner'], ['topRefl', 'uTopRefl'], ['shOp', 'uShOp'], ['shSoft', 'uShSoft'],
  ['shOff', 'uShOff'], ['stretch', 'uStretch'], ['shift', 'uShift'], ['frostCenter', 'uFrostCenter'], ['frostEdge', 'uFrostEdge'], ['surface', 'uSurface'],
  ['lensOn', 'uLensOn'], ['lightDir', 'uLightDir'], ['lightMix', 'uLightMix'], ['light', 'uLight'], ['fgHide', 'uFgHide'],
]
const makeLayer = () => Object.assign(document.createElement('canvas'), { width: 2, height: 2 })
const themeOf = (el: HTMLElement): GlassThemeName => {
  const s = el.closest('[data-theme]')?.getAttribute('data-theme')
  return s ? (s === 'dark' ? 'dark' : 'light') : document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}
const setVec3 = (u: Vec3, hex: string) => { const [r, g, b] = hexToRgb(hex); u[0] = r; u[1] = g; u[2] = b }

async function createRuntime() {
  const glCanvas = document.createElement('canvas')
  const gl = glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
  if (!gl) throw new Error('WebGL2 is not available')
  let glW = 0, glH = 0, at: Record<(typeof UNIFORMS)[number], number>, block = new Float32Array(0), alive = false
  function setUp() {
    const compile = (type: number, src: string) => { const sh = gl!.createShader(type)!; gl!.shaderSource(sh, src); gl!.compileShader(sh); return sh }
    const vs = compile(gl!.VERTEX_SHADER, VERTEX), fs = compile(gl!.FRAGMENT_SHADER, FRAGMENT), prog = gl!.createProgram()!
    gl!.attachShader(prog, vs); gl!.attachShader(prog, fs); gl!.bindAttribLocation(prog, 0, 'aPos'); gl!.bindAttribLocation(prog, 1, 'aUv'); gl!.linkProgram(prog)
    if (!gl!.getProgramParameter(prog, gl!.LINK_STATUS)) {
      if (gl!.isContextLost()) return false
      for (const sh of [vs, fs]) if (!gl!.getShaderParameter(sh, gl!.COMPILE_STATUS)) console.warn('[liquid-glass] control shader failed to compile', gl!.getShaderInfoLog(sh))
      throw new Error('The glass shader did not link')
    }
    gl!.useProgram(prog); gl!.bindBuffer(gl!.ARRAY_BUFFER, gl!.createBuffer()); gl!.bufferData(gl!.ARRAY_BUFFER, QUAD, gl!.STATIC_DRAW)
    gl!.enableVertexAttribArray(0); gl!.vertexAttribPointer(0, 2, gl!.FLOAT, false, 16, 0)
    gl!.enableVertexAttribArray(1); gl!.vertexAttribPointer(1, 2, gl!.FLOAT, false, 16, 8)
    const lens = gl!.getUniformBlockIndex(prog, 'Lens'); gl!.uniformBlockBinding(prog, lens, 0)
    const offsets: number[] = gl!.getActiveUniforms(prog, gl!.getUniformIndices(prog, [...UNIFORMS])!, gl!.UNIFORM_OFFSET)
    at = Object.fromEntries(UNIFORMS.map((name, i) => [name, offsets[i] / 4])) as typeof at
    block = new Float32Array(gl!.getActiveUniformBlockParameter(prog, lens, gl!.UNIFORM_BLOCK_DATA_SIZE) / 4)
    gl!.bindBufferBase(gl!.UNIFORM_BUFFER, 0, gl!.createBuffer()); gl!.bufferData(gl!.UNIFORM_BUFFER, block.byteLength, gl!.DYNAMIC_DRAW)
    gl!.uniform1i(gl!.getUniformLocation(prog, 'uBack'), 0); gl!.uniform1i(gl!.getUniformLocation(prog, 'uFront'), 1)
    gl!.disable(gl!.BLEND); gl!.disable(gl!.DEPTH_TEST)
    gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, true); gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl!.pixelStorei(gl!.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl!.NONE)
    return true
  }
  alive = setUp()
  const upload = (tex: WebGLTexture | null, unit: number, layer: HTMLCanvasElement, mip: boolean) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    if (!tex) {
      tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    } else gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, layer)
    if (mip) gl.generateMipmap(gl.TEXTURE_2D)
    return tex
  }
  const views = new Set<View>(), reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let raf = 0, last = 0
  const wake = () => { if (!raf) raf = requestAnimationFrame(tick) }
  glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); alive = false })
  glCanvas.addEventListener('webglcontextrestored', () => {
    for (const v of views) { v.bgTex = v.fgTex = null; v.dirty = true }
    glW = glCanvas.width; glH = glCanvas.height; alive = setUp(); wake()
  })
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) for (const v of views) if (v.canvas === e.target) { v.visible = e.isIntersecting; if (v.visible) v.dirty = true }
    wake()
  })
  const themeChanged = () => { views.forEach((v) => (v.dirty = true)); wake() }
  new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'], subtree: true })
  new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  const resizeLayers = (v: View, spec: GlassViewSpec) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), devW = Math.max(2, Math.round(spec.width * dpr)), devH = Math.max(2, Math.round(spec.height * dpr))
    if (devW === v.devW && devH === v.devH && dpr === v.dpr) return
    v.devW = devW; v.devH = devH; v.dpr = dpr
    for (const c of [v.canvas, v.bgCanvas, v.fgCanvas]) { c.width = devW; c.height = devH }
  }
  const pointer = { x: 0, y: 0, active: false, moved: false, mix: 0 }, beam = { x: 0, y: 0, over: null as EventTarget | null, id: -1 }
  window.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = pointer.moved = true; wake() }, { passive: true })
  window.addEventListener('scroll', () => { pointer.moved = true; wake() }, { passive: true, capture: true })
  document.documentElement.addEventListener('pointerleave', () => { pointer.active = false; pointer.moved = true; wake() })
  for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'pointerout'] as const) window.addEventListener(t, wake, { passive: true, capture: true })
  window.addEventListener('pointermove', (e) => { if (LIGHT.on && e.pointerId === beam.id) { beam.x = e.clientX; beam.y = e.clientY; beam.over = e.target } }, { passive: true, capture: true })
  window.addEventListener('pointerdown', (e) => { if (LIGHT.on && e.button === 0 && !HANDED_ON.has(e)) { beam.x = e.clientX; beam.y = e.clientY; beam.over = e.target; beam.id = e.pointerId } }, { passive: true, capture: true })
  const lift = (e: PointerEvent) => { if (e.pointerId === beam.id) { beam.id = -1; for (const v of views) v.light.press = false } }
  window.addEventListener('pointerup', lift, { passive: true, capture: true }); window.addEventListener('pointercancel', lift, { passive: true, capture: true })
  const key = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return
    const down = e.type === 'keydown'
    if (down && (!LIGHT.on || e.repeat)) return
    const focused = document.activeElement
    for (const v of views) {
      const host = v.canvas.parentElement, held = down && !!focused && !!host && (host.contains(focused) || focused.contains(host))
      if (held && !v.light.key && !v.light.press) v.light.x = v.light.y = 0
      v.light.key = held
    }
    wake()
  }
  window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true)
  window.addEventListener('focusout', () => { for (const v of views) v.light.key = false; wake() }, true)
  const pointerLight = (v: View, spec: GlassViewSpec, dt: number, still: boolean) => {
    const l = v.light, u = v.u.light
    if (!LIGHT.on && l.glow.x === 0 && u[3] === 0) return { changed: false, moving: false }
    if (LIGHT.on && v.lensHx > 0 && beam.id !== -1 && !l.press) {
      const rect = v.canvas.getBoundingClientRect(), cx = rect.left + v.lensX * spec.unit, cy = rect.top + v.lensY * spec.unit, host = v.canvas.parentElement
      if (Math.abs(beam.x - cx) <= v.lensHx * spec.unit && Math.abs(beam.y - cy) <= v.lensHy * spec.unit && !!host && beam.over instanceof Node && host.contains(beam.over) && !host.matches(':disabled, [data-disabled], [aria-disabled="true"]')) {
        l.press = true; l.x = beam.x - cx; l.y = beam.y - cy
      }
    }
    const held = l.press || l.key, target = LIGHT.on && held ? LIGHT.press : 0
    let moving = false
    if (still) { l.glow.x = target; l.glow.v = 0 }
    else moving = stepSpring(l.glow, target, held ? { omega: (2 * Math.PI) / Math.max(LIGHT.rise, 0.01), zeta: Math.min(1, Math.max(0.05, 1 - LIGHT.riseBounce)) } : { omega: (2 * Math.PI) / Math.max(LIGHT.fade, 0.01), zeta: 1 }, dt)
    const shine = Math.min(1, Math.max(0, l.glow.x)), strength = themeOf(v.canvas) === 'dark' ? LIGHT.strengthDark : LIGHT.strength
    const span = Math.min(Math.max(LIGHT.sizeMin, LIGHT.sizeMax), Math.max(LIGHT.sizeMin, LIGHT.size * 2 * Math.max(v.lensHx, v.lensHy) * spec.unit))
    const next = shine > 0 ? [l.x / spec.unit, l.y / spec.unit, span / spec.unit, shine * Math.min(1, Math.max(0, strength))] : [0, 0, 1, 0]
    const changed = next.some((val, i) => val !== u[i])
    if (changed) for (let i = 0; i < 4; i++) u[i] = next[i]
    return { changed, moving }
  }
  const aimLight = (v: View, spec: GlassViewSpec) => {
    const rect = v.canvas.getBoundingClientRect(), dx = pointer.x - (rect.left + v.lensX * spec.unit), dy = pointer.y - (rect.top + v.lensY * spec.unit)
    const aim = Math.hypot(dx, dy) > 0.5 ? Math.round(Math.atan2(dy, dx) * (360 / Math.PI)) : v.aim, mix = spec.cursorLight ? pointer.mix : 0
    const same = mix === v.u.lightMix && (mix === 0 || aim === v.aim)
    if (aim !== v.aim) { v.aim = aim; v.u.lightDir[0] = Math.cos((aim * Math.PI) / 360); v.u.lightDir[1] = Math.sin((aim * Math.PI) / 360) }
    v.u.lightMix = mix
    return !same
  }
  const present = (v: View) => {
    if (!alive || !v.bgTex || !v.fgTex) return
    if (glW < v.devW || glH < v.devH) { glW = glCanvas.width = Math.max(glW, v.devW); glH = glCanvas.height = Math.max(glH, v.devH) }
    gl.viewport(0, glH - v.devH, v.devW, v.devH)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, v.bgTex)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, v.fgTex)
    for (const [k, uname] of UNIFORM_KEYS) {
      const val = v.u[k]
      if (typeof val === 'number') block[at[uname]] = val
      else block.set(val, at[uname])
    }
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, block); gl.drawArrays(gl.TRIANGLES, 0, 6)
    v.ctx.clearRect(0, 0, v.devW, v.devH); v.ctx.drawImage(glCanvas, 0, 0, v.devW, v.devH, 0, 0, v.devW, v.devH)
  }
  const render = (v: View, refresh: boolean) => {
    const t0 = performance.now(), spec = v.spec()
    resizeLayers(v, spec)
    const theme = themeOf(v.canvas), tokens = glassTokens[theme], bg = v.bgCanvas.getContext('2d')!, fg = v.fgCanvas.getContext('2d')!
    for (const ctx of [bg, fg]) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, v.devW, v.devH); ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0) }
    const lens = spec.draw(bg, fg, tokens, theme)
    if (alive) { v.bgTex = upload(v.bgTex, 0, v.bgCanvas, true); v.fgTex = upload(v.fgTex, 1, v.fgCanvas, false) }
    const u = v.u, unitPx = spec.unit * v.dpr
    Object.assign(u, {
      unit: unitPx, devicePx: 1 / unitPx, blurShift: Math.log2(Math.max(unitPx / 2.27, 1e-3)),
      radius: Math.max(0, Math.min(lens.radius, Math.min(lens.hx, lens.hy) - 0.5)), bevel: Math.max(lens.bevel, 1),
      refract: lens.refract, mag: lens.mag, disp: lens.disp, blurC: lens.blurCenter, blurE: lens.blurEdge, frost: lens.frost,
      rim: lens.rim, caustic: lens.caustic, inner: lens.inner, topRefl: lens.topRefl, shOp: lens.shadowOpacity, shSoft: lens.shadowSoftness,
      shOff: lens.shadowOffset, lensOn: lens.visible === false ? 0 : 1, fgHide: spec.fgUnderLens ?? 0,
    })
    u.size[0] = v.devW; u.size[1] = v.devH; u.center[0] = lens.x; u.center[1] = lens.y
    u.half[0] = Math.max(lens.hx, 0.5); u.half[1] = Math.max(lens.hy, 0.5)
    u.stretch[0] = lens.stretchX; u.stretch[1] = lens.stretchY; u.shift[0] = lens.shiftX; u.shift[1] = 0
    setVec3(u.frostCenter, lens.frostCenter ?? tokens.frostCenter); setVec3(u.frostEdge, lens.frostEdge ?? tokens.frostEdge)
    if (refresh || !v.surface) v.surface = getComputedStyle(v.canvas).getPropertyValue('--glass-surface').trim() || tokens.surface
    setVec3(u.surface, v.surface.startsWith('#') ? v.surface : tokens.surface)
    v.lensX = lens.x; v.lensY = lens.y; v.lensHx = lens.visible === false ? 0 : lens.hx * lens.stretchX; v.lensHy = lens.visible === false ? 0 : lens.hy * lens.stretchY
    aimLight(v, spec); present(v); v.renders++; v.renderMs += performance.now() - t0
  }
  function tick(now: number) {
    raf = 0
    const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60
    last = now
    const mixTarget = pointer.active ? 1 : 0, mixBefore = pointer.mix
    pointer.mix = reducedMotion.matches ? mixTarget : pointer.mix + (mixTarget - pointer.mix) * Math.min(1, dt * 6)
    if (Math.abs(pointer.mix - mixTarget) < 0.002) pointer.mix = mixTarget
    const relight = pointer.moved || pointer.mix !== mixBefore
    pointer.moved = false
    let running = pointer.mix !== mixTarget
    for (const v of views) {
      const spec = v.spec(), moving = spec.step?.(dt, reducedMotion.matches) ?? false
      if (moving) running = true
      if (!v.visible) continue
      const lit = pointerLight(v, spec, dt, reducedMotion.matches)
      if (lit.moving) running = true
      if (moving || v.dirty || spec.alwaysRender) {
        const refresh = v.dirty; v.dirty = false; render(v, refresh)
        if (spec.alwaysRender) running = true
      } else if (relight && v.devW > 0) {
        const s = v.spec()
        if ((s.cursorLight && aimLight(v, s)) || lit.changed) present(v)
      } else if (lit.changed && v.devW > 0) present(v)
    }
    if (running) raf = requestAnimationFrame(tick)
    else last = 0
  }
  wake()
  return {
    async createView(canvas: HTMLCanvasElement, spec: () => GlassViewSpec): Promise<GlassViewHandle> {
      const view: View = {
        canvas, ctx: canvas.getContext('2d', { willReadFrequently: false })!, spec, bgCanvas: makeLayer(), fgCanvas: makeLayer(),
        bgTex: null, fgTex: null, u: createUniforms(), devW: 0, devH: 0, dpr: 0, dirty: true, visible: true, surface: '',
        lensX: 0, lensY: 0, aim: 9999, lensHx: 0, lensHy: 0, light: { glow: { x: 0, v: 0 }, x: 0, y: 0, press: false, key: false }, renders: 0, renderMs: 0,
      }
      views.add(view); io.observe(canvas); resizeLayers(view, spec()); wake()
      return {
        invalidate: () => { view.dirty = true; wake() },
        stats: () => ({ renders: view.renders, ms: view.renderMs }),
        dispose: () => { views.delete(view); io.unobserve(canvas); gl.deleteTexture(view.bgTex); gl.deleteTexture(view.fgTex) },
      }
    },
  }
}
let runtime: ReturnType<typeof createRuntime> | null = null
export const getGlassRuntime = () => (runtime ??= createRuntime())
