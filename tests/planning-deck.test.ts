import { describe, expect, it } from 'vitest';
import { delayedAct, HUMAN_MAX_DELAY_TICKS, passesPlanning } from '../src/core/eval';
import { createGame, firstFreeSlot, step, tapFront } from '../src/core/game';
import { validateLevelFormat } from '../src/core/level';
import { MAX_PLANNING_OPEN, openingPlaces, orderPlanningDeck } from '../src/core/planning-deck';
import { Rng } from '../src/core/rng';
import type { ColorId, PlanningDeckSpec } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { curveWindow } from '../src/levels/puzzle-curve';

const spec: PlanningDeckSpec = { seed: 7, share: 0.5, reach: 10, open: 6 };
/** 30 cannons; color 0 lies on the surface, 1 one shell below, 2 deepest. */
const cannons = Array.from({ length: 30 }, (_, id) => ({ id, color: (id % 3) as ColorId }));
const depth = [0, 1, 2];
const lanes4 = { columns: 4, hiddenBackRow: false };
const ids = (list: readonly { id: number }[]) => list.map((c) => c.id);

describe('planning deck order', () => {
  it('is a deterministic permutation that depends on the seed', () => {
    const a = ids(orderPlanningDeck(cannons, depth, spec, lanes4));
    expect(ids(orderPlanningDeck(cannons, depth, spec, lanes4))).toEqual(a);
    expect([...a].sort((x, y) => x - y)).toEqual(ids(cannons));
    expect(ids(orderPlanningDeck(cannons, depth, { ...spec, seed: 8 }, lanes4))).not.toEqual(a);
  });

  it('puts the deepest cannons where the left two columns draw from', () => {
    const order = orderPlanningDeck(cannons, depth, spec, lanes4);
    for (const place of [0, 1, 4, 5, 8, 9]) expect(order[place]!.color, `place ${place}`).toBe(2);
  });

  it('refuses more opening traps than it has places for, instead of losing cannons', () => {
    for (const open of [-1, 1.5, MAX_PLANNING_OPEN + 1]) {
      expect(() => orderPlanningDeck(cannons, depth, { ...spec, open }, lanes4), `open ${open}`).toThrow(RangeError);
    }
  });

  it('puts the traps of a 3-lane level where its two left columns draw from', () => {
    const order = orderPlanningDeck(cannons, depth, spec, { columns: 3, hiddenBackRow: false });
    for (const place of [0, 1, 3, 4, 6, 7]) expect(order[place]!.color, `place ${place}`).toBe(2);
  });

  it('puts traps only on the lanes of a level with hidden cannons and leaves one column free', () => {
    const layout = { columns: 4, hiddenBackRow: true };
    expect(openingPlaces(layout)).toEqual([0, 1, 2]);
    const order = orderPlanningDeck(cannons, depth, { ...spec, share: 0, open: 3 }, layout);
    for (const place of [0, 1, 2]) expect(order[place]!.color, `place ${place}`).toBe(2);
    // Hidden cannons switched on for a level whose deck has more traps: capped, no crash.
    const capped = orderPlanningDeck(cannons, depth, { ...spec, share: 0, open: 6 }, layout);
    expect(ids(capped)).toEqual(ids(order));
  });

  it('keeps the shells in order when nothing is pulled forward', () => {
    const order = orderPlanningDeck(cannons, depth, { ...spec, share: 0, open: 0 }, lanes4);
    expect(order.map((c) => depth[c.color])).toEqual([...order.map((c) => depth[c.color])].sort());
  });

  it('pulls inner cannons in front of outer ones', () => {
    const order = orderPlanningDeck(cannons, depth, { ...spec, share: 1, open: 0 }, lanes4);
    expect(order.slice(0, 10).some((c) => c.color !== 0)).toBe(true);
  });
});

