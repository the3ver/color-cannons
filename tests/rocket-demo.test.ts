import { describe, expect, it } from 'vitest';
import { createGame, PLACE_TICKS, PROJECTILE_TICKS, step, tapFront, type GameEvent } from '../src/core/game';
import { LEVEL_SPECS, LEVELS } from '../src/levels';
import { DEMO_LANE, DEMO_LEVEL, rocketDemoCells } from '../src/ui/rocket-demo';

describe('rocket demo (?rocketdemo=1)', () => {
  it('uses a fun level so front cannons fire immediately', () => {
    expect(LEVEL_SPECS[DEMO_LEVEL - 1]?.kind).toBe('fun');
  });

  it('marks the surface cubes in the colour of the demo lane front cannon', () => {
    const s = createGame(LEVELS[DEMO_LEVEL - 1]!);
    const front = s.rows[0][DEMO_LANE]!;
    if (front.kind !== 'cannon') throw new Error('demo lane must start with a cannon');
    const cells = rocketDemoCells(s);
    expect(cells.size).toBeGreaterThan(0);
    for (const i of cells) {
      const x = i % s.grid.size.x;
      const z = Math.floor(i / s.grid.size.x) % s.grid.size.z;
      const y = Math.floor(i / (s.grid.size.x * s.grid.size.z));
      expect(s.grid.index(x, y, z)).toBe(i);
      expect(s.grid.color(x, y, z)).toBe(front.color);
      expect(s.grid.isSurface(x, y, z)).toBe(true);
    }
  });

  it('the first hit of the demo cannon releases a rocket, whenever it is fired', () => {
    for (const wait of [0, 37, 400, 777, 1200]) {
      const s = createGame(LEVELS[DEMO_LEVEL - 1]!);
      s.rocketCells = rocketDemoCells(s);
      for (let i = 0; i < wait; i++) step(s);
      tapFront(s, DEMO_LANE);
      const events: GameEvent[] = [];
      for (let i = 0; i < PLACE_TICKS + PROJECTILE_TICKS + 40 && !events.some((e) => e.type === 'hit'); i++) {
        s.events.length = 0;
        step(s);
        events.push(...s.events);
      }
      const hit = events.findIndex((e) => e.type === 'hit');
      expect(hit).toBeGreaterThanOrEqual(0);
      expect(events[hit + 1]?.type).toBe('itemFound');
    }
  });
});
