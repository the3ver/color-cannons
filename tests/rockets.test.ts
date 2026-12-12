import { describe, expect, it } from 'vitest';
import {
  createGame,
  CUBES_PER_ROCKET,
  EXPLOSION_RADIUS,
  findTarget,
  MAX_ROCKET_CELLS,
  ROCKET_TICKS,
  SLOT_COUNT,
  step,
  tapFront,
  setAiming,
  useItem,
  type GameEvent,
  type GameState,
  type Projectile,
} from '../src/core/game';
import { emptyInventory, ITEMS, parseInventory } from '../src/core/items';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { LEVELS } from '../src/levels';

function level(voxels: Voxel[], size = { x: 5, y: 5, z: 5 }): Level {
  return { format: 1, id: 1, name: 't', size, voxels, seed: 7, bufferPct: 0.15 };
}

/** Full 5x5x5 block, colors 0..2 striped by x+y+z. */
function block(): Level {
  const v: Voxel[] = [];
  for (let x = 0; x < 5; x++)
    for (let y = 0; y < 5; y++) for (let z = 0; z < 5; z++) v.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
  return level(v);
}

/** Game on `l` with exactly the given rocket cells. */
function game(l: Level, rockets: Voxel[] = []): GameState {
  const s = createGame(l);
  s.rocketCells = new Set(rockets.map((v) => s.grid.index(v.x, v.y, v.z)));
  return s;
}

function cube(s: GameState, x: number, y: number, z: number): Voxel {
  const color = s.grid.color(x, y, z);
  if (color === undefined) throw new Error(`no cube at ${x},${y},${z}`);
  return { x, y, z, color };
}

/** Put a projectile in flight that lands after `delay` ticks. */
function fly(s: GameState, kind: Projectile['kind'], target: Voxel, delay = 1): Projectile {
  const p: Projectile = { kind, id: s.nextId++, slot: 1, color: target.color, target, firedTick: s.tick, hitTick: s.tick + delay };
  s.projectiles.push(p);
  s.reserved.add(s.grid.index(target.x, target.y, target.z));
  return p;
}

function run(s: GameState, ticks: number): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    step(s);
    out.push(...s.events);
    s.events.length = 0;
  }
  return out;
}

describe('rocket cubes', () => {
  it('about one per 500 cubes, at most 3 per level, all on cubes, deterministic', () => {
    let total = 0;
    let cubes = 0;
    for (const l of LEVELS) {
      const a = createGame(l);
      const b = createGame(l);
      const cells = new Set(l.voxels.map((v) => a.grid.index(v.x, v.y, v.z)));
      expect(a.rocketCells.size, `level ${l.id}`).toBe(Math.min(MAX_ROCKET_CELLS, Math.round(l.voxels.length / CUBES_PER_ROCKET)));
      expect(a.rocketCells.size).toBeLessThanOrEqual(3);
      for (const i of a.rocketCells) expect(cells.has(i)).toBe(true);
      expect([...b.rocketCells]).toEqual([...a.rocketCells]);
      total += a.rocketCells.size;
      cubes += l.voxels.length;
    }
    expect(CUBES_PER_ROCKET).toBe(500);
    expect(MAX_ROCKET_CELLS).toBe(3);
    // Rare: well below the old one per 80 cubes, but rockets still turn up in larger levels.
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(cubes / 500 + LEVELS.length);
    // Small shapes (below 250 cubes) hold none.
    expect(createGame(level([{ x: 0, y: 0, z: 0, color: 0 }])).rocketCells.size).toBe(0);
  });

  it('do not change the deck: same cannons as before rockets existed (own Rng)', () => {
    // Snapshot of color * 100 + shots for level 5, taken from the game before rockets.
    const deck = [520, 205, 310, 522, 220, 315, 220, 110, 310, 205, 111, 515, 505, 120, 110, 215, 510, 510, 315, 105, 115, 520, 310, 205, 215, 310, 220, 110, 205, 315, 105];
    expect(createGame(LEVELS[4]!).deck.map((c) => c.color * 100 + c.shots)).toEqual(deck);
  });

  it('a hit on a rocket cube puts a rocket into the inventory, lanes stay cannon-only', () => {
    const s = game(block(), [{ x: 2, y: 2, z: 4, color: 0 }]);
    const lanes = JSON.stringify([s.rows, s.slots, s.deck]);
    expect(s.inventory.rocket).toBe(0);
    const target = cube(s, 2, 2, 4);
    fly(s, 'shot', target);
    const events = run(s, 1);
    expect(events).toContainEqual({ type: 'itemFound', item: 'rocket', voxel: target });
    expect(s.inventory.rocket).toBe(1);
    expect(s.rocketCells.size).toBe(0);
    expect(JSON.stringify([s.rows, s.slots, s.deck])).toBe(lanes);
  });

  it('the inventory starts empty in every level', () => {
    for (const l of LEVELS.slice(0, 3)) expect(createGame(l).inventory).toEqual(emptyInventory());
  });
});

