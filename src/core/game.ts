import { cameraInGrid, shapeCenter, worldToGridOffset } from './camera';
import { VoxelGrid } from './grid';
import { Rng } from './rng';
import type { ColorId, Level, Vec3, Voxel } from './types';
import { isVisible } from './visibility';

export const TICK_HZ = 60;
/**
 * Lanes from left to right. Each lane is a slot plus its two waiting rows.
 * x: sideways offset of the cannon in multiples of the largest shape axis.
 * yaw: rotation of the cannon position around the shape's vertical axis in radians
 * (positive = swung to the right), so outer lanes can fire at the flanks.
 */
export interface Lane {
  x: number;
  yaw: number;
}
/** Two central lanes face the shape; the outer two are swung to the flanks (yaw in rad around Y). */
export const LANES: readonly Lane[] = [
  { x: 0, yaw: -0.75 },
  { x: -0.2, yaw: 0 },
  { x: 0.2, yaw: 0 },
  { x: 0, yaw: 0.75 },
];
export const SLOT_COUNT = LANES.length;
export const FIRE_INTERVAL_TICKS = TICK_HZ / 4; // 4 shots per second
export const PROJECTILE_TICKS = Math.round(TICK_HZ * 0.3);
export const START_STARS = 3;
/** Full turn of the shape in ticks. */
export const ROTATION_TICKS = 24 * TICK_HZ;

/** Shape rotation in radians at a (possibly fractional) tick. */
export function angleAtTick(tick: number): number {
  return ((tick % ROTATION_TICKS) / ROTATION_TICKS) * Math.PI * 2;
}

export interface Cannon {
  id: number;
  color: ColorId;
  /** Shots left to fire. */
  shots: number;
}

export interface SlotCannon extends Cannon {
  active: boolean;
  /** Ticks until the next shot may leave. */
  cooldown: number;
}

export interface Projectile {
  id: number;
  slot: number;
  color: ColorId;
  target: Voxel;
  firedTick: number;
  hitTick: number;
}

export type GameEvent =
  | { type: 'place'; column: number; cannon: Cannon }
  | { type: 'activate'; slot: number }
  | { type: 'shot'; projectile: Projectile }
  | { type: 'hit'; voxel: Voxel }
  | { type: 'empty'; slot: number }
  | { type: 'discard'; slot: number }
  | { type: 'blocked' }
  | { type: 'refill'; cannons: Cannon[] }
  | { type: 'win' };

export interface GameState {
  readonly level: Level;
  tick: number;
  /** Shape rotation around Y in radians (logic angle at the current tick). */
  angle: number;
  /** Rotation clock in ticks; drives the automatic spin. Paused while the player holds the shape. */
  spinTick: number;
  /** Extra rotation from the player's finger in radians; eases back to 0 after release. */
  dragAngle: number;
  dragging: boolean;
  grid: VoxelGrid;
  /** Cubes left per color (index = ColorId). */
  remaining: number[];
  slots: (SlotCannon | null)[];
  /** rows[0] = front (tappable), rows[1] = back, per column. */
  rows: [(Cannon | null)[], (Cannon | null)[]];
  deck: Cannon[];
  projectiles: Projectile[];
  /** Grid indices targeted by projectiles in flight. */
  reserved: Set<number>;
  stars: number;
  status: 'playing' | 'won';
  /** Events of the last step/input; consumer clears them. */
  events: GameEvent[];
  nextId: number;
  rng: Rng;
}

/** Shots in the deck for a color: cube count plus buffer, rounded up. */
export function deckShots(cubes: number, bufferPct: number): number {
  // Round away float noise first: 100 * 1.1 = 110.00000000000001 must stay 110.
  return cubes > 0 ? Math.ceil(Math.round(cubes * (1 + bufferPct) * 1e6) / 1e6) : 0;
}

/** Cannon shot sizes: multiples of 5, larger for colors with many cubes. */
function cannonSizes(total: number, rng: Rng): number[] {
  const maxUnits = Math.min(8, Math.max(2, Math.round(total / 6 / 5)));
  const sizes: number[] = [];
  let left = total;
  while (left > 0) {
    let s = 5 * rng.int(1, maxUnits);
    if (s >= left || left - s < 5) s = left;
    sizes.push(s);
    left -= s;
  }
  return sizes;
}

