import { BALANCE } from './balance';
import { cameraInGrid, clampTilt, shapeCenter, worldToGridOffset } from './camera';
import { VoxelGrid } from './grid';
import { emptyInventory, type Inventory, type ItemId } from './items';
import { Rng } from './rng';
import type { ColorId, Level, Vec3, Voxel } from './types';
import { isVisible, visibleColorMask } from './visibility';

export const TICK_HZ = BALANCE.timing.tickHz;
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
export const LANES: readonly Lane[] = BALANCE.lanes.positions;
export const SLOT_COUNT = LANES.length;
/** Fire rate: 4.84 shots/s = 121 shots per 1500 ticks (at 60 Hz), exact integer ratio (+10 % over 4.4/s). */
export const FIRE_SHOTS = BALANCE.timing.fireShots;
export const FIRE_PERIOD_TICKS = TICK_HZ * BALANCE.timing.firePeriodSeconds; // 1500 ticks (25 s)
/** Landing time of a placed cannon in ticks (0.35 s), matching the flight animation. */
export const PLACE_TICKS = Math.round(TICK_HZ * BALANCE.timing.placeSeconds);
export const PROJECTILE_TICKS = Math.round(TICK_HZ * BALANCE.timing.projectileSeconds);
export const START_STARS = BALANCE.deck.startStars;
/** Flight time of a rocket in ticks (0.6 s). */
export const ROCKET_TICKS = Math.round(TICK_HZ * BALANCE.timing.rocketFlightSeconds);
/** Minimum ticks between rocket launches in rockets-only mode (0.25 s anti-spam cooldown). */
export const ROCKET_COOLDOWN_TICKS = Math.round(TICK_HZ * BALANCE.timing.rocketCooldownSeconds);
/** Duration of the Turbo item in ticks (10 s of double fire rate). */
export const TURBO_TICKS = BALANCE.items.turbo.durationSeconds * TICK_HZ;
/** Shots in a Joker-Kanone (hits any color). */
export const JOKER_SHOTS = BALANCE.items.joker.shots;
/** Decay item: an infected cube crumbles this many ticks after its own infection (1.5 s). */
export const DECAY_TICKS = Math.round(TICK_HZ * BALANCE.items.decay.crumbleSeconds);
/** Decay item: every this many ticks after its infection (0.5 s), an infected cube may infect its neighbours. */
export const DECAY_SPREAD_TICKS = Math.round(TICK_HZ * BALANCE.items.decay.spreadSeconds);
/** Decay item: infection never reaches cubes farther than this from the impact (Manhattan distance in cubes). */
export const DECAY_RADIUS = BALANCE.items.decay.radius;
/** Decay item: chance per spread beat that an infected cube infects one given neighbour. */
export const DECAY_SPREAD_CHANCE = BALANCE.items.decay.spreadChance;
/** A rocket removes every cube whose centre lies within this distance (in cubes) of its target. */
export const EXPLOSION_RADIUS = BALANCE.items.rocket.explosionRadius;
/** About one rocket cube per this many cubes (rounded), at most MAX_ROCKET_CELLS per level. */
export const CUBES_PER_ROCKET = BALANCE.items.rocket.cubesPerRocket;
export const MAX_ROCKET_CELLS = BALANCE.items.rocket.maxRocketCells;
/** Duration of a timed bonus level in ticks (60 s at 60 Hz = 3600 ticks). */
export const BONUS_TICKS = BALANCE.bonus.durationSeconds * TICK_HZ;
/** Full turn of the shape in ticks. */
export const ROTATION_TICKS = BALANCE.camera.rotationPeriodSeconds * TICK_HZ;

/** Shape rotation in radians at a (possibly fractional) tick. */
export function angleAtTick(tick: number): number {
  return ((tick % ROTATION_TICKS) / ROTATION_TICKS) * Math.PI * 2;
}

/** Elapsed simulation time in milliseconds (derived from `state.tick` at TICK_HZ). */
export function elapsedMs(state: Pick<GameState, 'tick'>): number {
  return Math.round((state.tick / TICK_HZ) * 1000);
}

export interface Cannon {
  kind: 'cannon';
  id: number;
  color: ColorId;
  /** Shots left to fire. */
  shots: number;
}

export interface SlotCannon {
  kind: 'cannon';
  id: number;
  /** ColorId for normal cannons; null for Joker-Kanone (hits any color). */
  color: ColorId | null;
  /** Shots left to fire. */
  shots: number;
  active: boolean;
  /** Ticks left until the cannon finishes landing and activates automatically. */
  landingTicks: number;
  /** Fractional-tick cooldown accumulator in units of 1/FIRE_SHOTS ticks; fires when <= 0. */
  cooldown: number;
}

/** Index of the leftmost free slot, or -1 if all slots are occupied. */
export function firstFreeSlot(state: GameState): number {
  return state.slots.indexOf(null);
}

