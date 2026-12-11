import { cameraInGrid } from './camera';
import { isVisible } from './visibility';
import { createGame, discard, findTarget, firstFreeSlot, isRocket, ROTATION_TICKS, SLOT_COUNT, step, tapFront, tapSlot, TICK_HZ, type GameState } from './game';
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

  const freeSlot = firstFreeSlot(state);
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (isRocket(state.slots[i]) && findTarget(state, i, null)) {
      tapSlot(state, i);
      return;
    }
    if (freeSlot >= 0 && isRocket(state.rows[0][i]) && findTarget(state, freeSlot, null)) {
      tapFront(state, i);
      return;
    }
  }

  for (let i = 0; i < SLOT_COUNT; i++) {
    const s = state.slots[i];
    if (!s || isRocket(s) || !s.active) {
      mem.idleSince[i] = null;
      continue;
    }
    const hasTarget = findTarget(state, i, s.color) !== null;
    if (hasTarget) mem.idleSince[i] = null;
    else mem.idleSince[i] ??= state.tick;
  }

  if (freeSlot >= 0) {
    let best = -1;
    let bestScore = -Infinity;
    for (let c = 0; c < SLOT_COUNT; c++) {
      const front = state.rows[0][c];
      if (!front || isRocket(front) || !findTarget(state, freeSlot, front.color)) continue;
      // Share of the cannon's shots that cubes visible right now can absorb; below 1 it may stall.
      const free = visibleCount(state, front.color) - slotShots(state, front.color);
      if (free <= 0) continue;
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
    // Full rotation with no visible front cannon: pull one out of the way to expose a useful back item.
    if (best < 0 && state.tick - mem.lastInput >= ROTATION_TICKS) {
      let dig = -1;
      for (let c = 0; c < SLOT_COUNT; c++) {
        if (!state.rows[0][c]) continue;
        const back = state.rows[1][c];
        if (back && findTarget(state, freeSlot, isRocket(back) ? null : back.color)) {
          dig = c;
          break;
        }
        if (dig < 0) dig = c;
      }
      if (dig >= 0) {
        tapFront(state, dig);
        mem.lastInput = state.tick;
        return;
      }
    }
  }

  if (!opts.allowDiscard) return;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const since = mem.idleSince[i] ?? null;
    const targetSlot = freeSlot >= 0 && freeSlot < i ? freeSlot : i;
    const useful = state.rows[0].some((front) => front && findTarget(state, targetSlot, isRocket(front) ? null : front.color));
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

/** Visible, unreserved cubes of a color at the current rotation. */
function visibleCount(state: GameState, color: ColorId): number {
  const eye = cameraInGrid(state.level.size, state.angle);
  const { grid } = state;
  let n = 0;
  for (let y = 0; y < grid.size.y; y++)
    for (let z = 0; z < grid.size.z; z++)
      for (let x = 0; x < grid.size.x; x++)
        if (grid.color(x, y, z) === color && !state.reserved.has(grid.index(x, y, z)) && isVisible(grid, x, y, z, eye)) n++;
  return n;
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
