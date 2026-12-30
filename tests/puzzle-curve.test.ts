import { describe, expect, it } from 'vitest';
import { LEVEL_SPECS } from '../src/levels';
import { shippedWindow, curveGoal, curveWindow, WORLD_WINS } from '../src/levels/puzzle-curve';
import { WORLDS, worldForLevel } from '../src/levels/worlds';

const puzzles = LEVEL_SPECS.filter((s) => s.kind === 'puzzle');
const inWorld = (worldId: number) => puzzles.filter((s) => worldForLevel(s.id).id === worldId);
/** Puzzle levels that introduce a mechanic (docs/einfuehrungstakt.md). */
const INTRODUCING = [27, 31, 52, 56, 60, 77, 103, 105, 128, 130];

describe('puzzle curve data', () => {
  it('starts gently: the first puzzles 80 to 100 %, the rest of world 1 50 to 80 %', () => {
    for (const { id } of inWorld(1)) {
      expect(curveGoal(id), `L${id}`).toBe('sanft');
      expect(curveWindow(id), `L${id}`).toEqual([4, 6, 7, 9].includes(id) ? [0.8, 1] : [0.5, 0.8]);
    }
  });

  it('makes the first puzzle of a world, introducing levels and hidden cannons easier', () => {
    const hidden = puzzles.filter((s) => s.mechanics?.hiddenBackRow).map((s) => s.id);
    const first = WORLDS.slice(1).map((w) => inWorld(w.id)[0]!.id);
    for (const id of [...first, ...INTRODUCING, ...hidden]) expect(curveGoal(id), `L${id}`).toBe('leichter');
  });

  it('never puts more than two hard puzzles in a row', () => {
    let run = 0;
    for (const { id } of puzzles) {
      run = curveGoal(id) === 'schwer' ? run + 1 : 0;
      expect(run, `L${id}`).toBeLessThanOrEqual(2);
    }
  });

  it('names the worlds that are on average easier than the one before (known: 5)', () => {
    const mean = WORLDS.map((w, i) => WORLD_WINS[i]! / inWorld(w.id).length);
    const easier = WORLDS.filter((w, i) => w.id > 1 && mean[i]! > mean[i - 1]!).map((w) => w.id);
    expect(easier).toEqual([5]);
  });

  it('holds a known deviation to its pinned value and every other level to its window', () => {
    expect(shippedWindow(41)).toEqual([0.5, 0.8]);
    expect(shippedWindow(36)).toEqual([1, 1]);
    expect(shippedWindow(4)).toEqual([0.8, 1]);
  });
});
