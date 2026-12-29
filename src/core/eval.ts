import { BALANCE } from './balance';
import { cameraInGrid, MAX_TILT } from './camera';
import {
  BONUS_TICKS,
  createGame,
  firstFreeSlot,
  isColumnLocked,
  lanesFor,
  step,
  tapFront,
  TICK_HZ,
  TIME_CUBE_TICKS,
  type GameState,
} from './game';
import { Rng } from './rng';
import type { Level, LevelKind } from './types';
import { isVisible, visibleColorMask } from './visibility';

/** Ticks between strategy decisions (matches human/bot tap cadence). */
const THINK_TICKS = 6;
/** Number of seeds evaluated per strategy (deck seeds for greedy/attentive, player seeds for random). */
export const EVAL_SEEDS = 10;
/** Minimum blockade rate (0..1) on both greedy and random for a puzzle level. */
export const PUZZLE_MIN_BLOCK_RATE = 0.7;
/** Minimum win rate (0..1) on greedy, random, and attentive for a fun level. */
export const FUN_MIN_WIN_RATE = 0.9;
/** Number of seeds evaluated for a bonus level. */
export const BONUS_EVAL_SEEDS = 5;
/** Minimum average stars (0..3) on attentive play for a bonus level. */
export const BONUS_MIN_AVG_STARS = 2;

/**
 * True when a non-discarding run is permanently deadlocked: all slots hold active cannons,
 * no projectiles are in flight, and none of the slot colors have a visible cube from any
 * of the 32 camera angles.
 */
export function isBlocked(state: GameState): boolean {
  if (state.status !== 'playing' || state.projectiles.length > 0) return false;
  let mask = 0;
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (!s?.active || s.landingTicks > 0) return false;
    if (s.color === null) return false; // Joker hits any color
    mask |= 1 << s.color;
  }
  return visibleColorMask(state.grid, mask, 0, state.shieldOf) === 0;
}

/** Greedy strategy: whenever a slot is free, tap the leftmost non-empty front column. */
export function greedyAct(state: GameState): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;
  if (firstFreeSlot(state) < 0) return;
  for (let c = 0; c < state.rows[0].length; c++) {
    if (!isColumnLocked(state, c) && state.rows[0][c] !== null) {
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
  for (let c = 0; c < state.rows[0].length; c++) {
    if (!isColumnLocked(state, c) && state.rows[0][c] !== null) cols.push(c);
  }
  if (cols.length > 0) {
    tapFront(state, cols[rng.int(0, cols.length - 1)]!);
  }
}

/**
 * True when an attentive (non-digging, non-discarding) run is permanently stalled:
 * no projectiles are in flight, every occupied slot is landed and cannot hit any cube from
 * any of the 32 camera angles, and either all slots are full or no front-row cannon has a
 * visible cube from any of the 32 camera angles.
 */
export function isAttentiveBlocked(state: GameState): boolean {
  if (state.status !== 'playing' || state.projectiles.length > 0) return false;
  let mask = 0;
  let freeSlots = 0;
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (!s) {
      freeSlots++;
      continue;
    }
    if (!s.active || s.landingTicks > 0) return false;
    if (s.color === null) return false;
    mask |= 1 << s.color;
  }
  if (freeSlots > 0) {
    for (let c = 0; c < state.rows[0].length; c++) {
      if (isColumnLocked(state, c)) continue;
      const f = state.rows[0][c];
      if (f) mask |= 1 << f.color;
    }
  }
  if (mask === 0) return true;
  if (visibleColorMask(state.grid, mask, 0, state.shieldOf) !== 0) return false;
  return !state.level.mechanics?.tilt || visibleColorMask(state.grid, mask, MAX_TILT, state.shieldOf) === 0;
}

/**
 * Tilts between 0 and MAX_TILT in niche levels when none of `colorMask` is visible at the
 * current tilt and at least one color in `targetMask` becomes visible at the alternate tilt.
 */
