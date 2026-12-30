// Quiet check wrapper: runs Biome check (lint + format) + `tsc --noEmit` + Vitest.
// Green: 1 line with duration. Red: only the error output (non-zero exit).
// Usage: node scripts/check.mjs [--fast|--full] [--no-cache]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

export const FAST_EXCLUDES = [
  'tests/levels.test.ts',
  'tests/bot-levels-*.test.ts',
  'tests/puzzles-*.test.ts',
  'tests/duration-*.test.ts',
  'tests/contracts.test.ts',
];

const RELEVANT_RE =
  /^(src\/|tests\/|scripts\/|package\.json$|tsconfig\.json$|biome\.json$|vite\.config\.ts$|index\.html$|android\/app\/build\.gradle$)/;

function stripAnsi(s) {
  return stripVTControlCharacters(s);
}

/** Extracts only the failure block from noisy Vitest dot-reporter output. */
export function extractVitestErrors(stdout, stderr) {
  const combined = stripAnsi(`${stdout}\n${stderr}`).replace(/\r\n/g, '\n');
  const lines = combined.split('\n');
  const markerIdx = lines.findIndex(
    (l) => l.includes('Failed Tests') || l.includes('Failed Suites') || /^\s*FAIL\s+/.test(l) || /^\s*⎯+/.test(l),
  );
  const relevant = (markerIdx >= 0 ? lines.slice(markerIdx) : lines).filter((l) => !/^[·*x\s]+$/.test(l) || l.trim() === '');
  return relevant.join('\n').trim();
}

/** Extracts passed test count from Vitest summary line (e.g. "Tests  848 passed (848)"). */
export function parsePassedTests(stdout) {
  const clean = stripAnsi(stdout);
  const m = /Tests\s+(\d+)\s+passed/.exec(clean);
  return m ? Number(m[1]) : null;
}

/** Computes a content fingerprint for the current repo working tree (returns null outside git). */
export function computeFingerprint(cwd) {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  const status = spawnSync('git', ['status', '--porcelain=v1', '-uall'], { cwd, encoding: 'utf8' });
  if (head.status !== 0 || status.status !== 0) return null;

  const hash = createHash('sha256');
  hash.update(head.stdout.trim());
  hash.update('\0');
  hash.update(status.stdout);

  for (const rawLine of status.stdout.split('\n')) {
    if (rawLine.length < 4) continue;
    const rel = rawLine
      .slice(3)
      .replace(/^.* -> /, '')
      .trim();
    if (!RELEVANT_RE.test(rel)) continue;
    const full = join(cwd, rel);
    hash.update('\0');
    hash.update(rel);
    if (existsSync(full) && statSync(full).isFile()) {
      hash.update(readFileSync(full));
    } else {
      hash.update('<deleted>');
    }
  }
  return hash.digest('hex').slice(0, 24);
}

function cachePathFor(cwd) {
  const id = createHash('sha256').update(resolve(cwd)).digest('hex').slice(0, 12);
  return join(tmpdir(), `color-cannons-check-${id}.json`);
}

function readCache(cwd, mode, fingerprint) {
  if (!fingerprint) return null;
  const p = cachePathFor(cwd);
  if (!existsSync(p)) return null;
  try {
    const data = JSON.parse(readFileSync(p, 'utf8'));
    if (data.mode === mode && data.fingerprint === fingerprint && data.status === 'ok') return data;
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writeCache(cwd, mode, fingerprint, tests) {
  if (!fingerprint) return;
  try {
    writeFileSync(cachePathFor(cwd), JSON.stringify({ mode, fingerprint, status: 'ok', tests, ts: Date.now() }), 'utf8');
  } catch {
    // best effort
  }
}

export function runCheck({ cwd = process.cwd(), full = false, useCache = true } = {}) {
  const t0 = performance.now();
  const mode = full ? 'full' : 'fast';
  // Fresh worktrees have none; say so instead of failing with "exited with code null".
  if (!existsSync(join(cwd, 'node_modules/.bin/biome'))) {
    const output = `node_modules is missing in ${cwd}: run "npm ci" there or symlink node_modules (docs/arbeitsablauf.md).`;
    return { ok: false, cached: false, output };
  }
  const fingerprint = useCache ? computeFingerprint(cwd) : null;

  if (useCache) {
    const cached = readCache(cwd, mode, fingerprint);
    if (cached) {
      const s = ((performance.now() - t0) / 1000).toFixed(2);
      const count = cached.tests !== null ? `${cached.tests} tests` : 'tests';
      return { ok: true, cached: true, output: `CHECK OK (cached): biome + tsc + ${count} (${s}s)` };
    }
  }

  // 1. Biome check (lint + format)
  const biomeBin = join(cwd, 'node_modules/.bin/biome');
  const biome = spawnSync(biomeBin, ['check', '--error-on-warnings', '--colors=off', '.'], { cwd, encoding: 'utf8' });
  if (biome.status !== 0) {
    const err = `${biome.stdout ?? ''}\n${biome.stderr ?? ''}`.trim() || `biome exited with code ${biome.status}`;
    return { ok: false, cached: false, output: err };
  }

  // 2. TypeScript typecheck
  const tscBin = join(cwd, 'node_modules/.bin/tsc');
  const tsc = spawnSync(tscBin, ['--noEmit'], { cwd, encoding: 'utf8' });
  if (tsc.status !== 0) {
    const err = `${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`.trim() || `tsc exited with code ${tsc.status}`;
    return { ok: false, cached: false, output: err };
  }

  // 3. Vitest
  const vitestBin = join(cwd, 'node_modules/.bin/vitest');
  const vitestArgs = ['run', '--reporter=dot', '--bail=1'];
  if (!full) {
    for (const pattern of FAST_EXCLUDES) vitestArgs.push('--exclude', pattern);
  }
  const vitest = spawnSync(vitestBin, vitestArgs, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', NO_COLOR: '1' },
  });
  if (vitest.status !== 0) {
    const err = extractVitestErrors(vitest.stdout ?? '', vitest.stderr ?? '') || `vitest exited with code ${vitest.status}`;
    return { ok: false, cached: false, output: err };
  }

  const tests = parsePassedTests(vitest.stdout ?? '');
  if (useCache) writeCache(cwd, mode, fingerprint, tests);
  const s = ((performance.now() - t0) / 1000).toFixed(1);
  const count = tests !== null ? `${tests} tests` : 'tests';
  return { ok: true, cached: false, output: `CHECK OK: biome + tsc + ${count} (${s}s)` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = new Set(process.argv.slice(2));
  const full = args.has('--full');
  const useCache = !args.has('--no-cache');
  const res = runCheck({ cwd: process.cwd(), full, useCache });
  if (res.ok) {
    console.log(res.output);
    process.exit(0);
  } else {
    console.error(res.output);
    process.exit(1);
  }
}
