import { describe, expect, it } from 'vitest';
import { benchLevel } from '../scripts/bench-core';
import { LEVELS } from '../src/levels';

describe('bench core', () => {
  it('measures a level with three slots', () => {
    const [level] = LEVELS.filter((l) => l.mechanics?.slots === 3).sort((a, b) => a.voxels.length - b.voxels.length);
    expect(benchLevel(level!.id).usPerFindTarget).toBeGreaterThan(0);
  });
});
