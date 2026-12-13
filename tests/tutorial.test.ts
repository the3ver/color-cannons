import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, step, tapFront } from '../src/core/game';
import { ITEMS } from '../src/core/items';
import { validateLevelFormat } from '../src/core/level';
import { LEVEL_COUNT } from '../src/core/types';
import { LEVELS } from '../src/levels';
import { checkLevel } from '../src/levels/check';
import { getTutorialLevel, TUTORIAL_LEVELS } from '../src/levels/tutorial';
import {
  advanceTutorial,
  createTutorial,
  getTutorialStepSpec,
  isTutorialActionAllowed,
  isTutorialActive,
  loadTutorialRecord,
  saveTutorialRecord,
  shouldAutoStartTutorial,
  TUTORIAL_DRAG_THRESHOLD_RAD,
  TUTORIAL_KEY,
  TUTORIAL_SHOP_COINS,
  type TutorialAction,
  type TutorialStepId,
} from '../src/ui/tutorial';

describe('tutorial levels', () => {
  it(`ships 3 tutorial levels separate from the ${LEVEL_COUNT} normal LEVELS`, () => {
    expect(TUTORIAL_LEVELS).toHaveLength(3);
    expect(TUTORIAL_LEVELS.map((t) => t.stage)).toEqual([1, 2, 3]);
    expect(LEVELS).toHaveLength(LEVEL_COUNT);
    for (const t of TUTORIAL_LEVELS) {
      expect(getTutorialLevel(t.stage)).toBe(t);
    }
  });

  it('every tutorial level passes validateLevelFormat and checkLevel', () => {
    for (const t of TUTORIAL_LEVELS) {
      expect(validateLevelFormat(t.level), t.level.name).toEqual([]);
      expect(checkLevel(t.level), t.level.name).toMatchObject({ ok: true, errors: [] });
    }
  });

  it('every tutorial level with its presetDeck is solved by the autoplay bot without discarding', () => {
    for (const t of TUTORIAL_LEVELS) {
      const state = createGame(t.level, { presetDeck: t.presetDeck });
      const mem = newBotMemory();
      let discards = 0;
      for (let tick = 0; tick < 20_000 && state.status === 'playing'; tick++) {
        botAct(state, { allowDiscard: false }, mem);
        step(state);
        for (const e of state.events) {
          if (e.type === 'discard') discards++;
        }
        state.events.length = 0;
      }
      expect(state.status, t.level.name).toBe('won');
      expect(discards, t.level.name).toBe(0);
    }
  });
});

describe('tutorial T1 guided path', () => {
  it('is won by tapping only the guided front columns 0, 1, 2 (proof 16 path)', () => {
    const t1 = getTutorialLevel(1);
    const state = createGame(t1.level, { presetDeck: t1.presetDeck });
    for (const col of [0, 1, 2]) expect(tapFront(state, col)).toBe(true);
    for (let tick = 0; tick < 20_000 && state.status === 'playing'; tick++) {
      step(state);
      state.events.length = 0;
    }
    expect(state.status).toBe('won');
  });
});

describe('createGame presetDeck', () => {
  it('deals preset cannons in exact order without shuffling', () => {
    const t1 = getTutorialLevel(1);
    const state = createGame(t1.level, { presetDeck: t1.presetDeck });
    const front = state.rows[0].map((c) => (c ? { color: c.color, shots: c.shots } : null));
    // T1 deals 3 cannons (one per color, 6 shots = 6 cubes each): column 3 stays empty.
    expect(front).toEqual([...t1.presetDeck.slice(0, 4), null]);
    expect(t1.presetDeck).toHaveLength(3);
    expect(state.rows[1].every((c) => c === null)).toBe(true);
    expect(state.deck).toHaveLength(0);
  });

  it('rejects empty presetDeck or non-positive shots', () => {
    const t1 = getTutorialLevel(1);
    expect(() => createGame(t1.level, { presetDeck: [] })).toThrow(RangeError);
    expect(() => createGame(t1.level, { presetDeck: [{ color: 0, shots: 0 }] })).toThrow(RangeError);
    expect(() => createGame(t1.level, { presetDeck: [{ color: 0, shots: -3 }] })).toThrow(RangeError);
    expect(() => createGame(t1.level, { presetDeck: [{ color: 0, shots: 2.5 }] })).toThrow(RangeError);
  });
});

