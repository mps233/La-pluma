/// <reference types="vite/client" />
/// <reference types="node" />
// @vitest-environment node

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * DESIGN.md's control-height contract: `Button` renders its iOS `size` through
 * `app-glass-button-*` at 36 / 44 / 48px, and `IconButton` is the same square.
 *
 * Those rules have to live outside `@layer components`. The Liquid Glass kit
 * puts Tailwind utilities (`h-8`, `h-10`, `px-5`) on the same element, and in
 * Tailwind 4 utilities beat every layer — an in-layer override silently loses.
 * That is exactly how `size="md"` regressed to the kit's 40px preset while the
 * stylesheet still looked right, so the placement is part of the contract.
 *
 * The file is read from disk rather than through `import.meta.glob('?raw')`:
 * Vite's CSS pipeline returns an empty string for an imported stylesheet.
 */
const indexCss = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8')

/** Brace depth at a given offset, counting braces from the top of the file. */
function depthAtOffset(index: number): number {
  let depth = 0
  for (const char of indexCss.slice(0, index)) {
    if (char === '{') depth += 1
    else if (char === '}') depth -= 1
  }
  return depth
}

/**
 * Every rule body for an exact selector, paired with the cascade depth it was
 * declared at. Base rules sit at depth 0; overrides inside an `@media` block sit
 * one level deeper.
 */
function rulesFor(selector: string): Array<{ body: string; depth: number }> {
  const pattern = /([^{}]+)\{([^{}]*)\}/g
  const rules: Array<{ body: string; depth: number }> = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(indexCss)) !== null) {
    // The captured group starts at the previous `}`, so a preceding comment can
    // share the line; the selector itself is always the last line.
    const selectors = match[1]
      .split(',')
      .map(part => part.trim().split('\n').pop()?.trim() ?? '')
    if (!selectors.includes(selector)) continue
    const selectorStart = match.index + match[1].lastIndexOf(selector)
    rules.push({ body: match[2], depth: depthAtOffset(selectorStart) })
  }
  return rules
}

describe('control geometry boundary', () => {
  it.each([
    ['sm', '--app-control-height-sm'],
    ['md', '--app-control-height-md'],
    ['lg', '--app-control-height-lg'],
  ])('maps app-glass-button-%s to its height token', (size, token) => {
    const rules = rulesFor(`.la-pluma-app .app-glass-button-${size}`)
    const base = rules.find(rule => rule.depth === 0)
    expect(base, `.app-glass-button-${size} height rule is missing`).toBeTruthy()
    expect(base?.body).toContain(`height: var(${token})`)
    expect(base?.body).toContain(`min-height: var(${token})`)
  })

  it.each([
    ['sm', '--app-control-height-sm'],
    ['md', '--app-control-height-md'],
    ['lg', '--app-control-height-lg'],
  ])('keeps app-glass-icon-button-%s square at its height token', (size, token) => {
    const base = rulesFor(`.la-pluma-app .app-glass-icon-button-${size}`).find(rule => rule.depth === 0)
    expect(base, `.app-glass-icon-button-${size} rule is missing`).toBeTruthy()
    for (const property of ['width', 'min-width', 'height', 'min-height']) {
      expect(base?.body, `${property} must use ${token}`).toContain(`${property}: var(${token})`)
    }
  })

  it('declares the height rules outside @layer components so utilities cannot win', () => {
    // Inside a layer the kit's `h-8` / `h-10` utilities win regardless of source
    // order, so a layered rule would pass a string check and still render wrong.
    for (const selector of ['.la-pluma-app .app-glass-button-md', '.la-pluma-app .app-glass-icon-button-md']) {
      expect(rulesFor(selector).some(rule => rule.depth === 0), `${selector} must be unlayered`).toBe(true)
    }
  })

  it('lifts small controls to the 44px touch target on coarse pointers', () => {
    const index = indexCss.indexOf('@media (pointer: coarse), (max-width: 1023px)')
    expect(index, 'coarse-pointer block is missing').toBeGreaterThan(-1)
    const block = indexCss.slice(index, indexCss.indexOf('\n}', index))
    expect(block).toContain('.app-glass-button-sm')
    expect(block).toContain('.app-glass-icon-button-sm')
    expect(block).toContain('var(--app-control-height-md)')
  })
})
