import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, step, useItem, type GameState } from '../src/core/game';
import { colorHex } from '../src/core/palette';
import { themeWorldId } from '../src/levels/worlds';
import { LEVELS } from '../src/levels';
import {
  CubeInstances,
  DECAY_TINT,
  POLLEN_TINT,
  infectedHex,
  infectionTintHex,
} from '../src/render/cube-instances';

function meshes(state: GameState) {
  const geo = new THREE.BoxGeometry();
  const mat = new THREE.MeshBasicMaterial();
  const cubes = new THREE.InstancedMesh(geo, mat, state.level.voxels.length);
  const shadow = new THREE.InstancedMesh(geo, mat, cubes.instanceMatrix.count);
  shadow.instanceMatrix = cubes.instanceMatrix;
  const markers = new THREE.InstancedMesh(geo, mat, Math.max(1, state.rocketCells.size));
  return { cubes, shadow, markers };
}

/** Instances as sorted "x,y,z:hex" strings. */
function instanceSet(mesh: THREE.InstancedMesh, withColor: boolean): string[] {
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const c = new THREE.Color();
  const out: string[] = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    p.setFromMatrixPosition(m);
    const key = `${p.x - 0.5},${p.y - 0.5},${p.z - 0.5}`;
    if (withColor) mesh.getColorAt(i, c);
    out.push(withColor ? `${key}:${c.getHex()}` : key);
  }
  return out.sort();
}

function expectedCubes(state: GameState): string[] {
  const out: string[] = [];
  for (const v of state.grid.voxels()) {
    if (!state.grid.isSurface(v.x, v.y, v.z)) continue;
    const worldId = themeWorldId(state.level.id);
    const hex = colorHex(v.color, worldId);
    const shown = state.infected.has(state.grid.index(v.x, v.y, v.z)) ? infectedHex(hex, worldId) : hex;
    out.push(`${v.x},${v.y},${v.z}:${new THREE.Color(shown).getHex()}`);
  }
  return out.sort();
}

function expectedMarkers(state: GameState): string[] {
  return state.grid
    .voxels()
    .filter((v) => state.rocketCells.has(state.grid.index(v.x, v.y, v.z)) && state.grid.isSurface(v.x, v.y, v.z))
    .map((v) => `${v.x},${v.y},${v.z}`)
    .sort();
}

