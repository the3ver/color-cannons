import * as THREE from 'three';
import type { GameState } from '../core/game';
import { paletteHex } from '../core/palette';
import { themeWorldId } from '../levels/worlds';
import type { ColorId, Vec3 } from '../core/types';

/** Decay item: infected cubes turn this dark green... */
export const DECAY_TINT = 0x2e6b0f;
/** ...by this share. */
export const DECAY_TINT_MIX = 0.6;

/** Color of an infected cube: its own color, darkened towards green. */
export function infectedHex(hex: number): number {
  const mix = (shift: number) => {
    const a = (hex >> shift) & 0xff;
    const b = (DECAY_TINT >> shift) & 0xff;
    return Math.round(a + (b - a) * DECAY_TINT_MIX);
  };
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

/** Face neighbours: a removed cube can only expose these. */
const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Keeps the cube InstancedMesh (one instance per surface cube) and the rocket-marker mesh in
 * sync with the grid. The shadow stand-in shares the cube mesh's instance matrices, so only its
 * `count` follows here.
 *
 * After the first full build, removed cubes only touch their own instance and those of newly
 * exposed neighbours: an instance leaves by swapping in the last one, a new surface cube is
 * appended. Only the touched instances are uploaded (`updateRanges`).
 */
export class CubeInstances {
  private full = true;
  /** Cells whose surface state may have changed since the last update. */
  private readonly pending: number[] = [];
  private markersDirty = false;
  /** Cells whose color may have changed (decay infection). */
  private readonly recolorPending: number[] = [];
  /** Instance slot per grid cell, -1 if none. */
  private readonly instanceOf: Int32Array;
  /** Grid cell per instance slot. */
  private readonly cellOf: Int32Array;
  private count = 0;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  /** Hex per ColorId in the level's world theme. */
  private readonly palette: readonly number[];

  constructor(
    private readonly state: GameState,
    readonly cubes: THREE.InstancedMesh,
    private readonly shadow: THREE.InstancedMesh | null,
    private readonly markers: THREE.InstancedMesh | null,
    private readonly coinMarkers: THREE.InstancedMesh | null = null,
  ) {
    const { size } = state.grid;
    this.instanceOf = new Int32Array(size.x * size.y * size.z).fill(-1);
    this.cellOf = new Int32Array(cubes.instanceMatrix.count);
    this.palette = paletteHex(themeWorldId(state.level.id));
  }

  /** Cubes at these cells were removed from the grid. */
  removed(cells: readonly Vec3[]): void {
    const { grid } = this.state;
    for (const c of cells) {
      for (const [dx, dy, dz] of NEIGHBOURS) {
        const x = c.x + dx;
        const y = c.y + dy;
        const z = c.z + dz;
        if (grid.inBounds(x, y, z)) this.pending.push(grid.index(x, y, z));
      }
    }
    this.markersDirty = true;
  }

  /** Cubes at these cells got infected: their color changes on the next update. */
  recolor(cells: readonly Vec3[]): void {
    const { grid } = this.state;
    for (const c of cells) this.recolorPending.push(grid.index(c.x, c.y, c.z));
  }

  /** Rebuild everything on the next `update` (e.g. after a WebGL context restore). */
  invalidate(): void {
    this.full = true;
  }

  /** Applies pending changes. Returns true if anything was written. */
  update(): boolean {
    if (this.full) {
      this.rebuild();
      this.rebuildMarkers();
      this.full = false;
      this.pending.length = 0;
      this.recolorPending.length = 0;
      this.markersDirty = false;
      return true;
    }
    if (this.pending.length === 0 && this.recolorPending.length === 0 && !this.markersDirty) return false;
    this.applyPending();
    this.applyRecolor();
    if (this.markersDirty) this.rebuildMarkers();
    this.markersDirty = false;
    return true;
  }

  private rebuild(): void {
    const { cubes } = this;
    this.instanceOf.fill(-1);
    this.count = 0;
    this.state.grid.forEachSurfaceCell(null, (i, x, y, z, c) => this.write(this.count++, i, x, y, z, c));
    this.setCount();
    cubes.instanceMatrix.clearUpdateRanges();
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) {
      cubes.instanceColor.clearUpdateRanges();
      cubes.instanceColor.needsUpdate = true;
    }
  }

  private applyPending(): void {
    const { grid } = this.state;
    const pending = this.pending;
    // Removals first, so swap-ins never touch cells that are about to be added.
    for (const i of pending) {
      if (this.instanceOf[i]! >= 0 && !grid.isSurfaceIndex(i)) this.drop(i);
    }
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    for (const i of pending) {
      if (this.instanceOf[i]! >= 0 || !grid.isSurfaceIndex(i)) continue;
      const y = Math.floor(i / sxz);
      const rest = i - y * sxz;
      const z = Math.floor(rest / sx);
      const x = rest - z * sx;
      const slot = this.count++;
      this.write(slot, i, x, y, z, grid.color(x, y, z)!);
      this.touched(slot);
    }
    pending.length = 0;
    this.setCount();
  }

  private applyRecolor(): void {
    for (const i of this.recolorPending) {
      const slot = this.instanceOf[i]!;
      const inf = this.state.infected.get(i);
      if (slot < 0 || !inf) continue;
      this.cubes.setColorAt(slot, this.tmpColor.setHex(this.cellHex(i, inf.voxel.color)));
      this.touched(slot);
    }
    this.recolorPending.length = 0;
  }

  private cellHex(cell: number, color: ColorId): number {
    const hex = this.palette[color]!;
    return this.state.infected.has(cell) ? infectedHex(hex) : hex;
  }

  /** Removes the instance of cell `i`; the last instance moves into its slot. */
  private drop(i: number): void {
    const { cubes } = this;
    const slot = this.instanceOf[i]!;
    const last = --this.count;
    this.instanceOf[i] = -1;
    if (slot === last) return;
    const moved = this.cellOf[last]!;
    cubes.getMatrixAt(last, this.tmpMatrix);
    cubes.setMatrixAt(slot, this.tmpMatrix);
    cubes.getColorAt(last, this.tmpColor);
    cubes.setColorAt(slot, this.tmpColor);
    this.cellOf[slot] = moved;
    this.instanceOf[moved] = slot;
    this.touched(slot);
  }

  private write(slot: number, cell: number, x: number, y: number, z: number, color: ColorId): void {
    this.tmpMatrix.makeTranslation(x + 0.5, y + 0.5, z + 0.5);
    this.cubes.setMatrixAt(slot, this.tmpMatrix);
    this.cubes.setColorAt(slot, this.tmpColor.setHex(this.cellHex(cell, color)));
    this.cellOf[slot] = cell;
    this.instanceOf[cell] = slot;
  }

  /** Upload only this instance's matrix and color on the next render. */
  private touched(slot: number): void {
    const { cubes } = this;
    cubes.instanceMatrix.addUpdateRange(slot * 16, 16);
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) {
      cubes.instanceColor.addUpdateRange(slot * 3, 3);
      cubes.instanceColor.needsUpdate = true;
    }
  }

  private setCount(): void {
    this.cubes.count = this.count;
    if (this.shadow) this.shadow.count = this.count;
  }

  /** Markers on rocket and coin cubes at the surface. Few cells, so a full pass is cheap. */
  private rebuildMarkers(): void {
    this.writeMarkers(this.markers, this.state.rocketCells);
    this.writeMarkers(this.coinMarkers, this.state.coinCells);
  }

  private writeMarkers(mesh: THREE.InstancedMesh | null, cells: ReadonlySet<number>): void {
    if (!mesh) return;
    const { grid } = this.state;
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    let m = 0;
    for (const i of cells) {
      if (m >= mesh.instanceMatrix.count) break;
      if (!grid.isSurfaceIndex(i)) continue;
      const y = Math.floor(i / sxz);
      const rest = i - y * sxz;
      const z = Math.floor(rest / sx);
      this.tmpMatrix.makeTranslation(rest - z * sx + 0.5, y + 0.5, z + 0.5);
      mesh.setMatrixAt(m++, this.tmpMatrix);
    }
    mesh.count = m;
    mesh.instanceMatrix.needsUpdate = true;
  }
}
