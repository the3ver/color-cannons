import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MAX_TILT, MIN_TILT, worldToGridOffset } from '../src/core/camera';
import {
  applyShapeRotation,
  burstSample,
  CUBE_BEVEL_RADIUS,
  CUBE_EDGE,
  cubeSegments,
  groundY,
  LOW_DETAIL_CUBES,
  MAX_EXPLOSION_BURSTS,
} from '../src/render/view';
import { LEVELS } from '../src/levels';

const triangles = (segments: number) => {
  const g = new RoundedBoxGeometry(CUBE_EDGE, CUBE_EDGE, CUBE_EDGE, segments, CUBE_BEVEL_RADIUS);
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
        for (const sx of [-1, 1])
          for (const sy of [-1, 1])
            for (const sz of [-1, 1]) {
              const c = applyShapeRotation(new THREE.Vector3((sx * size.x) / 2, (sy * size.y) / 2, (sz * size.z) / 2), angle, tilt);
              expect(c.y).toBeGreaterThan(y);
            }
      }
    }
  });
});

describe('burstSample', () => {
  const cube = (i: number, color: number) => ({ x: i, y: 0, z: 0, color: color as 0 });

  it('keeps small explosions unchanged', () => {
    const removed = Array.from({ length: MAX_EXPLOSION_BURSTS }, (_, i) => cube(i, i % 3));
    expect(burstSample(removed)).toEqual(removed);
  });

  it('caps 33 removed cubes at 12 evenly spread bursts with every colour kept', () => {
    expect(MAX_EXPLOSION_BURSTS).toBe(12);
    // Clustered colours: 30 red, then 2 blue, then 1 green at the end.
    const removed = [...Array.from({ length: 30 }, (_, i) => cube(i, 0)), cube(30, 1), cube(31, 1), cube(32, 2)];
    const sample = burstSample(removed);
    expect(sample).toHaveLength(12);
    expect(new Set(sample).size).toBe(12);
    for (const v of sample) expect(removed).toContain(v);
    expect(new Set(sample.map((v) => v.color))).toEqual(new Set([0, 1, 2]));
    // Spread across the whole list, not the first 12.
    const xs = sample.map((v) => v.x).sort((a, b) => a - b);
    expect(xs[0]).toBe(0);
    expect(xs[xs.length - 1]).toBeGreaterThanOrEqual(30);
    expect(xs.filter((x) => x < 12).length).toBeLessThan(12);
  });
});
