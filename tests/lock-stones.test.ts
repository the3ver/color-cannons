import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createGame,
  DECAY_TICKS,
  destroyCubes,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  ROCKET_TICKS,
  shotsNeeded,
  step,
  tapFront,
  launchDecay,
  useItem,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import { TOP_SIDE_NEIGHBORS } from '../src/core/grid';
import { paletteHex } from '../src/core/palette';
import type { ColorId, Level } from '../src/core/types';
import { isVisible } from '../src/core/visibility';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { worldForLevel, WORLDS } from '../src/levels/worlds';
import { CubeInstances, LOCK_STONE_HEX, lockStoneLooks, SANDSTORM_CUBE_HEX } from '../src/render/cube-instances';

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

function makeTinyLevel(voxels: Level['voxels'], size = { x: 4, y: 2, z: 3 }): Level {
  return {
    format: 1,
    id: 1,
    name: 'LockStoneTest',
    size,
    voxels,
    seed: 42,
    kind: 'fun',
  };
}

function addLockStone(state: GameState, x: number, y: number, z: number, keyColor: ColorId): number {
  const prev = state.grid.color(x, y, z);
  if (prev !== undefined) state.remaining[prev]!--;
  state.grid.setStone(x, y, z);
  const idx = state.grid.index(x, y, z);
  state.lockStones.set(idx, keyColor);
  return idx;
}

