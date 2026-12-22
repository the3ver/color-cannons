import { cameraInGrid } from './camera';
import type { VoxelGrid } from './grid';
import type { ColorId, Vec3 } from './types';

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
  const { x: sx, y: sy, z: sz } = grid.size;
  const cells = grid.rawCells;
  const sxz = sx * sz;
  let idx = (y * sz + z) * sx + x;
  if (x >= 0 && y >= 0 && z >= 0 && x < sx && y < sy && z < sz) {
    if (cells[idx] !== 0) {
      if (!grid.isSurfaceIndex(idx)) return false;
    } else if (!grid.isSurface(x, y, z)) {
      return false;
    }
  } else if (!grid.isSurface(x, y, z)) {
    return false;
  }

  const dx = eye.x - (x + 0.5);
  const dy = eye.y - (y + 0.5);
  const dz = eye.z - (z + 0.5);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  // Starting at a cell centre, the first boundary is half a cell away.
  const tDeltaX = stepX === 0 ? Infinity : 1 / Math.abs(dx);
  const tDeltaY = stepY === 0 ? Infinity : 1 / Math.abs(dy);
  const tDeltaZ = stepZ === 0 ? Infinity : 1 / Math.abs(dz);
  let tMaxX = tDeltaX * 0.5;
  let tMaxY = tDeltaY * 0.5;
  let tMaxZ = tDeltaZ * 0.5;

  const stepIdxY = stepY * sxz;
  const stepIdxZ = stepZ * sx;
  let cx = x;
  let cy = y;
  let cz = z;
  for (;;) {
    let t: number;
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      t = tMaxX;
      cx += stepX;
      idx += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY <= tMaxZ) {
      t = tMaxY;
      cy += stepY;
      idx += stepIdxY;
      tMaxY += tDeltaY;
    } else {
      t = tMaxZ;
      cz += stepZ;
      idx += stepIdxZ;
      tMaxZ += tDeltaZ;
    }
    if (t >= 1) return true; // reached the eye
    if (cx < 0 || cy < 0 || cz < 0 || cx >= sx || cy >= sy || cz >= sz) return true;
    if (cells[idx] !== 0) return false;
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
 * Cells in `skip` (grid indices) never count as visible targets; they still block the view.
 */
export function visibleColorMask(grid: VoxelGrid, targetMask = 0x3f, tilt = 0, skip?: { has(i: number): boolean }): number {
  let remaining = targetMask & 0x3f;
  if (remaining === 0) return 0;
  let found = 0;
  const { x: sx, z: sz } = grid.size;
  const sxz = sx * sz;
  const eyes: Vec3[] = [];
  for (let k = 0; k < VISIBILITY_ANGLES; k++) {
    eyes.push(cameraInGrid(grid.size, (k * 2 * Math.PI) / VISIBILITY_ANGLES, tilt));
  }
  for (let c = 0; c < 6; c++) {
    const bit = 1 << c;
    if ((remaining & bit) === 0) continue;
    const list = grid.surfaceIndices(c as ColorId);
    for (let j = 0; j < list.length; j++) {
      const i = list[j]!;
      if (skip?.has(i)) continue;
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      const x = rest - z * sx;
      if (!grid.isExposed(x, y, z)) continue;
      let visible = false;
      for (let k = 0; k < VISIBILITY_ANGLES; k++) {
        if (isVisible(grid, x, y, z, eyes[k]!)) {
          visible = true;
          break;
        }
      }
      if (visible) {
        found |= bit;
        remaining &= ~bit;
        if (remaining === 0) return found;
        break;
      }
    }
  }
  return found;
}
