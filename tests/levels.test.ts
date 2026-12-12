import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { exposedColorMask } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import {
  LEVEL_COUNT,
  MAX_BUFFER_PCT,
  MAX_COLORS,
  MAX_SIZE,
  MIN_BUFFER_PCT,
  MIN_COLORS,
  type ColorId,
  type Level,
  type Voxel,
} from '../src/core/types';
import { checkLevel } from '../src/levels/check';
import { generateLevel, type PatternKind, type ShapeKind } from '../src/levels/generator';
import { getLevel, LEVEL_SPECS, LEVELS } from '../src/levels/index';

function distinctColors(level: Level): number {
  return new Set(level.voxels.map((v) => v.color)).size;
}

function hashLevel(level: Level): string {
  const payload = `${level.id}:${level.size.x}x${level.size.y}x${level.size.z}:${level.voxels
    .map((v) => `${v.x},${v.y},${v.z},${v.color}`)
    .join(';')}`;
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

describe('shipped LEVELS', () => {
  it(`contains exactly ${LEVEL_COUNT} valid levels with ids 1..${LEVEL_COUNT}`, () => {
    expect(LEVELS).toHaveLength(LEVEL_COUNT);
    expect(LEVELS.map((l) => l.id)).toEqual(Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1));
    for (const level of LEVELS) {
      expect(level.name.trim().length).toBeGreaterThan(0);
      expect(level.bufferPct).toBeGreaterThanOrEqual(MIN_BUFFER_PCT);
      expect(level.bufferPct).toBeLessThanOrEqual(MAX_BUFFER_PCT);
      expect(checkLevel(level), level.name).toEqual({ ok: true, errors: [], unreachable: [] });
    }
  }, 15000);

  it('has non-decreasing cube counts and color counts within difficulty bounds', () => {
    const first = LEVELS[0]!;
    const last = LEVELS[LEVELS.length - 1]!;

    expect(first.voxels.length).toBeLessThanOrEqual(100);
    expect(distinctColors(first)).toBe(3);

    expect(Math.max(last.size.x, last.size.y, last.size.z)).toBe(MAX_SIZE);
    expect(last.voxels.length).toBeGreaterThanOrEqual(6000);
    expect(last.voxels.length).toBeLessThanOrEqual(7000);
    expect(distinctColors(last)).toBeGreaterThanOrEqual(4);
    expect(distinctColors(last)).toBeLessThanOrEqual(MAX_COLORS);

    for (let i = 1; i < LEVELS.length; i++) {
      const prev = LEVELS[i - 1]!;
      const curr = LEVELS[i]!;
      expect(curr.voxels.length, `L${curr.id} cubes >= L${prev.id}`).toBeGreaterThanOrEqual(prev.voxels.length);
      expect(distinctColors(curr), `L${curr.id} colors >= L${prev.id}`).toBeGreaterThanOrEqual(distinctColors(prev));
    }
  });

  it('is deterministic and never calls Math.random', () => {
    const spy = vi.spyOn(Math, 'random');
    try {
      const regenerated = LEVEL_SPECS.map(generateLevel);
      expect(regenerated).toEqual(LEVELS);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  }, 15000);

  it('covers all shape types and color patterns', () => {
    const shapes = new Set<ShapeKind>(LEVEL_SPECS.map((s) => s.shape));
    const patterns = new Set<PatternKind>(LEVEL_SPECS.map((s) => s.pattern));
    expect(shapes).toEqual(
      new Set<ShapeKind>([
        'box',
        'sphere',
        'pyramid',
        'layers',
        'cross',
        'dome',
        'ziggurat',
        'diamond',
        'cone',
        'star',
        'octagon',
        'castle',
        'obelisk',
      ]),
    );
    expect(patterns).toEqual(
      new Set<PatternKind>(['stripes', 'checker', 'rings', 'sectors', 'shells', 'cap-shells', 'band-shells']),
    );
  });

  it('matches pinned voxel position+color hashes for all shipped levels', () => {
    const hashes = LEVELS.map((level) => `${level.id}:${hashLevel(level)}`);
    expect(hashes).toEqual([
      '1:71a161fcace6657d',
      '2:e6e95f5ca0add481',
      '3:5f27158a243b9871',
      '4:4297db837b595a29',
      '5:3d2c9e332fa4679c',
      '6:900b0d69b3f8b58c',
      '7:95bec2bc21eb4de1',
      '8:626529324fcc9e82',
      '9:9d061b6f71cf07af',
      '10:9c0ddf517381e975',
      '11:d4e44eea3a3d350c',
      '12:32a7e1ecd5ca5023',
      '13:659ebf6210b401df',
      '14:b2fd1325db42bcf9',
      '15:ee5ed0829d18da80',
      '16:c649cb236c1d16a6',
      '17:ad83c83f8236b74b',
      '18:1885ada4f93eb834',
      '19:f1442f1241b11a6a',
      '20:c86505b1948e7017',
      '21:82cfc6d2d136e597',
      '22:975896eff5fd84c7',
      '23:ce25c24092f5a984',
      '24:5cca21542d3ffa13',
      '25:6d96a6459099d76d',
      '26:20b6085e4330e927',
      '27:04eaffd304717a76',
      '28:13ce67c71901d49a',
      '29:5dd32c6a0cb25629',
      '30:7d6aed0c1ccfff27',
    ]);
  });

  it('caches lazy level lookups via getLevel and LEVELS', () => {
    const a = getLevel(1);
    const b = getLevel(1);
    expect(a).toBeDefined();
    expect(a).toBe(b);
    expect(LEVELS[0]).toBe(a);
    expect(getLevel(0)).toBeUndefined();
    expect(getLevel(LEVEL_COUNT + 1)).toBeUndefined();
  });

  it('keeps buried colors unexposed on puzzle levels and all colors exposed on fun levels', () => {
    for (const spec of LEVEL_SPECS) {
      const level = getLevel(spec.id)!;
      const grid = VoxelGrid.fromLevel(level);
      const exposed = exposedColorMask(grid);
      const colors = new Set(level.voxels.map((v) => v.color));
      const buried = [...colors].filter((c) => (exposed & (1 << c)) === 0);
      if (spec.kind === 'puzzle') {
        expect(buried.length, `L${level.id} ${level.name} (puzzle)`).toBeGreaterThanOrEqual(2);
      } else {
        expect(buried.length, `L${level.id} ${level.name} (fun)`).toBe(0);
      }
    }
  });
});

describe('checkLevel', () => {
  it('rejects a dome open only at the bottom (9x9x9, interior x,z in 1..7 and y<8 empty)', () => {
    const voxels: Voxel[] = [];
    for (let y = 0; y < 9; y++) {
      for (let z = 0; z < 9; z++) {
        for (let x = 0; x < 9; x++) {
          const insideHollow = x >= 1 && x <= 7 && z >= 1 && z <= 7 && y < 8;
          if (insideHollow) continue;
          voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
        }
      }
    }
    const dome: Level = {
      format: 1,
      id: 1,
      name: 'Kuppel',
      size: { x: 9, y: 9, z: 9 },
      voxels,
      seed: 1,
      bufferPct: 0.15,
    };

    const res = checkLevel(dome);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.unreachable.length).toBeGreaterThan(0);
    // Ceiling cube directly above hollow must be unreachable, outer corner must not be.
    expect(res.unreachable).toContainEqual({ x: 4, y: 8, z: 4, color: (16 % 3) as ColorId });
    expect(res.unreachable).not.toContainEqual({ x: 0, y: 0, z: 0, color: 0 });
  });

  it('rejects a closed hollow sphere', () => {
    const size = { x: 9, y: 9, z: 9 };
    const cx = 4.5;
    const voxels: Voxel[] = [];
    for (let y = 0; y < 9; y++) {
      for (let z = 0; z < 9; z++) {
        for (let x = 0; x < 9; x++) {
          const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cx, z + 0.5 - cx);
          // Shell between radius 2 and 4.5 leaves a closed hollow core.
          if (r <= 4.5 && r >= 2) {
            voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
          }
        }
      }
    }
    const hollowSphere: Level = {
      format: 1,
      id: 1,
      name: 'Hohlkugel',
      size,
      voxels,
      seed: 2,
      bufferPct: 0.15,
    };

    const res = checkLevel(hollowSphere);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('cavity'))).toBe(true);
    expect(res.unreachable.length).toBeGreaterThan(0);
  });

  it('accepts an arch that is open to the side air', () => {
    // 5x4x5 bridge: pillars at x=0 and x=4, roof at y=3, open along z (side air).
    const voxels: Voxel[] = [];
    for (let y = 0; y < 4; y++) {
      for (let z = 0; z < 5; z++) {
        for (let x = 0; x < 5; x++) {
          if (x === 0 || x === 4 || y === 3) {
            voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
          }
        }
      }
    }
    const arch: Level = {
      format: 1,
      id: 1,
      name: 'Bogen',
      size: { x: 5, y: 4, z: 5 },
      voxels,
      seed: 3,
      bufferPct: 0.15,
    };

    expect(checkLevel(arch)).toEqual({ ok: true, errors: [], unreachable: [] });
  });

  it('rejects format errors without throwing', () => {
    const invalid: Level = {
      format: 1,
      id: 0,
      name: 'Kaputt',
      size: { x: MAX_SIZE + 1, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 1 },
      ],
      seed: -1,
      bufferPct: 0.5,
    };

    const res = checkLevel(invalid);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(4);
    expect(res.unreachable).toEqual([]);
  });

  it('rejects fewer than MIN_COLORS', () => {
    const level: Level = {
      format: 1,
      id: 1,
      name: 'ZweiFarben',
      size: { x: 2, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 1 },
      ],
      seed: 1,
      bufferPct: 0.15,
    };
    const res = checkLevel(level);
    expect(res.ok).toBe(false);
    expect(res.errors.join('\n')).toMatch(new RegExp(`${MIN_COLORS}..${MAX_COLORS}`));
  });
});
