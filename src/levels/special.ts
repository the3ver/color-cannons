import { BALANCE } from '../core/balance';
import type { GameMode } from '../core/game';
import type { Level } from '../core/types';
import { generateLevel, type LevelSpec } from './generator';

export type SpecialLevelSlug = 'rockets-only' | 'frost-armor' | 'sandstorm' | 'spores' | 'net-catch' | 'laser-cut';
export type SpecialIconId = 'rocket' | 'ice' | 'sandstorm' | 'spores' | 'net' | 'laser';

export interface SpecialLevelSpec {
  readonly id: number;
  readonly slug: SpecialLevelSlug;
  readonly name: string;
  /** Short subtitle shown on the level card when unlocked and unstarred. */
  readonly subtitle: string;
  /** Card icon identifier (rendered via `specialIconSvg`). */
  readonly icon: SpecialIconId;
  /** World ID (`WORLDS`) this special level belongs to (list placement, palette & background theme). */
  readonly worldId: number;
  readonly mode: GameMode;
  /** Normal level ID that must be cleared to unlock this special level (or unlock-all). */
  readonly unlockAfterLevel: number;
  /** Maximum rockets launched for [3 stars, 2 stars] in rockets-only mode; above yields 1 star. */
  readonly rocketPar?: readonly [number, number];
  /** Maximum spores thrown for [3 stars, 2 stars] in spores-only mode; above yields 1 star. */
  readonly sporePar?: readonly [number, number];
  /** Maximum nets cast for [3 stars, 2 stars] in nets-only mode; above yields 1 star. */
  readonly netPar?: readonly [number, number];
  /** Maximum laser shots for [3 stars, 2 stars] in lasers-only mode; above yields 1 star. */
  readonly laserPar?: readonly [number, number];
  /** Effective level tier used for coin reward calculation (`levelReward`). */
  readonly rewardTier: number;
  readonly levelSpec: LevelSpec;
}

/**
 * Special levels outside the regular levels (`LEVELS`, IDs 1..LEVEL_COUNT) and tutorials (IDs 301..303).
 * Uses ID range 201+ so `progress.v1` can store stars without colliding with regular levels.
 */
export const SPECIAL_LEVEL_SPECS: readonly SpecialLevelSpec[] = [
  {
    id: 201,
    slug: 'rockets-only',
    name: 'Nur Raketen',
    subtitle: '∞ Raketen',
    icon: 'rocket',
    worldId: 4,
    mode: 'rockets-only',
    unlockAfterLevel: BALANCE.special.rocketsOnly.unlockAfterLevel,
    rocketPar: BALANCE.special.rocketsOnly.rocketPar,
    rewardTier: BALANCE.special.rocketsOnly.rewardTier,
    levelSpec: {
      id: 201,
      name: 'Nur Raketen',
      shape: 'firework',
      pattern: 'motif',
      size: { x: 9, y: 13, z: 9 },
      colors: 6,
      seed: 20101,
      kind: 'fun',
    },
  },
  {
    id: 202,
    slug: 'frost-armor',
    name: 'Frost-Panzer',
    subtitle: 'Eis-Schale',
    icon: 'ice',
    worldId: 3,
    mode: 'normal',
    unlockAfterLevel: BALANCE.special.frostArmor.unlockAfterLevel,
    rewardTier: BALANCE.special.frostArmor.rewardTier,
    levelSpec: {
      id: 202,
      name: 'Frost-Panzer',
      shape: 'icebreaker',
      pattern: 'motif',
      size: { x: 15, y: 12, z: 6 },
      colors: 5,
      seed: 20201,
      kind: 'fun',
      mechanics: { frostShell: true },
    },
  },
  {
    id: 203,
    slug: 'sandstorm',
    name: 'Sandsturm',
    subtitle: 'Blinder Sturm',
    icon: 'sandstorm',
    worldId: 2,
    mode: 'normal',
    unlockAfterLevel: BALANCE.special.sandstorm.unlockAfterLevel,
    rewardTier: BALANCE.special.sandstorm.rewardTier,
    levelSpec: {
      id: 203,
      name: 'Sandsturm',
      shape: 'sandTornado',
      pattern: 'motif',
      size: { x: 14, y: 14, z: 14 },
      colors: 5,
      seed: 20301,
      kind: 'fun',
      mechanics: { sandstorm: true },
    },
  },
  {
    id: 204,
    slug: 'spores',
    name: 'Blüten-Sporen',
    subtitle: '∞ Sporen',
    icon: 'spores',
    worldId: 1,
    mode: 'spores-only',
    unlockAfterLevel: BALANCE.special.spores.unlockAfterLevel,
    sporePar: BALANCE.special.spores.sporePar,
    rewardTier: BALANCE.special.spores.rewardTier,
    levelSpec: {
      id: 204,
      name: 'Blüten-Sporen',
      shape: 'dandelion',
      pattern: 'motif',
      size: { x: 10, y: 15, z: 10 },
      colors: 6,
      seed: 20401,
      kind: 'fun',
    },
  },
  {
    id: 205,
    slug: 'net-catch',
    name: 'Netz-Fang',
    subtitle: '∞ Netze',
    icon: 'net',
    worldId: 5,
    mode: 'nets-only',
    unlockAfterLevel: BALANCE.special.netCatch.unlockAfterLevel,
    netPar: BALANCE.special.netCatch.netPar,
    rewardTier: BALANCE.special.netCatch.rewardTier,
    levelSpec: {
      id: 205,
      name: 'Netz-Fang',
      shape: 'fishingBoat',
      pattern: 'motif',
      size: { x: 17, y: 14, z: 7 },
      colors: 6,
      seed: 20501,
      kind: 'fun',
    },
  },
  {
    id: 206,
    slug: 'laser-cut',
    name: 'Laser-Schnitt',
    subtitle: '∞ Laser',
    icon: 'laser',
    worldId: 6,
    mode: 'lasers-only',
    unlockAfterLevel: BALANCE.special.laserCut.unlockAfterLevel,
    laserPar: BALANCE.special.laserCut.laserPar,
    rewardTier: BALANCE.special.laserCut.rewardTier,
    levelSpec: {
      id: 206,
      name: 'Laser-Schnitt',
      shape: 'battleStation',
      pattern: 'motif',
      size: { x: 10, y: 12, z: 10 },
      colors: 6,
      seed: 20601,
      kind: 'fun',
    },
  },
];

const specialCache = new Map<SpecialLevelSlug, Level>();

/** Lazily generates and caches the Level for a special level slug. */
export function getSpecialLevel(slug: SpecialLevelSlug): { spec: SpecialLevelSpec; level: Level } {
  const spec = SPECIAL_LEVEL_SPECS.find((s) => s.slug === slug);
  if (!spec) throw new RangeError(`unknown special level ${String(slug)}`);
  let level = specialCache.get(slug);
  if (!level) {
    level = generateLevel(spec.levelSpec);
    specialCache.set(slug, level);
  }
  return { spec, level };
}

export function getSpecialLevelBySlug(slug: string): SpecialLevelSpec | undefined {
  return SPECIAL_LEVEL_SPECS.find((s) => s.slug === slug);
}

export function getSpecialLevelById(id: number): SpecialLevelSpec | undefined {
  return SPECIAL_LEVEL_SPECS.find((s) => s.id === id);
}

export function getSpecialLevelsForWorld(worldId: number): readonly SpecialLevelSpec[] {
  return SPECIAL_LEVEL_SPECS.filter((s) => s.worldId === worldId);
}
