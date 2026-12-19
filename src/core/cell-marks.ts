import { BALANCE } from './balance';
import {
  CHAIN_ROCKET_TICKS,
  COIN_CHAIN_TICKS,
  coinChainMultiplier,
  destroyCubes,
  MAX_BONUS_TICKS,
  TIME_CUBE_TICKS,
  type GameMode,
  type GameState,
} from './game';
import { voxelDepths, type VoxelGrid } from './grid';
import { Rng } from './rng';
import type { CellMarkId, Level, Vec3, Voxel } from './types';

/** What destroyed a cube (lets marks react specifically to explosions, e.g. B3 chain rockets). */
export type DestroyCause = 'shot' | 'explosion' | 'decay' | 'resonance' | 'drill' | 'unlock' | 'quake';

/** Per-`destroyCubes` batch state shared across marks removed in the same call. */
export interface DestroyBatch {
  coinChainStepped: boolean;
}

/** Input for choosing the marked cells of one kind at level start. */
export interface MarkPickContext {
  level: Level;
  grid: VoxelGrid;
  /** Game seed (level seed or override); each kind mixes in its own salt. */
  seed: number;
  mode: GameMode;
  /** Cells already marked by earlier kinds in `CELL_MARKS` order; kinds stay disjoint. */
  taken: ReadonlySet<number>;
}

/**
 * One kind of marked cube. Adding a kind: one entry in `CELL_MARKS`, its id in `CellMarkId`
 * (src/core/types.ts), and a marker look in `MARK_FX` (src/render/mark-fx.ts).
 */
export interface CellMarkDef {
  readonly id: CellMarkId;
  /** When true, only picked if `level.mechanics.marks` explicitly lists this id. */
  readonly optIn?: boolean;
  /** Grid indices carrying this mark at level start. Deterministic: use `Rng` with a kind-specific salt. */
  pick(ctx: MarkPickContext): Set<number>;
  /** A marked cube was destroyed (shot, explosion or decay). The mark is already gone from `state.marks`. */
  onDestroy(state: GameState, voxel: Voxel, cause: DestroyCause, batch?: DestroyBatch): void;
}

/** Credits a bonus coin or treasure cube, applying the B1 coin-chain multiplier when enabled. */
function collectBonusCoin(state: GameState, voxel: Voxel, baseValue: number, batch?: DestroyBatch): void {
  let multiplier = 1;
  if (state.level.mechanics?.coinChain) {
    if (!batch?.coinChainStepped) {
      if (batch) batch.coinChainStepped = true;
      state.coinChainCount = state.coinChainTicks > 0 ? state.coinChainCount + 1 : 1;
      state.coinChainTicks = COIN_CHAIN_TICKS;
    }
    multiplier = coinChainMultiplier(state);
  }
  const value = baseValue * multiplier;
  state.bonusCoinsCollected += value;
  state.events.push({ type: 'coinFound', voxel, value, multiplier, treasure: baseValue > 1 });
}

const SIX_DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Rocket cubes: normal mode uses min(MAX_ROCKET_CELLS, round(cubes / CUBES_PER_ROCKET)), bonus mode spawns more for chains. */
const rocketMark: CellMarkDef = {
  id: 'rocket',
  pick({ level, grid, seed, mode, taken }) {
    if (mode === 'rockets-only' || mode === 'spores-only') return new Set();
    const n = level.voxels.length;
    const { rocket } = BALANCE.items;
    const count =
      mode === 'bonus'
        ? Math.min(
            n,
            Math.min(
              BALANCE.bonus.maxRocketCells,
              Math.max(BALANCE.bonus.minRocketCells, Math.round(n / BALANCE.bonus.cubesPerRocket)),
            ),
          )
        : Math.min(rocket.maxRocketCells, Math.round(n / rocket.cubesPerRocket));
    if (count === 0) return new Set();
    // Shuffle all cubes first (same Rng draws as without `taken`), then skip taken cells.
    const shuffled = new Rng((seed ^ 0x5eed) >>> 0).shuffle(level.voxels.map((_, i) => i));
    const cells = shuffled.map((i) => grid.index(level.voxels[i]!.x, level.voxels[i]!.y, level.voxels[i]!.z));
    return new Set(cells.filter((i) => !taken.has(i)).slice(0, count));
  },
  /** The rocket goes into the inventory; in B3 chain-rocket levels, an explosion triggers a delayed follow-up blast. */
  onDestroy(state, voxel, cause) {
    if (state.mode === 'rockets-only' || state.mode === 'spores-only') return;
    state.inventory.rocket++;
    state.events.push({ type: 'itemFound', item: 'rocket', voxel });
    if (cause === 'explosion' && state.level.mechanics?.chainRockets) {
      state.pendingExplosions.push({ center: voxel, tick: state.tick + CHAIN_ROCKET_TICKS });
    }
  },
};

