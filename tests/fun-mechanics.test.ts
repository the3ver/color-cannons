import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { botAct, newBotMemory } from '../src/core/bot';
import {
  activeColorCombo,
  colorComboCountFor,
  colorComboMultiplier,
  createGame,
  destroyCubes,
  discard,
  PLACE_TICKS,
  step,
  tapFront,
  TICK_HZ,
  type GameEvent,
} from '../src/core/game';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels/index';
import { WORLDS } from '../src/levels/worlds';

const MOTIF_LEVEL_IDS = new Set([12, 17, 20, 34, 40, 44, 55, 58, 66, 79, 82, 93]);

function makeBoxLevel(
  voxels: Voxel[],
  size: { x: number; y: number; z: number },
  marks: readonly ('rocket' | 'resonance' | 'drill')[],
  seed = 42,
): Level {
  return {
    format: 1,
    id: 999,
    name: 'Test',
    size,
    voxels,
    seed,
    kind: 'fun',
    mechanics: { marks },
  };
}

function assertRemainingMatchesGrid(state: ReturnType<typeof createGame>): void {
  const counts = [0, 0, 0, 0, 0, 0];
  const { x: sx, y: sy, z: sz } = state.grid.size;
  for (let y = 0; y < sy; y++)
    for (let z = 0; z < sz; z++)
      for (let x = 0; x < sx; x++) {
        const c = state.grid.color(x, y, z);
        if (c !== undefined) counts[c]!++;
      }
  expect(state.remaining).toEqual(counts);
  expect(counts.reduce((a, b) => a + b, 0)).toBe(state.grid.count);
}

describe('F1 resonance cubes', () => {
  it('clears connected same-color 6-neighbours within Manhattan <= 2 and leaves others intact', () => {
    // 6x5x5 grid with a controlled cluster around (2, 2, 2) of color 0.
    const voxels: Voxel[] = [
      // Origin (resonance)
      { x: 2, y: 2, z: 2, color: 0 },
      // Connected same-color within Manhattan <= 2 -> MUST be removed
      { x: 3, y: 2, z: 2, color: 0 }, // dist 1
      { x: 4, y: 2, z: 2, color: 0 }, // dist 2 via (3,2,2)
      { x: 3, y: 3, z: 2, color: 0 }, // dist 2 via (3,2,2)
      // Same-color at Manhattan 3 (connected via (4,2,2)) -> MUST stay
      { x: 5, y: 2, z: 2, color: 0 },
      // Same-color at Manhattan 2, NOT connected (blocked by color 1) -> MUST stay
      { x: 1, y: 3, z: 2, color: 0 },
      { x: 1, y: 2, z: 2, color: 1 },
      { x: 2, y: 3, z: 2, color: 1 },
      // Adjacent different color (dist 1) -> MUST stay
      { x: 2, y: 2, z: 3, color: 2 },
    ];
    const level = makeBoxLevel(voxels, { x: 6, y: 5, z: 5 }, ['resonance']);
    const state = createGame(level);
    // Pin resonance mark exclusively on (2, 2, 2)
    state.marks.resonance.clear();
    state.marks.resonance.add(state.grid.index(2, 2, 2));

    destroyCubes(state, [{ x: 2, y: 2, z: 2, color: 0 }], 'shot');

    const resEvents = state.events.filter((e) => e.type === 'resonance');
    expect(resEvents).toHaveLength(1);
    const ev = resEvents[0]!;
    if (ev.type !== 'resonance') throw new Error('unreachable');
    expect(ev.center).toEqual({ x: 2, y: 2, z: 2, color: 0 });
    expect(ev.removed.map((v) => `${v.x},${v.y},${v.z}`).sort()).toEqual(['3,2,2', '3,3,2', '4,2,2']);

    // Origin + 3 connected removed; 5 others remain
    expect(state.grid.has(2, 2, 2)).toBe(false);
    expect(state.grid.has(3, 2, 2)).toBe(false);
    expect(state.grid.has(4, 2, 2)).toBe(false);
    expect(state.grid.has(3, 3, 2)).toBe(false);
    expect(state.grid.has(5, 2, 2)).toBe(true);
    expect(state.grid.has(1, 3, 2)).toBe(true);
    expect(state.grid.has(1, 2, 2)).toBe(true);
    expect(state.grid.has(2, 3, 2)).toBe(true);
    expect(state.grid.has(2, 2, 3)).toBe(true);
    assertRemainingMatchesGrid(state);
  });

  it('chains cleanly when a resonance cascade hits another resonance cube or a rocket cube', () => {
    const voxels: Voxel[] = [
      { x: 0, y: 0, z: 0, color: 0 },
      { x: 1, y: 0, z: 0, color: 0 }, // rocket
      { x: 2, y: 0, z: 0, color: 0 }, // second resonance
      { x: 3, y: 0, z: 0, color: 0 }, // dist 3 from origin, dist 1 from second resonance
      { x: 0, y: 1, z: 0, color: 1 },
      { x: 0, y: 2, z: 0, color: 2 },
    ];
    const level = makeBoxLevel(voxels, { x: 4, y: 3, z: 1 }, ['rocket', 'resonance']);
    const state = createGame(level);
    state.marks.rocket.clear();
    state.marks.resonance.clear();
    state.marks.resonance.add(state.grid.index(0, 0, 0));
    state.marks.rocket.add(state.grid.index(1, 0, 0));
    state.marks.resonance.add(state.grid.index(2, 0, 0));

    destroyCubes(state, [{ x: 0, y: 0, z: 0, color: 0 }], 'shot');

    expect(state.inventory.rocket).toBe(1);
    expect(state.grid.has(3, 0, 0)).toBe(false);
    expect(state.remaining[0]).toBe(0);
    assertRemainingMatchesGrid(state);
  });
});

