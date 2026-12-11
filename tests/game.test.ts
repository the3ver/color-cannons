import { describe, expect, it } from 'vitest';
import {
  angleAtTick,
  createGame,
  dragShape,
  releaseShape,
  deckShots,
  findTarget,
  LANES,
  laneArc,
  laneTiltDeg,
  slotWorldPosition,
  discard,
  FIRE_INTERVAL_TICKS,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  SLOT_COUNT,
  step,
  tapFront,
  tapSlot,
  type GameState,
  type SlotCannon,
} from '../src/core/game';
import { cameraInGrid } from '../src/core/camera';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { isVisible } from '../src/core/visibility';
import { LEVELS } from '../src/levels';

function level(voxels: Voxel[], size = { x: 4, y: 4, z: 4 }): Level {
  return { format: 1, id: 1, name: 't', size, voxels, seed: 7, bufferPct: 0.15 };
}

/** 3x1x1 bar per color, side by side, colors 0..2. */
function bars(): Level {
  const v: Voxel[] = [];
  for (let c = 0; c < 3; c++) for (let x = 0; x < 3; x++) v.push({ x, y: 0, z: c, color: c as ColorId });
  return level(v);
}

function allShots(s: GameState, color: number): number {
  const cannons = [...s.deck, ...s.rows[0], ...s.rows[1], ...s.slots];
  return cannons.reduce((n, c) => n + (c?.kind === 'cannon' && c.color === color ? c.shots : 0), 0);
}

function cannonAt(s: GameState, slot: number): SlotCannon {
  const c = s.slots[slot];
  if (c?.kind !== 'cannon') throw new Error(`no cannon on slot ${slot}`);
  return c;
}

function columnWith(s: GameState, color: number): number {
  const col = s.rows[0].findIndex((c) => c?.kind === 'cannon' && c.color === color);
  if (col < 0) throw new Error(`no front cannon of color ${color}`);
  return col;
}

describe('deck', () => {
  it('buffer is exact percent, rounded up', () => {
    expect(deckShots(100, 0.1)).toBe(110);
    expect(deckShots(100, 0.2)).toBe(120);
    expect(deckShots(7, 0.15)).toBe(9);
    expect(deckShots(0, 0.2)).toBe(0);
  });

  it('holds cube count + buffer shots per color, rows full', () => {
    const l = LEVELS[4]!;
    const s = createGame(l);
    for (let c = 0; c < 6; c++) {
      const n = l.voxels.filter((v) => v.color === c).length;
      expect(allShots(s, c)).toBe(deckShots(n, l.bufferPct));
    }
    expect(s.rows[0].every(Boolean)).toBe(true);
    expect(s.rows[1].every(Boolean)).toBe(true);
  });

  it('is deterministic per seed and differs for another seed', () => {
    const a = createGame(LEVELS[4]!);
    const b = createGame(LEVELS[4]!);
    const c = createGame({ ...LEVELS[4]!, seed: 999 });
    expect(b.deck).toEqual(a.deck);
    expect(c.deck.map((x) => x.color)).not.toEqual(a.deck.map((x) => x.color));
  });
});

