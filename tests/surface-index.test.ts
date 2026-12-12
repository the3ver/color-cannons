import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import { cameraInGrid, shapeCenter, worldToGridOffset } from '../src/core/camera';
import { createGame, findTarget, SLOT_COUNT, slotWorldPosition, step, type GameState } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import { Rng } from '../src/core/rng';
import type { ColorId, Vec3, Voxel } from '../src/core/types';
import { isVisible } from '../src/core/visibility';
import { LEVELS } from '../src/levels';

/** Brute force: every filled cell with an empty/outside face neighbour, as "index:color". */
function bruteSurface(grid: VoxelGrid): string[] {
  const out: string[] = [];
  for (const v of grid.voxels()) if (grid.isSurface(v.x, v.y, v.z)) out.push(`${grid.index(v.x, v.y, v.z)}:${v.color}`);
  return out.sort();
}

function indexed(grid: VoxelGrid, color: ColorId | null = null): string[] {
  const out: string[] = [];
  grid.forEachSurfaceCell(color, (i, x, y, z, c) => {
    expect(grid.index(x, y, z)).toBe(i);
    expect(grid.color(x, y, z)).toBe(c);
    out.push(`${i}:${c}`);
  });
  return out.sort();
}

describe('VoxelGrid surface index', () => {
  it('matches a brute-force scan after random sets, recolors and removes', () => {
    const rng = new Rng(42);
    const grid = new VoxelGrid({ x: 7, y: 5, z: 6 });
    for (let op = 0; op < 3000; op++) {
      const x = rng.int(0, 6);
      const y = rng.int(0, 4);
      const z = rng.int(0, 5);
      if (rng.next() < 0.6) grid.set(x, y, z, rng.int(0, 5) as ColorId);
      else grid.remove(x, y, z);
      if (op % 50 === 0) {
        const brute = bruteSurface(grid);
        expect(indexed(grid)).toEqual(brute);
        expect(grid.surfaceCount).toBe(brute.length);
        for (let i = 0; i < 7 * 5 * 6; i++) expect(grid.isSurfaceIndex(i)).toBe(brute.some((s) => s.startsWith(`${i}:`)));
        for (let c = 0; c < 6; c++) {
          expect(indexed(grid, c as ColorId)).toEqual(brute.filter((s) => s.endsWith(`:${c}`)));
        }
      }
    }
  });

  it('holds only the shell of a solid level shape', () => {
    const level = LEVELS[29]!;
    const grid = VoxelGrid.fromLevel(level);
    expect(indexed(grid)).toEqual(bruteSurface(grid));
    expect(grid.surfaceCount).toBeLessThan(level.voxels.length / 2);
  });

  it('stops early when the callback returns true', () => {
    const grid = VoxelGrid.fromLevel(LEVELS[0]!);
    let calls = 0;
    expect(grid.forEachSurfaceCell(null, () => ++calls === 3)).toBe(true);
    expect(calls).toBe(3);
  });
});

// Reference: findTarget as it was before the surface index (full grid scan in index order).
function refPick(grid: VoxelGrid, reserved: ReadonlySet<number>, eye: Vec3, color: ColorId | null, rank: (x: number, y: number, z: number) => [number, number]): Voxel | null {
  let bp = Infinity;
  let bs = Infinity;
  let best: Voxel | null = null;
  for (let y = 0; y < grid.size.y; y++)
    for (let z = 0; z < grid.size.z; z++)
      for (let x = 0; x < grid.size.x; x++) {
        const c = grid.color(x, y, z);
        if (c === undefined || (color !== null && c !== color)) continue;
        const [p, s] = rank(x + 0.5, y + 0.5, z + 0.5);
        if (p > bp || (p === bp && s >= bs)) continue;
        if (reserved.has(grid.index(x, y, z)) || !isVisible(grid, x, y, z, eye)) continue;
        bp = p;
        bs = s;
        best = { x, y, z, color: c };
      }
  return best;
}

function refFindTarget(state: GameState, slot: number, color: ColorId | null): Voxel | null {
  const eye = cameraInGrid(state.level.size, state.angle);
  const center = shapeCenter(state.level.size);
  if (color === null) {
    const dx = center.x - eye.x;
    const dy = center.y - eye.y;
    const dz = center.z - eye.z;
    const len = Math.hypot(dx, dy, dz);
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    return refPick(state.grid, state.reserved, eye, null, (px, py, pz) => {
      const vx = px - center.x;
      const vy = py - center.y;
      const vz = pz - center.z;
      const wx = vy * dir.z - vz * dir.y;
      const wy = vz * dir.x - vx * dir.z;
      const wz = vx * dir.y - vy * dir.x;
      const ex = px - eye.x;
      const ey = py - eye.y;
      const ez = pz - eye.z;
      return [wx * wx + wy * wy + wz * wz, ex * ex + ey * ey + ez * ez];
    });
  }
  const off = worldToGridOffset(slotWorldPosition(state.level, slot), state.angle);
  const from = { x: center.x + off.x, y: center.y + off.y, z: center.z + off.z };
  return refPick(state.grid, state.reserved, eye, color, (px, py, pz) => {
    const dy = py - from.y;
    const dz = pz - from.z;
    const dx = px - from.x;
    return [dy * dy + dz * dz + dx * dx, 0];
  });
}

describe('findTarget over the surface index', () => {
  for (const id of [4, 15, 30]) {
    it(`matches the full-scan reference along a bot game (level ${id})`, () => {
      const state = createGame(LEVELS[id - 1]!);
      const mem = newBotMemory();
      let checks = 0;
      while (state.status === 'playing' && state.tick < 200000) {
        botAct(state, { allowDiscard: false }, mem);
        step(state);
        state.events.length = 0;
        if (state.tick % 997 !== 0) continue;
        for (let slot = 0; slot < SLOT_COUNT; slot++) {
          for (let c = 0; c < 6; c++) expect(findTarget(state, slot, c as ColorId)).toEqual(refFindTarget(state, slot, c as ColorId));
          expect(findTarget(state, slot, null)).toEqual(refFindTarget(state, slot, null));
          checks++;
        }
      }
      expect(state.status).toBe('won');
      expect(checks).toBeGreaterThan(20);
    }, 180000);
  }
});
