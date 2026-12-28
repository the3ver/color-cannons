import { cameraInGrid, MAX_TILT } from './camera';
import { tryTiltForVisibility } from './eval';
import { floodSameColor } from './flood';
import { isVisible, visibleColorMask } from './visibility';
import {
  createGame,
  DECAY_RADIUS,
  discard,
  firstFreeSlot,
  isBackRowHidden,
  isColumnLocked,
  LASER_RADIUS,
  NET_MAX_CUBES,
  ROTATION_TICKS,
  SLOT_COUNT,
  step,
  tapFront,
  TICK_HZ,
  useItem,
  type GameState,
} from './game';
import type { ColorId, Level, Vec3 } from './types';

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
  if (state.mode === 'spores-only') {
    botActSpores(state);
    return;
  }
  if (state.mode === 'nets-only') {
    botActNets(state);
    return;
  }
  if (state.mode === 'lasers-only') {
    botActLaser(state);
    return;
  }

  if (state.grid.count < mem.lastCount) {
    mem.lastCount = state.grid.count;
    mem.lastInput = state.tick;
  }

  const freeSlot = firstFreeSlot(state);
  const stalled = state.tick - mem.lastInput >= ROTATION_TICKS;
  if (freeSlot < 0 && stalled && state.level.mechanics?.tilt) {
    let slotMask = 0;
    for (let i = 0; i < state.slots.length; i++) {
      const s = state.slots[i];
      if (s?.active && s.color !== null) slotMask |= 1 << s.color;
    }
    if (tryTiltForVisibility(state, slotMask)) {
      mem.lastInput = state.tick;
      return;
    }
  }
  if (freeSlot < 0 && !opts.allowDiscard) return;

  let colorMask = 0;
  if (opts.allowDiscard) {
    for (let i = 0; i < state.slots.length; i++) {
      const s = state.slots[i];
      if (s?.active && s.color !== null) colorMask |= 1 << s.color;
      else mem.idleSince[i] = null;
    }
  }
  for (let c = 0; c < state.rows[0].length; c++) {
    if (isColumnLocked(state, c)) continue;
    const front = state.rows[0][c];
    if (front) colorMask |= 1 << front.color;
  }
  const backHidden = isBackRowHidden(state);
  if (freeSlot >= 0 && stalled && !backHidden) {
    for (let c = 0; c < state.rows[0].length; c++) {
      if (isColumnLocked(state, c)) continue;
      const back = state.rows[1][c];
      if (back) colorMask |= 1 << back.color;
    }
  }
  if (colorMask === 0 && !(freeSlot >= 0 && stalled)) return;

  const counts = colorMask !== 0 ? visibleCounts(state, colorMask) : [0, 0, 0, 0, 0, 0];

  if (opts.allowDiscard) {
    for (let i = 0; i < state.slots.length; i++) {
      const s = state.slots[i];
      if (!s?.active) continue;
      if (s.color === null || counts[s.color]! > 0) mem.idleSince[i] = null;
      else mem.idleSince[i] ??= state.tick;
    }
  }

  if (freeSlot >= 0) {
    let best = -1;
    let bestScore = -Infinity;
    for (let c = 0; c < state.rows[0].length; c++) {
      if (isColumnLocked(state, c)) continue;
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
      for (let c = 0; c < state.rows[0].length; c++) {
        if (isColumnLocked(state, c)) continue;
        const front = state.rows[0][c];
        if (front) frontMask |= 1 << front.color;
      }
      if (frontMask !== 0 && visibleColorMask(state.grid, frontMask, state.tilt, state.shieldOf) !== 0) return;
      if (state.level.mechanics?.tilt && frontMask !== 0) {
        let checkMask = frontMask;
        for (let i = 0; i < state.slots.length; i++) {
          const s = state.slots[i];
          if (s?.active && s.color !== null) checkMask |= 1 << s.color;
        }
        if (tryTiltForVisibility(state, checkMask, frontMask)) {
          mem.lastInput = state.tick;
          return;
        }
      }
      let dig = -1;
      let digScore = -Infinity;
      for (let c = 0; c < state.rows[0].length; c++) {
        if (isColumnLocked(state, c)) continue;
        const front = state.rows[0][c];
        if (!front) continue;
        const back = backHidden ? null : state.rows[1][c];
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
  for (let i = 0; i < state.slots.length; i++) {
    const since = mem.idleSince[i] ?? null;
    if (since === null || state.tick - since < STALL_TICKS) continue;
    if (since < longestIdleSince) {
      longestIdleSince = since;
      longestIdleSlot = i;
    }
    usefulFront ??= state.rows[0].some((front, c) => !isColumnLocked(state, c) && front !== null && counts[front.color]! > 0);
    if (usefulFront) {
      const slotColor = state.slots[i]?.color ?? null;
      if (slotColor !== null && state.tilt !== MAX_TILT && tryTiltForVisibility(state, 1 << slotColor)) {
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
  if (freeSlot < 0 && stalled && longestIdleSlot >= 0 && state.rows[0].some((front, c) => !isColumnLocked(state, c) && front !== null)) {
    discard(state, longestIdleSlot);
    mem.idleSince[longestIdleSlot] = null;
  }
}

/**
 * Spores-only bot: throws a spore at the densest visible uninfected cluster outside the reach of
 * active infections (or waits until active infections clear when only nearby cubes remain).
 */
function botActSpores(state: GameState): void {
  if (state.sporeCooldownTicks > 0) return;
  const { grid } = state;
  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);

  // Deduplicated origins of active infections and in-flight decay projectiles.
  const origins: Vec3[] = [];
  const seenOrigin = new Set<number>();
  for (const inf of state.infected.values()) {
    const o = inf.origin;
    const key = grid.index(o.x, o.y, o.z);
    if (!seenOrigin.has(key)) {
      seenOrigin.add(key);
      origins.push(o);
    }
  }
  for (const p of state.projectiles) {
    if (p.kind !== 'decay') continue;
    const o = p.target;
    const key = grid.index(o.x, o.y, o.z);
    if (!seenOrigin.has(key)) {
      seenOrigin.add(key);
      origins.push(o);
    }
  }

  const r = Math.min(3, DECAY_RADIUS);
  let best: Vec3 | null = null;
  let bestScore = -1;
  let bestIdx = Infinity;

  grid.forEachSurfaceCell(null, (i, x, y, z) => {
    if (state.infected.has(i) || state.reserved.has(i)) return;
    if (!isVisible(grid, x, y, z, eye)) return;
    for (const o of origins) {
      if (Math.abs(x - o.x) + Math.abs(y - o.y) + Math.abs(z - o.z) <= DECAY_RADIUS) return;
    }
    let score = 0;
    for (let dy = -r; dy <= r; dy++) {
      const remY = r - Math.abs(dy);
      for (let dz = -remY; dz <= remY; dz++) {
        const remZ = remY - Math.abs(dz);
        for (let dx = -remZ; dx <= remZ; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          if (!grid.has(nx, ny, nz)) continue;
          const ni = grid.index(nx, ny, nz);
          if (!state.infected.has(ni) && !state.reserved.has(ni)) score++;
        }
      }
    }
    if (score > bestScore || (score === bestScore && i < bestIdx)) {
      bestScore = score;
      bestIdx = i;
      best = { x, y, z };
    }
  });

  if (best) useItem(state, 'decay', best);
}

const ORTHO_DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Lower bound on nets needed to clear `compVoxels` after removing `removed`. */
function remainingNetLowerBound(grid: GameState['grid'], compVoxels: readonly Vec3[], removed: ReadonlySet<number>): number {
  const remaining = new Set<number>();
  for (const v of compVoxels) {
    const idx = grid.index(v.x, v.y, v.z);
    if (!removed.has(idx)) remaining.add(idx);
  }
  const seen = new Set<number>();
  let nets = 0;
  for (const v of compVoxels) {
    const startIdx = grid.index(v.x, v.y, v.z);
    if (!remaining.has(startIdx) || seen.has(startIdx)) continue;
    seen.add(startIdx);
    const stack: Vec3[] = [v];
    let size = 0;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      size++;
      for (const [dx, dy, dz] of ORTHO_DIRS) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nz = cur.z + dz;
        if (!grid.has(nx, ny, nz)) continue;
        const ni = grid.index(nx, ny, nz);
        if (remaining.has(ni) && !seen.has(ni)) {
          seen.add(ni);
          stack.push({ x: nx, y: ny, z: nz });
        }
      }
    }
    nets += Math.ceil(size / NET_MAX_CUBES);
  }
  return nets;
}

/**
 * Picks the surface cube (filtered by `eye` visibility when given) that removes the most same-color cubes
 * in one net (up to `NET_MAX_CUBES`), breaking ties by avoiding fragmentation of larger components.
 */
export function pickBestNetTarget(grid: GameState['grid'], eye: Vec3 | null): Vec3 | null {
  const compCache = new Map<number, Vec3[]>();
  let best: Vec3 | null = null;
  let bestScore = -1;
  let bestSplit = Infinity;
  let bestIdx = Infinity;

  grid.forEachSurfaceCell(null, (i, x, y, z, color) => {
    if (eye && !isVisible(grid, x, y, z, eye)) return;
    let fullComp = compCache.get(i);
    if (!fullComp) {
      fullComp = [{ x, y, z }, ...floodSameColor(grid, { x, y, z }, color, { limit: grid.count })];
      for (const v of fullComp) compCache.set(grid.index(v.x, v.y, v.z), fullComp);
    }
    const score = Math.min(fullComp.length, NET_MAX_CUBES);
    if (score < bestScore) return;
    let split = 0;
    if (fullComp.length > NET_MAX_CUBES) {
      const area = floodSameColor(grid, { x, y, z }, color, { limit: NET_MAX_CUBES - 1 });
      const removed = new Set<number>([i]);
      for (const v of area) removed.add(grid.index(v.x, v.y, v.z));
      split = remainingNetLowerBound(grid, fullComp, removed) - Math.ceil((fullComp.length - score) / NET_MAX_CUBES);
    }
    if (score > bestScore || (score === bestScore && split < bestSplit) || (score === bestScore && split === bestSplit && i < bestIdx)) {
      bestScore = score;
      bestSplit = split;
      bestIdx = i;
      best = { x, y, z };
    }
  });

  return best;
}

/**
 * Nets-only bot: casts a net at the visible surface cube with the largest connected same-color cluster
 * (up to `NET_MAX_CUBES`), preferring targets that do not split larger clusters into extra fragments.
 */
function botActNets(state: GameState): void {
  if (state.netCooldownTicks > 0) return;
  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
  const best = pickBestNetTarget(state.grid, eye);
  if (best) useItem(state, 'net', best);
}

/**
 * Picks the visible surface cube whose view-line laser beam (`eye -> target`) hits the most cubes
 * within `radius`; ties break by smallest grid index.
 */
export function pickBestLaserTarget(grid: GameState['grid'], eye: Vec3, radius = LASER_RADIUS): Vec3 | null {
  const limit = radius * radius + 1e-9;
  const { x: sx, y: sy, z: sz } = grid.size;
  const raw = grid.rawCells;
  const cx: number[] = [];
  const cy: number[] = [];
  const cz: number[] = [];
  let idx = 0;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++, idx++) {
        const c = raw[idx]!;
        if (c > 0 && c <= 6) {
          cx.push(x + 0.5 - eye.x);
          cy.push(y + 0.5 - eye.y);
          cz.push(z + 0.5 - eye.z);
        }
      }
    }
  }
  const n = cx.length;
  if (n === 0) return null;

  let best: Vec3 | null = null;
  let bestHits = -1;
  let bestIdx = Infinity;
  grid.forEachSurfaceCell(null, (i, x, y, z) => {
    if (!isVisible(grid, x, y, z, eye)) return;
    const dx = x + 0.5 - eye.x;
    const dy = y + 0.5 - eye.y;
    const dz = z + 0.5 - eye.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) return;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    let hits = 0;
    for (let k = 0; k < n; k++) {
      const wx = cx[k]!;
      const wy = cy[k]!;
      const wz = cz[k]!;
      const proj = wx * ux + wy * uy + wz * uz;
      const px = wx - proj * ux;
      const py = wy - proj * uy;
      const pz = wz - proj * uz;
      if (px * px + py * py + pz * pz <= limit) hits++;
    }
    if (hits > bestHits || (hits === bestHits && i < bestIdx)) {
      bestHits = hits;
      bestIdx = i;
      best = { x, y, z };
    }
  });
  return best;
}

/** Lasers-only bot: aims at the visible surface cube whose beam removes the most cubes. */
function botActLaser(state: GameState): void {
  if (state.laserCooldownTicks > 0) return;
  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
  const best = pickBestLaserTarget(state.grid, eye);
  if (best) useItem(state, 'laser', best);
}

/** Shots of this color already sitting on slots. */
export function slotShots(state: GameState, color: ColorId): number {
  let shots = 0;
  for (const s of state.slots) if (s?.color === color) shots += s.shots;
  return shots;
}

/** Visible, unreserved cubes per color for colors in `colorMask` at the current rotation. */
export function visibleCounts(state: GameState, colorMask: number): number[] {
  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
  const { grid } = state;
  const counts = [0, 0, 0, 0, 0, 0];
  grid.forEachSurfaceCell(null, (i, x, y, z, c) => {
    if ((colorMask & (1 << c)) !== 0 && !state.reserved.has(i) && !state.shieldOf.has(i) && isVisible(grid, x, y, z, eye)) counts[c]!++;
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
export function playLevel(level: Level, opts: BotOptions, maxTicks = 60 * 60 * TICK_HZ, onTick?: (state: GameState) => void): BotResult {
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
