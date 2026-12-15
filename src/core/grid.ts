import type { ColorId, Level, Size3, Voxel } from './types';

const EMPTY = 0;

const COLORS = 6;
/** Cell value for a colorless lock stone (occupies space & occludes rays, has no cannon color). */
export const STONE_CELL = COLORS + 1;
const SURFACE_BUCKETS = COLORS + 1;

/** 5 face directions that count as open air (bottom y=0 is not exposed air). */
export const TOP_SIDE_NEIGHBORS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Dense voxel occupancy grid. Cell value 0 = empty, color + 1 otherwise.
 * Keeps a surface index: per color the list of filled cells with an empty or outside face
 * neighbour, updated incrementally by `set` and `remove` (the cell and its 6 neighbours).
 */
export class VoxelGrid {
  readonly size: Readonly<Size3>;
  private readonly cells: Uint8Array;
  private filled = 0;
  /** Per color (0..5) plus lock stones (index 6): surface cell indices, unordered (swap-remove). */
  private readonly surface: number[][] = Array.from({ length: SURFACE_BUCKETS }, () => []);
  /** Position of a cell in its color's surface list, -1 if not on the surface. */
  private readonly surfacePos: Int32Array;
  /** Color + 1 of the surface list a cell sits in, 0 if none. */
  private readonly surfaceList: Uint8Array;

  constructor(size: Size3) {
    this.size = { ...size };
    const n = size.x * size.y * size.z;
    this.cells = new Uint8Array(n);
    this.surfacePos = new Int32Array(n).fill(-1);
    this.surfaceList = new Uint8Array(n);
  }

  static fromLevel(level: Level): VoxelGrid {
    const grid = new VoxelGrid(level.size);
    for (const v of level.voxels) grid.set(v.x, v.y, v.z, v.color);
    return grid;
  }

  get count(): number {
    return this.filled;
  }

  /** Direct read-only view of the occupancy buffer (0 = empty, color + 1 = filled) for hot raycasts. */
  get rawCells(): Readonly<Uint8Array> {
    return this.cells;
  }

  /** Direct read-only list of surface cell indices for a single color (unordered). */
  surfaceIndices(color: ColorId): readonly number[] {
    return this.surface[color]!;
  }

