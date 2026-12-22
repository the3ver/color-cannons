import { cameraInGrid, MAX_TILT } from '../core/camera';
import { TOP_SIDE_NEIGHBORS, VoxelGrid } from '../core/grid';
import { PALETTE } from '../core/palette';
import { Rng } from '../core/rng';
import type { ColorId, Level, LevelKind, LevelMechanics, Size3, Voxel } from '../core/types';
import { isVisible, VISIBILITY_ANGLES } from '../core/visibility';
import { checkLevel } from './check';

export type ShapeKind =
  | 'box'
  | 'cube'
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
  | 'obelisk'
  | 'd20'
  | 'matryoshka'
  | 'sphinx'
  | 'lighthouse'
  | 'colosseum'
  | 'hourglass'
  | 'prism'
  | 'crown'
  | 'flower'
  | 'cactus'
  | 'penguin'
  | 'volcano'
  | 'atrium'
  | 'chalice'
  | 'pavilion'
  | 'coral'
  | 'jellyfish'
  | 'nautilus'
  | 'spaceship'
  | 'saturn'
  | 'satellite';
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
}

const MAX_SEED_ATTEMPTS = 64;
const ALL_COLORS: readonly ColorId[] = PALETTE.map((entry) => entry.id);
const PHI = (1 + Math.sqrt(5)) / 2;
const INV_PHI = 1 / PHI;

/** Distance from point (px, py, pz) to segment a-b, all in voxel units. */
function segmentDistance(px: number, py: number, pz: number, a: readonly number[], b: readonly number[]): number {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const dz = b[2]! - a[2]!;
  const len2 = dx * dx + dy * dy + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]!) * dx + (py - a[1]!) * dy + (pz - a[2]!) * dz) / len2)) : 0;
  return Math.hypot(px - a[0]! - t * dx, py - a[1]! - t * dy, pz - a[2]! - t * dz);
}

const CORAL_BASE_TOP = 0.12;

/**
 * Staghorn coral branches as segments in normalized coordinates (nx, ny, nz) with nx/nz in -1..1
 * and ny in 0..1. Group: 0 = trunk, 1..3 = the three main limbs with their forks.
 */
const CORAL_SEGMENTS: readonly { a: readonly number[]; b: readonly number[]; group: number }[] = [
  { a: [0, 0.06, 0], b: [0, 0.4, 0], group: 0 },
  { a: [0, 0.4, 0], b: [-0.5, 0.62, 0.18], group: 1 },
  { a: [-0.5, 0.62, 0.18], b: [-0.78, 0.9, 0.42], group: 1 },
  { a: [-0.5, 0.62, 0.18], b: [-0.42, 0.96, -0.1], group: 1 },
  { a: [-0.62, 0.75, 0.29], b: [-0.92, 0.78, 0.0], group: 1 },
  { a: [0, 0.4, 0], b: [0.5, 0.6, -0.26], group: 2 },
  { a: [0.5, 0.6, -0.26], b: [0.84, 0.88, -0.08], group: 2 },
  { a: [0.5, 0.6, -0.26], b: [0.38, 0.92, -0.7], group: 2 },
  { a: [0.66, 0.73, -0.17], b: [0.92, 0.7, -0.5], group: 2 },
  { a: [0, 0.28, 0], b: [0.14, 0.56, 0.56], group: 3 },
  { a: [0.14, 0.56, 0.56], b: [0.02, 0.98, 0.42], group: 3 },
  { a: [0.14, 0.56, 0.56], b: [0.5, 0.84, 0.8], group: 3 },
  { a: [0.08, 0.76, 0.49], b: [-0.3, 0.84, 0.86], group: 3 },
];

/** Branch radius in voxels: at least 1.5 so every cross-section stays >= 2 cubes thick. */
function coralRadius(size: Size3): number {
  return Math.max(1.5, 0.09 * Math.min(size.x, size.z));
}

/** Coral group (0..3) of the branch containing cell (x, y, z), or -1 when the cell is not on a branch. */
function coralGroup(x: number, y: number, z: number, size: Size3): number {
  const cx = size.x / 2;
  const cz = size.z / 2;
  const px = x + 0.5;
  const py = y + 0.5;
  const pz = z + 0.5;
  const rad = coralRadius(size);
  // Leave headroom so the rounded branch tips stay inside the grid.
  const hy = size.y - rad;
  let best = -1;
  let bestD = Infinity;
  for (const seg of CORAL_SEGMENTS) {
    const a = [cx + seg.a[0]! * (cx - rad), seg.a[1]! * hy, cz + seg.a[2]! * (cz - rad)];
    const b = [cx + seg.b[0]! * (cx - rad), seg.b[1]! * hy, cz + seg.b[2]! * (cz - rad)];
    const d = segmentDistance(px, py, pz, a, b);
    if (d <= rad && d < bestD) {
      bestD = d;
      best = seg.group;
    }
  }
  return best;
}

