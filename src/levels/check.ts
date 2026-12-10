import { validateLevelFormat } from '../core/level';
import type { Level } from '../core/types';
import type { CheckResult } from './types';

/**
 * Placeholder: checks only the format. The reachability check
 * (topic color-cannons-levels) replaces this.
 */
export function checkLevel(level: Level): CheckResult {
  const errors = validateLevelFormat(level);
  return { ok: errors.length === 0, errors, unreachable: [] };
}
