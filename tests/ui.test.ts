import { describe, expect, it } from 'vitest';
import { classifyGesture, classifyRowGesture, dragRadians, LONG_PRESS_MS, SWIPE_UP_PX } from '../src/ui/gesture';
import {
  displayedSeconds,
  formatLevelTime,
  isUnlocked,
  loadProgress,
  PROGRESS_KEY,
  recordWin,
  setUnlockAll,
  UNLOCK_ALL_KEY,
} from '../src/ui/progress';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, SETTINGS_KEY } from '../src/ui/settings';
import { createTapCounter, stepTapCounter, TAP_COUNT_TARGET, TAP_WINDOW_MS } from '../src/ui/tap-counter';
import { laneGrid } from '../src/ui/lane-grid';
import {
  ADVANCE_ANIM_MS,
  BACK_ROW_SCALE,
  flipStartTransform,
  motionDurationMs,
  PLACE_ANIM_MS,
} from '../src/ui/card-motion';
import { LANES } from '../src/core/game';
import { HAPTICS } from '../src/ui/haptics';

function memoryStorage(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('progress', () => {
  it('starts empty, level 1 unlocked only', () => {
    const p = loadProgress(memoryStorage());
    expect(isUnlocked(p, 1)).toBe(true);
    expect(isUnlocked(p, 2)).toBe(false);
  });

  it('keeps best stars and unlocks the next level', () => {
    const s = memoryStorage();
    recordWin(s, 1, 2);
    recordWin(s, 1, 1);
    const p = loadProgress(s);
    expect(p.stars[1]).toBe(2);
    expect(isUnlocked(p, 2)).toBe(true);
    expect(isUnlocked(p, 3)).toBe(false);
  });

  it('a level cleared with 0 stars still unlocks the next one', () => {
    const s = memoryStorage();
    recordWin(s, 1, 0);
    expect(isUnlocked(loadProgress(s), 2)).toBe(true);
  });

  it('ignores corrupt data', () => {
    expect(loadProgress(memoryStorage({ [PROGRESS_KEY]: '{oops' }))).toEqual({ stars: {}, bestTimeMs: {} });
    expect(loadProgress(memoryStorage({ [PROGRESS_KEY]: '{"stars":{"1":7,"2":3}}' }))).toEqual({
      stars: { 2: 3 },
      bestTimeMs: {},
    });
    expect(
      loadProgress(
        memoryStorage({
          [PROGRESS_KEY]: '{"stars":{"1":3},"bestTimeMs":{"1":-5,"2":0,"3":12.5,"4":"bad","5":15400}}',
        }),
      ),
    ).toEqual({ stars: { 1: 3 }, bestTimeMs: { 5: 15400 } });
    expect(loadProgress(memoryStorage({ [PROGRESS_KEY]: '{"stars":{"1":3},"bestTimeMs":null}' }))).toEqual({
      stars: { 1: 3 },
      bestTimeMs: {},
    });
    expect(loadProgress(memoryStorage({ [PROGRESS_KEY]: '{"stars":{"1":3},"bestTimeMs":[1000]}' }))).toEqual({
      stars: { 1: 3 },
      bestTimeMs: {},
    });
  });

  it('loads legacy saves without bestTimeMs and keeps stars intact', () => {
    const s = memoryStorage({ [PROGRESS_KEY]: JSON.stringify({ stars: { 1: 3, 2: 1 } }) });
    const p = loadProgress(s);
    expect(p).toEqual({ stars: { 1: 3, 2: 1 }, bestTimeMs: {} });
    expect(isUnlocked(p, 3)).toBe(true);
    // Recording a new win with time upgrades the save while keeping previous stars.
    const next = recordWin(s, 1, 2, 18400);
    expect(next).toEqual({ stars: { 1: 3, 2: 1 }, bestTimeMs: { 1: 18400 } });
  });

  it('keeps the shortest bestTimeMs per level and preserves it when timeMs is omitted', () => {
    const s = memoryStorage();
    recordWin(s, 1, 2, 24000);
    expect(loadProgress(s).bestTimeMs[1]).toBe(24000);
    recordWin(s, 1, 3, 30000);
    expect(loadProgress(s)).toEqual({ stars: { 1: 3 }, bestTimeMs: { 1: 24000 } });
    recordWin(s, 1, 1, 18500);
    expect(loadProgress(s)).toEqual({ stars: { 1: 3 }, bestTimeMs: { 1: 18500 } });
    // Faster by sub-second (18500 -> 18100 ms): updates ms, but both display 0:18 (same displayed second).
    recordWin(s, 1, 3, 18100);
    expect(loadProgress(s)).toEqual({ stars: { 1: 3 }, bestTimeMs: { 1: 18100 } });
    expect(formatLevelTime(18500)).toBe('0:18');
    expect(formatLevelTime(18100)).toBe('0:18');
    expect(displayedSeconds(18100) < displayedSeconds(18500)).toBe(false);
    expect(displayedSeconds(17999) < displayedSeconds(18100)).toBe(true);
    recordWin(s, 1, 3);
    expect(loadProgress(s)).toEqual({ stars: { 1: 3 }, bestTimeMs: { 1: 18100 } });
  });

  it('formats level durations as m:ss', () => {
    expect(formatLevelTime(0)).toBe('0:00');
    expect(formatLevelTime(-500)).toBe('0:00');
    expect(formatLevelTime(999)).toBe('0:00');
    expect(formatLevelTime(1000)).toBe('0:01');
    expect(formatLevelTime(18500)).toBe('0:18');
    expect(formatLevelTime(60000)).toBe('1:00');
    expect(formatLevelTime(65400)).toBe('1:05');
    expect(formatLevelTime(754000)).toBe('12:34');
  });

  it('respects unlock key without modifying saved stars', () => {
    const s = memoryStorage();
    const p = loadProgress(s);
    expect(isUnlocked(p, 10, s)).toBe(false);
    setUnlockAll(s);
    expect(s.getItem(UNLOCK_ALL_KEY)).toBe('1');
    expect(s.getItem(PROGRESS_KEY)).toBeNull();
    expect(isUnlocked(p, 10, s)).toBe(true);
    expect(loadProgress(s)).toEqual({ stars: {}, bestTimeMs: {} });
  });
});

describe('progress with a broken storage', () => {
  it('loads empty and records without throwing when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const p = loadProgress(broken);
    expect(p).toEqual({ stars: {}, bestTimeMs: {} });
    expect(() => recordWin(broken, 1, 3, 12000)).not.toThrow();
    expect(isUnlocked(p, 10, broken)).toBe(false);
    expect(() => setUnlockAll(broken)).not.toThrow();
  });
});

