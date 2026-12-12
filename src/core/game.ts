import { cameraInGrid, shapeCenter, worldToGridOffset } from './camera';
import { VoxelGrid } from './grid';
import { emptyInventory, type Inventory } from './items';
import { Rng } from './rng';
import type { ColorId, Level, Vec3, Voxel } from './types';
import { isVisible, visibleColorMask } from './visibility';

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
/** Fire rate: 4.4 shots/s = 11 shots per 150 ticks (at 60 Hz), exact integer ratio. */
export const FIRE_SHOTS = 11;
export const FIRE_PERIOD_TICKS = (TICK_HZ * 5) / 2; // 150 ticks (2.5 s)
/** Landing time of a placed cannon in ticks (0.35 s), matching the flight animation. */
export const PLACE_TICKS = Math.round(TICK_HZ * 0.35);
export const PROJECTILE_TICKS = Math.round(TICK_HZ * 0.3);
export const START_STARS = 3;
/** Flight time of a rocket in ticks (0.6 s). */
export const ROCKET_TICKS = Math.round(TICK_HZ * 0.6);
/** A rocket removes every cube whose centre lies within this distance (in cubes) of its target. */
export const EXPLOSION_RADIUS = 2;
/** About one rocket cube per this many cubes, at least one per shape. */
export const CUBES_PER_ROCKET = 80;
/** Full turn of the shape in ticks. */
export const ROTATION_TICKS = 24 * TICK_HZ;

/** Shape rotation in radians at a (possibly fractional) tick. */
export function angleAtTick(tick: number): number {
  return ((tick % ROTATION_TICKS) / ROTATION_TICKS) * Math.PI * 2;
}

export interface Cannon {
  kind: 'cannon';
  id: number;
  color: ColorId;
  /** Shots left to fire. */
  shots: number;
}

/** Found in a rocket cube; waits in a lane and explodes on its target when launched. */
export interface Rocket {
  kind: 'rocket';
  id: number;
}

/** What the waiting rows hold. */
export type QueueItem = Cannon | Rocket;

export function isRocket(item: QueueItem | SlotItem | null | undefined): item is Rocket {
  return item?.kind === 'rocket';
}

/** Color of a waiting cannon; undefined for rockets and empty cells. */
function colorOf(item: QueueItem | null | undefined): ColorId | undefined {
  return item?.kind === 'cannon' ? item.color : undefined;
}

export interface SlotCannon extends Cannon {
  active: boolean;
  /** Ticks left until the cannon finishes landing and activates automatically. */
  landingTicks: number;
  /** Fractional-tick cooldown accumulator in units of 1/FIRE_SHOTS ticks; fires when <= 0. */
  cooldown: number;
}

/** What a slot holds: a placed cannon or a rocket waiting for its launch tap. */
export type SlotItem = SlotCannon | Rocket;

/** The slot's cannon, or null for an empty slot or a rocket. */
function slotCannon(state: GameState, slot: number): SlotCannon | null {
  const s = state.slots[slot];
  return s?.kind === 'cannon' ? s : null;
}

/** Index of the leftmost free slot, or -1 if all slots are occupied. */
export function firstFreeSlot(state: GameState): number {
  return state.slots.indexOf(null);
}

export interface Projectile {
  /** 'shot' from a slot cannon, 'rocket' launched from the slot of lane `slot`. */
  kind: 'shot' | 'rocket';
  id: number;
  slot: number;
  /** Shot: cannon color. Rocket: color of the target cube at launch. */
  color: ColorId;
  target: Voxel;
  firedTick: number;
  hitTick: number;
}

