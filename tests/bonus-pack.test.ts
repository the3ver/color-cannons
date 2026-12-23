import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import {
  BONUS_TICKS,
  CHAIN_ROCKET_TICKS,
  COIN_CHAIN_TICKS,
  MAX_BONUS_TICKS,
  ROCKET_TICKS,
  TIME_CUBE_TICKS,
  coinChainMultiplier,
  createGame,
  destroyCubes,
  step,
  useItem,
} from '../src/core/game';
import { type VoxelGrid, voxelDepths } from '../src/core/grid';
import type { ColorId, Level, LevelMechanics, Voxel } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { WORLDS, worldForLevel } from '../src/levels/worlds';

function makeBonusCube(n = 9, mechanics?: LevelMechanics): Level {
  const voxels: Voxel[] = [];
  for (let y = 0; y < n; y++) {
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        voxels.push({ x, y, z, color: ((x + y + z) % 4) as ColorId });
      }
    }
  }
  return {
    format: 1,
    id: 950,
    name: 'Bonus-Test',
    kind: 'bonus',
    size: { x: n, y: n, z: n },
    voxels,
    seed: 4242,
    ...(mechanics ? { mechanics } : {}),
  };
}

function decode(grid: VoxelGrid, idx: number): Voxel {
  const sx = grid.size.x;
  const sxz = sx * grid.size.z;
  const y = Math.floor(idx / sxz);
  const rest = idx - y * sxz;
  const z = Math.floor(rest / sx);
  const x = rest - z * sx;
  return { x, y, z, color: grid.color(x, y, z)! };
}

describe('B1: coin chain multiplier', () => {
  it('ramps x1 -> x2 -> x3 within 2 s window and resets after expiry', () => {
    const level = makeBonusCube(7, { marks: ['coin'], coinChain: true });
    const state = createGame(level);
    const coins = [...state.marks.coin].slice(0, 5).map((i) => decode(state.grid, i));
    expect(coins).toHaveLength(5);

    // 1st pickup: x1 (+1)
    destroyCubes(state, [coins[0]!]);
    expect(coinChainMultiplier(state)).toBe(1);
    expect(state.bonusCoinsCollected).toBe(1);
    expect(state.coinChainTicks).toBe(COIN_CHAIN_TICKS);

    // 2nd pickup within window: x2 (+2 -> total 3)
    for (let i = 0; i < COIN_CHAIN_TICKS - 5; i++) step(state);
    destroyCubes(state, [coins[1]!]);
    expect(coinChainMultiplier(state)).toBe(2);
    expect(state.bonusCoinsCollected).toBe(3);

    // 3rd pickup within window: x3 (+3 -> total 6)
    for (let i = 0; i < 30; i++) step(state);
    destroyCubes(state, [coins[2]!]);
    expect(coinChainMultiplier(state)).toBe(3);
    expect(state.bonusCoinsCollected).toBe(6);

    // 4th pickup stays capped at x3 (+3 -> total 9)
    destroyCubes(state, [coins[3]!]);
    expect(coinChainMultiplier(state)).toBe(3);
    expect(state.bonusCoinsCollected).toBe(9);

    // Let the 2 s window expire completely -> resets to x1
    for (let i = 0; i < COIN_CHAIN_TICKS; i++) step(state);
    expect(state.coinChainTicks).toBe(0);
    expect(state.coinChainCount).toBe(0);
    expect(coinChainMultiplier(state)).toBe(1);

    // Next pickup starts fresh at x1 (+1 -> total 10)
    destroyCubes(state, [coins[4]!]);
    expect(coinChainMultiplier(state)).toBe(1);
    expect(state.bonusCoinsCollected).toBe(10);
  });

  it('counts multiple coins in a single destroyCubes call as one chain step', () => {
    const level = makeBonusCube(7, { marks: ['coin'], coinChain: true });
    const state = createGame(level);
    const coins = [...state.marks.coin].slice(0, 6).map((i) => decode(state.grid, i));
    expect(coins).toHaveLength(6);

    // 4 coins in one explosion/batch -> only step 1 (x1), so +4 coins total (not 1+2+3+3).
    destroyCubes(state, coins.slice(0, 4), 'explosion');
    expect(state.coinChainCount).toBe(1);
    expect(coinChainMultiplier(state)).toBe(1);
    expect(state.bonusCoinsCollected).toBe(4);

    // Next batch of 2 coins within 2 s -> step 2 (x2), so +4 coins -> total 8.
    destroyCubes(state, coins.slice(4, 6), 'explosion');
    expect(state.coinChainCount).toBe(2);
    expect(coinChainMultiplier(state)).toBe(2);
    expect(state.bonusCoinsCollected).toBe(8);
  });

  it('stays x1 when coinChain mechanic is off', () => {
    const level = makeBonusCube(7, { marks: ['coin'] });
    const state = createGame(level);
    const coins = [...state.marks.coin].slice(0, 3).map((i) => decode(state.grid, i));
    destroyCubes(state, coins);
    expect(state.bonusCoinsCollected).toBe(3);
    expect(coinChainMultiplier(state)).toBe(1);
  });
});

