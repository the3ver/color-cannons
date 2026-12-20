import { describe, expect, it } from 'vitest';
import {
  createGame,
  DECAY_TICKS,
  endspurtFireFactor,
  endspurtProgress,
  fireShotsFor,
  spinSpeed,
  PROJECTILE_TICKS,
  ROCKET_TICKS,
  step,
  TURBO_TICKS,
  launchDecay,
  useItem,
  type GameState,
} from '../src/core/game';
import { BALANCE } from '../src/core/balance';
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

  it('starts at 2x fire rate, ramps up linearly with cleared cubes and does not stack with active turbo item', () => {
    const baseLevel = makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]);
    const opts = { fireShots: 121 };

    // 1. Normal reference (2 colors remain throughout).
    const normal = createGame(baseLevel, opts);
    normal.slots[0] = { kind: 'cannon', id: 900, color: 0, shots: 200, active: true, landingTicks: 0, cooldown: 0 };
    const normalShots = runTicks(normal, TURBO_TICKS);
    expect(normal.endspurt).toBe(false);
    expect(normalShots).toBe(49);

    // 2. Endspurt: clear the single color-1 cube. First second at ~2x (progress still ~0), later faster.
    const endspurtState = createGame(baseLevel, opts);
    endspurtState.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
    runTicks(endspurtState, PROJECTILE_TICKS + 2);
    expect(endspurtState.endspurt).toBe(true);
    expect(endspurtState.turboTicks).toBe(0);
    expect(endspurtProgress(endspurtState)).toBe(0);
    expect(endspurtFireFactor(endspurtState)).toBe(BALANCE.endspurt.fireFactorStart);

    endspurtState.slots[0] = { kind: 'cannon', id: 902, color: 0, shots: 200, active: true, landingTicks: 0, cooldown: 0 };
    const endspurtShots = runTicks(endspurtState, TURBO_TICKS);
    expect(endspurtShots).toBeGreaterThan(97);
    expect(endspurtShots).toBeLessThanOrEqual(1 + 2 * (normalShots - 1) * (BALANCE.endspurt.fireFactorEnd / 2));
    expect(endspurtProgress(endspurtState)).toBeGreaterThan(0.1);

    // 3. Endspurt + active Turbo item: must NOT multiply (same shots as without Turbo).
    const combined = createGame(baseLevel, opts);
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

  it('ramp: fire factor 2..4 and spin factor 1..3 follow the cubes cleared since the Endspurt start', () => {
    const state = createGame(makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]));
    const total = state.grid.count;
    expect(spinSpeed(state)).toBe(1);
    state.endspurt = true;
    state.endspurtCubes = total;
    expect(endspurtFireFactor(state)).toBe(2);
    expect(spinSpeed(state)).toBe(1);
    for (let i = 0; i < total / 2; i++) state.grid.remove(i % 8, Math.floor(i / 64), Math.floor(i / 8) % 8);
    expect(endspurtProgress(state)).toBeCloseTo(0.5, 2);
    expect(endspurtFireFactor(state)).toBeCloseTo(3, 1);
    expect(spinSpeed(state)).toBeCloseTo(2, 1);
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) for (let z = 0; z < 8; z++) state.grid.remove(x, y, z);
    expect(endspurtFireFactor(state)).toBe(BALANCE.endspurt.fireFactorEnd);
    expect(spinSpeed(state)).toBe(BALANCE.camera.rotationPeriodSeconds / BALANCE.endspurt.rotationPeriodSecondsEnd);
  });

  it('spin: the accumulated phase is deterministic, equals spinTick without Endspurt and runs faster in it', () => {
    const run = (): { phase: number; tick: number } => {
      const s = createGame(makeBigBox([{ x: 3, y: 3, z: 7, color: 1 }]));
      s.slots[0] = { kind: 'cannon', id: 901, color: 1, shots: 1, active: true, landingTicks: 0, cooldown: 0 };
      s.slots[1] = { kind: 'cannon', id: 902, color: 0, shots: 300, active: true, landingTicks: 0, cooldown: 0 };
      for (let t = 0; t < 300; t++) step(s);
      return { phase: s.spinPhase, tick: s.spinTick };
    };
    const a = run();
    expect(run()).toEqual(a);
    expect(a.tick).toBe(300);
    expect(a.phase).toBeGreaterThan(a.tick);
    const idle = createGame(makeBigBox([]));
    for (let t = 0; t < 100; t++) step(idle);
    expect(idle.spinPhase).toBe(idle.spinTick);
  });

  it('fire rate grows with the cube count: base +5 %-ish for tiny levels, 3x at 6000 cubes', () => {
    const at = (n: number) => fireShotsFor({ voxels: new Array(n) });
    expect(at(0)).toBe(BALANCE.timing.fireShots);
    expect(at(100)).toBeGreaterThan(121);
    expect(at(3000)).toBe(2 * BALANCE.timing.fireShots);
    expect(at(6000)).toBe(3 * BALANCE.timing.fireShots);
    expect(at(5000)).toBeGreaterThan(at(2500));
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
    const state = createGame(level, { allowEndspurt: false, fireShots: 121 });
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
    expect(launchDecay(decayState, { x: 3, y: 3, z: 7 })).toBe(true);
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
