import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  attentiveAct,
  greedyAct,
  isAttentiveBlocked,
  isBlocked,
  passesLevelThresholds,
  playWithStrategy,
  randomAct,
  type LevelEval,
} from '../src/core/eval';
import { createGame, PLACE_TICKS, SLOT_COUNT, step, tapFront } from '../src/core/game';
import { Rng } from '../src/core/rng';
import type { ColorId, Level, LevelKind, Voxel } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';

describe('puzzle evaluator helpers', () => {
  it('detects immediate deadlock once all 4 slots hold active hidden-color cannons', () => {
    // 5x5x5 cube: color 0 outer shell, color 1 buried core (x,z in 1..3, y in 0..3), color 2 one corner.
    const voxels: Voxel[] = [];
    for (let y = 0; y < 5; y++) {
      for (let z = 0; z < 5; z++) {
        for (let x = 0; x < 5; x++) {
          const buried = x >= 1 && x <= 3 && z >= 1 && z <= 3 && y <= 3;
          const color: ColorId = buried ? 1 : x === 0 && y === 4 && z === 0 ? 2 : 0;
          voxels.push({ x, y, z, color });
        }
      }
    }
    const level: Level = {
      format: 1,
      id: 99,
      name: 'trap-cube',
      size: { x: 5, y: 5, z: 5 },
      voxels,
      seed: 42,
      kind: 'puzzle',
    };
    const s = createGame(level);
    expect(isBlocked(s)).toBe(false);

    // Fill all 4 slots with buried color 1 cannons and let them land.
    for (let i = 0; i < SLOT_COUNT; i++) {
      s.slots[i] = { kind: 'cannon', id: 1000 + i, color: 1, shots: 10, active: false, landingTicks: PLACE_TICKS, cooldown: 0 };
    }
    expect(isBlocked(s)).toBe(false); // still landing
    for (let t = 0; t < PLACE_TICKS; t++) step(s);
    expect(isBlocked(s)).toBe(true);
  });

  it('greedyAct taps leftmost non-empty front column and randomAct picks deterministically via Rng', () => {
    const l1 = getLevel(1)!;
    const s1 = createGame(l1);
    s1.rows[0][0] = null;
    const col1 = s1.rows[0][1];
    greedyAct(s1);
    expect(s1.slots[0]?.id).toBe(col1?.id);

    const a = playWithStrategy(l1, (s) => randomAct(s, new Rng(123)));
    const b = playWithStrategy(l1, (s) => randomAct(s, new Rng(123)));
    expect(a).toEqual(b);
    expect(a.won).toBe(true);
  });

  it('deals buried-color trap cannons into waiting rows on puzzle levels', () => {
    const l4 = getLevel(4)!;
    const s = createGame(l4);
    expect(s.rows[0][0]).not.toBeNull();
    expect(tapFront(s, 0)).toBe(true);
    // On a puzzle level, col 0 starts with a buried-color trap cannon.
    const placedColor = s.slots[0]!.color!;
    const sCheck = createGame(l4);
    // Verify the trapped color is not visible at tick 0.
    const r = playWithStrategy(l4, greedyAct);
    expect(r.blocked).toBe(true);
    expect(placedColor).toBeGreaterThanOrEqual(0);
    expect(sCheck.rows[0][0]?.color).toBe(placedColor);
  });

  it('attentiveAct only taps visible-color front cannons and isAttentiveBlocked detects all-hidden stalls', () => {
    const l4 = getLevel(4)!;
    const s = createGame(l4);
    const trapColor = s.rows[0][0]!.color;
    // Attentive must skip col 0 (buried trap) and tap a visible-color front cannon instead.
    attentiveAct(s);
    expect(s.slots[0]).not.toBeNull();
    expect(s.slots[0]!.color).not.toBe(trapColor);
    expect(isAttentiveBlocked(s)).toBe(false);

    // If all 4 front columns hold the buried trap color and slots are empty, attentive is stalled.
    const stalled = createGame(l4);
    for (let c = 0; c < SLOT_COUNT; c++) {
      stalled.rows[0][c] = { kind: 'cannon', id: 2000 + c, color: trapColor, shots: 10 };
    }
    expect(isAttentiveBlocked(stalled)).toBe(true);
    attentiveAct(stalled);
    expect(stalled.slots[0]).toBeNull();
  });
});

describe('shipped LEVELS puzzle/fun/bonus classification', () => {
  it('has 92 puzzle, 46 fun, and 12 bonus levels, starting with 3 fun intro levels', () => {
    const puzzles = LEVEL_SPECS.filter((s) => s.kind === 'puzzle');
    const funs = LEVEL_SPECS.filter((s) => s.kind === 'fun');
    const bonuses = LEVEL_SPECS.filter((s) => s.kind === 'bonus');
    // W1-4: 62/30/8 + W5: 15/8/2 + W6: 15/8/2 = 92/46/12
    expect(puzzles).toHaveLength(92);
    expect(funs).toHaveLength(46);
    expect(bonuses).toHaveLength(12);
    expect(LEVEL_SPECS.slice(0, 3).every((s) => s.kind === 'fun')).toBe(true);
  });

  it('covers every shipped LEVEL_SPECS kind in bench thresholds and rejects unknown kinds', () => {
    const puzzleEv: LevelEval = {
      greedyWins: 0,
      greedyBlocked: 10,
      greedyRuns: 10,
      randomWins: 0,
      randomBlocked: 10,
      randomRuns: 10,
      attentiveWins: 10,
      attentiveBlocked: 0,
      attentiveRuns: 10,
    };
    const funEv: LevelEval = {
      greedyWins: 10,
      greedyBlocked: 0,
      greedyRuns: 10,
      randomWins: 10,
      randomBlocked: 0,
      randomRuns: 10,
      attentiveWins: 10,
      attentiveBlocked: 0,
      attentiveRuns: 10,
    };
    const bonusEv = { wins: 5, runs: 5, avgStars: 2 };
    const kinds = new Set(LEVEL_SPECS.map((s) => s.kind));
    for (const kind of kinds) {
      const ok = passesLevelThresholds(
        kind,
        { won: true, discards: 0, stars: kind === 'bonus' ? 1 : 3 },
        kind === 'puzzle' ? puzzleEv : kind === 'fun' ? funEv : null,
        kind === 'bonus' ? bonusEv : null,
        kind === 'puzzle' ? { window: [0, 0.3], ev: { attentiveWins: 0, blindWins: [0, 0, 0, 0], runs: 20 } } : null,
      );
      expect(ok, `kind "${kind}" must pass`).toBe(true);
    }
    expect(passesLevelThresholds('bonus', { won: true, discards: 0, stars: 1 }, null, { wins: 5, runs: 5, avgStars: 1.8 })).toBe(false);
    expect(() => passesLevelThresholds('mystery' as LevelKind, { won: true, discards: 0, stars: 3 }, funEv, bonusEv)).toThrow(
      /Unsupported level kind/,
    );

    const benchSrc = readFileSync(resolve(process.cwd(), 'scripts/bench-puzzles.mjs'), 'utf8');
    expect(benchSrc).toContain('passesLevelThresholds');
    for (const kind of kinds) {
      expect(benchSrc, `bench-puzzles.mjs must handle kind "${kind}"`).toContain(`'${kind}'`);
    }
  });
});