  /** Direct read-only list of surface cell indices for lock stones (unordered). */
  stoneSurfaceIndices(): readonly number[] {
    return this.surface[COLORS]!;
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

  /** True if the cell holds a colorless lock stone. */
  isStone(x: number, y: number, z: number): boolean {
    return this.inBounds(x, y, z) && this.cells[this.index(x, y, z)] === STONE_CELL;
  }

  /** True if the cell at `index` holds a colorless lock stone. */
  isStoneIndex(index: number): boolean {
    return this.cells[index] === STONE_CELL;
  }

  /** Color at a cell, or undefined if empty, out of bounds, or a colorless lock stone. */
  color(x: number, y: number, z: number): ColorId | undefined {
    if (!this.inBounds(x, y, z)) return undefined;
    const c = this.cells[this.index(x, y, z)]!;
    return c === EMPTY || c > COLORS ? undefined : ((c - 1) as ColorId);
  }

  set(x: number, y: number, z: number, color: ColorId): void {
    if (!this.inBounds(x, y, z)) throw new Error(`set out of bounds ${x},${y},${z}`);
    const i = this.index(x, y, z);
    if (this.cells[i] === EMPTY) this.filled++;
    this.cells[i] = color + 1;
    this.refreshAround(x, y, z);
  }

  /** Places a colorless lock stone at (x, y, z) (occupies space & occludes rays, excluded from color queries). */
  setStone(x: number, y: number, z: number): void {
    if (!this.inBounds(x, y, z)) throw new Error(`setStone out of bounds ${x},${y},${z}`);
    const i = this.index(x, y, z);
    if (this.cells[i] === EMPTY) this.filled++;
    this.cells[i] = STONE_CELL;
    this.refreshAround(x, y, z);
  }

  remove(x: number, y: number, z: number): void {
    if (!this.inBounds(x, y, z)) throw new Error(`remove out of bounds ${x},${y},${z}`);
    const i = this.index(x, y, z);
    if (this.cells[i] !== EMPTY) this.filled--;
    this.cells[i] = EMPTY;
    this.refreshAround(x, y, z);
  }

  /** True if the cell with this index is filled and on the surface (index lookup, O(1)). */
  isSurfaceIndex(index: number): boolean {
    return this.surfacePos[index]! >= 0;
  }

  /** Number of filled surface cells. */
  get surfaceCount(): number {
    let n = 0;
    for (const list of this.surface) n += list.length;
    return n;
  }

  private refreshAround(x: number, y: number, z: number): void {
    this.refresh(x, y, z);
    this.refresh(x + 1, y, z);
    this.refresh(x - 1, y, z);
    this.refresh(x, y + 1, z);
    this.refresh(x, y - 1, z);
    this.refresh(x, y, z + 1);
    this.refresh(x, y, z - 1);
  }

  /** Puts the cell into, or takes it out of, the surface list matching its current state. */
  private refresh(x: number, y: number, z: number): void {
    if (!this.inBounds(x, y, z)) return;
    const i = this.index(x, y, z);
    const value = this.cells[i]!;
    const want = value !== EMPTY && this.isSurface(x, y, z) ? value : 0;
    const have = this.surfaceList[i]!;
    if (want === have) return;
    if (have !== 0) {
      const list = this.surface[have - 1]!;
      const pos = this.surfacePos[i]!;
      const last = list.pop()!;
      if (last !== i) {
        list[pos] = last;
        this.surfacePos[last] = pos;
      }
      this.surfacePos[i] = -1;
    }
    if (want !== 0) {
      const list = this.surface[want - 1]!;
      this.surfacePos[i] = list.length;
      list.push(i);
    }
    this.surfaceList[i] = want;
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
    const sx = this.size.x;
    const sxz = sx * this.size.z;
    const from = color === null ? 0 : color;
    const to = color === null ? COLORS - 1 : color;
    for (let c = from; c <= to; c++) {
      const list = this.surface[c];
      if (!list) continue;
      for (let k = 0; k < list.length; k++) {
        const i = list[k]!;
        const y = (i / sxz) | 0;
        const rest = i - y * sxz;
        const z = (rest / sx) | 0;
        if (fn(i, rest - z * sx, y, z, c as ColorId) === true) return true;
      }
    }
    return false;
  }

  /** True if at least one top or side face neighbour is empty or outside the grid (bottom is not air). */
  isExposed(x: number, y: number, z: number): boolean {
    for (const [dx, dy, dz] of TOP_SIDE_NEIGHBORS) {
      if (!this.has(x + dx, y + dy, z + dz)) return true;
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

const SIX_NEIGHBORS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * BFS surface depth from top/side exposed cells for every grid index.
 * Exposed filled cells have depth 0; buried inner cells have depth >= 1; empty cells have -1.
 */
export function voxelDepths(grid: VoxelGrid): Int16Array {
  const { x: sx, y: sy, z: sz } = grid.size;
  const total = sx * sy * sz;
  const depth = new Int16Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (!grid.has(x, y, z) || !grid.isExposed(x, y, z)) continue;
        const idx = grid.index(x, y, z);
        depth[idx] = 0;
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const cur = queue[head++]!;
    const x = cur % sx;
    const rem = (cur - x) / sx;
    const z = rem % sz;
    const y = (rem - z) / sz;
    const nextD = depth[cur]! + 1;
    for (const [dx, dy, dz] of SIX_NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (!grid.inBounds(nx, ny, nz) || !grid.has(nx, ny, nz)) continue;
      const nIdx = grid.index(nx, ny, nz);
      if (depth[nIdx] !== -1) continue;
      depth[nIdx] = nextD;
      queue[tail++] = nIdx;
    }
  }
  return depth;
}
