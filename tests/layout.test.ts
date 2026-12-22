import { describe, expect, it } from 'vitest';
import { dragRadians, dragRefPx } from '../src/ui/gesture';
import { screenLayout, stageRect } from '../src/ui/layout';

describe('screenLayout', () => {
  it.each([
    [412, 915, 'phone'],
    [360, 780, 'phone'],
    [599, 900, 'phone'],
    [600, 960, 'tablet-portrait'],
    [768, 1024, 'tablet-portrait'],
    [915, 412, 'tablet-landscape'],
    [700, 400, 'phone'],
    [1024, 768, 'tablet-landscape'],
    [1280, 800, 'tablet-landscape'],
  ] as const)('%ix%i -> %s', (w, h, layout) => {
    expect(screenLayout(w, h)).toBe(layout);
  });
});

describe('stageRect', () => {
  const edges = { hudBottom: 56, barRight: 60, boardLeft: 640, boardTop: 700 };

  it('phone: none (legacy framing)', () => {
    expect(stageRect('phone', 412, 915, edges)).toBeUndefined();
    expect(stageRect('phone', 360, 640, { hudBottom: 56, barRight: 52, boardLeft: 0, boardTop: 392, twoColBar: false })).toBeUndefined();
  });

  it('phone with two-column item bar: area to the right of the bar between HUD and board', () => {
    expect(stageRect('phone', 360, 640, { hudBottom: 56, barRight: 100, boardLeft: 0, boardTop: 392, twoColBar: true })).toEqual({
      x: 100,
      y: 56,
      width: 260,
      height: 336,
    });
  });

  it('portrait: full width between HUD and board', () => {
    expect(stageRect('tablet-portrait', 768, 1024, edges)).toEqual({ x: 0, y: 56, width: 768, height: 644 });
  });

  it('landscape: between item bar and board, below the HUD', () => {
    expect(stageRect('tablet-landscape', 1024, 768, edges)).toEqual({ x: 60, y: 56, width: 580, height: 712 });
  });

  it('landscape without item bar and board: whole area below the HUD', () => {
    expect(stageRect('tablet-landscape', 1024, 768, { hudBottom: 56, barRight: 0, boardLeft: 1024, boardTop: 768 })).toEqual({
      x: 0,
      y: 56,
      width: 1024,
      height: 712,
    });
  });

  it('degenerate area: none', () => {
    expect(stageRect('tablet-portrait', 768, 1024, { ...edges, boardTop: 100 })).toBeUndefined();
  });
});

describe('dragRefPx', () => {
  it('phones keep their width as reference', () => {
    expect(dragRefPx(412, 915)).toBe(412);
    expect(dragRefPx(360, 780)).toBe(360);
  });

  it('tablets use at most 480 px, in both orientations', () => {
    expect(dragRefPx(768, 1024)).toBe(480);
    expect(dragRefPx(1024, 768)).toBe(480);
    expect(dragRefPx(1280, 800)).toBe(480);
  });

  it('the same swipe turns the shape equally on tablet portrait and landscape', () => {
    expect(dragRadians(200, dragRefPx(768, 1024))).toBe(dragRadians(200, dragRefPx(1024, 768)));
  });
});
