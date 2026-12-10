import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateLevelFormat } from '../src/core/level';
import { Rng } from '../src/core/rng';
import { LEVEL_COUNT, type Level } from '../src/core/types';
import { LEVELS } from '../src/levels';
import { checkLevel } from '../src/levels/check';

describe('level format', () => {
  it(`ships ${LEVEL_COUNT} levels with ids 1..${LEVEL_COUNT}`, () => {
    expect(LEVELS.map((l) => l.id)).toEqual(Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1));
  });

  it('every shipped level passes the checker', () => {
    for (const level of LEVELS) expect(checkLevel(level), level.name).toMatchObject({ ok: true, errors: [] });
  });

  it('levels survive a JSON round trip', () => {
    expect(JSON.parse(JSON.stringify(LEVELS))).toEqual(LEVELS);
  });

  it('rejects broken levels', () => {
    const bad: Level = {
      format: 1,
      id: 1,
      name: 'bad',
      size: { x: 17, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 0, y: 0, z: 0, color: 1 },
        { x: 0, y: 5, z: 0, color: 2 },
      ],
      seed: 1,
      bufferPct: 0.5,
    };
    const errors = validateLevelFormat(bad).join('\n');
    expect(errors).toMatch(/size.x=17/);
    expect(errors).toMatch(/duplicate/);
    expect(errors).toMatch(/out of bounds/);
    expect(errors).toMatch(/bufferPct/);
    expect(errors).toMatch(/2 colors/);
  });
});

describe('Rng', () => {
  it('is deterministic per seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    const seqA = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seqA);
    expect(new Rng(43).next()).not.toBe(seqA[0]);
  });
});

describe('version', () => {
  it('package.json, index.html (and android build.gradle if present) agree', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
    const html = readFileSync('index.html', 'utf8').match(/name="app-version" content="([^"]+)"/)?.[1];
    expect(html).toBe(pkg);
    let gradle: string | undefined;
    try {
      gradle = readFileSync('android/app/build.gradle', 'utf8');
    } catch {
      return; // android project not generated yet
    }
    expect(gradle.match(/versionName "([^"]+)"/)?.[1]).toBe(pkg);
  });
});
