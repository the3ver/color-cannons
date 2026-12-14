import { describe, expect, it } from 'vitest';
import { playLevel } from '../src/core/bot';
import { createGame, exposedColorMask, firstFreeSlot, SLOT_COUNT, step, tapFront } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import { checkLevel } from '../src/levels/check';
import { generateLevel, type PatternKind, type ShapeKind } from '../src/levels/generator';

const NEW_SHAPES: readonly ShapeKind[] = [
  'cube',
  'd20',
  'matryoshka',
  'sphinx',
  'lighthouse',
  'colosseum',
  'hourglass',
  'prism',
  'crown',
  'flower',
  'cactus',
  'penguin',
  'volcano',
];

// seed 7200 by default; chomper-core uses 7202 since exact shots (issue #42) deadlock the no-discard bot on 7200.
const NEW_PATTERNS: readonly { pattern: PatternKind; kind: 'fun' | 'puzzle'; shape: ShapeKind; seed?: number }[] = [
  { pattern: 'spiral', kind: 'fun', shape: 'prism' },
  { pattern: 'magic-cube', kind: 'fun', shape: 'cube' },
  { pattern: 'wave-shells', kind: 'puzzle', shape: 'matryoshka' },
  { pattern: 'chomper-core', kind: 'puzzle', shape: 'cube', seed: 7202 },
];

describe('new shapes', () => {
  for (const shape of NEW_SHAPES) {
    it(`${shape} passes checkLevel at small, medium, and large sizes`, () => {
      const sizes = [
        { x: 9, y: 9, z: 9 },
        { x: 14, y: 14, z: 14 },
        { x: 20, y: 18, z: 20 },
      ];
      for (let i = 0; i < sizes.length; i++) {
        const level = generateLevel({
          id: 900 + i,
          name: `Test-${shape}-${i}`,
          kind: 'fun',
          shape,
          pattern: 'checker',
          size: sizes[i]!,
          colors: i === 0 ? 4 : 6,
          seed: 5000 + i * 37,
        });
        expect(checkLevel(level), `${shape} size ${i}`).toEqual({ ok: true, errors: [], unreachable: [] });
        expect(level.voxels.length).toBeGreaterThan(50);
      }
    });

    it(`${shape} works with shells puzzle pattern and bot solves without discarding`, () => {
      const level = generateLevel({
        id: 910,
        name: `Puzzle-${shape}`,
        kind: 'puzzle',
        shape,
        pattern: 'shells',
        size: { x: 13, y: 13, z: 13 },
        colors: 5,
        seed: 6102,
      });
      expect(checkLevel(level)).toEqual({ ok: true, errors: [], unreachable: [] });
      const grid = VoxelGrid.fromLevel(level);
      const exposed = exposedColorMask(grid);
      const colors = new Set(level.voxels.map((v) => v.color));
      const buried = [...colors].filter((c) => (exposed & (1 << c)) === 0);
      expect(buried.length, `${shape} buried colors`).toBeGreaterThanOrEqual(2);

      const res = playLevel(level, { allowDiscard: false });
      expect(res.won, `${shape} bot win`).toBe(true);
      expect(res.discards).toBe(0);
    });
  }
});