function makeCannons(state: GameState, shotsPerColor: number[]): Cannon[] {
  const cannons: Cannon[] = [];
  shotsPerColor.forEach((total, color) => {
    if (total <= 0) return;
    for (const shots of cannonSizes(total, state.rng)) {
      cannons.push({ id: state.nextId++, color: color as ColorId, shots });
    }
  });
  return state.rng.shuffle(cannons);
}

export function createGame(level: Level): GameState {
  const grid = VoxelGrid.fromLevel(level);
  const remaining = [0, 0, 0, 0, 0, 0];
  for (const v of level.voxels) remaining[v.color]!++;
  const state: GameState = {
    level,
    tick: 0,
    angle: 0,
    spinTick: 0,
    dragAngle: 0,
    dragging: false,
    grid,
    remaining,
    slots: Array<SlotCannon | null>(SLOT_COUNT).fill(null),
    rows: [Array<Cannon | null>(SLOT_COUNT).fill(null), Array<Cannon | null>(SLOT_COUNT).fill(null)],
    deck: [],
    projectiles: [],
    reserved: new Set(),
    stars: START_STARS,
    status: 'playing',
    events: [],
    nextId: 1,
    rng: new Rng(level.seed),
  };
  state.deck = makeCannons(state, remaining.map((n) => deckShots(n, level.bufferPct)));
  fillRows(state);
  return state;
}

/**
 * World position of a lane's cannon relative to the shape centre: below the shape,
 * towards the camera, swung around the vertical axis by the lane's yaw.
 */
