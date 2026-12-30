import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error ESM script without .d.ts
import { bumpVersionInDir, computeVersionCode, parseSemver, resolveNextVersion } from '../scripts/bump-version.mjs';
// @ts-expect-error ESM script without .d.ts
import { extractVitestErrors, parsePassedTests } from '../scripts/check.mjs';
import { checkReadPath, checkShellCommand, commitDirs, hasRelevantCodeChanges } from '../scripts/hooks/guard-lib';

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

describe('read guard in worktrees', () => {
  let main = '';
  let x = '';
  let x2 = '';

  // A main checkout with the hook scripts and two worktrees whose names share a prefix.
  beforeAll(() => {
    main = realpathSync(mkdtempSync(join(tmpdir(), 'cc-guard-')));
    x = join(main, '.claude/worktrees/x');
    x2 = join(main, '.claude/worktrees/x-2');
    cpSync('scripts/hooks', join(main, 'scripts/hooks'), { recursive: true });
    cpSync('scripts/check.mjs', join(main, 'scripts/check.mjs'));
    writeFileSync(join(main, 'package.json'), '{ "type": "module" }\n');
    mkdirSync(join(main, '.git'));
    for (const wt of [x, x2]) {
      mkdirSync(join(wt, 'src/core'), { recursive: true });
      writeFileSync(join(wt, '.git'), 'gitdir: elsewhere\n');
    }
    mkdirSync(join(main, '.claude/worktrees/leftover/src'), { recursive: true });
  });
  afterAll(() => rmSync(main, { recursive: true, force: true }));

  const own = (file: string, cwd = x) => checkReadPath(file, main, cwd);

  it('allows a session in a worktree to read the files of that worktree', () => {
    expect(own(join(x, 'src/core/game.ts'))).toBeNull();
    expect(own(join(x, 'proof/1-level-list.png'))).toBeNull();
    expect(own(join(x, 'src/core/game.ts'), join(x, 'src/core'))).toBeNull();
    expect(own('src/core/game.ts')).toBeNull();
    expect(own('game.ts', join(x, 'src/core'))).toBeNull();
    expect(own('../core/game.ts', join(x, 'src/core'))).toBeNull();
  });

  it('keeps the noise and secret rules inside the own worktree', () => {
    for (const file of [
      'node_modules/three/package.json',
      'dist/index.js',
      'proof/trace.log',
      'android/app/build/out.apk',
      '.env',
      '.env.local',
      'certs/server.pem',
      'secrets/signing.key',
      '.claude/worktrees/y/a.ts',
    ]) {
      expect(own(join(x, file)), file).not.toBeNull();
      expect(own(file), file).not.toBeNull();
    }
    // relative path resolved against the session directory
    expect(own('three/package.json', join(x, 'node_modules'))).toMatch(/node_modules/);
  });

  it('keeps foreign worktrees blocked, also with similar names and ".."', () => {
    expect(own(join(x2, 'src/a.ts'))).toMatch(/worktrees/);
    expect(own(join(x, 'src/a.ts'), x2)).toMatch(/worktrees/);
    expect(own(`${x}/../x-2/src/a.ts`)).toMatch(/worktrees/);
    expect(own('../x-2/src/a.ts')).toMatch(/worktrees/);
    expect(own(join(x, 'src/a.ts'), `${x}/../x-2`)).toMatch(/worktrees/);
    expect(own(join(x, 'src/a.ts'), join(main, '.claude/worktrees'))).toMatch(/worktrees/);
  });

  it('keeps worktrees blocked from the main checkout and from folders that are no worktree', () => {
    const file = join(x, 'src/a.ts');
    expect(checkReadPath(file, main)).toMatch(/worktrees/);
    expect(own(file, main)).toMatch(/worktrees/);
    expect(own(file, join(main, 'src'))).toMatch(/worktrees/);
    expect(own(file, '/elsewhere')).toMatch(/worktrees/);
    const leftover = join(main, '.claude/worktrees/leftover');
    expect(own(join(leftover, 'src/a.ts'), leftover)).toMatch(/worktrees/);
  });

  it('applies the rules of the main checkout to a session started inside a worktree', () => {
    expect(checkReadPath(join(x, 'src/a.ts'), x, main)).toBeNull();
    expect(checkReadPath(join(x2, 'src/a.ts'), x, x)).toMatch(/worktrees/);
    expect(checkReadPath('../x-2/.env', x, x)).not.toBeNull();
    expect(checkReadPath(join(main, '.env'), x, x)).toMatch(/\.env/);
    expect(checkReadPath(join(main, 'src/a.ts'), x, x)).toBeNull();
  });

  it('passes the cwd of the hook payload to the read guard (Claude Code and Antigravity)', () => {
    const run = (payload: object) =>
      spawnSync('node', [join(main, 'scripts/hooks/pre-tool-guard.mjs')], { input: JSON.stringify(payload), encoding: 'utf8' });
    const claude = (file: string, cwd: unknown) => run({ tool_name: 'Read', tool_input: { file_path: file }, cwd }).status;
    expect(claude(join(x, 'src/a.ts'), x)).toBe(0);
    expect(claude(join(x2, 'src/a.ts'), x)).toBe(2);
    expect(claude(join(x, '.env'), x)).toBe(2);
    expect(claude(join(x, 'node_modules/a.js'), x)).toBe(2);
    expect(claude(join(x, 'src/a.ts'), main)).toBe(2);
    expect(claude(join(main, '.env'), 42)).toBe(2);

    const agy = (file: string) => run({ toolCall: { name: 'read_file', args: { Path: file } }, cwd: x }).stdout;
    expect(JSON.parse(agy(join(x, 'src/a.ts')))).toEqual({ decision: 'allow' });
    expect(JSON.parse(agy(join(x2, 'src/a.ts')))).toMatchObject({ decision: 'deny' });
  });
});

