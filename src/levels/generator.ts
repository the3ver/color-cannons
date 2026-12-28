import { cameraInGrid, MAX_TILT } from '../core/camera';
import { TOP_SIDE_NEIGHBORS, VoxelGrid } from '../core/grid';
import { PALETTE } from '../core/palette';
import { Rng } from '../core/rng';
import type { ColorId, Level, LevelKind, LevelMechanics, PlanningDeckSpec, Size3, Voxel } from '../core/types';
import { isVisible, VISIBILITY_ANGLES } from '../core/visibility';
import { checkLevel } from './check';
import { formulaMotif } from './shapes/formulas';
import { inShape, isPartShape, type PartShape, partCells, shapeCount, type ShapeKind } from './shapes/index';

export type { ShapeKind };
export type PatternKind =
  | 'stripes'
  | 'checker'
  | 'rings'
  | 'sectors'
  | 'spiral'
  | 'magic-cube'
  | 'shells'
  | 'cap-shells'
  | 'band-shells'
  | 'wave-shells'
  | 'chomper-core'
  | 'pinata'
  | 'motif'
  | 'niche-shells';

export interface LevelSpec {
  id: number;
  name: string;
  shape: ShapeKind;
  pattern: PatternKind;
  size: Size3;
  colors: number;
  seed: number;
  kind?: LevelKind;
  mechanics?: LevelMechanics;
  planningDeck?: PlanningDeckSpec;
}

const MAX_SEED_ATTEMPTS = 64;
const ALL_COLORS: readonly ColorId[] = PALETTE.map((entry) => entry.id);

const ALL_NEIGHBORS: readonly (readonly [number, number, number])[] = [...TOP_SIDE_NEIGHBORS, [0, -1, 0]];

/**
 * Computes BFS depth from the top/side surface of `shape` (bottom y=0 is not exposed air).
 * Depth 0 = exposed surface cube; depth >= 1 = completely covered from top and sides.
 */
function computeSurfaceDepth(shape: ShapeKind, size: Size3): { depth: Int16Array; maxDepth: number } {
  const { x: sx, y: sy, z: sz } = size;
  const total = sx * sy * sz;
  const occupied = new Uint8Array(total);
  const depth = new Int16Array(total).fill(-1);
  const index = (x: number, y: number, z: number) => (y * sz + z) * sx + x;

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (inShape(shape, x, y, z, size)) occupied[index(x, y, z)] = 1;
      }
    }
  }

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const idx = index(x, y, z);
        if (!occupied[idx]) continue;
        let exposed = false;
        for (const [dx, dy, dz] of TOP_SIDE_NEIGHBORS) {
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= sx || ny >= sy || nz >= sz || !occupied[index(nx, ny, nz)]) {
            exposed = true;
            break;
          }
        }
        if (exposed) {
          depth[idx] = 0;
          queue[tail++] = idx;
        }
      }
    }
  }

  let maxDepth = 0;
  while (head < tail) {
    const cur = queue[head++]!;
    const x = cur % sx;
    const rem = (cur - x) / sx;
    const z = rem % sz;
    const y = (rem - z) / sz;
    const nextD = depth[cur]! + 1;
    for (const [dx, dy, dz] of ALL_NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (nx < 0 || ny < 0 || nz < 0 || nx >= sx || ny >= sy || nz >= sz) continue;
      const nIdx = index(nx, ny, nz);
      if (!occupied[nIdx] || depth[nIdx] !== -1) continue;
      depth[nIdx] = nextD;
      if (nextD > maxDepth) maxDepth = nextD;
      queue[tail++] = nIdx;
    }
  }

  return { depth, maxDepth };
}

/**
 * Partitions surface depths `0..maxDepth` into up to `desiredShells` concentric non-empty shells
 * with roughly balanced cube counts per shell. Depth 0 is always in shell 0, so every cube in
 * shells >= 1 is completely covered at the start.
 */
