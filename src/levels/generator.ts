import { PALETTE } from '../core/palette';
import { Rng } from '../core/rng';
import type { ColorId, Level, Size3, Voxel } from '../core/types';
import { checkLevel } from './check';

export type ShapeKind =
  | 'box'
  | 'sphere'
  | 'pyramid'
  | 'layers'
  | 'cross'
  | 'dome'
  | 'ziggurat'
  | 'diamond'
  | 'cone'
  | 'star'
  | 'octagon'
  | 'castle'
  | 'obelisk';
export type PatternKind =
  | 'stripes'
  | 'checker'
  | 'rings'
  | 'sectors'
  | 'shells'
  | 'cap-shells'
  | 'band-shells';

export interface LevelSpec {
  id: number;
  name: string;
  shape: ShapeKind;
  pattern: PatternKind;
  size: Size3;
  colors: number;
  seed: number;
  bufferPct: number;
}

const MAX_SEED_ATTEMPTS = 64;
const ALL_COLORS: readonly ColorId[] = PALETTE.map((entry) => entry.id);

function inShape(shape: ShapeKind, x: number, y: number, z: number, size: Size3): boolean {
  const { x: sx, y: sy, z: sz } = size;
  const cx = sx / 2;
  const cy = sy / 2;
  const cz = sz / 2;

  switch (shape) {
    case 'box': {
      // Bevel the four vertical corners on larger boxes for a cleaner silhouette.
      if (sx >= 7 && sz >= 7 && (x === 0 || x === sx - 1) && (z === 0 || z === sz - 1)) {
        return false;
      }
      return true;
    }
    case 'sphere': {
      const dx = (x + 0.5 - cx) / cx;
      const dy = (y + 0.5 - cy) / cy;
      const dz = (z + 0.5 - cz) / cz;
      return dx * dx + dy * dy + dz * dz <= 1;
    }
    case 'pyramid': {
      const denom = Math.max(1, sy - 1);
      const insetX = Math.floor((y * Math.floor((sx - 1) / 2)) / denom);
      const insetZ = Math.floor((y * Math.floor((sz - 1) / 2)) / denom);
      return x >= insetX && x < sx - insetX && z >= insetZ && z < sz - insetZ;
    }
    case 'layers': {
      const tiers = sy >= 10 ? 4 : 3;
      const tier = Math.min(tiers - 1, Math.floor((y * tiers) / sy));
      const scale = 1 - (tier / tiers) * 0.65;
      const dx = (x + 0.5 - cx) / (cx * scale);
      const dz = (z + 0.5 - cz) / (cz * scale);
      return dx * dx + dz * dz <= 1;
    }
    case 'cross': {
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      const taper = y >= sy * 0.72 ? 0.78 : 1;
      const arm = 0.42 * taper;
      return (dx <= arm && dz <= taper) || (dz <= arm && dx <= taper);
    }
    case 'dome': {
      const baseH = Math.floor(sy * 0.35);
      const dx = (x + 0.5 - cx) / cx;
      const dz = (z + 0.5 - cz) / cz;
      if (y < baseH) return dx * dx + dz * dz <= 1;
      const dy = (y + 0.5 - baseH) / (sy - baseH);
      return dx * dx + dy * dy + dz * dz <= 1;
    }
    case 'ziggurat': {
      const steps = 4;
      const step = Math.min(steps - 1, Math.floor((y * steps) / sy));
      const scale = 1 - (step / steps) * 0.68;
      const dx = Math.abs(x + 0.5 - cx) / (cx * scale);
      const dz = Math.abs(z + 0.5 - cz) / (cz * scale);
      return dx <= 1 && dz <= 1;
    }
    case 'diamond': {
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dy = Math.abs(y + 0.5 - cy) / cy;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      return dx + dy + dz <= 1.2;
    }
    case 'cone': {
      const scale = 1 - 0.82 * ((y + 0.5) / sy);
      const dx = (x + 0.5 - cx) / (cx * scale);
      const dz = (z + 0.5 - cz) / (cz * scale);
      return dx * dx + dz * dz <= 1;
    }
    case 'star': {
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      return Math.pow(dx, 0.75) + Math.pow(dz, 0.75) <= 1;
    }
    case 'octagon': {
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      return dx <= 1 && dz <= 1 && dx + dz <= 1.42;
    }
    case 'castle': {
      const keepH = Math.floor(sy * 0.65);
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      if (y < keepH) return dx <= 0.9 && dz <= 0.9;
      // Four corner towers rising above the central keep.
      const inCornerX = dx >= 0.48 && dx <= 1;
      const inCornerZ = dz >= 0.48 && dz <= 1;
      return inCornerX && inCornerZ;
    }
    case 'obelisk': {
      const shaftH = Math.floor(sy * 0.72);
      const scale =
        y < shaftH
          ? 1 - 0.25 * (y / Math.max(1, shaftH))
          : 0.75 * (1 - (y - shaftH + 0.5) / Math.max(1, sy - shaftH));
      const dx = Math.abs(x + 0.5 - cx) / (cx * scale);
      const dz = Math.abs(z + 0.5 - cz) / (cz * scale);
      return dx <= 1 && dz <= 1;
    }
  }
}

