import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { playLevel } from '../src/core/bot';
import { createGame, findTarget, laneArc, LANES, LANES_3, lanesFor, laneTiltDeg, slotWorldPosition } from '../src/core/game';
import type { Level } from '../src/core/types';
import { getLevel } from '../src/levels';
import { laneGrid } from '../src/ui/lane-grid';

function withSlots(level: Level, slots: 3 | 4): Level {
  return { ...level, mechanics: { ...level.mechanics, slots } };
}

describe('lanes per level', () => {
  it('defaults to the 4-lane layout', () => {
    const lvl = getLevel(1)!;
    expect(lanesFor(lvl)).toBe(LANES);
    const s = createGame(lvl);
    expect(s.lanes).toBe(LANES);
    expect(s.slots).toHaveLength(4);
    expect(s.rows[0]).toHaveLength(4);
    expect(lanesFor(withSlots(lvl, 4))).toBe(LANES);
  });

  it('mechanics.slots = 3 gives 3 slots and 3 waiting columns', () => {
    const s = createGame(withSlots(getLevel(1)!, 3));
    expect(s.lanes).toBe(LANES_3);
    expect(LANES_3).toBe(BALANCE.lanes.positions3);
    expect(s.slots).toHaveLength(3);
    expect(s.rows[0]).toHaveLength(3);
    expect(s.rows[1]).toHaveLength(3);
    expect(s.rows[0].every((c) => c !== null)).toBe(true);
  });

  it('3-lane layout: flanks swung out, centre faces the shape', () => {
    expect(LANES_3.map((l) => l.yaw)).toEqual([-0.75, 0, 0.75]);
    expect(laneTiltDeg(1, LANES_3)).toBe(0);
    expect(laneTiltDeg(0, LANES_3)).toBeGreaterThan(0);
    expect(laneArc(0, LANES_3).liftPx).toBeGreaterThan(laneArc(1, LANES_3).liftPx);
    expect(() => slotWorldPosition(getLevel(1)!, 3, LANES_3)).toThrow(/no lane/);
    expect(laneGrid(LANES_3.map((l) => l.yaw)).columns).toEqual([1, 3, 5]);
  });

  it('3 lanes keep the cell size of the 4-lane layout, spare width goes into the spacers', () => {
    const g = laneGrid(
      LANES_3.map((l) => l.yaw),
      LANES.map((l) => l.yaw),
    );
    const cell = 'calc((100% - 2 * var(--side-gap) - 5 * var(--lane-gap)) / 4)';
    const spacer = 'minmax(var(--side-gap), 1fr)';
    expect(g).toEqual({ template: `${cell} ${spacer} ${cell} ${spacer} ${cell}`, columns: [1, 3, 5] });
  });

  it('targets come from the 3-lane positions', () => {
    const s = createGame(withSlots(getLevel(1)!, 3));
    for (let slot = 0; slot < 3; slot++) {
      for (const c of [0, 1, 2, 3, 4, 5] as const) findTarget(s, slot, c);
    }
    expect(() => findTarget(s, 3, 0)).toThrow(/no lane/);
  });

  it.each([1, 2, 3, 6])('bot wins level %i with 3 slots', (id) => {
    const r = playLevel(withSlots(getLevel(id)!, 3), { allowDiscard: true });
    expect(r.won).toBe(true);
  });
});