function partitionShells(depth: Int16Array, maxDepth: number, desiredShells: number): { depthToShell: number[]; shells: number } {
  const counts = new Array<number>(maxDepth + 1).fill(0);
  let total = 0;
  for (let i = 0; i < depth.length; i++) {
    const d = depth[i]!;
    if (d >= 0) {
      counts[d]!++;
      total++;
    }
  }
  const shells = Math.max(1, Math.min(desiredShells, maxDepth + 1));
  const depthToShell = new Array<number>(maxDepth + 1).fill(0);
  if (shells === 1) return { depthToShell, shells: 1 };

  let dStart = 0;
  let cum = 0;
  for (let s = 0; s < shells - 1; s++) {
    const target = (total * (s + 1)) / shells;
    const maxEnd = maxDepth - (shells - 1 - s);
    let bestEnd = dStart;
    let bestDiff = Infinity;
    let run = cum;
    for (let d = dStart; d <= maxEnd; d++) {
      run += counts[d]!;
      const diff = Math.abs(run - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestEnd = d;
      }
    }
    for (let d = dStart; d <= bestEnd; d++) {
      depthToShell[d] = s;
      cum += counts[d]!;
    }
    dStart = bestEnd + 1;
  }
  for (let d = dStart; d <= maxDepth; d++) depthToShell[d] = shells - 1;
  return { depthToShell, shells };
}

/** Splits `palette` across `shells` concentric shells so inner shells hold the majority of colors. */
function splitPaletteByShell(palette: readonly ColorId[], shells: number): ColorId[][] {
  const n = palette.length;
  const counts = new Array<number>(shells).fill(1);
  let extra = n - shells;
  if (shells === 2) {
    counts[1]! += extra;
  } else if (shells === 3 && n <= 5) {
    for (let s = 1; extra > 0; s = s === 1 ? 2 : 1, extra--) counts[s]!++;
  } else {
    for (let s = 0; extra > 0; s = (s + 1) % shells, extra--) counts[s]!++;
  }
  const groups: ColorId[][] = [];
  let idx = 0;
  for (const c of counts) {
    groups.push(palette.slice(idx, idx + c));
    idx += c;
  }
  return groups;
}

/**
 * Surface cells that are hidden at the default camera tilt from every angle but visible at full tilt
 * (1 per cell, index like `depth`).
 */
function nicheCells(depth: Int16Array, size: Size3): Uint8Array {
  const { x: sx, y: sy, z: sz } = size;
  const total = sx * sy * sz;
  const grid = new VoxelGrid(size);
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (depth[(y * sz + z) * sx + x]! >= 0) grid.set(x, y, z, 0);
      }
    }
  }
  const defaultEyes = Array.from({ length: VISIBILITY_ANGLES }, (_, k) => cameraInGrid(size, (k * 2 * Math.PI) / VISIBILITY_ANGLES, 0));
  const tiltedEyes = Array.from({ length: VISIBILITY_ANGLES }, (_, k) =>
    cameraInGrid(size, (k * 2 * Math.PI) / VISIBILITY_ANGLES, MAX_TILT),
  );
  const isNicheCell = new Uint8Array(total);
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const idx = (y * sz + z) * sx + x;
        if (depth[idx] !== 0) continue;
        let seenDefault = false;
        for (let k = 0; k < VISIBILITY_ANGLES; k++) {
          if (isVisible(grid, x, y, z, defaultEyes[k]!)) {
            seenDefault = true;
            break;
          }
        }
        if (seenDefault) continue;
        for (let k = 0; k < VISIBILITY_ANGLES; k++) {
          if (isVisible(grid, x, y, z, tiltedEyes[k]!)) {
            isNicheCell[idx] = 1;
            break;
          }
        }
      }
    }
  }
  return isNicheCell;
}