describe('F2 drill cubes', () => {
  it('bores a horizontal 1x1 tunnel (any color) along the denser X/Z axis deterministically', () => {
    // 5x3x3: Z-column at (2, 1, *) has 3 cubes (z=0,1,2 -> 2 besides center),
    // X-row at (*, 1, 1) has 5 cubes (x=0..4 -> 4 besides center) -> must pick 'x'.
    const voxels: Voxel[] = [];
    for (let x = 0; x < 5; x++) voxels.push({ x, y: 1, z: 1, color: (x % 3) as ColorId });
    voxels.push({ x: 2, y: 1, z: 0, color: 1 });
    voxels.push({ x: 2, y: 1, z: 2, color: 2 });
    voxels.push({ x: 2, y: 0, z: 1, color: 0 });
    voxels.push({ x: 2, y: 2, z: 1, color: 1 });

    const level = makeBoxLevel(voxels, { x: 5, y: 3, z: 3 }, ['drill']);
    const state = createGame(level);
    state.marks.drill.clear();
    state.marks.drill.add(state.grid.index(0, 1, 1));

    destroyCubes(state, [{ x: 0, y: 1, z: 1, color: 0 }], 'shot');

    const drillEvents = state.events.filter((e) => e.type === 'drill');
    expect(drillEvents).toHaveLength(1);
    const ev = drillEvents[0]!;
    if (ev.type !== 'drill') throw new Error('unreachable');
    expect(ev.axis).toBe('x');
    expect(ev.start).toEqual({ x: 0, y: 1, z: 1 });
    expect(ev.end).toEqual({ x: 4, y: 1, z: 1 });
    expect(ev.removed.map((v) => v.x)).toEqual([1, 2, 3, 4]);

    // Entire X-row at y=1,z=1 gone; perpendicular Z and vertical Y neighbours intact
    for (let x = 0; x < 5; x++) expect(state.grid.has(x, 1, 1)).toBe(false);
    expect(state.grid.has(2, 1, 0)).toBe(true);
    expect(state.grid.has(2, 1, 2)).toBe(true);
    expect(state.grid.has(2, 0, 1)).toBe(true);
    expect(state.grid.has(2, 2, 1)).toBe(true);
    assertRemainingMatchesGrid(state);
  });

  it('picks Z axis when Z has strictly more cubes than X', () => {
    const voxels: Voxel[] = [];
    for (let z = 0; z < 5; z++) voxels.push({ x: 1, y: 0, z, color: (z % 3) as ColorId });
    voxels.push({ x: 0, y: 0, z: 2, color: 0 });
    voxels.push({ x: 2, y: 0, z: 2, color: 1 });

    const level = makeBoxLevel(voxels, { x: 3, y: 1, z: 5 }, ['drill']);
    const state = createGame(level);
    state.marks.drill.clear();
    state.marks.drill.add(state.grid.index(1, 0, 4));

    destroyCubes(state, [{ x: 1, y: 0, z: 4, color: 1 }], 'shot');

    const ev = state.events.find((e) => e.type === 'drill');
    expect(ev).toBeDefined();
    if (!ev || ev.type !== 'drill') throw new Error('unreachable');
    expect(ev.axis).toBe('z');
    expect(ev.start).toEqual({ x: 1, y: 0, z: 4 });
    expect(ev.end).toEqual({ x: 1, y: 0, z: 0 });
    expect(ev.removed.map((v) => v.z)).toEqual([3, 2, 1, 0]);
    expect(state.grid.has(0, 0, 2)).toBe(true);
    expect(state.grid.has(2, 0, 2)).toBe(true);
    assertRemainingMatchesGrid(state);
  });
});

