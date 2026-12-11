import { describe, expect, it } from 'vitest';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { cubeSegments, LOW_DETAIL_CUBES } from '../src/render/view';
import { LEVELS } from '../src/levels';

const triangles = (segments: number) => {
  const g = new RoundedBoxGeometry(0.94, 0.94, 0.94, segments, 0.16);
  return (g.index?.count ?? g.attributes.position!.count) / 3;
};

describe('cubeSegments', () => {
  it('uses fewer triangles for large shapes', () => {
    expect(cubeSegments(LOW_DETAIL_CUBES - 1)).toBe(2);
    expect(cubeSegments(LOW_DETAIL_CUBES)).toBe(1);
    expect(triangles(cubeSegments(LEVELS[19]!.voxels.length))).toBe(108);
    expect(triangles(cubeSegments(LEVELS[3]!.voxels.length))).toBe(300);
  });
});