/** Chomper figure (ball with eye and open mouth) in normalized coordinates, `rest` colors around it. */
function chomperColor(
  nx: number,
  ny: number,
  nz: number,
  x: number,
  y: number,
  z: number,
  cell: number,
  body: ColorId,
  rest: readonly ColorId[],
): ColorId {
  if (nx * nx + ny * ny + nz * nz <= 0.92) {
    const isEye = nx > 0.05 && nx < 0.42 && ny > 0.28 && ny < 0.62 && Math.abs(nz) < 0.45;
    const isMouth = nx > 0.05 && Math.abs(ny) < nx * 0.65;
    if (isEye && rest.length > 0) return rest[0]!;
    if (!isMouth) return body;
  }
  if (rest.length === 0) return body;
  return rest[(Math.floor(x / cell) + Math.floor(y / cell) + Math.floor(z / cell)) % rest.length]!;
}

/** Colors a part shape shows on its surface. */
function surfaceColors(shape: PartShape, size: Size3): ColorId[] {
  const cells = partCells(shape, size);
  const { depth } = computeSurfaceDepth(shape, size);
  const seen = new Set<number>();
  for (let i = 0; i < cells.length; i++) if (depth[i] === 0) seen.add(cells[i]!);
  return [...seen].sort((a, b) => a - b) as ColorId[];
}

/**
 * Part shapes always show their own colors on the surface. The pattern decides what lies below:
 * `motif` nothing special, `shells` concentric shells, `chomper-core` the chomper, `pinata` one single
 * color, `niche-shells` shells plus an own color for cells only seen when tilted.
 */
function makePartsColor(
  pattern: PatternKind,
  shape: PartShape,
  size: Size3,
  palette: readonly ColorId[],
): (x: number, y: number, z: number) => ColorId {
  const { x: sx, z: sz } = size;
  const cells = partCells(shape, size);
  const at = (x: number, y: number, z: number) => (y * sz + z) * sx + x;
  if (pattern === 'motif') return (x, y, z) => cells[at(x, y, z)] as ColorId;

  const { depth, maxDepth } = computeSurfaceDepth(shape, size);
  const visible = surfaceColors(shape, size);
  const hidden = palette.filter((c) => !visible.includes(c));
  if (hidden.length < (pattern === 'pinata' ? 1 : 2)) throw new Error(`${shape}/${pattern}: too few colors left for the inside`);
  if (pattern === 'pinata') return (x, y, z) => (depth[at(x, y, z)] === 0 ? (cells[at(x, y, z)] as ColorId) : hidden[0]!);

  if (pattern === 'chomper-core') {
    // A one cube thick shell below the surface, then the chomper in the bounding box of the rest.
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < depth.length; i++) {
      if (depth[i]! < 2) continue;
      const p = [i % sx, Math.floor(i / (sx * sz)), Math.floor(i / sx) % sz];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k]!, p[k]!);
        hi[k] = Math.max(hi[k]!, p[k]! + 1);
      }
    }
    const norm = (v: number, k: number) => (v + 0.5 - (lo[k]! + hi[k]!) / 2) / ((hi[k]! - lo[k]!) / 2);
    return (x, y, z) => {
      if (depth[at(x, y, z)] === 0) return cells[at(x, y, z)] as ColorId;
      if (depth[at(x, y, z)] === 1) return hidden[0]!;
      return chomperColor(norm(x, 0), norm(y, 1), norm(z, 2), x, y, z, 2, hidden[1]!, hidden.slice(2));
    };
  }

  if (pattern !== 'shells' && pattern !== 'niche-shells') throw new Error(`${shape}: pattern ${pattern} needs a formula shape`);
  const niche = pattern === 'niche-shells' ? nicheCells(depth, size) : undefined;
  const nicheColor = niche ? hidden.shift()! : hidden[0]!;
  const inner = depth.map((d) => d - 1);
  const { depthToShell, shells } = partitionShells(inner, Math.max(0, maxDepth - 1), hidden.length);
  const groups = splitPaletteByShell(hidden, shells);
  return (x, y, z) => {
    const i = at(x, y, z);
    if (niche?.[i]) return nicheColor;
    if (depth[i] === 0) return cells[i] as ColorId;
    const group = groups[depthToShell[inner[i]!]!]!;
    return group[Math.floor((x + y + z) / 2) % group.length]!;
  };
}