/** Coin cubes in bonus mode: deterministic separate seed, disjoint from earlier marks (rockets). */
const coinMark: CellMarkDef = {
  id: 'coin',
  pick({ level, grid, seed, mode, taken }) {
    if (mode !== 'bonus') return new Set();
    const candidates: number[] = [];
    for (const v of level.voxels) {
      const idx = grid.index(v.x, v.y, v.z);
      if (!taken.has(idx)) candidates.push(idx);
    }
    const target = Math.min(
      BALANCE.bonus.maxCoinCells,
      Math.max(BALANCE.bonus.minCoinCells, Math.round(level.voxels.length * BALANCE.bonus.coinRatio)),
    );
    const count = Math.min(candidates.length, target);
    if (count === 0) return new Set();
    return new Set(new Rng((seed ^ 0xc014) >>> 0).shuffle(candidates).slice(0, count));
  },
  /** Counts toward this run's payout (credited only on completion). */
  onDestroy(state, voxel, _cause, batch) {
    collectBonusCoin(state, voxel, 1, batch);
  },
};

/** B4 treasure core: 8–12 gold cubes (double coin value) clustered at maximum depth. */
const treasureMark: CellMarkDef = {
  id: 'treasure',
  optIn: true,
  pick({ level, grid, seed, mode, taken }) {
    if (mode !== 'bonus') return new Set();
    const depths = voxelDepths(grid);
    const available: { idx: number; x: number; y: number; z: number; depth: number }[] = [];
    const availableMap = new Map<number, { idx: number; x: number; y: number; z: number; depth: number }>();
    let maxD = -1;
    for (const v of level.voxels) {
      const idx = grid.index(v.x, v.y, v.z);
      if (taken.has(idx)) continue;
      const d = depths[idx]!;
      if (d < 0) continue;
      const entry = { idx, x: v.x, y: v.y, z: v.z, depth: d };
      available.push(entry);
      availableMap.set(idx, entry);
      if (d > maxD) maxD = d;
    }
    if (available.length === 0) return new Set();

    const rng = new Rng((seed ^ 0x7ea5) >>> 0);
    const target = Math.min(
      available.length,
      rng.int(BALANCE.bonus.minTreasureCells, BALANCE.bonus.maxTreasureCells),
    );
    const deepest = available.filter((c) => c.depth === maxD);
    const start = deepest[rng.int(0, deepest.length - 1)]!;

    // Grow a compact cluster around the deepest seed cell via BFS, preferring deeper neighbours.
    const picked = new Set<number>([start.idx]);
    const queue = [start];
    let head = 0;
    while (head < queue.length && picked.size < target) {
      const cur = queue[head++]!;
      const neighbours: typeof available = [];
      for (const [dx, dy, dz] of SIX_DIRS) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nz = cur.z + dz;
        if (!grid.inBounds(nx, ny, nz)) continue;
        const nIdx = grid.index(nx, ny, nz);
        if (picked.has(nIdx)) continue;
        const entry = availableMap.get(nIdx);
        if (entry) neighbours.push(entry);
      }
      neighbours.sort((a, b) => b.depth - a.depth || a.idx - b.idx);
      for (const n of neighbours) {
        if (picked.size >= target) break;
        picked.add(n.idx);
        queue.push(n);
      }
    }
    // Fallback if taken cells fragmented the core: fill with deepest/nearest remaining cells.
    if (picked.size < target) {
      const rest = available
        .filter((c) => !picked.has(c.idx))
        .sort((a, b) => {
          const da = (a.x - start.x) ** 2 + (a.y - start.y) ** 2 + (a.z - start.z) ** 2;
          const db = (b.x - start.x) ** 2 + (b.y - start.y) ** 2 + (b.z - start.z) ** 2;
          return b.depth - a.depth || da - db || a.idx - b.idx;
        });
      for (const c of rest) {
        if (picked.size >= target) break;
        picked.add(c.idx);
      }
    }
    return picked;
  },
  onDestroy(state, voxel, _cause, batch) {
    collectBonusCoin(state, voxel, BALANCE.bonus.treasureCoinValue, batch);
  },
};

