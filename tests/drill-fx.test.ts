import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DRILL_DIAMETER, DRILL_TRAVEL_SECONDS, DrillEffects, drillCubeDelay } from '../src/render/fun-fx';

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
});
