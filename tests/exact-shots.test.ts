import { describe, expect, it } from 'vitest';
import { createGame, discard, step, tapFront, type GameState } from '../src/core/game';
import { botAct, newBotMemory } from '../src/core/bot';
import type { Level } from '../src/core/types';
import { LEVELS } from '../src/levels';
import { TUTORIAL_LEVELS } from '../src/levels/tutorial';

function cubesPerColor(level: Level): number[] {
  const n = [0, 0, 0, 0, 0, 0];
  for (const v of level.voxels) n[v.color]!++;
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

describe('shots per color equal cubes per color (issue #42)', () => {
  for (const level of LEVELS) {
    it(`Level ${level.id}`, () => {
      expect(shotsPerColor(createGame(level))).toEqual(cubesPerColor(level));
    });
  }

  for (const t of TUTORIAL_LEVELS) {
    it(`Tutorial T${t.stage}`, () => {
      expect(shotsPerColor(createGame(t.level, { presetDeck: t.presetDeck }))).toEqual(cubesPerColor(t.level));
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