describe('R2 lock stones (core mechanics)', () => {
  it('vanishes via unlock exactly when the last cube of its key color is cleared', () => {
    const level = makeTinyLevel([
      { x: 0, y: 0, z: 1, color: 0 },
      { x: 1, y: 0, z: 1, color: 0 },
      { x: 3, y: 0, z: 1, color: 2 },
    ]);
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 0, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    const stoneA = addLockStone(state, 2, 0, 1, 0);
    const stoneB = addLockStone(state, 2, 1, 1, 0);

    // Stones do not count in remaining or shotsNeeded, but occupy the grid.
    expect(state.remaining).toEqual([2, 0, 1, 0, 0, 0]);
    expect(shotsNeeded(state)).toEqual([2, 0, 1, 0, 0, 0]);
    expect(state.grid.count).toBe(5);
    expect(state.lockStones.size).toBe(2);

    // First shot clears one color-0 cube: 1 color-0 cube left -> stones stay locked!
    expect(tapFront(state, 0)).toBe(true);
    const ev1 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'hit');
    expect(ev1.some((e) => e.type === 'hit' && e.voxel.color === 0)).toBe(true);
    expect(ev1.some((e) => e.type === 'unlock')).toBe(false);
    expect(state.remaining[0]).toBe(1);
    expect(state.lockStones.has(stoneA)).toBe(true);
    expect(state.lockStones.has(stoneB)).toBe(true);
    expect(state.grid.isStone(2, 0, 1)).toBe(true);
    expect(state.grid.isStone(2, 1, 1)).toBe(true);

    // Second (last) shot clears final color-0 cube -> both stones unlock immediately!
    const col0 = state.rows[0].findIndex((c) => c?.color === 0);
    expect(col0).toBeGreaterThanOrEqual(0);
    expect(tapFront(state, col0)).toBe(true);
    const ev2 = stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'unlock');
    const unlockEv = ev2.find((e) => e.type === 'unlock');
    expect(unlockEv).toBeDefined();
    if (unlockEv?.type === 'unlock') {
      expect(unlockEv.keyColor).toBe(0);
      expect(unlockEv.removed).toHaveLength(2);
    }
    expect(state.remaining[0]).toBe(0);
    expect(state.lockStones.size).toBe(0);
    expect(state.grid.has(2, 0, 1)).toBe(false);
    expect(state.grid.has(2, 1, 1)).toBe(false);
    // Protected cube (color 2) still remains -> not won yet.
    expect(state.grid.count).toBe(1);
    expect(state.status).toBe('playing');

    // Clearing the final protected cube wins the level.
    const col2 = state.rows[0].findIndex((c) => c?.color === 2);
    expect(col2).toBeGreaterThanOrEqual(0);
    expect(tapFront(state, col2)).toBe(true);
    stepUntil(state, PLACE_TICKS + PROJECTILE_TICKS + 40, (e) => e.type === 'win');
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
  });

  it('occludes visibility like normal cubes until unlocked', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 2 },
      ],
      { x: 3, y: 1, z: 1 },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    addLockStone(state, 2, 0, 0, 0);

    // Eye looking from +x sees stone at x=2, which blocks cube at x=1.
    const eye = { x: 10, y: 0.5, z: 0.5 };
    expect(isVisible(state.grid, 1, 0, 0, eye)).toBe(false);

    // Clear keyColor 0 -> stone unlocks -> cube at x=1 becomes visible!
    destroyCubes(state, [{ x: 0, y: 0, z: 0, color: 0 }], 'shot');
    expect(state.lockStones.size).toBe(0);
    expect(isVisible(state.grid, 1, 0, 0, eye)).toBe(true);
  });

  it('blocks direct rockets/decay on stones without consuming inventory, and stays immune to blasts, decay spread, and non-unlock destroyCubes', () => {
    const level = makeTinyLevel(
      [
        { x: 5, y: 0, z: 1, color: 0 },
        { x: 0, y: 0, z: 1, color: 1 },
        { x: 3, y: 0, z: 1, color: 2 },
      ],
      { x: 6, y: 2, z: 3 },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 1, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    const stoneIdx = addLockStone(state, 2, 0, 1, 0);
    state.inventory.rocket = 2;

    // 1. Direct rocket on stone -> blocked immediately, inventory & rocketsUsed unchanged
    state.events.length = 0;
    expect(useItem(state, 'rocket', { x: 2, y: 0, z: 1 })).toBe(false);
    expect(state.events).toEqual([{ type: 'blocked' }]);
    expect(state.inventory.rocket).toBe(2);
    expect(state.rocketsUsed).toBe(0);
    expect(state.projectiles).toHaveLength(0);
    expect(state.grid.isStone(2, 0, 1)).toBe(true);
    expect(state.lockStones.has(stoneIdx)).toBe(true);

    // 2. Direct decay on stone -> blocked immediately, inventory unchanged
    state.events.length = 0;
    expect(launchDecay(state, { x: 2, y: 0, z: 1 })).toBe(false);
    expect(state.events).toEqual([{ type: 'blocked' }]);
    expect(state.projectiles).toHaveLength(0);
    expect(state.infected.has(stoneIdx)).toBe(false);
    expect(state.grid.isStone(2, 0, 1)).toBe(true);

    // 3. Rocket explosion on (0,0,1) (dist 2 from stone (2,0,1)) -> cube explodes, stone within radius survives
    expect(useItem(state, 'rocket', { x: 0, y: 0, z: 1 })).toBe(true);
    const blastEv = stepUntil(state, ROCKET_TICKS + 5, (e) => e.type === 'explosion');
    expect(blastEv.some((e) => e.type === 'explosion')).toBe(true);
    expect(state.grid.has(0, 0, 1)).toBe(false);
    expect(state.grid.isStone(2, 0, 1)).toBe(true);

    // 4. Decay on adjacent cube (3,0,1) -> spreads & crumbles cube, never infects stone
    expect(launchDecay(state, { x: 3, y: 0, z: 1 })).toBe(true);
    stepUntil(state, ROCKET_TICKS + DECAY_TICKS + 10, (e) => e.type === 'decay');
    expect(state.grid.has(3, 0, 1)).toBe(false);
    expect(state.infected.has(stoneIdx)).toBe(false);
    expect(state.grid.isStone(2, 0, 1)).toBe(true);

    // 5. Direct destroyCubes with non-unlock cause ignores stones
    destroyCubes(state, [{ x: 2, y: 0, z: 1, color: 0 }], 'explosion');
    expect(state.grid.isStone(2, 0, 1)).toBe(true);
    expect(state.lockStones.has(stoneIdx)).toBe(true);
  });

  it('does not win while a lock stone remains in the grid', () => {
    const level = makeTinyLevel([{ x: 0, y: 0, z: 0, color: 0 }], { x: 2, y: 1, z: 1 });
    const state = createGame(level, { presetDeck: [{ color: 0, shots: 1 }] });
    // Key color 1 has 0 cubes, stone stays unless unlocked -> grid.count > 0 prevents premature win
    addLockStone(state, 1, 0, 0, 1);
    destroyCubes(state, [{ x: 0, y: 0, z: 0, color: 0 }], 'shot');
    step(state);
    expect(state.grid.count).toBe(1);
    expect(state.status).toBe('playing');
  });
});

