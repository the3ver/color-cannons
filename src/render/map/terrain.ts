import { hash2, type MapLayout, type MapTile, STEP_Y } from './layout';
import type { Decoration, MapTheme } from './themes';

/**
 * Terrain and decorations of a map as one vertex soup. The camera never turns, so only the three faces it can
 * see are built (top, +x, +z), with the light baked into the vertex colours: one draw call without lights or shadow maps.
 */
export interface MapMesh {
  readonly positions: Float32Array;
  /** sRGB 0..1. */
  readonly colors: Float32Array;
  /** Glitter/glow strength per vertex (low ground). */
  readonly glow: Float32Array;
}

/** Baked light: the sun stands to the right of the map. */
const LIGHT = { top: 1, right: 0.84, left: 0.66 } as const;
const SHADOW = 0.8;
/** Decorations at least this tall throw a shadow on the tile beside them. */
const SHADOW_MIN_HEIGHT = 0.7;
const DECO_MIN_PATH_DISTANCE = 1.25;
const PAD_HEIGHT = 0.12;

export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly glow: number[] = [];

  private quad(corners: readonly number[], hex: number, light: number, glow: number): void {
    const r = (((hex >> 16) & 255) / 255) * light;
    const g = (((hex >> 8) & 255) / 255) * light;
    const b = ((hex & 255) / 255) * light;
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.positions.push(corners[i * 3]!, corners[i * 3 + 1]!, corners[i * 3 + 2]!);
      this.colors.push(r, g, b);
      this.glow.push(glow);
    }
  }

  top(x: number, y: number, z: number, w: number, d: number, hex: number, light = 1, glow = 0): void {
    const [x0, x1, z0, z1] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
    this.quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], hex, LIGHT.top * light, glow);
  }

  /** Face towards +x (right on screen). */
  right(x1: number, y0: number, y1: number, z: number, d: number, hex: number, light = 1): void {
    const [z0, z1] = [z - d / 2, z + d / 2];
    this.quad([x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1], hex, LIGHT.right * light, 0);
  }

  /** Face towards +z (left on screen). */
  left(x: number, y0: number, y1: number, z1: number, w: number, hex: number, light = 1): void {
    const [x0, x1] = [x - w / 2, x + w / 2];
    this.quad([x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], hex, LIGHT.left * light, 0);
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, hex: number): void {
    this.top(x, y + h, z, w, d, hex);
    this.right(x + w / 2, y, y + h, z, d, hex);
    this.left(x, y, y + h, z + d / 2, w, hex);
  }

  build(): MapMesh {
    return { positions: new Float32Array(this.positions), colors: new Float32Array(this.colors), glow: new Float32Array(this.glow) };
  }
}

const tileKey = (x: number, z: number): number => (x + 512) * 1024 + (z + 512);
/** Surface height of a terrain step. */
const surfaceY = (step: number): number => (step === 0 ? 0.7 * STEP_Y : (step + 1) * STEP_Y);

function pickDecoration(theme: MapTheme, roll: number): Decoration {
  const total = theme.decorations.reduce((sum, d) => sum + d.weight, 0);
  let left = roll * total;
  for (const d of theme.decorations) {
    left -= d.weight;
    if (left < 0) return d;
  }
  return theme.decorations.at(-1)!;
}

const decoHeight = (d: Decoration): number => Math.max(...d.boxes.map((b) => b[1] + b[4]));
const decoWidth = (d: Decoration): number => Math.max(...d.boxes.map((b) => Math.max(b[3], b[5])));