const JELLY_TENTACLES = 6;
const JELLY_BELL_BOTTOM = 0.52;

/** Tentacle index (0..5) containing cell (x, y, z), 6 for the central oral arms, -1 otherwise. */
function jellyTentacle(x: number, y: number, z: number, size: Size3): number {
  const cx = size.x / 2;
  const cz = size.z / 2;
  const ny = (y + 0.5) / size.y;
  if (ny > JELLY_BELL_BOTTOM + 0.06) return -1;
  const px = x + 0.5 - cx;
  const pz = z + 0.5 - cz;
  // Thick wavy tentacles: radius >= 1.8 voxels keeps every slice at least 2x2 and the sway connected.
  const rad = Math.max(1.8, 0.075 * Math.min(size.x, size.z));
  const ring = 0.62 * Math.min(cx, cz);
  for (let k = 0; k < JELLY_TENTACLES; k++) {
    // All tentacles sway in phase so neighbours keep their gap.
    const angle = (k * 2 * Math.PI) / JELLY_TENTACLES + 0.28 * Math.sin(ny * 9);
    // Tentacles splay slightly outward toward their tips.
    const reach = ring * (1 + 0.25 * (JELLY_BELL_BOTTOM - ny));
    if (Math.hypot(px - reach * Math.cos(angle), pz - reach * Math.sin(angle)) <= rad) return k;
  }
  // Central frilled oral arms hanging from the bell.
  if (ny >= 0.16 && Math.hypot(px, pz) <= Math.max(1.8, 0.1 * Math.min(size.x, size.z))) return JELLY_TENTACLES;
  return -1;
}

const NAUTILUS_GROWTH = 2.2; // radius factor per full turn
const NAUTILUS_TURNS = 2.25;
// Whorl half-width relative to its radius so neighbouring whorls just touch (classic involute shell).
const NAUTILUS_HALF = (NAUTILUS_GROWTH - 1) / (NAUTILUS_GROWTH + 1);
const NAUTILUS_B = Math.log(NAUTILUS_GROWTH) / (2 * Math.PI);
const NAUTILUS_THETA_MAX = NAUTILUS_TURNS * 2 * Math.PI;

/** Spiral frame for a grid size: origin, scale `a` (radius at theta 0) and core radius, all in voxels. */
interface NautilusFrame {
  ox: number;
  oy: number;
  a: number;
  coreR: number;
}
const nautilusFrames = new Map<string, NautilusFrame>();

function nautilusFrame(size: Size3): NautilusFrame {
  const key = `${size.x},${size.y},${size.z}`;
  const cached = nautilusFrames.get(key);
  if (cached) return cached;
  // Bounding box of the outer shell edge for a = 1, then scale and centre it into the x-y face.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i <= 256; i++) {
    const theta = NAUTILUS_THETA_MAX - (2 * Math.PI * i) / 256;
    const r = Math.exp(NAUTILUS_B * theta) * (1 + NAUTILUS_HALF);
    const phi = nautilusPhi(theta);
    minX = Math.min(minX, r * Math.cos(phi));
    maxX = Math.max(maxX, r * Math.cos(phi));
    minY = Math.min(minY, r * Math.sin(phi));
    maxY = Math.max(maxY, r * Math.sin(phi));
  }
  const a = Math.min((size.x - 0.6) / (maxX - minX), (size.y - 0.6) / (maxY - minY));
  const frame: NautilusFrame = {
    ox: size.x / 2 - (a * (minX + maxX)) / 2,
    oy: size.y / 2 - (a * (minY + maxY)) / 2,
    a,
    coreR: Math.max(2.2, a * Math.exp(NAUTILUS_B * 2 * Math.PI) * 0.9),
  };
  nautilusFrames.set(key, frame);
  return frame;
}

/** Polar angle of the spiral at parameter theta: the shell coils clockwise, aperture opening downward. */
function nautilusPhi(theta: number): number {
  return Math.PI * 0.75 - theta;
}

/**
 * Nautilus shell standing upright in the x-y plane: a logarithmic spiral of touching whorls that
 * inflate in z toward the aperture, so the sutures between whorls show as grooves. Returns the
 * spiral parameter 0..1 (0 = core, 1 = aperture) of the whorl containing the cell, or -1 outside.
 */
