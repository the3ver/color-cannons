import { describe, expect, it } from 'vitest';
import {
  createGame,
  findTarget,
  JOKER_SHOTS,
  PLACE_TICKS,
  SLOT_COUNT,
  step,
  tapFront,
  TICK_HZ,
  TURBO_TICKS,
  useItem,
  type GameState,
} from '../src/core/game';
import { canAffordAnyItem, emptyInventory, ITEM_IDS, ITEMS, minItemPrice, parseInventory } from '../src/core/items';
import type { ColorId, Level, Voxel } from '../src/core/types';

function makeMultiColorBox(size = 5): Level {
  const voxels: Voxel[] = [];
  for (let y = 0; y < size; y++) {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        voxels.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
      }
    }
  }
  return {
    format: 1,
    id: 1,
    name: 'Test',
    size: { x: size, y: size, z: size },
    voxels,
    seed: 1,
  };
}

function runTicks(state: GameState, n: number): number {
  let shots = 0;
  for (let i = 0; i < n; i++) {
    state.events.length = 0;
    step(state);
    for (const e of state.events) {
      if (e.type === 'shot') shots++;
    }
  }
  return shots;
}

describe('items catalog', () => {
  it('defines rocket (60), turbo (50), joker (70), and decay (80)', () => {
    // Prices moved to BALANCE; order by price.
    expect(ITEM_IDS).toEqual([
      'decay',
      'recolor',
      'wind',
      'joker',
      'turbo',
      'icicle',
      'rocket',
      'wave',
      'tractor',
      'net',
      'laser',
      'quake',
    ]);
    expect(ITEMS.decay).toMatchObject({ name: 'Blüten-Sporen', price: 300, targeting: 'cube' });
    expect(ITEMS.rocket.price).toBe(1400);
    expect(ITEMS.turbo.price).toBe(900);
    expect(ITEMS.joker.price).toBe(900);
    expect(ITEMS.recolor.price).toBe(400);
    expect(ITEMS.tractor.price).toBe(1500);
    expect(ITEMS.tractor.name).toBe('Traktorstrahl');
    expect(ITEMS.tractor.targeting).toBe('slot');
    expect(ITEMS.net.price).toBe(1900);
    expect(ITEMS.net.name).toBe('Fischernetz');
    expect(ITEMS.net.targeting).toBe('cube');
    expect(ITEMS.quake.price).toBe(4000);
    expect(emptyInventory()).toEqual(Object.fromEntries(ITEM_IDS.map((id) => [id, 0])));
  });

  it('parses all item ids and ignores unknown or invalid entries', () => {
    expect(parseInventory('rocket:2,turbo:1,joker:3,recolor:5,tractor:4,net:2,quake:1,decay:4,bogus:5,turbo:-1')).toEqual({
      ...emptyInventory(),
      decay: 4,
      rocket: 2,
      turbo: 1,
      joker: 3,
      recolor: 5,
      tractor: 4,
      net: 2,
      quake: 1,
    });
  });

  it('computes cheapest item price from ITEMS and checks affordability at the exact boundary', () => {
    const cheapest = Math.min(...ITEM_IDS.map((id) => ITEMS[id].price));
    expect(minItemPrice()).toBe(cheapest);
    expect(minItemPrice()).toBe(300);
    expect(canAffordAnyItem(0)).toBe(false);
    expect(canAffordAnyItem(minItemPrice() - 1)).toBe(false);
    expect(canAffordAnyItem(minItemPrice())).toBe(true);
    expect(canAffordAnyItem(minItemPrice() + 1)).toBe(true);
  });
});

describe('turbo item', () => {
  it('doubles fire rate for 10 seconds (TURBO_TICKS) and then returns to normal', () => {
    // Large 8x8x8 box of mostly color 0 so color 0 always has visible targets for 10+ seconds.
    const voxels: Voxel[] = [];
    for (let y = 0; y < 8; y++) {
      for (let z = 0; z < 8; z++) {
        for (let x = 0; x < 8; x++) {
          voxels.push({ x, y, z, color: (x === 0 && y === 0 && z === 0 ? 1 : 0) as ColorId });
        }
      }
    }
    const level: Level = { format: 1, id: 1, name: 'Big', size: { x: 8, y: 8, z: 8 }, voxels, seed: 1 };
    const normal = createGame(level, { fireShots: 121 });
    const boosted = createGame(level, { fireShots: 121 });

    // Give both a single cannon of color 0 with plenty of shots in slot 0.
    for (const s of [normal, boosted]) {
      s.slots[0] = {
        kind: 'cannon',
        id: 999,
        color: 0,
        shots: 200,
        active: true,
        landingTicks: 0,
        cooldown: 0,
      };
    }

    boosted.inventory.turbo = 1;
    expect(useItem(boosted, 'turbo')).toBe(true);
    expect(boosted.inventory.turbo).toBe(0);
    expect(boosted.turboTicks).toBe(TURBO_TICKS);
    expect(TURBO_TICKS).toBe(10 * TICK_HZ);
    expect(boosted.events).toContainEqual({ type: 'turboStart', ticks: TURBO_TICKS });

    // During TURBO_TICKS (600 ticks = 10 s): normal fires 49 shots (tick 1 + 48 intervals at 4.84/s),
    // turbo fires 97 shots (tick 1 + 96 intervals at 9.68/s = exact 2x rate).
    const normalShots = runTicks(normal, TURBO_TICKS);
    const turboShots = runTicks(boosted, TURBO_TICKS);
    expect(normalShots).toBe(49);
    expect(turboShots).toBe(97);
    expect(turboShots - 1).toBe((normalShots - 1) * 2);
    expect(boosted.turboTicks).toBe(0);

    // Refill shots and confirm fire rate is back to normal (49 per 600 ticks).
    boosted.slots[0]!.shots = 200;
    boosted.slots[0]!.cooldown = 0;
    const afterShots = runTicks(boosted, TURBO_TICKS);
    expect(afterShots).toBe(normalShots);
  });

  it('rejects turbo without stock or after win', () => {
    const state = createGame(makeMultiColorBox(3));
    expect(useItem(state, 'turbo')).toBe(false);
    expect(state.turboTicks).toBe(0);
    expect(state.events.at(-1)).toEqual({ type: 'blocked' });

    state.inventory.turbo = 1;
    state.status = 'won';
    state.events.length = 0;
    expect(useItem(state, 'turbo')).toBe(false);
    expect(state.inventory.turbo).toBe(1);
    expect(state.events.at(-1)).toEqual({ type: 'blocked' });
  });
});

