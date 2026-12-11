import { cameraInGrid } from './camera';
import { isVisible } from './visibility';
import { createGame, discard, isRocket, ROTATION_TICKS, SLOT_COUNT, step, tapFront, tapSlot, TICK_HZ, type GameState } from './game';
import type { ColorId, Level } from './types';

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
  /** Tick of the last cannon the bot placed. */
  lastInput: number;
}

export function newBotMemory(): BotMemory {
  return { idleSince: Array<number | null>(SLOT_COUNT).fill(null), lastInput: 0 };
}

/**
 * One bot decision; performs at most one input. Call once per tick.
 * Strategy: rockets first (place, then launch as soon as anything is visible).
 * Then place the cannon whose shots the visible cubes of its color cover best, but only if they
 * cover all of them (so it rarely stalls on a slot), or after a full turn without placing anything.
 */
export function botAct(state: GameState, opts: BotOptions, mem: BotMemory): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;

  const { counts, total } = visibleCounts(state);

  for (let i = 0; i < SLOT_COUNT; i++) {
    if (isRocket(state.slots[i]) && total > 0) {
      tapSlot(state, i);
      return;
    }
    if (isRocket(state.rows[0][i]) && !state.slots[i] && total > 0) {
      tapFront(state, i);
      return;
    }
  }

  for (let i = 0; i < SLOT_COUNT; i++) {
    const s = state.slots[i];
    if (!s || isRocket(s)) {
      mem.idleSince[i] = null;
      continue;
    }
    const hasTarget = counts[s.color]! > 0;
    if (hasTarget) mem.idleSince[i] = null;
    else mem.idleSince[i] ??= state.tick;
    if (!s.active && hasTarget) {
      tapSlot(state, i);
      return;
    }
  }

  let best = -1;
  let bestScore = -Infinity;
  for (let c = 0; c < SLOT_COUNT; c++) {
    const front = state.rows[0][c];
    if (!front || isRocket(front) || state.slots[c] || counts[front.color]! === 0) continue;
    // Share of the cannon's shots that cubes visible right now can absorb; below 1 it may stall.
    const free = counts[front.color]! - slotShots(state, front.color);
    const score = free / Math.min(front.shots, state.remaining[front.color]!);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (best >= 0 && (bestScore >= 1 || state.tick - mem.lastInput >= ROTATION_TICKS)) {
    tapFront(state, best);
    mem.lastInput = state.tick;
    return;
  }

  if (!opts.allowDiscard) return;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const since = mem.idleSince[i] ?? null;
    const front = state.rows[0][i];
    const useful = front && (isRocket(front) ? total > 0 : counts[front.color]! > 0);
    if (since !== null && state.tick - since >= STALL_TICKS && useful) {
      discard(state, i);
      mem.idleSince[i] = null;
      return;
    }
  }
}

/** Shots of this color already sitting on slots. */
function slotShots(state: GameState, color: ColorId): number {
  let shots = 0;
  for (const s of state.slots) if (s?.kind === 'cannon' && s.color === color) shots += s.shots;
  return shots;
}

/** Visible, unreserved cubes per color at the current rotation (single grid pass). */
function visibleCounts(state: GameState): { counts: number[]; total: number } {
  const eye = cameraInGrid(state.level.size, state.angle);
  const { grid } = state;
  const counts = [0, 0, 0, 0, 0, 0];
  let total = 0;
  for (let y = 0; y < grid.size.y; y++)
    for (let z = 0; z < grid.size.z; z++)
      for (let x = 0; x < grid.size.x; x++) {
        const c = grid.color(x, y, z);
        if (c !== undefined && !state.reserved.has(grid.index(x, y, z)) && isVisible(grid, x, y, z, eye)) {
          counts[c]!++;
          total++;
        }
      }
  return { counts, total };
}

export interface BotResult {
  won: boolean;
  ticks: number;
  stars: number;
  discards: number;
  shots: number;
  rockets: number;
}

/** Plays a level from start to win or `maxTicks`. Deterministic. */
export function playLevel(level: Level, opts: BotOptions, maxTicks = 60 * 60 * TICK_HZ): BotResult {
  const state = createGame(level);
  const mem = newBotMemory();
  let discards = 0;
  let shots = 0;
  let rockets = 0;
  while (state.status === 'playing' && state.tick < maxTicks) {
    botAct(state, opts, mem);
    step(state);
    for (const e of state.events) {
      if (e.type === 'discard') discards++;
      if (e.type === 'shot') shots++;
      if (e.type === 'rocketLaunch') rockets++;
    }
    state.events.length = 0;
  }
  return { won: state.status === 'won', ticks: state.tick, stars: state.stars, discards, shots, rockets };
}
