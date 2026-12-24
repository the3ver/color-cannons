import { LEVEL_SPECS } from '../levels';
import { levelLabel, type LevelLabel } from '../levels/labels';
import { getSpecialLevelsForWorld, type SpecialLevelSpec } from '../levels/special';
import { groupSpecsByWorld, nextPlayableLevelId, type WorldDef } from '../levels/worlds';
import { isSpecialUnlocked, isUnlocked, type Progress } from './progress';
import { tileMechanics, type TileMechanics } from './tile-mechanics';

/** One selectable level (regular or special) with everything the level selection shows about it. */
export interface LevelEntry {
  readonly id: number;
  readonly name: string;
  readonly label: LevelLabel | undefined;
  readonly open: boolean;
  /** Best stars, undefined while the level is not cleared. */
  readonly stars: number | undefined;
  readonly bestMs: number | undefined;
  /** Set for special levels only. */
  readonly special: SpecialLevelSpec | undefined;
  /** Computed on demand: needs a level preview. */
  mechanics(): TileMechanics;
}

/** Entry of a special level. */
export interface SpecialLevelEntry extends LevelEntry {
  readonly special: SpecialLevelSpec;
}

export interface WorldEntries {
  readonly world: WorldDef;
  readonly start: number;
  readonly end: number;
  readonly earnedStars: number;
  readonly maxStars: number;
  readonly levels: readonly LevelEntry[];
  readonly specials: readonly SpecialLevelEntry[];
}

export interface LevelOverview {
  readonly worlds: readonly WorldEntries[];
  /** Level the player should play next (`nextPlayableLevelId`). */
  readonly targetLevelId: number;
  /** Every level is unlocked (hidden switch in the settings). */
  readonly allOpen: boolean;
}

export function buildLevelOverview(progress: Progress, seen: ReadonlySet<string>, allOpen: boolean): LevelOverview {
  const isOpen = (id: number): boolean => allOpen || isUnlocked(progress, id);
  const saved = (id: number) => ({ stars: progress.stars[id], bestMs: progress.bestTimeMs[id], label: levelLabel(id) });
  const targetLevelId = nextPlayableLevelId(LEVEL_SPECS, progress.stars, isOpen);
  const worlds = groupSpecsByWorld(LEVEL_SPECS).map(
    (group): WorldEntries => ({
      world: group.world,
      start: group.start,
      end: group.end,
      earnedStars: group.specs.reduce((sum, s) => sum + (progress.stars[s.id] ?? 0), 0),
      maxStars: group.specs.length * 3,
      levels: group.specs.map((spec) => ({
        id: spec.id,
        name: spec.name,
        ...saved(spec.id),
        open: isOpen(spec.id),
        special: undefined,
        mechanics: () => tileMechanics(spec, spec.kind === 'bonus' ? 'bonus' : 'normal', seen),
      })),
      specials: getSpecialLevelsForWorld(group.world.id).map((spec) => ({
        id: spec.id,
        name: spec.name,
        ...saved(spec.id),
        open: allOpen || isSpecialUnlocked(progress, spec.unlockAfterLevel),
        special: spec,
        mechanics: () => tileMechanics(spec.levelSpec, spec.mode, seen),
      })),
    }),
  );
  return { worlds, targetLevelId, allOpen };
}
