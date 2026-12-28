import { BALANCE } from './balance';
import { floodSameColor } from './flood';
import { pickCellMarks, triggerCellMarks, type CellMarks, type DestroyBatch, type DestroyCause } from './cell-marks';
import { cameraInGrid, clampTilt, shapeCenter, worldToGridOffset } from './camera';
import { voxelDepths, VoxelGrid } from './grid';
import { emptyInventory, ITEMS, type Inventory, type ItemId } from './items';
import { orderPlanningDeck } from './planning-deck';
import { Rng } from './rng';
import type { ColorId, Level, LockedColumnSpec, Vec3, Voxel } from './types';
import { isVisible, VISIBILITY_ANGLES, visibleColorMask } from './visibility';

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

/** Lane layout for levels with `mechanics.slots: 3`. */
export const LANES_3: readonly Lane[] = BALANCE.lanes.positions3;

/** Lanes of a level: `mechanics.slots` picks the layout, default `LANES` (4). */
export function lanesFor(level: Level): readonly Lane[] {
  return level.mechanics?.slots === 3 ? LANES_3 : LANES;
}
/** Base fire rate: 5.2 shots/s = 130 shots per 1500 ticks (at 60 Hz); `fireShotsFor` scales it with level size. */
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
/** Minimum ticks between spore throws in spores-only mode (0.25 s anti-spam cooldown). */
export const SPORE_COOLDOWN_TICKS = Math.round(TICK_HZ * BALANCE.timing.sporeCooldownSeconds);
/** Minimum ticks between net casts in nets-only mode (0.25 s anti-spam cooldown). */
export const NET_COOLDOWN_TICKS = Math.round(TICK_HZ * BALANCE.timing.netCooldownSeconds);
/** Minimum ticks between laser cuts in lasers-only mode (0.25 s anti-spam cooldown). */
export const LASER_COOLDOWN_TICKS = Math.round(TICK_HZ * BALANCE.timing.laserCooldownSeconds);
/** Laser beam radius in cubes (Euclidean distance from cube centre to the view-line ray). */
export const LASER_RADIUS = BALANCE.items.laser.radius;
/** Duration of the Turbo item in ticks (10 s of double fire rate). */
export const TURBO_TICKS = BALANCE.items.turbo.durationSeconds * TICK_HZ;
/** Shots in a Joker-Kanone (hits any color). */
export const JOKER_SHOTS = BALANCE.items.joker.shots;
/** Frost-Bruch: all cubes of the chosen color shatter within this many ticks. */
export const QUAKE_TICKS = Math.round(TICK_HZ * BALANCE.items.quake.durationSeconds);
/** Fischernetz: at most this many cubes per cast (target included). */
export const NET_MAX_CUBES = BALANCE.items.net.maxCubes;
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
/** B1 coin-chain window in ticks (2 s at 60 Hz = 120 ticks). */
export const COIN_CHAIN_TICKS = Math.round(BALANCE.bonus.coinChainWindowSeconds * TICK_HZ);
/** B2 time cube extension in ticks (+5 s = 300 ticks). */
export const TIME_CUBE_TICKS = Math.round(BALANCE.bonus.timeCubeSeconds * TICK_HZ);
/** B2 hard cap for bonus timer in ticks (90 s = 5400 ticks). */
export const MAX_BONUS_TICKS = Math.round(BALANCE.bonus.maxTimeSeconds * TICK_HZ);
/** B3 delay in ticks before a rocket cube hit by an explosion triggers a chain blast (0.2 s = 12 ticks). */
export const CHAIN_ROCKET_TICKS = Math.round(BALANCE.bonus.chainRocketDelaySeconds * TICK_HZ);
/** Sandsturm: calm interval before each storm in ticks (15 s = 900 ticks). */
export const SANDSTORM_INTERVAL_TICKS = Math.round(BALANCE.special.sandstorm.intervalSeconds * TICK_HZ);
/** Sandsturm: duration of each storm in ticks (6 s = 360 ticks). */
export const SANDSTORM_DURATION_TICKS = Math.round(BALANCE.special.sandstorm.durationSeconds * TICK_HZ);
/** Base fire rate of a level in shots per `FIRE_PERIOD_TICKS`: grows linearly with the cube count. */
/** Muschel: ticks a clam stays open per beat. */
export const CLAM_OPEN_TICKS = Math.round(BALANCE.clams.openSeconds * TICK_HZ);
/** Muschel: ticks of one full beat (open + closed). */
export const CLAM_CYCLE_TICKS = CLAM_OPEN_TICKS + Math.round(BALANCE.clams.closedSeconds * TICK_HZ);

/** Muschel: beat offset of the clam at grid index `idx` (derived from the index only, no state). */
export function clamPhase(idx: number): number {
  return (Math.imul(idx + 1, 0x9e3779b1) >>> 0) % CLAM_CYCLE_TICKS;
}

/** Muschel: position of the clam at `idx` inside its beat at `tick`; open while below CLAM_OPEN_TICKS. */
function clamBeat(idx: number, tick: number): number {
  return (tick + clamPhase(idx)) % CLAM_CYCLE_TICKS;
}

/** Muschel: true when the clam at grid index `idx` is open at `tick` (or `idx` holds no clam). */
export function isClamOpen(state: Pick<GameState, 'clamCells' | 'tick'>, idx: number, tick = state.tick): boolean {
  return !state.clamCells.has(idx) || clamBeat(idx, tick) < CLAM_OPEN_TICKS;
}

/** Muschel: clams open at the current tick. */
export function countOpenClams(state: Pick<GameState, 'clamCells' | 'tick'>): number {
  let n = 0;
  for (const idx of state.clamCells) if (isClamOpen(state, idx)) n++;
  return n;
}

/**
 * Muschel: clam cells a cannon must not target now: closed, or closing before a shot fired now
 * lands (PROJECTILE_TICKS later). So a shot never hits a closed clam.
 */
export function unshootableClams(state: Pick<GameState, 'clamCells' | 'tick'>): Set<number> {
  const out = new Set<number>();
  for (const idx of state.clamCells) {
    if (clamBeat(idx, state.tick) + PROJECTILE_TICKS >= CLAM_OPEN_TICKS) out.add(idx);
  }
  return out;
}

export function fireShotsFor(level: Pick<Level, 'voxels'>): number {
  return Math.round(FIRE_SHOTS * (1 + level.voxels.length / BALANCE.timing.fireCubesRef));
}

/** Progress of the Endspurt in 0..1: share of the cubes left at its start that are already gone. */
export function endspurtProgress(state: Pick<GameState, 'endspurt' | 'endspurtCubes' | 'grid'>): number {
  if (!state.endspurt || state.endspurtCubes <= 0) return 0;
  return Math.min(1, Math.max(0, (state.endspurtCubes - state.grid.count) / state.endspurtCubes));
}

/** Carousel speed factor: 1, in the Endspurt rising linearly to `rotationPeriodSeconds / rotationPeriodSecondsEnd`. */
export function spinSpeed(state: Pick<GameState, 'endspurt' | 'endspurtCubes' | 'grid'>): number {
  const max = BALANCE.camera.rotationPeriodSeconds / BALANCE.endspurt.rotationPeriodSecondsEnd;
  return 1 + (max - 1) * endspurtProgress(state);
}

/** Fire-rate factor of the Endspurt: linear from `fireFactorStart` to `fireFactorEnd` (Turbo is not multiplied on top). */
export function endspurtFireFactor(state: Pick<GameState, 'endspurt' | 'endspurtCubes' | 'grid'>): number {
  const { fireFactorStart: a, fireFactorEnd: b } = BALANCE.endspurt;
  return a + (b - a) * endspurtProgress(state);
}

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
  /** Fire cooldown: `FIRE_PERIOD_TICKS` is added after each shot, reduced per tick by the level's fire rate (shots per period); fires when <= 0. */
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
  /** R1: first hit on a two-stage cube recolored it from `voxel.color` to `nextColor` without removing it. */
  | { type: 'stageHit'; voxel: Voxel; nextColor: ColorId }
  /** Frost-Panzer: first hit on an iced cube shattered its ice shell without removing it. */
  | { type: 'iceBreak'; voxel: Voxel }
  /** R2: lock stones for `keyColor` unlocked and vanished after the last cube of `keyColor` was cleared. */
  | { type: 'unlock'; keyColor: ColorId; removed: Voxel[] }
  /** Muschel: these clam cells opened this tick (they can be shot again). */
  | { type: 'clamOpen'; cells: number[] }
  /** Kraftfeld: the generator at `generator` was destroyed, the cubes at `cells` can be shot again. */
  | { type: 'shieldDown'; generator: Voxel; cells: number[] }
  /** R3: locked waiting column opened after the last cube of `keyColor` was cleared. */
  | { type: 'columnUnlock'; column: number; keyColor: ColorId }
  | { type: 'empty'; slot: number }
  | { type: 'discard'; slot: number }
  | { type: 'blocked' }
  | { type: 'refill'; cannons: Cannon[] }
  /** One item left the inventory (never for the infinite item of an item-only mode). Followed by the item's own event. */
  | { type: 'itemUsed'; item: ItemId }
  /** A destroyed cube held an item: it went into the inventory. */
  | { type: 'itemFound'; item: ItemId; voxel: Voxel }
  /** A destroyed cube held a bonus coin or treasure (bonus mode). */
  | { type: 'coinFound'; voxel: Voxel; value?: number; multiplier?: number; treasure?: boolean }
  /** B2: a destroyed time cube extended the bonus timer. */
  | { type: 'timeBonus'; voxel: Voxel; addedTicks: number }
  /** F1: a destroyed resonance cube cleared connected same-color neighbours within Manhattan <= 2. */
  | { type: 'resonance'; center: Voxel; removed: Voxel[] }
  /** F2: a destroyed drill cube bored a horizontal 1x1 tunnel through the shape (any color). */
  | { type: 'drill'; center: Voxel; axis: 'x' | 'z'; start: Vec3; end: Vec3; removed: Voxel[] }
  | { type: 'rocketLaunch'; projectile: Projectile }
  | { type: 'turboStart'; ticks: number }
  | { type: 'jokerPlace'; slot: number; cannon: SlotCannon }
  | { type: 'explosion'; center: Voxel; removed: Voxel[] }
  | { type: 'decayLaunch'; projectile: Projectile }
  /** Umfärber: the waiting cannon at `row`/`column` changed from `from` to `to` (shots unchanged). */
  | { type: 'recolor'; row: 0 | 1; column: number; from: ColorId; to: ColorId }
  /** Traktorstrahl: the cannon on `slot` returned to the end of the deck with its remaining shots. */
  | { type: 'tractor'; slot: number; cannon: Cannon }
  /** Frost-Bruch started: `count` cubes of `color` shatter over `ticks` ticks. */
  | { type: 'quakeStart'; color: ColorId; ticks: number; count: number }
  /** Fischernetz: connected `color` cubes from `center`; `removed` left the grid, `staged` took the hit and stayed (two-stage, ice). */
  | { type: 'net'; center: Voxel; removed: Voxel[]; staged: Voxel[] }
  /** Laser-Schnitt: view-line beam through `target` from `start` to `end` (grid coords), removing every cube within `LASER_RADIUS`. */
  | { type: 'laser'; target: Voxel; start: Vec3; end: Vec3; removed: Voxel[] }
  /** Frost-Bruch: this tick's share of shattered cubes (outside in). */
  | { type: 'quake'; color: ColorId; removed: Voxel[] }
  /** Wüstenwind: these waiting cannons went back to the end of the deck, others moved up. */
  | { type: 'wind'; returned: Cannon[] }
  /** Eiszapfen: fell through the shape on the column of `target` from `start` (top) to `end` (bottom, grid coords). */
  | { type: 'icicle'; target: Voxel; start: Vec3; end: Vec3; removed: Voxel[] }
  /** Flutwelle: washed away the cubes of `layers` layers from `bottom` (grid y) up. */
  | { type: 'wave'; bottom: number; layers: number; removed: Voxel[] }
  /** Cubes caught the decay infection; they crumble DECAY_TICKS later. */
  | { type: 'infect'; voxels: Voxel[] }
  /** Infected cubes crumbled away. */
  | { type: 'decay'; removed: Voxel[] }
  /** A shot (or decay throw) whose target is already gone lands without effect. */
  | { type: 'fizzle'; projectile: Projectile }
  /** Only one cube color remains: cannons automatically fire at turbo rate. */
  | { type: 'endspurt' }
  /** Sandsturm: sandstorm started, hiding cube/projectile/cannon display colors for `ticks`. */
  | { type: 'sandstormStart'; ticks: number }
  /** Sandsturm: sandstorm ended, restoring display colors. */
  | { type: 'sandstormEnd' }
  /** F5 Farb-Combo: placing a cannon reached 2+ simultaneous same-color cannons on slots. */
  | { type: 'colorCombo'; color: ColorId; count: number; multiplier: number }
  | { type: 'win' };