describe('CubeInstances', () => {
  for (const id of [6, 21]) {
    it(`stays equal to a full rebuild through a whole bot game, hits and explosions (level ${id})`, () => {
      const state = createGame(LEVELS[id - 1]!);
      const { cubes, shadow, markers } = meshes(state);
      const inst = new CubeInstances(state, cubes, shadow, { rocket: markers });
      expect(inst.update()).toBe(true);
      expect(instanceSet(cubes, true)).toEqual(expectedCubes(state));
      const mem = newBotMemory();
      // The bot never uses items: fire rockets from the inventory here so explosions are covered.
      state.inventory.rocket = 2;
      let explosions = 0;
      let partial = 0;
      let checks = 0;
      while (state.status === 'playing' && state.tick < 200000) {
        botAct(state, { allowDiscard: false }, mem);
        if (state.inventory.rocket > 0 && state.tick % 600 === 300) {
          for (const v of state.grid.voxels()) {
            if (state.grid.isSurface(v.x, v.y, v.z) && useItem(state, 'rocket', v)) break;
          }
        }
        step(state);
        for (const e of state.events) {
          if (e.type === 'hit') inst.removed([e.voxel]);
          if (e.type === 'explosion') {
            inst.removed(e.removed);
            explosions++;
          }
        }
        if (state.events.some((e) => e.type === 'hit' || e.type === 'explosion') && state.tick % 7 === 0) {
          cubes.instanceMatrix.clearUpdateRanges();
          expect(inst.update()).toBe(true);
          const uploaded = cubes.instanceMatrix.updateRanges.reduce((n, r) => n + r.count, 0);
          if (uploaded > 0 && uploaded < cubes.count * 16) partial++;
          expect(shadow.count).toBe(cubes.count);
          expect(instanceSet(cubes, true)).toEqual(expectedCubes(state));
          expect(instanceSet(markers, false)).toEqual(expectedMarkers(state));
          checks++;
        }
        state.events.length = 0;
      }
      inst.update();
      expect(state.status).toBe('won');
      expect(cubes.count).toBe(0);
      expect(explosions).toBeGreaterThan(0);
      expect(checks).toBeGreaterThan(30);
      // Most updates upload only the touched instances.
      expect(partial).toBeGreaterThan(checks / 2);
    }, 180000);
  }

  it('decay: infected cubes turn dark green, crumbled ones leave, equal to a full rebuild', () => {
    const state = createGame(LEVELS[5]!);
    const { cubes, shadow, markers } = meshes(state);
    const inst = new CubeInstances(state, cubes, shadow, { rocket: markers });
    inst.update();
    state.inventory.decay = 1;
    const target = state.grid.voxels().find((v) => state.grid.isSurface(v.x, v.y, v.z) && v.y === state.level.size.y - 1)!;
    expect(useItem(state, 'decay', target)).toBe(true);
    let tinted = 0;
    let crumbled = 0;
    for (let t = 0; t < 2000 && (state.tick < 40 || state.infected.size > 0); t++) {
      step(state);
      for (const e of state.events) {
        if (e.type === 'infect') inst.recolor(e.voxels);
        if (e.type === 'decay') {
          inst.removed(e.removed);
          crumbled += e.removed.length;
        }
      }
      if (state.events.some((e) => e.type === 'infect' || e.type === 'decay')) {
        inst.update();
        expect(instanceSet(cubes, true)).toEqual(expectedCubes(state));
        tinted = Math.max(tinted, state.infected.size);
      }
      state.events.length = 0;
    }
    expect(tinted).toBeGreaterThan(1);
    expect(crumbled).toBeGreaterThan(1);
    expect(infectedHex(0xffffff)).not.toBe(0xffffff);
    expect(infectedHex(0xffffff, 1)).not.toBe(infectedHex(0xffffff, 2));
  });

  it('does nothing without changes and rebuilds fully after invalidate', () => {
    const state = createGame(LEVELS[2]!);
    const { cubes, shadow, markers } = meshes(state);
    const inst = new CubeInstances(state, cubes, shadow, { rocket: markers });
    inst.update();
    expect(inst.update()).toBe(false);
    inst.invalidate();
    expect(inst.update()).toBe(true);
    expect(cubes.instanceMatrix.updateRanges).toHaveLength(0);
    expect(instanceSet(cubes, true)).toEqual(expectedCubes(state));
  });

  it('infectionTintHex and infectedHex keep legacy DECAY_TINT outside world 1', () => {
    expect(DECAY_TINT).toBe(0x2e6b0f);
    expect(infectionTintHex(1)).toBe(POLLEN_TINT);
    for (const worldId of [2, 3, 4, undefined] as const) {
      expect(infectionTintHex(worldId)).toBe(DECAY_TINT);
    }

    // Legacy 60% mix towards DECAY_TINT (0x2e6b0f) for representative cube colors.
    const expectedLegacy: readonly [number, number][] = [
      [0xffffff, 0x82a66f],
      [0x000000, 0x1c4009],
      [0xe53935, 0x77571e],
      [0x1e88e5, 0x287765],
    ];
    for (const [color, legacyHex] of expectedLegacy) {
      expect(infectedHex(color)).toBe(legacyHex);
      expect(infectedHex(color, undefined)).toBe(legacyHex);
      expect(infectedHex(color, 2)).toBe(legacyHex);
      expect(infectedHex(color, 3)).toBe(legacyHex);
      expect(infectedHex(color, 4)).toBe(legacyHex);
      expect(infectedHex(color, 1)).not.toBe(legacyHex);
    }
  });

  describe('held drill tunnel cubes', () => {
    /** Removes a surface cube and its surface neighbour from the grid (tunnel) and one far cube (other removal). */
    function setup() {
      const state = createGame(LEVELS[5]!);
      const { cubes, shadow, markers } = meshes(state);
      const inst = new CubeInstances(state, cubes, shadow, { rocket: markers });
      inst.update();
      const a = state.grid.voxels().find((v) => state.grid.isSurface(v.x, v.y, v.z))!;
      const b = state.grid
        .voxels()
        .find((v) => state.grid.isSurface(v.x, v.y, v.z) && Math.abs(v.x - a.x) + Math.abs(v.y - a.y) + Math.abs(v.z - a.z) === 1);
      return { state, cubes, inst, a, b: b! };
    }
    const shown = (cubes: THREE.InstancedMesh, v: { x: number; y: number; z: number }) =>
      instanceSet(cubes, false).includes(`${v.x},${v.y},${v.z}`);

    it('stay shown when a neighbour is removed, until released', () => {
      const { state, cubes, inst, a, b } = setup();
      state.grid.remove(a.x, a.y, a.z);
      inst.hold([a]);
      state.grid.remove(b.x, b.y, b.z);
      inst.removed([b]); // an ordinary removal next to the still planned tunnel cube
      inst.update();
      expect(shown(cubes, a)).toBe(true);
      expect(shown(cubes, b)).toBe(false);
      inst.removed([a]);
      inst.update();
      expect(shown(cubes, a)).toBe(false);
      expect(inst.heldCount()).toBe(0);
      expect(instanceSet(cubes, true)).toEqual(expectedCubes(state));
    });

    it('survive a full rebuild (context restore, sandstorm change)', () => {
      const { state, cubes, inst, a } = setup();
      state.grid.remove(a.x, a.y, a.z);
      inst.hold([a]);
      inst.invalidate();
      inst.update();
      expect(shown(cubes, a)).toBe(true);
      inst.removed([a]);
      inst.update();
      expect(instanceSet(cubes, true)).toEqual(expectedCubes(state));
    });
  });
});
