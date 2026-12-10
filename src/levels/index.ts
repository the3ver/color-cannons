import { LEVEL_COUNT, type ColorId, type Level, type Voxel } from '../core/types';

/**
 * Placeholder: 10 small striped boxes so game and UI can be built.
 * Replaced by the procedural generator (topic color-cannons-levels).
 */
function box(id: number): Level {
  const n = 2 + Math.ceil(id / 2);
  const colors = 3 + (id % 4);
  const voxels: Voxel[] = [];
  for (let y = 0; y < n; y++)
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) voxels.push({ x, y, z, color: ((x + y + z) % colors) as ColorId });
  return { format: 1, id, name: `Kiste ${id}`, size: { x: n, y: n, z: n }, voxels, seed: 1000 + id, bufferPct: 0.15 };
}

export const LEVELS: readonly Level[] = Array.from({ length: LEVEL_COUNT }, (_, i) => box(i + 1));
