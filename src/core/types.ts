/**
 * Shared contracts. Changes here must be announced on the agent-bridge
 * before anyone builds on them (see AGENTS.md).
 */

/** Index into PALETTE (src/core/palette.ts). */
export type ColorId = 0 | 1 | 2 | 3 | 4 | 5;

/** Gameplay style of a level: layered order-matters puzzle, relaxed surface-mixed fun level, or timed coin bonus. */
export type LevelKind = 'puzzle' | 'fun' | 'bonus';

/** Grid size per axis. y is up. Each axis 1..MAX_SIZE. */
export interface Size3 {
  x: number;
  y: number;
  z: number;
}

/** One cube. Integer grid coordinates, 0 <= x < size.x (same for y, z). */
export interface Voxel {
  x: number;
  y: number;
  z: number;
  color: ColorId;
}

export const MAX_SIZE = 24;
export const MIN_COLORS = 3;
export const MAX_COLORS = 6;
export const LEVEL_COUNT = 150;

/**
 * Level JSON format, version 1. Plain data, JSON-serialisable.
 * Invariants are enforced by validateLevelFormat (src/core/level.ts).
 */
export interface Level {
  format: 1;
  /** 1-based position in the level list, unique. */
  id: number;
  name: string;
  size: Size3;
  /** Unique positions, 3..6 distinct colors. */
  voxels: Voxel[];
  /** uint32 seed for deck shuffling and cannon sizes. */
  seed: number;
  /** Optional gameplay style; 'puzzle' allows hidden-color cannons into waiting rows early. */
  kind?: LevelKind;
  /** Optional per-level mechanics; absent = defaults of the game mode. */
  mechanics?: LevelMechanics;
  /**
   * The deck asks the player to plan ahead (order: src/core/planning-deck.ts). The level then plays
   * the same everywhere: a match seed (`CreateGameOptions.seed`) has no effect. Not a rule the player sees.
   */
  planningDeck?: PlanningDeckSpec;
}

/** Hand-picked parameters of a planning deck. */
export interface PlanningDeckSpec {
  /** uint32 seed of the order. */
  seed: number;
  /** Share (0..1) of the inner-color cannons pulled towards the front. */
  share: number;
  /** Farthest a pulled cannon moves forward, in deck places (>= 1). */
  reach: number;
  /** Number (0..6) of the most deeply buried cannons placed as opening traps (4 lanes). */
  open: number;
  /** A softer level: the rule-of-thumb player may win more often (limits in eval.ts). Measurement only. */
  gentle?: boolean;
}

/** Kinds of marked cubes with an effect when destroyed (registry: src/core/cell-marks.ts). */
export type CellMarkId = 'rocket' | 'coin' | 'time' | 'treasure' | 'resonance' | 'drill';

/** Per-level mechanics switches. Every field optional; absent = default behaviour. */
export interface LevelMechanics {
  /** Marked-cube kinds that may appear in this level; absent = default kinds by their own mode rules. */
  marks?: readonly CellMarkId[];
  /** Cannon slots (lanes) of this level; absent = 4. */
  slots?: SlotCount;
  /** Bonus B1: consecutive coin/treasure pickups within the chain window ramp the coin multiplier (x1 -> x2 -> x3). */
  coinChain?: boolean;
  /** Bonus B3: a rocket explosion hitting a rocket cube schedules a follow-up explosion at that cell. */
  chainRockets?: boolean;
  /** True when exposed niche colors require tilting the camera (niche-shells). */
  tilt?: boolean;
  /** R1: selected cubes have an outer color A and an inner color B (1st hit recolors A -> B, 2nd removes). */
  twoStage?: boolean;
  /** Frost-Panzer: outer surface cubes start encased in ice (1st hit shatters ice, 2nd removes). */
  frostShell?: boolean;
  /** Sandsturm: periodic sandstorms hide cube, projectile, and cannon colors while gameplay continues. */
  sandstorm?: boolean;
  /** R2: colorless gray lock stones with a colored lock symbol; vanish when all cubes of their key color are cleared. */
  lockStones?: boolean;
  /** F5 Farb-Combo (Fun): 2+ cannons of the same color on active slots boost their fire rate. */
  colorCombo?: boolean;
  /** R3: one waiting column starts locked until all cubes of `keyColor` are cleared. */
  lockedColumn?: LockedColumnSpec;
  /** Verdeckte Kanonen: back waiting row (row 1) shows "?" instead of color and shots until advancing to row 0. */
  hiddenBackRow?: boolean;
  /** Muschel: some surface cubes sit in clams that open and close on a fixed beat; a closed clam cannot be shot. */
  clams?: boolean;
  /** Kraftfeld: a few surface generators shield the cubes around them; cannons cannot target a shielded cube until its generator is gone. */
  shields?: boolean;
}

/** R3: locks one waiting column until all cubes of `keyColor` are cleared. */
export interface LockedColumnSpec {
  /** 0-based waiting column index (0 .. lanes.length - 1). */
  column: number;
  /** Color whose complete clearance unlocks the waiting column. */
  keyColor: ColorId;
}

/** Supported lane counts (layouts in BALANCE.lanes). */
export type SlotCount = 3 | 4;

/** Position in grid space (units = cubes, origin = grid corner, y up). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