/** B2 time cubes: 3–5 hourglass cubes buried deep inside the shape; +5 s on bonus timer (capped). */
const timeMark: CellMarkDef = {
  id: 'time',
  optIn: true,
  pick({ level, grid, seed, mode, taken }) {
    if (mode !== 'bonus') return new Set();
    const depths = voxelDepths(grid);
    const available: { idx: number; depth: number }[] = [];
    let maxD = -1;
    for (const v of level.voxels) {
      const idx = grid.index(v.x, v.y, v.z);
      if (taken.has(idx)) continue;
      const d = depths[idx]!;
      if (d < 0) continue;
      available.push({ idx, depth: d });
      if (d > maxD) maxD = d;
    }
    if (available.length === 0) return new Set();

    const rng = new Rng((seed ^ 0x71ae) >>> 0);
    const target = Math.min(available.length, rng.int(BALANCE.bonus.minTimeCells, BALANCE.bonus.maxTimeCells));
    // Deep under the surface (depth >= 2 on large shapes, >= 1 on small) so players dig into them mid-run.
    const minDeep = Math.min(maxD, maxD >= 3 ? 2 : 1);
    const maxDeep = Math.max(minDeep, Math.ceil(maxD * 0.65));
    let pool = available.filter((c) => c.depth >= minDeep && c.depth <= maxDeep).map((c) => c.idx);
    if (pool.length < target) {
      pool = available
        .sort((a, b) => b.depth - a.depth || a.idx - b.idx)
        .slice(0, Math.min(available.length, Math.max(target * 2, Math.ceil(available.length * 0.2))))
        .map((c) => c.idx);
    }
    return new Set(rng.shuffle(pool).slice(0, target));
  },
  onDestroy(state, voxel) {
    if (state.timeLeftTicks === null) return;
    const before = state.timeLeftTicks;
    const after = Math.min(MAX_BONUS_TICKS, before + TIME_CUBE_TICKS);
    state.timeLeftTicks = after;
    state.events.push({ type: 'timeBonus', voxel, addedTicks: after - before });
  },
};

/** Picks up to `count` untaken cells, ensuring at least one exposed surface cell when available. */
function pickSpreadCells(
  level: Level,
  grid: VoxelGrid,
  taken: ReadonlySet<number>,
  count: number,
  rng: Rng,
): Set<number> {
  if (count <= 0) return new Set();
  const surface: number[] = [];
  const all: number[] = [];
  for (const v of level.voxels) {
    const idx = grid.index(v.x, v.y, v.z);
    if (taken.has(idx)) continue;
    all.push(idx);
    if (grid.isExposed(v.x, v.y, v.z)) surface.push(idx);
  }
  if (all.length === 0) return new Set();
  const picked = new Set<number>();
  if (surface.length > 0) {
    picked.add(surface[rng.int(0, surface.length - 1)]!);
  }
  const rest = rng.shuffle(all.filter((idx) => !picked.has(idx)));
  for (const idx of rest) {
    if (picked.size >= count) break;
    picked.add(idx);
  }
  return picked;
}

/** F1 resonance cubes: destroying one clears connected same-color 6-neighbours within Manhattan <= 2. */
const resonanceMark: CellMarkDef = {
  id: 'resonance',
  optIn: true,
  pick({ level, grid, seed, taken }) {
    const { cubesPerResonance, minResonanceCells, maxResonanceCells } = BALANCE.fun;
    const target = Math.min(
      level.voxels.length,
      Math.min(maxResonanceCells, Math.max(minResonanceCells, Math.round(level.voxels.length / cubesPerResonance))),
    );
    return pickSpreadCells(level, grid, taken, target, new Rng((seed ^ 0x7e50) >>> 0));
  },
  onDestroy(state, voxel) {
    const radius = BALANCE.fun.resonanceRadius;
    const { grid } = state;
    const originIdx = grid.index(voxel.x, voxel.y, voxel.z);
    const visited = new Set<number>([originIdx]);
    const queue: Vec3[] = [{ x: voxel.x, y: voxel.y, z: voxel.z }];
    const removed: Voxel[] = [];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      for (const [dx, dy, dz] of SIX_DIRS) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nz = cur.z + dz;
        if (!grid.inBounds(nx, ny, nz)) continue;
        if (Math.abs(nx - voxel.x) + Math.abs(ny - voxel.y) + Math.abs(nz - voxel.z) > radius) continue;
        const nIdx = grid.index(nx, ny, nz);
        if (visited.has(nIdx)) continue;
        if (grid.color(nx, ny, nz) !== voxel.color) continue;
        visited.add(nIdx);
        queue.push({ x: nx, y: ny, z: nz });
        removed.push({ x: nx, y: ny, z: nz, color: voxel.color });
      }
    }
    state.events.push({ type: 'resonance', center: voxel, removed });
    if (removed.length > 0) destroyCubes(state, removed, 'resonance');
  },
};

