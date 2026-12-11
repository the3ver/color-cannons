import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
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
import { LEVEL_SPECS, LEVELS } from '../src/levels/index';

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
  });

  it('has non-decreasing cube counts and color counts within difficulty bounds', () => {
    const first = LEVELS[0]!;
    const last = LEVELS[LEVELS.length - 1]!;

    expect(first.voxels.length).toBeLessThanOrEqual(100);
    expect(distinctColors(first)).toBe(3);

    expect(Math.max(last.size.x, last.size.y, last.size.z)).toBe(MAX_SIZE);
    expect(last.voxels.length).toBeLessThanOrEqual(4200);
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
  });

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
    expect(patterns).toEqual(new Set<PatternKind>(['stripes', 'checker', 'rings', 'sectors']));
  });

  it('matches pinned voxel position+color hashes for all shipped levels', () => {
    const hashes = LEVELS.map((level) => `${level.id}:${hashLevel(level)}`);
    expect(hashes).toEqual([
      '1:42aedb60dc7e7a84',
      '2:e6e95f5ca0add481',
      '3:5f27158a243b9871',
      '4:cec7f31c9685daff',
      '5:398f0e224025d40e',
      '6:900b0d69b3f8b58c',
      '7:c8698febce46c6f5',
      '8:8fcc47c3cb6f7e38',
      '9:c145c9ec45bb194d',
      '10:9719fe104a6145e6',
      '11:c34d03fc2bc4cba2',
      '12:e3e96971b1ddd2a3',
      '13:0a79e6fc73932faa',
      '14:ca5e485722085f41',
      '15:d8dc3b4067fab8e8',
      '16:3678ccd6d0e30e77',
      '17:a4571b8b6262f88f',
      '18:5198135167fd2444',
      '19:5d23733130141873',
      '20:f93101466eccd4f8',
    ]);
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
