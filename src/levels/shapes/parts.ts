import type { ColorId, Size3 } from '../../core/types';

/**
 * Building blocks for shapes as data: a shape is a list of parts in free units (x right, y up, +z front).
 * `rasterize` stretches the bounding box of all solid parts onto the level grid.
 */
export type Vec3 = readonly [number, number, number];
type Inside = (x: number, y: number, z: number) => boolean;

export interface Part {
  /** `add` places cubes, `cut` removes everything placed before, `paint` only recolors existing cubes. */
  readonly mode: 'add' | 'cut' | 'paint';
  readonly tint: ColorId;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly inside: Inside;
}

export type ShapeParts = readonly (Part | readonly Part[])[];

const add = (tint: ColorId, min: Vec3, max: Vec3, inside: Inside): Part => ({ mode: 'add', tint, min, max, inside });

/** Ellipsoid with center `c` and radii `r`. */
export function ell(tint: ColorId, c: Vec3, r: Vec3): Part {
  return add(
    tint,
    [c[0] - r[0], c[1] - r[1], c[2] - r[2]],
    [c[0] + r[0], c[1] + r[1], c[2] + r[2]],
    (x, y, z) => ((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2 <= 1,
  );
}

/** Axis-aligned box from corner `a` to corner `b`. */
export function box(tint: ColorId, a: Vec3, b: Vec3): Part {
  const min: Vec3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
  const max: Vec3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
  return add(tint, min, max, (x, y, z) => x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1] && z >= min[2] && z <= max[2]);
}

/** Round rod from `a` to `b`, radius `ra` tapering to `rb`; `round` adds spherical ends. */
function rod(tint: ColorId, a: Vec3, b: Vec3, ra: number, rb: number, round: boolean): Part {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  if (len2 === 0) throw new Error(`rod without length at ${a.join(', ')}`);
  // A flat end reaches only r * sin(angle to the axis) beyond its center along each axis.
  const reach = (i: number) => (round ? 1 : Math.sqrt(Math.max(0, 1 - d[i]! ** 2 / len2)));
  const lo = (i: number) => Math.min(a[i]! - ra * reach(i), b[i]! - rb * reach(i));
  const hi = (i: number) => Math.max(a[i]! + ra * reach(i), b[i]! + rb * reach(i));
  return add(tint, [lo(0), lo(1), lo(2)], [hi(0), hi(1), hi(2)], (x, y, z) => {
    let t = ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / len2;
    if (!round && (t < 0 || t > 1)) return false;
    t = Math.max(0, Math.min(1, t));
    const r = ra + (rb - ra) * t;
    return (x - a[0] - t * d[0]) ** 2 + (y - a[1] - t * d[1]) ** 2 + (z - a[2] - t * d[2]) ** 2 <= r * r;
  });
}

/** Cylinder or cone frustum with flat ends. */
export const cyl = (tint: ColorId, a: Vec3, b: Vec3, ra: number, rb = ra): Part => rod(tint, a, b, ra, rb, false);
/** Capsule (rounded ends), optionally tapered. */
export const cap = (tint: ColorId, a: Vec3, b: Vec3, ra: number, rb = ra): Part => rod(tint, a, b, ra, rb, true);

/** Chain of capsules through `points` with radii interpolated from `ra` to `rb`. */
export function tube(tint: ColorId, points: readonly Vec3[], ra: number, rb = ra): Part[] {
  const n = points.length - 1;
  return points.slice(1).map((p, i) => cap(tint, points[i]!, p, ra + ((rb - ra) * i) / n, ra + ((rb - ra) * (i + 1)) / n));
}

/** Torus around `axis` with ring radius `R` and tube radius `r`. */
export function tor(tint: ColorId, c: Vec3, axis: 'x' | 'y' | 'z', R: number, r: number): Part {
  const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const e: Vec3 = [k === 0 ? r : R + r, k === 1 ? r : R + r, k === 2 ? r : R + r];
  return add(tint, [c[0] - e[0], c[1] - e[1], c[2] - e[2]], [c[0] + e[0], c[1] + e[1], c[2] + e[2]], (x, y, z) => {
    const p = [x - c[0], y - c[1], z - c[2]] as const;
    const h = p[k]!;
    const ring = Math.sqrt(p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - h * h) - R;
    return ring * ring + h * h <= r * r;
  });
}

/** Polygon in the x/y plane, extruded along z from `z0` to `z1`. */
export function poly(tint: ColorId, points: readonly (readonly [number, number])[], z0: number, z1: number): Part {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  if (points.length < 3 || z0 >= z1) throw new Error('poly needs 3 points and z0 < z1');
  return add(tint, [Math.min(...xs), Math.min(...ys), z0], [Math.max(...xs), Math.max(...ys), z1], (x, y, z) => {
    if (z < z0 || z > z1) return false;
    let odd = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i]!;
      const [xj, yj] = points[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    }
    return odd;
  });
}

