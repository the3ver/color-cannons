import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, ROTATION_TICKS, SLOT_COUNT, step } from '../src/core/game';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { LEVELS } from '../src/levels';
import { defineBotLevelSuite } from './bot-suite';

defineBotLevelSuite('autoplay bot (levels 1..10)', LEVELS.slice(0, 10), {
  checkDiscard: true,
  determinism: [LEVELS[0]!, LEVELS[9]!],
});

describe('bot and items', () => {
  it('never uses items, even with rockets in stock', () => {
    const s = createGame(LEVELS[4]!);
    s.inventory.rocket = 3;
    const mem = newBotMemory();
    for (let i = 0; i < 60 * 20; i++) {
      botAct(s, { allowDiscard: true }, mem);
      step(s);
      expect(s.events.some((e) => e.type === 'rocketLaunch')).toBe(false);
      s.events.length = 0;
    }
    expect(s.inventory.rocket).toBe(3);
  });
});

describe('bot stall fallback', () => {
  it('does not prematurely place a low-score cannon while an active cannon is still destroying cubes', () => {
    // 10x10x3 slab of color 0 (299 cubes, takes > ROTATION_TICKS to shoot at 4 shots/s) with
    // 1 buried color-1 cube at the centre (5,5,1) and 1 visible color-1 cube on top (5,5,3),
    // so score = 1/2 < 1 and placing the color-1 cannon would stall on slot 1.
    const voxels: Voxel[] = [];
    for (let z = 0; z < 3; z++)
      for (let y = 0; y < 10; y++)
        for (let x = 0; x < 10; x++) {
          const isBuried = x === 5 && y === 5 && z === 1;
          voxels.push({ x, y, z, color: (isBuried ? 1 : 0) as ColorId });
        }
    voxels.push({ x: 5, y: 5, z: 3, color: 1 as ColorId });
    const lvl: Level = { format: 1, id: 1, name: 'progress', size: { x: 10, y: 10, z: 4 }, voxels, seed: 7, bufferPct: 0.1 };
    const s = createGame(lvl);
    s.slots = [{ kind: 'cannon', id: 9001, color: 0, shots: 300, active: true, landingTicks: 0, cooldown: 0 }, null, null, null];
    s.rows[0] = [null, { kind: 'cannon', id: 9002, color: 1, shots: 50 }, null, null];
    s.rows[1] = [null, null, null, null];
    s.deck = [];
    const mem = newBotMemory();
    const startCount = s.grid.count;
    for (let t = 0; t < ROTATION_TICKS + 60; t++) {
      botAct(s, { allowDiscard: false }, mem);
      step(s);
      s.events.length = 0;
    }
    expect(s.grid.count).toBeLessThan(startCount - 50);
    // Slot 0 was actively destroying cubes the whole time; slot 1 must not be clogged with the low-score cannon.
    expect(s.slots[1]).toBeNull();
  });

  it('discards a stalled slot to dig when all slots and front-row cannons are hidden colors', () => {
    // 5x5x5 cube: color 0 outer shell, color 1 & 2 completely buried core.
    const voxels: Voxel[] = [];
    for (let y = 0; y < 5; y++) {
      for (let z = 0; z < 5; z++) {
        for (let x = 0; x < 5; x++) {
          const buried = x >= 1 && x <= 3 && z >= 1 && z <= 3 && y <= 3;
          const color: ColorId = buried ? (y < 2 ? 1 : 2) : 0;
          voxels.push({ x, y, z, color });
        }
      }
    }
    const lvl: Level = { format: 1, id: 1, name: 'buried', size: { x: 5, y: 5, z: 5 }, voxels, seed: 9, bufferPct: 0.1 };
    const s = createGame(lvl);
    // Clog all slots and front row with buried color 1; put surface color 0 in back row.
    for (let i = 0; i < SLOT_COUNT; i++) {
      s.slots[i] = { kind: 'cannon', id: 9500 + i, color: 1, shots: 20, active: true, landingTicks: 0, cooldown: 0 };
      s.rows[0][i] = { kind: 'cannon', id: 9600 + i, color: 1, shots: 20 };
      s.rows[1][i] = { kind: 'cannon', id: 9700 + i, color: 0, shots: 15 };
    }
    const mem = newBotMemory();
    const startCount = s.grid.count;
    let discarded = false;
    for (let t = 0; t < ROTATION_TICKS * 2 && s.grid.count === startCount; t++) {
      botAct(s, { allowDiscard: true }, mem);
      step(s);
      if (s.events.some((e) => e.type === 'discard')) discarded = true;
      s.events.length = 0;
    }
    expect(discarded).toBe(true);
    expect(s.grid.count).toBeLessThan(startCount);
  });
});
