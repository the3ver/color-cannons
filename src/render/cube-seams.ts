import * as THREE from 'three';
import type { VoxelGrid } from '../core/grid';

/** Dark unlit charcoal for seam occluder plates between adjacent cubes. */
export const SEAM_COLOR = 0x1a1d26;

/**
 * Inset (in grid units) applied to exterior (air-facing) edges of a seam plate so it stays
 * strictly inside the rounded cube silhouette (0.94 edge, 0.16 bevel radius). Interior edges
 * extend to 0 / 1 so 4-way cube intersections seal with zero gap.
 */
export const SEAM_INSET = 0.08;

/** Axis perpendicular to a seam plate: 0 = +X, 1 = +Y, 2 = +Z. */
export type SeamAxis = 0 | 1 | 2;

/** One dark occluder plate in the gap between two adjacent occupied voxels. */
export interface SeamPlate {
  axis: SeamAxis;
  x: number;
  y: number;
  z: number;
  uSize: number;
  vSize: number;
}

function occupied(grid: VoxelGrid, held: ReadonlyMap<number, unknown> | undefined, x: number, y: number, z: number): boolean {
  if (!grid.inBounds(x, y, z)) return false;
  if (grid.has(x, y, z)) return true;
  return held !== undefined && held.size > 0 && held.has(grid.index(x, y, z));
}

function isSurfaceOrHeld(grid: VoxelGrid, held: ReadonlyMap<number, unknown> | undefined, x: number, y: number, z: number): boolean {
  const i = grid.index(x, y, z);
  if (grid.isSurfaceIndex(i)) return true;
  return held !== undefined && held.size > 0 && held.has(i);
}

/**
 * Pure: returns the seam plate between `(x, y, z)` and its `+axis` neighbour if both cells are
 * occupied and at least one is on the surface (or held), otherwise `null`.
 */
export function seamPlateAt(
  grid: VoxelGrid,
  x: number,
  y: number,
  z: number,
  axis: SeamAxis,
  held?: ReadonlyMap<number, unknown>,
): SeamPlate | null {
  const ax = x + (axis === 0 ? 1 : 0);
  const ay = y + (axis === 1 ? 1 : 0);
  const az = z + (axis === 2 ? 1 : 0);
  if (!occupied(grid, held, x, y, z) || !occupied(grid, held, ax, ay, az)) return null;
  if (!isSurfaceOrHeld(grid, held, x, y, z) && !isSurfaceOrHeld(grid, held, ax, ay, az)) return null;

  const uDx = axis === 0 ? 0 : 1;
  const uDy = axis === 0 ? 1 : 0;
  const vDy = axis === 2 ? 1 : 0;
  const vDz = axis === 2 ? 0 : 1;

  const uNeg = occupied(grid, held, x - uDx, y - uDy, z) || occupied(grid, held, ax - uDx, ay - uDy, az);
  const uPos = occupied(grid, held, x + uDx, y + uDy, z) || occupied(grid, held, ax + uDx, ay + uDy, az);
  const vNeg = occupied(grid, held, x, y - vDy, z - vDz) || occupied(grid, held, ax, ay - vDy, az - vDz);
  const vPos = occupied(grid, held, x, y + vDy, z + vDz) || occupied(grid, held, ax, ay + vDy, az + vDz);

  const uMin = uNeg ? 0 : SEAM_INSET;
  const uMax = uPos ? 1 : 1 - SEAM_INSET;
  const vMin = vNeg ? 0 : SEAM_INSET;
  const vMax = vPos ? 1 : 1 - SEAM_INSET;
  const uMid = (uMin + uMax) * 0.5;
  const vMid = (vMin + vMax) * 0.5;
  const uSize = uMax - uMin;
  const vSize = vMax - vMin;

  if (axis === 0) return { axis, x: x + 1, y: y + uMid, z: z + vMid, uSize, vSize };
  if (axis === 1) return { axis, x: x + uMid, y: y + 1, z: z + vMid, uSize, vSize };
  return { axis, x: x + uMid, y: y + vMid, z: z + 1, uSize, vSize };
}

/** Pure: all seam plates for the current grid (every surface-touching adjacent occupied pair). */
export function computeSeamPlates(grid: VoxelGrid, held?: ReadonlyMap<number, unknown>): SeamPlate[] {
  const { x: sx, y: sy, z: sz } = grid.size;
  const out: SeamPlate[] = [];
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (!occupied(grid, held, x, y, z)) continue;
        for (const axis of [0, 1, 2] as const) {
          const plate = seamPlateAt(grid, x, y, z, axis, held);
          if (plate) out.push(plate);
        }
      }
    }
  }
  return out;
}

/** Total adjacent occupied pairs in the grid (exact upper bound for seam capacity over a level's lifetime). */
export function maxSeamCount(grid: VoxelGrid): number {
  const { x: sx, y: sy, z: sz } = grid.size;
  let total = 0;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (!grid.has(x, y, z)) continue;
        if (x + 1 < sx && grid.has(x + 1, y, z)) total++;
        if (y + 1 < sy && grid.has(x, y + 1, z)) total++;
        if (z + 1 < sz && grid.has(x, y, z + 1)) total++;
      }
    }
  }
  return total;
}

