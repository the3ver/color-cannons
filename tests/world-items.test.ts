import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { botAct, newBotMemory } from '../src/core/bot';
import {
  createGame,
  DECAY_TICKS,
  ROCKET_TICKS,
  step,
  tapFront,
  useItem,
  type Cannon,
  type GameEvent,
  type GameMode,
  type GameState,
} from '../src/core/game';
import { ITEM_IDS, type ItemId } from '../src/core/items';
import type { ColorId, Level, LevelKind, Voxel } from '../src/core/types';

const N = 6;

/** 6x6x6 block, colors in stripes by x. */
function block(colors: ColorId[] = [0, 1, 2], kind: LevelKind = 'fun', mechanics?: Level['mechanics']): Level {
  const voxels: Voxel[] = [];
  for (let x = 0; x < N; x++)
    for (let y = 0; y < N; y++) for (let z = 0; z < N; z++) voxels.push({ x, y, z, color: colors[x % colors.length]! });
  return { format: 1, id: 1, name: 'world-items', size: { x: N, y: N, z: N }, voxels, seed: 17, kind, mechanics };
}

function withItem(item: ItemId, lv = block(), mode?: GameMode): GameState {
  const s = createGame(lv, mode ? { mode } : undefined);
  s.inventory[item] = 1;
  s.events.length = 0;
  return s;
}

function event<T extends GameEvent['type']>(s: GameState, type: T): Extract<GameEvent, { type: T }> {
  const e = s.events.find((x) => x.type === type);
  if (!e) throw new Error(`no ${type} event`);
  return e as Extract<GameEvent, { type: T }>;
}

/** Shots per color over deck, rows and slots. */
function shots(s: GameState): number[] {
  const out = [0, 0, 0, 0, 0, 0];
  const all: (Cannon | { color: ColorId | null; shots: number } | null)[] = [...s.deck, ...s.rows[0], ...s.rows[1], ...s.slots];
  for (const c of all) if (c && c.color !== null) out[c.color]! += c.shots;
  return out;
}

function playOut(s: GameState): void {
  const mem = newBotMemory();
  for (let t = 0; t < 60 * 60 * 30 && s.status === 'playing'; t++) {
    s.events.length = 0;
    botAct(s, { allowDiscard: false }, mem);
    step(s);
  }
}

describe('Wüstenwind (wind)', () => {
  it.each(['fun', 'puzzle'] as const)('swaps both waiting rows for cannons from the deck and loses no shot (%s)', (kind) => {
    const s = withItem('wind', block([0, 1, 2], kind));
    const waiting = [...s.rows[0], ...s.rows[1]].filter((c) => c !== null);
    // Enough cannons behind the rows, so that none of the returned ones comes straight back.
    for (let i = 0; i < 12; i++) s.deck.unshift({ kind: 'cannon', id: 1000 + i, color: (i % 3) as ColorId, shots: 5 });
    const before = shots(s);
    expect(useItem(s, 'wind')).toBe(true);
    expect(event(s, 'wind').returned).toEqual(waiting);
    expect(s.deck.slice(-waiting.length).map((c) => c.id)).toEqual(waiting.map((c) => c.id));
    const now = [...s.rows[0], ...s.rows[1]];
    expect(now.every((c) => c !== null && c.id >= 1000)).toBe(true);
    expect(shots(s)).toEqual(before);
    expect(s.inventory.wind).toBe(0);
    expect(s.stars).toBe(BALANCE.deck.startStars);
  });

  it('keeps the cannons of a locked column', () => {
    const s = withItem('wind', block([0, 1, 2], 'puzzle', { lockedColumn: { column: 3, keyColor: 1 } }));
    const locked = [s.rows[0][3], s.rows[1][3]];
    expect(useItem(s, 'wind')).toBe(true);
    expect([s.rows[0][3], s.rows[1][3]]).toEqual(locked);
  });

  it('is blocked with an empty deck and keeps the item', () => {
    const s = withItem('wind');
    s.deck = [];
    expect(useItem(s, 'wind')).toBe(false);
    expect(s.events).toEqual([{ type: 'blocked' }]);
    expect(s.inventory.wind).toBe(1);
  });

  it.each(['fun', 'puzzle'] as const)('the level stays winnable after repeated wind (%s)', (kind) => {
    const s = withItem('wind', block([0, 1, 2], kind));
    s.inventory.wind = 5;
    for (let i = 0; i < 5; i++) useItem(s, 'wind');
    playOut(s);
    expect(s.status).toBe('won');
  });
});

