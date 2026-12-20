import { describe, expect, it } from 'vitest';
import { MARKER_MAX_WORLD, MARKER_MIN_PX, MARKER_WORLD_SIZE, markerWorldSize } from '../src/render/marker-base';

describe('markerWorldSize', () => {
  const projY = 2.4;
  const halfH = 450;
  const px = (depth: number) => (markerWorldSize(depth, projY, halfH) * projY * halfH) / depth;

  it('keeps 1.4 cubes when the shape is close', () => {
    expect(markerWorldSize(2, projY, halfH)).toBe(MARKER_WORLD_SIZE);
  });

  it('grows so the symbol never falls below the minimum on screen', () => {
    for (const depth of [10, 20, 30, 40])
      expect(px(depth)).toBeGreaterThanOrEqual(Math.min(MARKER_MIN_PX, (MARKER_MAX_WORLD * projY * halfH) / depth) - 1e-6);
  });

  it('is capped', () => {
    expect(markerWorldSize(1000, projY, halfH)).toBe(MARKER_MAX_WORLD);
  });
});
