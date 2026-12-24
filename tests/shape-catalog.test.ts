import { describe, expect, it } from 'vitest';
import type { Level } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels/index';
import { getSpecialLevel, SPECIAL_LEVEL_SPECS } from '../src/levels/special';
import { worldForLevel } from '../src/levels/worlds';

/** Worlds already on the new catalog; the older ones follow one by one. */
const CATALOG_WORLDS = 4;
const SPECIALS = SPECIAL_LEVEL_SPECS.filter((s) => s.worldId <= CATALOG_WORLDS);
const SPECS = LEVEL_SPECS.filter((s) => worldForLevel(s.id).id <= CATALOG_WORLDS);

const ALL_LEVELS: readonly Level[] = [...SPECS.map((s) => getLevel(s.id)!), ...SPECIALS.map((s) => getSpecialLevel(s.slug).level)];

const GRID = 16;
/** Two shapes sharing at least this part of their combined volume count as the same shape. */
const MAX_OVERLAP = 0.85;

/** Occupancy scaled to a common size (longest side = GRID, centered, standing on the floor), in 4 quarter turns. */
function silhouettes(level: Level): Uint8Array[] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const filled = new Set<number>();
  for (const v of level.voxels) {
    [v.x, v.y, v.z].forEach((c, i) => {
      lo[i] = Math.min(lo[i]!, c);
      hi[i] = Math.max(hi[i]!, c + 1);
    });
    filled.add((v.y * 32 + v.z) * 32 + v.x);
  }
  const scale = Math.max(...hi.map((h, i) => h - lo[i]!)) / GRID;
  const turns = Array.from({ length: 4 }, () => new Uint8Array(GRID ** 3));
  for (let y = 0; y < GRID; y++) {
    for (let z = 0; z < GRID; z++) {
      for (let x = 0; x < GRID; x++) {
        const px = Math.floor((lo[0]! + hi[0]!) / 2 + (x + 0.5 - GRID / 2) * scale);
        const py = Math.floor(lo[1]! + (y + 0.5) * scale);
        const pz = Math.floor((lo[2]! + hi[2]!) / 2 + (z + 0.5 - GRID / 2) * scale);
        if (px < 0 || pz < 0 || px > 31 || pz > 31 || !filled.has((py * 32 + pz) * 32 + px)) continue;
        const r = GRID - 1;
        const cells = [
          [x, z],
          [r - z, x],
          [r - x, r - z],
          [z, r - x],
        ] as const;
        cells.forEach(([tx, tz], t) => {
          turns[t]![(y * GRID + tz) * GRID + tx] = 1;
        });
      }
    }
  }
  return turns;
}

function overlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let any = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i]! & b[i]!;
    any += a[i]! | b[i]!;
  }
  return both / any;
}

describe('shape catalog', () => {
  it('uses every shape and every name only once across all worlds and special levels', () => {
    const uses = new Map<string, number[]>();
    for (const s of [...SPECS, ...SPECIALS.map((x) => x.levelSpec)]) {
      for (const key of [`shape ${s.shape}`, `name ${s.name}`]) uses.set(key, [...(uses.get(key) ?? []), s.id]);
    }
    expect([...uses].filter(([, ids]) => ids.length > 1).map(([key, ids]) => `${key}: ${ids.join(', ')}`)).toEqual([]);
  });

  it('has no two levels that look alike after scaling to the same size', () => {
    const shapes = ALL_LEVELS.map(silhouettes);
    const alike: string[] = [];
    for (let i = 0; i < shapes.length; i++) {
      for (let k = i + 1; k < shapes.length; k++) {
        const best = Math.max(...shapes[k]!.map((turned) => overlap(shapes[i]![0]!, turned)));
        const [a, b] = [ALL_LEVELS[i]!, ALL_LEVELS[k]!];
        if (best >= MAX_OVERLAP) alike.push(`L${a.id} ${a.name} / L${b.id} ${b.name}: ${best.toFixed(2)}`);
      }
    }
    expect(alike).toEqual([]);
  }, 60000);
});