export function tryTiltForVisibility(state: GameState, colorMask: number, targetMask = colorMask): boolean {
  if (!state.level.mechanics?.tilt || colorMask === 0 || targetMask === 0) return false;
  const altTilt = state.tilt === MAX_TILT ? 0 : MAX_TILT;
  if (
    visibleColorMask(state.grid, colorMask, state.tilt, state.shieldOf) === 0 &&
    visibleColorMask(state.grid, targetMask, altTilt, state.shieldOf) !== 0
  ) {
    state.tilt = altTilt;
    return true;
  }
  return false;
}

/** Tilts when that brings a waiting slot color (and with `includeFront` a front color) into view. */
export function attentiveTilt(state: GameState, includeFront: boolean): void {
  if (!state.level.mechanics?.tilt) return;
  let mask = 0;
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (s?.active && s.color !== null) mask |= 1 << s.color;
  }
  if (includeFront) {
    for (let c = 0; c < state.rows[0].length; c++) {
      if (isColumnLocked(state, c)) continue;
      const front = state.rows[0][c];
      if (front) mask |= 1 << front.color;
    }
  }
  tryTiltForVisibility(state, mask);
}

/**
 * Attentive human-like strategy (no lookahead beyond the front row, no discarding):
 * whenever a slot is free, tap the front cannon whose color currently has the most
 * visible, unreserved cubes (ties: leftmost column). If no front cannon has a visible
 * cube, wait (tilting to MAX_TILT if a niche color only appears when tilted).
 */
export function attentiveAct(state: GameState): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;
  if (firstFreeSlot(state) < 0) {
    if (state.projectiles.length === 0 && state.tick % TICK_HZ === 0) attentiveTilt(state, false);
    return;
  }

  let frontMask = 0;
  for (let c = 0; c < state.rows[0].length; c++) {
    if (isColumnLocked(state, c)) continue;
    const front = state.rows[0][c];
    if (front) frontMask |= 1 << front.color;
  }
  if (frontMask === 0) return;

  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
  const { grid } = state;
  const counts = [0, 0, 0, 0, 0, 0];
  const sx = grid.size.x;
  const sxz = sx * grid.size.z;
  const hasReserved = state.reserved.size > 0;
  for (let c = 0; c < 6; c++) {
    if ((frontMask & (1 << c)) === 0) continue;
    const list = grid.surfaceIndices(c as 0 | 1 | 2 | 3 | 4 | 5);
    let n = 0;
    for (let k = 0; k < list.length; k++) {
      const i = list[k]!;
      if (hasReserved && state.reserved.has(i)) continue;
      if (state.shieldOf.has(i)) continue;
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      if (isVisible(grid, rest - z * sx, y, z, eye)) n++;
    }
    counts[c] = n;
  }

  let bestCol = -1;
  let bestCount = 0;
  for (let c = 0; c < state.rows[0].length; c++) {
    if (isColumnLocked(state, c)) continue;
    const front = state.rows[0][c];
    if (!front) continue;
    const n = counts[front.color]!;
    if (n > bestCount) {
      bestCount = n;
      bestCol = c;
    }
  }
  if (bestCol >= 0) {
    tapFront(state, bestCol);
    return;
  }
  if (state.projectiles.length === 0 && state.tick % TICK_HZ === 0) attentiveTilt(state, true);
}

export interface StrategyResult {
  won: boolean;
  blocked: boolean;
  ticks: number;
  /** Tick at which the Endspurt started, or -1 when it never did. */
  endspurtTick: number;
}

function boardSignature(state: GameState): string {
  let sig = `${state.grid.count}:${state.lockedColumn ? state.lockedColumn.column : -1}:`;
  for (let i = 0; i < state.slots.length; i++) sig += `${state.slots[i]?.id ?? 0},`;
  for (let c = 0; c < state.rows[0].length; c++) sig += `${state.rows[0][c]?.id ?? 0},`;
  return sig;
}