/** A cube infected by the decay item. */
export interface Infection {
  voxel: Voxel;
  /** Impact cell of the decay throw; spread stops at DECAY_RADIUS from here. */
  origin: Vec3;
  /** Tick of infection; the cube crumbles at `tick + DECAY_TICKS`. */
  tick: number;
}

/** B3: a delayed follow-up explosion scheduled when an explosion destroys a rocket cube. */
export interface PendingExplosion {
  center: Voxel;
  /** Simulation tick on which the follow-up explosion fires. */
  tick: number;
}

/** Active B1 coin-chain multiplier (1 when inactive, up to BALANCE.bonus.coinChainMultipliers max). */
export function coinChainMultiplier(state: Pick<GameState, 'coinChainCount' | 'coinChainTicks'>): number {
  if (state.coinChainCount <= 0 || state.coinChainTicks <= 0) return 1;
  const mults = BALANCE.bonus.coinChainMultipliers;
  return mults[Math.min(state.coinChainCount, mults.length) - 1] ?? 1;
}

/** F5 Farb-Combo: number of simultaneous active non-joker cannons of `color` on slots (0 when disabled). */
export function colorComboCountFor(state: Pick<GameState, 'level' | 'slots'>, color: ColorId): number {
  if (!state.level.mechanics?.colorCombo) return 0;
  let count = 0;
  for (const cannon of state.slots) {
    if (cannon?.active && cannon.color === color) count++;
  }
  return count;
}

/** F5 Farb-Combo: fire-rate multiplier for `count` simultaneous same-color cannons (1 below 2). */
export function colorComboMultiplier(count: number): number {
  if (count < 2) return 1;
  const mults = BALANCE.fun.colorComboMultipliers;
  return mults[Math.min(count, mults.length) - 1] ?? 1;
}

/** F5 Farb-Combo: strongest active color combo (>= 2 active same-color cannons on slots), or null if none. */
export function activeColorCombo(state: Pick<GameState, 'level' | 'slots'>): { color: ColorId; count: number; multiplier: number } | null {
  if (!state.level.mechanics?.colorCombo) return null;
  const counts = [0, 0, 0, 0, 0, 0];
  for (const cannon of state.slots) {
    if (cannon?.active && cannon.color !== null) counts[cannon.color]!++;
  }
  let bestColor: ColorId | null = null;
  let bestCount = 1;
  for (let c = 0; c < counts.length; c++) {
    if (counts[c]! > bestCount) {
      bestCount = counts[c]!;
      bestColor = c as ColorId;
    }
  }
  if (bestColor === null) return null;
  return { color: bestColor, count: bestCount, multiplier: colorComboMultiplier(bestCount) };
}

export type ItemOnlyMode = 'rockets-only' | 'spores-only' | 'nets-only' | 'lasers-only';
export type GameMode = 'normal' | ItemOnlyMode | 'bonus';

/** Configuration for an item-only special mode (no cannon deck/board, one infinite item with cooldown & par). */
export interface ItemOnlyModeSpec {
  readonly item: ItemId;
  readonly cooldownTicks: number;
  readonly getCooldown: (state: GameState) => number;
  readonly setCooldown: (state: GameState, ticks: number) => void;
  readonly getUsed: (state: GameState) => number;
  readonly getPar: (state: GameState) => readonly [number, number] | null;
}

export const ITEM_ONLY_MODES: Readonly<Record<ItemOnlyMode, ItemOnlyModeSpec>> = {
  'rockets-only': {
    item: 'rocket',
    cooldownTicks: ROCKET_COOLDOWN_TICKS,
    getCooldown: (s) => s.rocketCooldownTicks,
    setCooldown: (s, t) => {
      s.rocketCooldownTicks = t;
    },
    getUsed: (s) => s.rocketsUsed,
    getPar: (s) => s.rocketPar,
  },
  'spores-only': {
    item: 'decay',
    cooldownTicks: SPORE_COOLDOWN_TICKS,
    getCooldown: (s) => s.sporeCooldownTicks,
    setCooldown: (s, t) => {
      s.sporeCooldownTicks = t;
    },
    getUsed: (s) => s.sporesUsed,
    getPar: (s) => s.sporePar,
  },
  'nets-only': {
    item: 'net',
    cooldownTicks: NET_COOLDOWN_TICKS,
    getCooldown: (s) => s.netCooldownTicks,
    setCooldown: (s, t) => {
      s.netCooldownTicks = t;
    },
    getUsed: (s) => s.netsUsed,
    getPar: (s) => s.netPar,
  },
  'lasers-only': {
    item: 'laser',
    cooldownTicks: LASER_COOLDOWN_TICKS,
    getCooldown: (s) => s.laserCooldownTicks,
    setCooldown: (s, t) => {
      s.laserCooldownTicks = t;
    },
    getUsed: (s) => s.lasersUsed,
    getPar: (s) => s.laserPar,
  },
};

/** True for special modes with no cannon deck/board and one infinite item. */
export function isItemOnlyMode(mode: GameMode): mode is ItemOnlyMode {
  return mode in ITEM_ONLY_MODES;
}

/** Returns the item-only mode spec if `mode` is an item-only mode, otherwise null. */
export function itemOnlySpec(mode: GameMode): ItemOnlyModeSpec | null {
  return isItemOnlyMode(mode) ? ITEM_ONLY_MODES[mode] : null;
}

/** Star rating in item-only modes based on uses vs [3-star max, 2-star max]. */
export function starsForPar(used: number, par: readonly [number, number]): number {
  if (used <= par[0]) return 3;
  if (used <= par[1]) return 2;
  return 1;
}

/** Star rating in rockets-only mode based on rockets launched vs [3-star max, 2-star max]. */
export function starsForRockets(rocketsUsed: number, par: readonly [number, number]): number {
  return starsForPar(rocketsUsed, par);
}

/** Star rating in spores-only mode based on spores thrown vs [3-star max, 2-star max]. */
export function starsForSpores(sporesUsed: number, par: readonly [number, number]): number {
  return starsForPar(sporesUsed, par);
}

/** Star rating in nets-only mode based on nets cast vs [3-star max, 2-star max]. */
export function starsForNets(netsUsed: number, par: readonly [number, number]): number {
  return starsForPar(netsUsed, par);
}