export interface Projectile {
  /** 'shot' from a slot cannon, 'rocket' or 'decay' thrown from the item bar. */
  kind: 'shot' | 'rocket' | 'decay';
  id: number;
  /** Slot of the firing cannon; -1 for items. */
  slot: number;
  /** Shot: cannon color. Item: color of the target cube at launch. */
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
  /** A destroyed cube held an item: it went into the inventory. */
  | { type: 'itemFound'; item: ItemId; voxel: Voxel }
  /** A destroyed cube held a bonus coin (bonus mode). */
  | { type: 'coinFound'; voxel: Voxel }
  | { type: 'rocketLaunch'; projectile: Projectile }
  | { type: 'turboStart'; ticks: number }
  | { type: 'jokerPlace'; slot: number; cannon: SlotCannon }
  | { type: 'explosion'; center: Voxel; removed: Voxel[] }
  | { type: 'decayLaunch'; projectile: Projectile }
  /** Cubes caught the decay infection; they crumble DECAY_TICKS later. */
  | { type: 'infect'; voxels: Voxel[] }
  /** Infected cubes crumbled away. */
  | { type: 'decay'; removed: Voxel[] }
  /** A shot (or decay throw) whose target is already gone lands without effect. */
  | { type: 'fizzle'; projectile: Projectile }
  /** Only one cube color remains: cannons automatically fire at turbo rate. */
  | { type: 'endspurt' }
  | { type: 'win' };

/** A cube infected by the decay item. */
export interface Infection {
  voxel: Voxel;
  /** Impact cell of the decay throw; spread stops at DECAY_RADIUS from here. */
  origin: Vec3;
  /** Tick of infection; the cube crumbles at `tick + DECAY_TICKS`. */
  tick: number;
}

export type GameMode = 'normal' | 'rockets-only' | 'bonus';

/** Star rating in rockets-only mode based on rockets launched vs [3-star max, 2-star max]. */
export function starsForRockets(rocketsUsed: number, par: readonly [number, number]): number {
  if (rocketsUsed <= par[0]) return 3;
  if (rocketsUsed <= par[1]) return 2;
  return 1;
}

/** Star rating in bonus mode based on cleared-cube share vs [3-star min, 2-star min]. */
export function starsForBonus(
  cleared: number,
  total: number,
  thresholds: readonly [number, number] = BALANCE.bonus.starThresholds,
): number {
  if (cleared <= 0 || total <= 0) return 0;
  const share = cleared / total;
  if (share >= thresholds[0]) return 3;
  if (share >= thresholds[1]) return 2;
  return 1;
}

export interface GameState {
  readonly level: Level;
  readonly mode: GameMode;
  readonly rocketPar: readonly [number, number] | null;
  tick: number;
  /** Shape rotation around Y in radians (logic angle at the current tick). */
  angle: number;
  /** Vertical tilt around world X in radians (clamped to [MIN_TILT, MAX_TILT]); persists until changed. */
  tilt: number;
  /** Rotation clock in ticks; drives the automatic spin. Paused while held, aiming, or during the post-drag pause. */
  spinTick: number;
  /** Horizontal rotation offset from player drags in radians; persists after release. */
  dragAngle: number;
  dragging: boolean;
  /** Remaining ticks of the post-release pause before automatic carousel spin resumes. */
  dragPauseTicks: number;
  /** Player aims an item at the shape: the automatic spin pauses. */
  aiming: boolean;
  grid: VoxelGrid;
  /** Cubes left per color (index = ColorId). */
  remaining: number[];
  slots: (SlotCannon | null)[];
  /** rows[0] = front (tappable), rows[1] = back, per column. */
  rows: [(Cannon | null)[], (Cannon | null)[]];
  deck: Cannon[];
  /** True when a draw found only hidden-color cannons in `deck` and left a waiting cell empty. */
  deckDeferred: boolean;
  /** Grid indices of cubes that release a rocket when destroyed. */
  rocketCells: Set<number>;
  /** Grid indices of cubes that release a coin when destroyed (bonus mode). */
  coinCells: Set<number>;
  /** Number of coin cubes collected during this bonus run. */
  bonusCoinsCollected: number;
  /** Remaining timer ticks in bonus mode (counts down from BONUS_TICKS to 0), null in other modes. */
  timeLeftTicks: number | null;
  /** Items held in the item bar (count per item). */
  inventory: Inventory;
  /** Remaining ticks of double fire rate (Turbo item), 0 when inactive. */
  turboTicks: number;
  /** True once only a single cube color remains (automatic turbo fire rate until level end). */
  endspurt: boolean;
  /** Whether automatic Endspurt is enabled for this run (true in normal & bonus, false in rockets-only & PvP). */
  allowEndspurt: boolean;
  /** Decay item: infected cubes by grid index, in infection order. */
  infected: Map<number, Infection>;
  /** Total rockets launched during this run. */
  rocketsUsed: number;
  /** Remaining anti-spam cooldown ticks before the next rocket can launch in rockets-only mode. */
  rocketCooldownTicks: number;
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

const SHOT_STEP = BALANCE.deck.shotStep;
/** Per-color shot totals up to this threshold keep the original 5..40 range (preserves Levels 1..10). */
const SMALL_COLOR_SHOTS = BALANCE.deck.smallColorShots;
const SMALL_MAX_UNITS = BALANCE.deck.smallMaxUnits; // 40 shots
const LARGE_MAX_UNITS = BALANCE.deck.largeMaxUnits; // 100 shots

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
const HIDDEN_COLOR_LEAD = BALANCE.deck.hiddenColorLead;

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
function orderDeckBySurface(grid: VoxelGrid, deck: Cannon[], tilt = 0): Cannon[] {
  const visible = visibleColorMask(grid, deckColorMask(deck), tilt);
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

/** Rocket cubes: normal mode uses min(MAX_ROCKET_CELLS, round(cubes / CUBES_PER_ROCKET)), bonus mode spawns more for chains. */
function pickRocketCells(level: Level, grid: VoxelGrid, seed: number, mode: GameMode): Set<number> {
  if (mode === 'rockets-only') return new Set();
  const n = level.voxels.length;
  const count =
    mode === 'bonus'
      ? Math.min(
          n,
          Math.min(
            BALANCE.bonus.maxRocketCells,
            Math.max(BALANCE.bonus.minRocketCells, Math.round(n / BALANCE.bonus.cubesPerRocket)),
          ),
        )
      : Math.min(MAX_ROCKET_CELLS, Math.round(n / CUBES_PER_ROCKET));
  if (count === 0) return new Set();
  const picked = new Rng((seed ^ 0x5eed) >>> 0).shuffle(level.voxels.map((_, i) => i)).slice(0, count);
  return new Set(picked.map((i) => grid.index(level.voxels[i]!.x, level.voxels[i]!.y, level.voxels[i]!.z)));
}

/** Coin cubes in bonus mode: deterministic separate seed, strictly disjoint from rocketCells. */
function pickCoinCells(level: Level, grid: VoxelGrid, seed: number, rocketCells: ReadonlySet<number>): Set<number> {
  const candidates: number[] = [];
  for (const v of level.voxels) {
    const idx = grid.index(v.x, v.y, v.z);
    if (!rocketCells.has(idx)) candidates.push(idx);
  }
  const target = Math.min(
    BALANCE.bonus.maxCoinCells,
    Math.max(BALANCE.bonus.minCoinCells, Math.round(level.voxels.length * BALANCE.bonus.coinRatio)),
  );
  const count = Math.min(candidates.length, target);
  if (count === 0) return new Set();
  return new Set(new Rng((seed ^ 0xc014) >>> 0).shuffle(candidates).slice(0, count));
}

/**
 * Computes minimum BFS surface depth (from top/side exposed cells) for each color present in `grid`.
 * Exposed colors have depth 0; completely buried inner-shell colors have depth >= 1.
 */
function minColorDepth(grid: VoxelGrid): number[] {
  const { x: sx, y: sy, z: sz } = grid.size;
  const total = sx * sy * sz;
  const depth = new Int16Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (!grid.isExposed(x, y, z)) continue;
        const idx = grid.index(x, y, z);
        depth[idx] = 0;
        queue[tail++] = idx;
      }
    }
  }

