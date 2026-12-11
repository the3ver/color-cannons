import { describe, expect, it } from 'vitest';
import {
  createGame,
  CUBES_PER_ROCKET,
  discard,
  EXPLOSION_RADIUS,
  findTarget,
  isRocket,
  PLACE_TICKS,
  ROCKET_TICKS,
  SLOT_COUNT,
  step,
  tapFront,
  tapSlot,
  type GameEvent,
  type GameState,
  type Projectile,
  type Rocket,
} from '../src/core/game';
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

const rocket = (id = 9000): Rocket => ({ kind: 'rocket', id });

describe('rocket cubes', () => {
  it('one rocket per 80 cubes (at least one), all on cubes, deterministic', () => {
    for (const l of LEVELS) {
      const a = createGame(l);
      const b = createGame(l);
      const cells = new Set(l.voxels.map((v) => a.grid.index(v.x, v.y, v.z)));
      expect(a.rocketCells.size).toBe(Math.max(1, Math.round(l.voxels.length / CUBES_PER_ROCKET)));
      for (const i of a.rocketCells) expect(cells.has(i)).toBe(true);
      expect([...b.rocketCells]).toEqual([...a.rocketCells]);
    }
    expect(createGame(level([{ x: 0, y: 0, z: 0, color: 0 }])).rocketCells.size).toBe(1);
  });

  it('do not change the deck: same cannons as before rockets existed (own Rng)', () => {
    // Snapshot of color * 100 + shots for level 5, taken from the game before rockets.
    const deck = [520, 205, 310, 522, 220, 315, 220, 110, 310, 205, 111, 515, 505, 120, 110, 215, 510, 510, 315, 105, 115, 520, 310, 205, 215, 310, 220, 110, 205, 315, 105];
    expect(createGame(LEVELS[4]!).deck.map((c) => c.color * 100 + c.shots)).toEqual(deck);
  });

  it('a hit on a rocket cube sends a rocket to a lane and clears the cell', () => {
    const s = game(block(), [{ x: 2, y: 2, z: 4, color: 0 }]);
    const target = cube(s, 2, 2, 4);
    s.rows[1][2] = null; // lane 2 is the shortest
    fly(s, 'shot', target);
    const events = run(s, 1);
    const found = events.find((e) => e.type === 'rocketFound');
    expect(found).toMatchObject({ type: 'rocketFound', voxel: target, column: 2 });
    expect(s.rows[1][2]).toEqual(found?.type === 'rocketFound' && found.rocket);
    expect(isRocket(s.rows[1][2])).toBe(true);
    expect(s.rocketCells.size).toBe(0);
  });
});

describe('rocket joins a lane', () => {
  it('goes to the lane with the shortest queue, pulled forward when its front is empty', () => {
    const s = game(block(), [{ x: 2, y: 2, z: 4, color: 0 }]);
    s.rows[1][2] = null; // load 1
    s.rows[0][3] = null; // load 0
    s.rows[1][3] = null;
    fly(s, 'shot', cube(s, 2, 2, 4));
    run(s, 1);
    expect(isRocket(s.rows[0][3])).toBe(true);
    expect(s.rows[1][3]).toBeNull();
    expect(s.rows[1][2]).toBeNull();
  });

  it('waits in the pending queue behind a full lane, leftmost on ties, and enters before the deck', () => {
    const s = game(block(), [
      { x: 0, y: 4, z: 4, color: 2 },
      { x: 4, y: 4, z: 4, color: 0 },
    ]);
    expect(s.rows[0].every(Boolean) && s.rows[1].every(Boolean)).toBe(true);
    fly(s, 'shot', cube(s, 0, 4, 4));
    fly(s, 'shot', cube(s, 4, 4, 4));
    const found = run(s, 1).filter((e) => e.type === 'rocketFound');
    expect(found.map((e) => e.type === 'rocketFound' && e.column)).toEqual([0, 1]);
    expect(s.pendingRockets[0]).toHaveLength(1);
    expect(s.pendingRockets[1]).toHaveLength(1);
    const pending = s.pendingRockets[0]![0]!;
    const back = s.rows[1][0];
    const deckTop = s.deck[0];
    expect(tapFront(s, 0)).toBe(true);
    expect(s.rows[0][0]).toBe(back);
    expect(s.rows[1][0]).toBe(pending);
    expect(s.pendingRockets[0]).toHaveLength(0);
    expect(s.deck[0]).toBe(deckTop);
  });
});