/** Star rating in lasers-only mode based on laser shots vs [3-star max, 2-star max]. */
export function starsForLasers(lasersUsed: number, par: readonly [number, number]): number {
  return starsForPar(lasersUsed, par);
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
  /** Lanes of this run, left to right; `slots` and both `rows` have one entry per lane. */
  readonly lanes: readonly Lane[];
  readonly mode: GameMode;
  readonly rocketPar: readonly [number, number] | null;
  readonly sporePar: readonly [number, number] | null;
  readonly netPar: readonly [number, number] | null;
  readonly laserPar: readonly [number, number] | null;
  tick: number;
  /** Shape rotation around Y in radians (logic angle at the current tick). */
  angle: number;
  /** Vertical tilt around world X in radians (clamped to [MIN_TILT, MAX_TILT]); persists until changed. */
  tilt: number;
  /** Rotation clock in ticks; drives the automatic spin. Paused while held, aiming, or during the post-drag pause. */
  spinTick: number;
  /** Accumulated spin in tick units (advances by `spinSpeed` per spinning tick); the carousel angle derives from it. */
  spinPhase: number;
  /** Base fire rate of this level in shots per `FIRE_PERIOD_TICKS` (see `fireShotsFor`). */
  readonly fireShots: number;
  /** Remaining cube count when the Endspurt started (0 before it). */
  endspurtCubes: number;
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
  /** Grid indices of marked cubes per kind (src/core/cell-marks.ts); a mark acts once when its cube is destroyed. */
  marks: CellMarks;
  /** R1: grid index -> inner ColorId for two-stage cubes (1st hit recolors outer -> inner). */
  innerColors: Map<number, ColorId>;
  /** Frost-Panzer: grid indices of cubes encased in ice (1st hit shatters ice). */
  iceCells: Set<number>;
  /** R2: grid index -> key ColorId for colorless lock stones (vanish when all cubes of keyColor are gone). */
  lockStones: Map<number, ColorId>;
  /** Muschel: grid indices of cubes sitting in clams (open/closed by `isClamOpen`). */
  clamCells: Set<number>;
  /** Kraftfeld: grid index of each shielded cube -> grid index of its generator. Cannons never target these cells. */
  shieldOf: Map<number, number>;
  /** Kraftfeld: grid indices of the generators still standing. */
  shieldGenerators: Set<number>;
  /** R3: currently locked waiting column (null when none or already unlocked). */
  lockedColumn: LockedColumnSpec | null;
  /** Alias for `marks.rocket`: cubes that release a rocket when destroyed. */
  rocketCells: Set<number>;
  /** Alias for `marks.coin`: cubes that release a coin when destroyed (bonus mode). */
  coinCells: Set<number>;
  /** Number of coin units collected during this bonus run (including B1 multipliers and B4 treasure values). */
  bonusCoinsCollected: number;
  /** B1: consecutive coin/treasure pickups within COIN_CHAIN_TICKS (0 when chain expired). */
  coinChainCount: number;
  /** B1: remaining ticks in the active coin-chain window. */
  coinChainTicks: number;
  /** B3: delayed chain-rocket explosions waiting for their trigger tick. */
  pendingExplosions: PendingExplosion[];
  /** Remaining timer ticks in bonus mode (counts down from BONUS_TICKS to 0), null in other modes. */
  timeLeftTicks: number | null;
  /** Sandsturm: true while a sandstorm hides all display colors (gameplay unaffected). */
  sandstormActive: boolean;
  /** Sandsturm: ticks left until storm ends (when active) or starts (when calm); null if disabled. */
  sandstormTicks: number | null;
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
  /** Running Frost-Bruch (null when none): cubes of `color` shatter from outside in, `next` = how many are done. */
  quake: { color: ColorId; startTick: number; voxels: Voxel[]; next: number } | null;
  /** Total rockets launched during this run. */
  rocketsUsed: number;
  /** Remaining anti-spam cooldown ticks before the next rocket can launch in rockets-only mode. */
  rocketCooldownTicks: number;
  /** Total decay/spore throws during this run. */
  sporesUsed: number;
  /** Remaining anti-spam cooldown ticks before the next spore can launch in spores-only mode. */
  sporeCooldownTicks: number;
  /** Total nets cast during this run. */
  netsUsed: number;
  /** Remaining anti-spam cooldown ticks before the next net can cast in nets-only mode. */
  netCooldownTicks: number;
  /** Total laser shots fired during this run. */
  lasersUsed: number;
  /** Remaining anti-spam cooldown ticks before the next laser shot in lasers-only mode. */
  laserCooldownTicks: number;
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
function orderDeckBySurface(grid: VoxelGrid, deck: Cannon[], tilt: number, shielded: ReadonlyMap<number, number>): Cannon[] {
  const visible = visibleColorMask(grid, deckColorMask(deck), tilt, shielded);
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

/**
 * Computes minimum BFS surface depth (from top/side exposed cells) for each color present in `grid`.
 * Exposed colors have depth 0; completely buried inner-shell colors have depth >= 1.
 */
function minColorDepth(grid: VoxelGrid): number[] {
  const { x: sx, y: sy, z: sz } = grid.size;
  const depth = voxelDepths(grid);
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
 * - Standard 4-lane (no lockedColumn): rows[0] = [T, A, A, A], rows[1] = [T, A, A, A], deck[8..9] = [T, T].
 * - 3-lane or lockedColumn: places traps in the leftmost unlocked column (`trapCol`), keeps
 *   `keyColor` cannons in unlocked active columns before trailing traps so attentive/bot play
 *   always unlocks the column without discarding.
 */
function buildStageFront(
  leadActive: Cannon[],
  traps: Cannon[],
  laneCount = SLOT_COUNT,
  lockedColumn: LockedColumnSpec | null = null,
  lockedCards: Cannon[] = [],
): Cannon[] {
  const out: Cannon[] = [];
  let ai = 0;
  let ti = 0;
  const takeT = () => (ti < traps.length ? traps[ti++]! : leadActive[ai++]!);
  const takeA = () => (ai < leadActive.length ? leadActive[ai++]! : traps[ti++]!);
  if (laneCount === SLOT_COUNT && !lockedColumn) {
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

  const lockedCol = lockedColumn ? lockedColumn.column : -1;
  const keyColor = lockedColumn ? lockedColumn.keyColor : -1;
  const trapCol = lockedCol === 0 ? 1 : 0;

  // Partition active cannons: key-color first (unlocked columns only), non-key second.
  const keyActive: Cannon[] = [];
  const otherActive: Cannon[] = [];
  for (const c of leadActive) {
    if (c.color === keyColor) keyActive.push(c);
    else otherActive.push(c);
  }
  let ki = 0;
  let oi = 0;
  let li = 0;
  const takeKeyOrActive = () => (ki < keyActive.length ? keyActive[ki++]! : oi < otherActive.length ? otherActive[oi++]! : traps[ti++]!);
  const takeLocked = () => (li < lockedCards.length ? lockedCards[li++]! : oi < otherActive.length ? otherActive[oi++]! : traps[ti++]!);

  // Fill row 0 and row 1 (2 * laneCount cards): trapCol gets traps, lockedCol gets deeper-shell
  // lockedCards (so no outer-shell color is trapped behind the lock), remaining unlocked columns
  // get key-color cannons first, then other active cannons.
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < laneCount; col++) {
      if (ki >= keyActive.length && oi >= otherActive.length && ti >= traps.length && li >= lockedCards.length) break;
      if (col === trapCol) out.push(ti < traps.length ? traps[ti++]! : takeKeyOrActive());
      else if (col === lockedCol) out.push(takeLocked());
      else out.push(takeKeyOrActive());
    }
  }
  // When only 1 unlocked active column exists (3 lanes + locked column), put all outer-shell active
  // cannons ahead of trailing traps so clearing keyColor (and any outer color occluding it) never stalls.
  if (lockedColumn && laneCount - 2 <= 1) {
    while (ki < keyActive.length) out.push(keyActive[ki++]!);
    while (oi < otherActive.length) out.push(otherActive[oi++]!);
  }
  while (ti < traps.length) out.push(traps[ti++]!);
  while (li < lockedCards.length) out.push(lockedCards[li++]!);
  while (ki < keyActive.length) out.push(keyActive[ki++]!);
  while (oi < otherActive.length) out.push(otherActive[oi++]!);
  return out;
}

/**
 * Orders a puzzle deck shell by shell from outside in, mixing deeper-shell trap cannons into
 * the front of each stage while keeping the rest of the stage's cannons reachable without discards.
 */
function orderPuzzleDeck(grid: VoxelGrid, deck: Cannon[], laneCount = SLOT_COUNT, lockedColumn: LockedColumnSpec | null = null): Cannon[] {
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
    const maxTraps = s === 0 ? Math.min(MAX_STAGE_TRAPS, laneCount) : 0;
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
    if (s === 0 && (laneCount !== SLOT_COUNT || lockedColumn !== null)) {
      let lockedCards: Cannon[] = [];
      if (lockedColumn && restDeeper.length > 0) {
        // Reserve 2 shallowest deeper-shell cannons for the locked column so no outer-shell
        // color is trapped behind the lock and the unlocked column immediately becomes useful.
        const shallowestFirst = [...restDeeper].sort((a, b) => minD[a.color]! - minD[b.color]!);
        const pickedLocked = new Set(shallowestFirst.slice(0, 2));
        lockedCards = restDeeper.filter((c) => pickedLocked.has(c));
        restDeeper = restDeeper.filter((c) => !pickedLocked.has(c));
      }
      const lead = lockedColumn
        ? [...active.filter((c) => c.color === lockedColumn.keyColor), ...active.filter((c) => c.color !== lockedColumn.keyColor)]
        : active;
      const leadCount = lockedColumn
        ? laneCount - 2 <= 1
          ? lead.length
          : Math.max(STAGE_LEAD_ACTIVE, lead.filter((c) => c.color === lockedColumn.keyColor).length + 2)
        : Math.min(active.length, STAGE_LEAD_ACTIVE);
      const clampedLead = Math.min(lead.length, leadCount);
      result.push(...buildStageFront(lead.slice(0, clampedLead), traps, laneCount, lockedColumn, lockedCards));
      result.push(...lead.slice(clampedLead));
    } else {
      const leadCount = Math.min(active.length, STAGE_LEAD_ACTIVE);
      result.push(...buildStageFront(active.slice(0, leadCount), traps));
      result.push(...active.slice(leadCount));
    }
    remaining = restDeeper;
  }
  result.push(...remaining);
  return result;
}

/** The shuffled and ordered deck of a fresh game: exactly one shot per cube (issue #42); discards come back via refillIfNeeded. */
function startDeck(state: GameState): Cannon[] {
  const { grid, level } = state;
  const cannons = makeCannons(state, shotsNeeded(state));
  if (level.planningDeck) return orderPlanningDeck(cannons, minColorDepth(grid), level.planningDeck);
  if (level.kind !== 'puzzle') return orderDeckBySurface(grid, cannons, 0, state.shieldOf);
  return orderPuzzleDeck(grid, cannons, state.lanes.length, state.lockedColumn);
}

export interface PresetCannonSpec {
  color: ColorId;
  shots: number;
}

export interface CreateGameOptions {
  /** Base fire rate in shots per `FIRE_PERIOD_TICKS`; default `fireShotsFor(level)`. */
  fireShots?: number;
  /** Fixed deck of cannons dealt in exact order (no shuffle/reordering), e.g. for tutorial levels. */
  presetDeck?: readonly PresetCannonSpec[];
  /** Game mode: 'normal' (default), 'rockets-only', 'spores-only', 'nets-only', or 'bonus'. */
  mode?: GameMode;
  /** Maximum rockets launched for [3 stars, 2 stars] in 'rockets-only' mode; above yields 1 star. */
  rocketPar?: readonly [number, number];
  /** Maximum spores thrown for [3 stars, 2 stars] in 'spores-only' mode; above yields 1 star. */
  sporePar?: readonly [number, number];
  /** Maximum nets cast for [3 stars, 2 stars] in 'nets-only' mode; above yields 1 star. */
  netPar?: readonly [number, number];
  /** Maximum laser shots for [3 stars, 2 stars] in 'lasers-only' mode; above yields 1 star. */
  laserPar?: readonly [number, number];
  /** Optional uint32 seed overriding level.seed for deck shuffling and rocket cubes (e.g. PvP match seed). */
  seed?: number;
  /** Enable automatic Endspurt turbo on the last remaining color (default true except rockets-only; false in PvP). */
  allowEndspurt?: boolean;
}

/**
 * R1: deterministically picks two-stage cubes (outer color A -> inner color B on first hit).
 * Restricted to cells within `BALANCE.twoStage.maxDepth` whose inner color B has `minD[B] >= minD[A]`,
 * so puzzle decks never receive excess outer-shell cannons waiting for deeper shells.
 */
function pickInnerColors(level: Level, grid: VoxelGrid, seed: number): Map<number, ColorId> {
  const out = new Map<number, ColorId>();
  if (!level.mechanics?.twoStage) return out;
  const depth = voxelDepths(grid);
  const minD = minColorDepth(grid);
  const present: ColorId[] = [];
  for (let c = 0; c < 6; c++) if (minD[c]! < Infinity) present.push(c as ColorId);
  if (present.length < 2) return out;

  const { ratio, maxDepth } = BALANCE.twoStage;
  const rng = new Rng((seed ^ 0x257a6e) >>> 0);
  const { x: sx, y: sy, z: sz } = grid.size;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const outer = grid.color(x, y, z);
        if (outer === undefined) continue;
        const idx = grid.index(x, y, z);
        const d = depth[idx]!;
        if (d < 0 || d > maxDepth) continue;
        const candidates = present.filter((b) => b !== outer && minD[b]! >= minD[outer]!);
        if (candidates.length === 0) continue;
        if (rng.next() < ratio) {
          out.set(idx, candidates[rng.int(0, candidates.length - 1)]!);
        }
      }
    }
  }
  return out;
}

/** Frost-Panzer: marks all outer-shell (top/side exposed) cubes as encased in ice. */
function pickIceCells(level: Level, grid: VoxelGrid): Set<number> {
  const out = new Set<number>();
  if (!level.mechanics?.frostShell) return out;
  const { x: sx, y: sy, z: sz } = grid.size;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (grid.color(x, y, z) !== undefined && grid.isExposed(x, y, z)) out.add(grid.index(x, y, z));
      }
    }
  }
  return out;
}

/**
 * R2: deterministically converts selected non-key cubes into colorless lock stones keyed to an
 * exposed outer color (`keyColor`), protecting the deepest core color (`protectedColor`) and
 * showing a visible stone crown on the outer surface so the required order is immediately clear.
 * Updates `grid` (via `setStone`) and decrements `remaining` so stones never enter the cannon deck.
 */