  const dirs: readonly (readonly [number, number, number])[] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  while (head < tail) {
    const cur = queue[head++]!;
    const x = cur % sx;
    const rem = (cur - x) / sx;
    const z = rem % sz;
    const y = (rem - z) / sz;
    const nextD = depth[cur]! + 1;
    for (const [dx, dy, dz] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (!grid.inBounds(nx, ny, nz) || !grid.has(nx, ny, nz)) continue;
      const nIdx = grid.index(nx, ny, nz);
      if (depth[nIdx] !== -1) continue;
      depth[nIdx] = nextD;
      queue[tail++] = nIdx;
    }
  }

  const minD = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const c = grid.color(x, y, z);
        if (c === undefined) continue;
        const d = depth[grid.index(x, y, z)]!;
        if (d >= 0 && d < minD[c]!) minD[c] = d;
      }
    }
  }
  return minD;
}

/**
 * Maximum deeper-shell trap cannons placed at the front of stage 0 in puzzle levels.
 * Arranged as rows[0]=[T,A,A,A], rows[1]=[T,A,A,A], deck[8..9]=[T,T]:
 * - Greedy taps col 0 four times -> 4 traps in slots -> blockade.
 * - Random hits traps across the waiting rows -> >= 70% blockade rate.
 * - An attentive player (who only taps visible colors, never digging traps) plays cols 1..3;
 *   with 3 active columns and only 2 traps in deck[8..9], at least one active column always
 *   stays open as a clean pipeline through every shell without stalling.
 */
const MAX_STAGE_TRAPS = BALANCE.deck.puzzleStageTraps;
/** Active-shell cannons interleaved with the leading traps of stage 0. */
const STAGE_LEAD_ACTIVE = BALANCE.deck.puzzleStageLeadActive;

/**
 * Places `traps` and `leadActive` at the front of a puzzle stage:
 * rows[0] = [T, A, A, A], rows[1] = [T, A, A, A], deck[8..9] = [T, T].
 */
