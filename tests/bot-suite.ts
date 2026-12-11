import { describe, expect, it } from 'vitest';
import { playLevel, type BotResult } from '../src/core/bot';
import type { Level } from '../src/core/types';

export const BOT_TIMEOUT_MS = 180000;

export interface BotSuiteOptions {
  checkDiscard?: boolean;
  determinism?: readonly Level[];
}

export function defineBotLevelSuite(title: string, levels: readonly Level[], opts: BotSuiteOptions = {}): void {
  const cache = new Map<string, BotResult>();
  const cachedPlay = (level: Level, allowDiscard: boolean): BotResult => {
    const key = `${level.id}:${allowDiscard}`;
    let res = cache.get(key);
    if (!res) {
      res = playLevel(level, { allowDiscard });
      cache.set(key, res);
    }
    return res;
  };

  describe(title, () => {
    for (const level of levels) {
      it(`wins level ${level.id} (${level.name}) without discarding`, () => {
        const r = cachedPlay(level, false);
        expect(r).toMatchObject({ won: true, discards: 0, stars: 3 });
        expect(r.rockets, `level ${level.id}`).toBeGreaterThan(0);
      }, BOT_TIMEOUT_MS);

      it(`wins level ${level.id} (${level.name}) with discarding allowed`, () => {
        const r = cachedPlay(level, true);
        expect(r.won).toBe(true);
        expect(r.stars).toBe(Math.max(0, 3 - r.discards));
      }, BOT_TIMEOUT_MS);
    }

    if (opts.checkDiscard) {
      it('actually discards somewhere when allowed (the discard path is exercised)', () => {
        const total = levels.reduce((n, l) => n + cachedPlay(l, true).discards, 0);
        expect(total).toBeGreaterThan(0);
      }, BOT_TIMEOUT_MS);
    }

    if (opts.determinism?.length) {
      it('is deterministic', () => {
        for (const level of opts.determinism!) {
          expect(playLevel(level, { allowDiscard: false })).toEqual(cachedPlay(level, false));
        }
      }, BOT_TIMEOUT_MS);
    }
  });
}