function pickLockStones(level: Level, grid: VoxelGrid, remaining: number[]): Map<number, ColorId> {
  const stones = new Map<number, ColorId>();
  if (!level.mechanics?.lockStones) return stones;
  const { x: sx, y: sy, z: sz } = grid.size;
  const depth = voxelDepths(grid);
  const minD = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
  const maxD = [-1, -1, -1, -1, -1, -1];
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const c = grid.color(x, y, z);
        if (c === undefined) continue;
        const d = depth[grid.index(x, y, z)]!;
        if (d < 0) continue;
        if (d < minD[c]!) minD[c] = d;
        if (d > maxD[c]!) maxD[c] = d;
      }
    }
  }

  const present: ColorId[] = [];
  for (let c = 0; c < 6; c++) if (remaining[c]! > 0) present.push(c as ColorId);
  const exposed = present.filter((c) => minD[c] === 0);
  if (present.length < 3 || exposed.length === 0) return stones;

  // Key color: exposed color with shallowest max depth (so key cubes are never buried behind stones).
  exposed.sort((a, b) => maxD[a]! - maxD[b]! || remaining[a]! - remaining[b]! || a - b);
  const keyColor = exposed[0]!;

  // Protected color: deepest non-key color (core).
  const others = present.filter((c) => c !== keyColor);
  others.sort((a, b) => minD[b]! - minD[a]! || maxD[b]! - maxD[a]! || remaining[a]! - remaining[b]! || a - b);
  const protectedColor = others[0]!;

  // Avoid converting cells that sit directly outside a deeper key-color cube (prevents key deadlock).
  const keyGuard = new Set<number>();
  if (maxD[keyColor]! >= 1) {
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          if (grid.color(x, y, z) !== keyColor) continue;
          const kd = depth[grid.index(x, y, z)]!;
          if (kd < 1) continue;
          for (const [dx, dy, dz] of NEIGHBOURS) {
            const nx = x + dx;
            const ny = y + dy;
            const nz = z + dz;
            if (!grid.inBounds(nx, ny, nz)) continue;
            const nIdx = grid.index(nx, ny, nz);
            if (depth[nIdx]! >= 0 && depth[nIdx]! < kd) keyGuard.add(nIdx);
          }
        }
      }
    }
  }

  const minKeep = BALANCE.lockStones.minColorRemaining;
  const convertedOrigColor = new Map<number, ColorId>();
  const tryConvert = (x: number, y: number, z: number): boolean => {
    const c = grid.color(x, y, z);
    if (c === undefined || c === keyColor || c === protectedColor) return false;
    const idx = grid.index(x, y, z);
    if (stones.has(idx) || keyGuard.has(idx)) return false;
    if (remaining[c]! <= minKeep) return false;
    grid.setStone(x, y, z);
    remaining[c]!--;
    stones.set(idx, keyColor);
    convertedOrigColor.set(idx, c);
    return true;
  };

  // Phase A: shield shell — 6-neighbours of the protected core color become lock stones.
  const shieldSet = new Set<number>();
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (grid.color(x, y, z) !== protectedColor) continue;
        for (const [dx, dy, dz] of NEIGHBOURS) {
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          if (!grid.inBounds(nx, ny, nz)) continue;
          const nc = grid.color(nx, ny, nz);
          if (nc === undefined || nc === protectedColor || nc === keyColor) continue;
          shieldSet.add(grid.index(nx, ny, nz));
        }
      }
    }
  }
  const sxz = sx * sz;
  for (const idx of [...shieldSet].sort((a, b) => a - b)) {
    const y = (idx / sxz) | 0;
    const rest = idx - y * sxz;
    const z = (rest / sx) | 0;
    const x = rest - z * sx;
    tryConvert(x, y, z);
  }

  // Phase B: ensure lock stones are clearly visible on the outer surface (depth 0) from tick 0.
  let surfaceStones = 0;
  for (const idx of stones.keys()) if (depth[idx] === 0) surfaceStones++;
  if (surfaceStones < BALANCE.lockStones.minSurfaceStones) {
    const cx = (sx - 1) / 2;
    const cz = (sz - 1) / 2;
    const candidates: { x: number; y: number; z: number; idx: number; dist: number }[] = [];
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          const idx = grid.index(x, y, z);
          if (depth[idx] !== 0 || stones.has(idx) || keyGuard.has(idx)) continue;
          const c = grid.color(x, y, z);
          if (c === undefined || c === keyColor || c === protectedColor) continue;
          const dx = x - cx;
          const dz = z - cz;
          candidates.push({ x, y, z, idx, dist: dx * dx + dz * dz });
        }
      }
    }
    candidates.sort((a, b) => b.y - a.y || a.dist - b.dist || a.idx - b.idx);
    const targetSurface = Math.min(
      BALANCE.lockStones.maxSurfaceStones,
      Math.max(BALANCE.lockStones.minSurfaceStones, Math.round(candidates.length * 0.2)),
    );
    for (const c of candidates) {
      if (surfaceStones >= targetSurface) break;
      if (tryConvert(c.x, c.y, c.z)) surfaceStones++;
    }
  }

  // Phase C: deadlock safety check — every keyColor cube must remain reachable from outside without crossing stones.
  if (maxD[keyColor]! >= 1 && stones.size > 0) {
    const total = sx * sy * sz;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < total; i++) {
      if (depth[i] === 0 && !stones.has(i)) {
        visited[i] = 1;
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const cur = queue[head++]!;
      const y = (cur / sxz) | 0;
      const rest = cur - y * sxz;
      const z = (rest / sx) | 0;
      const x = rest - z * sx;
      for (const [dx, dy, dz] of NEIGHBOURS) {
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (!grid.inBounds(nx, ny, nz) || !grid.has(nx, ny, nz)) continue;
        const nIdx = grid.index(nx, ny, nz);
        if (visited[nIdx] || stones.has(nIdx)) continue;
        visited[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
    for (let i = 0; i < total; i++) {
      if (visited[i]) continue;
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      const x = rest - z * sx;
      if (grid.color(x, y, z) !== keyColor) continue;
      // Unreachable keyColor cube: revert adjacent stones so keyColor is guaranteed reachable.
      for (const [dx, dy, dz] of NEIGHBOURS) {
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (!grid.inBounds(nx, ny, nz)) continue;
        const nIdx = grid.index(nx, ny, nz);
        const orig = convertedOrigColor.get(nIdx);
        if (orig !== undefined && stones.delete(nIdx)) {
          grid.set(nx, ny, nz, orig);
          remaining[orig]!++;
        }
      }
    }
  }

  return stones;
}

/**
 * Muschel: picks surface cubes (never lock stones) that sit in clams, deterministically via `Rng`
 * from the level seed. About one clam per `BALANCE.clams.cubesPerClam` cubes, clamped to min..max.
 */
function pickClamCells(level: Level, grid: VoxelGrid, seed: number): Set<number> {
  const out = new Set<number>();
  if (!level.mechanics?.clams) return out;
  const candidates: number[] = [];
  const { x: sx, y: sy, z: sz } = grid.size;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (grid.color(x, y, z) !== undefined && grid.isExposed(x, y, z)) candidates.push(grid.index(x, y, z));
      }
    }
  }
  const { cubesPerClam, min, max } = BALANCE.clams;
  const want = Math.min(candidates.length, max, Math.max(min, Math.round(grid.count / cubesPerClam)));
  const rng = new Rng((seed ^ 0xc1a3c1a3) >>> 0);
  rng.shuffle(candidates);
  for (let k = 0; k < want; k++) out.add(candidates[k]!);
  return out;
}

/**
 * Kraftfeld: picks the generators and their fields, deterministically via `Rng` from the level seed.
 * Candidates are plain surface cubes (no lock stone, mark, clam, ice or second stage) visible from
 * enough camera angles; shuffled, then taken in order while more than two radii apart, so no generator
 * ever sits in another field. The field holds every cube within the radius of its generator.
 */
function pickShields(
  level: Level,
  grid: VoxelGrid,
  seed: number,
  taken: readonly { has(i: number): boolean }[],
): { shieldOf: Map<number, number>; shieldGenerators: Set<number> } {
  const shieldOf = new Map<number, number>();
  const shieldGenerators = new Set<number>();
  if (!level.mechanics?.shields) return { shieldOf, shieldGenerators };
  const { cubesPerGenerator, min, max, radius, minVisibleAngles } = BALANCE.shields;
  const eyes = Array.from({ length: VISIBILITY_ANGLES }, (_, k) => cameraInGrid(grid.size, (k * 2 * Math.PI) / VISIBILITY_ANGLES, 0));
  const visibleEnough = (x: number, y: number, z: number): boolean => {
    let n = 0;
    for (const eye of eyes) if (isVisible(grid, x, y, z, eye) && ++n >= minVisibleAngles) return true;
    return false;
  };
  const candidates: Vec3[] = [];
  const { x: sx, y: sy, z: sz } = grid.size;
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        if (grid.color(x, y, z) === undefined || !grid.isExposed(x, y, z)) continue;
        const i = grid.index(x, y, z);
        if (!taken.some((t) => t.has(i)) && visibleEnough(x, y, z)) candidates.push({ x, y, z });
      }
    }
  }
  new Rng((seed ^ 0x5f1e1d) >>> 0).shuffle(candidates);
  const want = Math.min(max, Math.max(min, Math.round(grid.count / cubesPerGenerator)));
  const chosen: Vec3[] = [];
  for (const c of candidates) {
    if (chosen.length >= want) break;
    if (chosen.every((o) => (o.x - c.x) ** 2 + (o.y - c.y) ** 2 + (o.z - c.z) ** 2 > (2 * radius) ** 2)) chosen.push(c);
  }
  for (const g of chosen) {
    const generator = grid.index(g.x, g.y, g.z);
    shieldGenerators.add(generator);
    for (let y = g.y - radius; y <= g.y + radius; y++) {
      for (let z = g.z - radius; z <= g.z + radius; z++) {
        for (let x = g.x - radius; x <= g.x + radius; x++) {
          const d = (x - g.x) ** 2 + (y - g.y) ** 2 + (z - g.z) ** 2;
          // `color` is undefined outside the grid, on empty cells and on lock stones.
          if (d === 0 || d > radius * radius || grid.color(x, y, z) === undefined) continue;
          shieldOf.set(grid.index(x, y, z), generator);
        }
      }
    }
  }
  return { shieldOf, shieldGenerators };
}