describe('settings', () => {
  it('defaults to sound, vibration, and colorSymbols enabled and perf disabled when missing', () => {
    expect(loadSettings(memoryStorage())).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ sound: true, vibration: true, perf: false, colorSymbols: true });
  });

  it('saves and reloads sound, vibration, perf, and colorSymbols flags', () => {
    const s = memoryStorage();
    saveSettings(s, { sound: false, vibration: true, perf: true, colorSymbols: false });
    expect(s.getItem(SETTINGS_KEY)).toBe('{"sound":false,"vibration":true,"perf":true,"colorSymbols":false}');
    expect(loadSettings(s)).toEqual({ sound: false, vibration: true, perf: true, colorSymbols: false });

    saveSettings(s, { sound: true, vibration: false, perf: false, colorSymbols: true });
    expect(loadSettings(s)).toEqual({ sound: true, vibration: false, perf: false, colorSymbols: true });
  });

  it('keeps older stored settings without perf or colorSymbols valid with defaults', () => {
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{"sound":false,"vibration":false}' }))).toEqual({
      sound: false,
      vibration: false,
      perf: false,
      colorSymbols: true,
    });
  });

  it('falls back to defaults for corrupt, non-object, or wrong-typed data', () => {
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{oops' }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: 'null' }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '[]' }))).toEqual(DEFAULT_SETTINGS);
    expect(
      loadSettings(memoryStorage({ [SETTINGS_KEY]: '{"sound":"no","vibration":false,"perf":"yes","colorSymbols":1}' })),
    ).toEqual({
      sound: true,
      vibration: false,
      perf: false,
      colorSymbols: true,
    });
  });

  it('returns defaults and does not throw when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(broken, { sound: false, vibration: false, perf: true, colorSymbols: false })).not.toThrow();
  });
});

describe('level list tap counter', () => {
  it('reaches target on 11 fast taps', () => {
    let state = createTapCounter();
    for (let i = 0; i < TAP_COUNT_TARGET - 1; i++) {
      const res = stepTapCounter(state, true, i * 200);
      expect(res.reached).toBe(false);
      state = res.state;
    }
    const last = stepTapCounter(state, true, (TAP_COUNT_TARGET - 1) * 200);
    expect(last.reached).toBe(true);
    expect(last.state).toEqual(createTapCounter());
  });

  it('restarts when pause exceeds 1500 ms', () => {
    let state = createTapCounter();
    let t = 0;
    for (let i = 0; i < 6; i++) {
      state = stepTapCounter(state, true, t).state;
      t += TAP_WINDOW_MS;
    }
    t += 1;
    const afterPause = stepTapCounter(state, true, t);
    expect(afterPause.reached).toBe(false);
    expect(afterPause.state.count).toBe(1);
    state = afterPause.state;
    for (let i = 0; i < TAP_COUNT_TARGET - 2; i++) {
      t += 100;
      const res = stepTapCounter(state, true, t);
      expect(res.reached).toBe(false);
      state = res.state;
    }
    expect(stepTapCounter(state, true, t + 100).reached).toBe(true);
  });

  it('resets when another target is tapped in between', () => {
    let state = createTapCounter();
    for (let i = 0; i < 6; i++) {
      state = stepTapCounter(state, true, i * 100).state;
    }
    const interrupted = stepTapCounter(state, false, 700);
    expect(interrupted.reached).toBe(false);
    expect(interrupted.state).toEqual(createTapCounter());
    state = interrupted.state;
    for (let i = 0; i < TAP_COUNT_TARGET - 1; i++) {
      const res = stepTapCounter(state, true, 800 + i * 100);
      expect(res.reached).toBe(false);
      state = res.state;
    }
    expect(stepTapCounter(state, true, 800 + (TAP_COUNT_TARGET - 1) * 100).reached).toBe(true);
  });
});

