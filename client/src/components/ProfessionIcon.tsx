import type { CSSProperties } from 'react'

import { professionGlyphs, PROFESSION_GLYPH_VIEW_BOX, type ProfessionGlyphKey } from '@/icons/professionGlyphs'

interface ProfessionIconProps {
  /** The profession key the Agent API uses. `all` has no glyph. */
  profession: ProfessionGlyphKey
  /** Rendered square, in CSS pixels. Defaults to 20, the field-icon size. */
  size?: number
  className?: string
  style?: CSSProperties
}

/**
 * Draws one Arknights profession glyph.
 *
 * These are game identity marks, not UI icons: `DESIGN.md`'s SF Symbols rule
 * excludes them (see ADR-0011). They are always drawn next to the profession's
 * name, so the glyph itself is decorative and hidden from assistive tech.
 *
 * The icon takes its colour from `currentColor`, so call sites pick a semantic
 * text token rather than naming a colour here.
 */
export default function ProfessionIcon({
  profession,
  size = 20,
  className,
  style,
}: ProfessionIconProps) {
  return (
    <svg
      viewBox={PROFESSION_GLYPH_VIEW_BOX}
      width={size}
      height={size}
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
      style={style}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-profession-icon={profession}
    >
      <path d={professionGlyphs[profession]} />
    </svg>
  )
}
