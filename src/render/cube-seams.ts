import * as THREE from 'three';
import type { VoxelGrid } from '../core/grid';
import { CUBE_BEVEL_RADIUS, CUBE_EDGE } from './cube-metrics';

/** Plug color where no cube around the edge lends one (no color source given). */
export const SEAM_COLOR = 0x767c8c;

/** Plug = color of a neighbouring cube times this (linear light), so the recessed dot reads as that cube's groove shade. */
export const SEAM_SHADE = 0.45;

/** Writes the display color of the cube at grid cell `cell` into `out`; false if that cell lends no color. */
export type SeamColorSource = (cell: number, out: THREE.Color) => boolean;

const luma = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Small recession beyond the bevel tangent so air-facing plug caps never z-fight or protrude. */
const PLUG_END_MARGIN = 0.01;

/** Cross-section width of a 4-cube edge plug: spans the full gap + both bevel radii. */
export function plugCrossSection(cubeEdge: number, bevelRadius: number): number {
  return 1 - cubeEdge + 2 * bevelRadius;
}

/** End inset applied to an air-facing end of an edge plug so it stays strictly inside the bevel. */
export function plugEndInset(cubeEdge: number, bevelRadius: number): number {
  return (1 - cubeEdge) / 2 + bevelRadius + PLUG_END_MARGIN;
}

/** Derived cross-section width for the active cube geometry. */
export const SEAM_PLUG_WIDTH = plugCrossSection(CUBE_EDGE, CUBE_BEVEL_RADIUS);

/** Derived end inset for air-facing plug ends for the active cube geometry. */
export const SEAM_INSET = plugEndInset(CUBE_EDGE, CUBE_BEVEL_RADIUS);

/** Axis parallel to a 4-cube edge plug: 0 = X, 1 = Y, 2 = Z. */
export type SeamAxis = 0 | 1 | 2;