describe('useItem rocket', () => {
  it('flies 0.6 s from the item bar to exactly the aimed cube and explodes there', () => {
    const s = game(block());
    s.inventory.rocket = 2;
    const aimed = cube(s, 1, 3, 4);
    expect(useItem(s, 'rocket', { x: 1, y: 3, z: 4 })).toBe(true);
    expect(s.inventory.rocket).toBe(1);
    const launch = s.events.find((e) => e.type === 'rocketLaunch');
    const p = launch?.type === 'rocketLaunch' ? launch.projectile : null;
    expect(p).toMatchObject({ kind: 'rocket', slot: -1, target: aimed, color: aimed.color, hitTick: s.tick + ROCKET_TICKS });
    expect(s.reserved.has(s.grid.index(1, 3, 4))).toBe(true);
    s.events.length = 0;
    const before = run(s, ROCKET_TICKS - 1);
    expect(before.some((e) => e.type === 'explosion')).toBe(false);
    const events = run(s, 1);
    const ex = events.find((e) => e.type === 'explosion');
    expect(ex).toMatchObject({ type: 'explosion', center: aimed });
    expect(s.grid.has(1, 3, 4)).toBe(false);
  });

  it('is rejected without stock: blocked, nothing flies, inventory unchanged', () => {
    const s = game(block());
    expect(useItem(s, 'rocket', { x: 2, y: 2, z: 4 })).toBe(false);
    expect(s.events).toEqual([{ type: 'blocked' }]);
    expect(s.projectiles).toHaveLength(0);
    expect(s.inventory.rocket).toBe(0);
  });

  it('is rejected on an empty cell and after the win, keeping the rocket', () => {
    const s = game(block());
    s.inventory.rocket = 1;
    s.grid.remove(2, 2, 4);
    expect(useItem(s, 'rocket', { x: 2, y: 2, z: 4 })).toBe(false);
    expect(useItem(s, 'rocket', { x: 9, y: 0, z: 0 })).toBe(false);
    s.status = 'won';
    expect(useItem(s, 'rocket', { x: 2, y: 2, z: 3 })).toBe(false);
    expect(s.inventory.rocket).toBe(1);
    expect(s.projectiles).toHaveLength(0);
  });

  it('tapFront only ever moves cannons', () => {
    const s = game(block());
    for (let i = 0; i < SLOT_COUNT; i++) expect(tapFront(s, i)).toBe(true);
    expect(s.slots.every((c) => c?.kind === 'cannon')).toBe(true);
  });
});

describe('aiming pauses the spin', () => {
  it('spinTick stops while aiming, cannons keep running, spin resumes afterwards', () => {
    const s = game(block());
    run(s, 10);
    setAiming(s, true);
    const spin = s.spinTick;
    const angle = s.angle;
    const tick = s.tick;
    run(s, 30);
    expect(s.spinTick).toBe(spin);
    expect(s.angle).toBe(angle);
    expect(s.tick).toBe(tick + 30);
    setAiming(s, false);
    run(s, 5);
    expect(s.spinTick).toBe(spin + 5);
  });
});

describe('item registry', () => {
  it('rocket: name, price, effect', () => {
    expect(ITEMS.rocket).toMatchObject({ id: 'rocket', name: 'Rakete', price: 60 });
    expect(ITEMS.rocket.effect).toMatch(/Radius 2/);
  });

  it('parseInventory reads rocket:3 and skips junk', () => {
    expect(parseInventory('rocket:3')).toEqual({ rocket: 3, turbo: 0, joker: 0 });
    expect(parseInventory('rocket:-1,laser:2,rocket')).toEqual({ rocket: 0, turbo: 0, joker: 0 });
    expect(parseInventory('rocket:1.5')).toEqual({ rocket: 0, turbo: 0, joker: 0 });
  });
});

