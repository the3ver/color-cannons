import { describe, expect, it } from 'vitest';
import {
  BONUS_EVAL_SEEDS,
  BONUS_MIN_AVG_STARS,
  EVAL_SEEDS,
  evaluateBonusLevel,
  evaluateLevel,
  evaluatePlanning,
  passesPlanning,
  FUN_MIN_WIN_RATE,
  PUZZLE_MIN_ATTENTIVE_WIN_RATE,
  PUZZLE_MIN_BLOCK_RATE,
} from '../src/core/eval';
import { solveLevel } from '../src/core/solver';
import { LEVEL_COUNT } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';

export const PUZZLE_TEST_TIMEOUT_MS = 120000;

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
  ...Array.from({ length: Math.ceil((LEVEL_COUNT - 30) / 5) }, (_, i) => {
    const start = 30 + i * 5;
    const end = Math.min(start + 5, LEVEL_COUNT);
    return { id: `${start + 1}-${end}`, start, end };
  }),
];

type ShippedSpec = (typeof LEVEL_SPECS)[number];

export function collectCoveredLevelIds(chunks: readonly PuzzleChunk[], specs: readonly ShippedSpec[]): number[] {
  const ids: number[] = [];
  for (const chunk of chunks) {
    if (chunk.start < 0 || chunk.end > specs.length || chunk.start >= chunk.end) {
      throw new Error(`Invalid puzzle chunk "${chunk.id}": [${chunk.start}, ${chunk.end}) for ${specs.length} specs`);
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
      it(
        `L${spec.id} (${spec.name}) matches "${spec.kind}" thresholds over ${spec.kind === 'bonus' ? BONUS_EVAL_SEEDS : EVAL_SEEDS} seeds`,
        () => {
          const level = getLevel(spec.id)!;
          if (spec.kind === 'bonus') {
            const ev = evaluateBonusLevel(level, BONUS_EVAL_SEEDS);
            expect(ev.wins, `L${spec.id} bonus wins`).toBe(ev.runs);
            expect(ev.avgStars, `L${spec.id} bonus average stars`).toBeGreaterThanOrEqual(BONUS_MIN_AVG_STARS);
            return;
          }
          const ev = evaluateLevel(level, EVAL_SEEDS);
          if (spec.kind === 'puzzle') {
            expect(solveLevel(level).won, `L${spec.id} winnable without discards and items`).toBe(true);
            expect(ev.greedyBlocked / ev.greedyRuns, `L${spec.id} greedy block rate`).toBeGreaterThanOrEqual(PUZZLE_MIN_BLOCK_RATE);
            expect(ev.randomBlocked / ev.randomRuns, `L${spec.id} random block rate`).toBeGreaterThanOrEqual(PUZZLE_MIN_BLOCK_RATE);
            if (level.planningDeck) {
              // Planning decks have their own limits, measured on the deck every player gets.
              const planning = evaluatePlanning(level);
              const gentle = level.planningDeck.gentle === true;
              expect(passesPlanning(gentle, planning), `L${spec.id} planning limits: ${JSON.stringify(planning)}`).toBe(true);
            } else {
              expect(ev.attentiveWins / ev.attentiveRuns, `L${spec.id} attentive win rate`).toBeGreaterThanOrEqual(
                PUZZLE_MIN_ATTENTIVE_WIN_RATE,
              );
            }
          } else {
            expect(ev.greedyWins / ev.greedyRuns, `L${spec.id} greedy win rate`).toBeGreaterThanOrEqual(FUN_MIN_WIN_RATE);
            expect(ev.randomWins / ev.randomRuns, `L${spec.id} random win rate`).toBeGreaterThanOrEqual(FUN_MIN_WIN_RATE);
            expect(ev.attentiveWins / ev.attentiveRuns, `L${spec.id} attentive win rate`).toBeGreaterThanOrEqual(FUN_MIN_WIN_RATE);
          }
        },
        PUZZLE_TEST_TIMEOUT_MS,
      );
    }
  });
}