/** Runs `act` without discarding until win, immediate blockade detection, or `maxTicks`. */
export function playWithStrategy(
  level: Level,
  act: (state: GameState) => void,
  maxTicks = 60 * 60 * TICK_HZ,
  checkBlocked: (state: GameState) => boolean = isBlocked,
): StrategyResult {
  const state = createGame(level);
  let lastCheckedSig = '';
  let endspurtTick = -1;
  while (state.status === 'playing' && state.tick < maxTicks) {
    act(state);
    step(state);
    state.events.length = 0;
    if (state.endspurt && endspurtTick < 0) endspurtTick = state.tick;

    if (state.projectiles.length > 0) continue;
    let settled = true;
    for (let i = 0; i < state.slots.length; i++) {
      const s = state.slots[i];
      if (s && (!s.active || s.landingTicks > 0)) {
        settled = false;
        break;
      }
    }
    if (!settled) continue;
    const sig = boardSignature(state);
    if (sig !== lastCheckedSig) {
      lastCheckedSig = sig;
      if (checkBlocked(state)) {
        return { won: false, blocked: true, ticks: state.tick, endspurtTick };
      }
    }
  }
  return { won: state.status === 'won', blocked: false, ticks: state.tick, endspurtTick };
}

/** True when the column's front cannon can be placed (not locked, not empty). */
export function isTappable(state: GameState, column: number): boolean {
  return !isColumnLocked(state, column) && state.rows[0][column] != null;
}

/**
 * `isBlocked` for players that tilt and place every front cannon they can: looks from both tilts,
 * and is also true when a slot is free but no column is tappable.
 */
export function isStuck(state: GameState): boolean {
  if (state.status !== 'playing' || state.projectiles.length > 0) return false;
  if (firstFreeSlot(state) >= 0 && state.rows[0].some((_, c) => isTappable(state, c))) return false;
  let mask = 0;
  for (const s of state.slots) {
    if (!s) continue;
    if (!s.active || s.landingTicks > 0 || s.color === null) return false;
    mask |= 1 << s.color;
  }
  if (mask === 0) return true;
  if (visibleColorMask(state.grid, mask, 0, state.shieldOf) !== 0) return false;
  return !state.level.mechanics?.tilt || visibleColorMask(state.grid, mask, MAX_TILT, state.shieldOf) === 0;
}

/**
 * Color-blind lane strategy: picks columns without looking at colors, avoids the column `avoid` and
 * otherwise taps the leftmost tappable column. Takes `avoid` only when it is the single tappable one.
 * Tilts when its placed cannons cannot shoot: that is no planning.
 */
export function laneAct(avoid: number): (state: GameState) => void {
  return (state) => {
    if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;
    if (state.projectiles.length === 0 && state.tick % TICK_HZ === 0) attentiveTilt(state, false);
    if (firstFreeSlot(state) < 0) return;
    let column = state.rows[0].findIndex((_, c) => c !== avoid && isTappable(state, c));
    if (column < 0 && isTappable(state, avoid)) column = avoid;
    if (column >= 0) tapFront(state, column);
  };
}

export interface ColorBlindEval {
  /** The avoided column with the most wins (ties: leftmost). */
  column: number;
  wins: number;
  runs: number;
  /** Per avoided column: does it win on the shipped seed? */
  shippedWins: boolean[];
}

/** Runs `laneAct` for every column as the avoided one over `seeds` consecutive deck seeds; the best column counts. */
export function evaluateColorBlind(level: Level, seeds = EVAL_SEEDS): ColorBlindEval {
  const shippedWins: boolean[] = [];
  let column = 0;
  let wins = -1;
  for (let avoid = 0; avoid < lanesFor(level).length; avoid++) {
    let n = 0;
    for (let k = 0; k < seeds; k++) {
      const won = playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, laneAct(avoid), undefined, isStuck).won;
      if (k === 0) shippedWins.push(won);
      if (won) n++;
    }
    if (n > wins) {
      wins = n;
      column = avoid;
    }
  }
  return { column, wins, runs: seeds, shippedWins };
}