function makePatternColor(
  pattern: PatternKind,
  shape: ShapeKind,
  size: Size3,
  palette: readonly ColorId[],
  rng: Rng,
): (x: number, y: number, z: number) => ColorId {
  if (isPartShape(shape)) return makePartsColor(pattern, shape, size, palette);
  const n = palette.length;
  const maxDim = Math.max(size.x, size.y, size.z);
  const cx = size.x / 2;
  const cz = size.z / 2;

  switch (pattern) {
    case 'stripes': {
      const mode = rng.int(0, 2);
      const width = maxDim >= 10 ? 2 : 1;
      const offset = rng.int(0, n - 1);
      return (x, y, z) => {
        const coord = mode === 0 ? x + z : mode === 1 ? x + y : z + y;
        return palette[(Math.floor(coord / width) + offset) % n]!;
      };
    }
    case 'checker': {
      const cell = maxDim >= 10 ? 2 : 1;
      const offset = rng.int(0, n - 1);
      return (x, y, z) => {
        const idx = Math.floor(x / cell) + Math.floor(y / cell) + Math.floor(z / cell) + offset;
        return palette[idx % n]!;
      };
    }
    case 'rings': {
      const maxR = Math.min(cx, cz);
      const ringWidth = Math.max(0.8, maxR / (n + 1));
      const offset = rng.int(0, n - 1);
      return (x, y, z) => {
        const r = Math.hypot(x + 0.5 - cx, z + 0.5 - cz) - y * 0.5;
        const idx = (((Math.floor(r / ringWidth) + offset) % n) + n) % n;
        return palette[idx]!;
      };
    }
    case 'sectors': {
      const phase = rng.next() * 2 * Math.PI;
      const twist = rng.int(0, 1) * 0.14;
      const twoPi = 2 * Math.PI;
      return (x, y, z) => {
        const angle = Math.atan2(z + 0.5 - cz, x + 0.5 - cx) + Math.PI;
        const norm = (((angle + y * twist + phase) % twoPi) + twoPi) % twoPi;
        return palette[Math.floor((norm / twoPi) * n) % n]!;
      };
    }
    case 'spiral': {
      const phase = rng.next();
      const turns = 1.5 + rng.next() * 1.5;
      const dir = rng.int(0, 1) === 0 ? 1 : -1;
      const twoPi = 2 * Math.PI;
      const invY = 1 / Math.max(1, size.y);
      return (x, y, z) => {
        const angle = (Math.atan2(z + 0.5 - cz, x + 0.5 - cx) + Math.PI) / twoPi;
        const u = angle + dir * y * invY * turns + phase;
        const idx = ((Math.floor(u * n) % n) + n) % n;
        return palette[idx]!;
      };
    }
    case 'magic-cube': {
      // 3x3x3 color-block mosaic; stepZ ensures adjacent sub-blocks always differ for n in 3..6.
      const offset = rng.int(0, n - 1);
      const stepZ = n === 3 ? 1 : 3;
      return (x, y, z) => {
        const bx = Math.min(2, Math.floor((x * 3) / size.x));
        const by = Math.min(2, Math.floor((y * 3) / size.y));
        const bz = Math.min(2, Math.floor((z * 3) / size.z));
        return palette[(bx + by * 2 + bz * stepZ + offset) % n]!;
      };
    }
    case 'shells':
    case 'cap-shells':
    case 'band-shells':
    case 'wave-shells': {
      const { depth, maxDepth } = computeSurfaceDepth(shape, size);
      const desiredShells = Math.min(4, n);
      const { depthToShell, shells } = partitionShells(depth, maxDepth, desiredShells);
      const shellColors = splitPaletteByShell(palette, shells);
      const width = maxDim >= 10 ? 2 : 1;
      const capH = Math.max(2, Math.round(size.y * (0.28 + rng.next() * 0.14)));
      const capY = size.y - capH;
      const bandH = Math.max(2, Math.round(size.y / 4));
      const offset = rng.int(0, n - 1);
      const wavePhase = pattern === 'wave-shells' ? rng.next() * 2 * Math.PI : 0;
      const { x: sx, z: sz } = size;
      return (x, y, z) => {
        const d = depth[(y * sz + z) * sx + x]!;
        const s = depthToShell[d]!;
        const cols = shellColors[s]!;
        if (cols.length === 1) return cols[0]!;
        if (pattern === 'cap-shells') {
          if (s === 0) return y >= capY ? cols[0]! : cols[1 + ((Math.floor((x + z) / width) + offset) % (cols.length - 1))]!;
          return cols[(Math.floor((x + z) / width) + offset) % cols.length]!;
        }
        if (pattern === 'band-shells') {
          return cols[(Math.floor(y / bandH) + offset) % cols.length]!;
        }
        if (pattern === 'wave-shells') {
          const wave = Math.sin(x * 0.6 + wavePhase) + Math.cos(z * 0.6 + wavePhase);
          const idx = (((Math.floor((y + wave * 1.4) / width) + offset) % cols.length) + cols.length) % cols.length;
          return cols[idx]!;
        }
        return cols[(Math.floor((x + y + z) / width) + offset) % cols.length]!;
      };
    }
    case 'chomper-core': {
      // Solid red outer shell (palette[0]=0), optional intermediate shell (rest[0]) for multi-layer
      // puzzle depth, and yellow chomper sphere with open mouth (palette[1]=2) inside.
      const { depth, maxDepth } = computeSurfaceDepth(shape, size);
      const outerDepth = maxDepth >= 3 ? 1 : 0;
      const rest = palette.slice(2);
      const midDepth = maxDepth >= 4 && rest.length >= 2 ? outerDepth + 1 : -1;
      const shellDepth = midDepth >= 0 ? midDepth : outerDepth;
      const innerRest = midDepth >= 0 ? rest.slice(1) : rest;
      const { x: sx, y: sy, z: sz } = size;
      const cy = sy / 2;
      const rx = Math.max(1, cx - shellDepth - 1);
      const ry = Math.max(1, cy - shellDepth - 1);
      const rz = Math.max(1, cz - shellDepth - 1);
      const cell = maxDim >= 10 ? 2 : 1;
      return (x, y, z) => {
        const d = depth[(y * sz + z) * sx + x]!;
        if (d <= outerDepth) return palette[0]!;
        if (midDepth >= 0 && d <= midDepth) return rest[0]!;
        return chomperColor((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry, (z + 0.5 - cz) / rz, x, y, z, cell, palette[1]!, innerRest);
      };
    }
    case 'pinata': {
      // Colorful radial-sector outer piñata shell (palette[1..n-1]) concealing a single-colored
      // inner motif (large flat 3D heart or 5-pointed star in palette[0]); uncovering it leaves
      // one color for Endspurt. shellDepth=1 keeps 100% of core hidden while ensuring high greedy win rate.
      const { depth } = computeSurfaceDepth(shape, size);
      const shellDepth = 1;
      // Sphere gets the 5-pointed star (L40 Sternen-Piñata); cube/octagon get the heart (L17 Herzens-Piñata).
      const motif = shape === 'sphere' ? 1 : 0; // 0 = 3D heart, 1 = 3D 5-pointed star
      // Semantic core color: red (0) for heart, yellow/gold (2) for star.
      const preferredCore: ColorId = motif === 0 ? 0 : 2;
      const coreColor = palette.includes(preferredCore) ? preferredCore : palette[0]!;
      const shellColors = palette.filter((c) => c !== coreColor);
      const phase = rng.next() * 2 * Math.PI;
      const twoPi = 2 * Math.PI;
      const { x: sx, y: sy, z: sz } = size;
      const cy = sy / 2;
      const rx = Math.max(1, (cx - shellDepth) * (motif === 0 ? 0.96 : 0.8));
      const ry = Math.max(1, (cy - shellDepth) * (motif === 0 ? 0.96 : 0.8));
      const rz = Math.max(1, (cz - shellDepth) * (motif === 0 ? 0.96 : 0.8));
      const sector = (2 * Math.PI) / 5;
      return (x, y, z) => {
        const d = depth[(y * sz + z) * sx + x]!;
        if (d >= shellDepth) {
          const u = (x + 0.5 - cx) / rx;
          const v = (y + 0.5 - cy) / ry;
          const w = (z + 0.5 - cz) / rz;
          if (motif === 0) {
            // Plump 3D upright heart standing vertically in X-Y (facing the game camera):
            // crisp heart silhouette (two top lobes, cleft, V-point) with beveled Z thickness
            // reaching d=1 on front, back, sides, and top so every radial sector uncovers it.
            const au = Math.abs(u);
            const dLobe = ((au - 0.48) ** 2 + (v - 0.42) ** 2) / 0.5 ** 2;
            const dPoint = v <= 0.42 && v >= -0.94 ? (au / Math.max(0.01, 0.98 * ((v + 0.94) / 1.36))) ** 2 : Infinity;
            const d2 = Math.min(dLobe, dPoint);
            if (d2 <= 1 && Math.abs(w) <= 0.16 + 0.84 * (1 - d2) ** 2) {
              return coreColor;
            }
          } else {
            const r = Math.hypot(u, w);
            const theta = Math.atan2(w, u);
            const local = Math.abs((((theta % sector) + sector) % sector) - sector / 2) / (sector / 2);
            const starR = 0.52 + 0.42 * (1 - local);
            const rn = r / starR;
            if (rn <= 1 && Math.abs(v) <= 0.34 * (1 - 0.25 * rn)) {
              return coreColor;
            }
          }
        }
        const angle = Math.atan2(z + 0.5 - cz, x + 0.5 - cx) + Math.PI;
        const norm = (((angle + phase) % twoPi) + twoPi) % twoPi;
        return shellColors[Math.floor((norm / twoPi) * shellColors.length) % shellColors.length]!;
      };
    }
    case 'motif':
      return formulaMotif(shape, size, palette);
    case 'niche-shells': {
      // Dedicated niche puzzle pattern:
      // - palette[1]: exposed surface cubes inside niches/courts that are hidden at default
      //   camera tilt (28°) across all 32 angles, yet immediately visible when tilted (70°).
      // - palette[0]: outer surface visible at default tilt.
      // - palette[2..n-1]: buried interior shells (depth >= 1) so standard puzzle traps hold.
      const { depth } = computeSurfaceDepth(shape, size);
      const { x: sx, z: sz } = size;
      const total = depth.length;
      const isNicheCell = nicheCells(depth, size);
      const buriedPalette = palette.slice(2);
      const innerDepth = new Int16Array(total).fill(-1);
      let maxInner = 0;
      for (let i = 0; i < total; i++) {
        if (depth[i]! >= 1) {
          const d = depth[i]! - 1;
          innerDepth[i] = d;
          if (d > maxInner) maxInner = d;
        }
      }
      const { depthToShell: innerToShell, shells: innerShells } = partitionShells(
        innerDepth,
        maxInner,
        Math.min(3, Math.max(1, buriedPalette.length)),
      );
      const innerGroups = splitPaletteByShell(buriedPalette, innerShells);
      const width = maxDim >= 10 ? 2 : 1;
      const offset = rng.int(0, n - 1);
      return (x, y, z) => {
        const idx = (y * sz + z) * sx + x;
        if (depth[idx] === 0) {
          return isNicheCell[idx] ? palette[1]! : palette[0]!;
        }
        if (buriedPalette.length === 0) return palette[0]!;
        const s = innerToShell[innerDepth[idx]!]!;
        const cols = innerGroups[s]!;
        if (cols.length === 1) return cols[0]!;
        return cols[(Math.floor((x + y + z) / width) + offset) % cols.length]!;
      };
    }
  }
}

function buildCandidate(spec: LevelSpec, seed: number): Level {
  const rng = new Rng(seed);
  let palette: ColorId[];
  if (isPartShape(spec.shape)) {
    const visible = surfaceColors(spec.shape, spec.size);
    const others = rng.shuffle(ALL_COLORS.filter((c) => !visible.includes(c)));
    palette = [...visible, ...others].slice(0, Math.max(spec.colors, visible.length));
  } else if (spec.pattern === 'chomper-core') {
    const others = rng.shuffle(ALL_COLORS.filter((c) => c !== 0 && c !== 2));
    palette = ([0, 2, ...others] as ColorId[]).slice(0, spec.colors);
  } else {
    palette = rng.shuffle([...ALL_COLORS]).slice(0, spec.colors);
  }
  const colorAt = makePatternColor(spec.pattern, spec.shape, spec.size, palette, rng);
  const voxels: Voxel[] = [];

  for (let y = 0; y < spec.size.y; y++) {
    for (let z = 0; z < spec.size.z; z++) {
      for (let x = 0; x < spec.size.x; x++) {
        if (inShape(spec.shape, x, y, z, spec.size)) {
          voxels.push({ x, y, z, color: colorAt(x, y, z) });
        }
      }
    }
  }

  const mechanics: LevelMechanics | undefined = spec.pattern === 'niche-shells' ? { ...spec.mechanics, tilt: true } : spec.mechanics;
  return {
    format: 1,
    id: spec.id,
    name: spec.name,
    size: { ...spec.size },
    voxels,
    seed,
    ...(spec.kind ? { kind: spec.kind } : {}),
    ...(mechanics ? { mechanics } : {}),
    ...(spec.planningDeck ? { planningDeck: spec.planningDeck } : {}),
  };
}

/**
 * Generates a deterministic level for `spec`. Retries with consecutive seeds
 * until the level uses all requested colors and passes `checkLevel`.
 */
export function generateLevel(spec: LevelSpec): Level {
  for (let attempt = 0; attempt < MAX_SEED_ATTEMPTS; attempt++) {
    const seed = (spec.seed + attempt) >>> 0;
    const candidate = buildCandidate(spec, seed);
    const usedColors = new Set(candidate.voxels.map((v) => v.color));
    if (usedColors.size !== spec.colors) continue;
    if (checkLevel(candidate).ok) return candidate;
  }
  throw new Error(`failed to generate valid level ${spec.id} (${spec.name}) after ${MAX_SEED_ATTEMPTS} seeds`);
}

/**
 * Cheap stand-in for `generateLevel` where only id, `mechanics` and the cube count matter (level list
 * symbols): counts the shape cells without coloring or checking. Voxels are placeholders, never play them.
 */
export function previewLevel(spec: LevelSpec): Level {
  const placeholder: Voxel = { x: 0, y: 0, z: 0, color: 0 };
  const mechanics = spec.pattern === 'niche-shells' ? { ...spec.mechanics, tilt: true } : spec.mechanics;
  return {
    format: 1,
    id: spec.id,
    name: spec.name,
    size: { ...spec.size },
    voxels: Array.from({ length: shapeCount(spec.shape, spec.size) }, () => placeholder),
    seed: spec.seed,
    ...(spec.kind ? { kind: spec.kind } : {}),
    ...(mechanics ? { mechanics } : {}),
    ...(spec.planningDeck ? { planningDeck: spec.planningDeck } : {}),
  };
}
