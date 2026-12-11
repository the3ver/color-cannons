import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory, playLevel, type BotResult } from '../src/core/bot';
import { createGame, isRocket, SLOT_COUNT, step, type Cannon, type Rocket } from '../src/core/game';
import type { Level } from '../src/core/types';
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
