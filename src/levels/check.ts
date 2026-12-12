import { cameraInGrid } from '../core/camera';
import { VoxelGrid } from '../core/grid';
import { validateLevelFormat } from '../core/level';
import type { Level, Voxel } from '../core/types';
import { VISIBILITY_ANGLES, visibleCells } from '../core/visibility';
import type { CheckResult } from './types';

export const PEEL_ANGLES = VISIBILITY_ANGLES;

const NEIGHBORS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Inverse of VoxelGrid.index(x, y, z) = (y * size.z + z) * size.x + x. */
function decodeIndex(idx: number, sx: number, sz: number): [number, number, number] {
  const x = idx % sx;
  const rem = (idx - x) / sx;
  const z = rem % sz;
  const y = (rem - z) / sz;
  return [x, y, z];
}

function findCavityUnreachable(grid: VoxelGrid): { trappedEmpty: number; unreachable: Map<number, Voxel> } {
  const { x: sx, y: sy, z: sz } = grid.size;
  const total = sx * sy * sz;
  const connected = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (x !== 0 && x !== sx - 1 && z !== 0 && z !== sz - 1 && y !== sy - 1) continue;
        if (grid.has(x, y, z)) continue;
        const idx = grid.index(x, y, z);
        if (connected[idx]) continue;
        connected[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const [x, y, z] = decodeIndex(queue[head++]!, sx, sz);
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (!grid.inBounds(nx, ny, nz) || grid.has(nx, ny, nz)) continue;
      const nIdx = grid.index(nx, ny, nz);
      if (connected[nIdx]) continue;
      connected[nIdx] = 1;
      queue[tail++] = nIdx;
    }
  }

  let trappedEmpty = 0;
  const unreachable = new Map<number, Voxel>();
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (grid.has(x, y, z)) continue;
        if (connected[grid.index(x, y, z)]) continue;
        trappedEmpty++;
        for (const [dx, dy, dz] of NEIGHBORS) {
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          const color = grid.color(nx, ny, nz);
          if (color === undefined) continue;
          const nIdx = grid.index(nx, ny, nz);
          if (!unreachable.has(nIdx)) unreachable.set(nIdx, { x: nx, y: ny, z: nz, color });
        }
      }
    }
  }

  return { trappedEmpty, unreachable };
}

function findPeelUnreachable(grid: VoxelGrid): Voxel[] {
  const { x: sx, z: sz } = grid.size;
  const eyes = Array.from({ length: PEEL_ANGLES }, (_, k) =>
    cameraInGrid(grid.size, (k * 2 * Math.PI) / PEEL_ANGLES),
  );

  while (grid.count > 0) {
    const visible = new Set<number>();
    for (const eye of eyes) {
      for (const idx of visibleCells(grid, eye)) visible.add(idx);
    }
    if (visible.size === 0) return grid.voxels();
    for (const idx of visible) {
      const [x, y, z] = decodeIndex(idx, sx, sz);
      grid.remove(x, y, z);
    }
  }

  return [];
}

/**
 * Checks a level against all three rules in AGENTS.md ("Level-Prüfer"):
 * 1. Structural format (validateLevelFormat).
 * 2. No closed or bottom-only cavities (6-connected empty cells to top/side air).
 * 3. Iterative peeling removes every cube across 32 camera angles.
 */
export function checkLevel(level: Level): CheckResult {
  const errors = validateLevelFormat(level);
  if (errors.length > 0) return { ok: false, errors, unreachable: [] };

  const grid = VoxelGrid.fromLevel(level);
  const { trappedEmpty, unreachable } = findCavityUnreachable(grid);
  if (trappedEmpty > 0) {
    errors.push(`cavity: ${trappedEmpty} disconnected empty cell(s)`);
  }

  const peelLeft = findPeelUnreachable(grid);
  if (peelLeft.length > 0) {
    errors.push(`unreachable: ${peelLeft.length} cube(s) never become visible`);
    for (const v of peelLeft) {
      const idx = grid.index(v.x, v.y, v.z);
      if (!unreachable.has(idx)) unreachable.set(idx, v);
    }
  }

  const sortedUnreachable = [...unreachable.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);

  return { ok: errors.length === 0, errors, unreachable: sortedUnreachable };
}
