/// <reference types="vite/client" />
/// <reference types="node" />
// @vitest-environment node

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('./shell-motion.css', import.meta.url)), 'utf8')

const PAGE_ROOTS = [
  String.raw`\.la-pluma-app\s+\.la-pluma-content\s*>\s*\.app-page`,
  String.raw`\.la-pluma-app\s+\.la-pluma-content\s*>\s*\.skel-page-host`,
  String.raw`\.la-pluma-app\s+\.la-pluma-content\s*>\s*\.skel-host\s*>\s*\.app-page`,
]

describe('workspace surface entrance', () => {
  it('fades page roots, Suspense skeletons, and wrapped pages without vertical travel', () => {
    const keyframes = css.match(/@keyframes la-pluma-page-enter\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(keyframes).toContain('opacity')
    expect(keyframes).not.toMatch(/transform|translate/)

    const rule = css.match(/([^{}]+)\{\s*animation:\s*la-pluma-page-enter\b[^}]*\}/)
    expect(rule).not.toBeNull()
    for (const selector of PAGE_ROOTS) {
      expect(rule![1]).toMatch(new RegExp(selector))
    }
  })

  it('disables the page entrance under reduced motion', () => {
    const rule = css.match(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?animation:\s*none;?\s*\}\s*\})/,
    )
    expect(rule).not.toBeNull()
    for (const selector of PAGE_ROOTS) {
      expect(rule![1]).toMatch(new RegExp(selector))
    }
  })
})