/** One thin rod plugging the 4-way rounded-bevel channel shared by 4 occupied voxels. */
export interface SeamPlug {
  axis: SeamAxis;
  x: number;
  y: number;
  z: number;
  length: number;
  width: number;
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

/** True when all 4 voxels surrounding edge `(x, y, z, axis)` are occupied. */
function quadOccupied(
  grid: VoxelGrid,
  held: ReadonlyMap<number, unknown> | undefined,
  x: number,
  y: number,
  z: number,
  axis: SeamAxis,
): boolean {
  if (axis === 0) {
    return (
      occupied(grid, held, x, y - 1, z - 1) &&
      occupied(grid, held, x, y, z - 1) &&
      occupied(grid, held, x, y - 1, z) &&
      occupied(grid, held, x, y, z)
    );
  }
  if (axis === 1) {
    return (
      occupied(grid, held, x - 1, y, z - 1) &&
      occupied(grid, held, x, y, z - 1) &&
      occupied(grid, held, x - 1, y, z) &&
      occupied(grid, held, x, y, z)
    );
  }
  return (
    occupied(grid, held, x - 1, y - 1, z) &&
    occupied(grid, held, x, y - 1, z) &&
    occupied(grid, held, x - 1, y, z) &&
    occupied(grid, held, x, y, z)
  );
}

function quadHasSurface(
  grid: VoxelGrid,
  held: ReadonlyMap<number, unknown> | undefined,
  x: number,
  y: number,
  z: number,
  axis: SeamAxis,
): boolean {
  if (axis === 0) {
    return (
      isSurfaceOrHeld(grid, held, x, y - 1, z - 1) ||
      isSurfaceOrHeld(grid, held, x, y, z - 1) ||
      isSurfaceOrHeld(grid, held, x, y - 1, z) ||
      isSurfaceOrHeld(grid, held, x, y, z)
    );
  }
  if (axis === 1) {
    return (
      isSurfaceOrHeld(grid, held, x - 1, y, z - 1) ||
      isSurfaceOrHeld(grid, held, x, y, z - 1) ||
      isSurfaceOrHeld(grid, held, x - 1, y, z) ||
      isSurfaceOrHeld(grid, held, x, y, z)
    );
  }
  return (
    isSurfaceOrHeld(grid, held, x - 1, y - 1, z) ||
    isSurfaceOrHeld(grid, held, x, y - 1, z) ||
    isSurfaceOrHeld(grid, held, x - 1, y, z) ||
    isSurfaceOrHeld(grid, held, x, y, z)
  );
}

/**
 * Pure: returns the edge plug for the 4-cube edge keyed by `(x, y, z, axis)` if all 4 surrounding
 * cells are occupied and at least one is on the surface (or held), otherwise `null`.
 *
 * Key convention (always in bounds):
 * - axis 0 (X): edge `x..x+1` at `(y, z)` shared by `(x, y-1..y, z-1..z)` (`y >= 1, z >= 1`)
 * - axis 1 (Y): edge `y..y+1` at `(x, z)` shared by `(x-1..x, y, z-1..z)` (`x >= 1, z >= 1`)
 * - axis 2 (Z): edge `z..z+1` at `(x, y)` shared by `(x-1..x, y-1..y, z)` (`x >= 1, y >= 1`)
 */
export function seamPlugAt(
  grid: VoxelGrid,
  x: number,
  y: number,
  z: number,
  axis: SeamAxis,
  held?: ReadonlyMap<number, unknown>,
): SeamPlug | null {
  if (!quadOccupied(grid, held, x, y, z, axis)) return null;
  if (!quadHasSurface(grid, held, x, y, z, axis)) return null;

  const dx = axis === 0 ? 1 : 0;
  const dy = axis === 1 ? 1 : 0;
  const dz = axis === 2 ? 1 : 0;

  const negClosed = quadOccupied(grid, held, x - dx, y - dy, z - dz, axis);
  const posClosed = quadOccupied(grid, held, x + dx, y + dy, z + dz, axis);

  const tMin = negClosed ? 0 : SEAM_INSET;
  const tMax = posClosed ? 1 : 1 - SEAM_INSET;
  const tMid = (tMin + tMax) * 0.5;
  const length = tMax - tMin;

  if (axis === 0) return { axis, x: x + tMid, y, z, length, width: SEAM_PLUG_WIDTH };
  if (axis === 1) return { axis, x, y: y + tMid, z, length, width: SEAM_PLUG_WIDTH };
  return { axis, x, y, z: z + tMid, length, width: SEAM_PLUG_WIDTH };
}

/** Pure: all 4-cube edge plugs for the current grid (every surface-touching 4-voxel edge). */
export function computeSeamPlugs(grid: VoxelGrid, held?: ReadonlyMap<number, unknown>): SeamPlug[] {
  const { x: sx, y: sy, z: sz } = grid.size;
  const out: SeamPlug[] = [];
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (!occupied(grid, held, x, y, z)) continue;
        if (y > 0 && z > 0) {
          const p = seamPlugAt(grid, x, y, z, 0, held);
          if (p) out.push(p);
        }
        if (x > 0 && z > 0) {
          const p = seamPlugAt(grid, x, y, z, 1, held);
          if (p) out.push(p);
        }
        if (x > 0 && y > 0) {
          const p = seamPlugAt(grid, x, y, z, 2, held);
          if (p) out.push(p);
        }
      }
    }
  }
  return out;
}

/** Total occupied 4-cube edges in the grid (exact upper bound for plug capacity over a level's lifetime). */
export function maxSeamCount(grid: VoxelGrid): number {
  const { x: sx, y: sy, z: sz } = grid.size;
  let total = 0;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (!grid.has(x, y, z)) continue;
        if (y > 0 && z > 0 && grid.has(x, y - 1, z - 1) && grid.has(x, y, z - 1) && grid.has(x, y - 1, z)) total++;
        if (x > 0 && z > 0 && grid.has(x - 1, y, z - 1) && grid.has(x, y, z - 1) && grid.has(x - 1, y, z)) total++;
        if (x > 0 && y > 0 && grid.has(x - 1, y - 1, z) && grid.has(x, y - 1, z) && grid.has(x - 1, y, z)) total++;
      }
    }
  }
  return total;
}

