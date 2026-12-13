import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireLock, parseOnly, planSections } from '../scripts/proof-lib';

describe('parseOnly', () => {
  it('reads --only N,M, --only=N,M and PROOF_ONLY; nothing means all', () => {
    expect(parseOnly(['--only', '17,18'], undefined)).toEqual(new Set(['17', '18']));
    expect(parseOnly(['--only=18'], undefined)).toEqual(new Set(['18']));
    expect(parseOnly([], ' 12 , 13 ')).toEqual(new Set(['12', '13']));
    expect(parseOnly(['--only', '7'], '12')).toEqual(new Set(['7']));
    expect(parseOnly([], undefined)).toBeNull();
    expect(parseOnly([], '')).toBeNull();
  });
});

describe('planSections', () => {
  const sections = [{ id: '1' }, { id: '3' }, { id: '12' }, { id: '13', after: '12' }, { id: '14', after: '13' }, { id: '15' }, { id: '15' }];
  const ids = (plan: ReturnType<typeof planSections>) => plan.map((p) => `${p.section.id}${p.setup ? '+setup' : ''}`);

  it('runs everything in order without setups when nothing is selected', () => {
    expect(ids(planSections(sections, null, ['1', '3']))).toEqual(['1', '3', '12', '13', '14', '15', '15']);
  });

  it('adds the base sections and lets a section without its predecessor set up its own state', () => {
    expect(ids(planSections(sections, new Set(['14']), ['1', '3']))).toEqual(['1', '3', '14+setup']);
    expect(ids(planSections(sections, new Set(['13', '14']), ['1', '3']))).toEqual(['1', '3', '13+setup', '14']);
    expect(ids(planSections(sections, new Set(['15']), ['1', '3']))).toEqual(['1', '3', '15', '15']);
  });

  it('rejects unknown ids', () => {
    expect(() => planSections(sections, new Set(['99']), ['1'])).toThrow(/unknown proof section\(s\): 99/);
  });
});

describe('acquireLock', () => {
  const lockPath = () => join(mkdtempSync(join(tmpdir(), 'proof-lock-')), 'proof.lock');

  it('writes the pid, makes a second caller wait for the owner, then hands over', async () => {
    const path = lockPath();
    const release = await acquireLock(path);
    expect(readFileSync(path, 'utf8')).toBe(String(process.pid));
    const waitedFor: number[] = [];
    let second = false;
    const pending = acquireLock(path, { pollMs: 10, onWait: (pid) => waitedFor.push(pid) }).then((r) => {
      second = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(second).toBe(false);
    expect(waitedFor).toEqual([process.pid]);
    release();
    const release2 = await pending;
    expect(existsSync(path)).toBe(true);
    release2();
    expect(existsSync(path)).toBe(false);
  });

  it('takes over a lock whose owner process is gone', async () => {
    const path = lockPath();
    writeFileSync(path, '2147483646');
    const waitedFor: number[] = [];
    const release = await acquireLock(path, { pollMs: 10, onWait: (pid) => waitedFor.push(pid) });
    expect(waitedFor).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe(String(process.pid));
    release();
  });
});
