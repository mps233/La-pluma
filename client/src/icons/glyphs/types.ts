export interface SfSymbolGlyph {
  /** The frame this symbol is drawn in, in the exporter's template coordinates. */
  readonly viewBox: string
  /** Horizontal offset of the symbol's outline, in template coordinates. */
  readonly x: number
  /** Vertical offset of the symbol's outline, in template coordinates. */
  readonly y: number
  /** Outline paths, drawn as one filled shape. */
  readonly paths: readonly string[]
}
