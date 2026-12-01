// @vitest-environment node

import { describe, expect, it } from 'vitest'

/**
 * The operator gallery's column counts live in `statistics.css`, keyed on
 * `.data-statistics-operator-grid`, because `VirtuosoGrid` and the static
 * fallback must agree and because the `@theme` inline `--spacing-*` tokens make
 * every `gap-*` utility collide. The component therefore only supplies the
 * hook class; if it is renamed or dropped the gallery silently collapses to one
 * column.
 *
 * The caller side is guarded here. The column ladder itself cannot be asserted
 * from a unit test: `@tailwindcss/vite` runs an `enforce: pre` transform that
 * skips ids containing `raw`, so a `?raw` import of the stylesheet resolves to
 * an empty string under Vitest, and the app tsconfig has no Node types for a
 * filesystem read. Verify the ladder in the browser instead (the numbers are
 * recorded in ADR-0012).
 */
const sources = import.meta.glob('./DataStatistics.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const dataStatisticsSource = Object.values(sources)[0] ?? ''

describe('operator gallery grid', () => {
  it('reads the page source', () => {
    expect(dataStatisticsSource.length).toBeGreaterThan(0)
  })

  it('gives both render paths the hook class the stylesheet keys on', () => {
    // VirtuosoGrid's listClassName and the static fallback both need it, and a
    // `grid-cols-*` utility here would lose to the stylesheet rule anyway.
    const hooks = dataStatisticsSource.match(/data-statistics-operator-grid/g) ?? []
    expect(hooks.length).toBe(2)
    expect(dataStatisticsSource).not.toMatch(/data-statistics-item-grid[^"`]*grid-cols-/)
  })
})