export function createGame(level: Level, opts?: CreateGameOptions): GameState {
  const mode: GameMode = opts?.mode ?? (level.kind === 'bonus' ? 'bonus' : 'normal');
  const rocketPar = opts?.rocketPar ?? null;
  const sporePar = opts?.sporePar ?? null;
  const netPar = opts?.netPar ?? null;
  const laserPar = opts?.laserPar ?? null;
  if (isItemOnlyMode(mode) && opts?.presetDeck) {
    throw new RangeError(`presetDeck cannot be combined with ${mode} mode`);
  }
  if (opts?.seed !== undefined && (!Number.isInteger(opts.seed) || opts.seed < 0 || opts.seed > 0xffffffff)) {
    throw new RangeError(`seed must be a uint32 integer, got ${opts.seed}`);
  }
  // A planning deck is picked for exactly this level: cannon sizes, inner colors and clams must match it.
  const seed = level.planningDeck ? level.seed : (opts?.seed ?? level.seed);
  const grid = VoxelGrid.fromLevel(level);
  const remaining = [0, 0, 0, 0, 0, 0];
  for (const v of level.voxels) remaining[v.color]!++;
  const lockStones = pickLockStones(level, grid, remaining);
  const marks = pickCellMarks(level, grid, seed, mode, lockStones.size > 0 ? new Set(lockStones.keys()) : undefined);
  const innerColors = pickInnerColors(level, grid, seed);
  const iceCells = pickIceCells(level, grid);
  const clamCells = pickClamCells(level, grid, seed);
  const { shieldOf, shieldGenerators } = pickShields(level, grid, seed, [...Object.values(marks), clamCells, iceCells, innerColors]);
  const lanes = lanesFor(level);
  const lockedSpec = level.mechanics?.lockedColumn;
  if (lockedSpec && (!Number.isInteger(lockedSpec.column) || lockedSpec.column < 0 || lockedSpec.column >= lanes.length)) {
    throw new RangeError(`lockedColumn.column ${lockedSpec.column} outside 0..${lanes.length - 1}`);
  }
  const lockedColumn: LockedColumnSpec | null =
    !isItemOnlyMode(mode) && lockedSpec && remaining[lockedSpec.keyColor]! > 0
      ? { column: lockedSpec.column, keyColor: lockedSpec.keyColor }
      : null;
  const state: GameState = {
    level,
    lanes,
    mode,
    rocketPar,
    sporePar,
    netPar,
    laserPar,
    tick: 0,
    angle: 0,
    tilt: 0,
    spinTick: 0,
    spinPhase: 0,
    fireShots: opts?.fireShots ?? fireShotsFor(level),
    endspurtCubes: 0,
    dragAngle: 0,
    dragging: false,
    dragPauseTicks: 0,
    aiming: false,
    grid,
    remaining,
    slots: Array<SlotCannon | null>(lanes.length).fill(null),
    rows: [Array<Cannon | null>(lanes.length).fill(null), Array<Cannon | null>(lanes.length).fill(null)],
    deck: [],
    deckDeferred: false,
    marks,
    innerColors,
    iceCells,
    lockStones,
    clamCells,
    shieldOf,
    shieldGenerators,
    lockedColumn,
    get rocketCells() {
      return this.marks.rocket;
    },
    set rocketCells(cells: Set<number>) {
      this.marks.rocket = cells;
    },
    get coinCells() {
      return this.marks.coin;
    },
    set coinCells(cells: Set<number>) {
      this.marks.coin = cells;
    },
    bonusCoinsCollected: 0,
    coinChainCount: 0,
    coinChainTicks: 0,
    pendingExplosions: [],
    timeLeftTicks: mode === 'bonus' ? BONUS_TICKS : null,
    sandstormActive: false,
    sandstormTicks: level.mechanics?.sandstorm ? SANDSTORM_INTERVAL_TICKS : null,
    inventory: emptyInventory(),
    turboTicks: 0,
    endspurt: false,
    allowEndspurt: !isItemOnlyMode(mode) && (opts?.allowEndspurt ?? true),
    infected: new Map(),
    quake: null,
    rocketsUsed: 0,
    rocketCooldownTicks: 0,
    sporesUsed: 0,
    sporeCooldownTicks: 0,
    netsUsed: 0,
    netCooldownTicks: 0,
    lasersUsed: 0,
    laserCooldownTicks: 0,
    projectiles: [],
    reserved: new Set(),
    stars: mode === 'bonus' ? 0 : START_STARS,
    status: 'playing',
    events: [],
    nextId: 1,
    rng: new Rng(seed),
  };
  if (isItemOnlyMode(mode)) {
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
    state.deck = startDeck(state);
  }
  fillRows(state);
  return state;
}

/**
 * World position of a lane's cannon relative to the shape centre: below the shape,
 * towards the camera, swung around the vertical axis by the lane's yaw.
 */
export function slotWorldPosition(level: Level, slot: number, lanes: readonly Lane[] = LANES): Vec3 {
  const lane = lanes[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  const m = Math.max(level.size.x, level.size.y, level.size.z);
  return rotateY({ x: lane.x * m, y: -m * 0.9, z: m * 0.8 }, lane.yaw);
}

/**
 * UI tilt of a lane's column in degrees (CSS rotate, clockwise positive), derived from its yaw.
 * A lane swung left (yaw < 0) sits left of the shape, so its barrel turns clockwise towards it.
 */
export const LANE_TILT_DEG_PER_RAD = 16;
export function laneTiltDeg(slot: number, lanes: readonly Lane[] = LANES): number {
  const lane = lanes[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  return lane.yaw === 0 ? 0 : -lane.yaw * LANE_TILT_DEG_PER_RAD;
}

/**
 * UI pose of a lane's column for the half-circle look: swung lanes stand forward (lifted towards
 * the shape), central lanes stand back (lower, slightly smaller). Scales with |yaw| / max |yaw|.
 */
export const LANE_ARC_LIFT_PX = 26;
export const LANE_ARC_BACK_SCALE = 0.92;
export function laneArc(slot: number, lanes: readonly Lane[] = LANES): { liftPx: number; scale: number } {
  const lane = lanes[slot];
  if (!lane) throw new Error(`no lane ${slot}`);
  const maxYaw = Math.max(...lanes.map((l) => Math.abs(l.yaw)));
  const t = maxYaw > 0 ? Math.abs(lane.yaw) / maxYaw : 0;
  return { liftPx: LANE_ARC_LIFT_PX * t, scale: LANE_ARC_BACK_SCALE + (1 - LANE_ARC_BACK_SCALE) * t };
}

/** Rotate a point around the vertical axis through the shape centre (same sense as lane yaw). */
export function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: c * v.x + s * v.z, y: v.y, z: -s * v.x + c * v.z };
}

/** True when waiting column `column` is currently locked by R3 (`state.lockedColumn`). */
export function isColumnLocked(state: Pick<GameState, 'lockedColumn'>, column: number): boolean {
  return state.lockedColumn !== null && state.lockedColumn.column === column;
}

/** True when waiting cannons in the back row (row 1) are hidden ("?") in this level. */
export function isBackRowHidden(state: Pick<GameState, 'level'>): boolean {
  return state.level.mechanics?.hiddenBackRow === true;
}

/** True when the waiting cannon at `(row, column)` is currently hidden ("?"). Front row (row 0) is never hidden. */
export function isWaitingCannonHidden(state: Pick<GameState, 'level' | 'rows'>, row: 0 | 1, column: number): boolean {
  return row === 1 && isBackRowHidden(state) && state.rows[1][column] !== null;
}

/**
 * Draws the next cannon from `state.deck` whose color has at least one visible cube.
 * Hidden-color cannons are rotated to the back of the deck (preserving deterministic FIFO order
 * without clumping at the front) until their color becomes visible.
 * When `column` is locked by R3, cannons of `lockedColumn.keyColor` are skipped so the key color
 * is never trapped in the locked column.
 */
function drawVisibleCannon(state: GameState, knownVisibleMask?: number, column?: number): Cannon | null {
  const len = state.deck.length;
  if (len === 0) return null;
  const forbiddenColor = column !== undefined && isColumnLocked(state, column) ? state.lockedColumn!.keyColor : -1;
  if (state.level.kind === 'puzzle') {
    if (forbiddenColor < 0) return state.deck.shift()!;
    const idx = state.deck.findIndex((c) => c.color !== forbiddenColor);
    return idx >= 0 ? state.deck.splice(idx, 1)[0]! : null;
  }
  let visible = knownVisibleMask ?? -1;
  for (let i = 0; i < len; i++) {
    const c = state.deck[0]!;
    if (c.color === forbiddenColor) {
      state.deck.push(state.deck.shift()!);
      continue;
    }
    const bit = 1 << c.color;
    if (visible < 0) {
      if (visibleColorMask(state.grid, bit, state.tilt, state.shieldOf) !== 0) return state.deck.shift()!;
      visible = visibleColorMask(state.grid, deckColorMask(state.deck) & ~bit, state.tilt, state.shieldOf);
    }
    if ((visible & bit) !== 0) return state.deck.shift()!;
    state.deck.push(state.deck.shift()!);
  }
  if (forbiddenColor < 0) state.deckDeferred = true;
  return null;
}

function hasEmptyRowCell(state: GameState): boolean {
  for (const row of state.rows) {
    for (let c = 0; c < row.length; c++) if (row[c] === null) return true;
  }
  return false;
}

/** Fill gaps from the deck: front row left to right first, then the back row. */
function fillRows(state: GameState, skipLocked = false): void {
  const mask =
    state.level.kind !== 'puzzle' && state.deck.length > 0
      ? visibleColorMask(state.grid, deckColorMask(state.deck), state.tilt, state.shieldOf)
      : 0;
  for (const row of state.rows) {
    for (let c = 0; c < row.length; c++) {
      if (skipLocked && isColumnLocked(state, c)) continue;
      row[c] ??= drawVisibleCannon(state, mask, c);
    }
  }
  if (state.deck.length === 0 || !hasEmptyRowCell(state)) state.deckDeferred = false;
}

function advanceColumn(state: GameState, column: number): void {
  state.rows[0][column] = state.rows[1][column] ?? null;
  state.rows[1][column] = drawVisibleCannon(state, undefined, column);
  // Front empty but back filled can only happen if the back was empty before: pull again.
  if (!state.rows[0][column] && state.rows[1][column]) advanceColumn(state, column);
}

/** R3: unlocks the locked waiting column once all cubes of its key color are cleared. */
function unlockColumnForColor(state: GameState, keyColor: ColorId): void {
  if (!state.lockedColumn || state.lockedColumn.keyColor !== keyColor) return;
  const { column } = state.lockedColumn;
  state.lockedColumn = null;
  state.events.push({ type: 'columnUnlock', column, keyColor });
  if (state.deck.length > 0 && hasEmptyRowCell(state)) fillRows(state);
}

/** R2: unlocks and removes all lock stones keyed to `keyColor` once that color is completely gone. */
function unlockStonesForColor(state: GameState, keyColor: ColorId): void {
  if (state.lockStones.size === 0) return;
  const { grid } = state;
  const sx = grid.size.x;
  const sxz = sx * grid.size.z;
  const unlocked: { idx: number; voxel: Voxel }[] = [];
  for (const [idx, kColor] of state.lockStones) {
    if (kColor !== keyColor) continue;
    const y = (idx / sxz) | 0;
    const rest = idx - y * sxz;
    const z = (rest / sx) | 0;
    const x = rest - z * sx;
    if (grid.isStone(x, y, z)) {
      unlocked.push({ idx, voxel: { x, y, z, color: keyColor } });
    } else {
      state.lockStones.delete(idx);
    }
  }
  if (unlocked.length === 0) return;
  unlocked.sort((a, b) => a.idx - b.idx);
  const removed = unlocked.map((u) => u.voxel);
  state.events.push({ type: 'unlock', keyColor, removed });
  destroyCubes(state, removed, 'unlock');
}

/**
 * The single way cubes leave the grid (shot, explosion, decay, unlock): removes them, runs their
 * cell-mark effects, updates bonus stars, drops finished color cannons and unlocks lock stones.
 * Cubes already gone are skipped. Callers push their own event (`hit`, `explosion`, `decay`, `unlock`) before.
 */
