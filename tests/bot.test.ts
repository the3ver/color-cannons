import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory, playLevel } from '../src/core/bot';
import { createGame, step, type Rocket } from '../src/core/game';
import { LEVELS } from '../src/levels';

describe('autoplay bot', () => {
  it('actually discards somewhere when allowed (the discard path is exercised)', () => {
    const total = LEVELS.reduce((n, l) => n + playLevel(l, { allowDiscard: true }).discards, 0);
    expect(total).toBeGreaterThan(0);
  });

  for (const level of LEVELS) {
    it(`wins level ${level.id} (${level.name}) without discarding`, () => {
      const r = playLevel(level, { allowDiscard: false });
      expect(r).toMatchObject({ won: true, discards: 0, stars: 3 });
      expect(playLevel(level, { allowDiscard: false })).toEqual(r); // deterministic
    });

    it(`wins level ${level.id} (${level.name}) with discarding allowed`, () => {
      const r = playLevel(level, { allowDiscard: true });
      expect(r.won).toBe(true);
      expect(r.stars).toBe(Math.max(0, 3 - r.discards));
      expect(playLevel(level, { allowDiscard: true })).toEqual(r);
    });
  }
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
      const s = createGame(level);
      const mem = newBotMemory();
      let launches = 0;
      while (s.status === 'playing' && s.tick < 60 * 60 * 60) {
        botAct(s, { allowDiscard: false }, mem);
        step(s);
        launches += s.events.filter((e) => e.type === 'rocketLaunch').length;
        s.events.length = 0;
      }
      expect(launches, `level ${level.id}`).toBeGreaterThan(0);
    }
  }, 120000);
});