function buildStageFront(leadActive: Cannon[], traps: Cannon[]): Cannon[] {
  const out: Cannon[] = [];
  let ai = 0;
  let ti = 0;
  const takeT = () => (ti < traps.length ? traps[ti++]! : leadActive[ai++]!);
  const takeA = () => (ai < leadActive.length ? leadActive[ai++]! : traps[ti++]!);
  const total = leadActive.length + traps.length;
  // Pattern for the first 10 cards (row 0, row 1, next 2 draws): T,A,A,A, T,A,A,A, T,T
  const pattern = [0, 1, 1, 1, 0, 1, 1, 1, 0, 0];
  for (let i = 0; i < Math.min(pattern.length, total); i++) {
    out.push(pattern[i] === 0 ? takeT() : takeA());
  }
  while (ti < traps.length) out.push(traps[ti++]!);
  while (ai < leadActive.length) out.push(leadActive[ai++]!);
  return out;
}

/**
 * Orders a puzzle deck shell by shell from outside in, mixing deeper-shell trap cannons into
 * the front of each stage while keeping the rest of the stage's cannons reachable without discards.
 */
function orderPuzzleDeck(grid: VoxelGrid, deck: Cannon[]): Cannon[] {
  if (deck.length <= 1) return deck;
  const minD = minColorDepth(grid);
  const distinctDepths = [...new Set(deck.map((c) => minD[c.color]!))].sort((a, b) => a - b);
  if (distinctDepths.length <= 1) return deck;

  let remaining = deck;
  const result: Cannon[] = [];
  for (let s = 0; s < distinctDepths.length - 1; s++) {
    const d = distinctDepths[s]!;
    const active: Cannon[] = [];
    const deeper: Cannon[] = [];
    for (const c of remaining) {
      if (minD[c.color]! <= d) active.push(c);
      else deeper.push(c);
    }
    if (active.length === 0) continue;
    if (deeper.length === 0) {
      result.push(...active);
      remaining = [];
      break;
    }
    const maxTraps = s === 0 ? MAX_STAGE_TRAPS : 0;
    const trapCount = Math.min(deeper.length, maxTraps);
    // Pick traps from the deepest shells first on stage 0 so early outer-shell holes do not
    // immediately wake up all trapped slots for blind greedy/random play.
    let traps: Cannon[];
    let restDeeper: Cannon[];
    if (s === 0 && trapCount > 0) {
      const deepestFirst = [...deeper].sort((a, b) => minD[b.color]! - minD[a.color]!);
      const picked = new Set(deepestFirst.slice(0, trapCount));
      traps = [];
      restDeeper = [];
      for (const c of deeper) {
        if (picked.has(c)) traps.push(c);
        else restDeeper.push(c);
      }
    } else {
      traps = deeper.slice(0, trapCount);
      restDeeper = deeper.slice(trapCount);
    }
    const leadCount = Math.min(active.length, STAGE_LEAD_ACTIVE);
    result.push(...buildStageFront(active.slice(0, leadCount), traps));
    result.push(...active.slice(leadCount));
    remaining = restDeeper;
  }
  result.push(...remaining);
  return result;
}

export interface PresetCannonSpec {
  color: ColorId;
  shots: number;
}

export interface CreateGameOptions {
  /** Fixed deck of cannons dealt in exact order (no shuffle/reordering), e.g. for tutorial levels. */
  presetDeck?: readonly PresetCannonSpec[];
  /** Game mode: 'normal' (default) or 'rockets-only' (empty cannon deck, infinite rockets, no rocket cubes). */
  mode?: GameMode;
  /** Maximum rockets launched for [3 stars, 2 stars] in 'rockets-only' mode; above yields 1 star. */
  rocketPar?: readonly [number, number];
  /** Optional uint32 seed overriding level.seed for deck shuffling and rocket cubes (e.g. PvP match seed). */
  seed?: number;
  /** Enable automatic Endspurt turbo on the last remaining color (default true except rockets-only; false in PvP). */
  allowEndspurt?: boolean;
}