export function destroyCubes(state: GameState, voxels: readonly Voxel[], cause: DestroyCause = 'shot'): void {
  const { grid } = state;
  const batch: DestroyBatch = { coinChainStepped: false };
  const touchedColors = new Set<ColorId>();
  for (const v of voxels) {
    const idx = grid.index(v.x, v.y, v.z);
    if (grid.isStone(v.x, v.y, v.z)) {
      // Lock stones are immune to shots/explosions/decay; they only leave when unlocked.
      if (cause !== 'unlock') continue;
      grid.remove(v.x, v.y, v.z);
      state.lockStones.delete(idx);
      continue;
    }
    // A mark effect earlier in this batch (or a nested call) may already have removed it.
    const liveColor = grid.color(v.x, v.y, v.z);
    if (liveColor === undefined) continue;
    grid.remove(v.x, v.y, v.z);
    state.remaining[liveColor]!--;
    touchedColors.add(liveColor);
    const inner = state.innerColors.get(idx);
    if (inner !== undefined) {
      state.innerColors.delete(idx);
      touchedColors.add(inner);
    }
    state.iceCells.delete(idx);
    state.clamCells.delete(idx);
    releaseShield(state, idx, { x: v.x, y: v.y, z: v.z, color: liveColor });
    triggerCellMarks(state, idx, { x: v.x, y: v.y, z: v.z, color: liveColor }, cause, batch);
  }
  syncBonusStars(state);
  const need = activeColorCounts(state);
  for (const c of touchedColors) {
    if (need[c] === 0) finishColor(state, c);
  }
}

/** Kraftfeld: a destroyed generator takes its whole field with it, a destroyed field cube only its own entry. */
function releaseShield(state: GameState, idx: number, voxel: Voxel): void {
  if (!state.shieldGenerators.delete(idx)) {
    state.shieldOf.delete(idx);
    return;
  }
  const cells: number[] = [];
  for (const [cell, generator] of state.shieldOf) if (generator === idx) cells.push(cell);
  for (const cell of cells) state.shieldOf.delete(cell);
  state.events.push({ type: 'shieldDown', generator: voxel, cells });
}

/** Outcome of one hit on a cube (`strikeCube`). */
type StrikeResult = 'ice' | 'stage' | 'destroy';

/**
 * One hit on a cube that is still there (cannon shot, Fischernetz).
 * - Frost-Panzer: an iced cube loses its ice shell and stays in the grid (`'ice'`).
 * - R1 two-stage: a cube with an inner color recolors to it and stays in the grid (`'stage'`).
 * - Otherwise `'destroy'`: the caller removes the cube via `destroyCubes`.
 * Returns null for an empty cell or a lock stone.
 */
function strikeCube(state: GameState, voxel: Vec3): StrikeResult | null {
  const { grid } = state;
  const liveColor = grid.color(voxel.x, voxel.y, voxel.z);
  if (liveColor === undefined) return null;
  const liveVoxel: Voxel = { x: voxel.x, y: voxel.y, z: voxel.z, color: liveColor };
  const idx = grid.index(voxel.x, voxel.y, voxel.z);

  if (state.iceCells.has(idx)) {
    state.iceCells.delete(idx);
    state.events.push({ type: 'iceBreak', voxel: liveVoxel });
    return 'ice';
  }

  const inner = state.innerColors.get(idx);
  if (inner !== undefined) {
    state.innerColors.delete(idx);
    grid.set(voxel.x, voxel.y, voxel.z, inner);
    state.remaining[liveColor]!--;
    state.remaining[inner]!++;
    const inf = state.infected.get(idx);
    if (inf) inf.voxel = { ...inf.voxel, color: inner };
    state.events.push({ type: 'stageHit', voxel: liveVoxel, nextColor: inner });
    if (shotsNeeded(state)[liveColor] === 0) {
      dropFinishedColor(state, liveColor);
      unlockStonesForColor(state, liveColor);
      unlockColumnForColor(state, liveColor);
    }
    return 'stage';
  }
  return 'destroy';
}

/**
 * A cannon shot lands on a cube that is still there (`strikeCube`); a cube that does not stay is destroyed.
 * Returns true if the grid's colors or occupancy changed (so deferred decks can draw newly visible colors).
 */
function hitCube(state: GameState, voxel: Voxel): boolean {
  const liveColor = state.grid.color(voxel.x, voxel.y, voxel.z);
  const result = strikeCube(state, voxel);
  if (result === null || result === 'ice') return false;
  if (result === 'stage') return true;
  const liveVoxel: Voxel = { x: voxel.x, y: voxel.y, z: voxel.z, color: liveColor! };
  state.events.push({ type: 'hit', voxel: liveVoxel });
  destroyCubes(state, [liveVoxel]);
  return true;
}

/**
 * Cannon shots still needed per color (index = ColorId) to clear the shape: the deck at level
 * start and every refill are sized from this. Includes extra hits for two-stage cubes (inner color)
 * and iced cubes (ice-break hit in the cube's color).
 */
export function shotsNeeded(state: Pick<GameState, 'remaining' | 'grid' | 'innerColors' | 'iceCells'>): number[] {
  const need = state.remaining.slice();
  for (const inner of state.innerColors.values()) need[inner]!++;
  const raw = state.grid.rawCells;
  for (const idx of state.iceCells) {
    const c = raw[idx]!;
    if (c > 0 && c <= 6) need[c - 1]!++;
  }
  return need;
}

/**
 * Per-color count behind unlocking, finished colors, Endspurt and the "noch N" lock counters.
 * Fast path: without inner colors and ice, `remaining` is already the answer (shared array, do not mutate).
 */
export function activeColorCounts(state: Pick<GameState, 'remaining' | 'grid' | 'innerColors' | 'iceCells'>): number[] {
  return state.innerColors.size === 0 && state.iceCells.size === 0 ? state.remaining : shotsNeeded(state);
}

/** Updates bonus-mode stars from the fraction of cubes cleared so far. */
function syncBonusStars(state: GameState): void {
  if (state.mode !== 'bonus') return;
  const total = state.level.voxels.length;
  state.stars = starsForBonus(total - state.grid.count, total);
}

/**
 * Throws a decay projectile at the cube at `target` (no stock or cooldown; the caller accounts for those).
 * `useItem(…, 'decay')` is the only gameplay path; tests use it to exercise the mechanic.
 * Returns false (`blocked`) on an empty cell.
 */
export function launchDecay(state: GameState, target?: Vec3): boolean {
  const voxel = targetVoxel(state, target);
  if (!voxel) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  const projectile: Projectile = {
    kind: 'decay',
    id: state.nextId++,
    slot: -1,
    color: voxel.color,
    target: voxel,
    firedTick: state.tick,
    hitTick: state.tick + ROCKET_TICKS,
  };
  state.projectiles.push(projectile);
  state.reserved.add(state.grid.index(voxel.x, voxel.y, voxel.z));
  state.events.push({ type: 'decayLaunch', projectile });
  return true;
}

/** Takes one `item` out of the inventory; the caller has checked the stock. */
function consumeItem(state: GameState, item: ItemId): void {
  state.inventory[item]--;
  state.events.push({ type: 'itemUsed', item });
}

/** The colored cube at `target`, or null on an empty cell or a lock stone. */
function targetVoxel(state: GameState, target?: Vec3): Voxel | null {
  const color = target ? state.grid.color(target.x, target.y, target.z) : undefined;
  return target && color !== undefined ? { x: target.x, y: target.y, z: target.z, color } : null;
}

/**
 * Runs an item effect that changes the shape at once, between two ticks, then does what `step` does after
 * hits: refills a deferred deck when the shape changed and starts the Endspurt when one color is left.
 * `effect` returns true if cubes changed color without leaving.
 */
function applyInstantEffect(state: GameState, effect: () => boolean): void {
  const beforeCount = state.grid.count;
  const colorsBefore = remainingColorCount(activeColorCounts(state));
  const recolored = effect();
  if (state.deckDeferred && (state.grid.count < beforeCount || recolored) && state.deck.length > 0 && hasEmptyRowCell(state)) {
    fillRows(state);
  }
  maybeStartEndspurt(state, colorsBefore);
}

/** Items with their own input function (`recolorCannon`, `tractorBeam`, `colorQuake`), never used via `useItem`. */
const OWN_INPUT_ITEMS = ['recolor', 'tractor', 'quake'] as const satisfies readonly ItemId[];
type OwnInputItem = (typeof OWN_INPUT_ITEMS)[number];
const hasOwnInput = (item: ItemId): item is OwnInputItem => (OWN_INPUT_ITEMS as readonly ItemId[]).includes(item);

/**
 * Uses an item from the inventory.
 * - `rocket`: flies to the cube at `target` and explodes there (radius EXPLOSION_RADIUS).
 * - `decay`: flies to the cube at `target` and infects it (see `updateInfection`).
 * - `net`: at once catches the connected cubes of the target's color (`castNet`).
 * - `laser`: at once cuts along the view line through `target` (`fireLaser`).
 * - `icicle`: at once breaks the full-height column around `target` (`dropIcicle`).
 * - `wave`: at once washes away the lowest cube layers (`floodWave`).
 * - `wind`: sends the waiting cannons back to the deck (`desertWind`).
 * - `turbo`: doubles cannon fire rate for TURBO_TICKS (10 s); stacks if already active.
 * - `joker`: places a JOKER_SHOTS (20) cannon that hits any color onto the leftmost free slot.
 * In an item-only mode its own item is infinite (inventory untouched) with a short cooldown, every other item is `blocked`.
 * Rejected (`blocked`) without stock, outside play, for cube items on an empty cell or lock stone, for a joker
 * with all slots full, for a wind that would change nothing, for a wave without cubes, and for `OWN_INPUT_ITEMS`.
 */
export function useItem(state: GameState, item: ItemId, target?: Vec3): boolean {
  const modeSpec = itemOnlySpec(state.mode);
  const infinite = modeSpec?.item === item;
  const voxel = targetVoxel(state, target);
  if (
    state.status !== 'playing' ||
    hasOwnInput(item) ||
    (modeSpec ? !infinite || modeSpec.getCooldown(state) > 0 : state.inventory[item] <= 0) ||
    (ITEMS[item].targeting === 'cube' && !voxel) ||
    (item === 'joker' && firstFreeSlot(state) < 0) ||
    (item === 'wind' && !canBlowWind(state)) ||
    (item === 'wave' && state.grid.count === 0)
  ) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  if (!infinite) consumeItem(state, item);
  switch (item) {
    case 'rocket':
      state.rocketsUsed++;
      launchRocket(state, voxel!);
      break;
    case 'decay':
      state.sporesUsed++;
      launchDecay(state, voxel!);
      break;
    case 'net':
      state.netsUsed++;
      castNet(state, voxel!);
      break;
    case 'laser':
      state.lasersUsed++;
      fireLaser(state, voxel!);
      break;
    case 'icicle':
      dropIcicle(state, voxel!);
      break;
    case 'wave':
      floodWave(state);
      break;
    case 'wind':
      desertWind(state);
      break;
    case 'turbo':
      state.turboTicks += TURBO_TICKS;
      state.events.push({ type: 'turboStart', ticks: state.turboTicks });
      break;
    case 'joker':
      placeJoker(state);
      break;
    default: {
      const unhandled: never = item;
      throw new Error(`useItem: unhandled item ${unhandled}`);
    }
  }
  if (modeSpec) {
    modeSpec.setCooldown(state, modeSpec.cooldownTicks);
    const par = modeSpec.getPar(state);
    if (par) state.stars = starsForPar(modeSpec.getUsed(state), par);
  }
  return true;
}

function launchRocket(state: GameState, target: Voxel): void {
  const projectile: Projectile = {
    kind: 'rocket',
    id: state.nextId++,
    slot: -1,
    color: target.color,
    target,
    firedTick: state.tick,
    hitTick: state.tick + ROCKET_TICKS,
  };
  state.projectiles.push(projectile);
  state.reserved.add(state.grid.index(target.x, target.y, target.z));
  state.events.push({ type: 'rocketLaunch', projectile });
}

