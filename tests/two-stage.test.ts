import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createGame,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  ROCKET_TICKS,
  shotsNeeded,
  step,
  tapFront,
  useItem,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import { paletteHex } from '../src/core/palette';
import type { ColorId, Level } from '../src/core/types';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { worldForLevel, WORLDS } from '../src/levels/worlds';
import { CubeInstances, icedHex } from '../src/render/cube-instances';

function stepUntil(state: GameState, maxTicks: number, pred: (e: GameEvent) => boolean): GameEvent[] {
  const all: GameEvent[] = [];
  for (let i = 0; i < maxTicks; i++) {
    step(state);
    all.push(...state.events);
    const hit = state.events.some(pred);
    state.events.length = 0;
    if (hit) break;
  }
  return all;
}

function makeTinyLevel(voxels: Level['voxels'], mechanics?: Level['mechanics']): Level {
  return {
    format: 1,
    id: 1,
    name: 'Test',
    size: { x: 3, y: 2, z: 3 },
    voxels,
    seed: 42,
    kind: 'fun',
    mechanics,
  };
}

describe('R1 two-stage cubes (hitCube & shotsNeeded)', () => {
  it('first hit with A recolors cube to B without removing it; second hit with B destroys it', () => {
    const level = makeTinyLevel([
      { x: 1, y: 0, z: 1, color: 0 },
      { x: 0, y: 0, z: 1, color: 2 },
    ]);
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    const idx = state.grid.index(1, 0, 1);
    state.innerColors.set(idx, 1);

    expect(shotsNeeded(state)).toEqual([1, 1, 1, 0, 0, 0]);
    expect(state.remaining).toEqual([1, 0, 1, 0, 0, 0]);

    // Fire color 0 cannon (col 0)
    expect(tapFront(state, 0)).toBe(true);
    const ev1 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'stageHit');
    expect(ev1.some((e) => e.type === 'stageHit' && e.voxel.color === 0 && e.nextColor === 1)).toBe(true);
    expect(ev1.some((e) => e.type === 'hit')).toBe(false);

    // Cube still in grid, now color 1; innerColors cleared; shotsNeeded updated
    expect(state.grid.color(1, 0, 1)).toBe(1);
    expect(state.innerColors.has(idx)).toBe(false);
    expect(state.remaining).toEqual([0, 1, 1, 0, 0, 0]);
    expect(shotsNeeded(state)).toEqual([0, 1, 1, 0, 0, 0]);
    expect(state.endspurt).toBe(false);

    // Color 1 was deferred until stageHit exposed it; now fillRows dealt it into rows[0]!
    const col1 = state.rows[0].findIndex((c) => c?.color === 1);
    expect(col1).toBeGreaterThanOrEqual(0);
    expect(tapFront(state, col1)).toBe(true);
    const ev2 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'hit');
    expect(ev2.some((e) => e.type === 'hit' && e.voxel.x === 1 && e.voxel.z === 1 && e.voxel.color === 1)).toBe(true);
    expect(state.grid.has(1, 0, 1)).toBe(false);
    expect(state.remaining).toEqual([0, 0, 1, 0, 0, 0]);
    expect(shotsNeeded(state)).toEqual([0, 0, 1, 0, 0, 0]);
    expect(state.endspurt).toBe(true);
  });

  it('does not trigger endspurt or drop inner-color cannons while inner color B is still hidden inside A', () => {
    const level = makeTinyLevel([
      { x: 1, y: 0, z: 1, color: 0 },
      { x: 2, y: 0, z: 1, color: 0 },
    ]);
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 2 },
        { color: 1, shots: 1 },
      ],
    });
    state.innerColors.set(state.grid.index(1, 0, 1), 1);

    // Only color 0 is in remaining, but color 1 is in innerColors -> 2 colors needed -> no endspurt!
    expect(shotsNeeded(state)).toEqual([2, 1, 0, 0, 0, 0]);
    step(state);
    expect(state.endspurt).toBe(false);
    // Cannon of color 1 stays in deck/rows (not dropped as finished)
    const allCannons = [...state.deck, ...state.rows[0], ...state.rows[1]];
    expect(allCannons.some((c) => c?.color === 1)).toBe(true);
  });

  it('rocket explosion destroys a two-stage cube completely and clears its inner color & finished cannons', () => {
    const level = makeTinyLevel([
      { x: 1, y: 0, z: 1, color: 0 },
      { x: 0, y: 1, z: 0, color: 2 },
    ]);
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    state.innerColors.set(state.grid.index(1, 0, 1), 1);
    state.inventory.rocket = 1;

    expect(useItem(state, 'rocket', { x: 1, y: 0, z: 1 })).toBe(true);
    stepUntil(state, ROCKET_TICKS + 5, (e) => e.type === 'explosion');

    expect(state.grid.has(1, 0, 1)).toBe(false);
    expect(state.innerColors.size).toBe(0);
    expect(state.remaining[0]).toBe(0);
    expect(state.remaining[1]).toBe(0);
    // Both color 0 and color 1 cannons were dropped cleanly
    expect(state.rows[0].some((c) => c?.color === 0 || c?.color === 1)).toBe(false);
  });

  it('Frost-Panzer: first hit shatters ice shell, second hit removes cube', () => {
    const level = makeTinyLevel(
      [
        { x: 1, y: 0, z: 1, color: 0 },
        { x: 0, y: 0, z: 1, color: 2 },
      ],
      { frostShell: true },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 2 },
        { color: 2, shots: 2 },
      ],
    });
    const idx = state.grid.index(1, 0, 1);
    expect(state.iceCells.has(idx)).toBe(true);
    expect(shotsNeeded(state)).toEqual([2, 0, 2, 0, 0, 0]);

    expect(tapFront(state, 0)).toBe(true);
    const ev1 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'iceBreak');
    expect(ev1.some((e) => e.type === 'iceBreak' && e.voxel.x === 1 && e.voxel.z === 1)).toBe(true);
    expect(state.iceCells.has(idx)).toBe(false);
    expect(state.grid.has(1, 0, 1)).toBe(true);
    expect(shotsNeeded(state)).toEqual([1, 0, 2, 0, 0, 0]);

    // Second shot from the same cannon removes the cube
    const ev2 = stepUntil(state, 100, (e) => e.type === 'hit');
    expect(ev2.some((e) => e.type === 'hit' && e.voxel.x === 1 && e.voxel.z === 1)).toBe(true);
    expect(state.grid.has(1, 0, 1)).toBe(false);
    expect(shotsNeeded(state)).toEqual([0, 0, 2, 0, 0, 0]);
  });
});