describe('B2: time cubes', () => {
  it('spawns 3-5 hourglass cubes deep inside the shape, extends timer by +5 s and respects cap', () => {
    const level = makeBonusCube(9, { marks: ['rocket', 'coin', 'time'] });
    const state = createGame(level);
    const state2 = createGame(level);
    expect([...state.marks.time]).toEqual([...state2.marks.time]);
    expect(state.marks.time.size).toBeGreaterThanOrEqual(BALANCE.bonus.minTimeCells);
    expect(state.marks.time.size).toBeLessThanOrEqual(BALANCE.bonus.maxTimeCells);

    // All time cubes sit deep inside the shape (depth >= 1) and are disjoint from other marks.
    const depths = voxelDepths(state.grid);
    for (const idx of state.marks.time) {
      expect(depths[idx]!).toBeGreaterThanOrEqual(1);
      expect(state.marks.rocket.has(idx)).toBe(false);
      expect(state.marks.coin.has(idx)).toBe(false);
    }

    // Destroying a time cube adds +5 s and emits timeBonus.
    state.timeLeftTicks = 1200;
    const [firstIdx, secondIdx] = [...state.marks.time];
    state.events.length = 0;
    destroyCubes(state, [decode(state.grid, firstIdx!)]);
    expect(state.timeLeftTicks).toBe(1200 + TIME_CUBE_TICKS);
    expect(state.events).toContainEqual(expect.objectContaining({ type: 'timeBonus', addedTicks: TIME_CUBE_TICKS }));

    // Cap at MAX_BONUS_TICKS (90 s)
    state.timeLeftTicks = MAX_BONUS_TICKS - 60;
    state.events.length = 0;
    destroyCubes(state, [decode(state.grid, secondIdx!)]);
    expect(state.timeLeftTicks).toBe(MAX_BONUS_TICKS);
    expect(state.events).toContainEqual(expect.objectContaining({ type: 'timeBonus', addedTicks: 60 }));
  });
});

describe('B3: chain rockets', () => {
  it('triggers deterministic delayed follow-up explosions (0.2 s) and preserves remaining == grid.count', () => {
    const level = makeBonusCube(9, { marks: ['rocket'], chainRockets: true });
    const state = createGame(level);
    // Place a deterministic 3-rocket chain: A(2,4,4) -> B(4,4,4) -> C(6,4,4), each distance 2 (within EXPLOSION_RADIUS=2).
    const idxB = state.grid.index(4, 4, 4);
    const idxC = state.grid.index(6, 4, 4);
    state.rocketCells = new Set([idxB, idxC]);
    state.inventory.rocket = 1;

    expect(useItem(state, 'rocket', { x: 2, y: 4, z: 4 })).toBe(true);

    const explosionTicks: { tick: number; x: number; y: number; z: number }[] = [];
    for (let i = 0; i < ROCKET_TICKS + CHAIN_ROCKET_TICKS * 3; i++) {
      state.events.length = 0;
      step(state);
      for (const e of state.events) {
        if (e.type === 'explosion') {
          explosionTicks.push({ tick: state.tick, x: e.center.x, y: e.center.y, z: e.center.z });
          expect(state.remaining.reduce((a, b) => a + b, 0)).toBe(state.grid.count);
        }
      }
    }

    expect(explosionTicks).toEqual([
      { tick: ROCKET_TICKS, x: 2, y: 4, z: 4 },
      { tick: ROCKET_TICKS + CHAIN_ROCKET_TICKS, x: 4, y: 4, z: 4 },
      { tick: ROCKET_TICKS + CHAIN_ROCKET_TICKS * 2, x: 6, y: 4, z: 4 },
    ]);
    // Both chained rockets still went into inventory as usual (started with 1, spent 1, found 2 -> 2).
    expect(state.inventory.rocket).toBe(2);
    expect(state.pendingExplosions).toHaveLength(0);
    expect(state.remaining.reduce((a, b) => a + b, 0)).toBe(state.grid.count);
  });

  it('does not chain on normal shot or when chainRockets is disabled', () => {
    const levelOn = makeBonusCube(7, { marks: ['rocket'], chainRockets: true });
    const s1 = createGame(levelOn);
    const v = decode(s1.grid, s1.grid.index(3, 3, 3));
    s1.rocketCells = new Set([s1.grid.index(3, 3, 3)]);
    destroyCubes(s1, [v], 'shot');
    expect(s1.pendingExplosions).toHaveLength(0);
    expect(s1.inventory.rocket).toBe(1);

    const levelOff = makeBonusCube(7, { marks: ['rocket'] });
    const s2 = createGame(levelOff);
    const idxB = s2.grid.index(4, 3, 3);
    s2.rocketCells = new Set([idxB]);
    s2.inventory.rocket = 1;
    expect(useItem(s2, 'rocket', { x: 2, y: 3, z: 3 })).toBe(true);
    for (let i = 0; i < ROCKET_TICKS + CHAIN_ROCKET_TICKS + 2; i++) step(s2);
    expect(s2.pendingExplosions).toHaveLength(0);
    expect(s2.inventory.rocket).toBe(1);
  });
});

