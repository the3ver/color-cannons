import { describe, expect, it } from 'vitest';
import {
  createGame,
  DECAY_TICKS,
  PROJECTILE_TICKS,
  ROCKET_TICKS,
  step,
  TURBO_TICKS,
  useItem,
  type GameState,
} from '../src/core/game';
import type { ColorId, Level, Voxel } from '../src/core/types';

function runTicks(state: GameState, ticks: number): number {
  let shots = 0;
  for (let t = 0; t < ticks && state.status === 'playing'; t++) {
    step(state);
    for (const e of state.events) {
      if (e.type === 'shot') shots++;
    }
    state.events.length = 0;
  }
  return shots;
}

/** 8×8×8 box: mostly color 0, with a few surface cubes of extra colors on the front face (z=7). */
function makeBigBox(extraVoxels: Voxel[], kind: Level['kind'] = 'fun'): Level {
  const extraByKey = new Map<string, ColorId>();
  for (const v of extraVoxels) extraByKey.set(`${v.x},${v.y},${v.z}`, v.color);
  const voxels: Voxel[] = [];
  for (let y = 0; y < 8; y++) {
    for (let z = 0; z < 8; z++) {
      for (let x = 0; x < 8; x++) {
        const color = extraByKey.get(`${x},${y},${z}`) ?? (0 as ColorId);
        voxels.push({ x, y, z, color });
      }
    }
  }
  return { format: 1, id: 1, name: 'EndspurtBox', kind, size: { x: 8, y: 8, z: 8 }, voxels, seed: 42 };
}

