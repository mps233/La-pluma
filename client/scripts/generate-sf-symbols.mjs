#!/usr/bin/env node
/**
 * Regenerates `client/src/icons/sfSymbolData.ts` from Apple's SF Symbols.
 *
 * Every icon in the client is drawn from the SF Symbols catalog, so the SVG
 * outlines are extracted once from Apple's own exporter and committed. The app
 * never loads the font and never ships the catalog: each symbol contributes only
 * its outline paths.
 *
 * Usage (macOS with the SF Symbols app installed):
 *
 *   node client/scripts/generate-sf-symbols.mjs
 *
 * Set SF_SYMBOLS_BIN to point at a different `sfsymbols` executable.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Apple's exporter, shipped inside the SF Symbols app bundle. */
const SF_SYMBOLS_BIN =
  process.env.SF_SYMBOLS_BIN ??
  '/Applications/SF Symbols Beta.app/Contents/Executables/sfsymbols'

/**
 * The catalog's em frame, in the exporter's template coordinates.
 *
 * The exporter lays every symbol out on one 3300x2200 template: the regular
 * weight column is centred on x=1449.85 and the baseline sits at y=696. A symbol
 * keeps its own width inside that frame, which is what makes a chevron read
 * narrower than a shipping box at the same point size.
 */
const EM = { centreX: 1449.85, centreY: 661, height: 86 }

/** Breathing room around the ink, in em units, so no edge touches the viewBox. */
const PADDING = 2

/** Every symbol the client draws. Keep in sync with `icons/index.tsx`. */
const SYMBOLS = [
  'airplane', 'alarm', 'archivebox',
  'arrow.clockwise', 'arrow.counterclockwise', 'arrow.down',
  'arrow.down.right.and.arrow.up.left', 'arrow.down.to.line', 'arrow.left',
  'arrow.right', 'arrow.triangle.pull', 'arrow.up',
  'arrow.up.circle', 'arrow.up.left.and.arrow.down.right', 'backward.end.fill',
  'backward.fill', 'bag', 'battery.100percent.bolt',
  'bell', 'bicycle', 'bolt.fill',
  'bolt.horizontal.circle', 'book', 'building.2',
  'cable.connector.slash', 'calendar', 'camera',
  'car.fill', 'chart.bar', 'chart.line.uptrend.xyaxis',
  'checkmark', 'checkmark.circle', 'checkmark.shield',
  'chevron.down', 'chevron.left.forwardslash.chevron.right', 'chevron.right',
  'chevron.up', 'circle.grid.2x2.fill', 'clipboard',
  'clock', 'clock.arrow.circlepath', 'cpu',
  'crown', 'cup.and.saucer.fill', 'desktopcomputer',
  'die.face.5', 'display', 'doc.badge.plus',
  'doc.on.clipboard', 'doc.on.doc', 'doc.text',
  'dollarsign.circle', 'dot.radiowaves.left.and.right', 'ellipsis',
  'eraser', 'exclamationmark.circle', 'exclamationmark.triangle',
  'eye', 'eye.slash', 'flask',
  'folder', 'fork.knife', 'forward.end.fill',
  'forward.fill', 'gamecontroller.fill', 'gearshape',
  'gearshape.2', 'gift', 'globe',
  'graduationcap', 'hammer', 'headphones',
  'heart.fill', 'house', 'info.circle',
  'internaldrive', 'ipad', 'iphone',
  'key', 'laptopcomputer', 'line.3.horizontal.decrease',
  'link', 'list.bullet', 'list.clipboard',
  'location.fill', 'lock', 'magnifyingglass',
  'memorychip', 'message.fill', 'mic.fill',
  'minus', 'minus.circle', 'moon',
  'music.note', 'paintbrush', 'paperplane',
  'pause', 'pause.fill', 'pencil',
  'person.2', 'person.crop.circle.badge.questionmark', 'phone.down.fill',
  'phone.fill', 'pin', 'play.circle',
  'play.fill', 'plus', 'plus.app',
  'plus.circle', 'power', 'powerplug',
  'progress.indicator', 'puzzlepiece', 'record.circle',
  'record.circle.fill', 'rectangle.3.group', 'rectangle.badge.plus',
  'server.rack', 'shippingbox', 'shippingbox.fill',
  'sidebar.left', 'slider.horizontal.3', 'sparkles',
  'speaker.wave.3.fill', 'speedometer', 'square.and.arrow.down',
  'square.and.arrow.up', 'square.grid.2x2', 'star',
  'star.fill', 'stop.fill', 'sun.max',
  'target', 'thermometer', 'timer',
  'trash', 'video.fill', 'wifi.slash',
  'xmark'
]

/** Argument counts for each SVG path command. */
const ARG_COUNT = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }

