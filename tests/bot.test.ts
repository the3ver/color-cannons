import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory, playLevel, type BotResult } from '../src/core/bot';
import { createGame, isRocket, ROTATION_TICKS, SLOT_COUNT, step, type Cannon, type Rocket } from '../src/core/game';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { LEVELS } from '../src/levels';

const BOT_TIMEOUT_MS = 180000;
const cache = new Map<string, BotResult>();

function cachedPlay(level: Level, allowDiscard: boolean): BotResult {
  const key = `${level.id}:${allowDiscard}`;
  let res = cache.get(key);
  if (!res) {
    res = playLevel(level, { allowDiscard });
    cache.set(key, res);
  }
  return res;
}

describe('autoplay bot', () => {
  for (const level of LEVELS) {
    it(`wins level ${level.id} (${level.name}) without discarding`, () => {
      const r = cachedPlay(level, false);
      expect(r).toMatchObject({ won: true, discards: 0, stars: 3 });
    }, BOT_TIMEOUT_MS);

    it(`wins level ${level.id} (${level.name}) with discarding allowed`, () => {
      const r = cachedPlay(level, true);
      expect(r.won).toBe(true);
      expect(r.stars).toBe(Math.max(0, 3 - r.discards));
    }, BOT_TIMEOUT_MS);
  }

  it('actually discards somewhere when allowed (the discard path is exercised)', () => {
    const total = LEVELS.reduce((n, l) => n + cachedPlay(l, true).discards, 0);
    expect(total).toBeGreaterThan(0);
  }, BOT_TIMEOUT_MS);

  it('is deterministic across small, medium, and large levels', () => {
    for (const level of [LEVELS[0]!, LEVELS[9]!, LEVELS[19]!]) {
      expect(playLevel(level, { allowDiscard: false })).toEqual(cachedPlay(level, false));
      expect(playLevel(level, { allowDiscard: true })).toEqual(cachedPlay(level, true));
    }
  }, BOT_TIMEOUT_MS);
});

describe('bot and rockets', () => {
  it('places a front-row rocket on its free slot, then launches it on the next decision', () => {
    const s = createGame(LEVELS[4]!);
    const mem = newBotMemory();
    const r: Rocket = { kind: 'rocket', id: 9000 };
    s.rows[0][2] = r;
    botAct(s, { allowDiscard: false }, mem);
    expect(s.slots[2]).toBe(r);
    s.events.length = 0;
    for (let i = 0; i < 6; i++) step(s);
    s.events.length = 0;
    botAct(s, { allowDiscard: false }, mem);
    expect(s.slots[2]).toBeNull();
    expect(s.events.map((e) => e.type)).toEqual(['rocketLaunch']);
  });

  it('launches rockets in every level', () => {
    for (const level of LEVELS) {
      expect(cachedPlay(level, false).rockets, `level ${level.id}`).toBeGreaterThan(0);
    }
  }, BOT_TIMEOUT_MS);
});

describe('bot discards for a front-row rocket', () => {
  it('discards a blocked slot cannon so the rocket can be placed and launched', () => {
    const s = createGame(LEVELS[4]!);
    const mem = newBotMemory();
    // Color 0 has no cubes in this level, so these cannons never find a target.
    for (let i = 0; i < SLOT_COUNT; i++) {
      const c: Cannon = { kind: 'cannon', id: 9100 + i, color: 0, shots: 5 };
      s.slots[i] = { ...c, active: false, cooldown: 0 };
      s.rows[0][i] = { ...c, id: 9200 + i };
      s.rows[1][i] = { ...c, id: 9300 + i };
    }
    s.deck = [];
    const r: Rocket = { kind: 'rocket', id: 9000 };
    s.rows[0][0] = r;
    let launched = false;
    for (let i = 0; i < 60 * 10 && !launched; i++) {
      botAct(s, { allowDiscard: true }, mem);
      step(s);
      launched = s.events.some((e) => e.type === 'rocketLaunch');
      s.events.length = 0;
    }
    expect(launched).toBe(true);
    expect(isRocket(s.rows[0][0])).toBe(false);
  });
});

describe('bot stall fallback', () => {
  it('does not prematurely place a low-score cannon while an active cannon is still destroying cubes', () => {
    // 10x10x3 slab of color 0 (299 cubes, takes > ROTATION_TICKS to shoot at 4 shots/s) with
    // 1 buried color-1 cube at the centre (5,5,1) and 1 visible color-1 cube on top (5,5,3),
    // so score = 1/2 < 1 and placing the color-1 cannon would stall on slot 1.
    const voxels: Voxel[] = [];
    for (let z = 0; z < 3; z++)
      for (let y = 0; y < 10; y++)
        for (let x = 0; x < 10; x++) {
          const isBuried = x === 5 && y === 5 && z === 1;
          voxels.push({ x, y, z, color: (isBuried ? 1 : 0) as ColorId });
        }
    voxels.push({ x: 5, y: 5, z: 3, color: 1 as ColorId });
    const lvl: Level = { format: 1, id: 1, name: 'progress', size: { x: 10, y: 10, z: 4 }, voxels, seed: 7, bufferPct: 0.1 };
    const s = createGame(lvl);
    s.slots = [{ kind: 'cannon', id: 9001, color: 0, shots: 300, active: true, cooldown: 0 }, null, null, null];
    s.rows[0] = [null, { kind: 'cannon', id: 9002, color: 1, shots: 50 }, null, null];
    s.rows[1] = [null, null, null, null];
    s.deck = [];
    const mem = newBotMemory();
    const startCount = s.grid.count;
    for (let t = 0; t < ROTATION_TICKS + 60; t++) {
      botAct(s, { allowDiscard: false }, mem);
      step(s);
      s.events.length = 0;
    }
    expect(s.grid.count).toBeLessThan(startCount - 50);
    // Slot 0 was actively destroying cubes the whole time; slot 1 must not be clogged with the low-score cannon.
    expect(s.slots[1]).toBeNull();
  });
});