describe('endspurt (automatic turbo on last remaining color)', () => {
  it('activates exactly when the second-to-last color finishes, emits once, and keeps turbo inventory untouched', () => {
    const level = makeBigBox([
      { x: 3, y: 3, z: 7, color: 1 },
      { x: 4, y: 3, z: 7, color: 2 },
    ]);
    const state = createGame(level);
    state.inventory.turbo = 2;

    expect(state.endspurt).toBe(false);

    // Clear color 1 first: still 2 colors left (0 and 2) -> no endspurt.
    state.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    for (let t = 0; t < PROJECTILE_TICKS + 5; t++) {
      step(state);
      expect(state.events.some((e) => e.type === 'endspurt')).toBe(false);
      state.events.length = 0;
    }
    expect(state.remaining[1]).toBe(0);
    expect(state.remaining[2]).toBe(1);
    expect(state.endspurt).toBe(false);

    // Clear color 2 (second-to-last): now only color 0 remains -> endspurt starts immediately.
    state.slots[0] = { kind: 'cannon', id: 902, color: 2, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    let endspurtEvents = 0;
    for (let t = 0; t < PROJECTILE_TICKS + 5; t++) {
      step(state);
      for (const e of state.events) {
        if (e.type === 'endspurt') endspurtEvents++;
      }
      state.events.length = 0;
    }
    expect(state.remaining[2]).toBe(0);
    expect(state.endspurt).toBe(true);
    expect(endspurtEvents).toBe(1);
    expect(state.inventory.turbo).toBe(2);
    expect(state.turboTicks).toBe(0);

    // Subsequent shots on color 0 keep endspurt true and do not emit a second event.
    state.slots[0] = { kind: 'cannon', id: 903, color: 0, shots: 20, active: true, landingTicks: 0, cooldown: 0 };
    for (let t = 0; t < 120; t++) {
      step(state);
      for (const e of state.events) {
        if (e.type === 'endspurt') endspurtEvents++;
      }
      state.events.length = 0;
    }
    expect(state.endspurt).toBe(true);
    expect(endspurtEvents).toBe(1);
  });

  it('matches exact turbo fire rate (2x normal) and does not stack with active turbo item', () => {
    const baseLevel = makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]);

    // 1. Normal reference (2 colors remain throughout).
    const normal = createGame(baseLevel);
    normal.slots[0] = { kind: 'cannon', id: 900, color: 0, shots: 200, active: true, landingTicks: 0, cooldown: 0 };
    const normalShots = runTicks(normal, TURBO_TICKS);
    expect(normal.endspurt).toBe(false);

    // 2. Endspurt (clear the single color-1 cube, then measure 600 ticks of color-0 firing).
    const endspurtState = createGame(baseLevel);
    endspurtState.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    runTicks(endspurtState, PROJECTILE_TICKS + 2);
    expect(endspurtState.endspurt).toBe(true);
    expect(endspurtState.turboTicks).toBe(0);

    endspurtState.slots[0] = { kind: 'cannon', id: 902, color: 0, shots: 200, active: true, landingTicks: 0, cooldown: 0 };
    const endspurtShots = runTicks(endspurtState, TURBO_TICKS);
    expect(endspurtShots).toBe(97);
    expect(endspurtShots - 1).toBe((normalShots - 1) * 2);

    // 3. Endspurt + active Turbo item: must NOT multiply (still exact 2x, 97 shots in 600 ticks).
    const combined = createGame(baseLevel);
    combined.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    runTicks(combined, PROJECTILE_TICKS + 2);
    expect(combined.endspurt).toBe(true);
    combined.inventory.turbo = 1;
    expect(useItem(combined, 'turbo')).toBe(true);
    expect(combined.turboTicks).toBe(TURBO_TICKS);
    combined.slots[0] = { kind: 'cannon', id: 902, color: 0, shots: 200, active: true, landingTicks: 0, cooldown: 0 };
    const combinedShots = runTicks(combined, TURBO_TICKS);
    expect(combinedShots).toBe(endspurtShots);
    expect(combined.turboTicks).toBe(0);
    expect(combined.endspurt).toBe(true);
  });

  it('activates in bonus mode as well', () => {
    const level = makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }], 'bonus');
    const state = createGame(level);
    expect(state.mode).toBe('bonus');
    state.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    runTicks(state, PROJECTILE_TICKS + 2);
    expect(state.endspurt).toBe(true);
  });

  it('never activates in rockets-only mode', () => {
    const level = makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]);
    const state = createGame(level, { mode: 'rockets-only', rocketPar: [2, 4] });
    expect(useItem(state, 'rocket', { x: 3, y: 3, z: 7 })).toBe(true);
    let endspurtEvents = 0;
    for (let t = 0; t < ROCKET_TICKS + 5; t++) {
      step(state);
      for (const e of state.events) {
        if (e.type === 'endspurt') endspurtEvents++;
      }
      state.events.length = 0;
    }
    expect(state.remaining[1]).toBe(0);
    expect(state.remaining[0]).toBeGreaterThan(0);
    expect(state.endspurt).toBe(false);
    expect(endspurtEvents).toBe(0);
  });

  it('never activates when allowEndspurt is false (e.g. PvP matches)', () => {
    const level = makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]);
    const state = createGame(level, { allowEndspurt: false });
    expect(state.allowEndspurt).toBe(false);
    state.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    let endspurtEvents = 0;
    for (let t = 0; t < PROJECTILE_TICKS + 5; t++) {
      step(state);
      for (const e of state.events) {
        if (e.type === 'endspurt') endspurtEvents++;
      }
      state.events.length = 0;
    }
    expect(state.remaining[1]).toBe(0);
    expect(state.remaining[0]).toBeGreaterThan(0);
    expect(state.endspurt).toBe(false);
    expect(endspurtEvents).toBe(0);

    // Fire rate stays at normal rate (not turbo).
    state.slots[0] = { kind: 'cannon', id: 902, color: 0, shots: 200, active: true, landingTicks: 0, cooldown: 0 };
    const shots = runTicks(state, TURBO_TICKS);
    expect(shots).toBe(49);
  });

  it('activates when a rocket explosion or decay finishes the second-to-last color', () => {
    // Rocket
    const rocketState = createGame(makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]));
    rocketState.inventory.rocket = 1;
    expect(useItem(rocketState, 'rocket', { x: 3, y: 3, z: 7 })).toBe(true);
    runTicks(rocketState, ROCKET_TICKS + 2);
    expect(rocketState.remaining[1]).toBe(0);
    expect(rocketState.endspurt).toBe(true);

    // Decay
    const decayState = createGame(makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]));
    decayState.inventory.decay = 1;
    expect(useItem(decayState, 'decay', { x: 3, y: 3, z: 7 })).toBe(true);
    runTicks(decayState, ROCKET_TICKS + DECAY_TICKS + 5);
    expect(decayState.remaining[1]).toBe(0);
    expect(decayState.endspurt).toBe(true);
  });

  it('does not activate on a single-color level at start or when winning on the same tick', () => {
    // Single-color level: never transitions from >1 to 1 color.
    const monoLevel: Level = {
      format: 1,
      id: 99,
      name: 'Mono',
      size: { x: 2, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 0 },
      ],
      seed: 1,
    };
    const mono = createGame(monoLevel);
    mono.slots[0] = { kind: 'cannon', id: 901, color: 0, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    runTicks(mono, PROJECTILE_TICKS + 5);
    expect(mono.endspurt).toBe(false);

    // Two cubes of two colors destroyed by a single rocket -> wins immediately without endspurt.
    const tinyTwoColor: Level = {
      format: 1,
      id: 98,
      name: 'Tiny',
      size: { x: 2, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 1 },
      ],
      seed: 1,
    };
    const tiny = createGame(tinyTwoColor);
    tiny.inventory.rocket = 1;
    expect(useItem(tiny, 'rocket', { x: 0, y: 0, z: 0 })).toBe(true);
    let endspurtEvents = 0;
    for (let t = 0; t < ROCKET_TICKS + 5 && tiny.status === 'playing'; t++) {
      step(tiny);
      for (const e of tiny.events) {
        if (e.type === 'endspurt') endspurtEvents++;
      }
      tiny.events.length = 0;
    }
    expect(tiny.status).toBe('won');
    expect(tiny.endspurt).toBe(false);
    expect(endspurtEvents).toBe(0);
  });
});
