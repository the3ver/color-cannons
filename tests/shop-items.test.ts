import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { botAct, newBotMemory } from '../src/core/bot';
import {
  colorQuake,
  colorsInPlay,
  createGame,
  QUAKE_TICKS,
  recolorCannon,
  step,
  tapFront,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import { ITEM_IDS, ITEMS, canAffordAnyItem, minItemPrice } from '../src/core/items';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { WORLDS } from '../src/levels/worlds';
import { itemUnlocked, itemWorldExists, unlockedItemIds, unlockWorldStart } from '../src/ui/shop-unlock';

function level(voxels: Voxel[], size = { x: 6, y: 6, z: 6 }, kind: Level['kind'] = 'fun'): Level {
  return { format: 1, id: 1, name: 'shop', size, voxels, seed: 11, kind };
}

/** 6x6x6 block with the colors in stripes by x. */
function stripes(colors: ColorId[] = [0, 1, 2]): Level {
  const v: Voxel[] = [];
  for (let x = 0; x < 6; x++)
    for (let y = 0; y < 6; y++) for (let z = 0; z < 6; z++) v.push({ x, y, z, color: colors[x % colors.length]! });
  return level(v);
}

function run(s: GameState, ticks: number): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < ticks && s.status === 'playing'; i++) {
    step(s);
    out.push(...s.events);
    s.events.length = 0;
  }
  return out;
}

function cannonsOf(s: GameState, color: ColorId): number {
  return [...s.deck, ...s.rows[0], ...s.rows[1], ...s.slots].filter((c) => c?.kind === 'cannon' && c.color === color).length;
}