const TOP_SIDE_NEIGHBORS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

const ALL_NEIGHBORS: readonly (readonly [number, number, number])[] = [
  ...TOP_SIDE_NEIGHBORS,
  [0, -1, 0],
];

/**
 * Computes BFS depth from the top/side surface of `shape` (bottom y=0 is not exposed air).
 * Depth 0 = exposed surface cube; depth >= 1 = completely covered from top and sides.
 */
function computeSurfaceDepth(
  shape: ShapeKind,
  size: Size3,
): { depth: Int16Array; maxDepth: number } {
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
 * Picks shell thickness `t >= 1` so the hidden interior (`depth >= t`) stays substantial
 * while keeping the outer shell large enough (~65%+) for fair play without discarding.
 */
function chooseShellThickness(
  depth: Int16Array,
  maxDepth: number,
  hiddenLayers: number,
): number {
  let total = 0;
  for (let i = 0; i < depth.length; i++) if (depth[i]! >= 0) total++;
  const maxT = Math.max(1, maxDepth - hiddenLayers + 1);
  for (let t = 1; t <= maxT; t++) {
    let inner = 0;
    for (let i = 0; i < depth.length; i++) if (depth[i]! >= t) inner++;
    if (inner / total <= 0.1) return t;
  }
  return maxT;
}

/** Returns the inclusive [minY, maxY] span of cells with depth >= minDepth. */
function innerYRange(depth: Int16Array, minDepth: number, size: Size3): readonly [number, number] {
  const { x: sx, y: sy, z: sz } = size;
  let minY = sy;
  let maxY = -1;
  for (let y = 0; y < sy; y++) {
    const yOff = y * sz * sx;
    for (let i = 0; i < sz * sx; i++) {
      if (depth[yOff + i]! >= minDepth) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        break;
      }
    }
  }
  return maxY >= minY ? [minY, maxY] : [0, sy - 1];
}

/**
 * Maps an interior depth `rem` (0..remRange-1) across `innerN` palette entries starting at `offset`.
 * When `remRange < innerN`, splits shared depth layers vertically by `y` so every color is used.
 */
function pickInnerLayerColor(
  rem: number,
  remRange: number,
  y: number,
  minY: number,
  spanY: number,
  palette: readonly ColorId[],
  offset: number,
): ColorId {
  const innerN = palette.length - offset;
  if (innerN <= 1 || remRange <= 0) return palette[offset]!;
  if (remRange >= innerN) {
    const layer = Math.min(innerN - 1, Math.floor((rem * innerN) / remRange));
    return palette[offset + layer]!;
  }
  const start = Math.floor((rem * innerN) / remRange);
  const end = Math.max(start + 1, Math.floor(((rem + 1) * innerN) / remRange));
  const count = end - start;
  const sub = count > 1 ? Math.min(count - 1, Math.max(0, Math.floor(((y - minY) * count) / spanY))) : 0;
  return palette[offset + Math.min(innerN - 1, start + sub)]!;
}