function placeJoker(state: GameState): void {
  const slot = firstFreeSlot(state);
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
}

/** The wind helps only if a cannon waits in an open column and the deck holds one that can move up. */
function canBlowWind(state: GameState): boolean {
  if (state.deck.length === 0) return false;
  if (!state.rows.some((row) => row.some((c, column) => c !== null && !isColumnLocked(state, column)))) return false;
  return state.level.kind === 'puzzle' || visibleColorMask(state.grid, deckColorMask(state.deck), state.tilt, state.shieldOf) !== 0;
}

/**
 * Wüstenwind: the waiting cannons of both rows go to the end of the deck (front row first, left to right),
 * then the rows fill up again from its front. A locked column keeps its cannons. No shot is lost.
 */
function desertWind(state: GameState): void {
  const returned: Cannon[] = [];
  for (const row of state.rows) {
    for (let c = 0; c < row.length; c++) {
      const cannon = row[c];
      if (!cannon || isColumnLocked(state, c)) continue;
      returned.push(cannon);
      row[c] = null;
    }
  }
  state.deck.push(...returned);
  fillRows(state, true);
  state.events.push({ type: 'wind', returned });
}

/** All colored cubes (no lock stones) in a box of cells, both corners inclusive; cells outside the grid are skipped. */
function cubesInBox(grid: VoxelGrid, from: Vec3, to: Vec3): Voxel[] {
  const out: Voxel[] = [];
  for (let y = from.y; y <= to.y; y++)
    for (let z = from.z; z <= to.z; z++)
      for (let x = from.x; x <= to.x; x++) {
        const color = grid.color(x, y, z);
        if (color !== undefined) out.push({ x, y, z, color });
      }
  return out;
}

/** Eiszapfen: removes every cube of the column around `target` over the full height, any color. Lock stones stay. */
function dropIcicle(state: GameState, target: Voxel): void {
  const { x, z } = target;
  const reach = BALANCE.items.icicle.reach;
  const top = state.grid.size.y - 1;
  const removed = cubesInBox(state.grid, { x: x - reach, y: 0, z: z - reach }, { x: x + reach, y: top, z: z + reach });
  const start = { x, y: Math.max(...removed.map((v) => v.y)), z };
  const end = { x, y: Math.min(...removed.map((v) => v.y)), z };
  state.events.push({ type: 'icicle', target, start, end, removed });
  removeAtOnce(state, removed, 'icicle');
}

/** Flutwelle: removes every cube in the lowest layers, counted from the lowest one that still has cubes. Lock stones stay. */
function floodWave(state: GameState): void {
  const { x: sx, y: sy, z: sz } = state.grid.size;
  const { layers } = BALANCE.items.wave;
  const layerCubes = (y: number, to: number) => cubesInBox(state.grid, { x: 0, y, z: 0 }, { x: sx - 1, y: to, z: sz - 1 });
  let bottom = 0;
  while (bottom < sy - 1 && layerCubes(bottom, bottom).length === 0) bottom++;
  const removed = layerCubes(bottom, bottom + layers - 1);
  state.events.push({ type: 'wave', bottom, layers, removed });
  removeAtOnce(state, removed, 'wave');
}

/** Removes `voxels` between two ticks (instant items). */
function removeAtOnce(state: GameState, voxels: readonly Voxel[], cause: DestroyCause): void {
  applyInstantEffect(state, () => {
    destroyCubes(state, voxels, cause);
    return false;
  });
}

/**
 * Fischernetz: breadth-first from `origin` (`floodSameColor`, fixed neighbour order) over connected cubes
 * of its color, at most NET_MAX_CUBES including `origin`. Each caught cube takes one hit (`netStrike`):
 * two-stage cubes lose their outer color and iced cubes their ice and stay, the rest leave via `destroyCubes` (cause 'net').
 * Lock stones carry no color and stop the net.
 */
function maybeStartEndspurt(state: GameState, colorsBefore: number): void {
  if (
    !state.endspurt &&
    state.allowEndspurt &&
    !isItemOnlyMode(state.mode) &&
    colorsBefore > 1 &&
    remainingColorCount(activeColorCounts(state)) === 1
  ) {
    state.endspurt = true;
    state.endspurtCubes = state.grid.count;
    state.events.push({ type: 'endspurt' });
  }
}

function castNet(state: GameState, origin: Voxel): void {
  applyInstantEffect(state, () => {
    const area = [origin, ...floodSameColor(state.grid, origin, origin.color, { limit: NET_MAX_CUBES - 1 })];
    const removed: Voxel[] = [];
    const staged: Voxel[] = [];
    for (const v of area) {
      const result = netStrike(state, v);
      if (result === 'destroy') removed.push(v);
      else if (result !== null) staged.push(v);
    }
    state.events.push({ type: 'net', center: origin, removed, staged });
    if (removed.length > 0) destroyCubes(state, removed, 'net');
    return staged.length > 0;
  });
}

/**
 * One cube caught by the net counts as one hit (`strikeCube`). Hook for cube states a net treats
 * differently from a cannon shot (e.g. closed shells).
 */
function netStrike(state: GameState, v: Voxel): StrikeResult | null {
  return strikeCube(state, v);
}

/**
 * All filled non-stone cubes in `grid` whose centre has Euclidean distance `<= radius` (`d² <= r² + 1e-9`)
 * to the line through `eye` and the centre of `target`, in ascending grid-index order.
 */
export function laserHitCells(grid: VoxelGrid, eye: Vec3, target: Vec3, radius = LASER_RADIUS): Voxel[] {
  const tx = target.x + 0.5;
  const ty = target.y + 0.5;
  const tz = target.z + 0.5;
  const dx = tx - eye.x;
  const dy = ty - eye.y;
  const dz = tz - eye.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return [];
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;
  const limit = radius * radius + 1e-9;
  const { x: sx, y: sy, z: sz } = grid.size;
  const raw = grid.rawCells;
  const removed: Voxel[] = [];
  let idx = 0;
  for (let y = 0; y < sy; y++) {
    const wy = y + 0.5 - eye.y;
    for (let z = 0; z < sz; z++) {
      const wz = z + 0.5 - eye.z;
      for (let x = 0; x < sx; x++, idx++) {
        const c = raw[idx]!;
        if (c === 0 || c > 6) continue;
        const wx = x + 0.5 - eye.x;
        const proj = wx * ux + wy * uy + wz * uz;
        const px = wx - proj * ux;
        const py = wy - proj * uy;
        const pz = wz - proj * uz;
        if (px * px + py * py + pz * pz <= limit) {
          removed.push({ x, y, z, color: (c - 1) as ColorId });
        }
      }
    }
  }
  return removed;
}

/**
 * Laser-Schnitt: cuts straight from the current camera position through `target` across the entire shape,
 * removing every cube within `LASER_RADIUS` of the line in grid-index order (`cause = 'laser'`).
 */
function fireLaser(state: GameState, target: Voxel): void {
  const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
  const removed = laserHitCells(state.grid, eye, target, LASER_RADIUS);
  const tx = target.x + 0.5;
  const ty = target.y + 0.5;
  const tz = target.z + 0.5;
  const dx = tx - eye.x;
  const dy = ty - eye.y;
  const dz = tz - eye.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;
  let minProj = len;
  let maxProj = len;
  for (const v of removed) {
    const p = (v.x + 0.5 - eye.x) * ux + (v.y + 0.5 - eye.y) * uy + (v.z + 0.5 - eye.z) * uz;
    if (p < minProj) minProj = p;
    if (p > maxProj) maxProj = p;
  }
  const pad = 3.5;
  const p0 = Math.max(0, minProj - pad);
  const p1 = maxProj + pad;
  const start: Vec3 = { x: eye.x + ux * p0, y: eye.y + uy * p0, z: eye.z + uz * p0 };
  const end: Vec3 = { x: eye.x + ux * p1, y: eye.y + uy * p1, z: eye.z + uz * p1 };
  state.events.push({ type: 'laser', target, start, end, removed });
  removeAtOnce(state, removed, 'laser');
}

/** Position of a waiting cannon: `row` 0 = front (tappable), 1 = back. */
export interface WaitingCannonRef {
  row: 0 | 1;
  column: number;
}

/** Colors that still have cubes (lock stones carry no color); the only valid choices for Umfärber and Frost-Bruch. */
export function colorsInPlay(state: Pick<GameState, 'remaining' | 'grid' | 'innerColors' | 'iceCells'>): ColorId[] {
  const need = activeColorCounts(state);
  const out: ColorId[] = [];
  for (let c = 0; c < need.length; c++) if (need[c]! > 0) out.push(c as ColorId);
  return out;
}

/**
 * Umfärber: the waiting cannon at `ref` (front or back row, not a slot) changes to `color` and keeps its
 * shots. `color` must differ from the cannon's color and still have cubes. Shots missing for the old color
 * come back through the normal refill; surplus cannons of a color that is finished vanish with it.
 * Rejected (`blocked`) without stock, outside play, in item-only modes, on a hidden back-row cannon, or
 * for an invalid cannon or color.
 */
export function recolorCannon(state: GameState, ref: WaitingCannonRef, color: ColorId): boolean {
  const cannon = state.status === 'playing' && !isItemOnlyMode(state.mode) ? state.rows[ref.row]?.[ref.column] : null;
  if (
    !cannon ||
    cannon.color === null ||
    cannon.color === color ||
    isWaitingCannonHidden(state, ref.row, ref.column) ||
    state.inventory.recolor <= 0 ||
    !colorsInPlay(state).includes(color)
  ) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  consumeItem(state, 'recolor');
  const from = cannon.color;
  cannon.color = color;
  state.events.push({ type: 'recolor', row: ref.row, column: ref.column, from, to: color });
  refillIfNeeded(state);
  return true;
}

/**
 * Traktorstrahl: lifts the cannon off `slot` and puts it at the end of `state.deck` with its
 * remaining shots intact, without losing a star. Calls `fillRows(state, true)` when any waiting
 * cell is empty. Landing cannons are allowed; shots already in flight keep flying.
 * Rejected (`blocked`) without stock, on an empty slot, for a Joker cannon, outside play, or
 * outside `normal` mode.
 */
export function tractorBeam(state: GameState, slot: number): boolean {
  const cannon = state.status === 'playing' && state.mode === 'normal' ? state.slots[slot] : null;
  if (!cannon || cannon.color === null || state.inventory.tractor <= 0) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  consumeItem(state, 'tractor');
  state.slots[slot] = null;
  const returned: Cannon = { kind: 'cannon', id: cannon.id, color: cannon.color, shots: cannon.shots };
  state.deck.push(returned);
  if (hasEmptyRowCell(state)) fillRows(state, true);
  state.events.push({ type: 'tractor', slot, cannon: returned });
  return true;
}

/** Cubes of `color` (outer color) outside to inside: distance to the shape centre, then grid index. */
function quakeOrder(state: GameState, color: ColorId): Voxel[] {
  const { grid } = state;
  const cx = (grid.size.x - 1) / 2;
  const cy = (grid.size.y - 1) / 2;
  const cz = (grid.size.z - 1) / 2;
  const list: { v: Voxel; d: number; i: number }[] = [];
  for (const v of grid.voxels()) {
    if (v.color !== color) continue;
    list.push({ v, d: (v.x - cx) ** 2 + (v.y - cy) ** 2 + (v.z - cz) ** 2, i: grid.index(v.x, v.y, v.z) });
  }
  list.sort((a, b) => b.d - a.d || a.i - b.i);
  return list.map((e) => e.v);
}

