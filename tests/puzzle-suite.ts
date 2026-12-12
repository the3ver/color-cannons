import { describe, expect, it } from 'vitest';
import {
  EVAL_SEEDS,
  evaluateLevel,
  FUN_MIN_WIN_RATE,
  PUZZLE_MIN_ATTENTIVE_WIN_RATE,
  PUZZLE_MIN_BLOCK_RATE,
} from '../src/core/eval';
import { getLevel, type LEVEL_SPECS } from '../src/levels';

export const PUZZLE_TEST_TIMEOUT_MS = 60000;

type ShippedSpec = (typeof LEVEL_SPECS)[number];

export function definePuzzleLevelSuite(title: string, specs: readonly ShippedSpec[]): void {
  describe(title, () => {
    for (const spec of specs) {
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
      }, PUZZLE_TEST_TIMEOUT_MS);
    }
  });
}