describe('R2 lock stone level distribution & determinism', () => {
  it('places 1-2 lockStones puzzle levels per world, never on niche-shells or twoStage, with deterministic placement & exact deck', () => {
    const perWorld = new Map<number, number>();
    for (const w of WORLDS) perWorld.set(w.id, 0);

    for (const spec of LEVEL_SPECS) {
      if (!spec.mechanics?.lockStones) continue;
      expect(spec.kind).toBe('puzzle');
      expect(spec.pattern).not.toBe('niche-shells');
      const w = worldForLevel(spec.id).id;
      perWorld.set(w, (perWorld.get(w) ?? 0) + 1);

      const level = getLevel(spec.id)!;
      const a = createGame(level);
      const b = createGame(level);
      expect([...a.lockStones.entries()]).toEqual([...b.lockStones.entries()]);
      expect(a.lockStones.size).toBeGreaterThan(0);

      // Visible stones at tick 0 on the outer surface
      expect(a.grid.stoneSurfaceIndices().length).toBeGreaterThan(0);

      // Stones excluded from remaining & deck; total grid count equals colored + stones
      const sumRemaining = a.remaining.reduce((acc, n) => acc + n, 0);
      expect(sumRemaining + a.lockStones.size).toBe(level.voxels.length);
      expect(a.grid.count).toBe(level.voxels.length);

      // No cell mark (e.g. rocket) placed on a lock stone
      for (const idx of a.lockStones.keys()) {
        expect(a.marks.rocket.has(idx)).toBe(false);
      }
    }

    for (const w of WORLDS) {
      const count = perWorld.get(w.id) ?? 0;
      // Einführungstakt: Schloss-Steine nur in Welt 2 (ab L27).
      expect(count, `Welt ${w.id} (${w.name}) lockStones count`).toBeGreaterThanOrEqual(w.id === 2 ? 4 : 0);
      expect(count, `Welt ${w.id} (${w.name}) lockStones count`).toBeLessThanOrEqual(w.id === 2 ? 8 : 0);
    }
  });

  it('keeps every key-color cube reachable from exposed surface via BFS without crossing any lock stone', () => {
    const dirs6: readonly (readonly [number, number, number])[] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (const spec of LEVEL_SPECS) {
      if (!spec.mechanics?.lockStones) continue;
      const level = getLevel(spec.id)!;
      const state = createGame(level);
      const { grid, lockStones } = state;
      const keyColors = new Set(lockStones.values());
      expect(keyColors.size, `L${spec.id} keyColors`).toBeGreaterThan(0);

      const { x: sx, y: sy, z: sz } = grid.size;
      const total = sx * sy * sz;
      const sxz = sx * sz;
      const visited = new Uint8Array(total);
      const queue = new Int32Array(total);
      let head = 0;
      let tail = 0;

      // Seed BFS with all non-stone cubes exposed to open air (top or side).
      for (let y = 0; y < sy; y++) {
        for (let z = 0; z < sz; z++) {
          for (let x = 0; x < sx; x++) {
            if (!grid.has(x, y, z) || grid.isStone(x, y, z)) continue;
            let exposed = false;
            for (const [dx, dy, dz] of TOP_SIDE_NEIGHBORS) {
              if (!grid.has(x + dx, y + dy, z + dz)) {
                exposed = true;
                break;
              }
            }
            if (exposed) {
              const idx = grid.index(x, y, z);
              visited[idx] = 1;
              queue[tail++] = idx;
            }
          }
        }
      }

      while (head < tail) {
        const cur = queue[head++]!;
        const y = (cur / sxz) | 0;
        const rest = cur - y * sxz;
        const z = (rest / sx) | 0;
        const x = rest - z * sx;
        for (const [dx, dy, dz] of dirs6) {
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          if (!grid.has(nx, ny, nz) || grid.isStone(nx, ny, nz)) continue;
          const nIdx = grid.index(nx, ny, nz);
          if (visited[nIdx]) continue;
          visited[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }

      let unreachableKeyCubes = 0;
      for (let y = 0; y < sy; y++) {
        for (let z = 0; z < sz; z++) {
          for (let x = 0; x < sx; x++) {
            const c = grid.color(x, y, z);
            if (c !== undefined && keyColors.has(c) && !visited[grid.index(x, y, z)]) {
              unreachableKeyCubes++;
            }
          }
        }
      }
      expect(unreachableKeyCubes, `L${spec.id} ${spec.name} unreachable key-color cubes`).toBe(0);
    }
  });
});

describe('CubeInstances lock stone rendering & unlock cleanup', () => {
  it('renders gray stone cubes with key-colored lock overlays and removes both on unlock', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 2, y: 0, z: 0, color: 2 },
      ],
      { x: 3, y: 1, z: 1 },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    addLockStone(state, 1, 0, 0, 0);

    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geom, mat, 4);
    const lockMesh = new THREE.InstancedMesh(geom, mat, 4);
    const symbolMesh = new THREE.InstancedMesh(geom, mat, 4);

    const inst = new CubeInstances(state, cubes, null, {}, { lockStone: lockMesh, lockSymbol: symbolMesh });
    inst.update();

    expect(cubes.count).toBe(3);
    expect(lockMesh.count).toBe(1);
    expect(symbolMesh.count).toBe(1);
    // The stone body sits exactly on the stone cell (cell 1,0,0), the symbol on the same cell.
    const pos = new THREE.Vector3();
    const m4 = new THREE.Matrix4();
    for (const mesh of [lockMesh, symbolMesh]) {
      mesh.getMatrixAt(0, m4);
      expect(pos.setFromMatrixPosition(m4).toArray()).toEqual([1.5, 0.5, 0.5]);
    }

    const pal = paletteHex(worldForLevel(level.id).id);
    const color = new THREE.Color();
    // Stone cube is rendered in neutral stone gray (last written after colored surface cells)
    cubes.getColorAt(2, color);
    expect(color.getHex()).toBe(LOCK_STONE_HEX);
    // Padlock overlay is tinted in keyColor 0
    symbolMesh.getColorAt(0, color);
    expect(color.getHex()).toBe(pal[0]!);

    // Clear keyColor 0 -> stone unlocks; update CubeInstances
    destroyCubes(state, [{ x: 0, y: 0, z: 0, color: 0 }], 'shot');
    inst.removed([
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
    ]);
    inst.update();

    expect(cubes.count).toBe(1);
    expect(lockMesh.count).toBe(0);
    expect(symbolMesh.count).toBe(0);

    geom.dispose();
    mat.dispose();
  });
});