export type GameEvent =
  | { type: 'place'; column: number; slot: number; cannon: Cannon }
  | { type: 'activate'; slot: number }
  | { type: 'shot'; projectile: Projectile }
  | { type: 'hit'; voxel: Voxel }
  | { type: 'empty'; slot: number }
  | { type: 'discard'; slot: number }
  | { type: 'blocked' }
  | { type: 'refill'; cannons: Cannon[] }
  | { type: 'rocketFound'; voxel: Voxel; column: number; rocket: Rocket }
  | { type: 'rocketPlace'; column: number; slot: number; rocket: Rocket }
  | { type: 'rocketLaunch'; slot: number; projectile: Projectile }
  | { type: 'explosion'; center: Voxel; removed: Voxel[] }
  /** A shot whose target an explosion already destroyed lands without effect. */
  | { type: 'fizzle'; projectile: Projectile }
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
  slots: (SlotItem | null)[];
  /** rows[0] = front (tappable), rows[1] = back, per column. */
  rows: [(QueueItem | null)[], (QueueItem | null)[]];
  deck: Cannon[];
  /** True when a draw found only hidden-color cannons in `deck` and left a waiting cell empty. */
  deckDeferred: boolean;
  /** Per column: rockets waiting behind a full back row; they enter before the deck. */
  pendingRockets: Rocket[][];
  /** Grid indices of cubes that release a rocket when destroyed. */
  rocketCells: Set<number>;
  /** Items held in the item bar (count per item). */
  inventory: Inventory;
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

const SHOT_STEP = 5;
/** Per-color shot totals up to this threshold keep the original 5..40 range (preserves Levels 1..10). */
const SMALL_COLOR_SHOTS = 300;
const SMALL_MAX_UNITS = 8; // 40 shots
const LARGE_MAX_UNITS = 20; // 100 shots

/**
 * Splits a color's total shots into cannon sizes in 5-shot steps, deterministic via `rng`.
 * Small totals (<= 300, covering Levels 1..10) stay in 5..40; larger totals scale up to 100
 * so big shapes keep roughly the same number of cannons per color as mid-sized levels.
 */
export function cannonSizes(total: number, rng: Rng): number[] {
  const small = total <= SMALL_COLOR_SHOTS;
  const maxUnits = small
    ? Math.min(SMALL_MAX_UNITS, Math.max(2, Math.round(total / 6 / SHOT_STEP)))
    : Math.min(LARGE_MAX_UNITS, Math.max(SMALL_MAX_UNITS, Math.round((total - 60) / (6 * SHOT_STEP))));
  const minUnits = small ? 1 : Math.min(5, Math.max(1, Math.floor((maxUnits - 6) / 2)));
  const sizes: number[] = [];
  let left = total;
  while (left > 0) {
    let s = SHOT_STEP * rng.int(minUnits, maxUnits);
    if (s >= left || left - s < SHOT_STEP) s = left;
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
      cannons.push({ kind: 'cannon', id: state.nextId++, color: color as ColorId, shots });
    }
  });
  return state.rng.shuffle(cannons);
}

/** Bitmask of colors with at least one cube exposed to top or side air (y=0 bottom is not air). */
export function exposedColorMask(grid: VoxelGrid): number {
  const { x: sx, y: sy, z: sz } = grid.size;
  let mask = 0;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const color = grid.color(x, y, z);
        if (color === undefined || (mask & (1 << color)) !== 0) continue;
        if (grid.isExposed(x, y, z)) mask |= 1 << color;
      }
    }
  }
  return mask;
}

/** Share of exposed-color cannons dealt before initially hidden colors enter the queue. */
const HIDDEN_COLOR_LEAD = 0.65;

/** Bitmask of colors present in `deck`. */
function deckColorMask(deck: readonly Cannon[]): number {
  let mask = 0;
  for (const c of deck) mask |= 1 << c.color;
  return mask;
}

/**
 * Delays cannons of colors completely hidden inside the shape until enough visible-color cannons
 * have been dealt to expose them, preventing lanes from clogging before the core is reachable.
 * Leaves decks untouched when every color in the deck is already visible.
 */
function orderDeckBySurface(grid: VoxelGrid, deck: Cannon[]): Cannon[] {
  const visible = visibleColorMask(grid, deckColorMask(deck));
  const outer: Cannon[] = [];
  const hidden: Cannon[] = [];
  for (const c of deck) {
    if ((visible & (1 << c.color)) !== 0) outer.push(c);
    else hidden.push(c);
  }
  if (hidden.length === 0 || outer.length === 0) return deck;

  const lead = Math.ceil(outer.length * HIDDEN_COLOR_LEAD);
  const result = outer.slice(0, lead);
  const tailOuter = outer.slice(lead);
  const totalTail = tailOuter.length + hidden.length;
  let oi = 0;
  let hi = 0;
  // Distribute hidden-color cannons evenly across the remaining tail so they do not clump.
  for (let i = 0; i < totalTail; i++) {
    const wantHidden = hi < hidden.length && (oi >= tailOuter.length || (hi + 0.5) / hidden.length <= (oi + 0.5) / tailOuter.length);
    result.push(wantHidden ? hidden[hi++]! : tailOuter[oi++]!);
  }
  return result;
}

