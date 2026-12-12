import { describe, expect, it } from 'vitest';
import {
  createGame,
  DECAY_RADIUS,
  DECAY_SPREAD_TICKS,
  DECAY_TICKS,
  ROCKET_TICKS,
  step,
  TICK_HZ,
  useItem,
  type GameEvent,
  type GameState,
  type Projectile,
} from '../src/core/game';
import type { ColorId, Level, Vec3, Voxel } from '../src/core/types';
import { loadWallet, WALLET_KEY, walletInventory } from '../src/ui/wallet';

function level(voxels: Voxel[], size: Vec3, seed = 7): Level {
  return { format: 1, id: 1, name: 't', size, voxels, seed, bufferPct: 0.15 };
}

/** Full n×n×n block, colors striped by x+y+z. */
function block(n: number, seed = 7): Level {
  const v: Voxel[] = [];
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++) for (let z = 0; z < n; z++) v.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
  return level(v, { x: n, y: n, z: n }, seed);
}

/** Game without cannons firing (nothing placed) and `n` decay items. */
function game(l: Level, n = 1): GameState {
  const s = createGame(l);
  s.inventory.decay = n;
  return s;
}

type Timed = GameEvent & { tick: number };

function run(s: GameState, ticks: number): Timed[] {
  const out: Timed[] = [];
  for (let i = 0; i < ticks && s.status === 'playing'; i++) {
    step(s);
    for (const e of s.events) out.push({ ...e, tick: s.tick });
    s.events.length = 0;
  }
  return out;
}

/** Throw decay at `at`, run until no cube is infected any more. */
function throwAndSettle(s: GameState, at: Vec3): Timed[] {
  expect(useItem(s, 'decay', at)).toBe(true);
  s.events.length = 0;
  const out = run(s, ROCKET_TICKS);
  while (s.infected.size > 0 && s.status === 'playing') out.push(...run(s, 1));
  return out;
}

const manhattan = (a: Vec3, b: Vec3) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);
const key = (v: Vec3) => `${v.x},${v.y},${v.z}`;