/**
 * Frost-Bruch: every cube of `color` shatters from the outside in over QUAKE_TICKS (`state.quake`,
 * removal only via `destroyCubes`, cause 'quake', so rocket/coin marks, ice and lock stones behave as
 * usual). Two-stage cubes with `color` as inner color lose that inner color at once; two-stage cubes
 * with `color` outside shatter whole. Afterwards the color counts as finished (cannons vanish, Endspurt).
 * Rejected (`blocked`) without stock, outside play, in item-only modes, while another quake runs or
 * for a color without cubes.
 */
export function colorQuake(state: GameState, color: ColorId): boolean {
  if (
    state.status !== 'playing' ||
    isItemOnlyMode(state.mode) ||
    state.quake !== null ||
    state.inventory.quake <= 0 ||
    !colorsInPlay(state).includes(color)
  ) {
    state.events.push({ type: 'blocked' });
    return false;
  }
  consumeItem(state, 'quake');
  for (const [idx, inner] of state.innerColors) {
    if (inner === color) state.innerColors.delete(idx);
  }
  const voxels = quakeOrder(state, color);
  state.quake = { color, startTick: state.tick, voxels, next: 0 };
  state.events.push({ type: 'quakeStart', color, ticks: QUAKE_TICKS, count: voxels.length });
  if (voxels.length === 0) finishColor(state, color); // only inner-color cubes were left
  return true;
}

/** Per tick: shatters the next share of the running quake's cubes. */
function updateQuake(state: GameState): void {
  const q = state.quake;
  if (!q) return;
  const age = state.tick - q.startTick;
  const upto = age >= QUAKE_TICKS ? q.voxels.length : Math.ceil((q.voxels.length * age) / QUAKE_TICKS);
  if (upto > q.next) {
    // Skip cubes that changed color (two-stage hit) or vanished since the quake began.
    const removed = q.voxels.slice(q.next, upto).filter((v) => state.grid.color(v.x, v.y, v.z) === q.color);
    q.next = upto;
    if (removed.length > 0) {
      state.events.push({ type: 'quake', color: q.color, removed });
      destroyCubes(state, removed, 'quake');
    }
  }
  if (q.next >= q.voxels.length) state.quake = null;
}

/** Tap on the front waiting row: moves the cannon to the leftmost free slot. */
export function tapFront(state: GameState, column: number): boolean {
  const item = state.rows[0][column];
  const slot = firstFreeSlot(state);
  if (state.status !== 'playing' || isColumnLocked(state, column) || !item || slot < 0) {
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

/** Nearest visible, unreserved, unblocked cube of `color` (or any color if `null`) to `from` (ties: lower grid index). */
function pickNearestTarget(
  grid: VoxelGrid,
  reserved: ReadonlySet<number>,
  blocked: CellLookup,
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
  const hasBlocked = blocked.size > 0;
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
      if (hasBlocked && blocked.has(i)) continue;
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

/** Read access to a set of grid indices (a `Set`, the keys of a `Map`, or a union). */
export interface CellLookup {
  readonly size: number;
  has(idx: number): boolean;
}

/** Cells a cannon must not target now (grid indices): closed or closing clams and shielded cubes. */
export function blockedCells(state: Pick<GameState, 'clamCells' | 'shieldOf' | 'tick'>): CellLookup {
  const clams = state.clamCells.size > 0 ? unshootableClams(state) : NO_CELLS;
  const shields = state.shieldOf;
  if (shields.size === 0) return clams;
  if (clams.size === 0) return shields;
  // Union view without copying; `size` only says whether anything is blocked.
  return { size: clams.size + shields.size, has: (idx) => clams.has(idx) || shields.has(idx) };
}

/**
 * Visible, unreserved cube of `color` (or any color for a joker cannon when `null`)
 * nearest to the slot's cannon at the current rotation, or null. Skips clams that are closed
 * or close before the shot lands.
 */
export function findTarget(state: GameState, slot: number, color: ColorId | null): Voxel | null {
  const { grid, level } = state;
  const eye = cameraInGrid(level.size, state.angle, state.tilt);
  const center = shapeCenter(level.size);
  const off = worldToGridOffset(slotWorldPosition(level, slot, state.lanes), state.angle, state.tilt);
  const from = { x: center.x + off.x, y: center.y + off.y, z: center.z + off.z };
  return pickNearestTarget(grid, state.reserved, blockedCells(state), eye, color, from);
}

const NO_CELLS: ReadonlySet<number> = new Set();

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
  if (isItemOnlyMode(state.mode)) return;
  if (
    state.deck.length > 0 &&
    (!state.deckDeferred || visibleColorMask(state.grid, deckColorMask(state.deck), state.tilt, state.shieldOf) !== 0)
  )
    return;
  const need = shotsNeeded(state).map((n, color) =>
    Math.max(0, n - shotsInPlay(state, color as ColorId) - shotsInDeck(state, color as ColorId)),
  );
  if (need.every((n) => n === 0)) return;
  const raw = makeCannons(state, need);
  const cannons = orderDeckBySurface(state.grid, raw, state.tilt, state.shieldOf);
  state.deck.push(...cannons);
  state.events.push({ type: 'refill', cannons });
  fillRows(state, true);
}

/** A color has no cubes left to clear: drop its cannons and open what waited for it. */
function finishColor(state: GameState, color: ColorId): void {
  dropFinishedColor(state, color);
  unlockStonesForColor(state, color);
  unlockColumnForColor(state, color);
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
  for (let c = 0; c < state.rows[0].length; c++) {
    if (state.rows[1][c]?.color === color) state.rows[1][c] = drawVisibleCannon(state, undefined, c);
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
  destroyCubes(state, removed, 'explosion');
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
  for (const v of removed) state.infected.delete(grid.index(v.x, v.y, v.z));
  destroyCubes(state, removed, 'decay');
  if (state.deckDeferred && grid.count < beforeCount && state.deck.length > 0 && hasEmptyRowCell(state)) fillRows(state);
}

/** Shape angle for rendering, `alpha` = fraction of the next tick (0..1). */
export function shapeAngle(state: GameState, alpha: number): number {
  const spinning = !state.dragging && !state.aiming && state.dragPauseTicks === 0;
  return angleAtTick(state.spinPhase + (spinning ? alpha * spinSpeed(state) : 0)) + state.dragAngle;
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
    else {
      state.spinTick++;
      state.spinPhase += spinSpeed(state);
    }
  }
  state.angle = shapeAngle(state, 0);
  if (state.clamCells.size > 0) {
    const opened: number[] = [];
    for (const idx of state.clamCells) if (clamBeat(idx, state.tick) === 0) opened.push(idx);
    if (opened.length > 0) state.events.push({ type: 'clamOpen', cells: opened });
  }
  const colorsBefore = remainingColorCount(activeColorCounts(state));

  // 1. Land projectiles. A shot destroys its reserved target unless an explosion got there first.
  const landed = state.projectiles.filter((p) => p.hitTick <= state.tick);
  if (landed.length) {
    const beforeCount = state.grid.count;
    let stageChanged = false;
    state.projectiles = state.projectiles.filter((p) => p.hitTick > state.tick);
    for (const p of landed) {
      const { x, y, z } = p.target;
      state.reserved.delete(state.grid.index(x, y, z));
      if (p.kind === 'rocket') {
        if (state.grid.isStone(x, y, z)) {
          state.events.push({ type: 'fizzle', projectile: p });
        } else {
          explode(state, p.target);
        }
      } else if (p.kind === 'decay') {
        if (state.grid.isStone(x, y, z) || !state.grid.has(x, y, z)) {
          state.events.push({ type: 'fizzle', projectile: p });
        } else {
          infect(state, [{ x, y, z, color: state.grid.color(x, y, z)! }], p.target);
        }
      } else if (!state.grid.has(x, y, z)) {
        state.events.push({ type: 'fizzle', projectile: p });
      } else {
        if (hitCube(state, p.target)) stageChanged = true;
      }
    }
    if (state.deckDeferred && (state.grid.count < beforeCount || stageChanged) && state.deck.length > 0 && hasEmptyRowCell(state)) {
      fillRows(state);
    }
  }
  // B3: fire scheduled chain-rocket explosions whose delay has elapsed.
  if (state.pendingExplosions.length > 0) {
    const due = state.pendingExplosions.filter((e) => e.tick <= state.tick);
    if (due.length > 0) {
      const beforeCount = state.grid.count;
      state.pendingExplosions = state.pendingExplosions.filter((e) => e.tick > state.tick);
      for (const e of due) explode(state, e.center);
      if (state.deckDeferred && state.grid.count < beforeCount && state.deck.length > 0 && hasEmptyRowCell(state)) {
        fillRows(state);
      }
    }
  }
  updateInfection(state);
  updateQuake(state);

  maybeStartEndspurt(state, colorsBefore);

  // 2. Landing cannons activate automatically, then active cannons fire.
  const baseFireRate = state.endspurt
    ? state.fireShots * endspurtFireFactor(state)
    : state.turboTicks > 0
      ? state.fireShots * BALANCE.timing.turboFireMultiplier
      : state.fireShots;
  for (let i = 0; i < state.slots.length; i++) {
    const cannon = state.slots[i];
    if (!cannon) continue;
    if (!cannon.active) {
      if (cannon.landingTicks > 0) {
        cannon.landingTicks--;
        if (cannon.landingTicks === 0) {
          cannon.active = true;
          state.events.push({ type: 'activate', slot: i });
          if (state.level.mechanics?.colorCombo && cannon.color !== null) {
            const comboCount = colorComboCountFor(state, cannon.color);
            if (comboCount >= 2) {
              state.events.push({
                type: 'colorCombo',
                color: cannon.color,
                count: comboCount,
                multiplier: colorComboMultiplier(comboCount),
              });
            }
          }
        }
      }
      if (!cannon.active) continue;
    }
    if (cannon.cooldown > 0) {
      const comboMult =
        state.level.mechanics?.colorCombo && cannon.color !== null ? colorComboMultiplier(colorComboCountFor(state, cannon.color)) : 1;
      const fireRate = Math.max(baseFireRate, state.fireShots * comboMult);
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
  const modeSpec = itemOnlySpec(state.mode);
  if (modeSpec) {
    const cd = modeSpec.getCooldown(state);
    if (cd > 0) modeSpec.setCooldown(state, cd - 1);
  }
  if (state.coinChainTicks > 0) {
    state.coinChainTicks--;
    if (state.coinChainTicks === 0) state.coinChainCount = 0;
  }

  refillIfNeeded(state);

  if (state.timeLeftTicks !== null) {
    state.timeLeftTicks = Math.max(0, state.timeLeftTicks - 1);
  }

  if (state.grid.count === 0 || (state.timeLeftTicks !== null && state.timeLeftTicks === 0)) {
    state.status = 'won';
    state.events.push({ type: 'win' });
    return;
  }

  if (state.sandstormTicks !== null) {
    state.sandstormTicks--;
    if (state.sandstormTicks <= 0) {
      if (state.sandstormActive) {
        state.sandstormActive = false;
        state.sandstormTicks = SANDSTORM_INTERVAL_TICKS;
        state.events.push({ type: 'sandstormEnd' });
      } else {
        state.sandstormActive = true;
        state.sandstormTicks = SANDSTORM_DURATION_TICKS;
        state.events.push({ type: 'sandstormStart', ticks: SANDSTORM_DURATION_TICKS });
      }
    }
  }
}
