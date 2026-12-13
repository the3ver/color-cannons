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
export const LEVEL_COUNT = 30;
export const MIN_BUFFER_PCT = 0.1;
export const MAX_BUFFER_PCT = 0.2;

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
  /** Extra shots per color on top of the cube count, MIN_BUFFER_PCT..MAX_BUFFER_PCT. */
  bufferPct: number;
  /** Optional gameplay style; 'puzzle' allows hidden-color cannons into waiting rows early. */
  kind?: LevelKind;
}

/** Position in grid space (units = cubes, origin = grid corner, y up). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