describe('planning levels', () => {
  const planned = LEVEL_SPECS.filter((s) => s.planningDeck);

  it('are all puzzle levels and no other level', () => {
    expect(planned.map((s) => s.id)).toEqual(LEVEL_SPECS.filter((s) => s.kind === 'puzzle').map((s) => s.id));
  });

  it('keep the five hand-checked trial decks', () => {
    expect([10, 33, 62, 92, 122].map((id) => getLevel(id)!.planningDeck)).toEqual([
      { seed: 1011, share: 0.9, reach: 28, open: 5 },
      { seed: 4000, share: 0.6, reach: 16, open: 4 },
      { seed: 9000, share: 0.3, reach: 8, open: 6 },
      { seed: 10009, share: 0.45, reach: 28, open: 6 },
      { seed: 25001, share: 0.3, reach: 28, open: 4 },
    ]);
  });

  it('never put a key color into the locked column', () => {
    const locked = planned.filter((s) => s.mechanics?.lockedColumn);
    expect(locked.length).toBeGreaterThan(0);
    for (const { id } of locked) {
      const state = createGame(getLevel(id)!);
      const { column, keyColor } = state.lockedColumn!;
      for (const row of state.rows) expect(row[column]?.color, `L${id}`).not.toBe(keyColor);
    }
  });

  it('play the same deck with any match seed (PvP)', () => {
    for (const { id } of planned) {
      const level = getLevel(id)!;
      const solo = createGame(level);
      const match = createGame(level, { seed: 12345 });
      expect([match.rows, match.deck, match.clamCells], `L${id}`).toEqual([solo.rows, solo.deck, solo.clamCells]);
    }
  });

  it('reject parameters outside their range', () => {
    const level = getLevel(10)!;
    expect(validateLevelFormat(level)).toEqual([]);
    for (const bad of [{ seed: -1 }, { share: 1.5 }, { reach: 0 }, { open: MAX_PLANNING_OPEN + 1 }]) {
      const errors = validateLevelFormat({ ...level, planningDeck: { ...level.planningDeck!, ...bad } });
      expect(errors.join(), JSON.stringify(bad)).toContain('planningDeck');
    }
    expect(validateLevelFormat({ ...level, mechanics: { slots: 3 } })).toEqual([]);
    expect(validateLevelFormat({ ...level, mechanics: { hiddenBackRow: true } }).join()).toContain('planningDeck');
  });
});

describe('planning measurement', () => {
  it('waits up to two seconds before a tap', () => {
    const state = createGame(getLevel(1)!);
    const taps: number[] = [];
    const act = delayedAct((s) => {
      if (firstFreeSlot(s) >= 0 && tapFront(s, 0)) taps.push(s.tick);
    }, new Rng(3));
    for (let i = 0; i < 600 && taps.length < 3; i++) {
      act(state);
      step(state);
    }
    const gaps = taps.map((t, i) => t - (taps[i - 1] ?? -1) - 1);
    expect(gaps).toHaveLength(3);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(HUMAN_MAX_DELAY_TICKS);
    expect(Math.max(...gaps)).toBeGreaterThan(0);
  });

  it('applies the limits of normal and gentle planning decks', () => {
    const hard = curveWindow(33);
    const easier = curveWindow(10);
    const ev = { attentiveWins: 6, blindWins: [6, 0, 0, 0], runs: 20 };
    expect(passesPlanning(hard, ev)).toBe(true);
    expect(passesPlanning(hard, { ...ev, attentiveWins: 7 })).toBe(false);
    expect(passesPlanning(hard, { ...ev, blindWins: [0, 0, 7, 0] })).toBe(false);
    expect(passesPlanning(easier, ev)).toBe(false);
    expect(passesPlanning(easier, { ...ev, attentiveWins: 13 })).toBe(true);
    expect(passesPlanning(easier, { ...ev, attentiveWins: 17 })).toBe(false);
    expect(passesPlanning(curveWindow(4), { ...ev, attentiveWins: 17 })).toBe(true);
  });
});
