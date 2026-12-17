/**
 * One distinct shape per key colour (ColorId 0..5), 24x24 viewBox, centred. The padlock symbol, the
 * column badge and the HUD chip draw the same shape, so a key colour is never told apart by hue alone.
 */
export const LOCK_GLYPHS: readonly { name: string; path: string }[] = [
  { name: 'circle', path: 'M4 12a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z' },
  { name: 'triangle', path: 'M12 3L21 20H3Z' },
  { name: 'square', path: 'M5 5H19V19H5Z' },
  { name: 'diamond', path: 'M12 2L22 12L12 22L2 12Z' },
  { name: 'star', path: 'M12 2L14.9 8.6L22 9.3L16.6 14L18.2 21L12 17.3L5.8 21L7.4 14L2 9.3L9.1 8.6Z' },
  { name: 'plus', path: 'M9 3H15V9H21V15H15V21H9V15H3V9H9Z' },
];

/** Glyph of a key colour; indices past the table wrap. */
export function lockGlyph(keyColor: number): { name: string; path: string } {
  return LOCK_GLYPHS[((keyColor % LOCK_GLYPHS.length) + LOCK_GLYPHS.length) % LOCK_GLYPHS.length]!;
}

/** Inline SVG of the glyph in the current text colour with a white rim, for DOM chips and badges. */
export function lockGlyphSvg(keyColor: number, cls = 'key-glyph'): string {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${lockGlyph(keyColor).path}" fill="#1b1d22" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke"/></svg>`;
}
