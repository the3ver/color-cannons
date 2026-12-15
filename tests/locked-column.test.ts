import { describe, expect, it } from 'vitest';
import { playLevel } from '../src/core/bot';
import {
  createGame,
  discard,
  isColumnLocked,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  ROCKET_TICKS,
  step,
  tapFront,
  useItem,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import type { Level } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';

function stepUntil(state: GameState, maxTicks: number, pred: (e: GameEvent) => boolean): GameEvent[] {
  const all: GameEvent[] = [];
  for (let i = 0; i < maxTicks; i++) {
    step(state);
    all.push(...state.events);
    const hit = state.events.some(pred);
    state.events.length = 0;
    if (hit) break;
  }
  return all;
}

function makeTinyLevel(voxels: Level['voxels'], mechanics?: Level['mechanics']): Level {
  return {
    format: 1,
    id: 1,
    name: 'LockedColumnTest',
    size: { x: 4, y: 2, z: 3 },
    voxels,
    seed: 42,
    kind: 'fun',
    ...(mechanics ? { mechanics } : {}),
  };
}

describe('R3 locked waiting column (core mechanics)', () => {
  it('blocks tapFront on locked column until the last cube of keyColor is cleared, then unlocks', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 1, color: 0 },
        { x: 1, y: 0, z: 1, color: 0 },
        { x: 2, y: 0, z: 1, color: 1 },
        { x: 3, y: 0, z: 1, color: 2 },
      ],
      { slots: 3, lockedColumn: { column: 2, keyColor: 0 } },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });

    expect(state.lanes).toHaveLength(3);
    expect(state.lockedColumn).toEqual({ column: 2, keyColor: 0 });
    expect(isColumnLocked(state, 2)).toBe(true);
    expect(isColumnLocked(state, 0)).toBe(false);
    expect(isColumnLocked(state, 1)).toBe(false);

    // Locked column holds a non-key cannon and refuses to release it while locked.
    const lockedFrontBefore = state.rows[0][2];
    expect(lockedFrontBefore).not.toBeNull();
    expect(lockedFrontBefore!.color).not.toBe(0);

    state.events.length = 0;
    expect(tapFront(state, 2)).toBe(false);
    expect(state.events).toEqual([{ type: 'blocked' }]);
    expect(state.slots.every((s) => s === null)).toBe(true);
    expect(state.rows[0][2]).toBe(lockedFrontBefore);

    // Clear 1 of 2 keyColor cubes: column must remain locked.
    state.events.length = 0;
    expect(tapFront(state, 0)).toBe(true);
    const ev1 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'hit');
    expect(ev1.some((e) => e.type === 'columnUnlock')).toBe(false);
    expect(state.remaining[0]).toBe(1);
    expect(isColumnLocked(state, 2)).toBe(true);
    expect(tapFront(state, 2)).toBe(false);
    expect(state.rows[0][2]).toBe(lockedFrontBefore);

    // Clear the final keyColor cube: columnUnlock fires immediately.
    state.events.length = 0;
    expect(tapFront(state, 1)).toBe(true);
    const ev2 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'columnUnlock');
    expect(ev2).toContainEqual({ type: 'columnUnlock', column: 2, keyColor: 0 });
    expect(state.remaining[0]).toBe(0);
    expect(state.lockedColumn).toBeNull();
    expect(isColumnLocked(state, 2)).toBe(false);

    // Now the formerly locked column releases its cannon cleanly.
    state.events.length = 0;
    expect(tapFront(state, 2)).toBe(true);
    expect(state.events.some((e) => e.type === 'place' && e.column === 2)).toBe(true);
  });

  it('rejects out-of-range lockedColumn.column', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 1, color: 0 },
        { x: 1, y: 0, z: 1, color: 1 },
        { x: 2, y: 0, z: 1, color: 2 },
      ],
      { slots: 3, lockedColumn: { column: 3, keyColor: 0 } },
    );
    expect(() => createGame(level)).toThrow(RangeError);
  });

  it('never places keyColor cannons into the locked column during initial deal', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 1, color: 0 },
        { x: 1, y: 0, z: 1, color: 1 },
        { x: 2, y: 0, z: 1, color: 2 },
      ],
      { lockedColumn: { column: 0, keyColor: 0 } },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    expect(state.rows[0][0]?.color).not.toBe(0);
    expect(state.rows[1][0]?.color).not.toBe(0);
    const hasKeyUnlocked = [1, 2, 3].some((c) => state.rows[0][c]?.color === 0 || state.rows[1][c]?.color === 0);
    expect(hasKeyUnlocked).toBe(true);
  });

  it('unlocks locked column when the last keyColor cube is destroyed by useItem(rocket)', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 1, color: 0 },
        { x: 3, y: 0, z: 1, color: 1 },
        { x: 3, y: 1, z: 1, color: 2 },
      ],
      { slots: 3, lockedColumn: { column: 2, keyColor: 0 } },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    state.inventory.rocket = 1;
    expect(isColumnLocked(state, 2)).toBe(true);

    state.events.length = 0;
    expect(useItem(state, 'rocket', { x: 0, y: 0, z: 1 })).toBe(true);
    const events = stepUntil(state, ROCKET_TICKS + 5, (e) => e.type === 'columnUnlock');
    expect(events).toContainEqual({ type: 'columnUnlock', column: 2, keyColor: 0 });
    expect(state.remaining[0]).toBe(0);
    expect(state.lockedColumn).toBeNull();
    expect(isColumnLocked(state, 2)).toBe(false);

    state.events.length = 0;
    expect(tapFront(state, 2)).toBe(true);
    expect(state.events.some((e) => e.type === 'place' && e.column === 2)).toBe(true);
  });

  it('never places refillIfNeeded cannons into the locked column', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 1, color: 0 },
        { x: 1, y: 0, z: 1, color: 0 },
        { x: 2, y: 0, z: 1, color: 1 },
        { x: 3, y: 0, z: 1, color: 2 },
        { x: 3, y: 1, z: 1, color: 2 },
      ],
      { slots: 3, lockedColumn: { column: 0, keyColor: 0 } },
    );
    // Col 0 is locked (keyColor 0): during initial deal, the remaining two cannons are both
    // keyColor 0, so rows[1][0] skips them and stays null while rows[1][1] and rows[1][2] fill.
    const state = createGame(level, {
      presetDeck: [
        { color: 1, shots: 1 }, // rows[0][0] (locked col 0)
        { color: 2, shots: 1 }, // rows[0][1]
        { color: 2, shots: 1 }, // rows[0][2]
        { color: 0, shots: 1 }, // skipped by locked col 0 -> rows[1][1]
        { color: 0, shots: 1 }, // rows[1][2]
      ],
    });
    expect(isColumnLocked(state, 0)).toBe(true);
    expect(state.deck).toHaveLength(0);
    const lockedFrontBefore = state.rows[0][0];
    expect(lockedFrontBefore?.color).toBe(1);
    expect(state.rows[1][0]).toBeNull();

    // Discard a non-key cannon (col 2, color 2): rows[0] stays full, rows[1][0] (locked) is the
    // first empty cell in row 1, yet refillIfNeeded must NOT place the refill into locked col 0.
    expect(tapFront(state, 2)).toBe(true);
    expect(discard(state, 0)).toBe(true);
    state.events.length = 0;
    step(state);
    expect(state.events.some((e) => e.type === 'refill')).toBe(true);
    expect(state.rows[0][0]).toBe(lockedFrontBefore);
    expect(state.rows[1][0]).toBeNull();
    expect(state.rows[1][2]?.color).toBe(2);

    // Also discard a keyColor cannon (now at rows[0][2], color 0) -> refill still stays out of locked col 0.
    expect(tapFront(state, 2)).toBe(true);
    expect(discard(state, 0)).toBe(true);
    state.events.length = 0;
    step(state);
    expect(state.events.some((e) => e.type === 'refill')).toBe(true);
    expect(state.rows[0][0]).toBe(lockedFrontBefore);
    expect(state.rows[1][0]).toBeNull();
    expect(state.rows[1][2]?.color).toBe(0);
  });
});