export function createGame(level: Level, opts?: CreateGameOptions): GameState {
  const mode: GameMode = opts?.mode ?? (level.kind === 'bonus' ? 'bonus' : 'normal');
  const rocketPar = opts?.rocketPar ?? null;
  if (mode === 'rockets-only' && opts?.presetDeck) {
    throw new RangeError('presetDeck cannot be combined with rockets-only mode');
  }
  if (opts?.seed !== undefined && (!Number.isInteger(opts.seed) || opts.seed < 0 || opts.seed > 0xffffffff)) {
    throw new RangeError(`seed must be a uint32 integer, got ${opts.seed}`);
  }
  const seed = opts?.seed ?? level.seed;
  const grid = VoxelGrid.fromLevel(level);
  const remaining = [0, 0, 0, 0, 0, 0];
  for (const v of level.voxels) remaining[v.color]!++;
  const rocketCells = pickRocketCells(level, grid, seed, mode);
  const coinCells = mode === 'bonus' ? pickCoinCells(level, grid, seed, rocketCells) : new Set<number>();
  const state: GameState = {
    level,
    mode,
    rocketPar,
    tick: 0,
    angle: 0,
    tilt: 0,
    spinTick: 0,
    dragAngle: 0,
    dragging: false,
    dragPauseTicks: 0,
    aiming: false,
    grid,
    remaining,
    slots: Array<SlotCannon | null>(SLOT_COUNT).fill(null),
    rows: [Array<Cannon | null>(SLOT_COUNT).fill(null), Array<Cannon | null>(SLOT_COUNT).fill(null)],
    deck: [],
    deckDeferred: false,
    rocketCells,
    coinCells,
    bonusCoinsCollected: 0,
    timeLeftTicks: mode === 'bonus' ? BONUS_TICKS : null,
    inventory: emptyInventory(),
    turboTicks: 0,
    endspurt: false,
    allowEndspurt: mode !== 'rockets-only' && (opts?.allowEndspurt ?? true),
    infected: new Map(),
    rocketsUsed: 0,
    rocketCooldownTicks: 0,
    projectiles: [],
    reserved: new Set(),
    stars: mode === 'bonus' ? 0 : START_STARS,
    status: 'playing',
    events: [],
    nextId: 1,
    rng: new Rng(seed),
  };
  if (mode === 'rockets-only') {
    return state;
  }
  if (opts?.presetDeck) {
    if (opts.presetDeck.length === 0) {
      throw new RangeError('presetDeck must not be empty');
    }
    state.deck = opts.presetDeck.map((spec) => {
      if (!Number.isInteger(spec.shots) || spec.shots <= 0) {
        throw new RangeError(`presetDeck cannon shots must be a positive integer, got ${spec.shots}`);
      }
      return { kind: 'cannon', id: state.nextId++, color: spec.color, shots: spec.shots };
    });
  } else {
    // Exactly one shot per cube (issue #42); discarded shots come back via refillIfNeeded.
    const rawDeck = makeCannons(state, remaining);
    state.deck = level.kind === 'puzzle' ? orderPuzzleDeck(grid, rawDeck) : orderDeckBySurface(grid, rawDeck);
  }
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
  if (state.level.kind === 'puzzle') return state.deck.shift()!;
  let visible = knownVisibleMask ?? -1;
  for (let i = 0; i < len; i++) {
    const c = state.deck[0]!;
    const bit = 1 << c.color;
    if (visible < 0) {
      if (visibleColorMask(state.grid, bit, state.tilt) !== 0) return state.deck.shift()!;
      visible = visibleColorMask(state.grid, deckColorMask(state.deck) & ~bit, state.tilt);
    }
    if ((visible & bit) !== 0) return state.deck.shift()!;
    state.deck.push(state.deck.shift()!);
  }
  state.deckDeferred = true;
  return null;
}

function hasEmptyRowCell(state: GameState): boolean {
  for (const row of state.rows) {
    for (let c = 0; c < SLOT_COUNT; c++) if (row[c] === null) return true;
  }
  return false;
}

/** Fill gaps from the deck: front row left to right first, then the back row. */
function fillRows(state: GameState): void {
  const mask =
    state.level.kind !== 'puzzle' && state.deck.length > 0
      ? visibleColorMask(state.grid, deckColorMask(state.deck), state.tilt)
      : 0;
  for (const row of state.rows) {
    for (let c = 0; c < SLOT_COUNT; c++) row[c] ??= drawVisibleCannon(state, mask);
  }
  if (state.deck.length === 0 || !hasEmptyRowCell(state)) state.deckDeferred = false;
}

function advanceColumn(state: GameState, column: number): void {
  state.rows[0][column] = state.rows[1][column] ?? null;
  state.rows[1][column] = drawVisibleCannon(state);
  // Front empty but back filled can only happen if the back was empty before: pull again.
  if (!state.rows[0][column] && state.rows[1][column]) advanceColumn(state, column);
}

/** A destroyed cube held a rocket: it goes into the inventory. */
function claimRocket(state: GameState, voxel: Voxel): void {
  if (state.mode === 'rockets-only') return;
  if (!state.rocketCells.delete(state.grid.index(voxel.x, voxel.y, voxel.z))) return;
  state.inventory.rocket++;
  state.events.push({ type: 'itemFound', item: 'rocket', voxel });
}

/** A destroyed cube held a bonus coin: counts toward this run's payout (credited only on completion). */
function claimCoin(state: GameState, voxel: Voxel): void {
  if (state.coinCells.size === 0) return;
  if (!state.coinCells.delete(state.grid.index(voxel.x, voxel.y, voxel.z))) return;
  state.bonusCoinsCollected++;
  state.events.push({ type: 'coinFound', voxel });
}

/** Updates bonus-mode stars from the fraction of cubes cleared so far. */
function syncBonusStars(state: GameState): void {
  if (state.mode !== 'bonus') return;
  const total = state.level.voxels.length;
  state.stars = starsForBonus(total - state.grid.count, total);
}

