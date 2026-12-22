import { describe, expect, it } from 'vitest';
import { playLevel } from '../src/core/bot';
import { greedyAct, playWithStrategy } from '../src/core/eval';
import { createGame, exposedColorMask, firstFreeSlot, SLOT_COUNT, step, tapFront } from '../src/core/game';
import { VoxelGrid } from '../src/core/grid';
import { checkLevel } from '../src/levels/check';
import type { Level } from '../src/core/types';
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

// seed 7200 by default (chomper-core too since v0.4.50: the new fire rate changes bot timing, 7202 deadlocked).
const NEW_PATTERNS: readonly { pattern: PatternKind; kind: 'fun' | 'puzzle'; shape: ShapeKind; seed?: number }[] = [
  { pattern: 'spiral', kind: 'fun', shape: 'prism' },
  { pattern: 'magic-cube', kind: 'fun', shape: 'cube' },
  { pattern: 'wave-shells', kind: 'puzzle', shape: 'matryoshka' },
  { pattern: 'chomper-core', kind: 'puzzle', shape: 'cube' },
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

// World 5 (coral reef) shapes: geometry, thickness >= 2, connectivity, determinism, checkLevel + bot.
const REEF_SHAPES: readonly ShapeKind[] = ['coral', 'jellyfish', 'nautilus'];
const REEF_SIZES = [
  { x: 18, y: 18, z: 18 },
  { x: 21, y: 22, z: 21 },
  { x: 24, y: 24, z: 24 },
] as const;

function reefLevel(shape: ShapeKind, size: { x: number; y: number; z: number }, seed = 5100 + size.x * 13): Level {
  return generateLevel({ id: 950, name: `Riff-${shape}`, kind: 'fun', shape, pattern: 'motif', size, colors: 6, seed });
}

function cellSet(level: Level): Set<string> {
  return new Set(level.voxels.map((v) => `${v.x},${v.y},${v.z}`));
}

/** Voxels not covered by any fully occupied 2x2x2 block (i.e. thinner than 2 cubes somewhere). */
function thinVoxels(level: Level): number {
  const cells = cellSet(level);
  let thin = 0;
  for (const v of level.voxels) {
    let covered = false;
    for (let o = 0; o < 8 && !covered; o++) {
      const ox = v.x - (o & 1);
      const oy = v.y - ((o >> 1) & 1);
      const oz = v.z - ((o >> 2) & 1);
      covered = true;
      for (let i = 0; i < 8 && covered; i++) {
        if (!cells.has(`${ox + (i & 1)},${oy + ((i >> 1) & 1)},${oz + ((i >> 2) & 1)}`)) covered = false;
      }
    }
    if (!covered) thin++;
  }
  return thin;
}

/** Number of 6-connected components among `cells` (keys "x,y,z"). */
function components(cells: Set<string>, neighbors: readonly (readonly number[])[]): number {
  const seen = new Set<string>();
  let count = 0;
  for (const start of cells) {
    if (seen.has(start)) continue;
    count++;
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const [x, y, z] = stack.pop()!.split(',').map(Number) as [number, number, number];
      for (const [dx, dy, dz] of neighbors) {
        const key = `${x + dx!},${y + dy!},${z + dz!}`;
        if (cells.has(key) && !seen.has(key)) {
          seen.add(key);
          stack.push(key);
        }
      }
    }
  }
  return count;
}

const N6 = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

/** Connected components in the horizontal slice at height y. */
function sliceComponents(level: Level, y: number): number {
  return components(new Set(level.voxels.filter((v) => v.y === y).map((v) => `${v.x},${v.y},${v.z}`)), N6);
}