describe('Eiszapfen (icicle)', () => {
  it('removes the 3x3 column around the target over the full height, any color', () => {
    const s = withItem('icicle');
    expect(useItem(s, 'icicle', { x: 2, y: 5, z: 3 })).toBe(true);
    const e = event(s, 'icicle');
    expect(e.removed).toHaveLength(3 * 3 * N);
    expect(new Set(e.removed.map((v) => v.color)).size).toBe(3);
    expect(e.removed.every((v) => Math.abs(v.x - 2) <= 1 && Math.abs(v.z - 3) <= 1)).toBe(true);
    expect([e.start.y, e.end.y]).toEqual([N - 1, 0]);
    expect(s.grid.count).toBe(N ** 3 - 54);
    expect(s.inventory.icicle).toBe(0);
  });

  it('is cut off at the edge of the shape', () => {
    const s = withItem('icicle');
    expect(useItem(s, 'icicle', { x: 0, y: 0, z: 0 })).toBe(true);
    expect(event(s, 'icicle').removed).toHaveLength(2 * 2 * N);
  });

  it('is blocked on an empty cell', () => {
    const s = withItem('icicle');
    s.grid.remove(2, 2, 2);
    expect(useItem(s, 'icicle', { x: 2, y: 2, z: 2 })).toBe(false);
    expect(s.inventory.icicle).toBe(1);
  });
});

describe('Flutwelle (wave)', () => {
  it('is blocked and keeps its stock once no cube is left', () => {
    const lv = block();
    const s = withItem('wave', { ...lv, voxels: lv.voxels.filter((v) => v.y < 2) });
    s.inventory.wave = 2;
    expect(useItem(s, 'wave')).toBe(true);
    s.events.length = 0;
    expect(useItem(s, 'wave')).toBe(false);
    expect(s.events.map((e) => e.type)).toEqual(['blocked']);
    expect(s.inventory.wave).toBe(1);
  });

  it('removes the two lowest layers, a second one the next two', () => {
    const s = withItem('wave');
    s.inventory.wave = 2;
    expect(useItem(s, 'wave')).toBe(true);
    expect(event(s, 'wave')).toMatchObject({ bottom: 0, layers: 2 });
    expect(s.grid.count).toBe(4 * N * N);
    s.events.length = 0;
    expect(useItem(s, 'wave')).toBe(true);
    expect(event(s, 'wave').bottom).toBe(2);
    expect(s.grid.count).toBe(2 * N * N);
    expect([...s.grid.voxels()].every((v) => v.y >= 4)).toBe(true);
  });
});

describe('Blüten-Sporen and Laser-Schnitt in a normal level', () => {
  it('a spore costs one item, infects the target and the cubes crumble', () => {
    const s = withItem('decay');
    expect(useItem(s, 'decay', { x: 0, y: 5, z: 0 })).toBe(true);
    expect(s.inventory.decay).toBe(0);
    expect(useItem(s, 'decay', { x: 0, y: 5, z: 0 })).toBe(false);
    for (let i = 0; i < ROCKET_TICKS + DECAY_TICKS + 1; i++) step(s);
    expect(s.grid.has(0, 5, 0)).toBe(false);
  });

  it('the laser costs one item and cuts through the whole shape', () => {
    const s = withItem('laser');
    expect(useItem(s, 'laser', { x: 3, y: 5, z: 3 })).toBe(true);
    expect(s.inventory.laser).toBe(0);
    expect(event(s, 'laser').removed.length).toBeGreaterThan(5);
  });
});

describe('instant items and the rest of the rules', () => {
  const targets = { icicle: { x: 2, y: 5, z: 3 }, laser: { x: 2, y: 5, z: 3 }, wave: undefined } as const;

  it.each(['icicle', 'laser', 'wave'] as const)('%s: finished colors lose their cannons and one color left starts the Endspurt', (item) => {
    // Color 1 is a single cube that every item hits; everything else is color 0.
    const lv = block([0]);
    const hit = item === 'wave' ? { x: 2, y: 0, z: 3 } : { x: 2, y: 5, z: 3 };
    const voxels = lv.voxels.map((v) => (v.x === hit.x && v.y === hit.y && v.z === hit.z ? { ...v, color: 1 as ColorId } : v));
    const s = withItem(item, { ...lv, voxels });
    expect(shots(s)[1]).toBe(1);
    expect(useItem(s, item, targets[item])).toBe(true);
    expect(s.remaining[1]).toBe(0);
    expect(shots(s)[1]).toBe(0);
    expect(s.endspurt).toBe(true);
  });

  it.each(['icicle', 'laser', 'wave'] as const)('%s: the level is winnable afterwards', (item) => {
    const s = withItem(item);
    expect(tapFront(s, 0)).toBe(true);
    for (let i = 0; i < 60; i++) step(s);
    useItem(s, item, targets[item]);
    playOut(s);
    expect(s.status).toBe('won');
  });

  it('every used item reports exactly one itemUsed event, except in its own item-only mode', () => {
    for (const item of ITEM_IDS.filter((id) => !['recolor', 'tractor', 'quake'].includes(id))) {
      const s = withItem(item);
      expect(useItem(s, item, { x: 2, y: 5, z: 3 })).toBe(true);
      expect(s.events.filter((e) => e.type === 'itemUsed')).toEqual([{ type: 'itemUsed', item }]);
    }
    const free = withItem('laser', block(), 'lasers-only');
    expect(useItem(free, 'laser', { x: 2, y: 5, z: 3 })).toBe(true);
    expect(free.inventory.laser).toBe(1);
    expect(free.events.some((e) => e.type === 'itemUsed')).toBe(false);
  });
});
