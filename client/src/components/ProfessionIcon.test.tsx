// @vitest-environment jsdom

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ProfessionIcon from './ProfessionIcon'
import {
  professionGlyphs,
  PROFESSION_GLYPH_VIEW_BOX,
  type ProfessionGlyphKey,
} from '@/icons/professionGlyphs'

const KEY_SET: ProfessionGlyphKey[] = [
  'PIONEER',
  'WARRIOR',
  'TANK',
  'SNIPER',
  'CASTER',
  'MEDIC',
  'SUPPORT',
  'SPECIAL',
]

describe('professionGlyphs', () => {
  it('covers exactly the eight non-"all" profession keys', () => {
    expect(Object.keys(professionGlyphs).sort()).toEqual([...KEY_SET].sort())
  })

  it('gives every glyph a closed path with at least one subpath', () => {
    for (const key of KEY_SET) {
      const path = professionGlyphs[key]
      expect(path.startsWith('M')).toBe(true)
      expect(path.endsWith('Z')).toBe(true)
      // Each subpath is opened by M and closed by its own Z.
      const subpaths = path.match(/M/g)?.length ?? 0
      const closes = path.match(/Z/g)?.length ?? 0
      expect(closes).toBe(subpaths)
      // No stacked terminators or empty commands.
      expect(path).not.toContain('ZZ')
      expect(path).not.toMatch(/[MLC]{2}/)
    }
  })

  it('uses one shared square frame so the icons align optically', () => {
    expect(PROFESSION_GLYPH_VIEW_BOX).toBe('0 0 255 255')
  })
})

describe('ProfessionIcon', () => {
  it('draws one decorative glyph in the shared frame', () => {
    const { container } = render(<ProfessionIcon profession="CASTER" />)
    const svg = container.querySelector<SVGSVGElement>('svg')

    expect(svg).not.toBeNull()
    expect(svg!.getAttribute('viewBox')).toBe(PROFESSION_GLYPH_VIEW_BOX)
    expect(svg!.getAttribute('data-profession-icon')).toBe('CASTER')
    expect(svg!.querySelectorAll('path')).toHaveLength(1)
    expect(svg!.querySelector('path')!.getAttribute('d')).toBe(professionGlyphs.CASTER)
  })

  it('is decorative, tintable, and sized by the caller', () => {
    const { container } = render(
      <ProfessionIcon profession="MEDIC" size={16} className="flex-none" />,
    )
    const svg = container.querySelector<SVGSVGElement>('svg')!

    // The visible profession name carries the meaning; the glyph is decoration.
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('focusable')).toBe('false')
    // Colour comes from the surrounding text token, never a literal here.
    expect(svg.getAttribute('fill')).toBe('currentColor')
    expect(svg.getAttribute('width')).toBe('16')
    expect(svg.getAttribute('height')).toBe('16')
    expect(svg.classList.contains('flex-none')).toBe(true)
  })

  it('defaults to the 20px field-icon size', () => {
    const { container } = render(<ProfessionIcon profession="TANK" />)
    const svg = container.querySelector<SVGSVGElement>('svg')!

    expect(svg.getAttribute('width')).toBe('20')
    expect(svg.getAttribute('height')).toBe('20')
  })

  it('renders a distinct path per profession', () => {
    const paths = KEY_SET.map(key => {
      const { container, unmount } = render(<ProfessionIcon profession={key} />)
      const d = container.querySelector('path')!.getAttribute('d')
      unmount()
      return d
    })

    expect(new Set(paths).size).toBe(KEY_SET.length)
  })
})
