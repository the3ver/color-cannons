import type { VoxelGrid } from './grid';
import type { ColorId, Vec3, Voxel } from './types';

/** 6-neighbourhood in fixed order (+x, -x, +y, -y, +z, -z); keeps flood fills deterministic. */
export const SIX_DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export interface FloodOptions {
  /** Only cells within this Manhattan distance of `origin`. */
  radius?: number;
  /** Stop after this many cells. */
  limit?: number;
}

/**
 * Breadth-first search from `origin` over 6-neighbours of `color` (order `SIX_DIRS`). Returns the
 * reached cells in visit order, without `origin` itself (which may already be empty). Colorless lock
 * stones never match a color, so they stop the fill.
 */
export function floodSameColor(grid: VoxelGrid, origin: Vec3, color: ColorId, opts: FloodOptions = {}): Voxel[] {
  const radius = opts.radius ?? Infinity;
  const limit = opts.limit ?? Infinity;
  const visited = new Set<number>([grid.index(origin.x, origin.y, origin.z)]);
  const queue: Vec3[] = [{ x: origin.x, y: origin.y, z: origin.z }];
  const out: Voxel[] = [];
  let head = 0;
  while (head < queue.length && out.length < limit) {
    const cur = queue[head++]!;
    for (const [dx, dy, dz] of SIX_DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const nz = cur.z + dz;
      if (!grid.inBounds(nx, ny, nz)) continue;
      if (Math.abs(nx - origin.x) + Math.abs(ny - origin.y) + Math.abs(nz - origin.z) > radius) continue;
      const nIdx = grid.index(nx, ny, nz);
      if (visited.has(nIdx)) continue;
      if (grid.color(nx, ny, nz) !== color) continue;
      visited.add(nIdx);
      queue.push({ x: nx, y: ny, z: nz });
      out.push({ x: nx, y: ny, z: nz, color });
      if (out.length >= limit) break;
    }
  }
  return out;
}
