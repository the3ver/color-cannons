import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error ESM script without .d.ts
import { bumpVersionInDir, computeVersionCode, parseSemver, resolveNextVersion } from '../scripts/bump-version.mjs';
// @ts-expect-error ESM script without .d.ts
import { extractVitestErrors, parsePassedTests } from '../scripts/check.mjs';
import { checkReadPath, checkShellCommand, hasRelevantCodeChanges } from '../scripts/hooks/guard-lib';

describe('guard-lib', () => {
  it('blocks reads to noise directories and sensitive files, allows project source files', () => {
    const root = '/repo';
    expect(checkReadPath('/repo/node_modules/three/package.json', root)).toMatch(/node_modules/);
    expect(checkReadPath('dist/assets/index.js', root)).toMatch(/dist/);
    expect(checkReadPath('proof/trace.log', root)).toMatch(/proof/);
    expect(checkReadPath('proof/1-level-list.png', root)).toBeNull();
    expect(checkReadPath('proof/sub/shot.webp', root)).toBeNull();
    expect(checkReadPath('.claude/worktrees/foo/src/main.ts', root)).toMatch(/\.claude\/worktrees/);
    expect(checkReadPath('android/app/build/outputs/apk/app.apk', root)).toMatch(/android\/app\/build/);
    expect(checkReadPath('.env', root)).toMatch(/\.env/);
    expect(checkReadPath('.env.local', root)).toMatch(/\.env/);
    expect(checkReadPath('certs/server.pem', root)).toMatch(/\.pem/);
    expect(checkReadPath('secrets/signing.key', root)).toMatch(/\.key/);

    expect(checkReadPath('src/ui/app.ts', root)).toBeNull();
    expect(checkReadPath('tests/contracts.test.ts', root)).toBeNull();
    expect(checkReadPath('scripts/check.mjs', root)).toBeNull();
    expect(checkReadPath('android/app/build.gradle', root)).toBeNull();
    // Worktree session root and paths outside repo root must not trigger Read-Guard
    expect(checkReadPath('/repo/.claude/worktrees/w/src/main.ts', '/repo/.claude/worktrees/w')).toBeNull();
    expect(checkReadPath('/home/dev/proof/a.txt', root)).toBeNull();
  });

  it('blocks destructive git commands and flags git commit for pre-commit check', () => {
    expect(checkShellCommand('git reset --hard')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git reset --hard HEAD~1')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git push --force origin feat/x')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git push -f')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git push origin +main')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git clean -fd')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git branch -D old-branch')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git checkout -- .')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git checkout .')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('cd repo && git reset --hard')).toMatchObject({ action: 'deny' });

    expect(checkShellCommand('git commit -m "feat: x"')).toEqual({ action: 'check-commit' });
    expect(checkShellCommand('git add -A && git commit -m "chore: x"')).toEqual({ action: 'check-commit' });

    expect(checkShellCommand('git status')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git push origin chore/p0-loop')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git push origin feat/a+b')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git push --force-with-lease origin chore/p0-loop')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git branch -d merged-branch')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git reset --soft HEAD~1')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git checkout -b x .')).toEqual({ action: 'allow' });
    expect(checkShellCommand('git checkout main .')).toEqual({ action: 'allow' });
    expect(checkShellCommand('echo "git reset --hard"')).toEqual({ action: 'allow' });
  });

  it('detects relevant code changes from git status --porcelain', () => {
    expect(hasRelevantCodeChanges(' M docs/spielregeln.md\n')).toBe(false);
    expect(hasRelevantCodeChanges(' M src/core/game.ts\n')).toBe(true);
    expect(hasRelevantCodeChanges('?? tests/new.test.ts\n')).toBe(true);
    expect(hasRelevantCodeChanges(' M scripts/check.mjs\n')).toBe(true);
  });
});