/** Rotates a part by `deg` around `axis` through `pivot`. */
export function rot(part: Part, axis: 'x' | 'y' | 'z', deg: number, pivot: Vec3 = [0, 0, 0]): Part {
  const [u, v] = axis === 'x' ? [1, 2] : axis === 'y' ? [2, 0] : [0, 1];
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  const turn = (p: Vec3, sin: number): Vec3 => {
    const q = [p[0], p[1], p[2]];
    const du = p[u]! - pivot[u]!;
    const dv = p[v]! - pivot[v]!;
    q[u] = pivot[u]! + du * c - dv * sin;
    q[v] = pivot[v]! + du * sin + dv * c;
    return [q[0]!, q[1]!, q[2]!];
  };
  const corners = Array.from({ length: 8 }, (_, i) =>
    turn([i & 1 ? part.max[0] : part.min[0], i & 2 ? part.max[1] : part.min[1], i & 4 ? part.max[2] : part.min[2]], s),
  );
  const bound = (f: (...n: number[]) => number): Vec3 => [
    f(...corners.map((p) => p[0])),
    f(...corners.map((p) => p[1])),
    f(...corners.map((p) => p[2])),
  ];
  return { ...part, min: bound(Math.min), max: bound(Math.max), inside: (x, y, z) => part.inside(...turn([x, y, z], -s)) };
}

/** Keeps only the region of `part` that also lies inside `mask`. */
export function clip(part: Part, mask: Part): Part {
  const lo = (i: number) => Math.max(part.min[i]!, mask.min[i]!);
  const hi = (i: number) => Math.min(part.max[i]!, mask.max[i]!);
  return {
    ...part,
    min: [lo(0), lo(1), lo(2)],
    max: [hi(0), hi(1), hi(2)],
    inside: (x, y, z) => part.inside(x, y, z) && mask.inside(x, y, z),
  };
}

/** The parts plus their mirror images at the plane x = 0. */
export function pair(parts: Part | readonly Part[]): Part[] {
  return [parts].flat().flatMap((part) => [
    part,
    {
      ...part,
      min: [-part.max[0], part.min[1], part.min[2]],
      max: [-part.min[0], part.max[1], part.max[2]],
      inside: (x, y, z) => part.inside(-x, y, z),
    } satisfies Part,
  ]);
}

export const cut = (part: Part): Part => ({ ...part, mode: 'cut' });
export const paint = (part: Part): Part => ({ ...part, mode: 'paint' });

/** `n` copies made by `make(angleDeg, index)`, evenly spread over a full turn. */
export const spread = (n: number, make: (deg: number, i: number) => Part | readonly Part[]): Part[] =>
  Array.from({ length: n }, (_, i) => make((360 * i) / n, i)).flat();

const EMPTY = -1;
/** Same axis order as `VoxelGrid.index`. */
const cellIndex = (x: number, y: number, z: number, size: Size3) => (y * size.z + z) * size.x + x;

const NEIGHBORS: readonly Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function forEachCell(size: Size3, visit: (x: number, y: number, z: number, i: number) => void): void {
  let i = 0;
  for (let y = 0; y < size.y; y++) for (let z = 0; z < size.z; z++) for (let x = 0; x < size.x; x++) visit(x, y, z, i++);
}

/** Cells of the same kind (filled or empty) reachable from `starts` over faces. */
function floodFrom(starts: readonly number[], size: Size3, open: (i: number) => boolean): Uint8Array {
  const seen = new Uint8Array(size.x * size.y * size.z);
  const stack = [...starts];
  for (const i of starts) seen[i] = 1;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % size.x;
    const z = Math.floor(i / size.x) % size.z;
    const y = Math.floor(i / (size.x * size.z));
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (nx < 0 || ny < 0 || nz < 0 || nx >= size.x || ny >= size.y || nz >= size.z) continue;
      const n = cellIndex(nx, ny, nz, size);
      if (seen[n] || !open(n)) continue;
      seen[n] = 1;
      stack.push(n);
    }
  }
  return seen;
}

/** Thin pieces with at least this many cubes are thickened (limbs, antennas), smaller ones are dropped as crumbs. */
const MIN_THIN_PIECE = 4;
const MAX_THIN_PASSES = 4;

/**
 * Leaves nothing thinner than 2 cubes: cells outside every full 2x2x2 block are thickened by filling
 * their fullest block, or dropped if they are only a crumb. Returns whether anything changed.
 */