describe('commit target directory', () => {
  const dirs = (command: string, cwd = '/repo') => commitDirs(command, cwd, '/home/u');

  it('follows cd and git -C to the checkout that gets the commit', () => {
    expect(dirs('git commit -m x')).toEqual(['/repo']);
    expect(dirs('git add -A && git commit -m "cd /x"')).toEqual(['/repo']);
    expect(dirs('cd /wt && git commit -m x')).toEqual(['/wt']);
    expect(dirs('cd /wt\ngit commit -m x')).toEqual(['/wt']);
    expect(dirs('cd sub; cd .. && git commit', '/wt')).toEqual(['/wt']);
    expect(dirs('git -C /wt commit -m x')).toEqual(['/wt']);
    expect(dirs('cd /a && git -C b -C c commit')).toEqual(['/a/b/c']);
    expect(dirs('git -C "/my wt" commit')).toEqual(['/my wt']);
    expect(dirs("git -c user.name='A B' -C /wt commit")).toEqual(['/wt']);
    expect(dirs('cd ~/wt && git commit')).toEqual(['/home/u/wt']);
    expect(dirs('cd $X && git -C /wt commit')).toEqual(['/wt']);
    expect(dirs('git -C /a commit && git -C /b commit')).toEqual(['/a', '/b']);
    expect(dirs('git commit && cd /wt')).toEqual(['/repo']);
    expect(dirs('git status')).toEqual([]);
  });

  it('gives up (null) instead of guessing', () => {
    for (const command of [
      'cd $WT && git commit',
      'cd "$(pwd)/x" && git commit',
      'cd && git commit',
      'cd - && git commit',
      'cd ~bob && git commit',
      'cd /a /b && git commit',
      '(cd /wt && git commit)\ntrue; (cd /wt; git commit -m y)',
      'cd /wt | cat; git commit',
      'cd /wt &\ngit commit',
      'if true; then cd /wt; fi; git commit',
      'pushd /wt && git commit',
      'source env.sh && git commit',
      'cat <<EOF > notes\ncd /elsewhere\nEOF\ngit commit -m x',
      'git -C "$WT" commit',
      'git --git-dir=/x/.git commit',
      'git --work-tree /x commit',
      'GIT_DIR=/x/.git git commit',
      'export GIT_DIR=/x/.git && git commit',
    ]) {
      expect(dirs(command), command).toContain(null);
    }
  });

  it('does not assume that a conditional cd ran', () => {
    for (const command of [
      'false && cd /clean; git commit',
      'true || cd /clean; git commit',
      'true || cd /clean && git commit',
      'false && cd /clean || git commit',
      'false && cd /clean\ngit commit',
      'false &&\ncd /clean\ngit commit',
      'false && \\\ncd /clean\ngit commit',
      'false && # why\ncd /clean\ngit commit',
      'if false\nthen\ncd /clean\nfi\ngit commit',
      'f() {\ncd /clean\n}\ngit commit',
      'while false\ndo\ncd /clean\ndone\ngit commit',
      'set -P\ncd link/.. && git commit',
    ]) {
      expect(dirs(command), command).toEqual([null]);
    }
    expect(dirs('npm test && cd /wt && git add -A && git commit')).toEqual(['/wt']);
    expect(dirs('cd /wt || exit 1\ngit commit')).toEqual(['/wt']);
    expect(dirs('cd /wt &&\ngit commit')).toEqual(['/wt']);
  });

  it('reads no operators, quotes or line continuations out of comments', () => {
    for (const command of [
      'false && cd /clean\n# &&\ngit commit',
      'false && cd /clean && true # &&\ngit commit',
      "false && cd /clean # it's off\ngit commit",
    ]) {
      expect(dirs(command), command).toEqual([null]);
    }
    expect(dirs('echo # not continued \\\ncd /wt && git commit')).toEqual(['/wt']);
    expect(dirs('cd /wt # && cd /clean\ngit commit')).toEqual(['/wt']);
    expect(checkShellCommand("git status # it's fine\ngit reset --hard")).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('echo a\\ #b; git reset --hard')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('echo $# a#b; git reset --hard')).toMatchObject({ action: 'deny' });
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax
    expect(checkShellCommand('echo ${x/ #a/}; git reset --hard')).toMatchObject({ action: 'deny' });
    expect(checkShellCommand('git push \\\n  --force')).toMatchObject({ action: 'deny' });
  });

  it('resolves cd -P and git -C physically, plain cd logically', () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cc-cd-')));
    mkdirSync(join(tmp, 'wt/sub'), { recursive: true });
    mkdirSync(join(tmp, 'clean'));
    const clean = join(tmp, 'clean');
    const link = join(clean, 'link');
    symlinkSync(join(tmp, 'wt/sub'), link);
    const wt = [join(tmp, 'wt')];
    expect(dirs('cd -P link/.. && git commit', clean)).toEqual(wt);
    expect(dirs('cd -P link && cd .. && git commit', clean)).toEqual(wt);
    expect(dirs('cd link && git -C .. commit', clean)).toEqual(wt);
    expect(dirs('git -C .. commit', link)).toEqual(wt);
    expect(dirs('cd link/.. && git commit', clean)).toEqual([clean]);
    rmSync(tmp, { recursive: true, force: true });
  });

  it('flags a commit behind quoted global flags', () => {
    expect(checkShellCommand('git -C "/my wt" commit -m x')).toEqual({ action: 'check-commit' });
    expect(checkShellCommand('git -c user.name="A B" commit -m x')).toEqual({ action: 'check-commit' });
    expect(checkShellCommand('git -C "/my wt" reset --hard')).toMatchObject({ action: 'deny' });
  });
});