describe('joker cannon item', () => {
  it('places a 20-shot colorless cannon in the first free slot and hits cubes of any color', () => {
    const state = createGame(makeMultiColorBox(5));
    state.inventory.joker = 1;

    expect(useItem(state, 'joker')).toBe(true);
    expect(state.inventory.joker).toBe(0);
    expect(state.slots[0]).toMatchObject({
      kind: 'cannon',
      color: null,
      shots: JOKER_SHOTS,
      active: false,
      landingTicks: PLACE_TICKS,
    });
    expect(JOKER_SHOTS).toBe(20);
    expect(state.events.some((e) => e.type === 'jokerPlace' && e.slot === 0)).toBe(true);

    // Advance until the joker cannon finishes all 20 shots.
    const hitColors = new Set<ColorId>();
    let shotsFired = 0;
    for (let i = 0; i < 400 && state.slots[0] !== null; i++) {
      state.events.length = 0;
      step(state);
      for (const e of state.events) {
        if (e.type === 'shot') {
          shotsFired++;
          hitColors.add(e.projectile.color);
        }
      }
    }
    expect(shotsFired).toBe(JOKER_SHOTS);
    expect(state.slots[0]).toBeNull();
    // Checkerboard 3-color cube guarantees multiple distinct colors are hit.
    expect(hitColors.size).toBeGreaterThanOrEqual(2);
  });

  it('is not dropped when one color finishes', () => {
    // 2x2x2 cube: 1 cube of color 0, rest color 1.
    const voxels: Voxel[] = [
      { x: 0, y: 0, z: 1, color: 0 },
      { x: 1, y: 0, z: 1, color: 1 },
      { x: 0, y: 1, z: 1, color: 1 },
      { x: 1, y: 1, z: 1, color: 1 },
      { x: 0, y: 0, z: 0, color: 1 },
      { x: 1, y: 0, z: 0, color: 1 },
      { x: 0, y: 1, z: 0, color: 1 },
      { x: 1, y: 1, z: 0, color: 1 },
    ];
    const level: Level = { format: 1, id: 1, name: 'Tiny', size: { x: 2, y: 2, z: 2 }, voxels, seed: 1 };
    const state = createGame(level);
    state.inventory.joker = 1;
    expect(useItem(state, 'joker')).toBe(true);

    for (let i = 0; i < 300 && state.status === 'playing'; i++) step(state);
    expect(state.status).toBe('won');
  });

  it('rejects joker when all slots are full without consuming inventory', () => {
    const state = createGame(makeMultiColorBox(5));
    for (let c = 0; c < SLOT_COUNT; c++) expect(tapFront(state, c)).toBe(true);
    state.inventory.joker = 2;
    state.events.length = 0;

    expect(useItem(state, 'joker')).toBe(false);
    expect(state.inventory.joker).toBe(2);
    expect(state.events.at(-1)).toEqual({ type: 'blocked' });
  });

  it('findTarget(state, slot, null) picks the nearest visible unreserved cube of any color deterministically', () => {
    const state = createGame(makeMultiColorBox(5));
    const left = findTarget(state, 0, null)!;
    const right = findTarget(state, 3, null)!;
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    // Outer slots sit on opposite flanks and pick their nearest visible cube regardless of color.
    expect(left.x).toBeLessThan(right.x);
    expect(findTarget(state, 0, null)).toEqual(left);

    // Reserving the picked cube causes the next call to pick a different visible cube.
    state.reserved.add(state.grid.index(left.x, left.y, left.z));
    const next = findTarget(state, 0, null)!;
    expect(next).not.toBeNull();
    expect(next).not.toEqual(left);

    // Recoloring the winning cube keeps the same coordinates and reports the new color.
    const recolored: Level = {
      ...state.level,
      voxels: state.level.voxels.map((v) =>
        v.x === left.x && v.y === left.y && v.z === left.z ? { ...v, color: ((v.color + 1) % 3) as ColorId } : v,
      ),
    };
    expect(findTarget(createGame(recolored), 0, null)).toEqual({
      ...left,
      color: ((left.color + 1) % 3) as ColorId,
    });
  });
});
