import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, step, useItem } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import { LEVELS } from '../src/levels';
import { CubeInstances } from '../src/render/cube-instances';
import { computeSeamPlates, SEAM_INSET, SeamInstances, type SeamPlate } from '../src/render/cube-seams';

function solidGrid(nx: number, ny: number, nz: number): VoxelGrid {
  const grid = new VoxelGrid({ x: nx, y: ny, z: nz });
  for (let y = 0; y < ny; y++)
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++) {
        grid.set(x, y, z, ((x + y + z) % 6) as 0 | 1 | 2 | 3 | 4 | 5);
      }
  return grid;
}

function plateKey(p: SeamPlate): string {
  const r = (n: number) => Math.round(n * 1000);
  return `${p.axis}:${r(p.x)},${r(p.y)},${r(p.z)}:${r(p.uSize)}x${r(p.vSize)}`;
}

function meshPlateKeys(mesh: THREE.InstancedMesh): string[] {
  const m = new THREE.Matrix4();
  const out: string[] = [];
  const r = (n: number) => Math.round(n * 1000);
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    const e = m.elements;
    const x = e[12]!;
    const y = e[13]!;
    const z = e[14]!;
    let axis: number;
    let uSize: number;
    let vSize: number;
    if (e[8] === 1) {
      axis = 0;
      uSize = e[1]!;
      vSize = e[6]!;
    } else if (e[9] === 1) {
      axis = 1;
      uSize = e[0]!;
      vSize = e[6]!;
    } else {
      axis = 2;
      uSize = e[0]!;
      vSize = e[5]!;
    }
    out.push(`${axis}:${r(x)},${r(y)},${r(z)}:${r(uSize)}x${r(vSize)}`);
  }
  return out.sort();
}

describe('cube seams', () => {
  it('places one inset seam plate between two adjacent cubes so nothing pokes out of the silhouette', () => {
    const grid = solidGrid(2, 1, 1);
    const plates = computeSeamPlates(grid);
    expect(plates).toHaveLength(1);
    const p = plates[0]!;
    expect(p.axis).toBe(0);
    expect(p.x).toBeCloseTo(1, 5);
    expect(p.y).toBeCloseTo(0.5, 5);
    expect(p.z).toBeCloseTo(0.5, 5);
    expect(p.uSize).toBeCloseTo(1 - 2 * SEAM_INSET, 5);
    expect(p.vSize).toBeCloseTo(1 - 2 * SEAM_INSET, 5);
  });

  it('covers every shared face touching a surface cube with full 1x1 inner plates and skips buried-only pairs', () => {
    // 4x4x4 solid cube: 8 buried inner cubes (2x2x2) share 12 buried-to-buried faces that need no plates.
    // Total adjacent pairs in 4x4x4 = 3 * 3 * 4 * 4 = 144. Surface-touching pairs = 144 - 12 = 132.
    const grid = solidGrid(4, 4, 4);
    const plates = computeSeamPlates(grid);
    expect(plates).toHaveLength(132);

    // Every pair between a surface cube and an occupied neighbour must be present.
    const byPos = new Map(plates.map((p) => [`${p.axis}:${Math.round(p.x * 2)},${Math.round(p.y * 2)},${Math.round(p.z * 2)}`, p]));
    // Plate between front-center surface cube (1,1,3) and inner cube (1,1,2) sits at z=3, fully surrounded -> 1x1.
    const innerFront = byPos.get('2:3,3,6');
    expect(innerFront).toBeDefined();
    expect(innerFront!.uSize).toBe(1);
    expect(innerFront!.vSize).toBe(1);
  });

  it('SeamInstances stays equal to computeSeamPlates through hits and explosions in a full bot game', () => {
    const state = createGame(LEVELS[5]!);
    const geo = new THREE.BoxGeometry();
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geo, mat, state.level.voxels.length);
    const seamsMesh = SeamInstances.createMesh(state.grid);
    const inst = new CubeInstances(state, cubes, null, {}, {}, seamsMesh);
    expect(inst.update()).toBe(true);
    expect(meshPlateKeys(seamsMesh)).toEqual(computeSeamPlates(state.grid).map(plateKey).sort());

    const mem = newBotMemory();
    state.inventory.rocket = 2;
    let checks = 0;
    let partial = 0;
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
        if (e.type === 'explosion') inst.removed(e.removed);
      }
      if (state.events.some((e) => e.type === 'hit' || e.type === 'explosion') && state.tick % 9 === 0) {
        seamsMesh.instanceMatrix.clearUpdateRanges();
        expect(inst.update()).toBe(true);
        const uploaded = seamsMesh.instanceMatrix.updateRanges.reduce((n, r) => n + r.count, 0);
        if (uploaded > 0 && uploaded < seamsMesh.count * 16) partial++;
        expect(meshPlateKeys(seamsMesh)).toEqual(computeSeamPlates(state.grid).map(plateKey).sort());
        checks++;
      }
      state.events.length = 0;
    }
    inst.update();
    expect(state.status).toBe('won');
    expect(seamsMesh.count).toBe(0);
    expect(checks).toBeGreaterThan(20);
    expect(partial).toBeGreaterThan(checks / 2);
  }, 180000);
});
