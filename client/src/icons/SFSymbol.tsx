import type { SVGProps } from 'react'

import type { SfSymbolGlyph } from './glyphs/types'

/**
 * Props every La Pluma icon accepts.
 *
 * The stroke-era props (`strokeWidth`, `absoluteStrokeWidth`) stay in the type so
 * call sites keep compiling; SF Symbols are filled outlines and ignore them.
 */
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  /** The square box the icon draws into, in CSS pixels. Defaults to 24. */
  size?: number | string
  /** Accepted for compatibility with the previous stroke icon set. Ignored. */
  strokeWidth?: number | string
  /** Accepted for compatibility with the previous stroke icon set. Ignored. */
  absoluteStrokeWidth?: boolean
}

export interface SFSymbolProps extends IconProps {
  /**
   * The glyph to draw. Callers import one symbol module rather than the whole
   * catalog, so a bundle only carries the outlines it renders.
   */
  glyph: SfSymbolGlyph
  /** The catalog name, kept on the element for tests and debugging. */
  symbolName?: string
}

/**
 * Draws one SF Symbol from the committed outline data.
 *
 * Each symbol keeps the catalog's own em frame, so a chevron stays visually
 * narrower than a shipping box at the same `size` — the optical sizing the
 * system uses on Apple platforms carries over instead of being normalised away.
 */
export function SFSymbol({
  glyph,
  symbolName,
  size = 24,
  strokeWidth: _strokeWidth,
  absoluteStrokeWidth: _absoluteStrokeWidth,
  className,
  ...rest
}: SFSymbolProps) {
  return (
    <svg
      viewBox={glyph.viewBox}
      width={size}
      height={size}
      className={className}
      fill="currentColor"
      data-sf-symbol={symbolName}
      {...rest}
    >
      <g transform={`translate(${glyph.x} ${glyph.y})`}>
        {glyph.paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  )
}