describe('R1 level distribution across worlds', () => {
  it('places 1-2 twoStage puzzle levels in each of the 4 worlds and never on niche-shells', () => {
    const perWorld = new Map<number, number>();
    for (const w of WORLDS) perWorld.set(w.id, 0);

    for (const spec of LEVEL_SPECS) {
      if (!spec.mechanics?.twoStage) continue;
      expect(spec.kind).toBe('puzzle');
      expect(spec.pattern).not.toBe('niche-shells');
      const w = worldForLevel(spec.id).id;
      perWorld.set(w, (perWorld.get(w) ?? 0) + 1);

      const state = createGame(getLevel(spec.id)!);
      expect(state.innerColors.size).toBeGreaterThan(0);
      for (const [idx, inner] of state.innerColors) {
        const raw = state.grid.rawCells[idx]!;
        expect(raw).toBeGreaterThan(0);
        expect(inner).not.toBe((raw - 1) as ColorId);
      }
    }

    for (const w of WORLDS) {
      const count = perWorld.get(w.id) ?? 0;
      expect(count, `Welt ${w.id} (${w.name}) twoStage count`).toBeGreaterThanOrEqual(1);
      expect(count, `Welt ${w.id} (${w.name}) twoStage count`).toBeLessThanOrEqual(2);
    }
  });
});

describe('CubeInstances stage overlays (R1 & Frost-Panzer)', () => {
  it('updates cube color and overlay counts on stageHit and iceBreak', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 2, y: 0, z: 0, color: 1 },
      ],
      { frostShell: true },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 3 },
        { color: 1, shots: 3 },
      ],
    });
    const idx0 = state.grid.index(0, 0, 0);
    state.innerColors.set(idx0, 2);

    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geom, mat, 4);
    const twoStageMesh = new THREE.InstancedMesh(geom, mat, 4);
    const iceMesh = new THREE.InstancedMesh(geom, mat, 4);

    const inst = new CubeInstances(state, cubes, null, {}, { twoStage: twoStageMesh, ice: iceMesh });
    inst.update();

    expect(twoStageMesh.count).toBe(1);
    expect(iceMesh.count).toBe(2);

    const pal = paletteHex(worldForLevel(level.id).id);
    const color = new THREE.Color();
    // Ice-frosted color before iceBreak
    cubes.getColorAt(0, color);
    expect(color.getHex()).toBe(icedHex(pal[0]!));

    // Break ice on (0,0,0)
    state.iceCells.delete(idx0);
    inst.recolor([{ x: 0, y: 0, z: 0 }]);
    inst.update();
    expect(iceMesh.count).toBe(1);
    cubes.getColorAt(0, color);
    expect(color.getHex()).toBe(pal[0]!);

    // Stage hit (0,0,0): recolor 0 -> 2 and clear innerColors
    state.innerColors.delete(idx0);
    state.grid.set(0, 0, 0, 2);
    inst.recolor([{ x: 0, y: 0, z: 0 }]);
    inst.update();
    expect(twoStageMesh.count).toBe(0);
    cubes.getColorAt(0, color);
    expect(color.getHex()).toBe(pal[2]!);

    geom.dispose();
    mat.dispose();
  });
});
