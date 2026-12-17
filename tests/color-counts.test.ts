import { describe, expect, it } from 'vitest';
import { activeColorCounts, createGame, isColumnLocked, shotsNeeded } from '../src/core/game';
import type { Level } from '../src/core/types';

function lockedLevel(): Level {
  return {
    format: 1,
    id: 1,
    name: 'CountsTest',
    size: { x: 4, y: 2, z: 3 },
    voxels: [
      { x: 0, y: 0, z: 1, color: 0 },
      { x: 1, y: 0, z: 1, color: 0 },
      { x: 2, y: 0, z: 1, color: 1 },
      { x: 3, y: 0, z: 1, color: 2 },
    ],
    seed: 42,
    kind: 'fun',
    mechanics: { slots: 3, lockedColumn: { column: 2, keyColor: 0 } },
  };
}

describe('shared per-color count (lock counter and unlock logic)', () => {
  it('counts the inner hit of a two-stage cube, so "noch N" matches what unlocks the column', () => {
    const state = createGame(lockedLevel());
    expect(isColumnLocked(state, 2)).toBe(true);
    const idx = state.grid.index(2, 0, 1); // color 1 cube
    state.innerColors.set(idx, 0); // needs one extra shot of key color 0
    expect(state.remaining[0]).toBe(2);
    expect(activeColorCounts(state)[0]).toBe(3);
    expect(activeColorCounts(state)).toEqual(shotsNeeded(state));
  });

  it('counts the ice-break hit even without two-stage cubes', () => {
    const state = createGame(lockedLevel());
    state.iceCells.add(state.grid.index(0, 0, 1)); // color 0 cube
    expect(activeColorCounts(state)[0]).toBe(3);
    expect(activeColorCounts(state)).toEqual(shotsNeeded(state));
  });
});
