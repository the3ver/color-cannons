import { describe, expect, it } from 'vitest';
import { LEVEL_COUNT } from '../src/core/types';
import { groupSpecsByWorld, nextPlayableLevelId, WORLD_NAMES, WORLD_SIZE, worldForLevel, WORLDS } from '../src/levels/worlds';

describe('worlds', () => {
  it('defines consecutive worlds of WORLD_SIZE levels covering 1..LEVEL_COUNT', () => {
    expect(WORLD_SIZE).toBe(25);
    expect(WORLDS.map((w) => w.name)).toEqual([...WORLD_NAMES]);
    expect(WORLDS.slice(0, 4).map((w) => [w.id, w.name, w.start, w.end])).toEqual([
      [1, 'Blumenwiese', 1, 25],
      [2, 'Wüste', 26, 50],
      [3, 'Eiswelt', 51, 75],
      [4, 'Vulkanwelt', 76, 100],
    ]);
    WORLDS.forEach((w, i) => {
      expect(w).toMatchObject({ id: i + 1, start: i * WORLD_SIZE + 1, end: (i + 1) * WORLD_SIZE });
    });
    expect(WORLDS[WORLDS.length - 1]!.end).toBe(LEVEL_COUNT);
  });

  it('maps level ids to their world and clamps out-of-range ids', () => {
    for (const w of WORLDS) {
      expect(worldForLevel(w.start).id).toBe(w.id);
      expect(worldForLevel(w.end).id).toBe(w.id);
    }
    expect(worldForLevel(0).id).toBe(1);
    expect(worldForLevel(LEVEL_COUNT + 1).id).toBe(WORLDS.length);
  });

  it('groups specs into only non-empty worlds with clamped start/end', () => {
    const specs30 = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }));
    const groups30 = groupSpecsByWorld(specs30);
    expect(groups30).toHaveLength(2);
    expect(groups30[0]).toMatchObject({ start: 1, end: 25 });
    expect(groups30[0]!.specs).toHaveLength(25);
    expect(groups30[1]).toMatchObject({ start: 26, end: 30 });
    expect(groups30[1]!.specs).toHaveLength(5);

    const specsAll = Array.from({ length: LEVEL_COUNT }, (_, i) => ({ id: i + 1 }));
    const groupsAll = groupSpecsByWorld(specsAll);
    expect(groupsAll.map((g) => [g.world.id, g.start, g.end, g.specs.length])).toEqual(
      WORLDS.map((w) => [w.id, w.start, w.end, WORLD_SIZE]),
    );
  });

  it('picks the first unlocked unstarred level as nextPlayableLevelId', () => {
    const specs = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }));
    expect(nextPlayableLevelId(specs, {}, (id) => id === 1)).toBe(1);
    expect(nextPlayableLevelId(specs, { 1: 3, 2: 2 }, (id) => id <= 3)).toBe(3);
    // Unlock-all with 0 stars still starts at Level 1.
    expect(nextPlayableLevelId(specs, {}, () => true)).toBe(1);
    // Returning player who cleared 1..26 lands on 27.
    const stars26 = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [i + 1, 3]));
    expect(nextPlayableLevelId(specs, stars26, (id) => id <= 27)).toBe(27);
    // All cleared -> highest unlocked level.
    const starsAll = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, 3]));
    expect(nextPlayableLevelId(specs, starsAll, () => true)).toBe(30);
  });
});

describe('themeWorldId', () => {
  it('maps 1..LEVEL_COUNT and special level ids to their worlds and leaves tutorial/unknown ids unthemed', async () => {
    const { themeWorldId } = await import('../src/levels/worlds');
    expect([1, 25, 26, 51, 76, 100].map(themeWorldId)).toEqual([1, 1, 2, 3, 4, 4]);
    for (const w of WORLDS) expect([w.start, w.end].map(themeWorldId)).toEqual([w.id, w.id]);
    expect(themeWorldId(201)).toBe(4);
    expect([0, 301, 303, 999].map(themeWorldId)).toEqual([undefined, undefined, undefined, undefined]);
  });
});