describe('commit check and stop hook in worktrees', () => {
  let tmp = '';
  let main = '';
  let x = '';
  let sib = '';
  let other = '';

  const git = (dir: string, ...args: string[]) => {
    const res = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' });
    expect(res.status, res.stderr).toBe(0);
  };
  // Stub check tools: biome fails in a checkout that has `src/broken`.
  const addTools = (dir: string) => {
    mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
    for (const tool of ['biome', 'tsc', 'vitest']) {
      const bin = join(dir, 'node_modules/.bin', tool);
      writeFileSync(bin, tool === 'biome' ? '#!/bin/sh\n[ ! -e src/broken ] || { echo "broken in $PWD"; exit 1; }\n' : '#!/bin/sh\n');
      chmodSync(bin, 0o755);
    }
  };
  const setBroken = (dir: string, broken: boolean) => {
    rmSync(join(dir, 'src/broken'), { force: true });
    rmSync(join(dir, 'src/touched'), { force: true });
    writeFileSync(join(dir, broken ? 'src/broken' : 'src/touched'), `${Math.random()}`);
  };

  beforeAll(() => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cc-hooks-')));
    main = join(tmp, 'cc');
    x = join(main, '.claude/worktrees/x');
    sib = join(tmp, 'cc-sib');
    other = join(tmp, 'other');
    cpSync('scripts/hooks', join(main, 'scripts/hooks'), { recursive: true });
    cpSync('scripts/check.mjs', join(main, 'scripts/check.mjs'));
    mkdirSync(join(main, 'src'));
    writeFileSync(join(main, 'src/a.ts'), 'a\n');
    writeFileSync(join(main, 'package.json'), '{ "type": "module" }\n');
    writeFileSync(join(main, '.gitignore'), 'node_modules\n.claude/worktrees\n');
    for (const dir of [main, other]) {
      mkdirSync(dir, { recursive: true });
      git(dir, 'init', '-qb', 'main');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', 'init', '--allow-empty');
    }
    git(main, 'worktree', 'add', '-q', x, '-b', 'x');
    git(main, 'worktree', 'add', '-q', sib, '-b', 'sib');
    for (const dir of [main, x, sib]) addTools(dir);
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const hook = (name: string, payload: object) =>
    spawnSync('node', [join(main, 'scripts/hooks', name)], { input: JSON.stringify(payload), encoding: 'utf8' });
  const commit = (cwd: string, command = 'git commit -m x') =>
    hook('pre-tool-guard.mjs', { tool_name: 'Bash', cwd, tool_input: { command } });
  const stop = (cwd: string, extra: object = {}) => hook('stop-check.mjs', { cwd, ...extra });

  it('blocks commit and turn end for errors in the worktree while the main checkout is clean', () => {
    setBroken(main, false);
    setBroken(x, true);
    setBroken(sib, true);
    for (const res of [
      commit(x),
      commit(join(x, 'src')),
      commit(sib),
      commit(main, `git -C ${x} commit -m x`),
      commit(main, `cd ${x} && git commit -m x`),
    ]) {
      expect(res.status).toBe(2);
      expect(res.stderr).toMatch(/broken in .*(\/x|cc-sib)/);
    }
    expect(commit(main, `git commit -m x && git -C ${x} commit -m y`).stderr).toMatch(/one checkout per command/);
    for (const dir of [x, join(x, 'src'), sib]) {
      expect(JSON.parse(stop(dir).stdout)).toMatchObject({ decision: 'block' });
    }
    expect(stop(x, { stop_hook_active: true }).stdout).toBe('');
  });

  it('passes a clean worktree while the main checkout is broken, without reusing its cache entry', () => {
    setBroken(main, false);
    setBroken(x, false);
    expect(commit(main).status).toBe(0); // cached green for the main checkout
    expect(commit(x).status).toBe(0);
    setBroken(main, true);
    expect(commit(x).status).toBe(0);
    expect(stop(x).stdout).toBe('');
    expect(commit(main).status).toBe(2);
    expect(JSON.parse(stop(main).stdout)).toMatchObject({ decision: 'block' });
    setBroken(x, true);
    setBroken(main, false);
    expect(commit(x).status).toBe(2);
  });

  it('does not check checkouts of other repos, and checks its own checkout on stop there', () => {
    setBroken(main, true);
    expect(commit(other).status).toBe(0);
    expect(commit(main, `git -C ${other} commit -m x`).status).toBe(0);
    expect(JSON.parse(stop(other).stdout)).toMatchObject({ decision: 'block' });
  });

  it('blocks a commit whose target checkout cannot be determined', () => {
    setBroken(main, false);
    for (const command of ['cd $WT && git commit', `cd ${tmp}/missing; git commit`, `git -C ${tmp} commit`]) {
      const res = commit(main, command);
      expect(res.status, command).toBe(2);
      expect(res.stderr).toMatch(/Cannot determine/);
    }
  });

  it('uses the Cwd of an Antigravity run_command', () => {
    setBroken(main, false);
    setBroken(x, true);
    const res = hook('pre-tool-guard.mjs', { toolCall: { name: 'run_command', args: { CommandLine: 'git commit', Cwd: x } }, cwd: main });
    expect(JSON.parse(res.stdout)).toMatchObject({ decision: 'deny' });
  });

  it('reports a worktree without node_modules instead of passing it', () => {
    setBroken(x, false);
    expect(commit(x).status).toBe(0);
    rmSync(join(x, 'node_modules'), { recursive: true });
    const res = commit(x);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/node_modules is missing in .*\/x.*npm ci/);
    expect(JSON.parse(stop(x).stdout).reason).toMatch(/node_modules is missing/);
    addTools(x);
  });
});