describe('tutorial state machine', () => {
  it('walks cleanly from t1-tap-first through shop and rocket to done', () => {
    let s = createTutorial();
    expect(s.step).toBe('t1-tap-first');
    expect(isTutorialActive(s)).toBe(true);
    expect(s.outcome).toBeNull();
    expect(getTutorialStepSpec(s.step).text).toContain('Hier tippen');

    // Wrong column is blocked and leaves state unchanged.
    expect(isTutorialActionAllowed(s, { type: 'tapFront', column: 1 })).toBe(false);
    expect(advanceTutorial(s, { type: 'tapFront', column: 1 })).toBe(s);
    expect(isTutorialActionAllowed(s, { type: 'dragShape', deltaRad: 1 })).toBe(false);

    // Step 1 -> Step 2
    s = advanceTutorial(s, { type: 'tapFront', column: 0 });
    expect(s.step).toBe('t1-explain-color');
    expect(isTutorialActionAllowed(s, { type: 'tapFront', column: 0 })).toBe(false);
    expect(isTutorialActionAllowed(s, { type: 'tapFront', column: 1 })).toBe(true);

    // Step 2 -> T1 free play
    s = advanceTutorial(s, { type: 'tapFront', column: 1 });
    expect(s.step).toBe('t1-free');
    expect(getTutorialStepSpec(s.step).target).toBeNull();
    expect(isTutorialActionAllowed(s, { type: 'tapFront', column: 2 })).toBe(true);
    expect(advanceTutorial(s, { type: 'tapFront', column: 2 })).toBe(s);

    // T1 win -> T2 drag shape
    s = advanceTutorial(s, { type: 'winNext' });
    expect(s.step).toBe('t2-drag-shape');
    expect(s.stage).toBe(2);
    expect(isTutorialActionAllowed(s, { type: 'tapFront', column: 0 })).toBe(false);

    // Small drag accumulates without completing yet
    s = advanceTutorial(s, { type: 'dragShape', deltaRad: TUTORIAL_DRAG_THRESHOLD_RAD * 0.4 });
    expect(s.step).toBe('t2-drag-shape');
    // Crossing threshold advances to t2-free
    s = advanceTutorial(s, { type: 'dragShape', deltaRad: TUTORIAL_DRAG_THRESHOLD_RAD * 0.7 });
    expect(s.step).toBe('t2-free');

    // T2 win -> Shop with isolated tutorial wallet
    s = advanceTutorial(s, { type: 'winNext' });
    expect(s.step).toBe('shop-buy-rocket');
    expect(s.wallet.coins).toBe(TUTORIAL_SHOP_COINS);
    expect(s.wallet.coins).toBe(ITEMS.rocket.price);
    expect(s.wallet.items.rocket).toBe(0);

    // Non-rocket items and Start are blocked until rocket is bought
    expect(isTutorialActionAllowed(s, { type: 'shopBuy', item: 'turbo' })).toBe(false);
    expect(isTutorialActionAllowed(s, { type: 'shopStart' })).toBe(false);

    // Buy rocket -> shop-start
    s = advanceTutorial(s, { type: 'shopBuy', item: 'rocket' });
    expect(s.step).toBe('shop-start');
    expect(s.wallet.coins).toBe(0);
    expect(s.wallet.items.rocket).toBe(1);
    expect(isTutorialActionAllowed(s, { type: 'shopBuy', item: 'rocket' })).toBe(false);

    // Start -> T3 rocket step
    s = advanceTutorial(s, { type: 'shopStart' });
    expect(s.step).toBe('t3-use-rocket');
    expect(s.stage).toBe(3);
    expect(isTutorialActionAllowed(s, { type: 'tapFront', column: 0 })).toBe(false);
    expect(isTutorialActionAllowed(s, { type: 'aimItem', item: 'rocket' })).toBe(true);
    expect(isTutorialActionAllowed(s, { type: 'aimItem', item: 'turbo' })).toBe(false);

    // Aiming does not advance yet; launching rocket advances to t3-free
    expect(advanceTutorial(s, { type: 'aimItem', item: 'rocket' })).toBe(s);
    s = advanceTutorial(s, { type: 'useItem', item: 'rocket' });
    expect(s.step).toBe('t3-free');
    expect(s.wallet.items.rocket).toBe(0);

    // T3 win -> done
    s = advanceTutorial(s, { type: 'winNext' });
    expect(s.step).toBe('done');
    expect(isTutorialActive(s)).toBe(false);
    expect(s.outcome).toBe('completed');
  });

  it('skip transitions immediately to done with outcome=skipped from every active step', () => {
    const stepsToVisit: Array<{ step: TutorialStepId; next?: TutorialAction }> = [
      { step: 't1-tap-first', next: { type: 'tapFront', column: 0 } },
      { step: 't1-explain-color', next: { type: 'tapFront', column: 1 } },
      { step: 't1-free', next: { type: 'winNext' } },
      { step: 't2-drag-shape', next: { type: 'dragShape', deltaRad: 1 } },
      { step: 't2-free', next: { type: 'winNext' } },
      { step: 'shop-buy-rocket', next: { type: 'shopBuy', item: 'rocket' } },
      { step: 'shop-start', next: { type: 'shopStart' } },
      { step: 't3-use-rocket', next: { type: 'useItem', item: 'rocket' } },
      { step: 't3-free' },
    ];

    let cur = createTutorial();
    for (const entry of stepsToVisit) {
      expect(cur.step).toBe(entry.step);
      const skipped = advanceTutorial(cur, { type: 'skip' });
      expect(skipped.step).toBe('done');
      expect(skipped.outcome).toBe('skipped');
      expect(isTutorialActive(skipped)).toBe(false);
      if (entry.next) cur = advanceTutorial(cur, entry.next);
    }
  });
});