/**
 * Uses an item from the inventory.
 * - `rocket`: flies to the cube at `target` and explodes there (radius EXPLOSION_RADIUS).
 * - `decay`: flies to the cube at `target` and infects it (see `updateInfection`).
 *   In `rockets-only` mode, rockets are infinite (inventory untouched) with a short anti-spam cooldown.
 * - `turbo`: doubles cannon fire rate for TURBO_TICKS (10 s); stacks if already active.
 * - `joker`: places a JOKER_SHOTS (20) cannon that hits any color onto the leftmost free slot.
 * Rejected (`blocked`) without stock, outside play, on an empty cell (rocket, decay), when all slots are full (joker),
 * or for non-rocket items (turbo, joker, decay) / during rocket cooldown in `rockets-only` mode.
 */
export function useItem(state: GameState, item: ItemId, target?: Vec3): boolean {
  const infiniteRocket = state.mode === 'rockets-only' && item === 'rocket';
  if (state.mode === 'rockets-only' && item !== 'rocket') {
    state.events.push({ type: 'blocked' });
    return false;
  }
  if (state.status !== 'playing' || (!infiniteRocket && state.inventory[item] <= 0)) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  if (item === 'rocket' || item === 'decay') {
    if (infiniteRocket && state.rocketCooldownTicks > 0) {
      state.events.push({ type: 'blocked' });
      return false;
    }
    const color = target ? state.grid.color(target.x, target.y, target.z) : undefined;
    if (!target || color === undefined) {
      state.events.push({ type: 'blocked' });
      return false;
    }
    if (item === 'decay') {
      state.inventory.decay--;
    } else {
      if (!infiniteRocket) state.inventory.rocket--;
      state.rocketsUsed++;
      if (infiniteRocket) {
        state.rocketCooldownTicks = ROCKET_COOLDOWN_TICKS;
        if (state.rocketPar) state.stars = starsForRockets(state.rocketsUsed, state.rocketPar);
      }
    }
    const voxel: Voxel = { x: target.x, y: target.y, z: target.z, color };
    const projectile: Projectile = {
      kind: item,
      id: state.nextId++,
      slot: -1,
      color,
      target: voxel,
      firedTick: state.tick,
      hitTick: state.tick + ROCKET_TICKS,
    };
    state.projectiles.push(projectile);
    state.reserved.add(state.grid.index(voxel.x, voxel.y, voxel.z));
    state.events.push({ type: item === 'rocket' ? 'rocketLaunch' : 'decayLaunch', projectile });
    return true;
  }
  if (item === 'turbo') {
    state.inventory.turbo--;
    state.turboTicks += TURBO_TICKS;
    state.events.push({ type: 'turboStart', ticks: state.turboTicks });
    return true;
  }
  if (item === 'joker') {
    const slot = firstFreeSlot(state);
    if (slot < 0) {
      state.events.push({ type: 'blocked' });
      return false;
    }
    state.inventory.joker--;
    const cannon: SlotCannon = {
      kind: 'cannon',
      id: state.nextId++,
      color: null,
      shots: JOKER_SHOTS,
      active: false,
      landingTicks: PLACE_TICKS,
      cooldown: 0,
    };
    state.slots[slot] = cannon;
    state.events.push({ type: 'jokerPlace', slot, cannon });
    return true;
  }
  const unhandled: never = item;
  return unhandled;
}

/** Tap on the front waiting row: moves the cannon to the leftmost free slot. */
export function tapFront(state: GameState, column: number): boolean {
  const item = state.rows[0][column];
  const slot = firstFreeSlot(state);
  if (state.status !== 'playing' || !item || slot < 0) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  advanceColumn(state, column);
  state.slots[slot] = { ...item, active: false, landingTicks: PLACE_TICKS, cooldown: 0 };
  state.events.push({ type: 'place', column, slot, cannon: item });
  return true;
}

/** Throw away the cannon on a slot. Costs one star (not below 0). */
export function discard(state: GameState, slot: number): boolean {
  if (state.status !== 'playing' || !state.slots[slot]) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  state.slots[slot] = null;
  if (state.mode !== 'bonus') {
    state.stars = Math.max(0, state.stars - BALANCE.deck.discardStarCost);
  }
  state.events.push({ type: 'discard', slot });
  return true;
}

/** Nearest visible, unreserved cube of `color` (or any color if `null`) to `from` (ties: lower grid index). */
function pickNearestTarget(
  grid: VoxelGrid,
  reserved: ReadonlySet<number>,
  eye: Vec3,
  color: ColorId | null,
  from: Vec3,
): Voxel | null {
  let bestD = Infinity;
  let bestIndex = Infinity;
  let bestX = 0;
  let bestY = 0;
  let bestZ = 0;
  let bestColor: ColorId = 0;
  const sx = grid.size.x;
  const sxz = sx * grid.size.z;
  const fromX = from.x;
  const fromY = from.y;
  const fromZ = from.z;
  const hasReserved = reserved.size > 0;
  const cFrom = color === null ? 0 : color;
  const cTo = color === null ? 5 : color;
  for (let c = cFrom; c <= cTo; c++) {
    const list = grid.surfaceIndices(c as ColorId);
    for (let k = 0; k < list.length; k++) {
      const i = list[k]!;
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      const x = rest - z * sx;
      // Same float evaluation order as before the surface index: (dy² + dz²) + dx².
      const dy = y + 0.5 - fromY;
      const dz = z + 0.5 - fromZ;
      const dx = x + 0.5 - fromX;
      const d = dy * dy + dz * dz + dx * dx;
      if (d > bestD || (d === bestD && i > bestIndex)) continue;
      if (hasReserved && reserved.has(i)) continue;
      if (!isVisible(grid, x, y, z, eye)) continue;
      bestD = d;
      bestIndex = i;
      bestX = x;
      bestY = y;
      bestZ = z;
      bestColor = c as ColorId;
    }
  }
  return bestIndex === Infinity ? null : { x: bestX, y: bestY, z: bestZ, color: bestColor };
}