/** Rocket cubes: max(1, round(cubes / CUBES_PER_ROCKET)), uniform, own Rng so the deck stays unchanged. */
function pickRocketCells(level: Level, grid: VoxelGrid): Set<number> {
  const n = level.voxels.length;
  if (n === 0) return new Set();
  const count = Math.max(1, Math.round(n / CUBES_PER_ROCKET));
  const picked = new Rng((level.seed ^ 0x5eed) >>> 0).shuffle(level.voxels.map((_, i) => i)).slice(0, count);
  return new Set(picked.map((i) => grid.index(level.voxels[i]!.x, level.voxels[i]!.y, level.voxels[i]!.z)));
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
    slots: Array<SlotItem | null>(SLOT_COUNT).fill(null),
    rows: [Array<QueueItem | null>(SLOT_COUNT).fill(null), Array<QueueItem | null>(SLOT_COUNT).fill(null)],
    deck: [],
    deckDeferred: false,
    pendingRockets: Array.from({ length: SLOT_COUNT }, () => []),
    rocketCells: pickRocketCells(level, grid),
    inventory: emptyInventory(),
    projectiles: [],
    reserved: new Set(),
    stars: START_STARS,
    status: 'playing',
    events: [],
    nextId: 1,
    rng: new Rng(level.seed),
  };
  state.deck = orderDeckBySurface(grid, makeCannons(state, remaining.map((n) => deckShots(n, level.bufferPct))));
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

/**
 * Draws the next cannon from `state.deck` whose color has at least one visible cube.
 * Hidden-color cannons are rotated to the back of the deck (preserving deterministic FIFO order
 * without clumping at the front) until their color becomes visible.
 */
function drawVisibleCannon(state: GameState, knownVisibleMask?: number): Cannon | null {
  const len = state.deck.length;
  if (len === 0) return null;
  let visible = knownVisibleMask ?? -1;
  for (let i = 0; i < len; i++) {
    const c = state.deck[0]!;
    const bit = 1 << c.color;
    if (visible < 0) {
      if (visibleColorMask(state.grid, bit) !== 0) return state.deck.shift()!;
      visible = visibleColorMask(state.grid, deckColorMask(state.deck) & ~bit);
    }
    if ((visible & bit) !== 0) return state.deck.shift()!;
    state.deck.push(state.deck.shift()!);
  }
  state.deckDeferred = true;
  return null;
}

/** Next item entering a column at the back. */
function nextForColumn(state: GameState, column: number, knownVisibleMask?: number): QueueItem | null {
  return state.pendingRockets[column]!.shift() ?? drawVisibleCannon(state, knownVisibleMask);
}

function hasEmptyRowCell(state: GameState): boolean {
  for (const row of state.rows) {
    for (let c = 0; c < SLOT_COUNT; c++) if (row[c] === null) return true;
  }
  return false;
}

/** Fill gaps from the deck: front row left to right first, then the back row. */
function fillRows(state: GameState): void {
  const mask = state.deck.length > 0 ? visibleColorMask(state.grid, deckColorMask(state.deck)) : 0;
  for (const row of state.rows) {
    for (let c = 0; c < SLOT_COUNT; c++) row[c] ??= nextForColumn(state, c, mask);
  }
  if (state.deck.length === 0 || !hasEmptyRowCell(state)) state.deckDeferred = false;
}

function advanceColumn(state: GameState, column: number): void {
  state.rows[0][column] = state.rows[1][column] ?? null;
  state.rows[1][column] = nextForColumn(state, column);
  // Front empty but back filled can only happen if the back was empty before: pull again.
  if (!state.rows[0][column] && state.rows[1][column]) advanceColumn(state, column);
}

/** Queue length of a lane: occupied waiting cells plus pending rockets. */
function laneLoad(state: GameState, column: number): number {
  return (state.rows[0][column] ? 1 : 0) + (state.rows[1][column] ? 1 : 0) + state.pendingRockets[column]!.length;
}

/** Claims the rocket hidden in a destroyed cube (true if there was one). Placement: `placeRocket`. */
function claimRocket(state: GameState, voxel: Voxel): boolean {
  return state.rocketCells.delete(state.grid.index(voxel.x, voxel.y, voxel.z));
}