/** F2 drill cubes: destroying one bores a horizontal 1x1 tunnel (any color) along the denser X/Z axis. */
const drillMark: CellMarkDef = {
  id: 'drill',
  optIn: true,
  pick({ level, grid, seed, taken }) {
    const { cubesPerDrill, minDrillCells, maxDrillCells } = BALANCE.fun;
    const target = Math.min(
      level.voxels.length,
      Math.min(maxDrillCells, Math.max(minDrillCells, Math.round(level.voxels.length / cubesPerDrill))),
    );
    return pickSpreadCells(level, grid, taken, target, new Rng((seed ^ 0xd711) >>> 0));
  },
  onDestroy(state, voxel) {
    const { grid } = state;
    const { x: sx, z: sz } = grid.size;
    let xCount = 0;
    for (let x = 0; x < sx; x++) if (grid.has(x, voxel.y, voxel.z)) xCount++;
    let zCount = 0;
    for (let z = 0; z < sz; z++) if (grid.has(voxel.x, voxel.y, z)) zCount++;
    const axis: 'x' | 'z' = xCount >= zCount ? 'x' : 'z';
    const limit = axis === 'x' ? sx : sz;
    const originCoord = axis === 'x' ? voxel.x : voxel.z;

    let minC = originCoord;
    let maxC = originCoord;
    for (let c = 0; c < limit; c++) {
      const has = axis === 'x' ? grid.has(c, voxel.y, voxel.z) : grid.has(voxel.x, voxel.y, c);
      if (has) {
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
    const forward = originCoord - minC <= maxC - originCoord;
    const fromC = forward ? minC : maxC;
    const toC = forward ? maxC : minC;
    const stepDir = forward ? 1 : -1;

    const removed: Voxel[] = [];
    for (let c = fromC; forward ? c <= toC : c >= toC; c += stepDir) {
      const x = axis === 'x' ? c : voxel.x;
      const z = axis === 'z' ? c : voxel.z;
      const color = grid.color(x, voxel.y, z);
      if (color !== undefined) removed.push({ x, y: voxel.y, z, color });
    }
    const start: Vec3 = axis === 'x' ? { x: fromC, y: voxel.y, z: voxel.z } : { x: voxel.x, y: voxel.y, z: fromC };
    const end: Vec3 = axis === 'x' ? { x: toC, y: voxel.y, z: voxel.z } : { x: voxel.x, y: voxel.y, z: toC };
    state.events.push({ type: 'drill', center: voxel, axis, start, end, removed });
    if (removed.length > 0) destroyCubes(state, removed, 'drill');
  },
};

/** All kinds of marked cubes. Order = pick order (disjointness) and effect order on destroy. */
export const CELL_MARKS: readonly CellMarkDef[] = [
  rocketMark,
  coinMark,
  treasureMark,
  timeMark,
  resonanceMark,
  drillMark,
];

export type CellMarks = Record<CellMarkId, Set<number>>;

/**
 * Marked cells per kind at level start. `level.mechanics.marks`, when set, limits which kinds
 * are picked; without it every non-opt-in kind decides by itself (e.g. coins only in bonus mode).
 */
export function pickCellMarks(
  level: Level,
  grid: VoxelGrid,
  seed: number,
  mode: GameMode,
  blocked?: ReadonlySet<number>,
): CellMarks {
  const allowed = level.mechanics?.marks;
  const taken = blocked && blocked.size > 0 ? new Set<number>(blocked) : new Set<number>();
  const marks = {} as CellMarks;
  for (const def of CELL_MARKS) {
    const enabled = allowed ? allowed.includes(def.id) : !def.optIn;
    const cells = enabled ? def.pick({ level, grid, seed, mode, taken }) : new Set<number>();
    for (const i of cells) taken.add(i);
    marks[def.id] = cells;
  }
  return marks;
}

/** Runs the destroy effect of every mark on grid cell `index`, consuming the marks. */
export function triggerCellMarks(
  state: GameState,
  index: number,
  voxel: Voxel,
  cause: DestroyCause = 'shot',
  batch?: DestroyBatch,
): void {
  for (const def of CELL_MARKS) {
    if (state.marks[def.id].delete(index)) def.onDestroy(state, voxel, cause, batch);
  }
}
