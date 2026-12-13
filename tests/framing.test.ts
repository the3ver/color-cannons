import { describe, expect, it } from 'vitest';
import { cameraFrame, SHAPE_SHIFT_UP } from '../src/render/framing';

/** The framing GameView.resize used before the extraction (phone layout). */
function legacyFrame(r: number, d: number, w: number, h: number) {
  const tanV = Math.max(r / d / (w / h), (r * 1.6) / d);
  return { fov: (2 * Math.atan(tanV) * 180) / Math.PI, offsetX: 0, offsetY: h * SHAPE_SHIFT_UP };
}

describe('cameraFrame without stage (phone)', () => {
  it.each([
    [412, 915],
    [360, 780],
    [1, 1],
  ])('matches the legacy framing at %ix%i', (w, h) => {
    for (const [r, d] of [
      [5, 20],
      [11.3, 42.7],
    ] as const) {
      expect(cameraFrame(r, d, w, h)).toEqual(legacyFrame(r, d, w, h));
    }
  });
});
