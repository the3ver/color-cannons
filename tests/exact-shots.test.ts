import { describe, expect, it } from 'vitest';
import { createGame, discard, shotsNeeded, step, tapFront, type GameState } from '../src/core/game';
import { botAct, newBotMemory } from '../src/core/bot';
import type { Level } from '../src/core/types';
import { LEVELS } from '../src/levels';
import { getSpecialLevel } from '../src/levels/special';
import { TUTORIAL_LEVELS } from '../src/levels/tutorial';

function cubesPerColor(level: Level): number[] {
  const n = [0, 0, 0, 0, 0, 0];
  for (const v of level.voxels) n[v.color]!++;
  return n;
}

/** Expected shots per color: live colored cubes (excluding colorless lock stones) + two-stage inner colors + iced outer shell. */
function expectedShotsPerColor(s: GameState): number[] {
  const n = s.remaining.slice();
  for (const inner of s.innerColors.values()) n[inner]!++;
  for (const idx of s.iceCells) {
    const c = s.grid.rawCells[idx]!;
    if (c > 0 && c <= 6) n[c - 1]!++;
  }
  return n;
}

/** Shots per color in deck, waiting rows and slots. */
function shotsPerColor(s: GameState): number[] {
  const n = [0, 0, 0, 0, 0, 0];
  for (const c of [...s.deck, ...s.rows[0], ...s.rows[1], ...s.slots]) {
    if (c?.kind === 'cannon' && c.color !== null) n[c.color]! += c.shots;
  }
  return n;
}

describe('shots per color equal shotsNeeded (issue #42 + multi-stage)', () => {
  for (const level of LEVELS) {
    it(`Level ${level.id}`, () => {
      const s = createGame(level);
      const expected = expectedShotsPerColor(s);
      expect(shotsNeeded(s)).toEqual(expected);
      expect(shotsPerColor(s)).toEqual(expected);
      if (!level.mechanics?.twoStage && !level.mechanics?.frostShell && !level.mechanics?.lockStones) {
        expect(expected).toEqual(cubesPerColor(level));
      }
    });
  }

  it('Special Frost-Panzer (id 202)', () => {
    const { spec, level } = getSpecialLevel('frost-armor');
    const s = createGame(level, { mode: spec.mode });
    const expected = expectedShotsPerColor(s);
    expect(s.iceCells.size).toBeGreaterThan(0);
    expect(shotsNeeded(s)).toEqual(expected);
    expect(shotsPerColor(s)).toEqual(expected);
  });

  for (const t of TUTORIAL_LEVELS) {
    it(`Tutorial T${t.stage}`, () => {
      const s = createGame(t.level, { presetDeck: t.presetDeck });
      expect(shotsPerColor(s)).toEqual(cubesPerColor(t.level));
    });
  }
});

describe('discard and refill with exact shots', () => {
  for (const id of [1, 5, 9]) {
    it(`Level ${id}: refill brings exactly the discarded shots, level stays solvable`, () => {
      const level = LEVELS[id - 1]!;
      const s = createGame(level);
      const col = s.rows[0].findIndex((c) => c?.kind === 'cannon');
      expect(tapFront(s, col)).toBe(true);
      const slot = s.slots.findIndex(Boolean);
      const lost = s.slots[slot]!;
      if (lost.kind !== 'cannon' || lost.color === null) throw new Error('expected a cannon');
      expect(discard(s, slot)).toBe(true);
      expect(s.stars).toBe(2);

      const mem = newBotMemory();
      const refilled = [0, 0, 0, 0, 0, 0];
      for (let t = 0; t < 60 * 60 * 60 && s.status === 'playing'; t++) {
        s.events.length = 0;
        botAct(s, { allowDiscard: false }, mem);
        step(s);
        for (const e of s.events) {
          if (e.type !== 'refill') continue;
          for (const c of e.cannons) if (c.kind === 'cannon' && c.color !== null) refilled[c.color]! += c.shots;
        }
      }
      expect(s.status).toBe('won');
      const expected = [0, 0, 0, 0, 0, 0];
      expected[lost.color] = lost.shots;
      expect(refilled).toEqual(expected);
    });
  }
});
