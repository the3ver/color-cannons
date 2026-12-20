import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The proof takes over 10 minutes; a syntax error (e.g. from a merge) must fail `npm test` right away.
describe('script syntax', () => {
  it.each([
    'scripts/proof.mjs',
    'scripts/proof-sheet.mjs',
    'scripts/bench.mjs',
    'scripts/bench-puzzles.mjs',
    'scripts/check.mjs',
    'scripts/bump-version.mjs',
    'scripts/hooks/pre-tool-guard.mjs',
    'scripts/hooks/stop-check.mjs',
  ])('%s parses', (file) => {
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe('style.css', () => {
  it('has balanced braces (a merge once dropped one and swallowed the following rules)', () => {
    const css = readFileSync('src/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });
});
