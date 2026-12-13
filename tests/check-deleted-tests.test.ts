import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractTestTitles, findDeletedTests } from '../scripts/check-deleted-tests';

describe('check-deleted-tests', () => {
  it('extracts it(...) and test(...) string-literal titles', () => {
    const src = `
      describe('suite', () => {
        it('keeps sub-tick accumulator', () => {});
        test("handles double quotes", () => {});
        it.skip(\`handles template title\`, () => {});
        helper.it('not a top-level test call', () => {});
      });
    `;
    expect(extractTestTitles(src)).toEqual([
      'keeps sub-tick accumulator',
      'handles double quotes',
      'handles template title',
    ]);
  });

  it('reports deleted or replaced test titles', () => {
    const base = new Map([
      [
        'tests/app.test.ts',
        `it('keeps sub-tick accumulator intact at very slow speed (speed=0.05)', () => {});\nit('stays', () => {});`,
      ],
    ]);
    const head = new Map([
      [
        'tests/app.test.ts',
        `it('does not shrink maxSteps below MAX_STEPS_PER_FRAME in slow motion (speed=0.5)', () => {});\nit('stays', () => {});`,
      ],
    ]);
    expect(findDeletedTests(base, head)).toEqual([
      { file: 'tests/app.test.ts', title: 'keeps sub-tick accumulator intact at very slow speed (speed=0.05)' },
    ]);
  });

  it('passes when tests are kept, added, or moved between touched files', () => {
    const base = new Map([['tests/a.test.ts', `it('alpha', () => {});\nit('beta', () => {});`]]);
    const head = new Map([
      ['tests/a.test.ts', `it('alpha', () => {});\nit('gamma', () => {});`],
      ['tests/b.test.ts', `it('beta', () => {});`],
    ]);
    expect(findDeletedTests(base, head)).toEqual([]);
  });

  it('reports when an entire test file is deleted', () => {
    const base = new Map([['tests/old.test.ts', `it('must stay', () => {});`]]);
    const head = new Map();
    expect(findDeletedTests(base, head)).toEqual([{ file: 'tests/old.test.ts', title: 'must stay' }]);
  });

  it('skips the workflow step when PR label tests-removed is set', () => {
    const workflow = readFileSync('.github/workflows/apk.yml', 'utf8');
    expect(workflow).toContain("if: github.event_name == 'pull_request' && !contains(github.event.pull_request.labels.*.name, 'tests-removed')");
  });
});
