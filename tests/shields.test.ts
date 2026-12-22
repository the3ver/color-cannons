import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { cameraInGrid } from '../src/core/camera';
import { playLevel } from '../src/core/bot';
import {
  blockedCells,
  colorQuake,
  createGame,
  destroyCubes,
  findTarget,
  step,
  useItem,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import type { ColorId, Level, LevelMechanics, Voxel } from '../src/core/types';
import { isVisible, VISIBILITY_ANGLES, visibleColorMask } from '../src/core/visibility';
import { VoxelGrid } from '../src/core/grid';
import { getLevel } from '../src/levels/index';
import { CubeInstances } from '../src/render/cube-instances';

const { radius, min, max, minVisibleAngles } = BALANCE.shields;

const withShields = (id: number, extra: LevelMechanics = {}): Level => {
  const level = getLevel(id)!;
  return { ...level, mechanics: { ...level.mechanics, ...extra, shields: true } };
};

const voxelAt = (s: GameState, idx: number): Voxel => {
  const sx = s.grid.size.x;
  const sxz = sx * s.grid.size.z;
  const y = Math.floor(idx / sxz);
  const rest = idx - y * sxz;
  const z = Math.floor(rest / sx);
  const x = rest - z * sx;
  return { x, y, z, color: s.grid.color(x, y, z)! };
};

const dist2 = (a: Voxel, b: Voxel): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

/** First generator with its field (voxels read before anything is destroyed). */
const firstField = (s: GameState) => {
  const generator = [...s.shieldGenerators][0]!;
  const cells = [...s.shieldOf].filter(([, g]) => g === generator).map(([c]) => c);
  return { generator: voxelAt(s, generator), generatorIdx: generator, cells };
};

const shieldDowns = (s: GameState) => s.events.filter((e): e is Extract<GameEvent, { type: 'shieldDown' }> => e.type === 'shieldDown');

describe('Kraftfeld: selection', () => {
  const s = createGame(withShields(20));

  it('picks between min and max generators, deterministically, only with the switch', () => {
    expect(s.shieldGenerators.size).toBeGreaterThanOrEqual(min);
    expect(s.shieldGenerators.size).toBeLessThanOrEqual(max);
    const again = createGame(withShields(20));
    expect([...again.shieldOf]).toEqual([...s.shieldOf]);
    expect([...again.shieldGenerators]).toEqual([...s.shieldGenerators]);
    expect(again.deck).toEqual(s.deck);
    const off = createGame(getLevel(20)!);
    expect(off.shieldOf.size).toBe(0);
    expect(off.shieldGenerators.size).toBe(0);
  });

  it('generators are more than two radii apart and visible from enough angles', () => {
    const gens = [...s.shieldGenerators].map((g) => voxelAt(s, g));
    for (const a of gens) {
      for (const b of gens) if (a !== b) expect(dist2(a, b)).toBeGreaterThan((2 * radius) ** 2);
      let n = 0;
      for (let k = 0; k < VISIBILITY_ANGLES; k++) {
        const eye = cameraInGrid(s.grid.size, (k * 2 * Math.PI) / VISIBILITY_ANGLES, 0);
        if (isVisible(s.grid, a.x, a.y, a.z, eye)) n++;
      }
      expect(n).toBeGreaterThanOrEqual(minVisibleAngles);
    }
  });

  it('the field is every cube within the radius, never the generator itself', () => {
    const gens = [...s.shieldGenerators].map((g) => voxelAt(s, g));
    let expected = 0;
    for (let i = 0; i < s.grid.rawCells.length; i++) {
      if (s.grid.rawCells[i] === 0) continue;
      const v = voxelAt(s, i);
      if (v.color === undefined) continue;
      const owners = gens.filter((g) => dist2(g, v) > 0 && dist2(g, v) <= radius * radius);
      expect(owners.length).toBeLessThanOrEqual(1);
      if (owners.length === 1) {
        expected++;
        expect(s.shieldOf.get(i)).toBe(s.grid.index(owners[0]!.x, owners[0]!.y, owners[0]!.z));
      } else expect(s.shieldOf.has(i)).toBe(false);
    }
    expect(s.shieldOf.size).toBe(expected);
  });

  it('generators avoid lock stones, marks, clams and two-stage cubes; fields skip lock stones', () => {
    const t = createGame(withShields(20, { lockStones: true, clams: true, twoStage: true }));
    expect(t.shieldGenerators.size).toBeGreaterThan(0);
    for (const g of t.shieldGenerators) {
      expect(t.lockStones.has(g)).toBe(false);
      expect(t.clamCells.has(g)).toBe(false);
      expect(t.innerColors.has(g)).toBe(false);
      expect(t.iceCells.has(g)).toBe(false);
      for (const cells of Object.values(t.marks)) expect(cells.has(g)).toBe(false);
    }
    for (const cell of t.shieldOf.keys()) expect(t.lockStones.has(cell)).toBe(false);
  });
});

describe('Kraftfeld: lock and release', () => {
  it('cannons and the joker never target a shielded cube', () => {
    const s = createGame(withShields(20));
    for (const cell of s.shieldOf.keys()) expect(blockedCells(s).has(cell)).toBe(true);
    let targets = 0;
    for (let k = 0; k < 64; k++) {
      s.angle = (k * 2 * Math.PI) / 64;
      for (let slot = 0; slot < s.slots.length; slot++) {
        for (const color of [null, 0, 1, 2, 3, 4, 5] as (ColorId | null)[]) {
          const t = findTarget(s, slot, color);
          if (!t) continue;
          targets++;
          expect(s.shieldOf.has(s.grid.index(t.x, t.y, t.z))).toBe(false);
        }
      }
    }
    expect(targets).toBeGreaterThan(0);
  });

  it('shielded cubes and clams are both blocked', () => {
    const s = createGame(withShields(20, { clams: true }));
    for (const cell of s.shieldOf.keys()) expect(blockedCells(s).has(cell)).toBe(true);
    for (let t = 0; t < 600; t++) {
      step(s);
      for (const cell of s.clamCells) {
        if (s.shieldOf.has(cell)) expect(blockedCells(s).has(cell)).toBe(true);
      }
    }
  });

  it('visibleColorMask skips shielded cells but they still hide what is behind them', () => {
    const s = createGame(withShields(20));
    const grid = VoxelGrid.fromLevel(s.level);
    const all = new Set<number>();
    for (let i = 0; i < grid.rawCells.length; i++) all.add(i);
    expect(visibleColorMask(grid, 0x3f, 0, all)).toBe(0);
    expect(visibleColorMask(grid, 0x3f, 0, new Set())).toBe(visibleColorMask(grid, 0x3f, 0));
  });

  it.each(['shot', 'explosion', 'quake', 'net', 'resonance', 'drill', 'decay'] as const)(
    'the field falls when the generator is destroyed (%s)',
    (cause) => {
      const s = createGame(withShields(20));
      const { generator, generatorIdx, cells } = firstField(s);
      const before = s.shieldOf.size;
      s.events.length = 0;
      destroyCubes(s, [generator], cause);
      expect(s.shieldGenerators.has(generatorIdx)).toBe(false);
      expect(s.shieldOf.size).toBe(before - cells.length);
      expect(shieldDowns(s)).toEqual([{ type: 'shieldDown', generator, cells }]);
    },
  );

  it('a destroyed field cube only drops its own entry', () => {
    const s = createGame(withShields(20));
    const { cells } = firstField(s);
    const before = s.shieldOf.size;
    const generators = s.shieldGenerators.size;
    s.events.length = 0;
    destroyCubes(s, [voxelAt(s, cells[0]!)]);
    expect(s.shieldOf.size).toBe(before - 1);
    expect(s.shieldGenerators.size).toBe(generators);
    expect(shieldDowns(s)).toEqual([]);
  });

  it('rocket goes through the field; a rocket on the generator takes the field down', () => {
    const s = createGame(withShields(20));
    const { generator, generatorIdx, cells } = firstField(s);
    s.inventory.rocket = 1;
    expect(useItem(s, 'rocket', voxelAt(s, cells[0]!))).toBe(true);
    const count = s.grid.count;
    for (let t = 0; t < 120; t++) step(s);
    expect(s.grid.count).toBeLessThan(count);
    const t = createGame(withShields(20));
    t.inventory.rocket = 1;
    useItem(t, 'rocket', generator);
    for (let k = 0; k < 120; k++) step(t);
    expect(t.shieldGenerators.has(generatorIdx)).toBe(false);
  });

  it('colour quake removes the generator of its colour and its field', () => {
    const s = createGame(withShields(20));
    const { generator, generatorIdx } = firstField(s);
    s.inventory.quake = 1;
    expect(colorQuake(s, generator.color)).toBe(true);
    for (let t = 0; t < 600 && s.quake; t++) step(s);
    expect(s.shieldGenerators.has(generatorIdx)).toBe(false);
    for (const g of s.shieldOf.values()) expect(g).not.toBe(generatorIdx);
  });
});

describe('Kraftfeld: render', () => {
  it('draws one bubble and one antenna per standing generator', () => {
    const s = createGame(withShields(20));
    const mesh = (n: number) => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), n);
    const cubes = mesh(s.grid.count);
    const shield = mesh(s.shieldGenerators.size);
    const antenna = mesh(s.shieldGenerators.size);
    const inst = new CubeInstances(s, cubes, null, {}, { shield, antenna });
    inst.update();
    const standing = s.shieldGenerators.size;
    expect([shield.count, antenna.count]).toEqual([standing, standing]);
    const { generator } = firstField(s);
    destroyCubes(s, [generator]);
    inst.removed([generator]);
    inst.update();
    expect([shield.count, antenna.count]).toEqual([standing - 1, standing - 1]);
  });
});

describe('Kraftfeld: bot', () => {
  it.each([
    ['plain', 20, {}],
    ['clams', 20, { clams: true }],
    ['lock stones', 20, { lockStones: true }],
    ['two-stage', 40, { twoStage: true }],
  ] as const)('wins with fields (%s, level %i) without discarding', (_name, id, extra) => {
    const result = playLevel(withShields(id, extra), { allowDiscard: false });
    expect(result.won).toBe(true);
    expect(result.discards).toBe(0);
  });

  it('is deterministic', () => {
    const run = () => playLevel(withShields(20), { allowDiscard: false });
    expect(run()).toEqual(run());
  });
});
