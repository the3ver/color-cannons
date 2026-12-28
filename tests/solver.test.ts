import { describe, expect, it } from 'vitest';
import { playLevel } from '../src/core/bot';
import { evaluateColorBlind, isStuck, laneAct } from '../src/core/eval';
import { createGame, step, tapFront } from '../src/core/game';
import { cloneState, searchSolution, solveLevel } from '../src/core/solver';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { getLevel } from '../src/levels';
import { measureDuration } from '../src/core/duration';
import { TICK_HZ } from '../src/core/game';

/** 3x3x3 block of color 0 whose center cube (color 1) is invisible until the shell opens. */
function buried(): Level {
  const voxels: Voxel[] = [];
  for (let x = 0; x < 3; x++)
    for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) voxels.push({ x, y, z, color: x === 1 && y === 1 && z === 1 ? 1 : 0 });
  return { format: 1, id: 999, name: 'buried', size: { x: 3, y: 3, z: 3 }, voxels, seed: 1, kind: 'puzzle' };
}

const deck = (...colors: ColorId[]) => colors.map((color) => ({ color, shots: 5 }));

describe('cloneState', () => {
  it('copies a running game that then evolves identically and independently', () => {
    const state = createGame(getLevel(1)!);
    tapFront(state, 1);
    for (let i = 0; i < 30; i++) step(state);
    const copy = cloneState(state);
    expect(copy.level).toBe(state.level);
    for (let i = 0; i < 300; i++) step(state);
    expect(copy.tick).toBe(state.tick - 300);
    expect(copy.grid.count).toBeGreaterThan(state.grid.count);
    for (let i = 0; i < 300; i++) step(copy);
    expect(copy.grid.voxels()).toEqual(state.grid.voxels());
    expect(copy.slots).toEqual(state.slots);
    expect(copy.rows).toEqual(state.rows);
    expect(copy.rng.next()).toBe(state.rng.next());
    expect(copy.rocketCells).toBe(copy.marks.rocket);
  });
});

describe('laneAct', () => {
  const placedFrom = (avoid: number, lockedEmpty: number[] = []) => {
    const state = createGame(getLevel(1)!);
    for (const c of lockedEmpty) state.rows[0][c] = null;
    const before = state.rows[0].map((c) => c?.id);
    for (let i = 0; i < 6; i++) step(state);
    laneAct(avoid)(state);
    const placed = state.slots.find((s) => s !== null);
    return before.indexOf(placed?.id);
  };

  it('taps the leftmost column that is not avoided', () => {
    expect(placedFrom(0)).toBe(1);
    expect(placedFrom(2)).toBe(0);
    expect(placedFrom(0, [1])).toBe(2);
  });

  it('takes the avoided column only when no other column is tappable', () => {
    expect(placedFrom(0, [1, 2, 3])).toBe(0);
  });
});

describe('isStuck', () => {
  it('is true when the landed cannons cannot hit and no slot is free', () => {
    const state = createGame(buried(), { presetDeck: deck(1, 1, 1, 1, 1, 1, 1, 1, 0) });
    expect(isStuck(state)).toBe(false);
    for (let c = 0; c < 4; c++) tapFront(state, c);
    for (let i = 0; i < 60; i++) step(state);
    expect(isStuck(state)).toBe(true);
  });
});

describe('solver', () => {
  it('finds no solution when every reachable cannon has a buried color', () => {
    const result = searchSolution(buried(), { presetDeck: deck(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0) });
    expect(result.won).toBe(false);
    expect(result.taps).toEqual([]);
  });

  it('plans around traps and stops at its budget', () => {
    const opts = { presetDeck: deck(1, 0, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0) };
    expect(searchSolution(buried(), opts).won).toBe(true);
    expect(searchSolution(buried(), opts, 1)).toMatchObject({ won: false, nodes: 1 });
  });

  // The shipped seeds are all solved by the bot; these other deck seeds are where it blocks itself.
  it.each([
    [57, 2],
    [65, 1],
    [89, 6],
  ])('wins level %i with deck seed +%i, where the bot blocks itself', (id, offset) => {
    const level = getLevel(id)!;
    const shifted = { ...level, seed: (level.seed + offset) >>> 0 };
    expect(playLevel(shifted, { allowDiscard: false }, 60 * 60 * 20).won).toBe(false);
    const result = searchSolution(shifted);
    expect(result.won).toBe(true);
    expect(searchSolution(shifted)).toEqual(result);
  });

  it('marks a searched win on a level with hidden cannons as knowing their colors', () => {
    const level = getLevel(105)!;
    expect(level.mechanics?.hiddenBackRow).toBe(true);
    expect(solveLevel({ ...level, seed: (level.seed + 2) >>> 0 })).toMatchObject({ won: true, by: 'search', knowsHidden: true });
  });

  it('measures a game length with an eager line that taps instead of waiting for a better view', () => {
    const level = getLevel(62)!;
    const patient = searchSolution(level);
    const eager = searchSolution(level, undefined, undefined, 'eager');
    expect([patient.won, eager.won]).toEqual([true, true]);
    expect(eager.ticks).toBeLessThan(patient.ticks);
    expect(measureDuration(level)).toEqual({ won: true, seconds: eager.ticks / TICK_HZ });
  });

  it('uses the bot result when the bot already wins', () => {
    expect(solveLevel(getLevel(10)!)).toEqual({ won: true, by: 'bot', nodes: 0, knowsHidden: false });
  });
});

describe('evaluateColorBlind', () => {
  it('reports the avoided column with the most wins', () => {
    const fun = evaluateColorBlind(getLevel(1)!, 2);
    expect(fun).toEqual({ column: 0, wins: 2, runs: 2, shippedWins: [true, true, true, true] });
  });

  it('tilts for a color that only shows from above, like any player would', () => {
    expect(getLevel(56)!.mechanics?.tilt).toBe(true);
    // Without its planning deck, which asks for more than tilting.
    expect(evaluateColorBlind({ ...getLevel(56)!, planningDeck: undefined }, 1).shippedWins[0]).toBe(true);
  });
});