describe('reef shapes (world 5)', () => {
  for (const shape of REEF_SHAPES) {
    for (const size of REEF_SIZES) {
      const label = `${shape} ${size.x}x${size.y}x${size.z}`;

      it(`${label}: every cube sits in a full 2x2x2 block and the shape is one piece`, () => {
        const level = reefLevel(shape, size);
        expect(thinVoxels(level), label).toBe(0);
        expect(components(cellSet(level), N6), label).toBe(1);
      });

      it(`${label}: uses all 6 colors, passes checkLevel, and the bot wins without discarding`, () => {
        const level = reefLevel(shape, size);
        expect(new Set(level.voxels.map((v) => v.color)).size).toBe(6);
        expect(level.voxels.length).toBeLessThan(5200);
        expect(checkLevel(level)).toEqual({ ok: true, errors: [], unreachable: [] });
        const res = playLevel(level, { allowDiscard: false });
        expect(res.won, `${label} bot win`).toBe(true);
        expect(res.discards).toBe(0);
      });
    }

    it(`${shape} is deterministic per spec and seed`, () => {
      const size = { x: 20, y: 21, z: 19 };
      expect(reefLevel(shape, size, 77)).toEqual(reefLevel(shape, size, 77));
    });
  }

  it('coral forks into at least 3 separate branch tips near the top', () => {
    for (const size of REEF_SIZES) {
      const level = reefLevel('coral', size);
      expect(sliceComponents(level, Math.floor(size.y * 0.85)), `size ${size.x}`).toBeGreaterThanOrEqual(3);
      // Single trunk above the reef rock.
      expect(sliceComponents(level, Math.floor(size.y * 0.2)), `size ${size.x}`).toBe(1);
    }
  });

  it('jellyfish has a wide bell over 6 tentacles and the central oral arms', () => {
    for (const size of REEF_SIZES) {
      const level = reefLevel('jellyfish', size);
      expect(sliceComponents(level, Math.floor(size.y * 0.3)), `size ${size.x}`).toBe(7);
      const bellY = Math.floor(size.y * 0.6);
      expect(sliceComponents(level, bellY)).toBe(1);
      const bellXs = level.voxels.filter((v) => v.y === bellY).map((v) => v.x);
      expect(Math.max(...bellXs) - Math.min(...bellXs) + 1).toBeGreaterThan(0.7 * size.x);
    }
  });

  it('nautilus is a flat upright spiral: wide in x and y, slim in z, solid core', () => {
    for (const size of REEF_SIZES) {
      const level = reefLevel('nautilus', size);
      const extent = (axis: 'x' | 'y' | 'z') => {
        const vals = level.voxels.map((v) => v[axis]);
        return Math.max(...vals) - Math.min(...vals) + 1;
      };
      // The spiral's bounding box is not square: the tighter axis fills the grid, the other >= 80 %.
      expect(Math.max(extent('x') / size.x, extent('y') / size.y)).toBeGreaterThanOrEqual(0.9);
      expect(Math.min(extent('x') / size.x, extent('y') / size.y)).toBeGreaterThanOrEqual(0.8);
      expect(extent('z')).toBeLessThanOrEqual(Math.ceil(0.65 * size.z));
      // Outer whorl (yellow/orange stripes) dominates the surface; the red core is buried inside.
      const colors = new Map<number, number>();
      for (const v of level.voxels) colors.set(v.color, (colors.get(v.color) ?? 0) + 1);
      expect((colors.get(1) ?? 0) + (colors.get(2) ?? 0)).toBeGreaterThan(level.voxels.length / 3);
    }
  });
});

// World 6 (space) shapes: geometry, thickness >= 2, connectivity, determinism, checkLevel, bot & greedy.
const SPACE_SHAPES: readonly ShapeKind[] = ['spaceship', 'saturn', 'satellite'];
const SPACE_SIZES = [
  { x: 18, y: 18, z: 18 },
  { x: 22, y: 20, z: 18 },
  { x: 24, y: 24, z: 24 },
] as const;

function spaceLevel(shape: ShapeKind, size: { x: number; y: number; z: number }, seed = 6100 + size.x * 13): Level {
  return generateLevel({ id: 960, name: `Weltraum-${shape}`, kind: 'fun', shape, pattern: 'motif', size, colors: 6, seed });
}

