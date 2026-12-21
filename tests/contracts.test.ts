import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateLevelFormat } from '../src/core/level';
import { Rng } from '../src/core/rng';
import { LEVEL_COUNT, MAX_SIZE, type Level } from '../src/core/types';
import { LEVEL_SPECS, LEVELS } from '../src/levels';
import { checkLevel } from '../src/levels/check';
import { BONUS_DEMO_SPEC } from '../src/levels/bonus-demo';
import { SPECIAL_LEVEL_SPECS } from '../src/levels/special';
import { TUTORIAL_LEVELS } from '../src/levels/tutorial';
import { WORLD_SIZE, WORLDS } from '../src/levels/worlds';

describe('level format', () => {
  it(`ships ${LEVEL_COUNT} levels with ids 1..${LEVEL_COUNT}`, () => {
    expect(LEVEL_COUNT).toBe(LEVEL_SPECS.length);
    expect(LEVEL_COUNT).toBe(WORLDS.length * WORLD_SIZE);
    expect(MAX_SIZE).toBe(24);
    expect(LEVELS.map((l) => l.id)).toEqual(Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1));
  }, 60000);

  it('special, tutorial and bonus-demo ids lie above all regular level ids and never collide', () => {
    const extra = [...SPECIAL_LEVEL_SPECS.map((s) => s.id), ...TUTORIAL_LEVELS.map((t) => t.level.id), BONUS_DEMO_SPEC.id];
    expect(TUTORIAL_LEVELS.map((t) => t.level.id)).toEqual([301, 302, 303]);
    expect(BONUS_DEMO_SPEC.id).toBe(901);
    expect(Math.min(...extra)).toBeGreaterThan(LEVEL_COUNT);
    expect(new Set(extra).size).toBe(extra.length);
  });

  it('every shipped level passes the checker', () => {
    for (const level of LEVELS) expect(checkLevel(level), level.name).toMatchObject({ ok: true, errors: [] });
  }, 60000);

  it('levels survive a JSON round trip', () => {
    expect(JSON.parse(JSON.stringify(LEVELS))).toEqual(LEVELS);
  });

  it('rejects broken levels', () => {
    const bad: Level = {
      format: 1,
      id: 1,
      name: 'bad',
      size: { x: MAX_SIZE + 1, y: 2, z: 2 },
      voxels: [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 0, y: 0, z: 0, color: 1 },
        { x: 0, y: 5, z: 0, color: 2 },
      ],
      seed: 1,
    };
    const errors = validateLevelFormat(bad).join('\n');
    expect(errors).toMatch(new RegExp(`size\\.x=${MAX_SIZE + 1}`));
    expect(errors).toMatch(/duplicate/);
    expect(errors).toMatch(/out of bounds/);
    expect(errors).toMatch(/2 colors/);
  });

  it('reports invalid colors without counting them, no false duplicates on oversized grids', () => {
    const level: Level = {
      format: 1,
      id: 1,
      name: 'bad',
      size: { x: 2, y: MAX_SIZE + 4, z: MAX_SIZE + 4 },
      voxels: [
        { x: 0, y: 0, z: MAX_SIZE, color: 0 },
        { x: 0, y: 1, z: 0, color: 1 },
        { x: 1, y: 0, z: 0, color: 9 as never },
      ],
      seed: 1,
    };
    const errors = validateLevelFormat(level).join('\n');
    expect(errors).toMatch(/invalid color 9/);
    expect(errors).toMatch(/2 colors/);
    expect(errors).not.toMatch(/duplicate/);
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

  it('int rejects an empty range', () => {
    expect(() => new Rng(1).int(5, 3)).toThrow();
  });
});

describe('version', () => {
  it('package.json, index.html, app.ts fallback (and android build.gradle if present) agree', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
    const html = readFileSync('index.html', 'utf8').match(/name="app-version" content="([^"]+)"/)?.[1];
    expect(html).toBe(pkg);
    const appSrc = readFileSync('src/ui/app.ts', 'utf8');
    expect(appSrc).toMatch(/meta\[name="app-version"\][^;\n]*\|\|\s*__APP_VERSION__/);
    expect(__APP_VERSION__).toBe(pkg);
    if (!existsSync('android/app/build.gradle')) return; // android project not generated yet
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(gradle.match(/versionName "([^"]+)"/)?.[1]).toBe(pkg);
  });

  it('package-lock.json version and root package version agree with package.json', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
      version?: string;
      packages?: { ''?: { version?: string } };
    };
    expect(lock.version).toBe(pkg);
    expect(lock.packages?.['']?.version).toBe(pkg);
  });

  it('android versionCode = major*10000 + minor*100 + patch of package.json version (monotonic)', () => {
    if (!existsSync('android/app/build.gradle')) return;
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
    const [major, minor, patch] = pkg.split('.').map(Number) as [number, number, number];
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(Number(gradle.match(/versionCode (\d+)/)?.[1])).toBe(major * 10000 + minor * 100 + patch);
  });
});

