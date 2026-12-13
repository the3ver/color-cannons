import { isColorId } from './palette';
import {
  MAX_BUFFER_PCT,
  MAX_COLORS,
  MAX_SIZE,
  MIN_BUFFER_PCT,
  MIN_COLORS,
  type Level,
} from './types';

/**
 * Checks the structural invariants of the Level format.
 * Returns a list of errors; empty list = valid.
 * Visibility/reachability is checked separately by the level checker.
 */
export function validateLevelFormat(level: Level): string[] {
  const errors: string[] = [];
  if (level.format !== 1) errors.push(`format ${String(level.format)} != 1`);
  if (!Number.isInteger(level.id) || level.id < 1) errors.push(`id ${level.id} invalid`);
  for (const axis of ['x', 'y', 'z'] as const) {
    const s = level.size[axis];
    if (!Number.isInteger(s) || s < 1 || s > MAX_SIZE) errors.push(`size.${axis}=${s} outside 1..${MAX_SIZE}`);
  }
  if (!Number.isInteger(level.seed) || level.seed < 0 || level.seed > 0xffffffff) errors.push(`seed ${level.seed} not uint32`);
  if (!(level.bufferPct >= MIN_BUFFER_PCT && level.bufferPct <= MAX_BUFFER_PCT)) {
    errors.push(`bufferPct ${level.bufferPct} outside ${MIN_BUFFER_PCT}..${MAX_BUFFER_PCT}`);
  }
  if (level.kind !== undefined && level.kind !== 'puzzle' && level.kind !== 'fun' && level.kind !== 'bonus') {
    errors.push(`kind ${String(level.kind)} invalid`);
  }
  if (level.voxels.length === 0) errors.push('no voxels');
  const seen = new Set<number>();
  const colors = new Set<number>();
  for (const v of level.voxels) {
    if (
      !Number.isInteger(v.x) || !Number.isInteger(v.y) || !Number.isInteger(v.z) ||
      v.x < 0 || v.y < 0 || v.z < 0 ||
      v.x >= level.size.x || v.y >= level.size.y || v.z >= level.size.z
    ) {
      errors.push(`voxel ${v.x},${v.y},${v.z} out of bounds`);
      continue;
    }
    if (isColorId(v.color)) colors.add(v.color);
    else errors.push(`voxel ${v.x},${v.y},${v.z} has invalid color ${v.color}`);
    const key = (v.x * level.size.y + v.y) * level.size.z + v.z;
    if (seen.has(key)) errors.push(`duplicate voxel ${v.x},${v.y},${v.z}`);
    seen.add(key);
  }
  if (colors.size < MIN_COLORS || colors.size > MAX_COLORS) {
    errors.push(`${colors.size} colors, expected ${MIN_COLORS}..${MAX_COLORS}`);
  }
  return errors;
}
