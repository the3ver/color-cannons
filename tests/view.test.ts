import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MAX_TILT, MIN_TILT, worldToGridOffset } from '../src/core/camera';
import { applyShapeRotation, cubeSegments, groundY, LOW_DETAIL_CUBES } from '../src/render/view';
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

describe('applyShapeRotation', () => {
  it('matches Three.js Euler XYZ pivot rotation and inverts worldToGridOffset', () => {
    const pivot = new THREE.Group();
    pivot.rotation.order = 'XYZ';
    const local = { x: 1.5, y: -2.25, z: 3.75 };
    for (const tilt of [MIN_TILT, 0, 0.3, MAX_TILT]) {
      for (const angle of [0, 0.85, Math.PI, -2.1]) {
        pivot.rotation.set(tilt, angle, 0);
        pivot.updateMatrixWorld(true);
        const expected = pivot.localToWorld(new THREE.Vector3(local.x, local.y, local.z));
        const actual = applyShapeRotation(new THREE.Vector3(local.x, local.y, local.z), angle, tilt);
        expect(actual.x).toBeCloseTo(expected.x, 10);
        expect(actual.y).toBeCloseTo(expected.y, 10);
        expect(actual.z).toBeCloseTo(expected.z, 10);

        const back = worldToGridOffset({ x: actual.x, y: actual.y, z: actual.z }, angle, tilt);
        expect(back.x).toBeCloseTo(local.x, 10);
        expect(back.y).toBeCloseTo(local.y, 10);
        expect(back.z).toBeCloseTo(local.z, 10);
      }
    }
  });
});

describe('groundY', () => {
  const size = { x: 6, y: 4, z: 8 };
  it('matches the untilted ground height at tilt 0', () => {
    expect(groundY(size, 0)).toBe(-size.y / 2 - 0.02);
  });
  it('drops below every corner of the tilted shape, so the shadow stays visible', () => {
    for (const tilt of [MIN_TILT, -0.2, 0.3, MAX_TILT]) {
      const y = groundY(size, tilt);
      expect(y).toBeLessThan(groundY(size, 0));
      for (const angle of [0, 0.7, 2.4]) {
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
          const c = applyShapeRotation(new THREE.Vector3((sx * size.x) / 2, (sy * size.y) / 2, (sz * size.z) / 2), angle, tilt);
          expect(c.y).toBeGreaterThan(y);
        }
      }
    }
  });
});
