import { cameraInGrid } from './camera';
import type { VoxelGrid } from './grid';
import type { Vec3 } from './types';

/** Number of evenly spaced rotation angles used for full-turn visibility checks. */
export const VISIBILITY_ANGLES = 32;

/**
 * True if the segment from the centre of cell (x,y,z) to `eye` leaves the
 * grid without passing through another filled cell.
 * 3D-DDA after Amanatides & Woo (1987). `eye` must lie outside the grid.
 * Exact ties (ray through a cube edge) step x before y before z, so the
 * result is deterministic but not mirror-symmetric on 45-degree rays.
 */
export function isVisible(grid: VoxelGrid, x: number, y: number, z: number, eye: Vec3): boolean {
  if (!Number.isFinite(eye.x) || !Number.isFinite(eye.y) || !Number.isFinite(eye.z)) {
    throw new Error(`eye not finite: ${eye.x},${eye.y},${eye.z}`);
  }
  if (!grid.isSurface(x, y, z)) return false;
  const ox = x + 0.5;
  const oy = y + 0.5;
  const oz = z + 0.5;
  const dx = eye.x - ox;
  const dy = eye.y - oy;
  const dz = eye.z - oz;

  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  const stepZ = Math.sign(dz);
  // Starting at a cell centre, the first boundary is half a cell away.
  const tDeltaX = stepX === 0 ? Infinity : 1 / Math.abs(dx);
  const tDeltaY = stepY === 0 ? Infinity : 1 / Math.abs(dy);
  const tDeltaZ = stepZ === 0 ? Infinity : 1 / Math.abs(dz);
  let tMaxX = tDeltaX / 2;
  let tMaxY = tDeltaY / 2;
  let tMaxZ = tDeltaZ / 2;

  let cx = x;
  let cy = y;
  let cz = z;
  for (;;) {
    let t: number;
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      t = tMaxX;
      cx += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY <= tMaxZ) {
      t = tMaxY;
      cy += stepY;
      tMaxY += tDeltaY;
    } else {
      t = tMaxZ;
      cz += stepZ;
      tMaxZ += tDeltaZ;
    }
    if (t >= 1) return true; // reached the eye
    if (!grid.inBounds(cx, cy, cz)) return true;
    if (grid.has(cx, cy, cz)) return false;
  }
}

/** All filled cells visible from `eye`, as grid indices in ascending order. */
export function visibleCells(grid: VoxelGrid, eye: Vec3): number[] {
  const out: number[] = [];
  const { size } = grid;
  for (let y = 0; y < size.y; y++)
    for (let z = 0; z < size.z; z++)
      for (let x = 0; x < size.x; x++) {
        if (grid.has(x, y, z) && isVisible(grid, x, y, z, eye)) out.push(grid.index(x, y, z));
      }
  return out;
}

/**
 * Bitmask of colors in `targetMask` that have at least one cube visible from
 * any of the `VISIBILITY_ANGLES` evenly spaced camera angles at the given `tilt`.
 */
export function visibleColorMask(grid: VoxelGrid, targetMask = 0x3f, tilt = 0): number {
  let remaining = targetMask;
  if (remaining === 0) return 0;
  let found = 0;
  const { x: sx, y: sy, z: sz } = grid.size;
  const eyes: Vec3[] = [];
  for (let k = 0; k < VISIBILITY_ANGLES; k++) {
    eyes.push(cameraInGrid(grid.size, (k * 2 * Math.PI) / VISIBILITY_ANGLES, tilt));
  }
  for (let y = sy - 1; y >= 0; y--) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const c = grid.color(x, y, z);
        if (c === undefined) continue;
        const bit = 1 << c;
        if ((remaining & bit) === 0) continue;
        if (!grid.isExposed(x, y, z)) continue;
        for (let k = 0; k < VISIBILITY_ANGLES; k++) {
          if (isVisible(grid, x, y, z, eyes[k]!)) {
            found |= bit;
            remaining &= ~bit;
            if (remaining === 0) return found;
            break;
          }
        }
      }
    }
  }
  return found;
}
