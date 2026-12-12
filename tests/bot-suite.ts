import { describe, expect, it } from 'vitest';
import { playLevel, type BotResult } from '../src/core/bot';
import { cameraInGrid } from '../src/core/camera';
import { exposedColorMask, isRocket, type GameState } from '../src/core/game';
import type { ColorId, Level } from '../src/core/types';
import { isVisible } from '../src/core/visibility';

export const BOT_TIMEOUT_MS = 180000;

export interface BotSuiteOptions {
  checkDiscard?: boolean;
  determinism?: readonly Level[];
}

const ANGLES_32 = Array.from({ length: 32 }, (_, i) => (i * 2 * Math.PI) / 32);

function hasVisibleCubeOfColor(state: GameState, color: ColorId): boolean {
  const { grid } = state;
  const eyes = ANGLES_32.map((a) => cameraInGrid(grid.size, a));
  for (let y = 0; y < grid.size.y; y++) {
    for (let z = 0; z < grid.size.z; z++) {
      for (let x = 0; x < grid.size.x; x++) {
        if (grid.color(x, y, z) !== color || !grid.isSurface(x, y, z)) continue;
        for (const eye of eyes) {
          if (isVisible(grid, x, y, z, eye)) return true;
        }
      }
    }
  }
  return false;
}

interface CachedRun {
  result: BotResult;
  /** Per initially buried color: whether >= 1 cube was visible when its first cannon reached the front row. */
  buriedVisibleOnFirstFront: Map<ColorId, boolean>;
}

export function defineBotLevelSuite(title: string, levels: readonly Level[], opts: BotSuiteOptions = {}): void {
  const cache = new Map<string, CachedRun>();
  const cachedPlay = (level: Level, allowDiscard: boolean): CachedRun => {
    const key = `${level.id}:${allowDiscard}`;
    let entry = cache.get(key);
    if (!entry) {
      const buriedVisibleOnFirstFront = new Map<ColorId, boolean>();
      let buriedMask = -1;
      const result = playLevel(level, { allowDiscard }, undefined, (state) => {
        if (allowDiscard) return;
        if (buriedMask < 0) {
          const exposed = exposedColorMask(state.grid);
          buriedMask = 0;
          for (let c = 0; c < state.remaining.length; c++) {
            if (state.remaining[c]! > 0 && (exposed & (1 << c)) === 0) buriedMask |= 1 << c;
          }
        }
        if (buriedMask === 0) return;
        for (const item of state.rows[0]) {
          if (!item || isRocket(item)) continue;
          const bit = 1 << item.color;
          if ((buriedMask & bit) !== 0 && !buriedVisibleOnFirstFront.has(item.color)) {
            buriedVisibleOnFirstFront.set(item.color, hasVisibleCubeOfColor(state, item.color));
          }
        }
      });
      entry = { result, buriedVisibleOnFirstFront };
      cache.set(key, entry);
    }
    return entry;
  };

  describe(title, () => {
    for (const level of levels) {
      it(`wins level ${level.id} (${level.name}) without discarding`, () => {
        const { result: r, buriedVisibleOnFirstFront } = cachedPlay(level, false);
        expect(r).toMatchObject({ won: true, discards: 0, stars: 3 });
        expect(r.rockets, `level ${level.id}`).toBeGreaterThan(0);
        for (const [color, visible] of buriedVisibleOnFirstFront) {
          expect(visible, `L${level.id} buried color ${color} visible when first cannon hits front row`).toBe(true);
        }
      }, BOT_TIMEOUT_MS);

      it(`wins level ${level.id} (${level.name}) with discarding allowed`, () => {
        const { result: r } = cachedPlay(level, true);
        expect(r.won).toBe(true);
        expect(r.stars).toBe(Math.max(0, 3 - r.discards));
      }, BOT_TIMEOUT_MS);
    }

    if (opts.checkDiscard) {
      it('actually discards somewhere when allowed (the discard path is exercised)', () => {
        const total = levels.reduce((n, l) => n + cachedPlay(l, true).result.discards, 0);
        expect(total).toBeGreaterThan(0);
      }, BOT_TIMEOUT_MS);
    }

    if (opts.determinism?.length) {
      const ids = opts.determinism.map((l) => `L${l.id}`).join(', ');
      it(`is deterministic (${ids})`, () => {
        for (const level of opts.determinism!) {
          expect(playLevel(level, { allowDiscard: false })).toEqual(cachedPlay(level, false).result);
        }
      }, BOT_TIMEOUT_MS);
    }
  });
}
