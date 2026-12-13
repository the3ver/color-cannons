import type { Level } from '../core/types';
import { generateLevel, type LevelSpec } from './generator';

/**
 * Proof-only bonus level activated via `?bonusdemo=1` (never listed in LEVEL_SPECS or SPECIAL_LEVEL_SPECS).
 * Uses ID 901 so progress/repeat-clear checks stay isolated from regular (1..100), tutorial (101..103),
 * and special (201+) level IDs.
 */
export const BONUS_DEMO_SPEC: LevelSpec = {
  id: 901,
  name: 'Bonus-Rausch',
  shape: 'box',
  pattern: 'checker',
  size: { x: 14, y: 12, z: 14 },
  colors: 6,
  seed: 90101,
  bufferPct: 0.2,
  kind: 'bonus',
};

let cached: Level | null = null;

/** Lazily generates and caches the proof-only bonus test level. */
export function getBonusDemoLevel(): Level {
  if (!cached) cached = generateLevel(BONUS_DEMO_SPEC);
  return cached;
}
