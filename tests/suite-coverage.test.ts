import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEVEL_COUNT } from '../src/core/types';
import { WORLDS } from '../src/levels/worlds';
import { DURATION_CHUNKS } from './duration-suite';

const ALL_IDS = Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1);
const dir = import.meta.dirname;

function sortedIds(ranges: readonly (readonly [number, number])[]): number[] {
  const ids: number[] = [];
  for (const [from, to] of ranges) for (let id = from; id <= to; id++) ids.push(id);
  return ids.sort((a, b) => a - b);
}

describe('bot and duration test chunk coverage', () => {
  it('bot sections (bot.test.ts + bot-levels-*.test.ts) cover every level 1..LEVEL_COUNT exactly once', () => {
    const files = ['bot.test.ts', ...readdirSync(dir).filter((f) => /^bot-levels-\d+-\d+\.test\.ts$/.test(f))];
    const ranges = files.map((f): [number, number] => {
      const m = readFileSync(resolve(dir, f), 'utf8').match(/defineBotLevelSuite\([^,]+,\s*LEVELS\.slice\((\d+),\s*(\d+)\)/);
      expect(m, `${f} calls defineBotLevelSuite with LEVELS.slice(a, b)`).not.toBeNull();
      const range: [number, number] = [Number(m![1]) + 1, Number(m![2])];
      const name = f.match(/^bot-levels-(\d+)-(\d+)\./);
      if (name) expect(range, `${f} slice matches file name`).toEqual([Number(name[1]), Number(name[2])]);
      return range;
    });
    expect(sortedIds(ranges)).toEqual(ALL_IDS);
  });

  it('duration chunks cover every level 1..LEVEL_COUNT exactly once and each has its test file', () => {
    expect(sortedIds(Object.values(DURATION_CHUNKS))).toEqual(ALL_IDS);
    const files = readdirSync(dir).filter((f) => /^duration-\d+-\d+\.test\.ts$/.test(f));
    expect(files.map((f) => f.slice('duration-'.length, -'.test.ts'.length)).sort()).toEqual(Object.keys(DURATION_CHUNKS).sort());
    for (const chunk of Object.keys(DURATION_CHUNKS)) {
      const src = readFileSync(resolve(dir, `duration-${chunk}.test.ts`), 'utf8');
      expect(src, `duration-${chunk}.test.ts calls defineDurationSuite('${chunk}')`).toContain(`defineDurationSuite('${chunk}')`);
    }
  });

  it('every world has its puzzle curve test file', () => {
    const files = readdirSync(dir).filter((f) => /^puzzles-curve-\d+\.test\.ts$/.test(f));
    expect(files.sort()).toEqual(WORLDS.map((w) => `puzzles-curve-${w.id}.test.ts`).sort());
    for (const w of WORLDS) {
      const src = readFileSync(resolve(dir, `puzzles-curve-${w.id}.test.ts`), 'utf8');
      expect(src, `puzzles-curve-${w.id}.test.ts calls defineCurveSuite(${w.id})`).toContain(`defineCurveSuite(${w.id})`);
    }
  });
});
