import { describe, expect, it } from 'vitest';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { checkLevel } from '../src/levels/check';
import { generateLevel, type PatternKind } from '../src/levels/generator';
import { LEVEL_SPECS, LEVELS } from '../src/levels/index';
import { measureOcclusion } from '../src/levels/occlusion';

describe('measureOcclusion', () => {
  it('reports 0% occlusion for a single-layer flat 2x1x2 plate', () => {
    const voxels: Voxel[] = [
      { x: 0, y: 0, z: 0, color: 0 },
      { x: 1, y: 0, z: 0, color: 1 },
      { x: 0, y: 0, z: 1, color: 2 },
      { x: 1, y: 0, z: 1, color: 0 },
    ];
    const level: Level = {
      format: 1,
      id: 1,
      name: 'plate',
      size: { x: 2, y: 1, z: 2 },
      voxels,
      seed: 1,
      bufferPct: 0.15,
    };
    const m = measureOcclusion(level);
    expect(m.overall).toBe(0);
    expect(m.maxColor).toBe(0);
    expect(m.byColor).toEqual({ 0: 0, 1: 0, 2: 0 });
  });

  it('reports 100% occlusion for a core color wrapped inside a 5x5x5 cube', () => {
    const voxels: Voxel[] = [];
    for (let y = 0; y < 5; y++) {
      for (let z = 0; z < 5; z++) {
        for (let x = 0; x < 5; x++) {
          const isCore = x >= 1 && x <= 3 && z >= 1 && z <= 3 && y <= 3;
          const color: ColorId = isCore ? 2 : y === 4 ? 1 : 0;
          voxels.push({ x, y, z, color });
        }
      }
    }
    const level: Level = {
      format: 1,
      id: 1,
      name: 'wrapped',
      size: { x: 5, y: 5, z: 5 },
      voxels,
      seed: 1,
      bufferPct: 0.15,
    };
    const m = measureOcclusion(level);
    expect(m.byColor[2]).toBe(1);
    expect(m.maxColor).toBe(1);
    expect(m.overall).toBeGreaterThan(0.25);
  });
});

describe('layered generator patterns', () => {
  const layered: readonly PatternKind[] = ['shells', 'cap-shells', 'band-shells'];

  for (const pattern of layered) {
    it(`generates deterministic, valid, deeply occluded shapes for pattern "${pattern}"`, () => {
      const spec = {
        id: 10,
        name: `test-${pattern}`,
        shape: 'box' as const,
        pattern,
        size: { x: 12, y: 10, z: 12 },
        colors: 6,
        seed: 4242,
        bufferPct: 0.12,
      };
      const a = generateLevel(spec);
      const b = generateLevel(spec);
      expect(a).toEqual(b);
      expect(checkLevel(a)).toEqual({ ok: true, errors: [], unreachable: [] });
      expect(new Set(a.voxels.map((v) => v.color)).size).toBe(6);
      const occ = measureOcclusion(a);
      expect(occ.maxColor).toBeGreaterThanOrEqual(0.8);
    });
  }
});

describe('shipped LEVELS occlusion progression', () => {
  const metrics = LEVELS.map((level) => ({ level, occ: measureOcclusion(level) }));

  it('gives every puzzle level at least one color with >= 80% initial occlusion', () => {
    for (const { level, occ } of metrics) {
      if (LEVEL_SPECS[level.id - 1]?.kind === 'puzzle') {
        expect(occ.maxColor, `L${level.id} ${level.name}`).toBeGreaterThanOrEqual(0.8);
      }
    }
  });

  it('increases overall occlusion roughly across level tiers (mean 21-30 > mean 11-20 > mean 1-9)', () => {
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const avg1to9 = mean(metrics.slice(0, 9).map((m) => m.occ.overall));
    const avg11to20 = mean(metrics.slice(10, 20).map((m) => m.occ.overall));
    const avg21to30 = mean(metrics.slice(20, 30).map((m) => m.occ.overall));

    expect(avg11to20).toBeGreaterThan(avg1to9);
    expect(avg21to30).toBeGreaterThan(avg11to20);
  });
});
