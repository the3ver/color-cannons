import { BALANCE } from './balance';
import type { GameMode, GameState } from './game';
import type { VoxelGrid } from './grid';
import { Rng } from './rng';
import type { CellMarkId, Level, Voxel } from './types';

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
  /** Grid indices carrying this mark at level start. Deterministic: use `Rng` with a kind-specific salt. */
  pick(ctx: MarkPickContext): Set<number>;
  /** A marked cube was destroyed (shot, explosion or decay). The mark is already gone from `state.marks`. */
  onDestroy(state: GameState, voxel: Voxel): void;
}

/** Rocket cubes: normal mode uses min(MAX_ROCKET_CELLS, round(cubes / CUBES_PER_ROCKET)), bonus mode spawns more for chains. */
const rocketMark: CellMarkDef = {
  id: 'rocket',
  pick({ level, grid, seed, mode, taken }) {
    if (mode === 'rockets-only') return new Set();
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
  /** The rocket goes into the inventory. */
  onDestroy(state, voxel) {
    if (state.mode === 'rockets-only') return;
    state.inventory.rocket++;
    state.events.push({ type: 'itemFound', item: 'rocket', voxel });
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
  onDestroy(state, voxel) {
    state.bonusCoinsCollected++;
    state.events.push({ type: 'coinFound', voxel });
  },
};

/** All kinds of marked cubes. Order = pick order (disjointness) and effect order on destroy. */
export const CELL_MARKS: readonly CellMarkDef[] = [rocketMark, coinMark];

export type CellMarks = Record<CellMarkId, Set<number>>;

/**
 * Marked cells per kind at level start. `level.mechanics.marks`, when set, limits which kinds
 * are picked; without it every kind decides by itself (e.g. coins only in bonus mode).
 */
export function pickCellMarks(level: Level, grid: VoxelGrid, seed: number, mode: GameMode): CellMarks {
  const allowed = level.mechanics?.marks;
  const taken = new Set<number>();
  const marks = {} as CellMarks;
  for (const def of CELL_MARKS) {
    const cells = allowed && !allowed.includes(def.id) ? new Set<number>() : def.pick({ level, grid, seed, mode, taken });
    for (const i of cells) taken.add(i);
    marks[def.id] = cells;
  }
  return marks;
}

/** Runs the destroy effect of every mark on grid cell `index`, consuming the marks. */
export function triggerCellMarks(state: GameState, index: number, voxel: Voxel): void {
  for (const def of CELL_MARKS) {
    if (state.marks[def.id].delete(index)) def.onDestroy(state, voxel);
  }
}
