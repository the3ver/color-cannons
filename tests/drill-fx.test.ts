import type * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DRILL_DIAMETER, DRILL_TIP_AHEAD, DRILL_TRAVEL_SECONDS, DrillEffects, drillCubeDelay } from '../src/render/fun-fx';

vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });

const start = { x: 0, y: 3, z: 4 };
const end = { x: 9, y: 3, z: 4 };
const cell = (x: number) => ({ x, y: 3, z: 4 });

describe('drill schedule', () => {
  it('cubes vanish in travel order within the travel time', () => {
    const delays = [0, 3, 6, 9].map((x) => drillCubeDelay(start, end, cell(x)));
    for (let i = 1; i < delays.length; i++) expect(delays[i]!).toBeGreaterThan(delays[i - 1]!);
    expect(delays[0]!).toBeGreaterThanOrEqual(0);
    expect(delays[3]!).toBeLessThanOrEqual(DRILL_TRAVEL_SECONDS);
  });

  it('works in reverse direction and for z-axis tunnels', () => {
    expect(drillCubeDelay(end, start, cell(0))).toBeGreaterThan(drillCubeDelay(end, start, cell(9)));
    const a = { x: 2, y: 1, z: 0 };
    const b = { x: 2, y: 1, z: 7 };
    expect(drillCubeDelay(a, b, { x: 2, y: 1, z: 6 })).toBeGreaterThan(drillCubeDelay(a, b, { x: 2, y: 1, z: 1 }));
  });

  it('is big enough, lasts 0.5 to 0.8 s and hands out every cube exactly once', () => {
    expect(DRILL_DIAMETER).toBeGreaterThanOrEqual(1.6);
    const fx = new DrillEffects();
    const cells = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(cell);
    fx.spawn(start, end, { x: 10, y: 10, z: 10 }, cells);
    expect(fx.object.children).toHaveLength(1);
    const got: THREE.Vector3[] = [];
    let t = 0;
    let firstBatch = -1;
    while (fx.object.children.length > 0 && t < 2) {
      const due = fx.update(1 / 60);
      t += 1 / 60;
      if (due.length > 0 && firstBatch < 0) firstBatch = due.length;
      got.push(...(due as unknown as THREE.Vector3[]));
    }
    expect(got).toHaveLength(cells.length);
    expect(firstBatch).toBeLessThan(cells.length); // not all at once
    expect(t).toBeGreaterThanOrEqual(0.5);
    expect(t).toBeLessThanOrEqual(0.8);
    fx.dispose();
  });

  it('removes a cube when the cone apex reaches its centre (not 1.3 to 1.8 cells later)', () => {
    const size = { x: 10, y: 10, z: 10 };
    const target = cell(5);
    const fx = new DrillEffects();
    fx.spawn(start, end, size, [target]);
    const root = fx.object.children[0] as THREE.Group;
    let tipX = NaN;
    for (let t = 0; t < 2; t += 1 / 1200) {
      const due = fx.update(1 / 1200);
      if (due.length > 0) {
        tipX = root.position.x + DRILL_TIP_AHEAD; // tunnel runs along +x, no aim tilt without viewDir
        break;
      }
    }
    // cell centre in pivot space: x + 0.5 - size.x / 2
    expect(Math.abs(tipX - (target.x + 0.5 - size.x / 2))).toBeLessThan(0.1);
    fx.dispose();
  });

  it('is one mesh (one draw call) with vertex colors', () => {
    const fx = new DrillEffects();
    fx.spawn(start, end, { x: 10, y: 10, z: 10 });
    let meshes = 0;
    fx.object.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes++;
    });
    expect(meshes).toBe(1);
    fx.dispose();
  });

  it('flies a one-cell tunnel along the given fallback direction (icicle through a flat column)', () => {
    const fx = new DrillEffects(undefined, 0, { x: 0, y: -1, z: 0 });
    const cell = { x: 1, y: 1, z: 1 };
    fx.spawn(cell, cell, { x: 3, y: 3, z: 3 });
    const root = fx.object.children[0]!;
    const before = root.position.clone();
    fx.update(DRILL_TRAVEL_SECONDS / 2);
    const moved = root.position.clone().sub(before);
    expect(moved.y).toBeLessThan(0);
    expect(moved.x).toBeCloseTo(0);
    expect(moved.z).toBeCloseTo(0);
  });
});