/** Writes the transform of a `BoxGeometry(1, 1, 1)` for `plug` into `out`. */
export function writePlugMatrix(plug: SeamPlug, out: THREE.Matrix4): THREE.Matrix4 {
  const { length: len, width: w } = plug;
  if (plug.axis === 0) return out.set(len, 0, 0, plug.x, 0, w, 0, plug.y, 0, 0, w, plug.z, 0, 0, 0, 1);
  if (plug.axis === 1) return out.set(w, 0, 0, plug.x, 0, len, 0, plug.y, 0, 0, w, plug.z, 0, 0, 0, 1);
  return out.set(w, 0, 0, plug.x, 0, w, 0, plug.y, 0, 0, len, plug.z, 0, 0, 0, 1);
}

/** Grid cells of the 4 voxels around edge `(x, y, z, axis)`. */
export function seamQuadCells(grid: VoxelGrid, x: number, y: number, z: number, axis: SeamAxis): number[] {
  const out: number[] = [];
  for (let a = -1; a <= 0; a++) {
    for (let b = -1; b <= 0; b++) {
      if (axis === 0) out.push(grid.index(x, y + a, z + b));
      else if (axis === 1) out.push(grid.index(x + a, y, z + b));
      else out.push(grid.index(x + a, y + b, z));
    }
  }
  return out;
}

/**
 * Maintains the edge-plug InstancedMesh incrementally alongside `CubeInstances`.
 * Swap-removes vanished plugs, appends newly exposed plugs, and uploads only touched matrices.
 */