describe('lanes', () => {
  it('has four lanes: two central facing the camera, the outer ones swung to the sides', () => {
    expect(LANES).toHaveLength(4);
    expect(SLOT_COUNT).toBe(4);
    expect(LANES[1]!.yaw).toBe(0);
    expect(LANES[2]!.yaw).toBe(0);
    expect(LANES[0]!.yaw).toBeLessThan(-0.3);
    expect(LANES[3]!.yaw).toBeGreaterThan(0.3);
  });

  it('outer lanes aim at the flanks, central lanes at the front', () => {
    const v: Voxel[] = [];
    for (let x = 0; x < 8; x++) for (let y = 0; y < 4; y++) for (let z = 0; z < 8; z++) v.push({ x, y, z, color: 0 });
    const s = createGame(level(v, { x: 8, y: 4, z: 8 }));
    const left = findTarget(s, 0, 0)!;
    const right = findTarget(s, 3, 0)!;
    const mid = findTarget(s, 1, 0)!;
    expect(left.x).toBeLessThan(mid.x);
    expect(right.x).toBeGreaterThan(mid.x);
    expect(left.x).toBeLessThanOrEqual(1);
    expect(right.x).toBeGreaterThanOrEqual(6);
  });

  it('stands the cannons in a half circle: outer lanes forward, central lanes back and smaller', () => {
    expect(laneArc(0)).toEqual({ liftPx: 26, scale: 1 });
    expect(laneArc(3)).toEqual({ liftPx: 26, scale: 1 });
    expect(laneArc(1)).toEqual({ liftPx: 0, scale: 0.92 });
    expect(laneArc(2)).toEqual({ liftPx: 0, scale: 0.92 });
    expect(() => laneArc(SLOT_COUNT)).toThrow(/no lane/);
  });

  it('rejects unknown lanes instead of silently using the centre', () => {
    expect(() => slotWorldPosition(level([{ x: 0, y: 0, z: 0, color: 0 }], { x: 4, y: 4, z: 4 }), SLOT_COUNT)).toThrow(/no lane/);
    expect(() => laneTiltDeg(-1)).toThrow(/no lane/);
  });

  it('tilts the outer columns by 12° towards the shape (barrel on top points inward), central ones not at all', () => {
    // CSS rotate(+deg) turns clockwise: the left column's barrel then points right, towards the centre.
    expect(laneTiltDeg(0)).toBeCloseTo(12);
    expect(laneTiltDeg(1)).toBe(0);
    expect(laneTiltDeg(2)).toBe(0);
    expect(laneTiltDeg(3)).toBeCloseTo(-12);
  });

});

describe('waiting rows and slots', () => {
  it('front tap moves cannon to the leftmost free slot, back row and deck advance in the column', () => {
    const s = createGame(LEVELS[4]!);
    const front = s.rows[0][2];
    const back = s.rows[1][2];
    const next = s.deck[0];
    expect(tapFront(s, 2)).toBe(true);
    expect(s.slots[0]).toMatchObject({ id: front!.id, active: false, landingTicks: PLACE_TICKS });
    expect(s.slots[2]).toBeNull();
    expect(s.events).toContainEqual({ type: 'place', column: 2, slot: 0, cannon: front });
    expect(s.rows[0][2]).toBe(back);
    expect(s.rows[1][2]).toBe(next);
  });

  it('front taps fill free slots from left to right, reusing the leftmost freed slot', () => {
    const s = createGame(LEVELS[4]!);
    const first = s.rows[0][3]!;
    const second = s.rows[0][1]!;
    const third = s.rows[0][2]!;
    expect(tapFront(s, 3)).toBe(true);
    expect(tapFront(s, 1)).toBe(true);
    expect(tapFront(s, 2)).toBe(true);
    expect(s.slots[0]?.id).toBe(first.id);
    expect(s.slots[1]?.id).toBe(second.id);
    expect(s.slots[2]?.id).toBe(third.id);
    expect(s.slots[3]).toBeNull();

    discard(s, 1);
    const fourth = s.rows[0][3]!;
    expect(tapFront(s, 3)).toBe(true);
    expect(s.slots[1]?.id).toBe(fourth.id);
    expect(s.slots[3]).toBeNull();
  });

  it('front tap is blocked while all slots are occupied', () => {
    const s = createGame(LEVELS[4]!);
    for (let i = 0; i < SLOT_COUNT; i++) expect(tapFront(s, i)).toBe(true);
    const front = s.rows[0][0];
    expect(tapFront(s, 0)).toBe(false);
    expect(s.rows[0][0]).toBe(front);
    expect(s.events.at(-1)).toEqual({ type: 'blocked' });
  });

  it('there is no way to tap the back row: tapping a column only moves the front cannon', () => {
    const s = createGame(LEVELS[4]!);
    const back = s.rows[1][1];
    tapFront(s, 1);
    expect(s.slots[0]!.id).not.toBe(back!.id);
  });
});

