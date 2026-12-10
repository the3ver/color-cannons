import { describe, expect, it, vi } from 'vitest';
import type { VoxelGrid } from '../src/core/grid';
import type { ColorId, Level, Vec3, Voxel } from '../src/core/types';

vi.mock('../src/core/visibility', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/core/visibility')>();
  let calls = 0;
  return {
    ...actual,
    visibleCells(grid: VoxelGrid, eye: Vec3): number[] {
      calls++;
      // Allow the first full peel round (32 angles), then simulate a broken camera/DDA.
      if (calls <= 32) return actual.visibleCells(grid, eye);
      return [];
    },
  };
});

import { checkLevel } from '../src/levels/check';

describe('checkLevel rule 3 (peeling stall)', () => {
  it('reports remaining cubes as unreachable when peeling stalls', () => {
    const voxels: Voxel[] = [];
    for (let y = 0; y < 3; y++) {
      for (let z = 0; z < 3; z++) {
        for (let x = 0; x < 3; x++) {
          voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
        }
      }
    }
    const cube: Level = {
      format: 1,
      id: 1,
      name: 'Wuerfel3',
      size: { x: 3, y: 3, z: 3 },
      voxels,
      seed: 1,
      bufferPct: 0.15,
    };

    const res = checkLevel(cube);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('unreachable'))).toBe(true);
    // The inner cube (1,1,1) is not visible in round 1 and gets stuck when round 2 stalls.
    expect(res.unreachable).toContainEqual({ x: 1, y: 1, z: 1, color: 0 });
  });
});