/** A claimed rocket joins the back of the shortest lane (ties: leftmost). */
function placeRocket(state: GameState, voxel: Voxel): void {
  let column = 0;
  for (let c = 1; c < SLOT_COUNT; c++) if (laneLoad(state, c) < laneLoad(state, column)) column = c;
  const rocket: Rocket = { kind: 'rocket', id: state.nextId++ };
  if (state.rows[1][column]) state.pendingRockets[column]!.push(rocket);
  else if (state.rows[0][column]) state.rows[1][column] = rocket;
  else state.rows[0][column] = rocket;
  state.events.push({ type: 'rocketFound', voxel, column, rocket });
}

/**
 * Drops finished colors, then places the rockets found in the same tick, so the lane choice sees
 * the lanes after the finished colors' cannons are gone. Event order: `empty` (dropped cannons)
 * before `rocketFound`.
 */
function settle(state: GameState, finished: Iterable<ColorId>, found: Voxel[]): void {
  for (const color of finished) dropFinishedColor(state, color);
  for (const v of found) placeRocket(state, v);
}

/** Rocket on a slot: fly to the visible cube closest to the camera-to-center line, the slot becomes free. */
function launchRocket(state: GameState, slot: number): boolean {
  const target = findTarget(state, slot, null);
  if (!target) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  state.slots[slot] = null;
  const projectile: Projectile = {
    kind: 'rocket',
    id: state.nextId++,
    slot,
    color: target.color,
    target,
    firedTick: state.tick,
    hitTick: state.tick + ROCKET_TICKS,
  };
  state.projectiles.push(projectile);
  state.reserved.add(state.grid.index(target.x, target.y, target.z));
  state.events.push({ type: 'rocketLaunch', slot, projectile });
  return true;
}

/** Tap on the front waiting row: moves the cannon or rocket to the leftmost free slot. */
export function tapFront(state: GameState, column: number): boolean {
  const item = state.rows[0][column];
  const slot = firstFreeSlot(state);
  if (state.status !== 'playing' || !item || slot < 0) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  advanceColumn(state, column);
  if (item.kind === 'rocket') {
    state.slots[slot] = item;
    state.events.push({ type: 'rocketPlace', column, slot, rocket: item });
  } else {
    state.slots[slot] = { ...item, active: false, landingTicks: PLACE_TICKS, cooldown: 0 };
    state.events.push({ type: 'place', column, slot, cannon: item });
  }
  return true;
}

/** Tap on a slot: launches a rocket. Tapping a cannon or empty slot has no effect. */
export function tapSlot(state: GameState, slot: number): boolean {
  const item = state.slots[slot];
  if (state.status === 'playing' && item?.kind === 'rocket') return launchRocket(state, slot);
  return false;
}

/** Throw away the cannon or rocket on a slot. Costs one star (not below 0). */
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

