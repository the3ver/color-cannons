import { cameraInGrid } from './camera';
import { isVisible } from './visibility';
import { createGame, discard, firstFreeSlot, isRocket, ROTATION_TICKS, SLOT_COUNT, step, tapFront, tapSlot, TICK_HZ, type GameState } from './game';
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
  /** Tick of the last progress (cube destroyed or input placed). */
  lastInput: number;
  /** Lowest grid cube count observed so far, used to detect progress. */
  lastCount: number;
}

export function newBotMemory(): BotMemory {
  return { idleSince: Array<number | null>(SLOT_COUNT).fill(null), lastInput: 0, lastCount: Infinity };
}

/**
 * One bot decision; performs at most one input. Call once per tick.
 * Strategy: rockets first (place, then launch as soon as anything is visible).
 * Then place the cannon whose shots the visible cubes of its color cover best, but only if they
 * cover all of them (so it rarely stalls on a slot), or after a full turn without progress.
 */
export function botAct(state: GameState, opts: BotOptions, mem: BotMemory): void {
  if (state.status !== 'playing' || state.tick % THINK_TICKS !== 0) return;

  if (state.grid.count < mem.lastCount) {
    mem.lastCount = state.grid.count;
    mem.lastInput = state.tick;
  }

  const freeSlot = firstFreeSlot(state);
  let anyVisible: boolean | null = null;
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (isRocket(state.slots[i])) {
      if ((anyVisible ??= hasAnyVisible(state))) {
        tapSlot(state, i);
        mem.lastInput = state.tick;
        return;
      }
      break;
    }
    if (freeSlot >= 0 && isRocket(state.rows[0][i])) {
      if ((anyVisible ??= hasAnyVisible(state))) {
        tapFront(state, i);
        mem.lastInput = state.tick;
        return;
      }
      break;
    }
  }

  if (freeSlot < 0 && !opts.allowDiscard) return;

  let colorMask = 0;
  let hasDiscardRocket = false;
  if (opts.allowDiscard) {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = state.slots[i];
      if (s && !isRocket(s) && s.active) colorMask |= 1 << s.color;
      else mem.idleSince[i] = null;
    }
  }
  for (let c = 0; c < SLOT_COUNT; c++) {
    const front = state.rows[0][c];
    if (!front) continue;
    if (isRocket(front)) {
      if (opts.allowDiscard) hasDiscardRocket = true;
    } else {
      colorMask |= 1 << front.color;
    }
  }
  const stalled = state.tick - mem.lastInput >= ROTATION_TICKS;
  // Wait a second full turn before digging blindly so partial-coverage front cannons
  // get a chance to appear at any angle during the rotation.
  const digStalled = opts.allowDiscard ? stalled : state.tick - mem.lastInput >= 2 * ROTATION_TICKS;
  if (freeSlot >= 0 && digStalled) {
    for (let c = 0; c < SLOT_COUNT; c++) {
      const back = state.rows[1][c];
      if (back && !isRocket(back)) colorMask |= 1 << back.color;
    }
  }
  if (colorMask === 0 && !hasDiscardRocket && !(freeSlot >= 0 && digStalled)) return;

  const counts = colorMask !== 0 ? visibleCounts(state, colorMask) : [0, 0, 0, 0, 0, 0];

  if (opts.allowDiscard) {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = state.slots[i];
      if (!s || isRocket(s) || !s.active) continue;
      if (counts[s.color]! > 0) mem.idleSince[i] = null;
      else mem.idleSince[i] ??= state.tick;
    }
  }

  if (freeSlot >= 0) {
    let best = -1;
    let bestScore = -Infinity;
    for (let c = 0; c < SLOT_COUNT; c++) {
      const front = state.rows[0][c];
      if (!front || isRocket(front) || counts[front.color]! === 0) continue;
      // Share of the cannon's shots that cubes visible right now can absorb; below 1 it may stall.
      const free = counts[front.color]! - slotShots(state, front.color);
      if (free <= 0) continue;
      const score = free / Math.min(front.shots, state.remaining[front.color]!);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best >= 0 && (bestScore >= 1 || stalled)) {
      tapFront(state, best);
      mem.lastInput = state.tick;
      return;
    }
    // Full rotation with no visible front cannon: pull one out of the way to expose a useful back item.
    // Prefer columns whose back item is a rocket or has visible targets, and break ties by smallest
    // front cannon (easiest to clear later) and colors not already clogging a slot.
    if (best < 0 && digStalled) {
      let dig = -1;
      let digScore = -Infinity;
      for (let c = 0; c < SLOT_COUNT; c++) {
        const front = state.rows[0][c];
        if (!front) continue;
        const back = state.rows[1][c];
        let score = 0;
        if (back) {
          if (isRocket(back)) {
            if ((anyVisible ??= hasAnyVisible(state))) score += 1000;
          } else if (counts[back.color]! > 0) {
            const backFree = counts[back.color]! - slotShots(state, back.color);
            score += backFree >= back.shots ? 800 : 400 + Math.min(300, backFree * 5);
          }
        }
        if (!isRocket(front)) {
          score -= front.shots;
          if (slotShots(state, front.color) > 0) score -= 200;
        }
        if (score > digScore) {
          digScore = score;
          dig = c;
        }
      }
      if (dig >= 0) {
        tapFront(state, dig);
        mem.lastInput = state.tick;
        return;
      }
    }
  }

  if (!opts.allowDiscard) return;
  let usefulFront: boolean | null = null;
  let longestIdleSlot = -1;
  let longestIdleSince = Infinity;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const since = mem.idleSince[i] ?? null;
    if (since === null || state.tick - since < STALL_TICKS) continue;
    if (since < longestIdleSince) {
      longestIdleSince = since;
      longestIdleSlot = i;
    }
    usefulFront ??= state.rows[0].some(
      (front) => front !== null && (isRocket(front) ? (anyVisible ??= hasAnyVisible(state)) : counts[front.color]! > 0),
    );
    if (usefulFront) {
      discard(state, i);
      mem.idleSince[i] = null;
      return;
    }
  }
  // All slots full and no front cannon can fire after a full turn: discard the longest-idle slot
  // so the next decision can dig through the waiting rows for a surface color or rocket.
  if (freeSlot < 0 && stalled && longestIdleSlot >= 0 && state.rows[0].some((front) => front !== null)) {
    discard(state, longestIdleSlot);
    mem.idleSince[longestIdleSlot] = null;
  }
}