/**
 * Bounds of a path, from its on-curve points and control points.
 *
 * Control-point envelopes are slightly larger than the true curve bounds, which
 * is the safe direction here: the viewBox only has to be large enough.
 */
function pathBounds(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const include = (x, y) => {
    if (x < bounds.minX) bounds.minX = x
    if (x > bounds.maxX) bounds.maxX = x
    if (y < bounds.minY) bounds.minY = y
    if (y > bounds.maxY) bounds.maxY = y
  }

  let command = null
  let cursorX = 0
  let cursorY = 0
  let startX = 0
  let startY = 0
  let index = 0

  while (index < tokens.length) {
    const token = tokens[index]
    if (/[a-zA-Z]/.test(token)) {
      command = token
      index += 1
      if (command.toLowerCase() === 'z') {
        cursorX = startX
        cursorY = startY
        include(cursorX, cursorY)
      }
      continue
    }
    if (!command) throw new Error(`Path data starts with a number: ${d.slice(0, 40)}`)

    const lower = command.toLowerCase()
    const count = ARG_COUNT[lower]
    if (count === undefined) throw new Error(`Unsupported path command "${command}"`)
    if (count === 0) {
      command = null
      continue
    }

    const args = tokens.slice(index, index + count).map(Number)
    if (args.length < count || args.some(Number.isNaN)) {
      throw new Error(`Malformed path command "${command}" in ${d.slice(0, 40)}`)
    }
    index += count

    const relative = command === lower
    const abs = (value, base) => (relative ? base + value : value)

    switch (lower) {
      case 'm': {
        cursorX = abs(args[0], cursorX)
        cursorY = abs(args[1], cursorY)
        startX = cursorX
        startY = cursorY
        include(cursorX, cursorY)
        break
      }
      case 'l':
      case 't': {
        cursorX = abs(args[0], cursorX)
        cursorY = abs(args[1], cursorY)
        include(cursorX, cursorY)
        break
      }
      case 'h': {
        cursorX = abs(args[0], cursorX)
        include(cursorX, cursorY)
        break
      }
      case 'v': {
        cursorY = abs(args[0], cursorY)
        include(cursorX, cursorY)
        break
      }
      case 'c':
      case 's':
      case 'q': {
        for (let i = 0; i < count - 2; i += 2) {
          include(abs(args[i], cursorX), abs(args[i + 1], cursorY))
        }
        cursorX = abs(args[count - 2], cursorX)
        cursorY = abs(args[count - 1], cursorY)
        include(cursorX, cursorY)
        break
      }
      case 'a': {
        cursorX = abs(args[5], cursorX)
        cursorY = abs(args[6], cursorY)
        include(cursorX, cursorY)
        break
      }
      default:
        throw new Error(`Unhandled path command "${command}"`)
    }
  }

  return bounds
}

/**
 * Trims a path's coordinates to a tenth of an em unit.
 *
 * The exporter writes four decimals; at 86 em units tall that is far finer than
 * any rendered size can show, and dropping it cuts the committed outline data by
 * about a third.
 */
const trimPath = (d) => {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []
  let out = ''

  for (const token of tokens) {
    if (/[a-zA-Z]/.test(token)) {
      out += token
      continue
    }

    const value = Number(token)
    let next = Number.isFinite(value) ? String(Math.round(value * 10) / 10) : token
    // String(-0) is "0", which would silently drop the sign and weld onto the
    // previous number; keep it negative so the coordinates stay separate.
    if (next === '0' && value < 0) next = '-0'

    if (/[\d.]$/.test(out) && !next.startsWith('-')) out += ' '
    out += next
  }

  return out
}

/** Extracts the regular-weight outline of one symbol from its exported template. */
function extractSymbol(symbol, directory) {
  const output = join(directory, `${symbol}.svg`)
  // Exports are slow and deterministic, so a cached template makes a mapping
  // change a few seconds of work instead of a full catalog pass.
  if (!existsSync(output)) {
    execFileSync(SF_SYMBOLS_BIN, ['export', symbol, '--format', 'svg', '--output', output], {
      stdio: 'pipe'
    })
  }

  const svg = readFileSync(output, 'utf8')
  const group = svg.match(/<g id="Regular-S" transform="matrix\(([^)]+)\)">([\s\S]*?)<\/g>/)
  if (!group) throw new Error(`${symbol}: exported template has no regular-weight group`)

  const [, matrix, body] = group
  const [tx, ty] = matrix.trim().split(/\s+/).slice(-2).map(Number)
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
    throw new Error(`${symbol}: could not read the regular-weight transform`)
  }

  const paths = [...body.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map((match) => trimPath(match[1]))
  if (paths.length === 0) throw new Error(`${symbol}: regular-weight group has no paths`)

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const d of paths) {
    const bounds = pathBounds(d)
    minX = Math.min(minX, tx + bounds.minX)
    maxX = Math.max(maxX, tx + bounds.maxX)
    minY = Math.min(minY, ty + bounds.minY)
    maxY = Math.max(maxY, ty + bounds.maxY)
  }

  return { x: tx, y: ty, paths, bounds: { minX, minY, maxX, maxY } }
}

