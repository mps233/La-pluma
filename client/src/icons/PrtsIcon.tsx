import type { SVGProps } from 'react'
import { PRTS_GLYPH_TRANSFORM, PRTS_GLYPH_VIEW_BOX, type PrtsGlyph } from './prtsGlyphs'

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  size?: number | string
  strokeWidth?: number | string
  absoluteStrokeWidth?: boolean
}

export interface PrtsIconProps extends IconProps {
  glyph: PrtsGlyph
}

export function PrtsIcon({
  glyph,
  size = 24,
  strokeWidth: _strokeWidth,
  absoluteStrokeWidth: _absoluteStrokeWidth,
  className,
  ...rest
}: PrtsIconProps) {
  return (
    <svg
      viewBox={PRTS_GLYPH_VIEW_BOX}
      width={size}
      height={size}
      className={className}
      fill="currentColor"
      data-prts-icon={glyph.name}
      {...rest}
    >
      <g transform={PRTS_GLYPH_TRANSFORM}>
        <path d={glyph.path} />
      </g>
    </svg>
  )
}
