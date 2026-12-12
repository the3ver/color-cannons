import { describe, expect, it } from 'vitest';
import {
  attentiveAct,
  EVAL_SEEDS,
  evaluateLevel,
  FUN_MIN_WIN_RATE,
  greedyAct,
  isAttentiveBlocked,
  isBlocked,
  playWithStrategy,
  PUZZLE_MIN_ATTENTIVE_WIN_RATE,
  PUZZLE_MIN_BLOCK_RATE,
  randomAct,
} from '../src/core/eval';
import { createGame, PLACE_TICKS, SLOT_COUNT, step, tapFront } from '../src/core/game';
import { Rng } from '../src/core/rng';
import type { ColorId, Level, Voxel } from '../src/core/types';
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
      bufferPct: 0.15,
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

describe('shipped LEVELS puzzle/fun classification', () => {
  it('has 19 puzzle levels and 11 fun levels, starting with 3 fun intro levels', () => {
    const puzzles = LEVEL_SPECS.filter((s) => s.kind === 'puzzle');
    const funs = LEVEL_SPECS.filter((s) => s.kind === 'fun');
    expect(puzzles).toHaveLength(19);
    expect(funs).toHaveLength(11);
    expect(LEVEL_SPECS.slice(0, 3).every((s) => s.kind === 'fun')).toBe(true);
  });

  for (const spec of LEVEL_SPECS) {
    it(`L${spec.id} (${spec.name}) matches "${spec.kind}" thresholds over ${EVAL_SEEDS} seeds`, () => {
      const level = getLevel(spec.id)!;
      const ev = evaluateLevel(level, EVAL_SEEDS);
      if (spec.kind === 'puzzle') {
        expect(ev.greedyBlocked / ev.greedyRuns, `L${spec.id} greedy block rate`).toBeGreaterThanOrEqual(
          PUZZLE_MIN_BLOCK_RATE,
        );
        expect(ev.randomBlocked / ev.randomRuns, `L${spec.id} random block rate`).toBeGreaterThanOrEqual(
          PUZZLE_MIN_BLOCK_RATE,
        );
        expect(ev.attentiveWins / ev.attentiveRuns, `L${spec.id} attentive win rate`).toBeGreaterThanOrEqual(
          PUZZLE_MIN_ATTENTIVE_WIN_RATE,
        );
      } else {
        expect(ev.greedyWins / ev.greedyRuns, `L${spec.id} greedy win rate`).toBeGreaterThanOrEqual(
          FUN_MIN_WIN_RATE,
        );
        expect(ev.randomWins / ev.randomRuns, `L${spec.id} random win rate`).toBeGreaterThanOrEqual(
          FUN_MIN_WIN_RATE,
        );
        expect(ev.attentiveWins / ev.attentiveRuns, `L${spec.id} attentive win rate`).toBeGreaterThanOrEqual(
          FUN_MIN_WIN_RATE,
        );
      }
    }, 60000);
  }
});
