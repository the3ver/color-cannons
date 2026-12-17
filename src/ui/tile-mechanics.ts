import type { GameMode } from '../core/game';
import { previewLevel, type LevelSpec } from '../levels/generator';
import { isHighlighted, mechanicsOf, type MechanicDef } from './mechanics';

/** Symbols visible on one level tile; the rest is counted as "+N". */
export const TILE_MAX_ICONS = 3;

export interface TileMechanic {
  readonly def: MechanicDef;
  /** Player has not seen this mechanic's intro card yet (`seen`, or `'*'` = all seen). */
  readonly isNew: boolean;
}

export interface TileMechanics {
  readonly shown: TileMechanic[];
  /** Mechanics beyond `TILE_MAX_ICONS`. */
  readonly more: number;
}

/** Symbols for a level tile: highlighted (unseen) first, known last, each group in registry order. Uses the cheap `previewLevel`, no full level generation. */
export function tileMechanics(spec: LevelSpec, mode: GameMode, seen: ReadonlySet<string>): TileMechanics {
  const mapped = mechanicsOf(previewLevel(spec), mode).map((def) => ({ def, isNew: isHighlighted(def, seen) }));
  const all = [...mapped.filter((t) => t.isNew), ...mapped.filter((t) => !t.isNew)];
  return { shown: all.slice(0, TILE_MAX_ICONS), more: Math.max(0, all.length - TILE_MAX_ICONS) };
}