/**
 * Visible, unreserved cube of `color` (or any color for a joker cannon when `null`)
 * nearest to the slot's cannon at the current rotation, or null.
 */
export function findTarget(state: GameState, slot: number, color: ColorId | null): Voxel | null {
  const { grid, level } = state;
  const eye = cameraInGrid(level.size, state.angle, state.tilt);
  const center = shapeCenter(level.size);
  const off = worldToGridOffset(slotWorldPosition(level, slot), state.angle, state.tilt);
  const from = { x: center.x + off.x, y: center.y + off.y, z: center.z + off.z };
  return pickNearestTarget(grid, state.reserved, eye, color, from);
}

/** Shots still available for a color outside the deck: slots, waiting rows, projectiles in flight. */
function shotsInPlay(state: GameState, color: ColorId): number {
  let n = 0;
  for (const s of state.slots) if (s?.color === color) n += s.shots;
  for (const row of state.rows) for (const r of row) if (r?.color === color) n += r.shots;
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
  if (state.mode === 'rockets-only') return;
  if (
    state.deck.length > 0 &&
    (!state.deckDeferred || visibleColorMask(state.grid, deckColorMask(state.deck), state.tilt) !== 0)
  )
    return;
  const need = state.remaining.map((n, color) =>
    Math.max(0, n - shotsInPlay(state, color as ColorId) - shotsInDeck(state, color as ColorId)),
  );
  if (need.every((n) => n === 0)) return;
  const raw = makeCannons(state, need);
  const cannons = orderDeckBySurface(state.grid, raw, state.tilt);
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
    if (state.rows[1][c]?.color === color) state.rows[1][c] = drawVisibleCannon(state);
    while (state.rows[0][c]?.color === color) advanceColumn(state, c);
  }
}

/**
 * Remove every cube within EXPLOSION_RADIUS of the centre cell, any color. Explodes even if the
 * centre cube itself is already gone. Rockets in removed cubes go into the inventory.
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
  for (const v of removed) {
    grid.remove(v.x, v.y, v.z);
    state.remaining[v.color]!--;
    claimRocket(state, v);
    claimCoin(state, v);
  }
  syncBonusStars(state);
  for (const c of new Set(removed.map((v) => v.color))) if (state.remaining[c] === 0) dropFinishedColor(state, c);
}

/** Marks `voxels` infected at the current tick; they spread within DECAY_RADIUS of `origin`. */
function infect(state: GameState, voxels: Voxel[], origin: Vec3): void {
  const fresh = voxels.filter((v) => !state.infected.has(state.grid.index(v.x, v.y, v.z)));
  if (fresh.length === 0) return;
  for (const v of fresh) state.infected.set(state.grid.index(v.x, v.y, v.z), { voxel: v, origin, tick: state.tick });
  state.events.push({ type: 'infect', voxels: fresh });
}

const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Decay item, once per tick: every DECAY_SPREAD_TICKS after its infection an infected cube infects
 * each cube in its 6-neighbourhood (any color, within DECAY_RADIUS Manhattan of the impact) with
 * chance DECAY_SPREAD_CHANCE via `state.rng`; DECAY_TICKS after its infection it crumbles. Cubes
 * destroyed earlier (shot, explosion) leave the infection without effect.
 */
function updateInfection(state: GameState): void {
  if (state.infected.size === 0) return;
  const { grid } = state;
  const removed: Voxel[] = [];
  // Snapshot: cubes infected during this pass start their own clock next tick.
  for (const [i, inf] of [...state.infected]) {
    const v = inf.voxel;
    if (!grid.has(v.x, v.y, v.z)) {
      state.infected.delete(i);
      continue;
    }
    const age = state.tick - inf.tick;
    if (age > 0 && age % DECAY_SPREAD_TICKS === 0) {
      const caught: Voxel[] = [];
      for (const [dx, dy, dz] of NEIGHBOURS) {
        const x = v.x + dx;
        const y = v.y + dy;
        const z = v.z + dz;
        const color = grid.color(x, y, z);
        if (color === undefined || state.infected.has(grid.index(x, y, z))) continue;
        const o = inf.origin;
        if (Math.abs(x - o.x) + Math.abs(y - o.y) + Math.abs(z - o.z) > DECAY_RADIUS) continue;
        if (state.rng.next() < DECAY_SPREAD_CHANCE) caught.push({ x, y, z, color });
      }
      infect(state, caught, inf.origin);
    }
    // Stays in `infected` until removed below, so later cubes of this pass cannot re-infect it.
    if (age >= DECAY_TICKS) removed.push(v);
  }
  if (removed.length === 0) return;
  const beforeCount = grid.count;
  state.events.push({ type: 'decay', removed });
  for (const v of removed) {
    state.infected.delete(grid.index(v.x, v.y, v.z));
    grid.remove(v.x, v.y, v.z);
    state.remaining[v.color]!--;
    claimRocket(state, v);
    claimCoin(state, v);
  }
  syncBonusStars(state);
  for (const c of new Set(removed.map((v) => v.color))) if (state.remaining[c] === 0) dropFinishedColor(state, c);
  if (state.deckDeferred && grid.count < beforeCount && state.deck.length > 0 && hasEmptyRowCell(state)) fillRows(state);
}