describe('decay item', () => {
  it('timing constants: 1.5 s to crumble, spread every 0.5 s, radius 4', () => {
    expect(DECAY_TICKS).toBe(1.5 * TICK_HZ);
    expect(DECAY_SPREAD_TICKS).toBe(0.5 * TICK_HZ);
    expect(DECAY_RADIUS).toBe(4);
  });

  it('throwing uses one item and flies like a rocket; blocked without stock or on an empty cell', () => {
    const s = game(block(5), 1);
    expect(useItem(s, 'decay', { x: 9, y: 9, z: 9 })).toBe(false);
    expect(s.inventory.decay).toBe(1);
    expect(useItem(s, 'decay', { x: 2, y: 4, z: 4 })).toBe(true);
    expect(s.inventory.decay).toBe(0);
    const launch = s.events.find((e) => e.type === 'decayLaunch');
    expect(launch?.type === 'decayLaunch' && launch.projectile.hitTick - launch.projectile.firedTick).toBe(ROCKET_TICKS);
    s.events.length = 0;
    expect(useItem(s, 'decay', { x: 2, y: 4, z: 4 })).toBe(false);
    expect(s.events).toEqual([{ type: 'blocked' }]);
  });

  it('the hit cube is infected on impact and crumbles exactly 1.5 s later', () => {
    const s = game(block(5));
    const at = { x: 2, y: 4, z: 4 };
    expect(useItem(s, 'decay', at)).toBe(true);
    const events = run(s, ROCKET_TICKS + DECAY_TICKS);
    const infect = events.find((e) => e.type === 'infect');
    expect(infect?.tick).toBe(ROCKET_TICKS);
    expect(infect?.type === 'infect' && infect.voxels.map(key)).toEqual([key(at)]);
    const crumble = events.find((e) => e.type === 'decay' && e.removed.some((v) => key(v) === key(at)));
    expect(crumble?.tick).toBe(ROCKET_TICKS + DECAY_TICKS);
    expect(s.grid.has(at.x, at.y, at.z)).toBe(false);
  });

  it('every infected cube crumbles 1.5 s after its own infection, never beyond Manhattan 4 of the impact', () => {
    let maxDist = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const s = game(block(11, seed));
      const at = { x: 5, y: 10, z: 5 };
      const events = throwAndSettle(s, at);
      const infectedAt = new Map<string, number>();
      for (const e of events) {
        if (e.type === 'infect') {
          for (const v of e.voxels) {
            expect(infectedAt.has(key(v))).toBe(false);
            infectedAt.set(key(v), e.tick);
            const d = manhattan(v, at);
            expect(d).toBeLessThanOrEqual(DECAY_RADIUS);
            maxDist = Math.max(maxDist, d);
          }
        }
        if (e.type === 'decay') {
          for (const v of e.removed) expect(e.tick - infectedAt.get(key(v))!).toBe(DECAY_TICKS);
        }
      }
      const crumbled = events.flatMap((e) => (e.type === 'decay' ? e.removed : []));
      expect(crumbled.length).toBe(infectedAt.size);
      expect(s.grid.count).toBe(11 ** 3 - crumbled.length);
    }
    // The infection does reach the edge of its radius.
    expect(maxDist).toBe(DECAY_RADIUS);
  });

  it('spreads only on 0.5 s beats of the infecting cube, to 6-neighbours', () => {
    const s = game(block(9));
    const events = throwAndSettle(s, { x: 4, y: 8, z: 4 });
    const infectedAt = new Map<string, number>();
    for (const e of events) {
      if (e.type !== 'infect') continue;
      for (const v of e.voxels) {
        if (infectedAt.size > 0) {
          // Some neighbour was infected on a beat before this tick.
          const parents = [...infectedAt].filter(([k, t]) => {
            const [x, y, z] = k.split(',').map(Number) as [number, number, number];
            const age = e.tick - t;
            return manhattan({ x, y, z }, v) === 1 && age > 0 && age % DECAY_SPREAD_TICKS === 0 && age <= DECAY_TICKS;
          });
          expect(parents.length, key(v)).toBeGreaterThan(0);
        }
        infectedAt.set(key(v), e.tick);
      }
    }
    expect(infectedAt.size).toBeGreaterThan(1);
  });

  it('is deterministic for the same seed', () => {
    const a = throwAndSettle(game(block(9, 3)), { x: 4, y: 8, z: 4 });
    const b = throwAndSettle(game(block(9, 3)), { x: 4, y: 8, z: 4 });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const c = throwAndSettle(game(block(9, 4)), { x: 4, y: 8, z: 4 });
    expect(JSON.stringify(c)).not.toBe(JSON.stringify(a));
  });

  it('the level is won only after the last infected cube crumbled', () => {
    const l = level(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 0 },
      ],
      { x: 2, y: 1, z: 1 },
    );
    const s = game(l);
    s.rng.next = () => 0; // spread always
    expect(useItem(s, 'decay', { x: 0, y: 0, z: 0 })).toBe(true);
    const events = run(s, ROCKET_TICKS + DECAY_SPREAD_TICKS + DECAY_TICKS - 1);
    expect(s.status).toBe('playing');
    expect(s.grid.count).toBe(1);
    expect(events.filter((e) => e.type === 'decay').map((e) => e.tick)).toEqual([ROCKET_TICKS + DECAY_TICKS]);
    run(s, 1);
    expect(s.grid.count).toBe(0);
    expect(s.status).toBe('won');
  });

  it('a shot reserved on a crumbled cube fizzles; a throw onto a gone cube infects nothing', () => {
    const s = game(block(5));
    const at = { x: 2, y: 4, z: 4 };
    expect(useItem(s, 'decay', at)).toBe(true);
    run(s, ROCKET_TICKS + DECAY_TICKS - 5);
    const target: Voxel = { ...at, color: s.grid.color(at.x, at.y, at.z)! };
    const shot: Projectile = { kind: 'shot', id: s.nextId++, slot: 1, color: target.color, target, firedTick: s.tick, hitTick: s.tick + 10 };
    s.projectiles.push(shot);
    s.reserved.add(s.grid.index(at.x, at.y, at.z));
    const events = run(s, 10);
    expect(events.some((e) => e.type === 'fizzle' && e.projectile === shot)).toBe(true);
    expect(events.some((e) => e.type === 'hit')).toBe(false);

    const t = game(block(5));
    expect(useItem(t, 'decay', at)).toBe(true);
    t.grid.remove(at.x, at.y, at.z);
    t.remaining[target.color]!--;
    const late = run(t, ROCKET_TICKS);
    expect(late.some((e) => e.type === 'infect')).toBe(false);
    expect(late.some((e) => e.type === 'fizzle')).toBe(true);
    expect(t.infected.size).toBe(0);
  });

  it('cubes destroyed before crumbling leave the infection without double removal', () => {
    const s = game(block(5));
    const at = { x: 2, y: 4, z: 4 };
    expect(useItem(s, 'decay', at)).toBe(true);
    run(s, ROCKET_TICKS);
    const color = s.grid.color(at.x, at.y, at.z)!;
    const before = s.remaining[color]!;
    s.grid.remove(at.x, at.y, at.z);
    s.remaining[color]!--;
    const events = run(s, DECAY_TICKS);
    expect(events.some((e) => e.type === 'decay' && e.removed.some((v) => key(v) === key(at)))).toBe(false);
    expect(s.remaining[color]).toBeLessThanOrEqual(before - 1);
    expect(s.remaining.reduce((a, b) => a + b, 0)).toBe(s.grid.count);
  });
});

describe('decay in rockets-only mode', () => {
  it('is blocked like turbo and joker, inventory untouched', () => {
    const s = createGame(block(5), { mode: 'rockets-only' });
    s.inventory.decay = 2;
    expect(useItem(s, 'decay', { x: 2, y: 4, z: 4 })).toBe(false);
    expect(s.events).toEqual([{ type: 'blocked' }]);
    expect(s.inventory.decay).toBe(2);
    expect(s.projectiles).toHaveLength(0);
  });
});

describe('decay in the saved wallet', () => {
  it('an old save without the decay key loads with 0 decay', () => {
    const raw = JSON.stringify({ coins: 120, items: { rocket: 2, turbo: 1, joker: 0 } });
    const storage = { getItem: (k: string) => (k === WALLET_KEY ? raw : null) };
    expect(walletInventory(loadWallet(storage))).toEqual({ rocket: 2, turbo: 1, joker: 0, decay: 0 });
  });
});
