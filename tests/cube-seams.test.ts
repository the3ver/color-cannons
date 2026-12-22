import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, step, useItem } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import { LEVELS } from '../src/levels';
import { CubeInstances } from '../src/render/cube-instances';
import {
  computeSeamPlugs,
  plugCrossSection,
  plugEndInset,
  SEAM_INSET,
  SEAM_PLUG_WIDTH,
  SeamInstances,
  type SeamPlug,
} from '../src/render/cube-seams';
import { CUBE_BEVEL_RADIUS, CUBE_EDGE } from '../src/render/view';

function solidGrid(nx: number, ny: number, nz: number): VoxelGrid {
  const grid = new VoxelGrid({ x: nx, y: ny, z: nz });
  for (let y = 0; y < ny; y++)
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++) {
        grid.set(x, y, z, ((x + y + z) % 6) as 0 | 1 | 2 | 3 | 4 | 5);
      }
  return grid;
}

function plugKey(p: SeamPlug): string {
  const r = (n: number) => Math.round(n * 1000);
  return `${p.axis}:${r(p.x)},${r(p.y)},${r(p.z)}:${r(p.length)}x${r(p.width)}`;
}

function meshPlugKeys(mesh: THREE.InstancedMesh): string[] {
  const m = new THREE.Matrix4();
  const out: string[] = [];
  const r = (n: number) => Math.round(n * 1000);
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    const e = m.elements;
    const x = e[12]!;
    const y = e[13]!;
    const z = e[14]!;
    const sx = e[0]!;
    const sy = e[5]!;
    const sz = e[10]!;
    let axis: number;
    let length: number;
    let width: number;
    if (sx > sy && sx > sz) {
      axis = 0;
      length = sx;
      width = sy;
    } else if (sy > sx && sy > sz) {
      axis = 1;
      length = sy;
      width = sx;
    } else {
      axis = 2;
      length = sz;
      width = sx;
    }
    out.push(`${axis}:${r(x)},${r(y)},${r(z)}:${r(length)}x${r(width)}`);
  }
  return out.sort();
}

describe('cube seams (4-cube edge plugs)', () => {
  it('derives plug width and end inset from CUBE_EDGE and CUBE_BEVEL_RADIUS so plugs seal without protruding', () => {
    expect(CUBE_EDGE).toBe(1.0);
    expect(SEAM_PLUG_WIDTH).toBeCloseTo(plugCrossSection(CUBE_EDGE, CUBE_BEVEL_RADIUS), 6);
    expect(SEAM_INSET).toBeCloseTo(plugEndInset(CUBE_EDGE, CUBE_BEVEL_RADIUS), 6);
    // Air-facing ends must stay behind the outer cube face and its bevel.
    expect(SEAM_INSET).toBeGreaterThanOrEqual((1 - CUBE_EDGE) / 2 + CUBE_BEVEL_RADIUS);
    // Even on a 1-voxel-thick wall, the plug retains positive length.
    expect(1 - 2 * SEAM_INSET).toBeGreaterThan(0.5);
    // Cross-section covers the full 4-way rounded-bevel opening.
    expect(SEAM_PLUG_WIDTH).toBeGreaterThanOrEqual(2 * CUBE_BEVEL_RADIUS);
    // Scaling check for hypothetical smaller CUBE_EDGE: inset still clears the outer face gap.
    expect(plugEndInset(0.8, 0.16)).toBeGreaterThanOrEqual((1 - 0.8) / 2 + 0.16);
  });

  it('places no plug for a 2-cube pair and one inset plug for a 2x2x1 quad', () => {
    expect(computeSeamPlugs(solidGrid(2, 1, 1))).toHaveLength(0);

    const plugs = computeSeamPlugs(solidGrid(2, 2, 1));
    expect(plugs).toHaveLength(1);
    const p = plugs[0]!;
    expect(p.axis).toBe(2);
    expect(p.x).toBeCloseTo(1, 5);
    expect(p.y).toBeCloseTo(1, 5);
    expect(p.z).toBeCloseTo(0.5, 5);
    expect(p.length).toBeCloseTo(1 - 2 * SEAM_INSET, 5);
    expect(p.width).toBeCloseTo(SEAM_PLUG_WIDTH, 5);
  });

  it('seals interior 8-way vertices with zero gap and skips buried-only 4-cube edges', () => {
    // 2x2x2 solid block: 6 4-cube edges meeting at (1, 1, 1); each has 1 closed end (at 1) and 1 air-facing end.
    const plugs2 = computeSeamPlugs(solidGrid(2, 2, 2));
    expect(plugs2).toHaveLength(6);
    for (const p of plugs2) {
      expect(p.length).toBeCloseTo(1 - SEAM_INSET, 5);
    }

    // 4x4x4 solid cube: total 4-cube edges = 3 * (4 * 3 * 3) = 108.
    // The 8 buried inner cubes (1..2, 1..2, 1..2) form a 2x2x2 core with 6 completely buried 4-cube edges.
    // Surface-touching 4-cube edges = 108 - 6 = 102.
    const plugs4 = computeSeamPlugs(solidGrid(4, 4, 4));
    expect(plugs4).toHaveLength(102);
  });

  it('SeamInstances stays equal to computeSeamPlugs through hits and explosions in a full bot game', () => {
    const state = createGame(LEVELS[5]!);
    const geo = new THREE.BoxGeometry();
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geo, mat, state.level.voxels.length);
    const seamsMesh = SeamInstances.createMesh(state.grid);
    const inst = new CubeInstances(state, cubes, null, {}, {}, seamsMesh);
    expect(inst.update()).toBe(true);
    expect(meshPlugKeys(seamsMesh)).toEqual(computeSeamPlugs(state.grid).map(plugKey).sort());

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
        expect(meshPlugKeys(seamsMesh)).toEqual(computeSeamPlugs(state.grid).map(plugKey).sort());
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