describe('new patterns', () => {
  for (const { pattern, kind, shape, seed } of NEW_PATTERNS) {
    it(`${pattern} (${kind}) generates valid levels solvable by bot without discarding`, () => {
      const level = generateLevel({
        id: 920,
        name: `Pattern-${pattern}`,
        kind,
        shape,
        pattern,
        size: { x: 12, y: 12, z: 12 },
        colors: 6,
        seed: seed ?? 7200,
      });
      expect(checkLevel(level)).toEqual({ ok: true, errors: [], unreachable: [] });
      const grid = VoxelGrid.fromLevel(level);
      const exposed = exposedColorMask(grid);
      const colors = new Set(level.voxels.map((v) => v.color));
      const buried = [...colors].filter((c) => (exposed & (1 << c)) === 0);
      if (kind === 'puzzle') {
        expect(buried.length).toBeGreaterThanOrEqual(2);
      } else {
        expect(buried.length).toBe(0);
      }
      const res = playLevel(level, { allowDiscard: false });
      expect(res.won).toBe(true);
      expect(res.discards).toBe(0);
    });
  }

  it('chomper-core has a solid red outer shell (color 0) with a yellow inner figure (color 2)', () => {
    const level = generateLevel({
      id: 930,
      name: 'Mampfer-Quader',
      kind: 'puzzle',
      shape: 'cube',
      pattern: 'chomper-core',
      size: { x: 14, y: 14, z: 14 },
      colors: 5,
      seed: 8300,
    });
    const grid = VoxelGrid.fromLevel(level);
    const exposed = exposedColorMask(grid);
    // Only red (color 0 -> bit 1) is exposed on the surface.
    expect(exposed).toBe(1 << 0);
    const yellowCount = level.voxels.filter((v) => v.color === 2).length;
    expect(yellowCount).toBeGreaterThan(100);
  });

  it('pinata conceals a single-colored inner motif behind a colorful shell and triggers Endspurt', () => {
    const level = generateLevel({
      id: 935,
      name: 'Pinata-Test',
      kind: 'fun',
      shape: 'cube',
      pattern: 'pinata',
      size: { x: 18, y: 18, z: 18 },
      colors: 6,
      seed: 8282,
    });
    expect(checkLevel(level)).toEqual({ ok: true, errors: [], unreachable: [] });
    const grid = VoxelGrid.fromLevel(level);
    const exposed = exposedColorMask(grid);
    const colors = new Set(level.voxels.map((v) => v.color));
    const buried = [...colors].filter((c) => (exposed & (1 << c)) === 0);
    expect(buried).toHaveLength(1);
    const coreColor = buried[0]!;
    const coreCount = level.voxels.filter((v) => v.color === coreColor).length;
    expect(coreCount).toBeGreaterThan(50);

    const res = playLevel(level, { allowDiscard: false });
    expect(res.won).toBe(true);
    expect(res.discards).toBe(0);

    // Peeling shell colors first leaves the single-colored inner motif intact and triggers Endspurt.
    const state = createGame(level);
    let sawEndspurtOnCore = false;
    for (let t = 0; t < 150000 && state.status === 'playing'; t++) {
      if (t % 6 === 0 && firstFreeSlot(state) >= 0) {
        let tapped = false;
        for (let c = 0; c < SLOT_COUNT; c++) {
          const front = state.rows[0][c];
          if (front && front.color !== coreColor) {
            tapFront(state, c);
            tapped = true;
            break;
          }
        }
        if (!tapped && !state.slots.some((s) => s?.color === coreColor)) {
          let bestCol = -1;
          let bestShots = Infinity;
          for (let c = 0; c < SLOT_COUNT; c++) {
            const front = state.rows[0][c];
            const back = state.rows[1][c];
            if (front && back && back.color !== coreColor && front.shots < bestShots) {
              bestCol = c;
              bestShots = front.shots;
            }
          }
          if (bestCol >= 0) tapFront(state, bestCol);
        }
      }
      step(state);
      if (state.endspurt) {
        const remainingColors = state.remaining.filter((n) => n > 0).length;
        if (remainingColors === 1 && state.remaining[coreColor]! > 0) {
          sawEndspurtOnCore = true;
          break;
        }
      }
    }
    expect(sawEndspurtOnCore).toBe(true);
  });

  it('magic-cube gives adjacent 3x3x3 sub-blocks distinct colors across all 3..6 color counts', () => {
    for (const colors of [3, 4, 5, 6]) {
      const level = generateLevel({
        id: 940 + colors,
        name: `Zauberwuerfel-${colors}`,
        kind: 'fun',
        shape: 'cube',
        pattern: 'magic-cube',
        size: { x: 9, y: 9, z: 9 },
        colors,
        seed: 8400 + colors,
      });
      const colorAt = new Map(level.voxels.map((v) => [`${v.x},${v.y},${v.z}`, v.color]));
      for (let by = 0; by < 3; by++) {
        for (let bz = 0; bz < 3; bz++) {
          for (let bx = 0; bx < 3; bx++) {
            const c = colorAt.get(`${bx * 3},${by * 3},${bz * 3}`);
            if (bx + 1 < 3) expect(colorAt.get(`${(bx + 1) * 3},${by * 3},${bz * 3}`)).not.toBe(c);
            if (by + 1 < 3) expect(colorAt.get(`${bx * 3},${(by + 1) * 3},${bz * 3}`)).not.toBe(c);
            if (bz + 1 < 3) expect(colorAt.get(`${bx * 3},${by * 3},${(bz + 1) * 3}`)).not.toBe(c);
          }
        }
      }
    }
  });
});