describe('tutorial persistence (tutorial.v1)', () => {
  function memoryStorage(init: Record<string, string> = {}) {
    const data = new Map(Object.entries(init));
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  }

  it('auto-starts only when no tutorial record exists and no levels are cleared', () => {
    const s = memoryStorage();
    expect(loadTutorialRecord(s)).toBeNull();
    expect(shouldAutoStartTutorial(s, 0)).toBe(true);
    expect(shouldAutoStartTutorial(s, 1)).toBe(false);

    saveTutorialRecord(s, 'skipped');
    expect(s.getItem(TUTORIAL_KEY)).toBe('{"status":"skipped"}');
    expect(loadTutorialRecord(s)).toEqual({ status: 'skipped' });
    expect(shouldAutoStartTutorial(s, 0)).toBe(false);

    saveTutorialRecord(s, 'completed');
    expect(loadTutorialRecord(s)).toEqual({ status: 'completed' });
    expect(shouldAutoStartTutorial(s, 0)).toBe(false);
  });

  it('ignores corrupt records and does not throw on broken storage', () => {
    expect(loadTutorialRecord(memoryStorage({ [TUTORIAL_KEY]: '{bad' }))).toBeNull();
    expect(loadTutorialRecord(memoryStorage({ [TUTORIAL_KEY]: '{"status":"other"}' }))).toBeNull();
    expect(loadTutorialRecord(memoryStorage({ [TUTORIAL_KEY]: 'null' }))).toBeNull();

    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadTutorialRecord(broken)).toBeNull();
    expect(() => saveTutorialRecord(broken, 'completed')).not.toThrow();
  });
});
