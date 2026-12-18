import { describe, expect, it } from 'vitest';
import { createGame, TICK_HZ } from '../src/core/game';
import { getLevel } from '../src/levels/index';
import { MECHANICS, mechanicById } from '../src/ui/mechanics';
import {
  MAX_BUBBLES,
  PULSE_TICKS,
  planPulse,
  pulseAt,
  pulseIntensity,
  visiblePulseCells,
  everVisible,
  thinRings,
  MAX_RINGS,
  PULSE_RING_MIN_DIST,
} from '../src/ui/mechanic-pulse';

const state27 = () => createGame(getLevel(27)!);
const lock = mechanicById('lock-stone')!;

describe('mechanic pulse', () => {
  it('duration is 2 s of simulation ticks', () => {
    expect(PULSE_TICKS).toBe(2 * TICK_HZ);
  });

  it('every registry mechanic has a cell function returning grid indices', () => {
    const s = state27();
    for (const m of MECHANICS) {
      const cells = m.cellsOf(s);
      expect(Array.isArray(cells), m.id).toBe(true);
      for (const i of cells) expect(Number.isInteger(i) && i >= 0, `${m.id} ${i}`).toBe(true);
    }
  });

  it('level 27: lock stone cells are exactly the stones of the state', () => {
    const s = state27();
    expect(lock.cellsOf(s).sort()).toEqual([...s.lockStones.keys()].sort());
    expect(lock.cellsOf(s).length).toBeGreaterThan(0);
  });

  it('plan keeps registry order, drops mechanics without cells, bubbles for the first three only', () => {
    const s = state27();
    const rule = mechanicById('three-slots')!; // no cells
    const plan = planPulse([rule, lock], s);
    expect(plan.map((p) => p.mechanic.id)).toEqual(['lock-stone']);
    expect(plan[0]!.bubble).toBe(true);
    const many = Array.from({ length: 5 }, () => lock);
    const p5 = planPulse(many, s);
    expect(p5.map((p) => p.bubble)).toEqual([true, true, true, false, false]);
    expect(MAX_BUBBLES).toBe(3);
  });

  it('plan skips steps whose cells are never visible (0 ticks)', () => {
    const s = state27();
    const { grid } = s;
    const { x: sx, y: sy, z: sz } = grid.size;
    let hidden = -1;
    for (let i = 0; i < sx * sy * sz && hidden < 0; i++) {
      const x = i % sx;
      const z = Math.floor(i / sx) % sz;
      const y = Math.floor(i / (sx * sz));
      if (grid.has(x, y, z) && !everVisible(s, [i])) hidden = i;
    }
    expect(hidden).toBeGreaterThanOrEqual(0);
    const dead = { ...lock, cellsOf: () => [hidden] };
    const plan = planPulse([dead, lock], s);
    expect(plan.map((p) => p.mechanic.id)).toEqual(['lock-stone']);
    expect(planPulse([dead], s)).toEqual([]);
    expect(pulseAt(planPulse([dead], s), 0, 0)).toBeNull();
  });

  it('empty plan without fresh mechanics', () => {
    expect(planPulse([], state27())).toEqual([]);
  });

  it('pulseAt walks the steps in ticks and ends after the last one', () => {
    const s = state27();
    const plan = planPulse([lock, lock], s);
    expect(pulseAt(plan, 100, 99)).toBeNull();
    expect(pulseAt(plan, 100, 100)).toMatchObject({ index: 0, progress: 0 });
    expect(pulseAt(plan, 100, 100 + PULSE_TICKS / 2)!.progress).toBeCloseTo(0.5);
    expect(pulseAt(plan, 100, 100 + PULSE_TICKS)).toMatchObject({ index: 1, progress: 0 });
    expect(pulseAt(plan, 100, 100 + 2 * PULSE_TICKS)).toBeNull();
  });

  it('time stands still when the tick does not advance (pause)', () => {
    const plan = planPulse([lock], state27());
    expect(pulseAt(plan, 0, 30)).toEqual(pulseAt(plan, 0, 30));
  });

  it('intensity is 0..1 and fades to 0 at both ends', () => {
    for (let i = 0; i <= 100; i++) {
      const v = pulseIntensity(i / 100);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(pulseIntensity(0)).toBe(0);
    expect(pulseIntensity(1)).toBeCloseTo(0);
    expect(Math.max(...Array.from({ length: 101 }, (_, i) => pulseIntensity(i / 100)))).toBeGreaterThan(0.9);
  });

  it('visiblePulseCells only keeps cells the camera can see, capped', () => {
    const s = state27();
    const all = lock.cellsOf(s);
    const vis = visiblePulseCells(s, all, 40);
    expect(vis.length).toBeGreaterThan(0);
    expect(vis.length).toBeLessThanOrEqual(all.length);
    expect(visiblePulseCells(s, all, 1).length).toBe(1);
  });

  it('thinRings: a 3x3 field of cells 40 px apart keeps well separated rings, at most MAX_RINGS', () => {
    const pts = Array.from({ length: 9 }, (_, k) => ({ x: (k % 3) * 40, y: Math.floor(k / 3) * 40 }));
    const out = thinRings(pts);
    expect(out.length).toBeLessThan(pts.length);
    expect(out.length).toBeGreaterThanOrEqual(1);
    for (let a = 0; a < out.length; a++)
      for (let b = a + 1; b < out.length; b++)
        expect(Math.hypot(out[a]!.x - out[b]!.x, out[a]!.y - out[b]!.y)).toBeGreaterThanOrEqual(PULSE_RING_MIN_DIST);
    const far = Array.from({ length: 20 }, (_, k) => ({ x: k * 200, y: 0 }));
    expect(thinRings(far)).toHaveLength(MAX_RINGS);
    expect(thinRings([{ x: 5, y: 5 }])).toHaveLength(1);
  });
});
