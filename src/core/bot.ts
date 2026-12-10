import { createGame, discard, findTarget, SLOT_COUNT, step, tapFront, tapSlot, TICK_HZ, type GameState } from './game';
import type { Level } from './types';

export interface BotOptions {
  /** May the bot throw away cannons that cannot shoot? */
  allowDiscard: boolean;
}

/** Ticks between two bot decisions (a human taps a few times per second). */
const THINK_TICKS = 6;
/** A slot cannon without target for this long is a discard candidate. */
const STALL_TICKS = 2 * TICK_HZ;

export interface BotMemory {
  /** Per slot: tick since which the cannon there had no target. */
  idleSince: (number | null)[];
}

export function newBotMemory(): BotMemory {
  return { idleSince: Array<number | null>(SLOT_COUNT).fill(null) };
}

/**
 * One bot decision; performs at most one input. Call once per tick.
 * Strategy: only commit cannons whose color has a visible target right now.
 */
export function botAct(state: GameState, opts: BotOptions, mem: BotMemory): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;

  for (let i = 0; i < SLOT_COUNT; i++) {
    const s = state.slots[i];
    if (!s) {
      mem.idleSince[i] = null;
      continue;
    }
    const hasTarget = findTarget(state, i, s.color) !== null;
    if (hasTarget) mem.idleSince[i] = null;
    else mem.idleSince[i] ??= state.tick;
    if (!s.active && hasTarget) {
      tapSlot(state, i);
      return;
    }
  }

  for (let c = 0; c < SLOT_COUNT; c++) {
    const front = state.rows[0][c];
    if (front && !state.slots[c] && findTarget(state, c, front.color)) {
      tapFront(state, c);
      return;
    }
  }

  if (!opts.allowDiscard) return;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const since = mem.idleSince[i] ?? null;
    const front = state.rows[0][i];
    if (since !== null && state.tick - since >= STALL_TICKS && front && findTarget(state, i, front.color)) {
      discard(state, i);
      mem.idleSince[i] = null;
      return;
    }
  }
}

export interface BotResult {
  won: boolean;
  ticks: number;
  stars: number;
  discards: number;
  shots: number;
}

/** Plays a level from start to win or `maxTicks`. Deterministic. */
export function playLevel(level: Level, opts: BotOptions, maxTicks = 60 * 60 * TICK_HZ): BotResult {
  const state = createGame(level);
  const mem = newBotMemory();
  let discards = 0;
  let shots = 0;
  while (state.status === 'playing' && state.tick < maxTicks) {
    botAct(state, opts, mem);
    step(state);
    for (const e of state.events) {
      if (e.type === 'discard') discards++;
      if (e.type === 'shot') shots++;
    }
    state.events.length = 0;
  }
  return { won: state.status === 'won', ticks: state.tick, stars: state.stars, discards, shots };
}