function nautilusWhorl(x: number, y: number, z: number, size: Size3): number {
  const { ox, oy, a, coreR } = nautilusFrame(size);
  const px = x + 0.5 - ox;
  const py = y + 0.5 - oy;
  const rho = Math.hypot(px, py);
  const zOff = Math.abs(z + 0.5 - size.z / 2);
  const halfZMax = Math.max(1.5, 0.3 * size.z);
  // Solid umbilical core so the innermost turns never thin out below 2 cubes.
  if (rho <= coreR) return zOff <= Math.max(1.5, 0.42 * halfZMax) ? 0 : -1;
  const phi = Math.atan2(py, px);
  let best = -1;
  for (let k = -1; k <= Math.ceil(NAUTILUS_TURNS) + 1; k++) {
    const theta = nautilusPhi(0) - phi + 2 * Math.PI * k;
    if (theta < 0 || theta > NAUTILUS_THETA_MAX) continue;
    const rk = a * Math.exp(NAUTILUS_B * theta);
    const half = NAUTILUS_HALF * rk;
    const d = (rho - rk) / half;
    if (Math.abs(d) > 1) continue;
    const t = theta / NAUTILUS_THETA_MAX;
    // Round tube profile in z: thick at the whorl centre, thin at the sutures.
    const halfZ = Math.max(1.5, halfZMax * (0.4 + 0.6 * t) * Math.sqrt(1 - 0.75 * d * d));
    if (zOff <= halfZ && t > best) best = t;
  }
  return best;
}

function inCoral(x: number, y: number, z: number, size: Size3): boolean {
  const ny = (y + 0.5) / size.y;
  const r = Math.hypot((x + 0.5) / (size.x / 2) - 1, (z + 0.5) / (size.z / 2) - 1);
  // Reef rock the coral grows from.
  if (ny < CORAL_BASE_TOP && r <= 0.62 - 0.6 * ny) return true;
  return coralGroup(x, y, z, size) >= 0;
}

function inJellyfish(x: number, y: number, z: number, size: Size3): boolean {
  const ny = (y + 0.5) / size.y;
  const nx = (x + 0.5) / (size.x / 2) - 1;
  const nz = (z + 0.5) / (size.z / 2) - 1;
  // Dome-shaped bell with a scalloped skirt.
  if (ny >= JELLY_BELL_BOTTOM) {
    const dy = (ny - JELLY_BELL_BOTTOM) / (1 - JELLY_BELL_BOTTOM);
    const scallop = 0.86 + 0.07 * Math.cos(8 * Math.atan2(nz, nx));
    if (Math.hypot(nx, nz) <= scallop * Math.sqrt(Math.max(0, 1 - dy * dy))) return true;
  }
  return jellyTentacle(x, y, z, size) >= 0;
}

function inNautilus(x: number, y: number, z: number, size: Size3): boolean {
  return nautilusWhorl(x, y, z, size) >= 0;
}

function inSpaceship(x: number, y: number, z: number, size: Size3): boolean {
  const ny = (y + 0.5) / size.y;
  const nx = (x + 0.5) / (size.x / 2) - 1;
  const nz = (z + 0.5) / (size.z / 2) - 1;
  const r = Math.hypot(nx, nz);
  // Cylindrical fuselage tapering to a rounded nose cone above t = 0.55.
  if (ny >= 0.12) {
    const t = (ny - 0.12) / 0.88;
    const rad = t <= 0.55 ? 0.5 : 0.5 * Math.sqrt(Math.max(0, 1 - ((t - 0.55) / 0.45) ** 2));
    if (r <= rad) return true;
  }
  // Engine nozzle at the base.
  if (ny < 0.16 && r <= 0.36) return true;
  // Four radial tail fins along +/-x and +/-z.
  if (ny < 0.42) {
    const reach = 1 - (0.5 * ny) / 0.42;
    const hwX = Math.max(0.13, 2.01 / size.x);
    const hwZ = Math.max(0.13, 2.01 / size.z);
    if ((Math.abs(nz) <= hwZ && Math.abs(nx) <= reach) || (Math.abs(nx) <= hwX && Math.abs(nz) <= reach)) return true;
  }
  return false;
}

function inSaturn(x: number, y: number, z: number, size: Size3): boolean {
  const ny = (y + 0.5) / size.y;
  const nx = (x + 0.5) / (size.x / 2) - 1;
  const nz = (z + 0.5) / (size.z / 2) - 1;
  const sy = 2 * ny - 1;
  if (Math.hypot(nx / 0.66, sy / 0.92, nz / 0.66) <= 1) return true;
  const r = Math.hypot(nx, nz);
  return r >= 0.6 && r <= 1 && Math.abs((sy * size.y) / 2 - 0.3 * ((nx * size.x) / 2)) <= 1.3;
}

function inSatellite(x: number, y: number, z: number, size: Size3): boolean {
  const ny = (y + 0.5) / size.y;
  const nx = (x + 0.5) / (size.x / 2) - 1;
  const nz = (z + 0.5) / (size.z / 2) - 1;
  const sy = 2 * ny - 1;
  const ax = Math.abs(nx);
  const ay = Math.abs(sy);
  const az = Math.abs(nz);
  // Central bus.
  if (ax <= 0.34 && ay <= 0.62 && az <= 0.5) return true;
  // Solar-wing arms.
  if (ax <= 0.5 && ay <= 0.12 && az <= 0.16) return true;
  // Twin solar panels along +/-x.
  if (ax >= 0.44 && ay <= 0.44 && az <= Math.max(0.16, 2.01 / size.z)) return true;
  const r = Math.hypot(nx, nz);
  // Antenna mast and top dish.
  if (sy > 0.55 && sy < 0.8 && r <= 0.16) return true;
  return sy >= 0.72 && r <= 0.42;
}

