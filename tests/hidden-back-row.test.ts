import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { attentiveAct } from '../src/core/eval';
import {
  colorsInPlay,
  createGame,
  isBackRowHidden,
  isColumnLocked,
  isWaitingCannonHidden,
  recolorCannon,
  ROTATION_TICKS,
  tapFront,
} from '../src/core/game';
import type { ColorId, Level } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels/index';
import { worldForLevel } from '../src/levels/worlds';

function hiddenTestLevel(): Level {
  return {
    format: 1,
    id: 999,
    name: 'hidden-test',
    size: { x: 4, y: 4, z: 4 },
    voxels: [
      // Outer shell of color 0, inner core of color 1 and 2
      ...Array.from({ length: 4 * 4 * 4 }, (_, i) => {
        const x = i % 4;
        const z = ((i / 4) | 0) % 4;
        const y = (i / 16) | 0;
        const outer = x === 0 || x === 3 || y === 0 || y === 3 || z === 0 || z === 3;
        const color: ColorId = outer ? 0 : ((1 + ((x + y + z) % 2)) as ColorId);
        return { x, y, z, color };
      }),
    ],
    seed: 12345,
    mechanics: { hiddenBackRow: true },
  };
}

describe('Verdeckte Kanonen (hiddenBackRow)', () => {
  it('in allen Leveln ist die vordere Reihe nie verdeckt; in Mechanik-Leveln ist hinten verdeckt und wird beim Vorrücken aufgedeckt', () => {
    const withHidden: number[] = [];
    for (const spec of LEVEL_SPECS) {
      const level = getLevel(spec.id)!;
      const state = createGame(level);
      const hidden = isBackRowHidden(state);
      expect(hidden, `L${spec.id}`).toBe(level.mechanics?.hiddenBackRow === true);
      if (hidden) {
        withHidden.push(spec.id);
        expect(level.mechanics?.sandstorm, `L${spec.id} nicht mit Sandsturm`).not.toBe(true);
      }

      // Front row (row 0) is NEVER hidden in any level.
      for (let c = 0; c < state.rows[0].length; c++) {
        expect(isWaitingCannonHidden(state, 0, c), `L${spec.id} row 0 col ${c}`).toBe(false);
        const back = state.rows[1][c];
        expect(isWaitingCannonHidden(state, 1, c), `L${spec.id} row 1 col ${c}`).toBe(hidden && back !== null);
      }

      if (hidden) {
        // Tap an unlocked front column: back cannon advances to front and is revealed.
        const col = state.rows[0].findIndex((f, c) => f !== null && !isColumnLocked(state, c));
        expect(col, `L${spec.id} unlocked column`).toBeGreaterThanOrEqual(0);
        const backBefore = state.rows[1][col]!;
        expect(backBefore).not.toBeNull();
        expect(isWaitingCannonHidden(state, 1, col)).toBe(true);

        expect(tapFront(state, col)).toBe(true);
        expect(state.rows[0][col]?.id).toBe(backBefore.id);
        expect(isWaitingCannonHidden(state, 0, col)).toBe(false);
        if (state.rows[1][col] !== null) {
          expect(isWaitingCannonHidden(state, 1, col)).toBe(true);
        }
      }
    }
    expect(withHidden.length).toBeGreaterThanOrEqual(3);
    expect(withHidden[0]).toBe(105);
    expect(withHidden.every((id) => worldForLevel(id).id === 5)).toBe(true);
  }, 60000);

  it('Umfärber lehnt verdeckte Kanonen hinten ab (blocked), funktioniert aber vorne und nach dem Vorrücken', () => {
    const level = getLevel(105)!;
    const state = createGame(level);
    state.inventory.recolor = 2;
    const col = state.rows[0].findIndex((f, c) => f !== null && !isColumnLocked(state, c));
    expect(col).toBeGreaterThanOrEqual(0);

    const back = state.rows[1][col]!;
    const otherForBack = colorsInPlay(state).find((c) => c !== back.color)!;
    state.events.length = 0;
    expect(recolorCannon(state, { row: 1, column: col }, otherForBack)).toBe(false);
    expect(state.events.some((e) => e.type === 'blocked')).toBe(true);
    expect(state.inventory.recolor).toBe(2);
    expect(state.rows[1][col]!.color).toBe(back.color);

    // Front row cannon can still be recolored.
    const front = state.rows[0][col]!;
    const otherForFront = colorsInPlay(state).find((c) => c !== front.color)!;
    state.events.length = 0;
    expect(recolorCannon(state, { row: 0, column: col }, otherForFront)).toBe(true);
    expect(state.inventory.recolor).toBe(1);
    expect(state.rows[0][col]!.color).toBe(otherForFront);

    // Once the back cannon advances to row 0, it is revealed and can be recolored.
    expect(tapFront(state, col)).toBe(true);
    expect(state.rows[0][col]?.id).toBe(back.id);
    expect(isWaitingCannonHidden(state, 0, col)).toBe(false);
    expect(recolorCannon(state, { row: 0, column: col }, otherForBack)).toBe(true);
    expect(state.inventory.recolor).toBe(0);
    expect(state.rows[0][col]!.color).toBe(otherForBack);
  });

  it('Bot und Eval kennen die Farbe verdeckter Kanonen hinten nicht', () => {
    const base = hiddenTestLevel();
    const runDig = (backColorCol0: ColorId, backColorCol1: ColorId, hidden: boolean): number => {
      const state = createGame({ ...base, mechanics: hidden ? { hiddenBackRow: true } : undefined });
      // Force front row to only non-visible inner colors (1 and 2) with equal shots so back row would break ties.
      for (let c = 0; c < state.rows[0].length; c++) {
        state.rows[0][c] = { id: 100 + c, kind: 'cannon', color: 1, shots: 10 };
        state.rows[1][c] = { id: 200 + c, kind: 'cannon', color: 2, shots: 10 };
      }
      // Put visible outer color 0 in back row at col 0 or col 1.
      state.rows[1][0]!.color = backColorCol0;
      state.rows[1][1]!.color = backColorCol1;
      state.tick = ROTATION_TICKS; // stalled: forces bot to dig
      const mem = newBotMemory();
      mem.lastInput = 0;
      mem.lastCount = state.grid.count;
      botAct(state, { allowDiscard: false }, mem);
      // Which column was tapped? The one whose front id changed from 100+c.
      return state.rows[0].findIndex((f, c) => f?.id !== 100 + c);
    };

    // Without hiddenBackRow, the bot peeks at rows[1] and digs the column with visible color 0 behind it.
    expect(runDig(2, 0, false)).toBe(1);
    expect(runDig(0, 2, false)).toBe(0);

    // With hiddenBackRow, the bot MUST NOT peek at rows[1]: both layouts yield the exact same column (0).
    expect(runDig(2, 0, true)).toBe(0);
    expect(runDig(0, 2, true)).toBe(0);

    // attentiveAct only inspects rows[0]: changing rows[1] never changes its decision.
    const sA = createGame(base);
    const sB = createGame(base);
    for (let c = 0; c < sB.rows[1].length; c++) {
      if (sB.rows[1][c]) sB.rows[1][c]!.color = ((sB.rows[1][c]!.color + 1) % 3) as ColorId;
    }
    attentiveAct(sA);
    attentiveAct(sB);
    expect(sA.slots.map((s) => s?.id ?? null)).toEqual(sB.slots.map((s) => s?.id ?? null));
  });
});
