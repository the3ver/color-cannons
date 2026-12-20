import { describe, expect, it } from 'vitest';
import {
  buildSheetHtml,
  DEFAULT_OUT,
  DEFAULT_TILE_WIDTH,
  parseSheetArgs,
  resolveCols,
  SHEET_GAP,
  SHEET_PADDING,
  sheetViewportWidth,
  // @ts-expect-error ESM script without .d.ts
} from '../scripts/proof-sheet.mjs';

describe('proof-sheet helpers', () => {
  it('parses defaults and explicit CLI options', () => {
    expect(parseSheetArgs(['a.png', 'b.png'])).toEqual({
      out: DEFAULT_OUT,
      tileWidth: DEFAULT_TILE_WIDTH,
      cols: null,
      inputs: ['a.png', 'b.png'],
    });

    expect(parseSheetArgs(['--out', 'out/grid.png', '--width=420', '--cols', '3', 'one.png'])).toEqual({
      out: 'out/grid.png',
      tileWidth: 420,
      cols: 3,
      inputs: ['one.png'],
    });
  });

  it('rejects unknown options and invalid numeric flags', () => {
    expect(() => parseSheetArgs(['--bogus'])).toThrow(/Unknown option/);
    expect(() => parseSheetArgs(['--width', '20'])).toThrow(/Invalid --width/);
    expect(() => parseSheetArgs(['--cols', '0'])).toThrow(/Invalid --cols/);
  });

  it('computes column count and viewport width for ~400px tiles', () => {
    expect(resolveCols(2, null)).toBe(2);
    expect(resolveCols(10, null)).toBe(4);
    expect(resolveCols(10, 3)).toBe(3);
    expect(sheetViewportWidth(4, 400)).toBe(4 * 400 + 3 * SHEET_GAP + 2 * SHEET_PADDING);
  });

  it('builds escaped grid HTML with one tile per image', () => {
    const html = buildSheetHtml(
      [
        { label: '20a-worlds', src: 'data:image/png;base64,AAA' },
        { label: '21c-bonus<&>', src: 'data:image/png;base64,BBB' },
      ],
      { tileWidth: 400, cols: 2 },
    );
    expect(html).toContain('grid-template-columns: repeat(2, 400px);');
    expect(html).toContain('<figcaption>20a-worlds</figcaption>');
    expect(html).toContain('<figcaption>21c-bonus&lt;&amp;&gt;</figcaption>');
    expect(html).toContain('src="data:image/png;base64,BBB"');
  });
});