export function slotWorldPosition(level: Level, slot: number): Vec3 {
  const lane = LANES[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  const m = Math.max(level.size.x, level.size.y, level.size.z);
  return rotateY({ x: lane.x * m, y: -m * 0.9, z: m * 0.8 }, lane.yaw);
}

/**
 * Horizontal distance factor for projectile starts of swung lanes. The screen point sits close to
 * the camera; swung at full distance it would leave the view, so it is pulled towards the shape.
 */
export const SIDE_ORIGIN_PULL = 0.55;

/** Projectile start for a lane: a point in front of the central view, swung by the lane's yaw like slotWorldPosition. */
export function laneOrigin(p: Vec3, slot: number): Vec3 {
  const lane = LANES[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  const yaw = lane.yaw;
  if (yaw === 0) return p;
  const r = rotateY(p, yaw);
  return { x: r.x * SIDE_ORIGIN_PULL, y: p.y, z: r.z * SIDE_ORIGIN_PULL };
}

/**
 * UI tilt of a lane's column in degrees (CSS rotate, clockwise positive), derived from its yaw.
 * A lane swung left (yaw < 0) sits left of the shape, so its barrel turns clockwise towards it.
 */
export const LANE_TILT_DEG_PER_RAD = 16;
export function laneTiltDeg(slot: number): number {
  const lane = LANES[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  return lane.yaw === 0 ? 0 : -lane.yaw * LANE_TILT_DEG_PER_RAD;
}

/**
 * UI pose of a lane's column for the half-circle look: swung lanes stand forward (lifted towards
 * the shape), central lanes stand back (lower, slightly smaller). Scales with |yaw| / max |yaw|.
 */
export const LANE_ARC_LIFT_PX = 26;
export const LANE_ARC_BACK_SCALE = 0.92;
export function laneArc(slot: number): { liftPx: number; scale: number } {
  const lane = LANES[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  const maxYaw = Math.max(...LANES.map((l) => Math.abs(l.yaw)));
  const t = maxYaw > 0 ? Math.abs(lane.yaw) / maxYaw : 0;
  return { liftPx: LANE_ARC_LIFT_PX * t, scale: LANE_ARC_BACK_SCALE + (1 - LANE_ARC_BACK_SCALE) * t };
}

/** Rotate a point around the vertical axis through the shape centre (same sense as lane yaw). */
export function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: c * v.x + s * v.z, y: v.y, z: -s * v.x + c * v.z };
}

/** Fill gaps from the deck: front row left to right first, then the back row. */
function fillRows(state: GameState): void {
  for (const row of state.rows) {
    for (let c = 0; c < SLOT_COUNT; c++) row[c] ??= state.deck.shift() ?? null;
  }
}

function advanceColumn(state: GameState, column: number): void {
  state.rows[0][column] = state.rows[1][column] ?? null;
  state.rows[1][column] = state.deck.shift() ?? null;
  // Front empty but back filled can only happen if the back was empty before: pull again.
  if (!state.rows[0][column] && state.rows[1][column]) advanceColumn(state, column);
}

/** Tap on the front waiting row. */
export function tapFront(state: GameState, column: number): boolean {
  const cannon = state.rows[0][column];
  if (state.status !== 'playing' || !cannon || state.slots[column]) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  state.slots[column] = { ...cannon, active: false, cooldown: 0 };
  advanceColumn(state, column);
  state.events.push({ type: 'place', column, cannon });
  return true;
}

/** Tap on a slot: activates a placed cannon. */
export function tapSlot(state: GameState, slot: number): boolean {
  const cannon = state.slots[slot];
  if (state.status !== 'playing' || !cannon || cannon.active) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  cannon.active = true;
  cannon.cooldown = 0;
  state.events.push({ type: 'activate', slot });
  return true;
}

/** Throw away the cannon on a slot. Costs one star (not below 0). */
export function discard(state: GameState, slot: number): boolean {
  if (state.status !== 'playing' || !state.slots[slot]) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  state.slots[slot] = null;
  state.stars = Math.max(0, state.stars - 1);
  state.events.push({ type: 'discard', slot });
  return true;
}

/**
 * Nearest visible, unreserved cube of `color` as seen from the slot, or null.
 * Distance is measured in grid space at the current rotation.
 */
export function findTarget(state: GameState, slot: number, color: ColorId): Voxel | null {
  const { grid, level } = state;
  const eye = cameraInGrid(level.size, state.angle);
  const c = shapeCenter(level.size);
  const off = worldToGridOffset(slotWorldPosition(level, slot), state.angle);
  const from = { x: c.x + off.x, y: c.y + off.y, z: c.z + off.z };
  const candidates: { x: number; y: number; z: number; d: number }[] = [];
  const { size } = grid;
  for (let y = 0; y < size.y; y++)
    for (let z = 0; z < size.z; z++)
      for (let x = 0; x < size.x; x++) {
        if (grid.color(x, y, z) !== color || state.reserved.has(grid.index(x, y, z))) continue;
        if (!grid.isSurface(x, y, z)) continue;
        const dx = x + 0.5 - from.x;
        const dy = y + 0.5 - from.y;
        const dz = z + 0.5 - from.z;
        candidates.push({ x, y, z, d: dx * dx + dy * dy + dz * dz });
      }
  // Stable tie-break on index order keeps the result deterministic.
  candidates.sort((a, b) => a.d - b.d);
  for (const k of candidates) {
    if (isVisible(grid, k.x, k.y, k.z, eye)) return { x: k.x, y: k.y, z: k.z, color };
  }
  return null;
}

/** Shots still available for a color outside the deck: slots, waiting rows, projectiles in flight. */
function shotsInPlay(state: GameState, color: ColorId): number {
  let n = 0;
  for (const s of state.slots) if (s?.color === color) n += s.shots;
  for (const row of state.rows) for (const r of row) if (r?.color === color) n += r.shots;
  for (const p of state.projectiles) if (p.color === color) n++;
  return n;
}

/** Deck empty but cubes left: add cannons for exactly the cubes not covered by shots in play. */
function refillIfNeeded(state: GameState): void {
  if (state.deck.length > 0) return;
  const need = state.remaining.map((n, color) => Math.max(0, n - shotsInPlay(state, color as ColorId)));
  if (need.every((n) => n === 0)) return;
  const cannons = makeCannons(state, need);
  state.deck.push(...cannons);
  state.events.push({ type: 'refill', cannons });
  fillRows(state);
}

/** Cannons of a color without cubes left are useless: remove them everywhere. */
function dropFinishedColor(state: GameState, color: ColorId): void {
  state.slots.forEach((s, i) => {
    if (s?.color === color) {
      state.slots[i] = null;
      state.events.push({ type: 'empty', slot: i });
    }
  });
  state.deck = state.deck.filter((c) => c.color !== color);
  for (let c = 0; c < SLOT_COUNT; c++) {
    if (state.rows[1][c]?.color === color) state.rows[1][c] = state.deck.shift() ?? null;
    while (state.rows[0][c]?.color === color) advanceColumn(state, c);
  }
}

/** Shape angle for rendering, `alpha` = fraction of the next tick (0..1). */
export function shapeAngle(state: GameState, alpha: number): number {
  return angleAtTick(state.spinTick + (state.dragging ? 0 : alpha)) + state.dragAngle;
}

/** Per tick after release the finger offset shrinks by this factor: about 0.5 s back to the start position. */
export const DRAG_RETURN_FACTOR = 0.86;
const DRAG_SNAP_RAD = 1e-3;

/** Finger on the shape: the automatic spin pauses, `deltaRad` turns the shape around Y. */
export function dragShape(state: GameState, deltaRad: number): void {
  if (state.status !== 'playing') return;
  state.dragging = true;
  state.dragAngle += deltaRad;
  state.angle = shapeAngle(state, 0);
}

/** Finger lifted: the shape eases back the short way to where it was grabbed, then spins on. */
export function releaseShape(state: GameState): void {
  if (!state.dragging) return;
  state.dragging = false;
  const a = state.dragAngle % (Math.PI * 2);
  state.dragAngle = a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a;
  state.angle = shapeAngle(state, 0);
}

/** Advance the simulation by one tick. Input functions may be called between steps. */
export function step(state: GameState): void {
  if (state.status !== 'playing') return;
  state.tick++;
  if (!state.dragging) {
    state.spinTick++;
    state.dragAngle = Math.abs(state.dragAngle) < DRAG_SNAP_RAD ? 0 : state.dragAngle * DRAG_RETURN_FACTOR;
  }
  state.angle = shapeAngle(state, 0);

  // 1. Land projectiles. A hit always destroys its reserved target.
  const landed = state.projectiles.filter((p) => p.hitTick <= state.tick);
  if (landed.length) {
    state.projectiles = state.projectiles.filter((p) => p.hitTick > state.tick);
    for (const p of landed) {
      const { x, y, z, color } = p.target;
      state.grid.remove(x, y, z);
      state.reserved.delete(state.grid.index(x, y, z));
      state.remaining[color]!--;
      state.events.push({ type: 'hit', voxel: p.target });
      if (state.remaining[color] === 0) dropFinishedColor(state, color);
    }
  }

  // 2. Active cannons fire.
  for (let i = 0; i < SLOT_COUNT; i++) {
    const cannon = state.slots[i];
    if (!cannon?.active) continue;
    if (cannon.cooldown > 0) {
      cannon.cooldown--;
      continue;
    }
    const target = findTarget(state, i, cannon.color);
    if (!target) continue; // nothing visible: hold fire
    const projectile: Projectile = {
      id: state.nextId++,
      slot: i,
      color: cannon.color,
      target,
      firedTick: state.tick,
      hitTick: state.tick + PROJECTILE_TICKS,
    };
    state.projectiles.push(projectile);
    state.reserved.add(state.grid.index(target.x, target.y, target.z));
    state.events.push({ type: 'shot', projectile });
    cannon.shots--;
    cannon.cooldown = FIRE_INTERVAL_TICKS - 1;
    if (cannon.shots === 0) {
      state.slots[i] = null;
      state.events.push({ type: 'empty', slot: i });
    }
  }

  refillIfNeeded(state);

  if (state.grid.count === 0) {
    state.status = 'won';
    state.events.push({ type: 'win' });
  }
}
