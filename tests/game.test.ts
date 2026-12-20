import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  angleAtTick,
  cannonSizes,
  createGame,
  DRAG_PAUSE_TICKS,
  dragShape,
  elapsedMs,
  releaseShape,
  setAiming,
  shapeAngle,
  findTarget,
  LANES,
  laneArc,
  laneTiltDeg,
  slotWorldPosition,
  discard,
  FIRE_PERIOD_TICKS,
  FIRE_SHOTS,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  SLOT_COUNT,
  step,
  tapFront,
  TICK_HZ,
  type Cannon,
  type GameState,
  type SlotCannon,
} from '../src/core/game';
import { cameraInGrid, MAX_TILT, MIN_TILT, shapeCenter, worldToGridOffset } from '../src/core/camera';
import { Rng } from '../src/core/rng';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { isVisible } from '../src/core/visibility';
import { LEVELS } from '../src/levels';

/** Pre-v0.4.50 base fire rate (4.84 shots/s), pinned by tests that assert exact shot timing. */
const LEGACY_FIRE_SHOTS = 121;

function level(voxels: Voxel[], size = { x: 4, y: 4, z: 4 }): Level {
  return { format: 1, id: 1, name: 't', size, voxels, seed: 7 };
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
  it('holds exactly one shot per cube per color, rows full', () => {
    const l = LEVELS[4]!;
    const s = createGame(l);
    for (let c = 0; c < 6; c++) {
      const n = l.voxels.filter((v) => v.color === c).length;
      expect(allShots(s, c)).toBe(n);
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

  it('cannonSizes keeps small totals in 5..40, scales large totals up to 100 in steps of 5, and is deterministic', () => {
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

    const small = cannonSizes(240, new Rng(42));
    expect(sum(small)).toBe(240);
    expect(small).toEqual(cannonSizes(240, new Rng(42)));
    expect(Math.max(...small)).toBeLessThanOrEqual(40);
    expect(small.slice(0, -1).every((s) => s % 5 === 0)).toBe(true);

    const large = cannonSizes(720, new Rng(42));
    expect(sum(large)).toBe(720);
    expect(large).toEqual(cannonSizes(720, new Rng(42)));
    expect(Math.max(...large)).toBeGreaterThan(40);
    expect(Math.max(...large)).toBeLessThanOrEqual(100);
    expect(large.slice(0, -1).every((s) => s % 5 === 0)).toBe(true);
    // Roughly the same cannon count per color as mid-sized levels (~8..16).
    expect(large.length).toBeGreaterThanOrEqual(8);
    expect(large.length).toBeLessThanOrEqual(16);

    // Non-multiple-of-5 total preserves exact sum; remainder folds into the last cannon.
    const odd = cannonSizes(503, new Rng(99));
    expect(sum(odd)).toBe(503);
    expect(odd.slice(0, -1).every((s) => s % 5 === 0)).toBe(true);
  });

  it('pins the cannons of Levels 1..9 (re-pinned in v0.3.6 for L1..50 curve, issue #37)', () => {
    const hashes = LEVELS.slice(0, 9).map((lvl) => {
      const g = createGame(lvl);
      const all = [...g.rows[0], ...g.rows[1], ...g.deck].filter((c): c is Cannon => c !== null);
      const payload = all.map((c) => `${c.color}:${c.shots}`).join(',');
      return `${lvl.id}:${createHash('sha256').update(payload).digest('hex').slice(0, 16)}`;
    });
    expect(hashes).toEqual([
      '1:72c3501c33399581',
      '2:5c02b228a4c854fb',
      '3:fd8460c257657109',
      '4:33e47199f98a7690',
      '5:b49eb48236be95f8',
      '6:75440bb4410709c7',
      '7:eea97620c79ef848',
      '8:47e8b062873781bf',
      '9:216b3816f278e1d7',
    ]);
  });

  it('delays cannons of completely buried colors behind exposed outer-shell cannons', () => {
    // 5x5x5 cube: color 0 outer shell, color 1 completely buried 3x3x3 core, color 2 corner accent.
    const v: Voxel[] = [];
    for (let y = 0; y < 5; y++)
      for (let z = 0; z < 5; z++)
        for (let x = 0; x < 5; x++) {
          const buried = x >= 1 && x <= 3 && z >= 1 && z <= 3 && y <= 3;
          const color: ColorId = buried ? 1 : x === 0 && y === 4 ? 2 : 0;
          v.push({ x, y, z, color });
        }
    const s = createGame(level(v, { x: 5, y: 5, z: 5 }));
    const queue = [...s.rows[0], ...s.rows[1], ...s.deck].filter((c): c is Cannon => c !== null);
    const firstHidden = queue.findIndex((c) => c.color === 1);
    const outerCount = queue.filter((c) => c.color !== 1).length;
    expect(firstHidden).toBeGreaterThanOrEqual(Math.ceil(outerCount * 0.65));
  });

  it('never deals a buried-color cannon into waiting rows until a cube of that color is visible, and refills outer colors if needed', () => {
    // 3x3x3 cube: color 0 outer shell, color 1 single buried cube at (1,1,1).
    const v: Voxel[] = [];
    for (let y = 0; y < 3; y++)
      for (let z = 0; z < 3; z++)
        for (let x = 0; x < 3; x++) {
          const buried = x === 1 && y === 1 && z === 1;
          v.push({ x, y, z, color: buried ? 1 : 0 });
        }
    const s = createGame(level(v, { x: 3, y: 3, z: 3 }));
    const rowItems = () => [...s.rows[0], ...s.rows[1]].filter((c): c is Cannon => c !== null);
    expect(rowItems().some((c) => c.color === 1)).toBe(false);

    // Drain every outer cannon by tapping and discarding: buried color 1 must never enter either row.
    while (s.rows[0].some(Boolean)) {
      const col = s.rows[0].findIndex(Boolean);
      expect(tapFront(s, col)).toBe(true);
      expect(discard(s, 0)).toBe(true);
      expect(rowItems().some((c) => c.color === 1)).toBe(false);
    }
    expect(s.deck.every((c) => c.color === 1)).toBe(true);
    expect(s.deck.length).toBeGreaterThan(0);

    // Stepping triggers refill for outer color 0 even though buried color 1 is still in the deck.
    s.events.length = 0;
    step(s);
    expect(s.events.some((e) => e.type === 'refill')).toBe(true);
    expect(rowItems().some((c) => c.color === 0)).toBe(true);
    expect(rowItems().some((c) => c.color === 1)).toBe(false);

    // Open a line of sight to (1,1,1) via a projectile hit -> buried color 1 enters the empty waiting cell.
    s.grid.remove(1, 2, 1);
    s.grid.remove(1, 2, 2);
    s.remaining[0]! -= 2;
    s.rows[1][3] = null;
    s.deckDeferred = true;
    s.projectiles.push({
      kind: 'shot',
      id: s.nextId++,
      slot: 0,
      color: 0,
      target: { x: 1, y: 1, z: 2, color: 0 },
      firedTick: s.tick,
      hitTick: s.tick + 1,
    });
    step(s);
    expect(rowItems().some((c) => c.color === 1)).toBe(true);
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

  it('fires 4.84 shots/s after landing, hits after 0.3 s, counts down and frees the slot at 0', () => {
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
      PLACE_TICKS + Math.ceil(FIRE_PERIOD_TICKS / FIRE_SHOTS),
      PLACE_TICKS + Math.ceil((2 * FIRE_PERIOD_TICKS) / FIRE_SHOTS),
    ]);
    expect(hitTicks).toEqual(shotTicks.slice(0, 3).map((t) => t + PROJECTILE_TICKS));
    expect(s.remaining[2]).toBe(0);
    // Exactly one shot per cube: the cannon empties with the color and frees the slot.
    expect(startShots).toBe(3);
    expect(s.slots[0]).toBeNull();
  });

  it('removes a cannon with leftover shots once its color is finished', () => {
    const s = createGame(bars(), {
      presetDeck: [
        { color: 2, shots: 5 },
        { color: 0, shots: 3 },
        { color: 1, shots: 3 },
      ],
    });
    tapFront(s, columnWith(s, 2));
    expect(cannonAt(s, 0).shots).toBe(5);
    for (let t = 0; t < 120; t++) step(s);
    expect(s.remaining[2]).toBe(0);
    expect(s.slots[0]).toBeNull();
    expect([...s.deck, ...s.rows[0], ...s.rows[1]].some((c) => c?.kind === 'cannon' && c.color === 2)).toBe(false);
  });

  it('fires exactly 121 shots per 1500 ticks (4.84 shots/s) without drift', () => {
    const v: Voxel[] = [];
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) for (let z = 0; z < 8; z++) v.push({ x, y, z, color: 0 });
    const s = createGame(level(v, { x: 8, y: 8, z: 8 }), { fireShots: LEGACY_FIRE_SHOTS });
    s.slots = [{ kind: 'cannon', id: 999, color: 0, shots: 300, active: true, landingTicks: 0, cooldown: 0 }, null, null, null];
    const window1: number[] = [];
    const window2: number[] = [];
    for (let t = 0; t < FIRE_PERIOD_TICKS * 2; t++) {
      step(s);
      for (const e of s.events) {
        if (e.type === 'shot') (t < FIRE_PERIOD_TICKS ? window1 : window2).push(s.tick);
      }
      s.events.length = 0;
    }
    expect(window1).toHaveLength(LEGACY_FIRE_SHOTS);
    expect(window2).toHaveLength(LEGACY_FIRE_SHOTS);
    expect(window1.slice(0, 10)).toEqual([1, 14, 26, 39, 51, 63, 76, 88, 101, 113]);
    expect(window2).toEqual(window1.map((t) => t + FIRE_PERIOD_TICKS));
  });

  it('fires ~290.4 shots over a simulated minute (4.84 shots/s, +10 % over 264/min)', () => {
    const v: Voxel[] = [];
    for (let x = 0; x < 12; x++) for (let y = 0; y < 12; y++) for (let z = 0; z < 12; z++) v.push({ x, y, z, color: 0 });
    const s = createGame(level(v, { x: 12, y: 12, z: 12 }), { fireShots: LEGACY_FIRE_SHOTS });
    s.slots = [{ kind: 'cannon', id: 999, color: 0, shots: 1600, active: true, landingTicks: 0, cooldown: 0 }, null, null, null];
    const minuteTicks = 60 * TICK_HZ;
    const perMinute: number[] = [];
    for (let m = 0; m < 5; m++) {
      let shots = 0;
      for (let t = 0; t < minuteTicks; t++) {
        step(s);
        for (const e of s.events) if (e.type === 'shot') shots++;
        s.events.length = 0;
      }
      perMinute.push(shots);
    }
    // Single simulated minute: 291 shots from cooldown=0 (290 or 291 in steady state, vs 264 previously).
    expect(perMinute[0]).toBe(291);
    expect(perMinute).toEqual([291, 290, 291, 290, 290]);
    const avgPerMinute = perMinute.reduce((a, b) => a + b, 0) / perMinute.length;
    expect(avgPerMinute).toBeCloseTo(290.4, 10);
  });

  it('never targets the same cube twice', () => {
    const s = createGame(LEVELS[8]!);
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
    // Buried-color cannons are delayed behind exposed colors; place one at the front to test hold-fire.
    s.rows[0][0] = { kind: 'cannon', id: 9001, color: 1, shots: 5 };
    tapFront(s, 0);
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

describe('turning and tilting the shape with a finger', () => {
  const steps = (s: GameState, n: number) => {
    for (let i = 0; i < n; i++) step(s);
  };
  const cube = () =>
    createGame(
      level(
        [
          { x: 0, y: 0, z: 0, color: 0 },
          { x: 1, y: 0, z: 0, color: 0 },
        ],
        { x: 4, y: 4, z: 4 },
      ),
    );

  it('rotates and tilts freely in 2D while held and pauses the automatic spin', () => {
    const s = cube();
    steps(s, 10);
    const grabbed = s.angle;
    dragShape(s, 0.4, 0.2);
    dragShape(s, 0.6, 0.15);
    expect(s.angle).toBeCloseTo(grabbed + 1);
    expect(s.tilt).toBeCloseTo(0.35);
    expect(shapeAngle(s, 0.5)).toBeCloseTo(grabbed + 1);
    steps(s, 60);
    expect(s.angle).toBeCloseTo(grabbed + 1);
    expect(s.tilt).toBeCloseTo(0.35);
    expect(s.spinTick).toBe(10);
  });

  it('clamps tilt to [MIN_TILT, MAX_TILT] (0°..70° effective elevation)', () => {
    const s = cube();
    dragShape(s, 0, 5);
    expect(s.tilt).toBe(MAX_TILT);
    dragShape(s, 0, -10);
    expect(s.tilt).toBe(MIN_TILT);
  });

  it('pauses for 2 s (DRAG_PAUSE_TICKS) after release, then resumes carousel spin from there while tilt persists', () => {
    const s = cube();
    steps(s, 10);
    const grabbed = s.angle;
    dragShape(s, 1.2, 0.4);
    steps(s, 20);
    releaseShape(s);
    expect(s.dragging).toBe(false);
    expect(s.dragPauseTicks).toBe(DRAG_PAUSE_TICKS);

    // Throughout the 2 s pause, angle and tilt stay completely fixed (no snap-back, no spin).
    steps(s, DRAG_PAUSE_TICKS - 1);
    expect(s.dragPauseTicks).toBe(1);
    expect(s.spinTick).toBe(10);
    expect(s.angle).toBeCloseTo(grabbed + 1.2);
    expect(shapeAngle(s, 0.5)).toBeCloseTo(grabbed + 1.2);
    expect(s.tilt).toBeCloseTo(0.4);

    // Tick 120 finishes the pause; tick 121 advances spinTick from 10 to 11.
    step(s);
    expect(s.dragPauseTicks).toBe(0);
    expect(s.spinTick).toBe(10);
    expect(s.angle).toBeCloseTo(grabbed + 1.2);

    steps(s, 30);
    expect(s.spinTick).toBe(40);
    expect(s.angle).toBeCloseTo(angleAtTick(40) + 1.2);
    // Tilt stays at player-set value indefinitely.
    expect(s.tilt).toBeCloseTo(0.4);
  });

  it('re-grabbing during the 2 s pause cancels the countdown and restarts a fresh 2 s pause on release', () => {
    const s = cube();
    dragShape(s, 0.5, 0.2);
    releaseShape(s);
    steps(s, 60);
    expect(s.dragPauseTicks).toBe(DRAG_PAUSE_TICKS - 60);
    dragShape(s, 0.3, -0.1);
    expect(s.dragPauseTicks).toBe(0);
    expect(s.tilt).toBeCloseTo(0.1);
    releaseShape(s);
    expect(s.dragPauseTicks).toBe(DRAG_PAUSE_TICKS);
  });

  it('aiming pauses the post-drag countdown until aiming ends', () => {
    const s = cube();
    dragShape(s, 0.5, 0.1);
    releaseShape(s);
    steps(s, 20);
    const left = s.dragPauseTicks;
    setAiming(s, true);
    steps(s, 30);
    expect(s.dragPauseTicks).toBe(left);
    setAiming(s, false);
    steps(s, 10);
    expect(s.dragPauseTicks).toBe(left - 10);
  });

  it('cannons aim at what the player sees: horizontal turn swaps target and steep tilt exposes flat top center', () => {
    // Two cubes at opposite corners: the front lane targets the one facing the camera.
    const s = createGame(
      level(
        [
          { x: 0, y: 0, z: 0, color: 0 },
          { x: 3, y: 0, z: 3, color: 0 },
        ],
        { x: 4, y: 4, z: 4 },
      ),
    );
    const before = findTarget(s, 1, 0)!;
    dragShape(s, Math.PI, 0);
    const after = findTarget(s, 1, 0)!;
    expect(after).not.toEqual(before);
    releaseShape(s);
    steps(s, DRAG_PAUSE_TICKS);
    // Still at the dragged angle after the 2 s pause: still targets `after`.
    expect(findTarget(s, 1, 0)).toEqual(after);

    // 5x5x5 solid cube with color 1 only at the center of the flat top face (2, 4, 2).
    const v: Voxel[] = [];
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++)
        for (let z = 0; z < 5; z++) {
          v.push({ x, y, z, color: (x === 2 && y === 4 && z === 2 ? 1 : 0) as ColorId });
        }
    const top = createGame(level(v, { x: 5, y: 5, z: 5 }));
    expect(findTarget(top, 1, 1)).toBeNull();
    dragShape(top, 0, MAX_TILT);
    expect(findTarget(top, 1, 1)).toEqual({ x: 2, y: 4, z: 2, color: 1 });
  });

  it('is deterministic for identical tick-by-tick drag and release inputs', () => {
    const run = () => {
      const s = createGame(LEVELS[0]!);
      steps(s, 15);
      dragShape(s, 0.35, 0.25);
      steps(s, 10);
      dragShape(s, -0.1, 0.2);
      releaseShape(s);
      steps(s, DRAG_PAUSE_TICKS + 40);
      return { angle: s.angle, tilt: s.tilt, spinTick: s.spinTick, dragPauseTicks: s.dragPauseTicks, target: findTarget(s, 1, 0) };
    };
    expect(run()).toEqual(run());
  });
});

describe('cannon targeting', () => {
  it('pruned cannon targeting matches a full-scan reference across levels, lanes, rotations, and tilts', () => {
    function referenceTarget(s: GameState, slot: number, color: ColorId): Voxel | null {
      const { grid, level } = s;
      const eye = cameraInGrid(level.size, s.angle, s.tilt);
      const center = shapeCenter(level.size);
      const off = worldToGridOffset(slotWorldPosition(level, slot), s.angle, s.tilt);
      const from = { x: center.x + off.x, y: center.y + off.y, z: center.z + off.z };
      const distSq = (ax: number, ay: number, az: number, b: { x: number; y: number; z: number }) =>
        (ax - b.x) ** 2 + (ay - b.y) ** 2 + (az - b.z) ** 2;
      const all: { v: Voxel; d: number; idx: number }[] = [];
      for (const v of grid.voxels()) {
        if (v.color !== color) continue;
        const idx = grid.index(v.x, v.y, v.z);
        if (s.reserved.has(idx)) continue;
        if (!isVisible(grid, v.x, v.y, v.z, eye)) continue;
        all.push({ v, d: distSq(v.x + 0.5, v.y + 0.5, v.z + 0.5, from), idx });
      }
      all.sort((a, b) => a.d - b.d || a.idx - b.idx);
      return all[0]?.v ?? null;
    }

    for (const lvl of [LEVELS[0]!, LEVELS[4]!, LEVELS[9]!, LEVELS[14]!]) {
      const s = createGame(lvl);
      for (const tilt of [MIN_TILT, 0, 0.35, MAX_TILT]) {
        s.tilt = tilt;
        for (const angle of [0, 1.1, 3.7]) {
          s.angle = angle;
          const r = findTarget(s, 0, 0);
          expect(r).toEqual(referenceTarget(s, 0, 0));
          if (r) s.reserved.add(s.grid.index(r.x, r.y, r.z));
          expect(findTarget(s, 0, 0)).toEqual(referenceTarget(s, 0, 0));
          for (let slot = 0; slot < SLOT_COUNT; slot++) {
            const c = ((slot + Math.round(angle)) % 6) as ColorId;
            expect(findTarget(s, slot, c)).toEqual(referenceTarget(s, slot, c));
          }
        }
      }
    }
  });
});

describe('createGame seed override', () => {
  it('uses level.seed by default and produces identical deck + rocketCells for the same explicit seed', () => {
    const lvl = LEVELS[5]!; // Level 6 has >= 250 cubes so rocketCells is non-empty
    const def = createGame(lvl);
    const sameAsLevel = createGame(lvl, { seed: lvl.seed });
    expect(sameAsLevel.rows).toEqual(def.rows);
    expect(sameAsLevel.deck).toEqual(def.deck);
    expect([...sameAsLevel.rocketCells]).toEqual([...def.rocketCells]);

    const matchA = createGame(lvl, { seed: 0xdeadbeef });
    const matchB = createGame(lvl, { seed: 0xdeadbeef });
    expect(matchA.rows).toEqual(matchB.rows);
    expect(matchA.deck).toEqual(matchB.deck);
    expect([...matchA.rocketCells]).toEqual([...matchB.rocketCells]);
    expect(matchA.rocketCells.size).toBeGreaterThan(0);

    const other = createGame(lvl, { seed: 0x12345678 });
    expect(other.deck).not.toEqual(matchA.deck);
    expect([...other.rocketCells]).not.toEqual([...matchA.rocketCells]);
  });

  it('rejects non-uint32 seeds', () => {
    const lvl = LEVELS[0]!;
    expect(() => createGame(lvl, { seed: -1 })).toThrow(RangeError);
    expect(() => createGame(lvl, { seed: 0x1_0000_0000 })).toThrow(RangeError);
    expect(() => createGame(lvl, { seed: 1.5 })).toThrow(RangeError);
    expect(() => createGame(lvl, { seed: Number.NaN })).toThrow(RangeError);
  });
});

describe('elapsedMs', () => {
  it('derives elapsed simulation milliseconds from tick and TICK_HZ', () => {
    expect(elapsedMs({ tick: 0 })).toBe(0);
    expect(elapsedMs({ tick: TICK_HZ })).toBe(1000);
    expect(elapsedMs({ tick: TICK_HZ * 18 + Math.round(TICK_HZ / 2) })).toBe(18500);
  });
});
