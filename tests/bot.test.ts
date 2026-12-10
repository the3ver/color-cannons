import { describe, expect, it } from 'vitest';
import { playLevel } from '../src/core/bot';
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
