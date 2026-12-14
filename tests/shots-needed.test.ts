import { describe, expect, it } from 'vitest';
import { createGame, shotsNeeded } from '../src/core/game';
import { getLevel } from '../src/levels';

describe('shotsNeeded', () => {
  it('equals cubes per color (one hit per cube) and is a copy', () => {
    const s = createGame(getLevel(4)!);
    const need = shotsNeeded(s);
    expect(need).toEqual(s.remaining);
    need[0]!++;
    expect(need).not.toEqual(s.remaining);
  });

  it('sizes the start deck: shots per color in deck + waiting rows = shotsNeeded', () => {
    const s = createGame(getLevel(6)!);
    const dealt = [0, 0, 0, 0, 0, 0];
    for (const c of s.deck) dealt[c.color]! += c.shots;
    for (const row of s.rows) for (const c of row) if (c) dealt[c.color]! += c.shots;
    expect(dealt).toEqual(shotsNeeded(s));
  });
});