function makePatternColor(
  pattern: PatternKind,
  shape: ShapeKind,
  size: Size3,
  palette: readonly ColorId[],
  rng: Rng,
): (x: number, y: number, z: number) => ColorId {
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
    case 'shells': {
      const { depth, maxDepth } = computeSurfaceDepth(shape, size);
      const hiddenN = 1;
      const outerN = n - hiddenN;
      const outerThick = chooseShellThickness(depth, maxDepth, hiddenN);
      const remRange = Math.max(1, maxDepth - outerThick + 1);
      const [minY, maxY] = innerYRange(depth, outerThick, size);
      const spanY = Math.max(1, maxY - minY + 1);
      const width = maxDim >= 10 ? 2 : 1;
      const offset = rng.int(0, outerN - 1);
      const { x: sx, z: sz } = size;
      return (x, y, z) => {
        const d = depth[(y * sz + z) * sx + x]!;
        if (d < outerThick) {
          return palette[(Math.floor((x + y + z) / width) + offset) % outerN]!;
        }
        return pickInnerLayerColor(d - outerThick, remRange, y, minY, spanY, palette, outerN);
      };
    }
    case 'cap-shells': {
      const { depth, maxDepth } = computeSurfaceDepth(shape, size);
      const hiddenN = 1;
      const outerN = n - hiddenN;
      const capH = Math.max(2, Math.round(size.y * (0.24 + rng.next() * 0.14)));
      const capY = size.y - capH;
      const outerThick = chooseShellThickness(depth, maxDepth, hiddenN);
      const remRange = Math.max(1, maxDepth - outerThick + 1);
      const [minY, maxY] = innerYRange(depth, outerThick, size);
      const spanY = Math.max(1, maxY - minY + 1);
      const wallN = Math.max(1, outerN - 1);
      const width = maxDim >= 10 ? 2 : 1;
      const offset = rng.int(0, wallN - 1);
      const { x: sx, z: sz } = size;
      return (x, y, z) => {
        const d = depth[(y * sz + z) * sx + x]!;
        if (d < outerThick) {
          if (y >= capY) return palette[0]!;
          return palette[1 + ((Math.floor((x + z) / width) + offset) % wallN)]!;
        }
        return pickInnerLayerColor(d - outerThick, remRange, y, minY, spanY, palette, outerN);
      };
    }
    case 'band-shells': {
      const { depth, maxDepth } = computeSurfaceDepth(shape, size);
      const hiddenN = 1;
      const outerN = n - hiddenN;
      const outerThick = chooseShellThickness(depth, maxDepth, hiddenN);
      const bandH = Math.max(2, Math.round(size.y / (outerN + 1)));
      const offset = rng.int(0, outerN - 1);
      const [minY, maxY] = innerYRange(depth, outerThick, size);
      const spanY = Math.max(1, maxY - minY + 1);
      const { x: sx, z: sz } = size;
      return (x, y, z) => {
        const d = depth[(y * sz + z) * sx + x]!;
        if (d < outerThick) {
          return palette[(Math.floor(y / bandH) + offset) % outerN]!;
        }
        const band = Math.min(hiddenN - 1, Math.max(0, Math.floor(((y - minY) * hiddenN) / spanY)));
        return palette[outerN + band]!;
      };
    }
  }
}

function buildCandidate(spec: LevelSpec, seed: number): Level {
  const rng = new Rng(seed);
  const palette = rng.shuffle([...ALL_COLORS]).slice(0, spec.colors);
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

  return {
    format: 1,
    id: spec.id,
    name: spec.name,
    size: { ...spec.size },
    voxels,
    seed,
    bufferPct: spec.bufferPct,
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
