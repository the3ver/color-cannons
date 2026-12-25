import type { Vec3 } from '../../core/types';
import { MAP_ELEVATION } from './camera';

/**
 * Geometry of a world map, pure data without Three.js. World space: x/z ground grid of 1x1 tiles, y up.
 * The camera looks along the grid diagonal, so ground positions are also given in screen-aligned
 * coordinates: `u` to the right, `v` away from the viewer (up on screen).
 */

/** Height of one terrain step. */
export const STEP_Y = 0.5;
/** Terrain step of the path and all places. */
export const PATH_STEP = 1;
export const PATH_Y = (PATH_STEP + 1) * STEP_Y;
/** The strip of terrain spans -MAP_HALF_WIDTH..MAP_HALF_WIDTH in u. */
export const MAP_HALF_WIDTH = 18;
/** Distance of neighbouring places in v. */
export const PLACE_SPACING = 3.6;
const FIRST_PLACE_V = 6;
/** Terrain beyond the first and last place, so padding under header and card never shows its end. */
const END_MARGIN = 16;
/** Largest |u| of a place: fits a 360 px wide phone with its button. */
export const PLACE_MAX_U = 5.2;
/** Smallest u distance between a special place and the regular place at the same height. */
const SPECIAL_GAP = 5;

/** Largest extent of the shape floating over the current place (tiles). */
export const FORM_SIZE = 2.7;
/** Gap between pad and floating shape (tiles). */
export const FORM_LIFT = 1.35;
/** How far the shape bobs up and down (tiles). */
export const FORM_BOB = 0.14;
/** How far the shape reaches up the screen from its place, as a distance in v. */
const FORM_REACH_V = (FORM_LIFT + FORM_SIZE + FORM_BOB) / Math.tan(MAP_ELEVATION) + FORM_SIZE / 2;

export interface MapPoint {
  readonly u: number;
  readonly v: number;
}

export interface MapPlace extends MapPoint {
  readonly levelId: number;
  /** Tile centre at the path's surface. */
  readonly pos: Vec3;
}

export interface MapSpecialPlace extends MapPlace {
  /** Place the side path starts from: the level that unlocks the special level. */
  readonly from: MapPlace;
}

export interface MapTile extends MapPoint {
  readonly x: number;
  readonly z: number;
  /** Terrain step 0..3; 0 is the low ground (water, lava, ...). */
  readonly step: number;
  readonly path: boolean;
  /** Distance to the nearest path point. */
  readonly pathDistance: number;
}

export interface MapLayout {
  readonly worldId: number;
  readonly places: readonly MapPlace[];
  readonly specials: readonly MapSpecialPlace[];
  readonly tiles: readonly MapTile[];
  /** v range the player can scroll over; ends above the shape floating over the last place. */
  readonly vMin: number;
  readonly vMax: number;
}

export interface SpecialAnchor {
  readonly levelId: number;
  readonly unlockAfterLevel: number;
}

export const toU = (x: number, z: number): number => (x - z) * Math.SQRT1_2;
export const toV = (x: number, z: number): number => -(x + z) * Math.SQRT1_2;

/** Deterministic noise value 0..1 for an integer lattice point. */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise 0..1. */
export function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = hash2(x0, y0, seed) * (1 - sx) + hash2(x0 + 1, y0, seed) * sx;
  const bottom = hash2(x0, y0 + 1, seed) * (1 - sx) + hash2(x0 + 1, y0 + 1, seed) * sx;
  return top * (1 - sy) + bottom * sy;
}

function placeAt(levelId: number, u: number, v: number): MapPlace {
  const x = Math.round((u - v) * Math.SQRT1_2);
  const z = Math.round((-u - v) * Math.SQRT1_2);
  return { levelId, u: toU(x, z), v: toV(x, z), pos: { x, y: PATH_Y, z } };
}

