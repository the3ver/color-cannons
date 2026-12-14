import { cameraInGrid, MAX_TILT } from './camera';
import { isVisible, visibleColorMask } from './visibility';
import { createGame, discard, firstFreeSlot, ROTATION_TICKS, SLOT_COUNT, step, tapFront, TICK_HZ, type GameState } from './game';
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
 * Never uses items: every level must be winnable without them.
 * Places the cannon whose shots the visible cubes of its color cover best, but only if they
 * cover all of them (so it rarely stalls on a slot), or after a full turn without progress.
 */
export function botAct(state: GameState, opts: BotOptions, mem: BotMemory): void {
  if (state.status !== 'playing' || state.mode === 'rockets-only' || state.tick % THINK_TICKS !== 0) return;

  if (state.grid.count < mem.lastCount) {
    mem.lastCount = state.grid.count;
    mem.lastInput = state.tick;
  }

  const freeSlot = firstFreeSlot(state);
  const stalled = state.tick - mem.lastInput >= ROTATION_TICKS;
  if (freeSlot < 0 && stalled) {
    let slotMask = 0;
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = state.slots[i];
      if (s?.active && s.color !== null) slotMask |= 1 << s.color;
    }
    const altTilt = state.tilt === MAX_TILT ? 0 : MAX_TILT;
    if (
      slotMask !== 0 &&
      visibleColorMask(state.grid, slotMask, state.tilt) === 0 &&
      visibleColorMask(state.grid, slotMask, altTilt) !== 0
    ) {
      state.tilt = altTilt;
      mem.lastInput = state.tick;
      return;
    }
  }
  if (freeSlot < 0 && !opts.allowDiscard) return;

  let colorMask = 0;
  if (opts.allowDiscard) {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = state.slots[i];
      if (s?.active && s.color !== null) colorMask |= 1 << s.color;
      else mem.idleSince[i] = null;
    }
  }
  for (let c = 0; c < SLOT_COUNT; c++) {
    const front = state.rows[0][c];
    if (front) colorMask |= 1 << front.color;
  }
  if (freeSlot >= 0 && stalled) {
    for (let c = 0; c < SLOT_COUNT; c++) {
      const back = state.rows[1][c];
      if (back) colorMask |= 1 << back.color;
    }
  }
  if (colorMask === 0 && !(freeSlot >= 0 && stalled)) return;

  const counts = colorMask !== 0 ? visibleCounts(state, colorMask) : [0, 0, 0, 0, 0, 0];

  if (opts.allowDiscard) {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = state.slots[i];
      if (!s?.active) continue;
      if (s.color === null || counts[s.color]! > 0) mem.idleSince[i] = null;
      else mem.idleSince[i] ??= state.tick;
    }
  }

  if (freeSlot >= 0) {
    let best = -1;
    let bestScore = -Infinity;
    for (let c = 0; c < SLOT_COUNT; c++) {
      const front = state.rows[0][c];
      if (!front || counts[front.color]! === 0) continue;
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
    // Full rotation with no visible front cannon: only dig when no front cannon is visible from
    // any camera angle (avoids resonating with ROTATION_TICKS when a front color is facing away).
    if (best < 0 && stalled) {
      let frontMask = 0;
      for (let c = 0; c < SLOT_COUNT; c++) {
        const front = state.rows[0][c];
        if (front) frontMask |= 1 << front.color;
      }
      if (frontMask !== 0 && visibleColorMask(state.grid, frontMask, state.tilt) !== 0) return;
      let checkMask = frontMask;
      for (let i = 0; i < SLOT_COUNT; i++) {
        const s = state.slots[i];
        if (s?.active && s.color !== null) checkMask |= 1 << s.color;
      }
      const altTilt = state.tilt === MAX_TILT ? 0 : MAX_TILT;
      if (
        frontMask !== 0 &&
        visibleColorMask(state.grid, checkMask, state.tilt) === 0 &&
        visibleColorMask(state.grid, frontMask, altTilt) !== 0
      ) {
        state.tilt = altTilt;
        mem.lastInput = state.tick;
        return;
      }
      let dig = -1;
      let digScore = -Infinity;
      for (let c = 0; c < SLOT_COUNT; c++) {
        const front = state.rows[0][c];
        if (!front) continue;
        const back = state.rows[1][c];
        let score = 0;
        if (back && counts[back.color]! > 0) {
          const backFree = counts[back.color]! - slotShots(state, back.color);
          score += backFree >= back.shots ? 800 : 400 + Math.min(300, backFree * 5);
        }
        score -= front.shots;
        if (slotShots(state, front.color) > 0) score -= 200;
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
    usefulFront ??= state.rows[0].some((front) => front !== null && counts[front.color]! > 0);
    if (usefulFront) {
      const slotColor = state.slots[i]?.color ?? null;
      if (
        slotColor !== null &&
        state.tilt !== MAX_TILT &&
        visibleColorMask(state.grid, 1 << slotColor, state.tilt) === 0 &&
        visibleColorMask(state.grid, 1 << slotColor, MAX_TILT) !== 0
      ) {
        state.tilt = MAX_TILT;
        mem.idleSince[i] = null;
        mem.lastInput = state.tick;
        return;
      }
      discard(state, i);
      mem.idleSince[i] = null;
      return;
    }
  }
  // All slots full and no front cannon can fire after a full turn: discard the longest-idle slot
  // so the next decision can dig through the waiting rows for a surface color.
  if (freeSlot < 0 && stalled && longestIdleSlot >= 0 && state.rows[0].some((front) => front !== null)) {
    discard(state, longestIdleSlot);
    mem.idleSince[longestIdleSlot] = null;
  }
}

/** Shots of this color already sitting on slots. */
function slotShots(state: GameState, color: ColorId): number {
  let shots = 0;
  for (const s of state.slots) if (s?.color === color) shots += s.shots;
  return shots;
}

/** Visible, unreserved cubes per color for colors in `colorMask` at the current rotation. */
function visibleCounts(state: GameState, colorMask: number): number[] {
  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
  const { grid } = state;
  const counts = [0, 0, 0, 0, 0, 0];
  grid.forEachSurfaceCell(null, (i, x, y, z, c) => {
    if ((colorMask & (1 << c)) !== 0 && !state.reserved.has(i) && isVisible(grid, x, y, z, eye)) counts[c]!++;
  });
  return counts;
}

export interface BotResult {
  won: boolean;
  ticks: number;
  stars: number;
  discards: number;
  shots: number;
}

/** Plays a level from start to win or `maxTicks`. Deterministic. */
export function playLevel(
  level: Level,
  opts: BotOptions,
  maxTicks = 60 * 60 * TICK_HZ,
  onTick?: (state: GameState) => void,
): BotResult {
  const state = createGame(level);
  const mem = newBotMemory();
  let discards = 0;
  let shots = 0;
  while (state.status === 'playing' && state.tick < maxTicks) {
    onTick?.(state);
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