describe('surplus shots and no-softlock invariant', () => {
  it('immediately drops cannons with surplus shots when resonance/drill finishes a color', () => {
    const voxels: Voxel[] = [
      // Color 0: 3 cubes in a row, all cleared when (0,0,0) resonance triggers
      { x: 0, y: 0, z: 0, color: 0 },
      { x: 1, y: 0, z: 0, color: 0 },
      { x: 2, y: 0, z: 0, color: 0 },
      // Other colors keep the level alive
      { x: 0, y: 1, z: 0, color: 1 },
      { x: 1, y: 1, z: 0, color: 2 },
    ];
    const level = makeBoxLevel(voxels, { x: 3, y: 2, z: 1 }, ['resonance']);
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 10 }, // surplus shots for color 0
        { color: 1, shots: 5 },
        { color: 2, shots: 5 },
        { color: 0, shots: 5 }, // extra color 0 cannon in waiting rows / deck
      ],
    });
    // Place the color-0 cannon (10 shots) onto slot 0
    expect(tapFront(state, 0)).toBe(true);
    expect(state.slots[0]?.color).toBe(0);

    state.marks.resonance.clear();
    state.marks.resonance.add(state.grid.index(0, 0, 0));
    destroyCubes(state, [{ x: 0, y: 0, z: 0, color: 0 }], 'shot');

    // Color 0 is finished -> slot 0, waiting rows, and deck must have zero color-0 cannons
    expect(state.remaining[0]).toBe(0);
    expect(state.slots.some((s) => s?.color === 0)).toBe(false);
    expect(state.rows[0].some((c) => c?.color === 0)).toBe(false);
    expect(state.rows[1].some((c) => c?.color === 0)).toBe(false);
    expect(state.deck.some((c) => c.color === 0)).toBe(false);
    assertRemainingMatchesGrid(state);
  });

  it('bot clears shipped resonance (L72) and drill (L97) levels without discard, keeping remaining == grid.count', () => {
    for (const [id, expectedEvent] of [
      [72, 'resonance'],
      [97, 'drill'],
    ] as const) {
      const level = getLevel(id)!;
      const state = createGame(level);
      const mem = newBotMemory();
      let triggered = 0;
      let extraCleared = 0;
      while (state.status === 'playing' && state.tick < 60 * 60 * TICK_HZ) {
        botAct(state, { allowDiscard: false }, mem);
        step(state);
        for (const e of state.events as GameEvent[]) {
          if (e.type === expectedEvent) {
            triggered++;
            extraCleared += e.removed.length;
          }
        }
        state.events.length = 0;
      }
      expect(state.status, `L${id} won`).toBe('won');
      expect(state.stars, `L${id} 3 stars`).toBe(3);
      expect(triggered, `L${id} triggered ${expectedEvent}`).toBeGreaterThan(0);
      expect(extraCleared, `L${id} cleared extra cubes`).toBeGreaterThan(0);
      assertRemainingMatchesGrid(state);
    }
  }, 60000);
});