function fixThin(cells: Int8Array, size: Size3): boolean {
  const blocks = new Map<number, number[]>();
  const covered = new Uint8Array(cells.length);
  const blockAt = (x: number, y: number, z: number) =>
    Array.from({ length: 8 }, (_, k) => cellIndex(x + (k & 1), y + ((k >> 1) & 1), z + (k >> 2), size));
  const before = cells.slice();
  for (let y = 0; y + 1 < size.y; y++) {
    for (let z = 0; z + 1 < size.z; z++) {
      for (let x = 0; x + 1 < size.x; x++) {
        const block = blockAt(x, y, z);
        const filled = block.filter((i) => before[i] !== EMPTY);
        if (filled.length === 8) for (const i of block) covered[i] = 1;
        else {
          for (const i of filled) {
            const best = blocks.get(i);
            if (!best || filled.length > best.filter((n) => before[n] !== EMPTY).length) blocks.set(i, block);
          }
        }
      }
    }
  }
  const thin = (i: number) => before[i] !== EMPTY && !covered[i];
  const done = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    if (!thin(i) || done[i]) continue;
    const seen = floodFrom([i], size, thin);
    const piece = [...seen.keys()].filter((n) => seen[n]);
    for (const n of piece) done[n] = 1;
    for (const n of piece) {
      if (piece.length < MIN_THIN_PIECE) cells[n] = EMPTY;
      else for (const b of blocks.get(n)!) if (cells[b] === EMPTY) cells[b] = before[n]!;
    }
  }
  return done.includes(1);
}

/** Keeps the largest connected piece only. */
function dropLoosePieces(cells: Int8Array, size: Size3): void {
  let best: Uint8Array | undefined;
  let bestCount = 0;
  const done = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === EMPTY || done[i]) continue;
    const piece = floodFrom([i], size, (n) => cells[n] !== EMPTY);
    let count = 0;
    for (let k = 0; k < piece.length; k++) {
      if (!piece[k]) continue;
      done[k] = 1;
      count++;
    }
    if (count > bestCount) {
      best = piece;
      bestCount = count;
    }
  }
  for (let i = 0; i < cells.length; i++) if (!best?.[i]) cells[i] = EMPTY;
}

/** Fills cavities that no air from above or the sides reaches (level checker rule 2). */
function fillCavities(cells: Int8Array, size: Size3): void {
  const starts: number[] = [];
  forEachCell(size, (x, y, z, i) => {
    const border = x === 0 || z === 0 || x === size.x - 1 || z === size.z - 1 || y === size.y - 1;
    if (border && cells[i] === EMPTY) starts.push(i);
  });
  const air = floodFrom(starts, size, (n) => cells[n] === EMPTY);
  let last: number = EMPTY;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] !== EMPTY) last = cells[i]!;
    else if (!air[i]) cells[i] = last;
  }
}

/** Color per grid cell (index like `VoxelGrid.index`), -1 for empty cells. */
export function rasterize(shape: ShapeParts, size: Size3): Int8Array {
  const parts = shape.flat() as Part[];
  const solid = parts.filter((p) => p.mode === 'add');
  const min = [0, 1, 2].map((i) => Math.min(...solid.map((p) => p.min[i]!)));
  const max = [0, 1, 2].map((i) => Math.max(...solid.map((p) => p.max[i]!)));
  const step = [(max[0]! - min[0]!) / size.x, (max[1]! - min[1]!) / size.y, (max[2]! - min[2]!) / size.z] as const;
  const cells = new Int8Array(size.x * size.y * size.z).fill(EMPTY);
  for (const part of parts) {
    forEachCell(size, (cx, cy, cz, i) => {
      if (part.mode !== 'add' && cells[i] === EMPTY) return;
      const x = min[0]! + (cx + 0.5) * step[0];
      const y = min[1]! + (cy + 0.5) * step[1];
      const z = min[2]! + (cz + 0.5) * step[2];
      if (x < part.min[0] || x > part.max[0] || y < part.min[1] || y > part.max[1] || z < part.min[2] || z > part.max[2]) return;
      if (!part.inside(x, y, z)) return;
      cells[i] = part.mode === 'cut' ? EMPTY : part.tint;
    });
  }
  // A dropped crumb can leave a new thin spot next to it, so repeat until nothing changes.
  for (let pass = 0; pass < MAX_THIN_PASSES && fixThin(cells, size); pass++);
  dropLoosePieces(cells, size);
  fillCavities(cells, size);
  return cells;
}

/** Width, height and depth of the shape in its own units (for picking an undistorted grid size). */
export function extentOf(shape: ShapeParts): Vec3 {
  const solid = (shape.flat() as Part[]).filter((p) => p.mode === 'add');
  const span = (i: number) => Math.max(...solid.map((p) => p.max[i]!)) - Math.min(...solid.map((p) => p.min[i]!));
  return [span(0), span(1), span(2)];
}