describe('rocket found with the last cube of its color', () => {
  it('picks the lane after the finished color is dropped, so it lands in the freed lane', () => {
    const v: Voxel[] = [];
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++)
        for (let z = 0; z < 5; z++) v.push({ x, y, z, color: x === 2 && y === 2 && z === 4 ? 0 : ((1 + ((x + y + z) % 2)) as ColorId) });
    const s = game(level(v), [{ x: 2, y: 2, z: 4, color: 0 }]);
    s.deck = [];
    // Lane 1 holds only cannons of color 0 (about to finish); every other lane is full.
    s.rows[0][1] = { kind: 'cannon', id: 9001, color: 0, shots: 3 };
    s.rows[1][1] = { kind: 'cannon', id: 9002, color: 0, shots: 3 };
    expect(s.remaining[0]).toBe(1);
    fly(s, 'shot', cube(s, 2, 2, 4));
    const events = run(s, 1);
    const found = events.find((e) => e.type === 'rocketFound');
    expect(found).toMatchObject({ column: 1 });
    expect(isRocket(s.rows[0][1])).toBe(true);
    expect(s.pendingRockets.every((q) => q.length === 0)).toBe(true);
  });
});

describe('placing and launching a rocket', () => {
  it('front tap moves the rocket onto the leftmost free slot, the column advances, and it stays until launched', () => {
    const s = game(block());
    const r = rocket();
    s.rows[0][2] = r;
    const back = s.rows[1][2];
    expect(tapFront(s, 2)).toBe(true);
    expect(s.slots[0]).toBe(r);
    expect(s.slots[2]).toBeNull();
    expect(s.rows[0][2]).toBe(back);
    expect(s.events).toContainEqual({ type: 'rocketPlace', column: 2, slot: 0, rocket: r });
    // Unlike cannons, a rocket does not auto-launch after landing time.
    const events = run(s, PLACE_TICKS + 20);
    expect(events.some((e) => e.type === 'rocketLaunch')).toBe(false);
    expect(s.slots[0]).toBe(r);
    // Next rocket from another column lands on the next free slot from the left (slot 1).
    const r2 = rocket(9001);
    s.rows[0][3] = r2;
    expect(tapFront(s, 3)).toBe(true);
    expect(s.slots[1]).toBe(r2);
  });

  it('front tap is blocked while all slots are occupied', () => {
    const s = game(block());
    for (let i = 0; i < SLOT_COUNT; i++) expect(tapFront(s, i)).toBe(true);
    s.rows[0][1] = rocket();
    s.events.length = 0;
    expect(tapFront(s, 1)).toBe(false);
    expect(isRocket(s.rows[0][1])).toBe(true);
    expect(s.events).toEqual([{ type: 'blocked' }]);
  });

  it('slot tap launches it at the nearest visible cube of any color and frees the slot', () => {
    const s = game(block());
    s.slots[2] = rocket();
    const expected = findTarget(s, 2, null)!;
    expect(expected).not.toBeNull();
    expect(tapSlot(s, 2)).toBe(true);
    expect(s.slots[2]).toBeNull();
    const launch = s.events.find((e) => e.type === 'rocketLaunch');
    expect(launch).toMatchObject({ type: 'rocketLaunch', slot: 2 });
    const p = launch?.type === 'rocketLaunch' ? launch.projectile : null;
    expect(p).toMatchObject({ kind: 'rocket', slot: 2, target: expected, color: expected.color, hitTick: s.tick + ROCKET_TICKS });
    expect(s.projectiles).toContain(p);
    expect(s.reserved.has(s.grid.index(expected.x, expected.y, expected.z))).toBe(true);
    // Flight takes 0.6 s, then it explodes.
    const events = run(s, ROCKET_TICKS);
    expect(events.filter((e) => e.type === 'explosion')).toHaveLength(1);
    expect(s.grid.has(expected.x, expected.y, expected.z)).toBe(false);
  });

  it('flies 0.6 s', () => {
    expect(ROCKET_TICKS).toBe(36);
  });

  it('slot tap without any visible unreserved cube is blocked and the rocket stays', () => {
    const s = game(block());
    for (const v of s.grid.voxels()) s.reserved.add(s.grid.index(v.x, v.y, v.z));
    const r = rocket();
    s.slots[0] = r;
    expect(tapSlot(s, 0)).toBe(false);
    expect(s.slots[0]).toBe(r);
    expect(s.events).toEqual([{ type: 'blocked' }]);
  });

  it('a rocket on a slot can be discarded for a star', () => {
    const s = game(block());
    s.slots[3] = rocket();
    expect(discard(s, 3)).toBe(true);
    expect(s.slots[3]).toBeNull();
    expect(s.stars).toBe(2);
  });

  it('slot cannons of a finished color are dropped, a rocket on a slot stays', () => {
    const s = game(level([
      { x: 0, y: 0, z: 0, color: 0 },
      { x: 4, y: 0, z: 0, color: 1 },
      { x: 4, y: 0, z: 4, color: 2 },
    ]));
    s.slots[0] = rocket();
    fly(s, 'shot', cube(s, 0, 0, 0));
    run(s, 1);
    expect(isRocket(s.slots[0])).toBe(true);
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
    const found = run(s, 1).filter((e) => e.type === 'rocketFound');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ voxel: { x: 2, y: 2, z: 4 } });
    expect(s.rocketCells.size).toBe(1);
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