describe('firing', () => {
  it('activates automatically after landing time (PLACE_TICKS)', () => {
    const s = createGame(bars());
    const col = columnWith(s, 2);
    tapFront(s, col);
    s.events.length = 0;
    for (let t = 0; t < PLACE_TICKS - 1; t++) {
      step(s);
      expect(cannonAt(s, 0).active).toBe(false);
      expect(s.events.some((e) => e.type === 'activate' || e.type === 'shot')).toBe(false);
    }
    step(s);
    expect(cannonAt(s, 0).active).toBe(true);
    expect(s.events.some((e) => e.type === 'activate' && e.slot === 0)).toBe(true);
    expect(s.events.some((e) => e.type === 'shot')).toBe(true);
  });

  it('tapping a cannon on a slot has no effect and does not emit blocked', () => {
    const s = createGame(bars());
    const col = columnWith(s, 2);
    tapFront(s, col);
    s.events.length = 0;
    // While landing: no effect, no blocked event, does not activate early.
    expect(tapSlot(s, 0)).toBe(false);
    expect(s.events).toEqual([]);
    expect(cannonAt(s, 0).active).toBe(false);
    // Once active: still no effect, no blocked event.
    for (let t = 0; t < PLACE_TICKS; t++) step(s);
    s.events.length = 0;
    expect(cannonAt(s, 0).active).toBe(true);
    expect(tapSlot(s, 0)).toBe(false);
    expect(s.events).toEqual([]);
  });

  it('fires 4 shots/s after landing, hits after 0.3 s, counts down and frees the slot at 0', () => {
    const s = createGame(bars());
    const col = columnWith(s, 2);
    tapFront(s, col);
    const cannon = cannonAt(s, 0);
    const startShots = cannon.shots;
    const shotTicks: number[] = [];
    const hitTicks: number[] = [];
    for (let t = 0; t < 120; t++) {
      step(s);
      for (const e of s.events) {
        if (e.type === 'shot') shotTicks.push(s.tick);
        if (e.type === 'hit' && e.voxel.color === 2) hitTicks.push(s.tick);
      }
      s.events.length = 0;
    }
    // 3 cubes of the front bar (z=2, visible at angle 0): exactly 3 shots, then nothing left to target
    expect(shotTicks.slice(0, 3)).toEqual([
      PLACE_TICKS,
      PLACE_TICKS + FIRE_INTERVAL_TICKS,
      PLACE_TICKS + 2 * FIRE_INTERVAL_TICKS,
    ]);
    expect(hitTicks).toEqual(shotTicks.slice(0, 3).map((t) => t + PROJECTILE_TICKS));
    expect(s.remaining[2]).toBe(0);
    // Color finished: remaining shots are useless, cannon removed and slot free.
    expect(startShots).toBeGreaterThan(3);
    expect(s.slots[0]).toBeNull();
  });

  it('never targets the same cube twice', () => {
    const s = createGame(LEVELS[9]!);
    const seen = new Set<string>();
    for (let c = 0; c < SLOT_COUNT; c++) tapFront(s, c);
    for (let t = 0; t < 600; t++) {
      step(s);
      for (const e of s.events) {
        if (e.type !== 'shot') continue;
        const { x, y, z } = e.projectile.target;
        const key = `${x},${y},${z}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      s.events.length = 0;
    }
    expect(seen.size).toBeGreaterThan(10);
  });

  it('holds fire when no cube of its color is visible', () => {
    // Blue cube enclosed in a red shell.
    const v: Voxel[] = [];
    for (let x = 0; x < 3; x++)
      for (let y = 0; y < 3; y++)
        for (let z = 0; z < 3; z++) v.push({ x, y, z, color: (x === 1 && y === 1 && z === 1 ? 1 : 0) as ColorId });
    v.push({ x: 3, y: 0, z: 0, color: 2 });
    const s = createGame(level(v));
    const col = columnWith(s, 1);
    tapFront(s, col);
    const shots = cannonAt(s, 0).shots;
    for (let t = 0; t < 200; t++) step(s);
    expect(s.events.some((e) => e.type === 'shot')).toBe(false);
    expect(cannonAt(s, 0).shots).toBe(shots);
  });
});

describe('discard and stars', () => {
  it('costs one star, never below 0, and frees the slot', () => {
    const s = createGame(LEVELS[4]!);
    for (let i = 0; i < 4; i++) {
      tapFront(s, 0);
      expect(discard(s, 0)).toBe(true);
      expect(s.slots[0]).toBeNull();
    }
    expect(s.stars).toBe(0);
    expect(discard(s, 0)).toBe(false);
  });
});

describe('refill', () => {
  it('when the deck is empty, adds cannons for exactly the uncovered cubes', () => {
    const s = createGame(bars());
    // Throw away everything so that no shots are in play.
    for (let guard = 0; guard < 100 && (s.deck.length || s.rows[0].some(Boolean)); guard++) {
      for (let c = 0; c < SLOT_COUNT; c++) if (tapFront(s, c)) discard(s, 0);
    }
    expect(s.deck).toHaveLength(0);
    step(s);
    for (let c = 0; c < 3; c++) expect(allShots(s, c)).toBe(3);
    expect(s.events.some((e) => e.type === 'refill')).toBe(true);
  });
});

describe('refill layout', () => {
  it('spreads new cannons over the front row first', () => {
    const s = createGame(bars());
    for (let guard = 0; guard < 100 && (s.deck.length || s.rows[0].some(Boolean)); guard++) {
      for (let c = 0; c < SLOT_COUNT; c++) if (tapFront(s, c)) discard(s, 0);
    }
    step(s); // refill: 3 colors x 3 cubes = 3 cannons
    expect(s.rows[0].filter(Boolean)).toHaveLength(3);
    expect(s.rows[1].filter(Boolean)).toHaveLength(0);
  });
});

describe('win', () => {
  it('status becomes won when the last cube is destroyed', () => {
    const s = createGame(bars());
    for (let t = 0; t < 3000 && s.status === 'playing'; t++) {
      for (let c = 0; c < SLOT_COUNT; c++) if (s.slots.includes(null)) tapFront(s, c);
      step(s);
    }
    expect(s.status).toBe('won');
    expect(s.grid.count).toBe(0);
    expect(s.events.some((e) => e.type === 'win')).toBe(true);
  });
});

describe('turning the shape with a finger', () => {
  const steps = (s: GameState, n: number) => {
    for (let i = 0; i < n; i++) step(s);
  };
  const cube = () => createGame(level([{ x: 0, y: 0, z: 0, color: 0 }, { x: 1, y: 0, z: 0, color: 0 }], { x: 4, y: 4, z: 4 }));

  it('turns the shape while held and pauses the automatic spin', () => {
    const s = cube();
    steps(s, 10);
    const grabbed = s.angle;
    dragShape(s, 0.4);
    dragShape(s, 0.6);
    expect(s.angle).toBeCloseTo(grabbed + 1);
    steps(s, 60);
    expect(s.angle).toBeCloseTo(grabbed + 1);
  });

  it('returns to the start position within 0.5 s after release, then spins as before', () => {
    const s = cube();
    steps(s, 10);
    dragShape(s, 1.2);
    steps(s, 20);
    releaseShape(s);
    expect(s.dragging).toBe(false);
    steps(s, 30);
    expect(Math.abs(s.dragAngle)).toBeLessThan(0.02);
    steps(s, 30);
    expect(s.dragAngle).toBe(0);
    // Spin paused while held: 90 ticks played, 20 of them held.
    expect(s.spinTick).toBe(70);
    expect(s.angle).toBeCloseTo(angleAtTick(70));
  });

  it('takes the short way back after several turns', () => {
    const s = cube();
    dragShape(s, Math.PI * 4 + 0.3);
    releaseShape(s);
    expect(s.dragAngle).toBeCloseTo(0.3);
    dragShape(s, -0.3 - Math.PI * 2 - 0.5);
    releaseShape(s);
    expect(s.dragAngle).toBeCloseTo(-0.5);
  });

  it('cannons aim at what the player sees: a half turn by finger swaps the nearest target', () => {
    // Two cubes at opposite corners: the front lane targets the one facing the camera.
    const s = createGame(level([{ x: 0, y: 0, z: 0, color: 0 }, { x: 3, y: 0, z: 3, color: 0 }], { x: 4, y: 4, z: 4 }));
    const before = findTarget(s, 1, 0)!;
    dragShape(s, Math.PI);
    const after = findTarget(s, 1, 0)!;
    expect(after).not.toEqual(before);
    releaseShape(s);
    for (let i = 0; i < 120; i++) step(s);
    // Back at the start position (spin advanced 2 s, far from a half turn): the first target again.
    expect(findTarget(s, 1, 0)).toEqual(before);
  });
});

describe('rocket targeting', () => {
  function fullBlock(n = 5): Level {
    const v: Voxel[] = [];
    for (let x = 0; x < n; x++)
      for (let y = 0; y < n; y++)
        for (let z = 0; z < n; z++) v.push({ x, y, z, color: ((x + y + z) % 3) as ColorId });
    return level(v, { x: n, y: n, z: n });
  }

  it('aims at the visible surface cube closest to the camera-to-center line, not the bottom edge', () => {
    const s = createGame(fullBlock(5));
    const eye = cameraInGrid(s.level.size, s.angle);
    const target = findTarget(s, 1, null)!;
    expect(target).not.toBeNull();
    expect(target.x).toBe(2);
    expect(target.y).toBeGreaterThan(0);
    expect(target.y).toBeLessThan(4);
    expect(target.z).toBe(4);
    expect(isVisible(s.grid, target.x, target.y, target.z, eye)).toBe(true);
    // Same center target from every lane, while cannons still aim near their slot at the bottom.
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      expect(findTarget(s, slot, null)).toEqual(target);
    }
    expect(findTarget(s, 1, 0)!.y).toBe(0);
  });

  it('moves outward to the next-best visible cube when the center is carved out', () => {
    const s = createGame(fullBlock(5));
    const first = findTarget(s, 0, null)!;
    // Carve out the entire central column (x=2) so no cube lies on the center plane.
    for (let y = 0; y < 5; y++)
      for (let z = 0; z < 5; z++) s.grid.remove(2, y, z);
    const next = findTarget(s, 0, null)!;
    const eye = cameraInGrid(s.level.size, s.angle);
    expect(next).not.toBeNull();
    expect(next).not.toEqual(first);
    expect(Math.abs(next.x - 2)).toBe(1);
    expect(next.y).toBeGreaterThan(0);
    expect(isVisible(s.grid, next.x, next.y, next.z, eye)).toBe(true);
  });

  it('breaks equal perpendicular distance ties in favour of the cube closer to the camera', () => {
    // Symmetric pair across shapeCenter (2.5, 2.5, 2.5): both have identical distance to camera->center line.
    const s = createGame(
      level(
        [
          { x: 2, y: 1, z: 0, color: 0 }, // far from camera
          { x: 2, y: 3, z: 4, color: 1 }, // near camera
        ],
        { x: 5, y: 5, z: 5 },
      ),
    );
    expect(findTarget(s, 0, null)).toEqual({ x: 2, y: 3, z: 4, color: 1 });
  });

  it('skips reserved cubes', () => {
    const s = createGame(fullBlock(5));
    const first = findTarget(s, 0, null)!;
    s.reserved.add(s.grid.index(first.x, first.y, first.z));
    const second = findTarget(s, 0, null)!;
    expect(second).not.toBeNull();
    expect(second).not.toEqual(first);
  });
});