describe('B4: treasure core', () => {
  it('bundles 8-12 gold cubes at max depth with double coin value (stacking with B1)', () => {
    const level = makeBonusCube(9, { marks: ['rocket', 'coin', 'treasure'], coinChain: true });
    const state = createGame(level);
    expect(state.marks.treasure.size).toBeGreaterThanOrEqual(BALANCE.bonus.minTreasureCells);
    expect(state.marks.treasure.size).toBeLessThanOrEqual(BALANCE.bonus.maxTreasureCells);

    // Every treasure cube is deep (includes max depth) and forms a single connected cluster.
    const depths = voxelDepths(state.grid);
    let maxD = 0;
    for (let i = 0; i < depths.length; i++) if (depths[i]! > maxD) maxD = depths[i]!;
    const treasureDepths = [...state.marks.treasure].map((i) => depths[i]!);
    expect(Math.max(...treasureDepths)).toBe(maxD);
    expect(Math.min(...treasureDepths)).toBeGreaterThanOrEqual(Math.max(1, maxD - 1));

    // Check 6-connected cluster
    const set = state.marks.treasure;
    const first = [...set][0]!;
    const visited = new Set<number>([first]);
    const q = [first];
    while (q.length > 0) {
      const cur = decode(state.grid, q.shift()!);
      for (const [dx, dy, dz] of [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
      ] as const) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nz = cur.z + dz;
        if (!state.grid.inBounds(nx, ny, nz)) continue;
        const ni = state.grid.index(nx, ny, nz);
        if (set.has(ni) && !visited.has(ni)) {
          visited.add(ni);
          q.push(ni);
        }
      }
    }
    expect(visited.size).toBe(set.size);

    // Double coin value + B1 chain on consecutive hits: 1st = 2*1 (2), 2nd = 2*2 (4 -> 6), 3rd = 2*3 (6 -> 12).
    const picks = [...set].slice(0, 3).map((i) => decode(state.grid, i));
    for (const v of picks) destroyCubes(state, [v]);
    expect(state.bonusCoinsCollected).toBe(2 + 4 + 6);
  });
});

describe('shipped bonus levels (L15, 26, 39, 49, 61, 73, 81, 96)', () => {
  const BONUS_IDS = LEVEL_SPECS.filter((s) => s.kind === 'bonus').map((s) => s.id);

  it('distributes B1-B4 across the 8 bonus levels (L15 only the coin chain, then >= 2 per world from world 2) and never all 4 at once', () => {
    expect(BONUS_IDS).toEqual(expect.arrayContaining([15, 26, 39, 49, 61, 73, 81, 96, 107, 119]));

    const byWorld = new Map<number, Set<string>>();
    const allSeen = new Set<string>();

    for (const id of BONUS_IDS) {
      const lvl = getLevel(id)!;
      const m = lvl.mechanics;
      expect(m, `L${id} mechanics`).toBeDefined();
      const active = new Set<string>();
      if (m?.coinChain) active.add('B1');
      if (m?.marks?.includes('time')) active.add('B2');
      if (m?.chainRockets) active.add('B3');
      if (m?.marks?.includes('treasure')) active.add('B4');

      // Frank 2026-12-18: first bonus level teaches only the coin chain; time cubes follow in the next one.
      if (id === 15) expect([...active], 'L15 only B1').toEqual(['B1']);
      else expect(active.size, `L${id} active mechanics`).toBeGreaterThanOrEqual(2);
      expect(active.size, `L${id} not all 4 at once`).toBeLessThan(4);

      const w = worldForLevel(id).id;
      if (!byWorld.has(w)) byWorld.set(w, new Set());
      for (const k of active) {
        byWorld.get(w)!.add(k);
        allSeen.add(k);
      }

      // Runtime marks spawn as configured and stay disjoint.
      const s = createGame(lvl);
      expect(s.timeLeftTicks).toBe(BONUS_TICKS);
      expect(s.marks.rocket.size > 0, `L${id} rocket cubes only in world 4`).toBe(w === 4);
      expect(s.marks.coin.size).toBeGreaterThan(0);
      if (active.has('B2')) expect(s.marks.time.size).toBeGreaterThanOrEqual(BALANCE.bonus.minTimeCells);
      else expect(s.marks.time.size).toBe(0);
      if (active.has('B4')) expect(s.marks.treasure.size).toBeGreaterThanOrEqual(BALANCE.bonus.minTreasureCells);
      else expect(s.marks.treasure.size).toBe(0);
    }

    expect(allSeen).toEqual(new Set(['B1', 'B2', 'B3', 'B4']));
    expect(byWorld.get(1)).toEqual(new Set(['B1']));
    for (const w of WORLDS.filter((world) => world.id >= 2)) {
      expect(byWorld.get(w.id)?.size, `World ${w.id} has >= 2 bonus mechanics`).toBeGreaterThanOrEqual(2);
    }
  });
});