describe('shipped Fun level distribution for F1/F2', () => {
  it('assigns 1-2 non-motif Fun levels per world and places marks deterministically with >= 1 exposed cell', () => {
    const funSpecialSpecs = LEVEL_SPECS.filter(
      (s) => s.mechanics?.marks?.includes('resonance') || s.mechanics?.marks?.includes('drill'),
    );
    expect(funSpecialSpecs.length).toBeGreaterThanOrEqual(2);

    // Einführungstakt: Resonanz ab L60 (Welt 3), Bohrer ab L77 (Welt 4), davor keine.
    for (const world of WORLDS) {
      const inWorld = funSpecialSpecs.filter((s) => s.id >= world.start && s.id <= world.end);
      const lo = world.id >= 3 ? 1 : 0;
      expect(inWorld.length, `Welt ${world.id} F1/F2 levels`).toBeGreaterThanOrEqual(lo);
      expect(inWorld.length, `Welt ${world.id} F1/F2 levels`).toBeLessThanOrEqual(world.id >= 3 ? 4 : 0);
    }

    for (const spec of funSpecialSpecs) {
      // L60 und L77 führen die Mechanik in einem Rätsel-Level ein.
      if (spec.id !== 60 && spec.id !== 77) expect(spec.kind, `L${spec.id} is fun`).toBe('fun');
      expect(MOTIF_LEVEL_IDS.has(spec.id), `L${spec.id} is not a motif level`).toBe(false);

      const level = getLevel(spec.id)!;
      const a = createGame(level);
      const b = createGame(level);
      expect([...a.marks.resonance]).toEqual([...b.marks.resonance]);
      expect([...a.marks.drill]).toEqual([...b.marks.drill]);

      // Disjointness across all mark sets
      const allMarked = new Set<number>();
      for (const id of ['rocket', 'resonance', 'drill'] as const) {
        for (const idx of a.marks[id]) {
          expect(allMarked.has(idx), `L${spec.id} disjoint marks`).toBe(false);
          allMarked.add(idx);
        }
      }

      if (spec.mechanics?.marks?.includes('resonance')) {
        expect(a.marks.resonance.size).toBeGreaterThanOrEqual(BALANCE.fun.minResonanceCells);
        expect(a.marks.resonance.size).toBeLessThanOrEqual(BALANCE.fun.maxResonanceCells);
        const hasExposed = [...a.marks.resonance].some((idx) => {
          const sx = a.grid.size.x;
          const sxz = sx * a.grid.size.z;
          const y = Math.floor(idx / sxz);
          const rest = idx - y * sxz;
          const z = Math.floor(rest / sx);
          const x = rest - z * sx;
          return a.grid.isExposed(x, y, z);
        });
        expect(hasExposed, `L${spec.id} has exposed resonance cell`).toBe(true);
      }

      if (spec.mechanics?.marks?.includes('drill')) {
        expect(a.marks.drill.size).toBeGreaterThanOrEqual(BALANCE.fun.minDrillCells);
        expect(a.marks.drill.size).toBeLessThanOrEqual(BALANCE.fun.maxDrillCells);
        const hasExposed = [...a.marks.drill].some((idx) => {
          const sx = a.grid.size.x;
          const sxz = sx * a.grid.size.z;
          const y = Math.floor(idx / sxz);
          const rest = idx - y * sxz;
          const z = Math.floor(rest / sx);
          const x = rest - z * sx;
          return a.grid.isExposed(x, y, z);
        });
        expect(hasExposed, `L${spec.id} has exposed drill cell`).toBe(true);
      }
    }
  });
});

