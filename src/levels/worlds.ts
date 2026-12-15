import { getSpecialLevelById } from './special';

export interface WorldDef {
  id: number;
  name: string;
  start: number;
  end: number;
}

export interface WorldGroup<T extends { id: number }> {
  world: WorldDef;
  specs: T[];
  start: number;
  end: number;
}

export const WORLD_SIZE = 25;

export const WORLDS: readonly WorldDef[] = [
  { id: 1, name: 'Blumenwiese', start: 1, end: 25 },
  { id: 2, name: 'Wüste', start: 26, end: 50 },
  { id: 3, name: 'Eiswelt', start: 51, end: 75 },
  { id: 4, name: 'Vulkanwelt', start: 76, end: 100 },
];

export function worldForLevel(levelId: number): WorldDef {
  const idx = Math.max(0, Math.min(WORLDS.length - 1, Math.floor((levelId - 1) / WORLD_SIZE)));
  return WORLDS[idx]!;
}

/** World whose theme (colors, background) level `levelId` uses; covers regular 1..100 and special levels. */
export function themeWorldId(levelId: number): number | undefined {
  const last = WORLDS[WORLDS.length - 1]!;
  if (levelId >= 1 && levelId <= last.end) return worldForLevel(levelId).id;
  return getSpecialLevelById(levelId)?.worldId;
}

/** Groups level specs into non-empty world sections, preserving spec order. */
export function groupSpecsByWorld<T extends { id: number }>(specs: readonly T[]): WorldGroup<T>[] {
  const byWorld = new Map<number, T[]>();
  for (const spec of specs) {
    const w = worldForLevel(spec.id);
    let list = byWorld.get(w.id);
    if (!list) {
      list = [];
      byWorld.set(w.id, list);
    }
    list.push(spec);
  }
  const groups: WorldGroup<T>[] = [];
  for (const world of WORLDS) {
    const list = byWorld.get(world.id);
    if (!list || list.length === 0) continue;
    groups.push({
      world,
      specs: list,
      start: list[0]!.id,
      end: list[list.length - 1]!.id,
    });
  }
  return groups;
}

/**
 * Returns the first unlocked level without recorded stars, or if all unlocked levels
 * have stars, the highest unlocked level (defaults to 1).
 */
export function nextPlayableLevelId(
  specs: readonly { id: number }[],
  stars: Readonly<Record<number, number>>,
  isOpen: (id: number) => boolean,
): number {
  let highestOpen = specs[0]?.id ?? 1;
  for (const spec of specs) {
    if (!isOpen(spec.id)) continue;
    highestOpen = spec.id;
    if (stars[spec.id] === undefined) return spec.id;
  }
  return highestOpen;
}
