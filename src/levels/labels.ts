import type { LevelKind } from '../core/types';
import { LEVEL_SPECS } from './index';
import { getSpecialLevelById } from './special';

export type LevelLabelId = 'fun' | 'bonus' | 'special' | 'puzzle';

export interface LevelLabel {
  readonly id: LevelLabelId;
  readonly text: 'Fun' | 'Bonus' | 'Spezial' | 'Rätsel';
}

export const LEVEL_LABELS: Readonly<Record<LevelLabelId, LevelLabel>> = {
  fun: { id: 'fun', text: 'Fun' },
  bonus: { id: 'bonus', text: 'Bonus' },
  special: { id: 'special', text: 'Spezial' },
  puzzle: { id: 'puzzle', text: 'Rätsel' },
};

const KIND_TO_LABEL: Readonly<Record<LevelKind, LevelLabel>> = {
  fun: LEVEL_LABELS.fun,
  bonus: LEVEL_LABELS.bonus,
  puzzle: LEVEL_LABELS.puzzle,
};

const SPEC_BY_ID = new Map(LEVEL_SPECS.map((s) => [s.id, s]));

/** Maps a regular LevelKind ('fun' | 'bonus' | 'puzzle') to its display label. */
export function levelLabelForKind(kind: LevelKind): LevelLabel {
  return KIND_TO_LABEL[kind];
}

/**
 * Pure mapping from level ID to its single category label:
 * - Special levels (`src/levels/special.ts`) -> `Spezial`
 * - Regular levels (`LEVEL_SPECS`, 1..LEVEL_COUNT) -> `Fun` | `Bonus` | `Rätsel` by `kind`
 * - Unknown IDs (e.g. tutorials 301..303) -> `undefined`
 */
export function levelLabel(id: number): LevelLabel | undefined {
  if (getSpecialLevelById(id)) return LEVEL_LABELS.special;
  const spec = SPEC_BY_ID.get(id);
  if (!spec) return undefined;
  return KIND_TO_LABEL[spec.kind];
}
