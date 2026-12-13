import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEVEL_SPECS } from '../src/levels';
import { collectCoveredLevelIds, PUZZLE_CHUNKS } from './puzzle-suite';

describe('puzzle test chunk coverage', () => {
  it('PUZZLE_CHUNKS union covers every entry in LEVEL_SPECS exactly once without gaps or overlaps', () => {
    const expectedIds = LEVEL_SPECS.map((s) => s.id);
    const coveredIds = collectCoveredLevelIds(PUZZLE_CHUNKS, LEVEL_SPECS);
    expect(coveredIds).toEqual(expectedIds);
    expect(new Set(coveredIds).size).toBe(expectedIds.length);
  });

  it('every entry in PUZZLE_CHUNKS has a matching test file invoking definePuzzleChunkSuite', () => {
    const ids = PUZZLE_CHUNKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const chunk of PUZZLE_CHUNKS) {
      const file = resolve(import.meta.dirname, `puzzles-${chunk.id}.test.ts`);
      expect(existsSync(file), `missing test file for chunk "${chunk.id}": ${file}`).toBe(true);
      const src = readFileSync(file, 'utf8');
      expect(src, `${file} must call definePuzzleChunkSuite('${chunk.id}')`).toContain(
        `definePuzzleChunkSuite('${chunk.id}')`,
      );
    }
  });
});