describe('shop prices and unlocks (data)', () => {
  it('prices follow the Shop C table and the shop lists items by price', () => {
    expect(BALANCE.items.prices).toEqual({
      turbo: 150,
      rocket: 180,
      joker: 220,
      recolor: 250,
      tractor: 300,
      net: 400,
      quake: 2000,
      decay: 300,
      wind: 600,
      icicle: 1000,
      wave: 1500,
      laser: 2200,
    });
    const prices = ITEM_IDS.map((id) => ITEMS[id].price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('every item unlocks with the first level of its world, read from WORLDS', () => {
    expect(ITEM_IDS.map((id) => [id, ITEMS[id].unlockWorld])).toEqual([
      ['turbo', 2],
      ['rocket', 1],
      ['joker', 1],
      ['recolor', 2],
      ['tractor', 6],
      ['decay', 0],
      ['net', 5],
      ['wind', 0],
      ['icicle', 0],
      ['wave', 0],
      ['quake', 3],
      ['laser', 0],
    ]);
    for (const id of ITEM_IDS) {
      if (itemWorldExists(id)) expect(unlockWorldStart(id)).toBe(WORLDS[ITEMS[id].unlockWorld - 1]!.start);
    }
  });

  it('Traktorstrahl unlocks with the first level of world 6 (126), never before the world exists', () => {
    const open = (upTo: number) => (id: number) => id <= upTo;
    if (itemWorldExists('tractor')) {
      expect(unlockWorldStart('tractor')).toBe(126);
      expect(itemUnlocked('tractor', open(125))).toBe(false);
      expect(itemUnlocked('tractor', open(126))).toBe(true);
      expect(unlockedItemIds(open(126))).toEqual(['turbo', 'rocket', 'joker', 'recolor', 'tractor', 'net', 'quake']);
    } else {
      // Until world 6 (Weltraum) is in WORLDS the tractor beam stays out of the shop, whatever is open.
      expect(itemUnlocked('tractor', () => true)).toBe(false);
      expect(unlockedItemIds(() => true)).not.toContain('tractor');
    }
  });

  it('Fischernetz unlocks with the first level of world 5 (101), never before the world exists', () => {
    const open = (upTo: number) => (id: number) => id <= upTo;
    if (itemWorldExists('net')) {
      expect(unlockWorldStart('net')).toBe(101);
      expect(itemUnlocked('net', open(100))).toBe(false);
      expect(itemUnlocked('net', open(101))).toBe(true);
      expect(unlockedItemIds(open(101))).toEqual(['turbo', 'rocket', 'joker', 'recolor', 'net', 'quake']);
    } else {
      // Until world 5 (Korallenriff) is in WORLDS the net stays out of the shop, whatever is open.
      expect(itemUnlocked('net', () => true)).toBe(false);
      expect(unlockedItemIds(() => true)).not.toContain('net');
    }
  });

  it('world 1 sells rocket and joker, world 2 adds turbo and recolor, world 3 adds quake', () => {
    const open = (upTo: number) => (id: number) => id <= upTo;
    const ids = (upTo: number) => unlockedItemIds(open(upTo));
    expect(ids(1)).toEqual(['rocket', 'joker']);
    expect(ids(WORLDS[1]!.start - 1)).toEqual(['rocket', 'joker']);
    expect(ids(WORLDS[1]!.start)).toEqual(['turbo', 'rocket', 'joker', 'recolor']);
    expect(ids(WORLDS[2]!.start)).toEqual(['turbo', 'rocket', 'joker', 'recolor', 'quake']);
    expect(itemUnlocked('quake', open(WORLDS[2]!.start - 1))).toBe(false);
  });

  it('items without a world (unlockWorld 0) are never sold', () => {
    for (const id of ['decay', 'wind', 'icicle', 'wave', 'laser'] as const) expect(unlockedItemIds(() => true)).not.toContain(id);
  });

  it('skipping the shop looks only at unlocked items', () => {
    expect(minItemPrice(['rocket', 'joker'])).toBe(BALANCE.items.prices.rocket);
    expect(canAffordAnyItem(BALANCE.items.prices.turbo, ['rocket', 'joker'])).toBe(false);
    expect(canAffordAnyItem(BALANCE.items.prices.rocket, ['rocket', 'joker'])).toBe(true);
    expect(canAffordAnyItem(0, [])).toBe(false);
  });
});

describe('Umfärber (recolorCannon)', () => {
  it('changes a waiting cannon to another color with cubes and keeps its shots', () => {
    const s = createGame(stripes());
    s.inventory.recolor = 1;
    const col = s.rows[0].findIndex((c) => c?.color === 0);
    expect(col).toBeGreaterThanOrEqual(0);
    const shots = s.rows[0][col]!.shots;
    s.events.length = 0;
    expect(recolorCannon(s, { row: 0, column: col }, 1)).toBe(true);
    expect(s.rows[0][col]).toMatchObject({ color: 1, shots });
    expect(s.inventory.recolor).toBe(0);
    expect(s.events).toContainEqual({ type: 'recolor', row: 0, column: col, from: 0, to: 1 });
  });

  it('works on the back row as well', () => {
    const s = createGame(stripes());
    s.inventory.recolor = 1;
    const col = s.rows[1].findIndex((c) => c !== null);
    const from = s.rows[1][col]!.color as ColorId;
    const to = ([0, 1, 2] as ColorId[]).find((c) => c !== from)!;
    expect(recolorCannon(s, { row: 1, column: col }, to)).toBe(true);
    expect(s.rows[1][col]!.color).toBe(to);
  });

  it('is blocked without stock, for the same color, a color without cubes, an empty cell or after the win', () => {
    const s = createGame(stripes());
    const col = s.rows[0].findIndex((c) => c !== null);
    const own = s.rows[0][col]!.color as ColorId;
    const other = ([0, 1, 2] as ColorId[]).find((c) => c !== own)!;
    expect(recolorCannon(s, { row: 0, column: col }, other)).toBe(false); // no stock
    s.inventory.recolor = 5;
    expect(recolorCannon(s, { row: 0, column: col }, own)).toBe(false); // same color
    expect(recolorCannon(s, { row: 0, column: col }, 5)).toBe(false); // no cubes of color 5
    expect(recolorCannon(s, { row: 0, column: 99 }, other)).toBe(false); // empty cell
    expect(s.inventory.recolor).toBe(5);
    expect(s.rows[0][col]!.color).toBe(own);
    expect(s.events.filter((e) => e.type === 'blocked')).toHaveLength(4);
  });

  it('is blocked in item-only modes', () => {
    const s = createGame(stripes(), { mode: 'rockets-only' });
    s.inventory.recolor = 1;
    expect(recolorCannon(s, { row: 0, column: 0 }, 1)).toBe(false);
    expect(s.inventory.recolor).toBe(1);
  });

  it('shots missing for the old color come back through refill; the level stays winnable', () => {
    const s = createGame(stripes());
    s.inventory.recolor = 3;
    for (let i = 0; i < 3; i++) {
      const col = s.rows[0].findIndex((c) => c?.color === 0);
      if (col >= 0) expect(recolorCannon(s, { row: 0, column: col }, 1)).toBe(true);
    }
    const refilled = [0, 0, 0, 0, 0, 0];
    const mem = newBotMemory();
    for (let t = 0; t < 60 * 60 * 60 && s.status === 'playing'; t++) {
      s.events.length = 0;
      botAct(s, { allowDiscard: false }, mem);
      step(s);
      for (const e of s.events) if (e.type === 'refill') for (const c of e.cannons) if (c.color !== null) refilled[c.color]! += c.shots;
    }
    expect(s.status).toBe('won');
    expect(refilled[0]).toBeGreaterThan(0);
  });

  it('surplus cannons of the new color vanish once that color is finished', () => {
    const s = createGame(stripes([0, 1]));
    s.inventory.recolor = 1;
    const col = s.rows[0].findIndex((c) => c?.color === 0);
    expect(recolorCannon(s, { row: 0, column: col }, 1)).toBe(true);
    // Clear color 1 completely: no cannon of color 1 may remain anywhere, even the recolored one.
    colorQuakeStock(s);
    expect(colorQuake(s, 1)).toBe(true);
    run(s, QUAKE_TICKS + 2);
    expect(s.remaining[1]).toBe(0);
    expect(cannonsOf(s, 1)).toBe(0);
  });
});

function colorQuakeStock(s: GameState, n = 1): void {
  s.inventory.quake = n;
}

describe('Farb-Beben (colorQuake)', () => {
  it('shatters every cube of the color outside to inside within QUAKE_TICKS and consumes the item', () => {
    const s = createGame(stripes());
    colorQuakeStock(s);
    const total = s.remaining[1]!;
    expect(colorQuake(s, 1)).toBe(true);
    expect(s.inventory.quake).toBe(0);
    const events = run(s, QUAKE_TICKS + 1);
    const batches = events.filter((e) => e.type === 'quake');
    expect(batches.length).toBeGreaterThan(3);
    const order = batches.flatMap((e) => (e.type === 'quake' ? e.removed : []));
    expect(order).toHaveLength(total);
    const c = 2.5;
    const dist = order.map((v) => (v.x - c) ** 2 + (v.y - c) ** 2 + (v.z - c) ** 2);
    expect(dist).toEqual([...dist].sort((a, b) => b - a));
    expect(s.remaining[1]).toBe(0);
    expect(s.quake).toBeNull();
    expect(colorsInPlay(s)).toEqual([0, 2]);
  });

  it('is spread over ticks, not instant', () => {
    const s = createGame(stripes());
    colorQuakeStock(s);
    colorQuake(s, 1);
    run(s, 2);
    expect(s.remaining[1]).toBeGreaterThan(0);
    expect(s.remaining[1]).toBeLessThan(6 * 6 * 2);
  });

  it('afterwards the color is finished: its cannons vanish everywhere', () => {
    const s = createGame(stripes());
    expect(cannonsOf(s, 1)).toBeGreaterThan(0);
    colorQuakeStock(s);
    colorQuake(s, 1);
    run(s, QUAKE_TICKS + 2);
    expect(cannonsOf(s, 1)).toBe(0);
  });

  it('the last-but-one color triggers the Endspurt', () => {
    const s = createGame(stripes([0, 1]));
    colorQuakeStock(s);
    colorQuake(s, 0);
    const events = run(s, QUAKE_TICKS + 2);
    expect(events.some((e) => e.type === 'endspurt')).toBe(true);
    expect(s.endspurt).toBe(true);
  });

  it('wins when the quake clears the last color', () => {
    const s = createGame(stripes([0]));
    colorQuakeStock(s);
    colorQuake(s, 0);
    run(s, QUAKE_TICKS + 2);
    expect(s.status).toBe('won');
  });

  it('a shot in flight whose target the quake destroys fizzles without a crash', () => {
    const s = createGame(stripes());
    colorQuakeStock(s);
    const col = s.rows[0].findIndex((c) => c?.color === 1);
    expect(tapFront(s, col)).toBe(true);
    let shot = s.projectiles.find((p) => p.kind === 'shot');
    for (let i = 0; i < 120 && !shot; i++) {
      step(s);
      s.events.length = 0;
      shot = s.projectiles.find((p) => p.kind === 'shot');
    }
    expect(shot).toBeDefined();
    const t = shot!.target;
    expect(colorQuake(s, shot!.color!)).toBe(true);
    const events: GameEvent[] = [];
    for (let i = 0; i < QUAKE_TICKS + 10 && s.status === 'playing'; i++) {
      step(s);
      events.push(...s.events);
      s.events.length = 0;
    }
    expect(s.projectiles.some((p) => p.id === shot!.id)).toBe(false);
    expect(s.grid.has(t.x, t.y, t.z)).toBe(false);
    expect(s.reserved.size).toBe(0);
    expect(s.remaining[shot!.color!]).toBe(0);
  });

  it('is blocked without stock, for a missing color, while a quake runs and in item-only modes', () => {
    const s = createGame(stripes());
    expect(colorQuake(s, 1)).toBe(false);
    colorQuakeStock(s, 2);
    expect(colorQuake(s, 5)).toBe(false);
    expect(colorQuake(s, 1)).toBe(true);
    expect(colorQuake(s, 2)).toBe(false);
    expect(s.inventory.quake).toBe(1);
    const r = createGame(stripes(), { mode: 'rockets-only' });
    r.inventory.quake = 1;
    expect(colorQuake(r, 1)).toBe(false);
  });

  it('rocket and coin marks fire like for any other destruction', () => {
    const s = createGame(stripes());
    const idx = s.grid.index(1, 2, 2); // color 1
    s.marks.rocket.add(idx);
    s.rocketCells.add(idx);
    colorQuakeStock(s);
    colorQuake(s, 1);
    run(s, QUAKE_TICKS + 2);
    expect(s.inventory.rocket).toBe(1);
  });

  it('iced and two-stage cubes of the color shatter whole; a two-stage inner color is stripped', () => {
    const s = createGame(stripes());
    const iced = s.grid.index(1, 0, 0); // color 1, iced
    s.iceCells.add(iced);
    const outer = s.grid.index(1, 1, 0); // outer 1, inner 2
    s.innerColors.set(outer, 2);
    const innerOnly = s.grid.index(0, 0, 0); // outer 0, inner 1
    s.innerColors.set(innerOnly, 1);
    colorQuakeStock(s);
    colorQuake(s, 1);
    expect(s.innerColors.has(innerOnly)).toBe(false);
    run(s, QUAKE_TICKS + 2);
    expect(s.grid.has(1, 0, 0)).toBe(false);
    expect(s.grid.has(1, 1, 0)).toBe(false);
    expect(s.iceCells.has(iced)).toBe(false);
    expect(s.innerColors.has(outer)).toBe(false);
    expect(s.grid.has(0, 0, 0)).toBe(true);
    expect(colorsInPlay(s)).not.toContain(1);
  });

  it('opens lock stones keyed to the color and leaves other stones alone', () => {
    const s = createGame(stripes([0, 1, 2]));
    const place = (x: number, y: number, z: number, key: ColorId) => {
      const prev = s.grid.color(x, y, z);
      if (prev !== undefined) s.remaining[prev]!--;
      s.grid.setStone(x, y, z);
      s.lockStones.set(s.grid.index(x, y, z), key);
    };
    place(0, 5, 5, 1);
    place(3, 5, 5, 2);
    colorQuakeStock(s);
    colorQuake(s, 1);
    run(s, QUAKE_TICKS + 2);
    expect(s.grid.has(0, 5, 5)).toBe(false);
    expect(s.grid.has(3, 5, 5)).toBe(true);
    expect(s.lockStones.size).toBe(1);
  });

  it('a cube hit by a two-stage shot mid-quake is not shattered (only cubes still of the color)', () => {
    const s = createGame(stripes());
    colorQuakeStock(s);
    colorQuake(s, 1);
    const q = s.quake!;
    const v = q.voxels[q.voxels.length - 1]!;
    s.grid.set(v.x, v.y, v.z, 2);
    s.remaining[1]!--;
    s.remaining[2]!++;
    run(s, QUAKE_TICKS + 2);
    expect(s.grid.color(v.x, v.y, v.z)).toBe(2);
  });
});