describe('slot gesture', () => {
  it('short tap or swipe up activates/launches, swipe down or long press discards, sideways drag does nothing', () => {
    expect(classifyGesture(2, 3, 120)).toBe('tap');
    expect(classifyGesture(5, 60, 200)).toBe('discard');
    expect(classifyGesture(0, 0, LONG_PRESS_MS)).toBe('discard');
    expect(classifyGesture(60, 10, 200)).toBe('none');
    expect(classifyGesture(0, -60, 200)).toBe('up');
    expect(classifyGesture(20, -SWIPE_UP_PX, 200)).toBe('up');
    expect(classifyGesture(0, -(SWIPE_UP_PX - 1), 200)).toBe('none');
    expect(classifyGesture(70, -50, 200)).toBe('none'); // mostly sideways
  });
});

describe('waiting row gesture', () => {
  it('swipe up moves the item up, a short touch is a tap, anything else does nothing', () => {
    expect(classifyRowGesture(0, -SWIPE_UP_PX)).toBe('up');
    expect(classifyRowGesture(20, -60)).toBe('up');
    expect(classifyRowGesture(3, -4)).toBe('tap');
    expect(classifyRowGesture(0, -(SWIPE_UP_PX - 1))).toBe('none');
    expect(classifyRowGesture(70, -50)).toBe('none'); // mostly sideways
    expect(classifyRowGesture(0, 60)).toBe('none'); // down is not up
  });
});

describe('haptics', () => {
  it('vibrates noticeably on phones (ms values agreed with Frank)', () => {
    expect(HAPTICS).toEqual({
      place: 25,
      activate: 30,
      blocked: 15,
      discard: [40, 50, 40],
      win: [30, 70, 30, 70, 90],
      rocketFound: 20,
      rocketLaunch: [30, 30, 30],
      explosion: [80, 40, 160],
      purchase: 25,
    });
  });
});

describe('lane grid', () => {
  it('puts a side gap between the swung outer lanes and the central ones', () => {
    const g = laneGrid(LANES.map((l) => l.yaw));
    expect(g.template).toBe('minmax(0, 1fr) var(--side-gap) minmax(0, 1fr) minmax(0, 1fr) var(--side-gap) minmax(0, 1fr)');
    expect(g.columns).toEqual([1, 3, 4, 6]);
  });

  it('needs no gap when all lanes face the same way', () => {
    expect(laneGrid([0, 0, 0])).toEqual({ template: 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', columns: [1, 2, 3] });
  });
});

describe('shape drag', () => {
  it('turns half a revolution for a swipe across the whole screen, proportionally less for shorter ones', () => {
    expect(dragRadians(400, 400)).toBeCloseTo(Math.PI);
    expect(dragRadians(-100, 400)).toBeCloseTo(-Math.PI / 4);
    expect(dragRadians(50, 0)).toBe(0);
  });
});

describe('card motion (FLIP)', () => {
  it('computes local transform accounting for target rotation and scale', () => {
    // From (100, 200) to (100, 100) with target rotated 90deg clockwise (scale 1):
    // screen delta is (0, +100), which in a +90deg-rotated local frame is (+100, 0).
    const t = flipStartTransform(
      { left: 80, top: 180, width: 40, height: 40 },
      { scale: 0.92, rotDeg: 0 },
      { left: 80, top: 80, width: 40, height: 40 },
      { scale: 1, rotDeg: 90 },
    );
    expect(t).toBe('translate(100.00px, 0.00px) rotate(-90.00deg) scale(0.9200)');
  });

  it('scales back-to-front advance by BACK_ROW_SCALE', () => {
    const t = flipStartTransform(
      { left: 0, top: 100, width: 40, height: 40 },
      { scale: BACK_ROW_SCALE, rotDeg: 12 },
      { left: 0, top: 0, width: 40, height: 40 },
      { scale: 1, rotDeg: 12 },
    );
    expect(t).toContain(`rotate(0.00deg) scale(${BACK_ROW_SCALE.toFixed(4)})`);
  });

  it('returns null for hidden or zero-width boxes', () => {
    expect(
      flipStartTransform(
        { left: 0, top: 0, width: 0, height: 0 },
        { scale: 1, rotDeg: 0 },
        { left: 0, top: 0, width: 40, height: 40 },
        { scale: 1, rotDeg: 0 },
      ),
    ).toBeNull();
  });

  it('shortens durations under prefers-reduced-motion and scales with game speed', () => {
    expect(PLACE_ANIM_MS).toBe(350);
    expect(motionDurationMs(PLACE_ANIM_MS, 1, false)).toBe(350);
    expect(motionDurationMs(PLACE_ANIM_MS, 1, true)).toBeLessThan(PLACE_ANIM_MS / 2);
    expect(motionDurationMs(ADVANCE_ANIM_MS, 2, false)).toBe(125);
  });
});
