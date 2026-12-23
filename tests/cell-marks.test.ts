import { describe, expect, it } from 'vitest';
import { CELL_MARKS, pickCellMarks } from '../src/core/cell-marks';
import { createGame, destroyCubes, launchDecay, step, tapFront, useItem, type GameState } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { generateLevel } from '../src/levels/generator';
import { MARK_FX } from '../src/render/mark-fx';

function block(n = 5): Level {
  const v: Voxel[] = [];
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++) for (let z = 0; z < n; z++) v.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
  return { format: 1, id: 1, name: 't', size: { x: n, y: n, z: n }, voxels: v, seed: 7 };
}

function bonusLevel(): Level {
  const spec = LEVEL_SPECS.find((s) => s.kind === 'bonus')!;
  return getLevel(spec.id)!;
}

describe('cell-mark registry', () => {
  it('has unique ids, each with a marker look', () => {
    const ids = CELL_MARKS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(MARK_FX).sort()).toEqual([...ids].sort());
  });

  it('createGame stores the picked marks; rocketCells/coinCells alias them', () => {
    const lvl = bonusLevel();
    const s = createGame(lvl);
    const picked = pickCellMarks(lvl, VoxelGrid.fromLevel(lvl), lvl.seed, 'bonus');
    expect([...s.marks.rocket]).toEqual([...picked.rocket]);
    expect([...s.marks.coin]).toEqual([...picked.coin]);
    expect(s.rocketCells).toBe(s.marks.rocket);
    expect(s.coinCells).toBe(s.marks.coin);
    const replaced = new Set([1, 2]);
    s.rocketCells = replaced;
    expect(s.marks.rocket).toBe(replaced);
  });

  it('level.mechanics.marks limits the picked kinds', () => {
    const lvl = bonusLevel();
    expect(createGame({ ...lvl, mechanics: { marks: ['rocket', 'coin'] } }).rocketCells.size).toBeGreaterThan(0);
    const none = createGame({ ...lvl, mechanics: { marks: [] } });
    expect(none.rocketCells.size).toBe(0);
    expect(none.coinCells.size).toBe(0);
    const coinsOnly = createGame({ ...lvl, mechanics: { marks: ['coin'] } });
    expect(coinsOnly.rocketCells.size).toBe(0);
    expect(coinsOnly.coinCells.size).toBeGreaterThan(0);
  });

  it('a level without mechanics keeps default marks', () => {
    const lvl = getLevel(6)!;
    expect(lvl.mechanics).toBeUndefined();
    // Rocket cubes are opt-in (volcano world only), coins belong to bonus mode: nothing is marked here.
    expect(createGame(lvl).rocketCells.size).toBe(0);
    expect(createGame({ ...lvl, mechanics: { marks: ['rocket'] } }).rocketCells.size).toBeGreaterThan(0);
  });

  it('generator passes spec.mechanics through and leaves it out otherwise', () => {
    const spec = LEVEL_SPECS[0]!;
    expect(generateLevel(spec).mechanics).toBeUndefined();
    expect(generateLevel({ ...spec, mechanics: { marks: ['rocket'] } }).mechanics).toEqual({ marks: ['rocket'] });
  });
});

describe('single destroy path triggers marks', () => {
  function withMark(s: GameState, v: Voxel): void {
    s.rocketCells = new Set([s.grid.index(v.x, v.y, v.z)]);
  }

  it('shot hit', () => {
    const s = createGame(block());
    s.inventory.rocket = 0;
    expect(tapFront(s, 0)).toBe(true);
    // Mark every cube so the first hit is a marked one.
    s.rocketCells = new Set(block().voxels.map((v) => s.grid.index(v.x, v.y, v.z)));
    for (let i = 0; i < 200 && !s.events.some((e) => e.type === 'hit'); i++) step(s);
    const hit = s.events.find((e) => e.type === 'hit');
    const found = s.events.find((e) => e.type === 'itemFound');
    expect(hit).toBeDefined();
    expect(found).toBeDefined();
    expect(s.events.indexOf(hit!)).toBeLessThan(s.events.indexOf(found!));
    expect(s.inventory.rocket).toBe(1);
  });

  it('explosion', () => {
    const s = createGame(block());
    const v = { x: 2, y: 4, z: 2, color: 0 as ColorId };
    withMark(s, { ...v, x: 2, y: 3 });
    s.inventory.rocket = 1;
    expect(useItem(s, 'rocket', v)).toBe(true);
    for (let i = 0; i < 60 && !s.events.some((e) => e.type === 'explosion'); i++) step(s);
    expect(s.events.some((e) => e.type === 'itemFound')).toBe(true);
    expect(s.rocketCells.size).toBe(0);
  });

  it('decay', () => {
    const s = createGame(block());
    const v = { x: 2, y: 4, z: 2, color: 0 as ColorId };
    withMark(s, v);
    expect(launchDecay(s, v)).toBe(true);
    let found = false;
    for (let i = 0; i < 300 && !found; i++) {
      s.events = [];
      step(s);
      found = s.events.some((e) => e.type === 'itemFound');
      if (found) expect(s.events.some((e) => e.type === 'decay')).toBe(true);
    }
    expect(found).toBe(true);
  });
});

describe('review nits', () => {
  it('destroyCubes skips cubes already gone (no double remaining count)', () => {
    const s = createGame(block());
    const v = { x: 2, y: 4, z: 2, color: s.grid.color(2, 4, 2)! };
    const before = s.remaining[v.color]!;
    destroyCubes(s, [v, v]);
    destroyCubes(s, [v]);
    expect(s.remaining[v.color]).toBe(before - 1);
    expect(s.remaining.reduce((a, b) => a + b, 0)).toBe(s.grid.count);
  });

  it('every CellMarkDef.pick respects ctx.taken', () => {
    const lvl = bonusLevel();
    const grid = VoxelGrid.fromLevel(lvl);
    const all = lvl.voxels.map((v) => grid.index(v.x, v.y, v.z));
    // Everything except 40 cells is taken.
    const taken = new Set(all.slice(40));
    for (const def of CELL_MARKS) {
      const cells = def.pick({ level: lvl, grid, seed: lvl.seed, mode: 'bonus', taken });
      for (const i of cells) expect(taken.has(i), `${def.id} picked taken cell ${i}`).toBe(false);
    }
  });
});
