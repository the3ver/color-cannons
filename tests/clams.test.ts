import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { botAct, newBotMemory, playLevel } from '../src/core/bot';
import {
  CLAM_CYCLE_TICKS,
  CLAM_OPEN_TICKS,
  clamPhase,
  countOpenClams,
  createGame,
  destroyCubes,
  endspurtProgress,
  isClamOpen,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  ROTATION_TICKS,
  step,
  tapFront,
  TICK_HZ,
  unshootableClams,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import { LEVEL_COUNT, type Level, type LevelMechanics } from '../src/core/types';
import { getLevel } from '../src/levels';

/** Kunstlevel: ein echtes Level mit eingeschalteten Muscheln (Welt-5-Level kommen erst mit PR C2). */
function withClams(id: number, extra: LevelMechanics = {}): Level {
  const level = getLevel(id)!;
  return { ...level, mechanics: { ...level.mechanics, ...extra, clams: true } };
}

function tinyLevel(voxels: Level['voxels']): Level {
  return { format: 1, id: 1, name: 'ClamTest', size: { x: 3, y: 1, z: 1 }, voxels, seed: 7, kind: 'fun' };
}

/** Earliest tick >= `from` at which the clam at `idx` is closed. */
function nextClosedTick(state: GameState, idx: number, from: number): number {
  for (let t = from; t < from + CLAM_CYCLE_TICKS; t++) if (!isClamOpen(state, idx, t)) return t;
  throw new Error('clam never closes');
}

describe('Muschel: Takt', () => {
  it('fester Takt aus BALANCE, Phase nur aus dem Zellindex', () => {
    expect(CLAM_OPEN_TICKS).toBe(BALANCE.clams.openSeconds * TICK_HZ);
    expect(CLAM_CYCLE_TICKS).toBe((BALANCE.clams.openSeconds + BALANCE.clams.closedSeconds) * TICK_HZ);
    const state = createGame(withClams(20));
    const [idx] = [...state.clamCells];
    let open = 0;
    let flips = 0;
    for (let t = 0; t < CLAM_CYCLE_TICKS; t++) {
      if (isClamOpen(state, idx!, t)) open++;
      if (isClamOpen(state, idx!, t) !== isClamOpen(state, idx!, t + 1)) flips++;
    }
    expect(open).toBe(CLAM_OPEN_TICKS);
    expect(flips).toBe(2);
    // Same cell, same phase, in any game.
    expect(clamPhase(idx!)).toBe(clamPhase(idx!));
    expect(isClamOpen(createGame(withClams(20)), idx!, 123)).toBe(isClamOpen(state, idx!, 123));
  });

  it('Takt und Karussell-Rotation sind phasenentkoppelt (kein periodisches Vorbeilaufen im geschlossenen Zustand)', () => {
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const maxStep = CLAM_OPEN_TICKS - PROJECTILE_TICKS;
    expect(gcd(ROTATION_TICKS, CLAM_CYCLE_TICKS)).toBeLessThanOrEqual(maxStep);
    const endspurtRotationTicks = Math.round(BALANCE.endspurt.rotationPeriodSecondsEnd * TICK_HZ);
    expect(gcd(endspurtRotationTicks, CLAM_CYCLE_TICKS)).toBeLessThanOrEqual(maxStep);
  });

  it('im Endspurt bleibt jede sichtbare Muschel aller Muschel-Level bei mehreren Rampen-Fortschritten treffbar', () => {
    const clamLevels: Level[] = [];
    for (let id = 1; id <= LEVEL_COUNT; id++) {
      const lvl = getLevel(id);
      if (lvl?.mechanics?.clams) clamLevels.push(lvl);
    }
    expect(clamLevels.length).toBeGreaterThan(0);

    // Endspurt only runs with 1 remaining color (spinSpeed ramps 1 -> 3 as cubes are cleared).
    // Start at several progresses along the ramp, including resonant ratios (5/14 -> 840 ticks = 2*CLAM_CYCLE_TICKS, 9/14 -> 630 ticks = 1.5*CLAM_CYCLE_TICKS).
    const progresses = [3 / 40, 5 / 14, 9 / 14];
    const maxTicks = 10 * ROTATION_TICKS;
    for (const level of clamLevels) {
      const base = createGame(level);
      const clamCounts = new Map<number, number>();
      for (const v of base.grid.voxels()) {
        if (base.clamCells.has(base.grid.index(v.x, v.y, v.z))) {
          clamCounts.set(v.color, (clamCounts.get(v.color) ?? 0) + 1);
        }
      }
      expect(clamCounts.size, `L${level.id}`).toBeGreaterThan(0);
      for (const keepColor of clamCounts.keys()) {
        for (const p of progresses) {
          const state = createGame(level);
          const toRemove = state.grid.voxels().filter((v) => v.color !== keepColor);
          destroyCubes(state, toRemove, 'shot');
          state.events.length = 0;
          state.deck.length = 0;
          for (const row of state.rows) row.fill(null);
          state.slots.fill(null);
          const shots = state.grid.count * 2 + 10;
          state.slots[0] = { id: 9999, kind: 'cannon', color: null, shots, active: true, landingTicks: 0, cooldown: 0 };
          state.endspurt = true;
          state.endspurtCubes = state.grid.count / (1 - p);
          expect(endspurtProgress(state)).toBeCloseTo(p, 6);
          expect(state.clamCells.size, `L${level.id} c=${keepColor}`).toBeGreaterThan(0);

          for (let t = 0; t < maxTicks && state.clamCells.size > 0 && state.status === 'playing'; t++) {
            step(state);
            state.events.length = 0;
          }
          expect(state.clamCells.size, `L${level.id} c=${keepColor} p=${p.toFixed(4)}`).toBe(0);
        }
      }
    }
  });

  it('meldet clamOpen genau beim Öffnen', () => {
    const state = createGame(withClams(20));
    const opens = new Map<number, number[]>();
    for (let i = 0; i < 2 * CLAM_CYCLE_TICKS; i++) {
      step(state);
      for (const e of state.events)
        if (e.type === 'clamOpen') for (const c of e.cells) (opens.get(c) ?? opens.set(c, []).get(c)!).push(state.tick);
      state.events.length = 0;
      if (state.status !== 'playing') break;
    }
    expect(opens.size).toBeGreaterThan(0);
    for (const [idx, ticks] of opens) {
      for (const t of ticks) {
        expect(isClamOpen(state, idx, t)).toBe(true);
        expect(isClamOpen(state, idx, t - 1)).toBe(false);
      }
    }
  });
});

describe('Muschel: Auswahl', () => {
  it('nur Oberflächenwürfel, Anzahl aus BALANCE, deterministisch per Seed', () => {
    const level = withClams(40);
    const a = createGame(level);
    const b = createGame(level);
    expect([...a.clamCells]).toEqual([...b.clamCells]);
    const { cubesPerClam, min, max } = BALANCE.clams;
    expect(a.clamCells.size).toBe(Math.min(max, Math.max(min, Math.round(level.voxels.length / cubesPerClam))));
    for (const idx of a.clamCells) expect(a.grid.isSurfaceIndex(idx)).toBe(true);
    const other = createGame(level, { seed: 99 });
    expect([...other.clamCells]).not.toEqual([...a.clamCells]);
  });

  it('ohne Schalter keine Muscheln', () => {
    expect(createGame(getLevel(40)!).clamCells.size).toBe(0);
  });

  it('Schloss-Steine werden nie Muscheln', () => {
    const state = createGame(withClams(48));
    expect(state.lockStones.size).toBeGreaterThan(0);
    expect(state.clamCells.size).toBeGreaterThan(0);
    for (const idx of state.clamCells) expect(state.lockStones.has(idx)).toBe(false);
  });
});

describe('Muschel: Sperre', () => {
  it('Zielwahl überspringt geschlossene Muscheln; kein Schuss trifft eine geschlossene Muschel', () => {
    const state = createGame(withClams(30));
    for (let i = 0; i < 40 * TICK_HZ && state.status === 'playing'; i++) {
      if (state.tick % 6 === 0) for (let c = 0; c < state.rows[0].length; c++) tapFront(state, c);
      const blocked = unshootableClams({ clamCells: state.clamCells, tick: state.tick + 1 });
      step(state);
      for (const e of state.events) {
        if (e.type === 'shot') {
          const { x, y, z } = e.projectile.target;
          const idx = state.grid.index(x, y, z);
          expect(blocked.has(idx)).toBe(false);
          expect(isClamOpen(state, idx, e.projectile.hitTick)).toBe(true);
        }
      }
      state.events.length = 0;
    }
  });

  it('Kanone wartet vor geschlossener Muschel und schießt nach dem Öffnen', () => {
    const level = tinyLevel([{ x: 1, y: 0, z: 0, color: 0 }]);
    const state = createGame(level, { presetDeck: [{ color: 0, shots: 1 }] });
    const idx = state.grid.index(1, 0, 0);
    state.clamCells.add(idx);
    // Advance to a closed moment before placing.
    const closed = nextClosedTick(state, idx, PLACE_TICKS + 2);
    while (state.tick < closed - PLACE_TICKS - 1) step(state);
    state.events.length = 0;
    tapFront(state, 0);
    const shots: GameEvent[] = [];
    for (let i = 0; i < CLAM_CYCLE_TICKS + PROJECTILE_TICKS + PLACE_TICKS && state.status === 'playing'; i++) {
      step(state);
      for (const e of state.events) {
        if (e.type === 'shot') {
          shots.push(e);
          expect(isClamOpen(state, idx, e.projectile.hitTick)).toBe(true);
        }
      }
      state.events.length = 0;
    }
    expect(shots.length).toBe(1);
    expect(state.status).toBe('won');
  });

  it('zweistufig: Muschel blockt beide Treffer und bleibt nach dem ersten', () => {
    const state = createGame(withClams(52));
    const both = [...state.clamCells].filter((i) => state.innerColors.has(i));
    expect(both.length).toBeGreaterThan(0);
    const blocked = (t: number) => unshootableClams({ clamCells: state.clamCells, tick: t });
    // Any clam still in the grid stays a clam after a stage hit (only destroyCubes removes it).
    for (let i = 0; i < 30 * TICK_HZ && state.status === 'playing'; i++) {
      if (state.tick % 6 === 0) for (let c = 0; c < state.rows[0].length; c++) tapFront(state, c);
      const b = blocked(state.tick + 1);
      step(state);
      for (const e of state.events) {
        if (e.type === 'shot') {
          const { x, y, z } = e.projectile.target;
          expect(b.has(state.grid.index(x, y, z))).toBe(false);
        }
        if (e.type === 'stageHit') {
          const { x, y, z } = e.voxel;
          const idx = state.grid.index(x, y, z);
          if (both.includes(idx)) expect(state.clamCells.has(idx)).toBe(true);
        }
      }
      state.events.length = 0;
    }
  });

  it('Raketen, Bohrer und Resonanz zerstören auch geschlossene Muscheln', () => {
    const state = createGame(withClams(20));
    const idx = [...state.clamCells][0]!;
    const closed = nextClosedTick(state, idx, 0);
    while (state.tick < closed) step(state);
    expect(isClamOpen(state, idx)).toBe(false);
    const sx = state.grid.size.x;
    const sxz = sx * state.grid.size.z;
    const y = Math.floor(idx / sxz);
    const z = Math.floor((idx - y * sxz) / sx);
    const x = idx - y * sxz - z * sx;
    const color = state.grid.color(x, y, z)!;
    for (const cause of ['explosion', 'drill', 'resonance'] as const) {
      const s = createGame(withClams(20));
      while (s.tick < closed) step(s);
      destroyCubes(s, [{ x, y, z, color }], cause);
      expect(s.grid.has(x, y, z), cause).toBe(false);
      expect(s.clamCells.has(idx), cause).toBe(false);
    }
  });

  it('countOpenClams zählt offene Muscheln', () => {
    const state = createGame(withClams(20));
    const expected = [...state.clamCells].filter((i) => isClamOpen(state, i)).length;
    expect(countOpenClams(state)).toBe(expected);
  });
});

describe('Muschel: Bot', () => {
  it('wartet bei Farbe nur in geschlossenen Muscheln und verwirft nicht', () => {
    const level = tinyLevel([
      { x: 0, y: 0, z: 0, color: 1 },
      { x: 2, y: 0, z: 0, color: 0 },
    ]);
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
      ],
    });
    const idx = state.grid.index(2, 0, 0);
    state.clamCells.add(idx);
    const closed = nextClosedTick(state, idx, 1);
    while (state.tick < closed) step(state);
    state.events.length = 0;
    const mem = newBotMemory();
    const events: GameEvent[] = [];
    for (let i = 0; i < 4 * CLAM_CYCLE_TICKS && state.status === 'playing'; i++) {
      botAct(state, { allowDiscard: true }, mem);
      step(state);
      events.push(...state.events);
      state.events.length = 0;
    }
    expect(events.filter((e) => e.type === 'discard')).toEqual([]);
    expect(state.status).toBe('won');
  });

  // Kunstlevel nach dem Plan Welt 5: Einführung, +hiddenBackRow (L108), +twoStage (L116), +lockStones (L122).
  const cases: [number, LevelMechanics][] = [
    [12, {}],
    [40, {}],
    [64, { hiddenBackRow: true }],
    [70, { twoStage: true }],
    [83, { lockStones: true }],
    [94, {}],
  ];
  for (const [id, extra] of cases) {
    it(`Bot gewinnt Level ${id} mit Muscheln ${JSON.stringify(extra)}`, () => {
      for (const allowDiscard of [false, true]) {
        const result = playLevel(withClams(id, extra), { allowDiscard });
        expect(result.won, `discard=${allowDiscard}`).toBe(true);
      }
    });
  }
});

describe('Muschel: Darstellung', () => {
  it('geschlossen = 1 Schalen-Instanz, offen = Boden + Deckel; folgt dem Takt ohne Gitteränderung', async () => {
    const THREE = await import('three');
    const { CubeInstances, clamLooks } = await import('../src/render/cube-instances');
    const state = createGame(withClams(20));
    const geo = new THREE.BoxGeometry();
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geo, mat, state.level.voxels.length);
    const clam = new THREE.InstancedMesh(geo, mat, 2 * state.clamCells.size);
    const inst = new CubeInstances(state, cubes, null, {}, { clam });
    const expectedCount = () => clamLooks(state).reduce((n, c) => n + (c.open ? 2 : 1), 0);
    inst.update();
    expect(clamLooks(state).length).toBe(state.clamCells.size);
    expect(clam.count).toBe(expectedCount());
    const seen = new Set<number>();
    for (let t = 0; t < CLAM_CYCLE_TICKS; t++) {
      state.tick = t;
      inst.update();
      expect(clam.count, `tick ${t}`).toBe(expectedCount());
      seen.add(clam.count);
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});