describe('explosion', () => {
  const center = { x: 2, y: 2, z: 2 };
  const inRadius = (v: { x: number; y: number; z: number }) =>
    (v.x - center.x) ** 2 + (v.y - center.y) ** 2 + (v.z - center.z) ** 2 <= EXPLOSION_RADIUS ** 2;

  it('removes exactly the cubes within radius 2, all colors, in one event without hits', () => {
    const l = block();
    const s = game(l);
    const before = [...s.remaining];
    fly(s, 'rocket', cube(s, 2, 2, 2));
    const events = run(s, 1);
    const expected = l.voxels.filter(inRadius);
    expect(expected).toHaveLength(33);
    const ex = events.filter((e) => e.type === 'explosion');
    expect(ex).toHaveLength(1);
    const removed = ex[0]!.type === 'explosion' ? ex[0]!.removed : [];
    const key = (v: Voxel) => `${v.x},${v.y},${v.z},${v.color}`;
    expect(removed.map(key).sort()).toEqual(expected.map(key).sort());
    expect(ex[0]).toMatchObject({ center: cube(createGame(l), 2, 2, 2) });
    expect(events.some((e) => e.type === 'hit')).toBe(false);
    expect(new Set(removed.map((v) => v.color)).size).toBe(3);
    for (const v of l.voxels) expect(s.grid.has(v.x, v.y, v.z)).toBe(!inRadius(v));
    expect(s.grid.count).toBe(125 - 33);
    for (let c = 0; c < 3; c++) expect(s.remaining[c]).toBe(before[c]! - expected.filter((v) => v.color === c).length);
    expect(s.reserved.size).toBe(0);
  });

  it('chains: rocket cubes in the blast release their rockets', () => {
    const s = game(block(), [
      { x: 2, y: 2, z: 4, color: 2 },
      { x: 0, y: 0, z: 0, color: 0 }, // out of range
    ]);
    fly(s, 'rocket', cube(s, 2, 2, 2));
    const found = run(s, 1).filter((e) => e.type === 'itemFound');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ item: 'rocket', voxel: { x: 2, y: 2, z: 4 } });
    expect(s.rocketCells.size).toBe(1);
    expect(s.inventory.rocket).toBe(1);
  });

  it('a shot whose target the explosion destroyed fizzles without counting twice', () => {
    const s = game(block());
    fly(s, 'rocket', cube(s, 2, 2, 2), 1);
    const shot = fly(s, 'shot', cube(s, 2, 2, 4), 5);
    run(s, 1);
    const remaining = [...s.remaining];
    const count = s.grid.count;
    const events = run(s, 4);
    expect(events).toContainEqual({ type: 'fizzle', projectile: shot });
    expect(events.some((e) => e.type === 'hit')).toBe(false);
    expect(s.remaining).toEqual(remaining);
    expect(s.grid.count).toBe(count);
    expect(s.projectiles).toHaveLength(0);
  });

  it('a color wiped out by the blast drops its cannons everywhere', () => {
    const s = game(block());
    // Color 0 lives only inside the blast after removing it elsewhere.
    for (const v of s.grid.voxels()) {
      if (v.color === 0 && !inRadius(v)) {
        s.grid.remove(v.x, v.y, v.z);
        s.remaining[0]!--;
      }
    }
    fly(s, 'rocket', cube(s, 2, 2, 2));
    run(s, 1);
    expect(s.remaining[0]).toBe(0);
    const items = [...s.deck, ...s.rows[0], ...s.rows[1], ...s.slots];
    expect(items.some((c) => c?.kind === 'cannon' && c.color === 0)).toBe(false);
  });

  it('wins when the blast removes the last cubes', () => {
    const s = game(level([
      { x: 1, y: 0, z: 1, color: 0 },
      { x: 2, y: 0, z: 1, color: 1 },
      { x: 1, y: 0, z: 2, color: 2 },
    ]));
    fly(s, 'rocket', cube(s, 1, 0, 1));
    const events = run(s, 1);
    expect(s.grid.count).toBe(0);
    expect(s.status).toBe('won');
    expect(events.at(-1)).toEqual({ type: 'win' });
  });

  it('still explodes when its centre cube is already gone', () => {
    const s = game(block());
    const target = cube(s, 2, 2, 4);
    fly(s, 'shot', target, 1);
    fly(s, 'rocket', target, 2);
    run(s, 1);
    const events = run(s, 1);
    const ex = events.find((e) => e.type === 'explosion');
    expect(ex?.type === 'explosion' && ex.removed.length).toBeGreaterThan(0);
  });
});

describe('findTarget for any color', () => {
  it('null aims at the center visible cube regardless of color or slot', () => {
    const s = game(block());
    const target = findTarget(s, 0, null)!;
    expect(target).not.toBeNull();
    for (let slot = 1; slot < SLOT_COUNT; slot++) {
      expect(findTarget(s, slot, null)).toEqual(target);
    }
    const recolored = level(
      block().voxels.map((v) =>
        v.x === target.x && v.y === target.y && v.z === target.z ? { ...v, color: ((v.color + 1) % 3) as ColorId } : v,
      ),
    );
    expect(findTarget(game(recolored), 0, null)).toEqual({ ...target, color: ((target.color + 1) % 3) as ColorId });
  });
});