describe('R3 & R5 shipped puzzle levels', () => {
  const r3Specs = LEVEL_SPECS.filter((s) => s.mechanics?.lockedColumn !== undefined);
  const r5Specs = LEVEL_SPECS.filter((s) => s.mechanics?.slots === 3);

  it('has R3 and R5 puzzle levels with no overlap on niche/R1/R2 levels', () => {
    expect(r3Specs.length).toBeGreaterThanOrEqual(4);
    expect(r5Specs.length).toBeGreaterThanOrEqual(4);
    const combined = r3Specs.filter((s) => s.mechanics?.slots === 3);
    expect(combined.length).toBeGreaterThanOrEqual(3);

    for (const spec of [...r3Specs, ...r5Specs]) {
      expect(spec.kind).toBe('puzzle');
      expect(spec.pattern).not.toBe('niche-shells');
      expect(spec.mechanics?.tilt).toBeUndefined();
      expect(spec.mechanics?.twoStage).toBeUndefined();
      expect(spec.mechanics?.lockStones).toBeUndefined();
    }
  });

  it('never traps keyColor cannons in the locked column across 10 seeds per R3 level', () => {
    for (const spec of r3Specs) {
      const level = getLevel(spec.id)!;
      const { column, keyColor } = spec.mechanics!.lockedColumn!;
      for (let k = 0; k < 10; k++) {
        const state = createGame({ ...level, seed: (level.seed + k) >>> 0 });
        expect(state.lockedColumn).toEqual({ column, keyColor });
        expect(state.rows[0][column]?.color).not.toBe(keyColor);
        expect(state.rows[1][column]?.color).not.toBe(keyColor);
        // Locked column rejects tap at start.
        expect(tapFront(state, column)).toBe(false);
      }
    }
  });

  it('bot wins every R3 and R5 level with 0 discards and unlocks every R3 column', () => {
    const ids = [...new Set([...r3Specs, ...r5Specs].map((s) => s.id))];
    for (const id of ids) {
      const level = getLevel(id)!;
      let unlocked = false;
      const res = playLevel(level, { allowDiscard: false }, undefined, (s) => {
        if (s.lockedColumn === null && level.mechanics?.lockedColumn) unlocked = true;
      });
      expect(res.won, `L${id} (${level.name})`).toBe(true);
      expect(res.discards, `L${id} discards`).toBe(0);
      expect(res.stars, `L${id} stars`).toBe(3);
      if (level.mechanics?.lockedColumn) {
        expect(unlocked, `L${id} column unlocked`).toBe(true);
      }
    }
  }, 120000);
});
