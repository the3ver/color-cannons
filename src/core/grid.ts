import type { ColorId, Level, Size3, Voxel } from './types';

const EMPTY = 0;

/** Dense voxel occupancy grid. Cell value 0 = empty, color + 1 otherwise. */
export class VoxelGrid {
  readonly size: Readonly<Size3>;
  private readonly cells: Uint8Array;
  private filled = 0;

  constructor(size: Size3) {
    this.size = { ...size };
    this.cells = new Uint8Array(size.x * size.y * size.z);
  }

  static fromLevel(level: Level): VoxelGrid {
    const grid = new VoxelGrid(level.size);
    for (const v of level.voxels) grid.set(v.x, v.y, v.z, v.color);
    return grid;
  }

  get count(): number {
    return this.filled;
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.size.x && y < this.size.y && z < this.size.z;
  }

  index(x: number, y: number, z: number): number {
    return (y * this.size.z + z) * this.size.x + x;
  }

  has(x: number, y: number, z: number): boolean {
    return this.inBounds(x, y, z) && this.cells[this.index(x, y, z)] !== EMPTY;
  }

  /** Color at a cell, or undefined if empty/out of bounds. */
  color(x: number, y: number, z: number): ColorId | undefined {
    if (!this.inBounds(x, y, z)) return undefined;
    const c = this.cells[this.index(x, y, z)]!;
    return c === EMPTY ? undefined : ((c - 1) as ColorId);
  }

  set(x: number, y: number, z: number, color: ColorId): void {
    if (!this.inBounds(x, y, z)) throw new Error(`set out of bounds ${x},${y},${z}`);
    const i = this.index(x, y, z);
    if (this.cells[i] === EMPTY) this.filled++;
    this.cells[i] = color + 1;
  }

  remove(x: number, y: number, z: number): void {
    if (!this.inBounds(x, y, z)) throw new Error(`remove out of bounds ${x},${y},${z}`);
    const i = this.index(x, y, z);
    if (this.cells[i] !== EMPTY) this.filled--;
    this.cells[i] = EMPTY;
  }

  /** True if at least one of the 6 face neighbours is empty or outside the grid. */
  isSurface(x: number, y: number, z: number): boolean {
    return (
      !this.has(x + 1, y, z) || !this.has(x - 1, y, z) ||
      !this.has(x, y + 1, z) || !this.has(x, y - 1, z) ||
      !this.has(x, y, z + 1) || !this.has(x, y, z - 1)
    );
  }

  /**
   * Calls `fn` for every filled surface cell (see isSurface) of `color` (null = any color).
   * Visit order is unspecified: callers that pick a single cell must break ties by `index`.
   * Stops early and returns true as soon as `fn` returns true.
   */
  forEachSurfaceCell(
    color: ColorId | null,
    fn: (index: number, x: number, y: number, z: number, color: ColorId) => boolean | void,
  ): boolean {
    const { size } = this;
    for (let y = 0; y < size.y; y++)
      for (let z = 0; z < size.z; z++)
        for (let x = 0; x < size.x; x++) {
          const c = this.color(x, y, z);
          if (c === undefined || (color !== null && c !== color) || !this.isSurface(x, y, z)) continue;
          if (fn(this.index(x, y, z), x, y, z, c) === true) return true;
        }
    return false;
  }

  /** All filled cells as voxels, in index order (deterministic). */
  voxels(): Voxel[] {
    const out: Voxel[] = [];
    for (let y = 0; y < this.size.y; y++)
      for (let z = 0; z < this.size.z; z++)
        for (let x = 0; x < this.size.x; x++) {
          const c = this.color(x, y, z);
          if (c !== undefined) out.push({ x, y, z, color: c });
        }
    return out;
  }
}
