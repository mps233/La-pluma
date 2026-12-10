/// <reference types="vite/client" />
/// <reference types="node" />
// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Token contract:
 * 1. Primitive tokens (`--la-*`) in index.css are the only stylesheet layer
 *    that writes colour literals; semantic, component, and page stylesheets
 *    reference tokens.
 * 2. Every `--app-*` / `--la-*` custom property referenced without a fallback
 *    must be defined in a stylesheet.
 */
const SRC_DIR = fileURLToPath(new URL('..', import.meta.url))
const VENDORED_DIRS = ['components/liquid-glass/', 'components/islandcn/', 'lib/island/']

function walkFiles(dir: string, exts: string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walkFiles(full, exts)
    return exts.some(ext => entry.name.endsWith(ext)) ? [full] : []
  })
}

const isVendored = (relPath: string) => VENDORED_DIRS.some(prefix => relPath.startsWith(prefix))
const colorLiteral = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/
const primitiveDefinition = /^\s*--la-[a-z0-9-]+:/

describe('token layer boundary', () => {
  it('keeps colour literals inside primitive definitions across all app stylesheets', () => {
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.css'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (isVendored(rel)) continue
      const source = readFileSync(file, 'utf8')
      source.split('\n').forEach((line, index) => {
        // rgb(var(--status-pulse-rgb)) is a runtime channel reference; data-URI SVG strokes are static assets.
        const scrubbed = line
          .replace(/rgba?\(var\(--[^)]+\)\)/g, '')
          .replace(/url\(["']?data:image\/svg\+xml[^)]+\)/g, '')
        if (!colorLiteral.test(scrubbed)) return
        if (rel === 'index.css' && primitiveDefinition.test(line)) return
        violations.push(`${rel}:${index + 1}: ${line.trim()}`)
      })
    }
    expect(violations).toEqual([])
  })

  it('defines every --app-* and --la-* custom property referenced without a fallback', () => {
    const defined = new Set<string>()
    for (const file of walkFiles(SRC_DIR, ['.css', '.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || rel.endsWith('.d.ts')) continue
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(/(--(?:app|la)-[a-z0-9-]+)\s*:/g)) {
        defined.add(match[1]!)
      }
    }

    const undefinedRefs: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.css', '.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || rel.endsWith('.d.ts') || isVendored(rel)) continue
      const source = readFileSync(file, 'utf8')
      source.split('\n').forEach((line, index) => {
        for (const match of line.matchAll(/var\(\s*(--(?:app|la)-[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)/g)) {
          const name = match[1]!
          const fallback = match[2]
          if (!fallback && !defined.has(name)) {
            undefinedRefs.push(`${rel}:${index + 1}: ${name}`)
          }
        }
      })
    }
    expect(undefinedRefs).toEqual([])
  })
})