function distanceSq(ax: number, ay: number, az: number, b: Vec3): number {
  const dx = ax - b.x;
  const dy = ay - b.y;
  const dz = az - b.z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Picks the first visible, unreserved surface cube matching `color` (null = any) in ascending
 * order of `primary`, then `secondary`, then grid index order.
 */
function pickVisibleTarget(
  grid: VoxelGrid,
  reserved: ReadonlySet<number>,
  eye: Vec3,
  color: ColorId | null,
  rank: (cx: number, cy: number, cz: number) => readonly [number, number],
): Voxel | null {
  const { size } = grid;
  let bestPrimary = Infinity;
  let bestSecondary = Infinity;
  let best: Voxel | null = null;
  // Ascending index order with strict `<` keeps ties deterministic without sorting.
  for (let y = 0; y < size.y; y++) {
    for (let z = 0; z < size.z; z++) {
      for (let x = 0; x < size.x; x++) {
        const cubeColor = grid.color(x, y, z);
        if (cubeColor === undefined || (color !== null && cubeColor !== color)) continue;
        const [primary, secondary] = rank(x + 0.5, y + 0.5, z + 0.5);
        if (primary > bestPrimary || (primary === bestPrimary && secondary >= bestSecondary)) continue;
        if (reserved.has(grid.index(x, y, z))) continue;
        if (!isVisible(grid, x, y, z, eye)) continue;
        bestPrimary = primary;
        bestSecondary = secondary;
        best = { x, y, z, color: cubeColor };
      }
    }
  }
  return best;
}

/**
 * Nearest visible, unreserved cube of `color` to `from`, using axis-wise distance pruning.
 * Produces the exact same result as `pickVisibleTarget` with `rank = [distanceSq, 0]`.
 */
function pickNearestColorTarget(
  grid: VoxelGrid,
  reserved: ReadonlySet<number>,
  eye: Vec3,
  color: ColorId,
  from: Vec3,
): Voxel | null {
  const { size } = grid;
  let bestD = Infinity;
  let best: Voxel | null = null;
  for (let y = 0; y < size.y; y++) {
    const dy = y + 0.5 - from.y;
    const dy2 = dy * dy;
    if (dy2 >= bestD) continue;
    for (let z = 0; z < size.z; z++) {
      const dz = z + 0.5 - from.z;
      const dyz2 = dy2 + dz * dz;
      if (dyz2 >= bestD) continue;
      for (let x = 0; x < size.x; x++) {
        if (grid.color(x, y, z) !== color) continue;
        const dx = x + 0.5 - from.x;
        const d = dyz2 + dx * dx;
        if (d >= bestD) continue;
        if (reserved.has(grid.index(x, y, z))) continue;
        if (!isVisible(grid, x, y, z, eye)) continue;
        bestD = d;
        best = { x, y, z, color };
      }
    }
  }
  return best;
}

function lineDistanceSq(px: number, py: number, pz: number, center: Vec3, dir: Vec3): number {
  const vx = px - center.x;
  const vy = py - center.y;
  const vz = pz - center.z;
  const wx = vy * dir.z - vz * dir.y;
  const wy = vz * dir.x - vx * dir.z;
  const wz = vx * dir.y - vy * dir.x;
  return wx * wx + wy * wy + wz * wz;
}

/**
 * Visible, unreserved target cube at the current rotation, or null.
 * Cannons (`color !== null`) pick the nearest cube of that color to the slot;
 * rockets (`color === null`) pick the cube closest to the camera-to-shape-centre line
 * (ties: closer to the camera, then grid index order).
 */
export function findTarget(state: GameState, slot: number, color: ColorId | null): Voxel | null {
  const { grid, level } = state;
  const eye = cameraInGrid(level.size, state.angle);
  const center = shapeCenter(level.size);
  if (color === null) {
    const dx = center.x - eye.x;
    const dy = center.y - eye.y;
    const dz = center.z - eye.z;
    const len = Math.hypot(dx, dy, dz);
    const dir = len > 0 ? { x: dx / len, y: dy / len, z: dz / len } : { x: 0, y: 0, z: -1 };
    return pickVisibleTarget(grid, state.reserved, eye, null, (cx, cy, cz) => [
      lineDistanceSq(cx, cy, cz, center, dir),
      distanceSq(cx, cy, cz, eye),
    ]);
  }
  const off = worldToGridOffset(slotWorldPosition(level, slot), state.angle);
  const from = { x: center.x + off.x, y: center.y + off.y, z: center.z + off.z };
  return pickNearestColorTarget(grid, state.reserved, eye, color, from);
}

/** Shots still available for a color outside the deck: slots, waiting rows, projectiles in flight. */
function shotsInPlay(state: GameState, color: ColorId): number {
  let n = 0;
  for (const s of state.slots) if (s?.kind === 'cannon' && s.color === color) n += s.shots;
  for (const row of state.rows) for (const r of row) if (r?.kind === 'cannon' && r.color === color) n += r.shots;
  for (const p of state.projectiles) if (p.kind === 'shot' && p.color === color) n++;
  return n;
}

/** Shots still in the deck for a color. */
function shotsInDeck(state: GameState, color: ColorId): number {
  let n = 0;
  for (const c of state.deck) if (c.color === color) n += c.shots;
  return n;
}

/**
 * Deck has no drawable (visible-color) cannons left, but cubes remain uncovered:
 * add cannons for exactly the cubes not covered by shots in play or already in the deck.
 */
function refillIfNeeded(state: GameState): void {
  if (state.deck.length > 0 && (!state.deckDeferred || visibleColorMask(state.grid, deckColorMask(state.deck)) !== 0)) return;
  const need = state.remaining.map((n, color) =>
    Math.max(0, n - shotsInPlay(state, color as ColorId) - shotsInDeck(state, color as ColorId)),
  );
  if (need.every((n) => n === 0)) return;
  const cannons = orderDeckBySurface(state.grid, makeCannons(state, need));
  state.deck.push(...cannons);
  state.events.push({ type: 'refill', cannons });
  fillRows(state);
}

/** Cannons of a color without cubes left are useless: remove them everywhere. */
function dropFinishedColor(state: GameState, color: ColorId): void {
  state.slots.forEach((s, i) => {
    if (s?.kind === 'cannon' && s.color === color) {
      state.slots[i] = null;
      state.events.push({ type: 'empty', slot: i });
    }
  });
  state.deck = state.deck.filter((c) => c.color !== color);
  for (let c = 0; c < SLOT_COUNT; c++) {
    if (colorOf(state.rows[1][c]) === color) state.rows[1][c] = nextForColumn(state, c);
    while (colorOf(state.rows[0][c]) === color) advanceColumn(state, c);
  }
}

/**
 * Remove every cube within EXPLOSION_RADIUS of the centre cell, any color. Explodes even if the
 * centre cube itself is already gone. Rockets in removed cubes join lanes (chains are allowed).
 */
function explode(state: GameState, center: Voxel): void {
  const { grid } = state;
  const r = EXPLOSION_RADIUS;
  const removed: Voxel[] = [];
  for (let y = center.y - r; y <= center.y + r; y++)
    for (let z = center.z - r; z <= center.z + r; z++)
      for (let x = center.x - r; x <= center.x + r; x++) {
        const dx = x - center.x;
        const dy = y - center.y;
        const dz = z - center.z;
        if (dx * dx + dy * dy + dz * dz > r * r) continue;
        const color = grid.color(x, y, z);
        if (color === undefined) continue;
        removed.push({ x, y, z, color });
      }
  state.events.push({ type: 'explosion', center, removed });
  const found: Voxel[] = [];
  for (const v of removed) {
    grid.remove(v.x, v.y, v.z);
    state.remaining[v.color]!--;
    if (claimRocket(state, v)) found.push(v);
  }
  const finished = new Set(removed.map((v) => v.color).filter((c) => state.remaining[c] === 0));
  settle(state, finished, found);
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

  // 1. Land projectiles. A shot destroys its reserved target unless an explosion got there first.
  const landed = state.projectiles.filter((p) => p.hitTick <= state.tick);
  if (landed.length) {
    const beforeCount = state.grid.count;
    state.projectiles = state.projectiles.filter((p) => p.hitTick > state.tick);
    for (const p of landed) {
      const { x, y, z, color } = p.target;
      state.reserved.delete(state.grid.index(x, y, z));
      if (p.kind === 'rocket') {
        explode(state, p.target);
      } else if (!state.grid.has(x, y, z)) {
        state.events.push({ type: 'fizzle', projectile: p });
      } else {
        state.grid.remove(x, y, z);
        state.remaining[color]!--;
        state.events.push({ type: 'hit', voxel: p.target });
        settle(state, state.remaining[color] === 0 ? [color] : [], claimRocket(state, p.target) ? [p.target] : []);
      }
    }
    if (state.deckDeferred && state.grid.count < beforeCount && state.deck.length > 0 && hasEmptyRowCell(state)) {
      fillRows(state);
    }
  }

  // 2. Landing cannons activate automatically, then active cannons fire.
  for (let i = 0; i < SLOT_COUNT; i++) {
    const cannon = slotCannon(state, i);
    if (!cannon) continue;
    if (!cannon.active) {
      if (cannon.landingTicks > 0) {
        cannon.landingTicks--;
        if (cannon.landingTicks === 0) {
          cannon.active = true;
          state.events.push({ type: 'activate', slot: i });
        }
      }
      if (!cannon.active) continue;
    }
    if (cannon.cooldown > 0) {
      cannon.cooldown -= FIRE_SHOTS;
      if (cannon.cooldown > 0) continue;
    }
    const target = findTarget(state, i, cannon.color);
    if (!target) {
      cannon.cooldown = 0;
      continue; // nothing visible: hold fire
    }
    const projectile: Projectile = {
      kind: 'shot',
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
    cannon.cooldown += FIRE_PERIOD_TICKS;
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