/**
 * The viewBox one symbol is drawn in.
 *
 * Height is the shared em frame, so icons keep the catalog's vertical rhythm.
 * Width follows the symbol: a wide glyph gets a wider frame instead of being
 * shrunk into a square one, and a narrow glyph keeps the square and stays
 * narrow, exactly as it reads on Apple platforms.
 */
function viewBoxFor({ bounds }) {
  const halfHeight = Math.max(
    EM.height / 2,
    Math.abs(bounds.minY - EM.centreY) + PADDING,
    Math.abs(bounds.maxY - EM.centreY) + PADDING
  )
  const halfWidth = Math.max(
    halfHeight,
    Math.abs(bounds.minX - EM.centreX) + PADDING,
    Math.abs(bounds.maxX - EM.centreX) + PADDING
  )

  return [
    EM.centreX - halfWidth,
    EM.centreY - halfHeight,
    halfWidth * 2,
    halfHeight * 2
  ]
    .map(round)
    .join(' ')
}

const round = (value) => Number(value.toFixed(2))

function main() {
  const directory = process.env.SF_SYMBOLS_CACHE ?? join(tmpdir(), 'sf-symbols-cache')
  mkdirSync(directory, { recursive: true })
  const glyphs = new Map()

  for (const symbol of SYMBOLS) {
    const glyph = extractSymbol(symbol, directory)
    glyphs.set(symbol, { ...glyph, viewBox: viewBoxFor(glyph) })
  }

  const sorted = [...glyphs.entries()].sort(([a], [b]) => a.localeCompare(b))

  // One module per symbol under `glyphs/` so a bundle only carries the outlines
  // it imports: the entry chunk keeps the navigation icons, the lazy island
  // chunk keeps its own, and neither downloads the other's data.
  const ident = (symbol) => symbol.replace(/[^a-z0-9]+/gi, '_')
  const glyphDir = new URL('../src/icons/glyphs/', import.meta.url)
  mkdirSync(glyphDir, { recursive: true })

  const types = `export interface SfSymbolGlyph {
  /** The frame this symbol is drawn in, in the exporter's template coordinates. */
  readonly viewBox: string
  /** Horizontal offset of the symbol's outline, in template coordinates. */
  readonly x: number
  /** Vertical offset of the symbol's outline, in template coordinates. */
  readonly y: number
  /** Outline paths, drawn as one filled shape. */
  readonly paths: readonly string[]
}
`
  writeFileSync(new URL('types.ts', glyphDir), types)

  for (const [symbol, glyph] of sorted) {
    const paths = glyph.paths.map((d) => `      '${d}'`).join(',\n')
    const body = `{\n    viewBox: '${glyph.viewBox}',\n    x: ${round(glyph.x)},\n    y: ${round(glyph.y)},\n    paths: [\n${paths}\n    ]\n  }`
    writeFileSync(
      new URL(`${ident(symbol)}.ts`, glyphDir),
      `import type { SfSymbolGlyph } from './types'\n\n/** \`${symbol}\` — outline data from Apple's SF Symbols catalog. */\nexport const ${ident(symbol)}: SfSymbolGlyph = ${body}\n`,
    )
  }

  const imports = sorted
    .map(([symbol]) => `import { ${ident(symbol)} } from './glyphs/${ident(symbol)}'`)
    .join('\n')
  const map = sorted
    .map(([symbol]) => `  '${symbol}': ${ident(symbol)}`)
    .join(',\n')

  const output = `// Generated by client/scripts/generate-sf-symbols.mjs. Do not edit by hand.
//
// Outline data extracted from Apple's SF Symbols exporter: every client icon is
// drawn from these paths, each in the em frame the catalog gives it.
//
// Each symbol lives in its own module under \`glyphs/\` so a bundle only pays for
// the symbols it actually imports: the entry carries the navigation icons, the
// lazy island chunk carries its own, and neither downloads the other's outline
// data. Regenerate with \`node client/scripts/generate-sf-symbols.mjs\`.

export type { SfSymbolGlyph } from './glyphs/types'

${imports}

/** Every symbol the client draws, keyed by its SF Symbols name. */
export const sfSymbolGlyphs = {
${map}
} as const satisfies Record<string, import('./glyphs/types').SfSymbolGlyph>

/** An SF Symbols name the client has outline data for. */
export type SfSymbolName = keyof typeof sfSymbolGlyphs
`

  const target = new URL('../src/icons/sfSymbolData.ts', import.meta.url)
  writeFileSync(target, output)
  console.log(`Wrote ${sorted.length} symbols to ${target.pathname}`)
}

main()
