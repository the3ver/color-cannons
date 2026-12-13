import { describe, expect, it } from 'vitest';
import {
  attentiveAct,
  EVAL_SEEDS,
  evaluateLevel,
  FUN_MIN_WIN_RATE,
  PUZZLE_MIN_ATTENTIVE_WIN_RATE,
  PUZZLE_MIN_BLOCK_RATE,
} from '../src/core/eval';
import { BONUS_TICKS, createGame, step } from '../src/core/game';
import { getLevel, LEVEL_SPECS } from '../src/levels';

export const PUZZLE_TEST_TIMEOUT_MS = 120000;
const BONUS_EVAL_SEEDS = 5;

export interface PuzzleChunk {
  readonly id: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Single source of truth for the parallel puzzle test splits.
 * Every chunk must have a matching `tests/puzzles-<id>.test.ts` file calling
 * `definePuzzleChunkSuite('<id>')`, verified by `tests/puzzles-coverage.test.ts`.
 */
export const PUZZLE_CHUNKS: readonly PuzzleChunk[] = [
  { id: '1-10', start: 0, end: 10 },
  { id: '11-18', start: 10, end: 18 },
  { id: '19-24', start: 18, end: 24 },
  { id: '25-30', start: 24, end: 30 },
  { id: '31-35', start: 30, end: 35 },
  { id: '36-40', start: 35, end: 40 },
  { id: '41-45', start: 40, end: 45 },
  { id: '46-50', start: 45, end: 50 },
  { id: '51-55', start: 50, end: 55 },
  { id: '56-60', start: 55, end: 60 },
  { id: '61-65', start: 60, end: 65 },
  { id: '66-70', start: 65, end: 70 },
  { id: '71-75', start: 70, end: 75 },
  { id: '76-80', start: 75, end: 80 },
  { id: '81-85', start: 80, end: 85 },
  { id: '86-90', start: 85, end: 90 },
  { id: '91-95', start: 90, end: 95 },
  { id: '96-100', start: 95, end: 100 },
];

type ShippedSpec = (typeof LEVEL_SPECS)[number];

export function collectCoveredLevelIds(
  chunks: readonly PuzzleChunk[],
  specs: readonly ShippedSpec[],
): number[] {
  const ids: number[] = [];
  for (const chunk of chunks) {
    if (chunk.start < 0 || chunk.end > specs.length || chunk.start >= chunk.end) {
      throw new Error(
        `Invalid puzzle chunk "${chunk.id}": [${chunk.start}, ${chunk.end}) for ${specs.length} specs`,
      );
    }
    for (const spec of specs.slice(chunk.start, chunk.end)) {
      ids.push(spec.id);
    }
  }
  return ids;
}

export function definePuzzleChunkSuite(chunkId: string): void {
  const chunk = PUZZLE_CHUNKS.find((c) => c.id === chunkId);
  if (!chunk) {
    throw new Error(`Unknown puzzle chunk "${chunkId}"`);
  }
  const specs = LEVEL_SPECS.slice(chunk.start, chunk.end);
  definePuzzleLevelSuite(`shipped LEVELS puzzle/fun thresholds (levels ${chunk.id})`, specs);
}

export function definePuzzleLevelSuite(title: string, specs: readonly ShippedSpec[]): void {
  describe(title, () => {
    for (const spec of specs) {
      it(`L${spec.id} (${spec.name}) matches "${spec.kind}" thresholds over ${spec.kind === 'bonus' ? BONUS_EVAL_SEEDS : EVAL_SEEDS} seeds`, () => {
        const level = getLevel(spec.id)!;
        if (spec.kind === 'bonus') {
          let totalStars = 0;
          for (let i = 0; i < BONUS_EVAL_SEEDS; i++) {
            const s = createGame({ ...level, seed: level.seed + i * 1000 });
            for (let t = 0; t < BONUS_TICKS + 10 && s.status === 'playing'; t++) {
              attentiveAct(s);
              step(s);
              s.events.length = 0;
            }
            expect(s.status, `L${spec.id} bonus seed ${i}`).toBe('won');
            totalStars += s.stars;
          }
          expect(totalStars / BONUS_EVAL_SEEDS, `L${spec.id} bonus average stars`).toBeGreaterThanOrEqual(2);
          return;
        }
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