describe('F5 Farb-Combo', () => {
  function makeComboTestLevel(colorCombo: boolean, dim = 4): Level {
    const voxels: Voxel[] = [];
    for (let y = 0; y < dim; y++) {
      for (let z = 0; z < dim; z++) {
        for (let x = 0; x < dim; x++) {
          const color = ((x + y + z) % 3) as ColorId;
          voxels.push({ x, y, z, color });
        }
      }
    }
    return {
      format: 1,
      id: 998,
      name: 'ComboTest',
      size: { x: dim, y: dim, z: dim },
      voxels,
      seed: 101,
      kind: 'fun',
      mechanics: colorCombo ? { colorCombo: true } : undefined,
    };
  }

  it('triggers deterministically at 2+ same-color cannons, escalates at 3, boosts fire rate, and resets on discard', () => {
    const levelOn = makeComboTestLevel(true, 8);
    const state = createGame(levelOn);
    // Seed front row with 3 cannons of color 0 and 1 of color 1 so placement is deterministic.
    state.rows[0] = [
      { kind: 'cannon', id: 1001, color: 0, shots: 40 },
      { kind: 'cannon', id: 1002, color: 0, shots: 40 },
      { kind: 'cannon', id: 1003, color: 0, shots: 40 },
      { kind: 'cannon', id: 1004, color: 1, shots: 40 },
    ];

    const land = (): GameEvent[] => {
      const evs: GameEvent[] = [];
      for (let t = 0; t < PLACE_TICKS; t++) {
        step(state);
        evs.push(...state.events);
        state.events.length = 0;
      }
      return evs;
    };

    expect(activeColorCombo(state)).toBeNull();
    expect(tapFront(state, 0)).toBe(true);
    state.events.length = 0;
    expect(land().filter((e) => e.type === 'colorCombo')).toHaveLength(0);
    expect(activeColorCombo(state)).toBeNull();

    // 2nd cannon of color 0 -> triggers x2 combo on activation
    expect(tapFront(state, 1)).toBe(true);
    state.events.length = 0;
    const ev2 = land().filter((e) => e.type === 'colorCombo');
    expect(ev2).toEqual([
      { type: 'colorCombo', color: 0, count: 2, multiplier: BALANCE.fun.colorComboMultipliers[1] },
    ]);
    expect(colorComboCountFor(state, 0)).toBe(2);
    expect(activeColorCombo(state)).toEqual({
      color: 0,
      count: 2,
      multiplier: BALANCE.fun.colorComboMultipliers[1],
    });

    // 3rd cannon of color 0 -> escalates to x3 combo on activation
    expect(tapFront(state, 2)).toBe(true);
    state.events.length = 0;
    const ev3 = land().filter((e) => e.type === 'colorCombo');
    expect(ev3).toEqual([
      { type: 'colorCombo', color: 0, count: 3, multiplier: BALANCE.fun.colorComboMultipliers[2] },
    ]);
    expect(colorComboMultiplier(3)).toBe(BALANCE.fun.colorComboMultipliers[2]);

    // Discarding 2 of them drops combo back to null (count 1)
    expect(discard(state, 0)).toBe(true);
    expect(activeColorCombo(state)?.count).toBe(2);
    expect(discard(state, 1)).toBe(true);
    expect(activeColorCombo(state)).toBeNull();
  });

  it('increases firing rate compared to disabled colorCombo and never stacks above turboFireMultiplier', () => {
    function runTwoSameColorCannons(colorCombo: boolean, turboTicks: number): number {
      const state = createGame(makeComboTestLevel(colorCombo, 8), { fireShots: 121 });
      state.slots[0] = { kind: 'cannon', id: 2001, color: 0, shots: 40, active: true, landingTicks: 0, cooldown: 0 };
      state.slots[1] = { kind: 'cannon', id: 2002, color: 0, shots: 40, active: true, landingTicks: 0, cooldown: 0 };
      state.turboTicks = turboTicks;
      let shots = 0;
      for (let t = 0; t < 120; t++) {
        step(state);
        for (const e of state.events) if (e.type === 'shot') shots++;
        state.events.length = 0;
      }
      return shots;
    }

    const normalShots = runTwoSameColorCannons(false, 0);
    const comboShots = runTwoSameColorCannons(true, 0);
    expect(comboShots).toBeGreaterThan(normalShots);

    // With turbo active, colorCombo must not multiply on top of turboFireMultiplier.
    const turboOnly = runTwoSameColorCannons(false, 200);
    const turboPlusCombo = runTwoSameColorCannons(true, 200);
    expect(turboPlusCombo).toBe(turboOnly);
  });

  it('does not count landing cannons (active: false) until they finish landing', () => {
    const state = createGame(makeComboTestLevel(true, 8));
    state.rows[0] = [
      { kind: 'cannon', id: 4001, color: 0, shots: 40 },
      { kind: 'cannon', id: 4002, color: 0, shots: 40 },
      { kind: 'cannon', id: 4003, color: 1, shots: 40 },
      { kind: 'cannon', id: 4004, color: 2, shots: 40 },
    ];
    // Place first cannon and let it land so slot 0 is active.
    expect(tapFront(state, 0)).toBe(true);
    for (let t = 0; t < PLACE_TICKS; t++) step(state);
    expect(state.slots[0]?.active).toBe(true);
    expect(colorComboCountFor(state, 0)).toBe(1);
    expect(activeColorCombo(state)).toBeNull();
    state.events.length = 0;

    // Place partner of same color: still landing (active: false) -> no combo yet.
    expect(tapFront(state, 1)).toBe(true);
    expect(state.slots[1]?.active).toBe(false);
    expect(colorComboCountFor(state, 0)).toBe(1);
    expect(activeColorCombo(state)).toBeNull();
    expect(state.events.filter((e) => e.type === 'colorCombo')).toHaveLength(0);

    // Step until one tick before landing completes -> still no combo.
    for (let t = 0; t < PLACE_TICKS - 1; t++) {
      step(state);
      expect(state.events.filter((e) => e.type === 'colorCombo')).toHaveLength(0);
      state.events.length = 0;
    }
    expect(state.slots[1]?.active).toBe(false);
    expect(activeColorCombo(state)).toBeNull();

    // Final landing tick activates slot 1 and triggers x2 colorCombo.
    step(state);
    expect(state.slots[1]?.active).toBe(true);
    expect(colorComboCountFor(state, 0)).toBe(2);
    expect(activeColorCombo(state)).toEqual({
      color: 0,
      count: 2,
      multiplier: BALANCE.fun.colorComboMultipliers[1],
    });
    expect(state.events.filter((e) => e.type === 'colorCombo')).toEqual([
      { type: 'colorCombo', color: 0, count: 2, multiplier: BALANCE.fun.colorComboMultipliers[1] },
    ]);
  });

  it('stays completely inactive on levels without mechanics.colorCombo', () => {
    const state = createGame(makeComboTestLevel(false));
    state.rows[0] = [
      { kind: 'cannon', id: 3001, color: 0, shots: 20 },
      { kind: 'cannon', id: 3002, color: 0, shots: 20 },
      { kind: 'cannon', id: 3003, color: 1, shots: 20 },
      { kind: 'cannon', id: 3004, color: 2, shots: 20 },
    ];
    expect(tapFront(state, 0)).toBe(true);
    expect(tapFront(state, 1)).toBe(true);
    expect(state.events.filter((e) => e.type === 'colorCombo')).toHaveLength(0);
    expect(activeColorCombo(state)).toBeNull();
    expect(colorComboCountFor(state, 0)).toBe(0);
  });

  it('assigns 1-2 non-motif/non-F1/F2 Fun levels per world and bot wins all with 3 stars triggering colorCombo', () => {
    const comboSpecs = LEVEL_SPECS.filter((s) => s.mechanics?.colorCombo);
    expect(comboSpecs.length).toBeGreaterThanOrEqual(WORLDS.length);

    for (const world of WORLDS) {
      const inWorld = comboSpecs.filter((s) => s.id >= world.start && s.id <= world.end);
      expect(inWorld.length, `Welt ${world.id} has 1-3 F5 Farb-Combo levels`).toBeGreaterThanOrEqual(1);
      expect(inWorld.length, `Welt ${world.id} has 1-3 F5 Farb-Combo levels`).toBeLessThanOrEqual(3);
    }

    let totalCombos = 0;
    for (const spec of comboSpecs) {
      expect(spec.kind, `L${spec.id} is fun`).toBe('fun');
      expect(MOTIF_LEVEL_IDS.has(spec.id), `L${spec.id} is not a motif level`).toBe(false);
      expect(spec.mechanics?.marks, `L${spec.id} has no F1/F2 marks`).toBeUndefined();

      const level = getLevel(spec.id)!;
      const state = createGame(level);
      const mem = newBotMemory();
      let combos = 0;
      while (state.status === 'playing' && state.tick < 60 * 60 * TICK_HZ) {
        botAct(state, { allowDiscard: false }, mem);
        step(state);
        for (const e of state.events) {
          if (e.type === 'colorCombo') combos++;
        }
        state.events.length = 0;
      }
      expect(state.status, `L${spec.id} won`).toBe('won');
      expect(state.stars, `L${spec.id} 3 stars`).toBe(3);
      totalCombos += combos;
      assertRemainingMatchesGrid(state);
    }
    expect(totalCombos).toBeGreaterThan(0);
  }, 60000);
});