/**
 * Morphological opening with a 2x2x2 block: keeps a cell of `base` only if some fully occupied
 * 2x2x2 block contains it. Guarantees a minimum thickness of 2 cubes along every axis.
 */
function inThickShape(
  base: (x: number, y: number, z: number, size: Size3) => boolean,
  x: number,
  y: number,
  z: number,
  size: Size3,
): boolean {
  if (!base(x, y, z, size)) return false;
  for (let ox = x - 1; ox <= x; ox++) {
    if (ox < 0 || ox + 1 >= size.x) continue;
    for (let oy = y - 1; oy <= y; oy++) {
      if (oy < 0 || oy + 1 >= size.y) continue;
      for (let oz = z - 1; oz <= z; oz++) {
        if (oz < 0 || oz + 1 >= size.z) continue;
        let full = true;
        for (let i = 0; i < 8 && full; i++) {
          const bx = ox + (i & 1);
          const by = oy + ((i >> 1) & 1);
          const bz = oz + ((i >> 2) & 1);
          if ((bx !== x || by !== y || bz !== z) && !base(bx, by, bz, size)) full = false;
        }
        if (full) return true;
      }
    }
  }
  return false;
}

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
    case 'cube':
      return true;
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
      return dx ** 0.75 + dz ** 0.75 <= 1;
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
      const scale = y < shaftH ? 1 - 0.25 * (y / Math.max(1, shaftH)) : 0.75 * (1 - (y - shaftH + 0.5) / Math.max(1, sy - shaftH));
      const dx = Math.abs(x + 0.5 - cx) / (cx * scale);
      const dz = Math.abs(z + 0.5 - cz) / (cz * scale);
      return dx <= 1 && dz <= 1;
    }
    case 'd20': {
      // Regular icosahedron resting on a flat base (y=0) via its 10 pairs of opposite face normals.
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dy = Math.abs((y + 0.5) / sy - 0.44) / 0.56;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      return dx + dy + dz <= PHI && dy * INV_PHI + dz * PHI <= PHI && dx * INV_PHI + dy * PHI <= PHI && dz * INV_PHI + dx * PHI <= PHI;
    }
    case 'matryoshka': {
      const ny = (y + 0.5) / sy;
      const dx = (x + 0.5 - cx) / cx;
      const dz = (z + 0.5 - cz) / cz;
      const bodyT = (ny - 0.34) / 0.38;
      const headT = (ny - 0.78) / 0.22;
      const rBody = bodyT * bodyT < 1 ? 0.96 * Math.sqrt(1 - bodyT * bodyT) : 0;
      const rHead = headT * headT < 1 ? 0.64 * Math.sqrt(1 - headT * headT) : 0;
      const rBase = ny < 0.14 ? 0.72 : 0;
      const rNeck = ny >= 0.55 && ny <= 0.68 ? 0.44 : 0;
      const r = Math.max(rBody, rHead, rBase, rNeck);
      return r > 0 && dx * dx + dz * dz <= r * r;
    }
    case 'sphinx': {
      const ny = (y + 0.5) / sy;
      const nx = (x + 0.5 - cx) / cx;
      const nz = (z + 0.5 - cz) / cz;
      const ax = Math.abs(nx);
      // Plinth base
      if (ny < 0.22) return ax <= 0.86 && Math.abs(nz) <= 0.96;
      // Front paws extending towards +z
      if (ny < 0.36 && nz >= 0.2 && nz <= 0.94 && ax >= 0.24 && ax <= 0.78) return true;
      // Solid lion torso
      if (ny < 0.62 && nz >= -0.82 && nz <= 0.36) {
        const torsoW = ny < 0.48 ? 0.68 : 0.58;
        if (ax <= torsoW) return true;
      }
      // Nemes headdress & face rising above the front torso
      if (ny >= 0.5 && ny < 0.92 && nz >= -0.18 && nz <= 0.42) {
        const nemesW = 0.58 - 0.18 * ((ny - 0.5) / 0.42);
        if (ax <= nemesW) return true;
      }
      if (ny >= 0.56 && ny < 0.88 && nz > 0.42 && nz <= 0.54 && ax <= 0.3) return true;
      // Crown
      return ny >= 0.88 && nz >= -0.08 && nz <= 0.36 && ax <= 0.34;
    }
    case 'lighthouse': {
      const ny = (y + 0.5) / sy;
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      if (ny < 0.34) {
        const scale = 0.96 - 0.12 * (ny / 0.34);
        return dx <= scale && dz <= scale;
      }
      if (ny < 0.72) {
        const scale = 0.74 - 0.14 * ((ny - 0.34) / 0.38);
        return dx <= scale && dz <= scale && dx + dz <= scale * 1.42;
      }
      if (ny < 0.86) {
        const r = 0.48;
        return dx * dx + dz * dz <= r * r;
      }
      const r = 0.5 * (1 - (ny - 0.86) / 0.14);
      return r > 0 && dx * dx + dz * dz <= r * r;
    }
    case 'colosseum': {
      const ny = (y + 0.5) / sy;
      const dx = (x + 0.5 - cx) / cx;
      const dz = (z + 0.5 - cz) / (cz * 0.84);
      const rSq = dx * dx + dz * dz;
      const rOut = ny < 0.75 ? 1 : 0.94;
      if (rSq > rOut * rOut) return false;
      if (ny < 0.42) return true;
      const rIn = 0.46 + 0.14 * ((ny - 0.42) / 0.58);
      return rSq >= rIn * rIn;
    }
    case 'hourglass': {
      const ny = (y + 0.5) / sy;
      const t = Math.abs(ny - 0.5) * 2;
      const r = 0.46 + 0.52 * t * t;
      const dx = (x + 0.5 - cx) / cx;
      const dz = (z + 0.5 - cz) / cz;
      return dx * dx + dz * dz <= r * r;
    }
    case 'prism': {
      const ny = (y + 0.5) / sy;
      const scale = ny > 0.85 ? 1 - 0.25 * ((ny - 0.85) / 0.15) : 1;
      const dx = Math.abs(x + 0.5 - cx) / (cx * scale);
      const dz = Math.abs(z + 0.5 - cz) / (cz * scale);
      return dx <= 1 && dz <= 0.866 && dx * 0.866 + dz * 0.5 <= 0.866;
    }
    case 'crown': {
      const ny = (y + 0.5) / sy;
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      const inOct = dx <= 0.92 && dz <= 0.92 && dx + dz <= 1.32;
      if (!inOct) return false;
      if (ny < 0.6) return true;
      if (Math.max(dx, dz) < 0.54) return false;
      const t = (ny - 0.6) / 0.4;
      const angle = Math.atan2(z + 0.5 - cz, x + 0.5 - cx);
      const sector = Math.PI / 4;
      const distToPeak = Math.abs((((angle % sector) + sector) % sector) - sector / 2);
      const halfWidth = (sector / 2) * (1 - 0.68 * t);
      return distToPeak <= halfWidth;
    }
    case 'flower': {
      const ny = (y + 0.5) / sy;
      const nx = (x + 0.5 - cx) / cx;
      const nz = (z + 0.5 - cz) / cz;
      const r = Math.hypot(nx, nz);
      // Small meadow base.
      if (ny < 0.11 && r <= 0.48) return true;
      // Central stem.
      if (ny < 0.56 && r <= 0.2) return true;
      // Two upward-angled leaves along +/-x.
      if (ny >= 0.2 && ny <= 0.44 && Math.abs(nz) <= 0.18) {
        const ax = Math.abs(nx);
        const leafY = 0.24 + 0.16 * ((ax - 0.14) / 0.58);
        if (ax >= 0.14 && ax <= 0.72 && Math.abs(ny - leafY) <= 0.09) return true;
      }
      // Raised blossom center bud + 5 clearly separated radiating petals.
      if (ny >= 0.54 && ny <= 0.96) {
        const budDy = (ny - 0.78) / 0.19;
        if ((r * r) / (0.36 * 0.36) + budDy * budDy <= 1) return true;
        const angle = Math.atan2(nz, nx);
        const lobe = Math.max(0, Math.cos(5 * angle));
        const petalR = 0.28 + 0.7 * lobe ** 0.75;
        const petalY = 0.72 + 0.06 * r;
        if (r <= petalR && Math.abs(ny - petalY) <= 0.12) return true;
      }
      return false;
    }
    case 'cactus': {
      const ny = (y + 0.5) / sy;
      const nx = (x + 0.5 - cx) / cx;
      const nz = (z + 0.5 - cz) / cz;
      const r = Math.hypot(nx, nz);
      const az = Math.abs(nz);
      // Desert base mound.
      if (ny < 0.12 && r <= 0.72) return true;
      // Central saguaro trunk with rounded top.
      if (ny < 0.86 && r <= 0.3) return true;
      if (ny >= 0.86 && ny <= 0.98) {
        const dy = (ny - 0.86) / 0.12;
        if ((r * r) / (0.3 * 0.3) + dy * dy <= 1) return true;
      }
      // Left arm (lower elbow + vertical forearm).
      if (az <= 0.22) {
        if (ny >= 0.34 && ny <= 0.5 && nx >= -0.88 && nx <= -0.2) return true;
        if (ny >= 0.42 && ny <= 0.82 && nx >= -0.9 && nx <= -0.54) return true;
        // Right arm (higher elbow + vertical forearm).
        if (ny >= 0.48 && ny <= 0.64 && nx >= 0.2 && nx <= 0.88) return true;
        if (ny >= 0.56 && ny <= 0.92 && nx >= 0.54 && nx <= 0.9) return true;
      }
      return false;
    }
    case 'penguin': {
      const ny = (y + 0.5) / sy;
      const nx = (x + 0.5 - cx) / cx;
      const nz = (z + 0.5 - cz) / cz;
      const ax = Math.abs(nx);
      // Two webbed feet at the base.
      if (ny < 0.12 && ax >= 0.1 && ax <= 0.54 && nz >= -0.25 && nz <= 0.66) return true;
      // Plump oval torso.
      const torsoDy = (ny - 0.42) / 0.34;
      if ((nx / 0.66) ** 2 + torsoDy ** 2 + (nz / 0.58) ** 2 <= 1) return true;
      // Two side flippers angling outward.
      if (ny >= 0.22 && ny <= 0.6 && Math.abs(nz) <= 0.22) {
        const t = (ny - 0.22) / 0.38;
        const maxX = 0.88 - 0.22 * t;
        if (ax >= 0.46 && ax <= maxX) return true;
      }
      // Round head.
      const headDy = (ny - 0.79) / 0.2;
      if ((nx / 0.48) ** 2 + headDy ** 2 + (nz / 0.46) ** 2 <= 1) return true;
      // Pointed beak facing +z.
      if (ny >= 0.72 && ny <= 0.84 && nz >= 0.36 && nz <= 0.78) {
        const beakHalfW = 0.24 * (1 - (nz - 0.36) / 0.46);
        if (ax <= Math.max(0.06, beakHalfW)) return true;
      }
      return false;
    }
    case 'volcano': {
      const ny = (y + 0.5) / sy;
      const nx = (x + 0.5 - cx) / cx;
      const nz = (z + 0.5 - cz) / cz;
      const r = Math.hypot(nx, nz);
      const angle = Math.atan2(nz, nx);
      const ridge = 1 + 0.04 * Math.cos(7 * angle);
      // Steep volcanic cone tapering to a distinct summit rim.
      const outerR = (0.98 - 0.52 * ny ** 0.78) * ridge;
      if (r > outerR) return false;
      // Deep, wide open crater bowl at the summit (clearly visible at default elevation).
      if (ny > 0.48) {
        const craterR = 0.36 * ((ny - 0.48) / 0.52);
        // Bubbling lava dome at the crater floor.
        if (ny < 0.6 && r <= 0.16) return true;
        if (r < craterR) return false;
      }
      return true;
    }
    case 'atrium': {
      // Walled courtyard with bevelled outer corners, subtle corner battlements, and a deep
      // central court whose floor is hidden at default camera elevation (28°) and revealed on tilt.
      const ny = (y + 0.5) / sy;
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      if (dx > 1 || dz > 1 || dx + dz > 1.78) return false;
      if (ny < 0.32) return true;
      // Deep central courtyard open to the top.
      if (dx < 0.42 && dz < 0.42) return false;
      // Corner battlements on the top rim.
      if (ny >= 0.88) {
        return dx >= 0.58 || dz >= 0.58 ? ((x + z) & 1) === 0 || (dx >= 0.66 && dz >= 0.66) : true;
      }
      return true;
    }
    case 'chalice': {
      // Deep ceremonial goblet / caldera: solid pedestal base, waist, thick rim, and a deep
      // inner bowl whose bottom only becomes visible when tilting the camera above 45°.
      const ny = (y + 0.5) / sy;
      const dx = (x + 0.5 - cx) / cx;
      const dz = (z + 0.5 - cz) / cz;
      const rSq = dx * dx + dz * dz;
      const rOut = ny < 0.18 ? 0.9 : ny < 0.36 ? 0.78 + 0.14 * ((ny - 0.18) / 0.18) : 0.96;
      if (rSq > rOut * rOut) return false;
      if (ny < 0.34) return true;
      const rIn = 0.34 + 0.08 * ((ny - 0.34) / 0.66);
      return rSq >= rIn * rIn;
    }
    case 'pavilion': {
      // Arched pavilion with a solid lower parapet, four side arch openings in the upper
      // gallery, and an overhanging roof pierced by a central oculus looking down into the niche.
      const ny = (y + 0.5) / sy;
      const dx = Math.abs(x + 0.5 - cx) / cx;
      const dz = Math.abs(z + 0.5 - cz) / cz;
      if (dx > 0.96 || dz > 0.96) return false;
      // Solid base plinth.
      if (ny < 0.3) return true;
      // Lower parapet wall around the deep central court (blocks 28° side views into the court).
      if (ny < 0.58) return dx >= 0.44 || dz >= 0.44;
      // Upper arched gallery: four stout corner pillars with open side arches along X and Z.
      if (ny < 0.86) {
        const inPillar = dx >= 0.5 && dz >= 0.5;
        if (inPillar) return true;
        // Arch spandrels near the top of the gallery.
        const archT = (ny - 0.58) / 0.28;
        const archHalf = 0.5 * Math.sqrt(Math.max(0, 1 - archT * archT));
        const onWallX = dx >= 0.6 && dz >= archHalf;
        const onWallZ = dz >= 0.6 && dx >= archHalf;
        return onWallX || onWallZ;
      }
      // Overhanging peristyle roof framing a wide central oculus open to the sky.
      return dx >= 0.54 || dz >= 0.54;
    }
    case 'coral':
      return inThickShape(inCoral, x, y, z, size);
    case 'jellyfish':
      return inThickShape(inJellyfish, x, y, z, size);
    case 'nautilus':
      return inThickShape(inNautilus, x, y, z, size);
    case 'spaceship':
      return inThickShape(inSpaceship, x, y, z, size);
    case 'saturn':
      return inThickShape(inSaturn, x, y, z, size);
    case 'satellite':
      return inThickShape(inSatellite, x, y, z, size);
  }
}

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
        const nx = (x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        const nz = (z + 0.5 - cz) / rz;
        if (nx * nx + ny * ny + nz * nz <= 0.92) {
          const isEye = nx > 0.05 && nx < 0.42 && ny > 0.28 && ny < 0.62 && Math.abs(nz) < 0.45;
          const isMouth = nx > 0.05 && Math.abs(ny) < nx * 0.65;
          if (isEye && innerRest.length > 0) return innerRest[0]!;
          if (!isMouth) return palette[1]!;
        }
        if (innerRest.length === 0) return palette[1]!;
        const idx = Math.floor(x / cell) + Math.floor(y / cell) + Math.floor(z / cell);
        return innerRest[idx % innerRest.length]!;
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
    case 'motif': {
      // Semantic world-motif coloring: assigns colors to match the shape's recognizable parts
      // (flower: green stem/leaves + yellow center + colorful petals; volcano: dark rock + glowing
      // crater & lava streams; penguin: dark back/head + bright belly + orange beak/feet; cactus:
      // green trunk/arms + desert base + colorful tip blossoms). Uses all 6 palette colors on surface.
      const { y: sy } = size;
      return (x, y, z) => {
        const ny = (y + 0.5) / sy;
        const nx = (x + 0.5 - cx) / cx;
        const nz = (z + 0.5 - cz) / cz;
        const r = Math.hypot(nx, nz);
        const angle = Math.atan2(nz, nx);
        if (shape === 'flower') {
          if (ny < 0.54) return 3; // Frühlingsgrün stem, leaves & meadow base
          if (r <= 0.33) return 2; // Butterblume yellow center bud
          const petalIdx = Math.floor((((angle + Math.PI) / (2 * Math.PI)) * 5) % 5);
          const petalColors: readonly ColorId[] = [0, 5, 1, 4, 0];
          return petalColors[petalIdx]!;
        }
        if (shape === 'volcano') {
          const craterR = ny > 0.48 ? 0.36 * ((ny - 0.48) / 0.52) : 0;
          // Glowing crater interior, bubbling lava dome, and hottest rim edge.
          if ((ny >= 0.48 && r <= craterR + 0.08) || ny >= 0.88) return 2; // Glut yellow
          if (ny >= 0.82) return 1; // Lava orange summit rim
          // 4 glowing lava streams cascading down the flanks (yellow core -> orange -> red magma).
          const stream = Math.cos(4 * angle + 0.5 * ny);
          if (ny >= 0.16 && stream > 0.85) return 2; // Glut yellow core
          if (ny >= 0.12 && stream > 0.68) return 1; // Lava orange
          if (ny >= 0.08 && stream > 0.48) return 0; // Magma red border
          // Lower sulfur vents near the base.
          if (ny < 0.3 && Math.cos(3 * angle) > 0.1) return 3; // Schwefelgrün
          return Math.cos(7 * angle) >= 0 ? 5 : 4; // Dark basalt rock (Amethyst / Stichflamme)
        }
        if (shape === 'penguin') {
          if (ny < 0.12) return 1; // Bernstein webbed feet
          if (ny >= 0.72 && ny <= 0.84 && nz >= 0.36) return 1; // Bernstein beak
          if (ny >= 0.76 && ny <= 0.86 && Math.abs(nx) >= 0.26 && nz >= 0.14) return 0; // Polarrot rosy cheeks
          if (ny >= 0.22 && ny <= 0.6 && Math.abs(nx) >= 0.52) return 4; // Gletscherblau flippers
          if (ny >= 0.18 && ny <= 0.68 && nz >= 0.22 && Math.abs(nx) <= 0.42) {
            return ny >= 0.58 ? 3 : 2; // Polarlicht-Grün collar + Polarlicht-Gelb belly
          }
          return 5; // Polarnacht-Violett dark back & head
        }
        if (shape === 'cactus') {
          if (ny < 0.12 && r > 0.3) return ((x + z) & 1) === 0 ? 1 : 2; // Terrakotta + Safran desert sand rim
          if (ny >= 0.86) return 0; // Ziegel blossom on trunk tip
          if (ny >= 0.72 && nx <= -0.5) return 5; // Abendpflaume blossom on left arm tip
          if (ny >= 0.8 && nx >= 0.5) return 4; // Oase blossom on right arm tip
          return 3; // Kaktus green trunk & arms
        }
        if (shape === 'coral') {
          if (ny < CORAL_BASE_TOP && coralGroup(x, y, z, size) < 0) return ((x + z) & 1) === 0 ? 2 : 3; // sand + algae reef rock
          const group = coralGroup(x, y, z, size);
          const coralColors: readonly ColorId[] = [0, 1, 5, 4];
          return coralColors[Math.max(0, group)]!; // red trunk, orange / violet / blue limbs
        }
        if (shape === 'jellyfish') {
          const tentacle = jellyTentacle(x, y, z, size);
          if (ny < JELLY_BELL_BOTTOM && tentacle >= 0) {
            if (tentacle === JELLY_TENTACLES) return 0; // Rot oral arms
            return ([2, 1, 3] as const)[tentacle % 3]!; // yellow / orange / green tentacles
          }
          if (ny < JELLY_BELL_BOTTOM + 0.1) return 0; // Rot skirt rim
          return Math.floor(((angle + Math.PI) / (2 * Math.PI)) * 8) % 2 === 0 ? 5 : 4; // striped violet / blue bell
        }
        if (shape === 'nautilus') {
          const t = nautilusWhorl(x, y, z, size);
          if (t <= 0) return 0; // Rot umbilical core
          const frame = nautilusFrame(size);
          const spin = Math.atan2(y + 0.5 - frame.oy, x + 0.5 - frame.ox);
          const stripe = Math.floor(((spin + Math.PI) / (2 * Math.PI)) * 16) % 2;
          if (t >= 0.97) return 3; // green aperture lip
          if (t >= 0.6) return stripe === 0 ? 1 : 2; // orange tiger stripes on the yellow outer whorl
          return stripe === 0 ? 5 : 4; // violet / blue inner whorl
        }
        if (shape === 'spaceship') {
          if (ny < 0.16 && r <= 0.36) return 3; // green engine nozzle
          if (ny < 0.42 && (ny < 0.12 || r > 0.5)) return Math.abs(nx) >= Math.abs(nz) ? 1 : 5; // orange / violet fins
          const t = (ny - 0.12) / 0.88;
          if (t >= 0.62) return 0; // red nose cone
          return Math.floor(y / 2) % 2 === 0 ? 4 : 2; // blue / yellow striped fuselage
        }
        if (shape === 'saturn') {
          const sy = 2 * ny - 1;
          if (Math.hypot(nx / 0.66, sy / 0.92, nz / 0.66) > 1) return r < 0.8 ? 4 : 5; // blue / violet tilted ring
          if (sy >= 0.62) return 3; // green top polar cap
          return ([1, 2, 0] as const)[Math.floor(y / 2) % 3]!; // orange / yellow / red planet bands
        }
        if (shape === 'satellite') {
          const sy = 2 * ny - 1;
          if (sy >= 0.72) return 0; // red dish
          if (sy > 0.62) return 3; // green antenna mast
          if (Math.abs(nx) >= 0.44) return ((Math.floor(x / 2) + Math.floor(y / 2)) & 1) === 0 ? 4 : 5; // blue / violet solar panels
          if (Math.abs(nx) > 0.34) return 3; // green arms
          return Math.floor(y / 2) % 2 === 0 ? 2 : 1; // yellow / orange body
        }
        return palette[Math.floor((x + y + z) / 2) % n]!;
      };
    }
    case 'niche-shells': {
      // Dedicated niche puzzle pattern:
      // - palette[1]: exposed surface cubes inside niches/courts that are hidden at default
      //   camera tilt (28°) across all 32 angles, yet immediately visible when tilted (70°).
      // - palette[0]: outer surface visible at default tilt.
      // - palette[2..n-1]: buried interior shells (depth >= 1) so standard puzzle traps hold.
      const { depth } = computeSurfaceDepth(shape, size);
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
  if (spec.pattern === 'chomper-core') {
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
  let n = 0;
  for (let y = 0; y < spec.size.y; y++)
    for (let z = 0; z < spec.size.z; z++) for (let x = 0; x < spec.size.x; x++) if (inShape(spec.shape, x, y, z, spec.size)) n++;
  const placeholder: Voxel = { x: 0, y: 0, z: 0, color: 0 };
  const mechanics = spec.pattern === 'niche-shells' ? { ...spec.mechanics, tilt: true } : spec.mechanics;
  return {
    format: 1,
    id: spec.id,
    name: spec.name,
    size: { ...spec.size },
    voxels: Array.from({ length: n }, () => placeholder),
    seed: spec.seed,
    ...(spec.kind ? { kind: spec.kind } : {}),
    ...(mechanics ? { mechanics } : {}),
  };
}