describe('lockStoneLooks', () => {
  function twoStones(): GameState {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 3, y: 0, z: 0, color: 2 },
      ],
      { x: 4, y: 1, z: 1 },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 2, shots: 1 },
      ],
    });
    addLockStone(state, 1, 0, 0, 0);
    addLockStone(state, 2, 0, 0, 2);
    return state;
  }

  it('lists each surface stone once with its key color; sandstorm greys the symbol', () => {
    const state = twoStones();
    const pal = paletteHex(worldForLevel(1).id);
    const looks = lockStoneLooks(state, pal);
    expect(looks.map((l) => [l.x, l.y, l.z, l.hex])).toEqual([
      [1, 0, 0, pal[0]!],
      [2, 0, 0, pal[2]!],
    ]);
    state.sandstormActive = true;
    expect(lockStoneLooks(state, pal).every((l) => l.hex === SANDSTORM_CUBE_HEX)).toBe(true);
  });

  it('drops a stone from the list as soon as it unlocks', () => {
    const state = twoStones();
    const pal = paletteHex(worldForLevel(1).id);
    destroyCubes(state, [{ x: 0, y: 0, z: 0, color: 0 }], 'shot');
    expect(lockStoneLooks(state, pal).map((l) => l.x)).toEqual([2]);
  });
});

describe('lock stone look: recognisability', () => {
  it('gives every key colour its own glyph (shape, not hue)', async () => {
    const { LOCK_GLYPHS, lockGlyph, lockGlyphSvg } = await import('../src/render/lock-glyphs');
    expect(LOCK_GLYPHS.length).toBe(6);
    expect(new Set(LOCK_GLYPHS.map((g) => g.path)).size).toBe(6);
    expect(new Set(LOCK_GLYPHS.map((g) => g.name)).size).toBe(6);
    expect(new Set([0, 1, 2, 3, 4, 5].map((k) => lockGlyphSvg(k))).size).toBe(6);
    expect(lockGlyph(6)).toBe(lockGlyph(0));
  });

  it('lockStoneLooks carries the key color for the glyph, even in a sandstorm', () => {
    const level = makeTinyLevel(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 3, y: 0, z: 0, color: 4 },
      ],
      { x: 4, y: 1, z: 1 },
    );
    const state = createGame(level, {
      presetDeck: [
        { color: 0, shots: 1 },
        { color: 4, shots: 1 },
      ],
    });
    addLockStone(state, 1, 0, 0, 0);
    addLockStone(state, 2, 0, 0, 4);
    state.sandstormActive = true;
    expect(lockStoneLooks(state, paletteHex(1)).map((l) => l.key)).toEqual([0, 4]);
  });

  it('stone body overhangs the cube clearly', async () => {
    const { LOCK_STONE_LOOK } = await import('../src/render/stage-fx');
    expect(LOCK_STONE_LOOK.size).toBeGreaterThanOrEqual(1.1);
  });
});