describe('apk signing', () => {
  it('debug build signs with the committed android/app/debug.keystore (stable key, updates without uninstall)', () => {
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(gradle).toMatch(/signingConfigs\s*{.*debug\s*{.*storeFile file\('debug\.keystore'\)/s);
    expect(gradle).toMatch(/buildTypes\s*{.*debug\s*{.*signingConfig signingConfigs\.debug/s);
    expect(existsSync('android/app/debug.keystore')).toBe(true);
  });
});

describe('layout contracts', () => {
  it('item-bar flows below the HUD instead of using a fixed top offset', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/--safe-top:\s*env\(safe-area-inset-top,\s*0px\)/);
    const screenBlock = css.match(/\.screen\s*\{[^}]*\}/)?.[0] ?? '';
    expect(screenBlock).toContain('var(--safe-top)');
    const barBlock = css.match(/\.item-bar\s*\{[^}]*\}/)?.[0] ?? '';
    expect(barBlock).not.toBe('');
    expect(barBlock).not.toMatch(/position:\s*absolute/);
    expect(barBlock).not.toMatch(/(?:^|[\s;])top\s*:/);
  });
});

describe('gitignore', () => {
  // Worktrees link node_modules as a symlink; `node_modules/` only matches directories,
  // so `git add -A` committed the symlink once (PR #74 main merge, 2026-12-15).
  it('ignores node_modules as a symlink, not only as a directory', async () => {
    const { execFileSync } = await import('node:child_process');
    const status = (path: string) => {
      try {
        execFileSync('git', ['check-ignore', '-q', '--no-index', path]);
        return 'ignored';
      } catch {
        return 'tracked';
      }
    };
    expect(status('some/worktree/node_modules')).toBe('ignored');
  });
});

describe('release workflow', () => {
  const yml = readFileSync('.github/workflows/apk.yml', 'utf8');
  const stepIndex = (name: string) => yml.indexOf(`- name: ${name}`);

  it('checks tag version against package.json before install and build', () => {
    const check = stepIndex('Version matches tag');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(yml.indexOf('- uses: actions/setup-node'));
    expect(check).toBeLessThan(stepIndex('Install'));
    expect(check).toBeLessThan(stepIndex('Build debug APK'));
    const step = yml.slice(check, yml.indexOf('\n\n', check));
    expect(step).toContain("if: env.TAG != ''");
    expect(step).toContain('"v$version" = "$TAG"');
    expect(step).toContain("require('./package.json').version");
    expect(step).toContain('exit 1');
  });

  it('builds the APK only for tags and manual runs, not for pull requests (Actions minutes)', () => {
    const stepOf = (marker: string) => {
      const start = yml.indexOf(marker);
      expect(start).toBeGreaterThan(-1);
      const next = yml.indexOf('\n      - ', start + 1);
      return yml.slice(start, next === -1 ? undefined : next);
    };
    const notOnPr = "if: github.event_name != 'pull_request'";
    for (const marker of ['- name: Set up Java', '- name: Build debug APK', '- name: Upload APK']) {
      expect(stepOf(marker)).toContain(notOnPr);
    }
    for (const marker of ['- name: Install', '- name: Tests']) {
      expect(stepOf(marker)).not.toContain('if:');
    }
  });

  it('cancels superseded pull request runs but never tag runs', () => {
    expect(yml).toMatch(/concurrency:\n\s+group: .*github\.event\.pull_request\.number \|\| github\.event\.inputs\.tag \|\| github\.ref/);
    expect(yml).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  });

  it('keeps manual runs with different tags in separate concurrency groups', () => {
    const group = /group: (.*)/.exec(yml.slice(yml.indexOf('concurrency:')))?.[1] ?? '';
    expect(group).toContain('github.event.inputs.tag');
    expect(group.indexOf('inputs.tag')).toBeLessThan(group.indexOf('github.ref'));
  });

  it('uses github.base_ref only via env and does not refetch the base branch', () => {
    expect(yml).not.toMatch(/run:[^\n]*\$\{\{\s*github\.base_ref/);
    expect(yml).not.toMatch(/git fetch/);
    expect(yml).toMatch(/BASE_REF:\s*\$\{\{\s*github\.base_ref\s*\}\}/);
  });
});

describe('AGENTS.md', () => {
  const agents = readFileSync('AGENTS.md', 'utf8');
  const docs = readdirSync('docs').filter((f) => f.endsWith('.md'));

  it('bleibt höchstens 10 KB (Details gehören nach docs/)', () => {
    expect(Buffer.byteLength(agents, 'utf8')).toBeLessThanOrEqual(10 * 1024);
  });

  it('verlinkt jede Datei in docs/', () => {
    const unlinked = docs.filter((f) => !agents.includes(`docs/${f}`));
    expect(unlinked).toEqual([]);
  });

  it('verweist nur auf vorhandene docs/-Dateien', () => {
    const refs = [...agents.matchAll(/docs\/[\w./-]+?\.md/g)].map((m) => m[0]);
    expect(refs.filter((r) => !existsSync(r))).toEqual([]);
  });
});
