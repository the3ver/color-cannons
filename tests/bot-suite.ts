import { describe, expect, it } from 'vitest';
import { playLevel, type BotResult } from '../src/core/bot';
import type { ColorId, Level } from '../src/core/types';
import { visibleColorMask } from '../src/core/visibility';

export const BOT_TIMEOUT_MS = 180000;

export interface BotSuiteOptions {
  checkDiscard?: boolean;
  determinism?: readonly Level[];
}

interface CachedRun {
  result: BotResult;
  /** Per initially buried color: whether >= 1 cube was visible when its first cannon entered a waiting row. */
  buriedVisibleOnFirstRow: Map<ColorId, boolean>;
}

export function defineBotLevelSuite(title: string, levels: readonly Level[], opts: BotSuiteOptions = {}): void {
  const cache = new Map<string, CachedRun>();
  const cachedPlay = (level: Level, allowDiscard: boolean): CachedRun => {
    const key = `${level.id}:${allowDiscard}`;
    let entry = cache.get(key);
    if (!entry) {
      const buriedVisibleOnFirstRow = new Map<ColorId, boolean>();
      let buriedMask = -1;
      const result = playLevel(level, { allowDiscard }, undefined, (state) => {
        if (allowDiscard) return;
        if (buriedMask < 0) {
          const visible = visibleColorMask(state.grid, 0x3f, state.tilt, state.shieldOf);
          buriedMask = 0;
          for (let c = 0; c < state.remaining.length; c++) {
            if (state.remaining[c]! > 0 && (visible & (1 << c)) === 0) buriedMask |= 1 << c;
          }
        }
        if (buriedMask === 0) return;
        for (const row of state.rows) {
          for (const item of row) {
            if (!item) continue;
            const bit = 1 << item.color;
            if ((buriedMask & bit) !== 0 && !buriedVisibleOnFirstRow.has(item.color)) {
              const isNowVisible = (visibleColorMask(state.grid, bit, state.tilt, state.shieldOf) & bit) !== 0;
              buriedVisibleOnFirstRow.set(item.color, isNowVisible);
              if (isNowVisible) buriedMask &= ~bit;
            }
          }
        }
      });
      entry = { result, buriedVisibleOnFirstRow };
      cache.set(key, entry);
    }
    return entry;
  };

  describe(title, () => {
    for (const level of levels) {
      it(
        `wins level ${level.id} (${level.name}) without discarding`,
        () => {
          const { result: r, buriedVisibleOnFirstRow } = cachedPlay(level, false);
          if (level.kind === 'bonus') {
            expect(r).toMatchObject({ won: true, discards: 0 });
            expect(r.stars).toBeGreaterThanOrEqual(1);
          } else {
            expect(r).toMatchObject({ won: true, discards: 0, stars: 3 });
          }
          if (level.kind !== 'puzzle') {
            for (const [color, visible] of buriedVisibleOnFirstRow) {
              expect(visible, `L${level.id} buried color ${color} visible when first cannon enters a waiting row`).toBe(true);
            }
          }
        },
        BOT_TIMEOUT_MS,
      );

      it(
        `wins level ${level.id} (${level.name}) with discarding allowed`,
        () => {
          const { result: r } = cachedPlay(level, true);
          expect(r.won).toBe(true);
          if (level.kind === 'bonus') {
            expect(r.stars).toBeGreaterThanOrEqual(1);
          } else {
            expect(r.stars).toBe(Math.max(0, 3 - r.discards));
          }
        },
        BOT_TIMEOUT_MS,
      );
    }

    if (opts.checkDiscard) {
      it(
        'actually discards somewhere when allowed (the discard path is exercised)',
        () => {
          const total = levels.reduce((n, l) => n + cachedPlay(l, true).result.discards, 0);
          expect(total).toBeGreaterThan(0);
        },
        BOT_TIMEOUT_MS,
      );
    }

    if (opts.determinism?.length) {
      const ids = opts.determinism.map((l) => `L${l.id}`).join(', ');
      it(
        `is deterministic (${ids})`,
        () => {
          for (const level of opts.determinism!) {
            expect(playLevel(level, { allowDiscard: false })).toEqual(cachedPlay(level, false).result);
          }
        },
        BOT_TIMEOUT_MS,
      );
    }
  });
}