describe('space shapes (world 6)', () => {
  for (const shape of SPACE_SHAPES) {
    for (const size of SPACE_SIZES) {
      const label = `${shape} ${size.x}x${size.y}x${size.z}`;

      it(`${label}: every cube sits in a full 2x2x2 block and the shape is one piece`, () => {
        const level = spaceLevel(shape, size);
        expect(thinVoxels(level), label).toBe(0);
        expect(components(cellSet(level), N6), label).toBe(1);
      });

      it(`${label}: uses all 6 colors, passes checkLevel, and the bot wins without discarding`, () => {
        const level = spaceLevel(shape, size);
        expect(new Set(level.voxels.map((v) => v.color)).size).toBe(6);
        expect(level.voxels.length).toBeLessThan(5200);
        expect(checkLevel(level)).toEqual({ ok: true, errors: [], unreachable: [] });
        const res = playLevel(level, { allowDiscard: false });
        expect(res.won, `${label} bot win`).toBe(true);
        expect(res.discards).toBe(0);
      });
    }

    it(`${shape} is deterministic per spec and seed`, () => {
      const size = { x: 22, y: 20, z: 18 };
      expect(spaceLevel(shape, size, 77)).toEqual(spaceLevel(shape, size, 77));
    });

    it(`${shape} (motif) achieves >= 95 % greedy win rate over 20 seeds`, () => {
      const level = spaceLevel(shape, { x: 22, y: 20, z: 18 }, 6200);
      let wins = 0;
      for (let k = 0; k < 20; k++) {
        if (playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, greedyAct).won) wins++;
      }
      expect(wins / 20, `${shape} greedy wins ${wins}/20`).toBeGreaterThanOrEqual(0.95);
    });
  }

  it('spaceship has 4 wide lower fins, narrower fuselage, and tapered nose cone', () => {
    for (const size of SPACE_SIZES) {
      const level = spaceLevel('spaceship', size);
      const spanX = (y: number) => {
        const xs = level.voxels.filter((v) => v.y === y).map((v) => v.x);
        return Math.max(...xs) - Math.min(...xs) + 1;
      };
      const finSpan = spanX(Math.floor(size.y * 0.2));
      const hullSpan = spanX(Math.floor(size.y * 0.5));
      const noseSpan = spanX(Math.floor(size.y * 0.88));
      expect(finSpan, `fin > hull (${size.x})`).toBeGreaterThan(hullSpan);
      expect(hullSpan, `hull > nose (${size.x})`).toBeGreaterThan(noseSpan);
      // Four radial fin tips reach into +/-x and +/-z near the base.
      const lower = level.voxels.filter((v) => v.y <= Math.floor(size.y * 0.25));
      expect(lower.some((v) => v.x <= 1)).toBe(true);
      expect(lower.some((v) => v.x >= size.x - 2)).toBe(true);
      expect(lower.some((v) => v.z <= 1)).toBe(true);
      expect(lower.some((v) => v.z >= size.z - 2)).toBe(true);
    }
  });

  it('saturn has a tilted ring extending well beyond the central globe', () => {
    for (const size of SPACE_SIZES) {
      const level = spaceLevel('saturn', size);
      const rightRing = level.voxels.filter((v) => v.x >= size.x - 2);
      const leftRing = level.voxels.filter((v) => v.x <= 1);
      expect(rightRing.length, `right ring (${size.x})`).toBeGreaterThan(0);
      expect(leftRing.length, `left ring (${size.x})`).toBeGreaterThan(0);
      const meanY = (vs: typeof rightRing) => vs.reduce((s, v) => s + v.y, 0) / vs.length;
      // Ring tilts upward toward +x (0.3 * nx).
      expect(meanY(rightRing), `tilt (${size.x})`).toBeGreaterThan(meanY(leftRing) + 2);
    }
  });

  it('satellite has wide slim solar panels along x, a narrower central bus, and a top dish on a mast', () => {
    for (const size of SPACE_SIZES) {
      const level = spaceLevel('satellite', size);
      const panelEdge = level.voxels.filter((v) => v.x <= 1 || v.x >= size.x - 2);
      expect(panelEdge.length, `panels (${size.x})`).toBeGreaterThan(0);
      const panelZs = panelEdge.map((v) => v.z);
      const panelThicknessZ = Math.max(...panelZs) - Math.min(...panelZs) + 1;
      expect(panelThicknessZ, `slim panels (${size.x})`).toBeLessThanOrEqual(Math.ceil(size.z * 0.4));
      // Top dish sits above the central bus, and on taller grids the narrow mast is distinct.
      const dishSpan = level.voxels.filter((v) => v.y === size.y - 1).length;
      const bodySpan = level.voxels.filter((v) => v.y === Math.floor(size.y * 0.5)).length;
      expect(dishSpan, `dish present (${size.x})`).toBeGreaterThan(0);
      expect(bodySpan, `body+panels wider than dish (${size.x})`).toBeGreaterThan(dishSpan);
      if (size.y >= 24) {
        const mastSpan = level.voxels.filter((v) => v.y === Math.floor(size.y * 0.83)).length;
        expect(dishSpan, `dish wider than mast (${size.x})`).toBeGreaterThan(mastSpan);
      }
    }
  });
});