function catmullRom(p0: MapPoint, p1: MapPoint, p2: MapPoint, p3: MapPoint, t: number): MapPoint {
  const f = (a: number, b: number, c: number, d: number): number =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  return { u: f(p0.u, p1.u, p2.u, p3.u), v: f(p0.v, p1.v, p2.v, p3.v) };
}

const SAMPLES_PER_LEG = 10;

/** Points along a smooth curve through all given points. */
function sampleCurve(points: readonly MapPoint[]): MapPoint[] {
  const out: MapPoint[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    for (let k = 0; k < SAMPLES_PER_LEG; k++) out.push(catmullRom(points[i - 1] ?? p1, p1, p2, points[i + 2] ?? p2, k / SAMPLES_PER_LEG));
  }
  const last = points.at(-1);
  if (last) out.push(last);
  return out;
}

/** Side place level with the place after its anchor, on the other side of the map. */
function specialPlace(anchor: SpecialAnchor, places: readonly MapPlace[]): MapSpecialPlace {
  const i = places.findIndex((p) => p.levelId === anchor.unlockAfterLevel);
  const from = places[i];
  if (!from) throw new Error(`special level ${anchor.levelId}: level ${anchor.unlockAfterLevel} is not on this map`);
  const beside = places[i + 1] ?? from;
  const side = beside.u > 0 ? -1 : 1;
  const u = side * Math.min(PLACE_MAX_U, Math.max(3, SPECIAL_GAP + 1 - Math.abs(beside.u)));
  return { ...placeAt(anchor.levelId, u, beside.v), from };
}

function terrainStep(x: number, z: number, pathDistance: number, seed: number): number {
  if (pathDistance < 1.3) return PATH_STEP;
  const n = 0.65 * valueNoise(x / 6, z / 6, seed) + 0.35 * valueNoise(x / 2.7, z / 2.7, seed + 7);
  if (n < 0.36) return 0;
  const wanted = n > 0.7 ? 3 : n > 0.58 ? 2 : PATH_STEP;
  // Hills rise with the distance to the path, so none hides a place behind it.
  return Math.min(wanted, PATH_STEP + Math.floor((pathDistance - 1.3) / 1.4));
}

/** Map of one world: places of `levelIds` in order from the bottom to the top, special levels on side paths. */
export function createMapLayout(worldId: number, levelIds: readonly number[], anchors: readonly SpecialAnchor[]): MapLayout {
  const phase = worldId * 1.7;
  const places = levelIds.map((id, i) =>
    placeAt(id, 3.1 * Math.sin(i * 1.15 + phase) + 0.9 * Math.sin(i * 0.47 + phase * 2), FIRST_PLACE_V + i * PLACE_SPACING),
  );
  const specials = anchors.map((a) => specialPlace(a, places));
  const samples = [...sampleCurve(places), ...specials.flatMap((s) => sampleCurve([s.from, s]))];
  const vMin = FIRST_PLACE_V - 4;
  const vMax = (places.at(-1)?.v ?? FIRST_PLACE_V) + FORM_REACH_V;
  const from = vMin - END_MARGIN;
  const to = vMax + END_MARGIN;
  const reach = Math.ceil((Math.max(-from, to) + MAP_HALF_WIDTH) * Math.SQRT1_2) + 1;
  const tiles: MapTile[] = [];
  for (let x = -reach; x <= reach; x++) {
    for (let z = -reach; z <= reach; z++) {
      const u = toU(x, z);
      const v = toV(x, z);
      if (Math.abs(u) > MAP_HALF_WIDTH || v < from || v > to) continue;
      let d = Number.POSITIVE_INFINITY;
      for (const p of samples) d = Math.min(d, (p.u - u) ** 2 + (p.v - v) ** 2);
      const pathDistance = Math.sqrt(d);
      tiles.push({ x, z, u, v, step: terrainStep(x, z, pathDistance, worldId * 101), path: pathDistance < 0.62, pathDistance });
    }
  }
  return { worldId, places, specials, tiles, vMin, vMax };
}