/** Longest pause of a simulated human before a tap. */
export const HUMAN_MAX_DELAY_TICKS = 2 * TICK_HZ;
/** Runs of the shipped deck with different tap timing. */
export const HUMAN_EVAL_RUNS = 20;

/** Maximum color-blind win rate on a planning deck, whichever column is avoided. */
export const PLANNING_MAX_BLIND_WIN_RATE = 0.3;

/** `act` with a seeded pause of 0..2 s before each tap. */
export function delayedAct(act: (state: GameState) => void, rng: Rng): (state: GameState) => void {
  let readyAt: number | null = null;
  return (state) => {
    if (state.status !== 'playing') return;
    if (firstFreeSlot(state) < 0) {
      readyAt = null;
      act(state);
      return;
    }
    readyAt ??= state.tick + rng.int(0, HUMAN_MAX_DELAY_TICKS);
    if (state.tick < readyAt) return;
    const before = state.events.length;
    act(state);
    if (state.events.slice(before).some((e) => e.type === 'place')) readyAt = null;
  };
}

/**
 * Wins of a strategy on the shipped deck (the one every player gets) over `runs` tap timings.
 * Other deck seeds say nothing about a level with a hand-picked deck.
 */
export function shippedWins(
  level: Level,
  act: (state: GameState) => void,
  checkBlocked: (state: GameState) => boolean,
  runs = HUMAN_EVAL_RUNS,
  /** A search may stop as soon as the wins so far already decide. */
  decided?: (wins: number, played: number) => boolean,
): number {
  let wins = 0;
  for (let k = 0; k < runs && !decided?.(wins, k); k++) {
    const rng = new Rng(((level.seed ^ 0x7a9) + k) >>> 0);
    if (playWithStrategy(level, delayedAct(act, rng), undefined, checkBlocked).won) wins++;
  }
  return wins;
}

export interface PlanningEval {
  /** Wins of the rule-of-thumb player (`attentiveAct`). */
  attentiveWins: number;
  /** Per avoided column: wins of the color-blind player. */
  blindWins: number[];
  runs: number;
}

/** Measures a planning deck on the deck every player gets, over different tap timings. */
export function evaluatePlanning(level: Level, runs = HUMAN_EVAL_RUNS): PlanningEval {
  return {
    attentiveWins: shippedWins(level, attentiveAct, isAttentiveBlocked, runs),
    blindWins: lanesFor(level).map((_, avoid) => shippedWins(level, laneAct(avoid), isStuck, runs)),
    runs,
  };
}

/** `window`: allowed win rate of the rule-of-thumb player (curve: src/levels/puzzle-curve.ts). */
export function passesPlanning(window: readonly [number, number], ev: PlanningEval): boolean {
  const [min, max] = window;
  const rate = ev.attentiveWins / ev.runs;
  return rate >= min && rate <= max && ev.blindWins.every((w) => w / ev.runs <= PLANNING_MAX_BLIND_WIN_RATE);
}

export interface LevelEval {
  greedyWins: number;
  greedyBlocked: number;
  greedyRuns: number;
  randomWins: number;
  randomBlocked: number;
  randomRuns: number;
  attentiveWins: number;
  attentiveBlocked: number;
  attentiveRuns: number;
}

export type BlockadeEval = Pick<LevelEval, 'greedyWins' | 'greedyBlocked' | 'greedyRuns' | 'randomWins' | 'randomBlocked' | 'randomRuns'>;

/** The greedy and random part of `evaluateLevel`. */
export function evaluateBlockade(level: Level, seeds = EVAL_SEEDS): BlockadeEval {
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

  return { greedyWins, greedyBlocked, greedyRuns: seeds, randomWins, randomBlocked, randomRuns: seeds };
}

/**
 * Evaluates a level against greedy (over `seeds` consecutive deck seeds), random
 * (over `seeds` player seeds on the shipped `level.seed`), and attentive
 * (over `seeds` consecutive deck seeds), without discarding or items.
 */