/** Writes the transform of a `PlaneGeometry(1, 1)` (XY plane, normal +Z) for `plate` into `out`. */
export function writeSeamMatrix(plate: SeamPlate, out: THREE.Matrix4): THREE.Matrix4 {
  if (plate.axis === 0) {
    return out.set(0, 0, 1, plate.x, plate.uSize, 0, 0, plate.y, 0, plate.vSize, 0, plate.z, 0, 0, 0, 1);
  }
  if (plate.axis === 1) {
    return out.set(plate.uSize, 0, 0, plate.x, 0, 0, 1, plate.y, 0, plate.vSize, 0, plate.z, 0, 0, 0, 1);
  }
  return out.set(plate.uSize, 0, 0, plate.x, 0, plate.vSize, 0, plate.y, 0, 0, 1, plate.z, 0, 0, 0, 1);
}

/**
 * Maintains the seam-plate InstancedMesh incrementally alongside `CubeInstances`.
 * Swap-removes vanished seams, appends newly exposed seams, and uploads only touched matrices.
 */
export class SeamInstances {
  private readonly slotOf: Int32Array;
  private readonly seamOf: Int32Array;
  private readonly seen = new Set<number>();
  private readonly tmpMatrix = new THREE.Matrix4();
  private count = 0;

  constructor(
    grid: VoxelGrid,
    readonly mesh: THREE.InstancedMesh,
  ) {
    const { x, y, z } = grid.size;
    this.slotOf = new Int32Array(x * y * z * 3).fill(-1);
    this.seamOf = new Int32Array(mesh.instanceMatrix.count);
  }

  /** Creates a sized InstancedMesh for `grid` using optional shared geometry and material. */
  static createMesh(grid: VoxelGrid, geometry?: THREE.BufferGeometry, material?: THREE.Material): THREE.InstancedMesh {
    const geo = geometry ?? new THREE.PlaneGeometry(1, 1);
    const mat = material ?? new THREE.MeshBasicMaterial({ color: SEAM_COLOR, side: THREE.DoubleSide });
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, maxSeamCount(grid)));
    mesh.count = 0;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    return mesh;
  }

  rebuild(grid: VoxelGrid, held?: ReadonlyMap<number, unknown>): void {
    this.slotOf.fill(-1);
    this.count = 0;
    const { x: sx, y: sy, z: sz } = grid.size;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          if (!occupied(grid, held, x, y, z)) continue;
          const cell = grid.index(x, y, z);
          for (const axis of [0, 1, 2] as const) {
            const plate = seamPlateAt(grid, x, y, z, axis, held);
            if (!plate) continue;
            const id = cell * 3 + axis;
            const slot = this.count++;
            this.mesh.setMatrixAt(slot, writeSeamMatrix(plate, this.tmpMatrix));
            this.seamOf[slot] = id;
            this.slotOf[id] = slot;
          }
        }
      }
    }
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Refreshes all seams incident to any cell in `cells` (removed cells and their 6 face neighbours).
   */
  updateCells(grid: VoxelGrid, held: ReadonlyMap<number, unknown> | undefined, cells: readonly number[]): void {
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    this.seen.clear();
    for (const i of cells) {
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      const x = rest - z * sx;
      this.refresh(grid, held, x, y, z, 0);
      this.refresh(grid, held, x, y, z, 1);
      this.refresh(grid, held, x, y, z, 2);
      if (x > 0) this.refresh(grid, held, x - 1, y, z, 0);
      if (y > 0) this.refresh(grid, held, x, y - 1, z, 1);
      if (z > 0) this.refresh(grid, held, x, y, z - 1, 2);
    }
    this.mesh.count = this.count;
  }

  private refresh(grid: VoxelGrid, held: ReadonlyMap<number, unknown> | undefined, x: number, y: number, z: number, axis: SeamAxis): void {
    const id = grid.index(x, y, z) * 3 + axis;
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const plate = seamPlateAt(grid, x, y, z, axis, held);
    const slot = this.slotOf[id]!;
    if (!plate) {
      if (slot >= 0) this.drop(id);
      return;
    }
    writeSeamMatrix(plate, this.tmpMatrix);
    if (slot >= 0) {
      this.mesh.setMatrixAt(slot, this.tmpMatrix);
      this.touched(slot);
      return;
    }
    const next = this.count++;
    this.mesh.setMatrixAt(next, this.tmpMatrix);
    this.seamOf[next] = id;
    this.slotOf[id] = next;
    this.touched(next);
  }

  private drop(id: number): void {
    const slot = this.slotOf[id]!;
    const last = --this.count;
    this.slotOf[id] = -1;
    if (slot === last) return;
    const moved = this.seamOf[last]!;
    this.mesh.getMatrixAt(last, this.tmpMatrix);
    this.mesh.setMatrixAt(slot, this.tmpMatrix);
    this.seamOf[slot] = moved;
    this.slotOf[moved] = slot;
    this.touched(slot);
  }

  private touched(slot: number): void {
    this.mesh.instanceMatrix.addUpdateRange(slot * 16, 16);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