/** Shape angle for rendering, `alpha` = fraction of the next tick (0..1). */
export function shapeAngle(state: GameState, alpha: number): number {
  const spinning = !state.dragging && !state.aiming && state.dragPauseTicks === 0;
  return angleAtTick(state.spinTick + (spinning ? alpha : 0)) + state.dragAngle;
}

/** Ticks the shape stays still after the player releases a drag before automatic carousel spin resumes (2 s). */
export const DRAG_PAUSE_TICKS = BALANCE.timing.dragPauseSeconds * TICK_HZ;

/**
 * Finger on the shape: the automatic spin pauses, `deltaAngle` rotates around the vertical carousel axis (Y),
 * and `deltaTilt` tilts around the horizontal axis (X), clamped to [MIN_TILT, MAX_TILT].
 */
export function dragShape(state: GameState, deltaAngle: number, deltaTilt = 0): void {
  if (state.status !== 'playing') return;
  state.dragging = true;
  state.dragPauseTicks = 0;
  state.dragAngle += deltaAngle;
  state.tilt = clampTilt(state.tilt + deltaTilt);
  state.angle = shapeAngle(state, 0);
}

/** Finger lifted: the shape keeps its angle and tilt, pauses for DRAG_PAUSE_TICKS, then resumes carousel spin. */
export function releaseShape(state: GameState): void {
  if (!state.dragging) return;
  state.dragging = false;
  state.dragPauseTicks = DRAG_PAUSE_TICKS;
  state.angle = shapeAngle(state, 0);
}

/** Aiming an item on (spin pauses, cannons keep firing) or off (spin continues). */
export function setAiming(state: GameState, on: boolean): void {
  state.aiming = on && state.status === 'playing';
}

/** Count how many colors still have at least one cube left. */
function remainingColorCount(remaining: readonly number[]): number {
  let count = 0;
  for (let i = 0; i < remaining.length; i++) {
    if (remaining[i]! > 0) count++;
  }
  return count;
}

/** Advance the simulation by one tick. Input functions may be called between steps. */
export function step(state: GameState): void {
  if (state.status !== 'playing') return;
  state.tick++;
  if (!state.dragging && !state.aiming) {
    if (state.dragPauseTicks > 0) state.dragPauseTicks--;
    else state.spinTick++;
  }
  state.angle = shapeAngle(state, 0);
  const colorsBefore = remainingColorCount(state.remaining);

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
      } else if (p.kind === 'decay' && state.grid.has(x, y, z)) {
        infect(state, [{ x, y, z, color: state.grid.color(x, y, z)! }], p.target);
      } else if (!state.grid.has(x, y, z)) {
        state.events.push({ type: 'fizzle', projectile: p });
      } else {
        state.grid.remove(x, y, z);
        state.remaining[color]!--;
        state.events.push({ type: 'hit', voxel: p.target });
        claimRocket(state, p.target);
        claimCoin(state, p.target);
        syncBonusStars(state);
        if (state.remaining[color] === 0) dropFinishedColor(state, color);
      }
    }
    if (state.deckDeferred && state.grid.count < beforeCount && state.deck.length > 0 && hasEmptyRowCell(state)) {
      fillRows(state);
    }
  }
  updateInfection(state);

  if (
    !state.endspurt &&
    state.allowEndspurt &&
    state.mode !== 'rockets-only' &&
    colorsBefore > 1 &&
    remainingColorCount(state.remaining) === 1
  ) {
    state.endspurt = true;
    state.events.push({ type: 'endspurt' });
  }

  // 2. Landing cannons activate automatically, then active cannons fire.
  const fireRate =
    state.turboTicks > 0 || state.endspurt ? FIRE_SHOTS * BALANCE.timing.turboFireMultiplier : FIRE_SHOTS;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const cannon = state.slots[i];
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
      cannon.cooldown -= fireRate;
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
      color: target.color,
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
  if (state.turboTicks > 0) state.turboTicks--;
  if (state.rocketCooldownTicks > 0) state.rocketCooldownTicks--;

  refillIfNeeded(state);

  if (state.timeLeftTicks !== null) {
    state.timeLeftTicks = Math.max(0, state.timeLeftTicks - 1);
  }

  if (state.grid.count === 0 || (state.timeLeftTicks !== null && state.timeLeftTicks === 0)) {
    state.status = 'won';
    state.events.push({ type: 'win' });
  }
}
