import { describe, expect, it } from 'vitest';
import { playLevel } from '../src/core/bot';
import { isRocket } from '../src/core/game';
import type { ColorId, Level } from '../src/core/types';
import { visibleColorMask } from '../src/core/visibility';
import { checkLevel } from '../src/levels/check';
import { generateLevel, type LevelSpec, type PatternKind, type ShapeKind } from '../src/levels/generator';

const FUZZ_TIMEOUT_MS = 60000;

function playAndCheckBuried(level: Level) {
  let buriedMask = -1;
  const premature: { color: ColorId; tick: number; row: number }[] = [];
  const result = playLevel(level, { allowDiscard: false }, undefined, (state) => {
    if (buriedMask < 0) {
      const visible = visibleColorMask(state.grid);
      buriedMask = 0;
      for (let c = 0; c < state.remaining.length; c++) {
        if (state.remaining[c]! > 0 && (visible & (1 << c)) === 0) buriedMask |= 1 << c;
      }
    }
    if (buriedMask === 0) return;
    for (let r = 0; r < state.rows.length; r++) {
      for (const item of state.rows[r]!) {
        if (!item || isRocket(item)) continue;
        const bit = 1 << item.color;
        if ((buriedMask & bit) === 0) continue;
        if ((visibleColorMask(state.grid, bit) & bit) !== 0) {
          buriedMask &= ~bit;
        } else {
          premature.push({ color: item.color, tick: state.tick, row: r });
          buriedMask &= ~bit;
        }
      }
    }
  });
  return { result, premature };
}

const REGRESSION_SPECS: readonly LevelSpec[] = [
  // Reviewer-found regression: obelisk / band-shells, 4 colors, ~12x16x12 (~1296 cubes), seeds 100+k.
  { id: 1001, name: 'reg-obelisk-100', shape: 'obelisk', pattern: 'band-shells', size: { x: 12, y: 16, z: 12 }, colors: 4, seed: 100, bufferPct: 0.14 },
  { id: 1002, name: 'reg-obelisk-101', shape: 'obelisk', pattern: 'band-shells', size: { x: 12, y: 16, z: 12 }, colors: 4, seed: 101, bufferPct: 0.14 },
  { id: 1003, name: 'reg-obelisk-102', shape: 'obelisk', pattern: 'band-shells', size: { x: 12, y: 16, z: 12 }, colors: 4, seed: 102, bufferPct: 0.12 },
];

const FUZZ_CASES: readonly { shape: ShapeKind; pattern: PatternKind; size: [number, number, number]; colors: number; seed: number; bufferPct: number }[] = [
  { shape: 'box', pattern: 'shells', size: [11, 9, 11], colors: 4, seed: 100, bufferPct: 0.12 },
  { shape: 'sphere', pattern: 'shells', size: [12, 12, 12], colors: 5, seed: 101, bufferPct: 0.12 },
  { shape: 'pyramid', pattern: 'cap-shells', size: [13, 10, 13], colors: 4, seed: 102, bufferPct: 0.12 },
  { shape: 'layers', pattern: 'band-shells', size: [12, 12, 12], colors: 5, seed: 103, bufferPct: 0.11 },
  { shape: 'cross', pattern: 'shells', size: [13, 10, 13], colors: 4, seed: 104, bufferPct: 0.12 },
  { shape: 'dome', pattern: 'cap-shells', size: [12, 11, 12], colors: 5, seed: 105, bufferPct: 0.11 },
  { shape: 'ziggurat', pattern: 'band-shells', size: [13, 11, 13], colors: 6, seed: 106, bufferPct: 0.11 },
  { shape: 'diamond', pattern: 'shells', size: [12, 12, 12], colors: 4, seed: 107, bufferPct: 0.12 },
  { shape: 'cone', pattern: 'cap-shells', size: [13, 12, 13], colors: 5, seed: 108, bufferPct: 0.11 },
  { shape: 'star', pattern: 'band-shells', size: [13, 10, 13], colors: 4, seed: 109, bufferPct: 0.12 },
  { shape: 'octagon', pattern: 'shells', size: [12, 10, 12], colors: 6, seed: 110, bufferPct: 0.10 },
  { shape: 'castle', pattern: 'cap-shells', size: [12, 11, 12], colors: 5, seed: 111, bufferPct: 0.11 },
  { shape: 'obelisk', pattern: 'band-shells', size: [12, 18, 12], colors: 4, seed: 112, bufferPct: 0.10 },
  { shape: 'box', pattern: 'band-shells', size: [10, 10, 10], colors: 6, seed: 113, bufferPct: 0.10 },
  { shape: 'dome', pattern: 'shells', size: [11, 10, 11], colors: 4, seed: 114, bufferPct: 0.12 },
  { shape: 'castle', pattern: 'band-shells', size: [12, 12, 12], colors: 6, seed: 115, bufferPct: 0.10 },
  { shape: 'obelisk', pattern: 'shells', size: [11, 15, 11], colors: 5, seed: 116, bufferPct: 0.11 },
  { shape: 'ziggurat', pattern: 'cap-shells', size: [12, 10, 12], colors: 4, seed: 117, bufferPct: 0.12 },
  { shape: 'octagon', pattern: 'band-shells', size: [11, 11, 11], colors: 5, seed: 118, bufferPct: 0.11 },
  { shape: 'sphere', pattern: 'cap-shells', size: [11, 11, 11], colors: 6, seed: 119, bufferPct: 0.10 },
];

describe('generator fuzz & regressions (no discard)', () => {
  for (const spec of REGRESSION_SPECS) {
    it(`regression: ${spec.name} (${spec.shape}/${spec.pattern}, ${spec.colors} colors, seed ${spec.seed})`, () => {
      const level = generateLevel(spec);
      expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
      const { result, premature } = playAndCheckBuried(level);
      expect(result).toMatchObject({ won: true, discards: 0, stars: 3 });
      expect(premature).toEqual([]);
    }, FUZZ_TIMEOUT_MS);
  }

  it('wins 20 diverse layered generator combinations without discarding or premature core cannons', () => {
    for (let i = 0; i < FUZZ_CASES.length; i++) {
      const f = FUZZ_CASES[i]!;
      const level = generateLevel({
        id: 2000 + i,
        name: `fuzz-${i}`,
        shape: f.shape,
        pattern: f.pattern,
        size: { x: f.size[0], y: f.size[1], z: f.size[2] },
        colors: f.colors,
        seed: f.seed,
        bufferPct: f.bufferPct,
      });
      expect(checkLevel(level), `${f.shape}/${f.pattern} seed=${f.seed}`).toMatchObject({ ok: true, errors: [] });
      const { result, premature } = playAndCheckBuried(level);
      expect(result, `${f.shape}/${f.pattern} seed=${f.seed} (${level.voxels.length} cubes)`).toMatchObject({
        won: true,
        discards: 0,
        stars: 3,
      });
      expect(premature, `${f.shape}/${f.pattern} seed=${f.seed}`).toEqual([]);
    }
  }, FUZZ_TIMEOUT_MS);
});