export function evaluateLevel(level: Level, seeds = EVAL_SEEDS): LevelEval {
  const blockade = evaluateBlockade(level, seeds);
  let attentiveWins = 0;
  let attentiveBlocked = 0;
  for (let k = 0; k < seeds; k++) {
    const res = playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, attentiveAct, undefined, isAttentiveBlocked);
    if (res.won) attentiveWins++;
    if (res.blocked) attentiveBlocked++;
  }

  return {
    ...blockade,
    attentiveWins,
    attentiveBlocked,
    attentiveRuns: seeds,
  };
}

export interface BonusEval {
  wins: number;
  runs: number;
  avgStars: number;
}

/** Evaluates a timed bonus level under attentive play across `seeds` deck seeds. */
export function evaluateBonusLevel(level: Level, seeds = BONUS_EVAL_SEEDS): BonusEval {
  let wins = 0;
  let totalStars = 0;
  const maxTicks = BONUS_TICKS + BALANCE.bonus.maxTimeCells * TIME_CUBE_TICKS + 10;
  for (let i = 0; i < seeds; i++) {
    const s = createGame({ ...level, seed: level.seed + i * 1000 });
    for (let t = 0; t < maxTicks && s.status === 'playing'; t++) {
      attentiveAct(s);
      step(s);
      s.events.length = 0;
    }
    if (s.status === 'won') wins++;
    totalStars += s.stars;
  }
  return { wins, runs: seeds, avgStars: totalStars / seeds };
}

/** Exhaustive threshold check for bench-puzzles; throws on unknown level kind. */
export function passesLevelThresholds(
  kind: LevelKind,
  bot: { won: boolean; discards: number; stars: number },
  ev: LevelEval | null,
  bonusEv: BonusEval | null = null,
  /** Required for a puzzle level: its planning deck against the window of the curve. */
  planning: { window: readonly [number, number]; ev: PlanningEval } | null = null,
): boolean {
  if (kind === 'puzzle') {
    if (!ev || !planning) throw new Error('evaluateLevel and evaluatePlanning results required for puzzle');
    return (
      bot.won &&
      bot.discards === 0 &&
      bot.stars === 3 &&
      ev.greedyBlocked / ev.greedyRuns >= PUZZLE_MIN_BLOCK_RATE &&
      ev.randomBlocked / ev.randomRuns >= PUZZLE_MIN_BLOCK_RATE &&
      passesPlanning(planning.window, planning.ev)
    );
  }
  if (kind === 'fun') {
    if (!ev) throw new Error('evaluateLevel result required for fun');
    return (
      bot.won &&
      bot.discards === 0 &&
      bot.stars === 3 &&
      ev.greedyWins / ev.greedyRuns >= FUN_MIN_WIN_RATE &&
      ev.randomWins / ev.randomRuns >= FUN_MIN_WIN_RATE &&
      ev.attentiveWins / ev.attentiveRuns >= FUN_MIN_WIN_RATE
    );
  }
  if (kind === 'bonus') {
    if (!bonusEv) throw new Error('evaluateBonusLevel result required for bonus');
    return bot.won && bot.discards === 0 && bot.stars >= 1 && bonusEv.wins === bonusEv.runs && bonusEv.avgStars >= BONUS_MIN_AVG_STARS;
  }
  throw new Error(`Unsupported level kind: ${String(kind)}`);
}

/** Duration limit in seconds for a level id (`BALANCE.duration`). */
export function durationLimitSeconds(levelId: number): number {
  const d = BALANCE.duration;
  return levelId <= d.firstGroupLastLevel ? d.limitSecondsFirst : d.limitSecondsLater;
}

export type DurationStatus = 'ok' | 'warn' | 'red';

/** `ok` up to the limit, `warn` up to `warnFactor` times the limit, otherwise `red`. */
export function durationStatus(levelId: number, seconds: number): DurationStatus {
  const limit = durationLimitSeconds(levelId);
  if (seconds <= limit) return 'ok';
  return seconds <= limit * BALANCE.duration.warnFactor ? 'warn' : 'red';
}