describe('read guard with symlinks', () => {
  let tmp = '';
  let main = '';
  let x = '';
  let link = '';

  beforeAll(() => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cc-link-')));
    main = join(tmp, 'repos/cc');
    x = join(main, '.claude/worktrees/x');
    link = join(tmp, 'github/cc');
    for (const dir of [join(x, 'src'), join(main, 'src'), join(main, '.claude/worktrees/x-2'), join(tmp, 'shared/node_modules')]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(join(x, '.git'), 'gitdir: elsewhere\n');
    writeFileSync(join(main, '.claude/worktrees/x-2/.git'), 'gitdir: elsewhere\n');
    writeFileSync(join(main, '.env'), 'FAKE=1\n');
    symlinkSync('repos', join(tmp, 'github'));
    symlinkSync('.env', join(main, 'innocent.txt'));
    symlinkSync('../.env', join(main, 'src/dangling-ok.txt'));
    symlinkSync('missing.pem', join(main, 'src/dangling.txt'));
    symlinkSync(join(main, '.env'), join(x, 'main-env'));
    symlinkSync('../x-2', join(x, 'sibling'));
    symlinkSync(join(tmp, 'shared/node_modules'), join(main, 'node_modules'));
    symlinkSync('loop', join(main, 'loop'));
  });
  afterAll(() => {
    unlinkSync(join(tmp, 'github'));
    rmSync(tmp, { recursive: true, force: true });
  });

  it('applies the rules to the real path of a symlinked repo path', () => {
    expect(checkReadPath(join(link, '.env'), main, main)).toMatch(/\.env/);
    expect(checkReadPath('.env', main, link)).toMatch(/\.env/);
    expect(checkReadPath(join(link, 'src/new.key'), main, main)).toMatch(/\.key/);
    expect(checkReadPath(join(link, 'dist/not/yet/there.js'), main, main)).toMatch(/dist/);
    expect(checkReadPath(join(link, 'src/a.ts'), main, main)).toBeNull();
    expect(checkReadPath(join(link, '.env'), link, link)).toMatch(/\.env/);
  });

  it('keeps the own worktree readable through a symlinked path', () => {
    const linked = join(link, '.claude/worktrees/x');
    expect(checkReadPath(join(x, 'src/a.ts'), main, linked)).toBeNull();
    expect(checkReadPath(join(linked, 'src/a.ts'), main, x)).toBeNull();
    expect(checkReadPath('src/a.ts', main, linked)).toBeNull();
    expect(checkReadPath(join(linked, '.env'), main, linked)).toMatch(/\.env/);
    expect(checkReadPath(join(link, '.claude/worktrees/x-2/a.ts'), main, linked)).toMatch(/worktrees/);
  });

  it('follows symlinks inside the repo, also dangling ones and ".." behind them', () => {
    expect(checkReadPath(join(main, 'innocent.txt'), main, main)).toMatch(/\.env/);
    expect(checkReadPath(join(main, 'src/dangling-ok.txt'), main, main)).toMatch(/\.env/);
    expect(checkReadPath(join(main, 'src/dangling.txt'), main, main)).toMatch(/\.pem/);
    expect(checkReadPath(join(x, 'main-env'), main, x)).toMatch(/\.env/);
    expect(checkReadPath(join(x, 'sibling/a.ts'), main, x)).toMatch(/worktrees/);
    expect(checkReadPath(`${x}/sibling/../x-2/a.ts`, main, x)).toMatch(/worktrees/);
    expect(checkReadPath(join(main, 'loop/a.ts'), main, main)).toMatch(/symlink/);
  });

  it('still blocks a blocked name that points outside the repo', () => {
    expect(checkReadPath(join(main, 'node_modules/three/package.json'), main, main)).toMatch(/node_modules/);
    expect(checkReadPath(join(link, 'node_modules/a.js'), main, main)).toMatch(/node_modules/);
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