export class SeamInstances {
  private readonly slotOf: Int32Array;
  private readonly seamOf: Int32Array;
  private readonly seen = new Set<number>();
  private readonly tmpMatrix = new THREE.Matrix4();
  private count = 0;
  private readonly tmpColor = new THREE.Color();
  private readonly quadColors = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];

  constructor(
    grid: VoxelGrid,
    readonly mesh: THREE.InstancedMesh,
    private readonly colorOf?: SeamColorSource,
  ) {
    const { x, y, z } = grid.size;
    this.slotOf = new Int32Array(x * y * z * 3).fill(-1);
    this.seamOf = new Int32Array(mesh.instanceMatrix.count);
  }

  /** Creates a sized InstancedMesh for `grid` using optional shared geometry and material. */
  static createMesh(grid: VoxelGrid, geometry?: THREE.BufferGeometry, material?: THREE.Material): THREE.InstancedMesh {
    const geo = geometry ?? new THREE.BoxGeometry(1, 1, 1);
    const mat = material ?? new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0 });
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
            if ((axis === 0 && (y === 0 || z === 0)) || (axis === 1 && (x === 0 || z === 0)) || (axis === 2 && (x === 0 || y === 0))) {
              continue;
            }
            const plug = seamPlugAt(grid, x, y, z, axis, held);
            if (!plug) continue;
            const id = cell * 3 + axis;
            const slot = this.count++;
            this.mesh.setMatrixAt(slot, writePlugMatrix(plug, this.tmpMatrix));
            this.mesh.setColorAt(slot, this.plugColor(grid, x, y, z, axis));
            this.seamOf[slot] = id;
            this.slotOf[id] = slot;
          }
        }
      }
    }
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.clearUpdateRanges();
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Color of one plug: the shaded color most cubes around the edge show, on a tie the darkest one,
   * so a dot never stands out brighter than its neighbourhood.
   */
  private plugColor(grid: VoxelGrid, x: number, y: number, z: number, axis: SeamAxis): THREE.Color {
    let n = 0;
    if (this.colorOf) {
      for (const cell of seamQuadCells(grid, x, y, z, axis)) {
        if (this.colorOf(cell, this.quadColors[n]!)) n++;
      }
    }
    if (n === 0) return this.tmpColor.setHex(SEAM_COLOR);
    let best = 0;
    let bestVotes = 0;
    for (let i = 0; i < n; i++) {
      const c = this.quadColors[i]!;
      let votes = 0;
      for (let j = 0; j < n; j++) if (this.quadColors[j]!.equals(c)) votes++;
      if (votes > bestVotes || (votes === bestVotes && luma(c) < luma(this.quadColors[best]!))) {
        best = i;
        bestVotes = votes;
      }
    }
    return this.tmpColor.copy(this.quadColors[best]!).multiplyScalar(SEAM_SHADE);
  }

  /**
   * Refreshes all 4-cube edge plugs whose incident cells or end-inset checks touch any cell in `cells`.
   */
  updateCells(grid: VoxelGrid, held: ReadonlyMap<number, unknown> | undefined, cells: readonly number[]): void {
    const { x: sx, y: sy, z: sz } = grid.size;
    const sxz = sx * sz;
    this.seen.clear();
    for (const i of cells) {
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      const x = rest - z * sx;
      // Axis 0 (X-edges): ex in [x-1..x+1], ey in [y..y+1], ez in [z..z+1]
      for (let ex = Math.max(0, x - 1); ex <= Math.min(sx - 1, x + 1); ex++) {
        for (let ey = Math.max(1, y); ey <= Math.min(sy - 1, y + 1); ey++) {
          for (let ez = Math.max(1, z); ez <= Math.min(sz - 1, z + 1); ez++) {
            this.refresh(grid, held, ex, ey, ez, 0);
          }
        }
      }
      // Axis 1 (Y-edges): ex in [x..x+1], ey in [y-1..y+1], ez in [z..z+1]
      for (let ex = Math.max(1, x); ex <= Math.min(sx - 1, x + 1); ex++) {
        for (let ey = Math.max(0, y - 1); ey <= Math.min(sy - 1, y + 1); ey++) {
          for (let ez = Math.max(1, z); ez <= Math.min(sz - 1, z + 1); ez++) {
            this.refresh(grid, held, ex, ey, ez, 1);
          }
        }
      }
      // Axis 2 (Z-edges): ex in [x..x+1], ey in [y..y+1], ez in [z-1..z+1]
      for (let ex = Math.max(1, x); ex <= Math.min(sx - 1, x + 1); ex++) {
        for (let ey = Math.max(1, y); ey <= Math.min(sy - 1, y + 1); ey++) {
          for (let ez = Math.max(0, z - 1); ez <= Math.min(sz - 1, z + 1); ez++) {
            this.refresh(grid, held, ex, ey, ez, 2);
          }
        }
      }
    }
    this.mesh.count = this.count;
  }

  private refresh(grid: VoxelGrid, held: ReadonlyMap<number, unknown> | undefined, x: number, y: number, z: number, axis: SeamAxis): void {
    const id = grid.index(x, y, z) * 3 + axis;
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const plug = seamPlugAt(grid, x, y, z, axis, held);
    const slot = this.slotOf[id]!;
    if (!plug) {
      if (slot >= 0) this.drop(id);
      return;
    }
    writePlugMatrix(plug, this.tmpMatrix);
    if (slot >= 0) {
      this.mesh.setMatrixAt(slot, this.tmpMatrix);
      this.mesh.setColorAt(slot, this.plugColor(grid, x, y, z, axis));
      this.touched(slot);
      return;
    }
    const next = this.count++;
    this.mesh.setMatrixAt(next, this.tmpMatrix);
    this.mesh.setColorAt(next, this.plugColor(grid, x, y, z, axis));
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
    this.mesh.getColorAt(last, this.tmpColor);
    this.mesh.setColorAt(slot, this.tmpColor);
    this.seamOf[slot] = moved;
    this.slotOf[moved] = slot;
    this.touched(slot);
  }

  private touched(slot: number): void {
    this.mesh.instanceMatrix.addUpdateRange(slot * 16, 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.addUpdateRange(slot * 3, 3);
      this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
