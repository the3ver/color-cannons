import { createGame, firstFreeSlot, SLOT_COUNT, step, tapFront, TICK_HZ, type GameState } from './game';
import { Rng } from './rng';
import type { Level } from './types';
import { visibleColorMask } from './visibility';

/** Ticks between strategy decisions (matches human/bot tap cadence). */
const THINK_TICKS = 6;
/** Number of seeds evaluated per strategy (deck seeds for greedy, player seeds for random). */
export const EVAL_SEEDS = 10;
/** Minimum blockade rate (0..1) on both greedy and random for a puzzle level. */
export const PUZZLE_MIN_BLOCK_RATE = 0.7;
/** Minimum win rate (0..1) on both greedy and random for a fun level. */
export const FUN_MIN_WIN_RATE = 0.9;

/**
 * True when a non-discarding run is permanently deadlocked: all slots hold active cannons,
 * no projectiles are in flight, and none of the slot colors have a visible cube from any
 * of the 32 camera angles.
 */
export function isBlocked(state: GameState): boolean {
  if (state.status !== 'playing' || state.projectiles.length > 0) return false;
  let mask = 0;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const s = state.slots[i];
    if (!s || !s.active || s.landingTicks > 0) return false;
    if (s.color === null) return false; // Joker hits any color
    mask |= 1 << s.color;
  }
  return visibleColorMask(state.grid, mask) === 0;
}

/** Greedy strategy: whenever a slot is free, tap the leftmost non-empty front column. */
export function greedyAct(state: GameState): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;
  if (firstFreeSlot(state) < 0) return;
  for (let c = 0; c < SLOT_COUNT; c++) {
    if (state.rows[0][c] !== null) {
      tapFront(state, c);
      return;
    }
  }
}

/** Random strategy: whenever a slot is free, tap a uniformly random non-empty front column. */
export function randomAct(state: GameState, rng: Rng): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;
  if (firstFreeSlot(state) < 0) return;
  const cols: number[] = [];
  for (let c = 0; c < SLOT_COUNT; c++) {
    if (state.rows[0][c] !== null) cols.push(c);
  }
  if (cols.length > 0) {
    tapFront(state, cols[rng.int(0, cols.length - 1)]!);
  }
}

export interface StrategyResult {
  won: boolean;
  blocked: boolean;
  ticks: number;
}

/** Runs `act` without discarding until win, immediate blockade detection, or `maxTicks`. */
export function playWithStrategy(
  level: Level,
  act: (state: GameState) => void,
  maxTicks = 60 * 60 * TICK_HZ,
): StrategyResult {
  const state = createGame(level);
  let wasReadyFull = false;
  let lastCheckedCount = -1;
  while (state.status === 'playing' && state.tick < maxTicks) {
    act(state);
    step(state);
    state.events.length = 0;

    let readyFull = state.projectiles.length === 0;
    if (readyFull) {
      for (let i = 0; i < SLOT_COUNT; i++) {
        const s = state.slots[i];
        if (!s || !s.active || s.landingTicks > 0) {
          readyFull = false;
          break;
        }
      }
    }
    if (readyFull && (!wasReadyFull || (state.tick % TICK_HZ === 0 && state.grid.count !== lastCheckedCount))) {
      lastCheckedCount = state.grid.count;
      if (isBlocked(state)) {
        return { won: false, blocked: true, ticks: state.tick };
      }
    }
    wasReadyFull = readyFull;
  }
  return { won: state.status === 'won', blocked: false, ticks: state.tick };
}

export interface LevelEval {
  greedyWins: number;
  greedyBlocked: number;
  greedyRuns: number;
  randomWins: number;
  randomBlocked: number;
  randomRuns: number;
}

/**
 * Evaluates a level against greedy (over `seeds` consecutive deck seeds) and random
 * (over `seeds` player seeds on the shipped `level.seed`), without discarding or items.
 */
export function evaluateLevel(level: Level, seeds = EVAL_SEEDS): LevelEval {
  let greedyWins = 0;
  let greedyBlocked = 0;
  for (let k = 0; k < seeds; k++) {
    const res = playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, greedyAct);
    if (res.won) greedyWins++;
    if (res.blocked) greedyBlocked++;
  }

  let randomWins = 0;
  let randomBlocked = 0;
  for (let k = 0; k < seeds; k++) {
    const rng = new Rng(((level.seed ^ 0x9e3779b9) + k) >>> 0);
    const res = playWithStrategy(level, (s) => randomAct(s, rng));
    if (res.won) randomWins++;
    if (res.blocked) randomBlocked++;
  }

  return {
    greedyWins,
    greedyBlocked,
    greedyRuns: seeds,
    randomWins,
    randomBlocked,
    randomRuns: seeds,
  };
}