describe('bump-version', () => {
  it('parses semver, computes monotonic versionCode, and resolves patch/minor/major/explicit', () => {
    expect(parseSemver('0.4.55')).toEqual([0, 4, 55]);
    expect(computeVersionCode('0.4.55')).toBe(455);
    expect(computeVersionCode('1.2.3')).toBe(10203);
    expect(resolveNextVersion('0.4.54', 'patch')).toBe('0.4.55');
    expect(resolveNextVersion('0.4.54', 'minor')).toBe('0.5.0');
    expect(resolveNextVersion('0.4.54', 'major')).toBe('1.0.0');
    expect(resolveNextVersion('0.4.54', '0.4.99')).toBe('0.4.99');
    expect(() => resolveNextVersion('0.4.54', 'bad')).toThrow(/invalid semver/);
  });

  it('updates all version files atomically and rolls back nothing when validation fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cc-bump-'));
    mkdirSync(join(dir, 'android/app'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{\n  "name": "color-cannons",\n  "version": "0.4.54"\n}\n');
    writeFileSync(
      join(dir, 'package-lock.json'),
      '{\n  "name": "color-cannons",\n  "version": "0.4.54",\n  "packages": {\n    "": {\n      "name": "color-cannons",\n      "version": "0.4.54"\n    }\n  }\n}\n',
    );
    writeFileSync(join(dir, 'index.html'), '<meta name="app-version" content="0.4.54" />\n');
    writeFileSync(
      join(dir, 'android/app/build.gradle'),
      '        // (0.4.54 -> 454)\n        versionCode 454\n        versionName "0.4.54"\n',
    );

    const res = bumpVersionInDir(dir, '0.4.55');
    expect(res.version).toBe('0.4.55');
    expect(res.versionCode).toBe(455);
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version).toBe('0.4.55');
    const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
    expect(lock.version).toBe('0.4.55');
    expect(lock.packages[''].version).toBe('0.4.55');
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain('content="0.4.55"');
    const gradle = readFileSync(join(dir, 'android/app/build.gradle'), 'utf8');
    expect(gradle).toContain('versionCode 455');
    expect(gradle).toContain('versionName "0.4.55"');
    expect(gradle).toContain('(0.4.55 -> 455)');
  });
});

describe('check.mjs helpers & hook configs', () => {
  it('extracts vitest passed count and strips dot-reporter noise on failure', () => {
    expect(parsePassedTests(' Test Files  68 passed (68)\n      Tests  848 passed (848)\n')).toBe(848);
    const noisy = '······*····\n····x····\n⎯⎯⎯ Failed Tests 1 ⎯⎯⎯\n FAIL  tests/foo.test.ts > fails\nAssertionError: expected 1 to be 2\n';
    const cleaned = extractVitestErrors(noisy, '');
    expect(cleaned).not.toContain('····');
    expect(cleaned).toContain('AssertionError: expected 1 to be 2');
  });

  it('ships valid .claude/settings.json and .agents/hooks.json with Read-Guards and hooks', () => {
    const claude = JSON.parse(readFileSync('.claude/settings.json', 'utf8'));
    expect(claude.permissions.deny).toContain('Read(./node_modules/**)');
    expect(claude.permissions.deny).not.toContain('Read(./proof/**)');
    expect(claude.permissions.deny).toContain('Read(./dist/**)');
    expect(claude.hooks.PreToolUse.length).toBeGreaterThanOrEqual(1);
    expect(claude.hooks.Stop.length).toBeGreaterThanOrEqual(1);
    expect(claude.hooks.Stop[0].hooks[0].command).toContain('$CLAUDE_PROJECT_DIR');

    const agy = JSON.parse(readFileSync('.agents/hooks.json', 'utf8'));
    expect(agy['p0-guards'].PreToolUse.length).toBeGreaterThanOrEqual(2);
    expect(agy['p0-guards'].Stop.length).toBeGreaterThanOrEqual(1);
  });
});