/** Shots of this color already sitting on slots. */
function slotShots(state: GameState, color: ColorId): number {
  let shots = 0;
  for (const s of state.slots) if (s?.kind === 'cannon' && s.color === color) shots += s.shots;
  return shots;
}

/** True if at least one unreserved cube of any color is visible at the current rotation. */
function hasAnyVisible(state: GameState): boolean {
  const eye = cameraInGrid(state.level.size, state.angle);
  const { grid } = state;
  for (let y = 0; y < grid.size.y; y++)
    for (let z = 0; z < grid.size.z; z++)
      for (let x = 0; x < grid.size.x; x++) {
        if (grid.color(x, y, z) !== undefined && !state.reserved.has(grid.index(x, y, z)) && isVisible(grid, x, y, z, eye)) {
          return true;
        }
      }
  return false;
}

/** Visible, unreserved cubes per color for colors in `colorMask` at the current rotation. */
function visibleCounts(state: GameState, colorMask: number): number[] {
  const eye = cameraInGrid(state.level.size, state.angle);
  const { grid } = state;
  const counts = [0, 0, 0, 0, 0, 0];
  for (let y = 0; y < grid.size.y; y++)
    for (let z = 0; z < grid.size.z; z++)
      for (let x = 0; x < grid.size.x; x++) {
        const c = grid.color(x, y, z);
        if (c !== undefined && (colorMask & (1 << c)) !== 0 && !state.reserved.has(grid.index(x, y, z)) && isVisible(grid, x, y, z, eye)) {
          counts[c]!++;
        }
      }
  return counts;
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
