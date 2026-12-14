import { describe, expect, it } from 'vitest';
import { groupSpecsByWorld, nextPlayableLevelId, WORLD_SIZE, worldForLevel, WORLDS } from '../src/levels/worlds';

describe('worlds', () => {
  it('defines 4 worlds of 25 levels covering 1..100', () => {
    expect(WORLD_SIZE).toBe(25);
    expect(WORLDS).toHaveLength(4);
    expect(WORLDS.map((w) => [w.id, w.start, w.end])).toEqual([
      [1, 1, 25],
      [2, 26, 50],
      [3, 51, 75],
      [4, 76, 100],
    ]);
  });

  it('maps level ids to their world and clamps out-of-range ids', () => {
    expect(worldForLevel(1).id).toBe(1);
    expect(worldForLevel(25).id).toBe(1);
    expect(worldForLevel(26).id).toBe(2);
    expect(worldForLevel(50).id).toBe(2);
    expect(worldForLevel(51).id).toBe(3);
    expect(worldForLevel(76).id).toBe(4);
    expect(worldForLevel(100).id).toBe(4);
  });

  it('groups specs into only non-empty worlds with clamped start/end', () => {
    const specs30 = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }));
    const groups30 = groupSpecsByWorld(specs30);
    expect(groups30).toHaveLength(2);
    expect(groups30[0]).toMatchObject({ start: 1, end: 25 });
    expect(groups30[0]!.specs).toHaveLength(25);
    expect(groups30[1]).toMatchObject({ start: 26, end: 30 });
    expect(groups30[1]!.specs).toHaveLength(5);

    const specs100 = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }));
    const groups100 = groupSpecsByWorld(specs100);
    expect(groups100).toHaveLength(4);
    expect(groups100.map((g) => [g.world.id, g.start, g.end, g.specs.length])).toEqual([
      [1, 1, 25, 25],
      [2, 26, 50, 25],
      [3, 51, 75, 25],
      [4, 76, 100, 25],
    ]);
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
  it('maps 1..100 and special level ids to their worlds and leaves tutorial/unknown ids unthemed', async () => {
    const { themeWorldId } = await import('../src/levels/worlds');
    expect([1, 25, 26, 51, 76, 100].map(themeWorldId)).toEqual([1, 1, 2, 3, 4, 4]);
    expect(themeWorldId(201)).toBe(4);
    expect([0, 101, 103, 999].map(themeWorldId)).toEqual([undefined, undefined, undefined, undefined]);
  });
});