/** Decoration per tile key. Wide ones need free level ground around them. */
function placeDecorations(layout: MapLayout, theme: MapTheme, tiles: ReadonlyMap<number, MapTile>): Map<number, Decoration> {
  const out = new Map<number, Decoration>();
  const blocked = new Set<number>();
  const seed = layout.worldId * 977;
  const spots = [...layout.places, ...layout.specials];
  for (const t of layout.tiles) {
    const key = tileKey(t.x, t.z);
    if (t.step === 0 || t.pathDistance < DECO_MIN_PATH_DISTANCE || blocked.has(key)) continue;
    if (hash2(t.x, t.z, seed) >= theme.density) continue;
    const d = pickDecoration(theme, hash2(t.x, t.z, seed + 1));
    const height = decoHeight(d);
    // Nothing tall in front of a place.
    if (spots.some((p) => Math.abs(p.u - t.u) < 1.3 && p.v > t.v && p.v - t.v < height * 1.3 + 0.6)) continue;
    const around = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
    ].map(([dx, dz]) => tileKey(t.x + dx!, t.z + dz!));
    if (decoWidth(d) > 1.05) {
      if (t.pathDistance < 2.2 || around.some((k) => out.has(k) || tiles.get(k)?.step !== t.step)) continue;
      for (const k of around) blocked.add(k);
    }
    out.set(key, d);
  }
  return out;
}

export function buildTerrain(layout: MapLayout, theme: MapTheme): MapMesh {
  const mesh = new MeshBuilder();
  const tiles = new Map(layout.tiles.map((t) => [tileKey(t.x, t.z), t]));
  const decorations = placeDecorations(layout, theme, tiles);
  for (const t of layout.tiles) {
    const y = surfaceY(t.step);
    const tone = 0.97 + 0.06 * hash2(t.x, t.z, 5);
    // The sun comes from the right (+x, -z): higher ground or a tall decoration there shades this tile.
    const sunKey = tileKey(t.x + 1, t.z - 1);
    const sunDeco = decorations.get(sunKey);
    const shaded = (tiles.get(sunKey)?.step ?? 0) > t.step || (sunDeco !== undefined && decoHeight(sunDeco) >= SHADOW_MIN_HEIGHT);
    const surface = t.path
      ? theme.path
      : t.step === 0
        ? theme.low
        : t.step > 1
          ? theme.hill
          : theme.ground[hash2(t.x, t.z, 3) < 0.5 ? 0 : 1];
    mesh.top(t.x, y, t.z, 1, 1, surface, tone * (shaded ? SHADOW : 1), t.step === 0 ? theme.glow : 0);
    const right = surfaceY(tiles.get(tileKey(t.x + 1, t.z))?.step ?? 0);
    if (right < y) mesh.right(t.x + 0.5, right, y, t.z, 1, theme.soil, tone);
    const left = surfaceY(tiles.get(tileKey(t.x, t.z + 1))?.step ?? 0);
    if (left < y) mesh.left(t.x, left, y, t.z + 0.5, 1, theme.soil, tone);
    const d = decorations.get(tileKey(t.x, t.z));
    if (d) for (const [bx, by, bz, w, h, depth, hex] of d.boxes) mesh.box(t.x + bx, y + by, t.z + bz, w, h, depth, hex);
  }
  for (const p of [...layout.places, ...layout.specials]) mesh.box(p.pos.x, p.pos.y, p.pos.z, 1.5, PAD_HEIGHT, 1.5, theme.pad);
  return mesh.build();
}

/** Bank of voxel clouds around the origin, spread over the map's width; sits on the fog's edge. */
export function buildClouds(theme: MapTheme, seed: number, halfWidth: number): MapMesh {
  const mesh = new MeshBuilder();
  for (let i = 0; i < 16; i++) {
    const u = (((i + 0.5) / 16) * 2 - 1) * halfWidth + (hash2(i, 1, seed) - 0.5) * 1.5;
    const v = hash2(i, 2, seed) * 5;
    const x = (u - v) * Math.SQRT1_2;
    const z = (-u - v) * Math.SQRT1_2;
    const y = 2.2 + hash2(i, 3, seed) * 1.2;
    const s = 0.7 + hash2(i, 4, seed) * 0.5;
    mesh.box(x, y, z, 2.2 * s, 0.6 * s, 1.5 * s, theme.cloud);
    mesh.box(x + 0.3 * s, y + 0.6 * s, z - 0.1 * s, 1.2 * s, 0.45 * s, 0.9 * s, theme.cloud);
    mesh.box(x - 0.8 * s, y - 0.1 * s, z + 0.7 * s, 1.1 * s, 0.45 * s, 0.9 * s, theme.cloud);
  }
  return mesh.build();
}
