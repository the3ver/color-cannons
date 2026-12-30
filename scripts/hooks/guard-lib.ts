// Pure guard logic for Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json).
// Erasable TypeScript only: Node loads this file directly, Vitest tests it.
import { spawnSync } from 'node:child_process';
import { existsSync, readlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

const BLOCKED_DIRS = ['node_modules', 'dist', 'proof', '.claude/worktrees', 'android/app/build'];

const PROOF_IMAGE_RE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Path of `path` below `dir` with forward slashes, or `null` if it is `dir` itself or outside. */
function below(dir: string, path: string): string | null {
  const rel = relative(dir, path).replace(/\\/g, '/');
  return !rel || rel === '..' || rel.startsWith('../') || isAbsolute(rel) ? null : rel;
}

/**
 * The worktree under `<mainRoot>/.claude/worktrees` that contains `dir`, or `null`.
 * A worktree has a `.git` entry; the outermost one wins, so nested repos do not count.
 */
function worktreeOf(mainRoot: string, dir: string): string | null {
  const worktrees = join(mainRoot, '.claude/worktrees');
  let found: string | null = null;
  for (let d = dir; below(worktrees, d); d = dirname(d)) {
    if (existsSync(join(d, '.git'))) found = d;
  }
  return found;
}

/**
 * `path` (relative to the real directory `base`) with every symlink followed, component by
 * component like the kernel does, so that `..` and files that do not exist yet work too.
 * `null` for a symlink loop.
 */
function realPath(path: string, base: string = process.cwd()): string | null {
  let links = 0;
  const walk = (from: string, rest: string): string | null => {
    const { root } = parse(rest);
    let cur = root ? resolve(from, root) : from;
    for (const part of rest.slice(root.length).split(sep === '\\' ? /[\\/]/ : '/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        cur = dirname(cur);
        continue;
      }
      const next = join(cur, part);
      let link: string;
      try {
        link = readlinkSync(next);
      } catch {
        cur = next; // no symlink, or does not exist
        continue;
      }
      if (++links > 40) return null;
      const followed = walk(cur, link);
      if (followed === null) return null;
      cur = followed;
    }
    return cur;
  };
  return walk(base, path);
}

const mainRootOf = (repo: string) => repo.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '');

/** Applies the Read-Guard rules to one spelling of the target. */
function denyReason(target: string, mainRoot: string, ownWorktrees: (string | null)[]): string | null {
  const own = ownWorktrees.find((root) => root !== null && below(root, target) !== null);
  const rel = below(own ?? mainRoot, target);
  if (rel === null) return null;

  for (const dir of BLOCKED_DIRS) {
    const re = new RegExp(`(?:^|/)${dir.replace(/\./g, '\\.')}(?:/|$)`);
    if (re.test(rel)) {
      if (dir === 'proof' && PROOF_IMAGE_RE.test(rel)) {
        continue;
      }
      return `Read-Guard: reading "${dir}/" is blocked (generated/noise directory).`;
    }
  }

  const base = rel.split('/').pop() ?? '';
  if (/^\.env(?:\.|$)/i.test(base)) {
    return `Read-Guard: reading "${base}" is blocked (sensitive env file).`;
  }
  if (/\.(?:pem|key)$/i.test(base)) {
    return `Read-Guard: reading "${base}" is blocked (private key/certificate).`;
  }

  return null;
}

/**
 * Returns a human-readable deny reason if reading `filePath` is blocked by Read-Guards,
 * or `null` if allowed. `repoRoot` is the checkout of the hook script, `sessionCwd` the
 * working directory from the hook payload. Inside its own worktree (the one of `repoRoot`
 * or of `sessionCwd`) the rules apply relative to that worktree, everywhere else relative
 * to the main checkout.
 *
 * The rules apply to the path as written and to the real file behind all symlinks; either
 * one can block. So a symlink neither hides a secret nor opens a blocked name.
 */
export function checkReadPath(filePath: string, repoRoot: string = process.cwd(), sessionCwd?: string): string | null {
  if (!filePath) return null;
  const repo = resolve(repoRoot);
  const cwd = sessionCwd ? resolve(sessionCwd) : repo;
  const written = resolve(cwd, filePath);
  const realRepo = realPath(repo);
  const realCwd = realPath(cwd);
  // Physically (`link/..` leaves the link target) and after collapsing `..` in the string.
  const realTargets = [realCwd && realPath(filePath, realCwd), realPath(written)];
  if (!realRepo || !realCwd || realTargets.includes(null)) {
    return `Read-Guard: reading "${filePath}" is blocked (symlink loop).`;
  }
  const mainRoot = mainRootOf(repo);
  const realMain = mainRootOf(realRepo);

  const ownWorktrees = [
    repo === mainRoot ? null : repo,
    worktreeOf(mainRoot, cwd),
    realRepo === realMain ? null : realRepo,
    worktreeOf(realMain, realCwd),
  ];
  const views: [string, string][] = [[written, mainRoot]];
  for (const target of realTargets as string[]) views.push([target, realMain]);
  // A symlinked path to the repo, then a symlink inside it that leads out (e.g. node_modules).
  for (let d = dirname(written); d !== dirname(d); d = dirname(d)) {
    if (realPath(d) === realMain) views.push([join(realMain, relative(d, written)), realMain]);
  }

  for (const [target, root] of views) {
    const reason = denyReason(target, root, ownWorktrees);
    if (reason) return reason;
  }
  return null;
}

export interface ShellGuardDecision {
  action: 'allow' | 'deny' | 'check-commit';
  reason?: string;
}

interface Segment {
  text: string;
  /** The operator before the segment; a line break after `&&` or `||` only continues it. */
  op: '&&' | '||' | ';';
}

/** Splits a shell command line into top-level command segments (best-effort outside quotes). */
function splitSegments(command: string): Segment[] {
  const segments: Segment[] = [];
  let op: Segment['op'] = ';';
  let cur = '';
  let wordStart = true; // only here does `#` begin a comment
  let braces = 0; // inside `${...}` it never does
  const end = (next: Segment['op']) => {
    const text = cur.trim();
    cur = '';
    wordStart = true;
    if (text) segments.push({ text, op });
    // A line break after `&&` or `||` (also with a comment between) does not end the chain.
    if (text || next !== ';') op = next;
  };
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (ch === '\\' && quote !== "'") {
      const next = command[++i] ?? '';
      if (next !== '\n') {
        cur += ch + next; // escaped: no operator, quote or comment
        wordStart = false;
      }
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '$' && command[i + 1] === '{') braces++;
    else if (ch === '}' && braces) braces--;
    if (ch === '#' && wordStart && !braces) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      wordStart = false;
      continue;
    }
    if (ch === ';' || ch === '\n') {
      end(';');
      continue;
    }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      end(ch === '&' ? '&&' : '||');
      i++;
      continue;
    }
    cur += ch;
    wordStart = /[\s&|()<>]/.test(ch);
  }
  end(';');
  return segments;
}

// One shell word, quoted parts included (`-C "my dir"`, `user.name='A B'`).
const WORD = String.raw`(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"\\])+`;
const GIT_RE = new RegExp(
  String.raw`^git(?:\s+(?:-[Cc]\s+${WORD}|--git-dir(?:=${WORD}|\s+${WORD})|--work-tree(?:=${WORD}|\s+${WORD})|--no-pager))*\s+([a-z-]+)(.*)$`,
  's',
);

/** Strips leading env assignments (e.g. `FOO=1 git ...`) and `git` global flags (`-C dir`, `-c k=v`). */
function parseGitSubcommand(segment: string): { subcmd: string; rest: string } | null {
  const trimmed = segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s+)*/, '');
  const m = GIT_RE.exec(trimmed);
  if (!m) return null;
  return { subcmd: m[1]!, rest: m[2] ?? '' };
}

/**
 * Inspects a shell command for destructive git operations (deny) or `git commit` (run check first).
 */
export function checkShellCommand(command: string): ShellGuardDecision {
  if (!command?.trim()) return { action: 'allow' };

  let needsCommitCheck = false;

  for (const { text: seg } of splitSegments(command)) {
    const git = parseGitSubcommand(seg);
    if (!git) continue;
    const { subcmd, rest } = git;

    if (subcmd === 'reset' && /(?:^|\s)--hard(?:\s|$)/.test(rest)) {
      return { action: 'deny', reason: 'Git-Guardrail: "git reset --hard" is blocked (destructive).' };
    }
    if (subcmd === 'push' && (/(?:^|\s)(?:--force|-f)(?:\s|$)/.test(rest) || /(?:^|\s)\+\S+/.test(rest))) {
      return { action: 'deny', reason: 'Git-Guardrail: "git push --force/-f/+ref" is blocked (destructive).' };
    }
    if (subcmd === 'clean' && /(?:^|\s)(?:--force|-[a-zA-Z]*f[a-zA-Z]*)(?:\s|$)/.test(rest)) {
      return { action: 'deny', reason: 'Git-Guardrail: "git clean -f" is blocked (destructive).' };
    }
    if (subcmd === 'branch' && /(?:^|\s)-D(?:\s|$)/.test(rest)) {
      return { action: 'deny', reason: 'Git-Guardrail: "git branch -D" is blocked (destructive).' };
    }
    if (subcmd === 'checkout' && /^\s*(?:(?:-f|--force)\s+)?(?:--\s+)?\.(?:\s|$)/.test(rest)) {
      return { action: 'deny', reason: 'Git-Guardrail: "git checkout -- ." is blocked (destructive).' };
    }
    if (subcmd === 'commit' && !/(?:^|\s)(?:--help|-h)(?:\s|$)/.test(rest)) {
      needsCommitCheck = true;
    }
  }

  return needsCommitCheck ? { action: 'check-commit' } : { action: 'allow' };
}

interface ShellWord {
  value: string;
  /** False if the shell would expand it (variables, substitutions, globs, `~user`). */
  literal: boolean;
}

/** Splits a segment into words; `meta` collects unquoted operators (`( ) { } | & < >`). */
function shellWords(segment: string, home: string): { words: ShellWord[]; meta: string } {
  const words: ShellWord[] = [];
  let meta = '';
  let word: ShellWord | null = null;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;
    if (!quote && /[\s(){}|&<>]/.test(ch)) {
      if (!/\s/.test(ch)) meta += ch;
      if (word) words.push(word);
      word = null;
      continue;
    }
    const first = word === null;
    word ??= { value: '', literal: true };
    if (quote ? ch === quote : ch === "'" || ch === '"') {
      quote = quote ? null : (ch as "'" | '"');
    } else if (ch === '\\' && quote !== "'") {
      word.value += segment[++i] ?? '';
    } else if (first && ch === '~') {
      if (/^(?:$|[/\s;&|)])/.test(segment.slice(i + 1))) word.value += home;
      else word.literal = false;
    } else {
      if (quote !== "'" && (ch === '$' || ch === '`' || (!quote && /[*?[]/.test(ch)))) word.literal = false;
      word.value += ch;
    }
  }
  if (word) words.push(word);
  return { words, meta };
}

/** After these a `cd` may run later, never or repeatedly. */
const COMPOUND_WORDS = new Set(['if', 'then', 'elif', 'else', 'for', 'while', 'until', 'do', 'case', 'function']);

const GIT_ENV_RE = /^GIT_(?:DIR|WORK_TREE|COMMON_DIR)(?:=|$)/;

/** Where `chdir(path)` from `base` really ends up: symlinks count before `..`. */
function physicalDir(path: string, base: string): string | null {
  const realBase = realPath(base);
  return realBase && realPath(path, realBase);
}

/**
 * The directory of every `git commit` in `command`, following `cd` and `git -C` from `cwd`.
 * `null` wherever the shell alone knows it: the caller must not guess.
 */
export function commitDirs(command: string, cwd: string, home: string): (string | null)[] {
  const dirs: (string | null)[] = [];
  let dir: string | null = cwd;
  let redirected = false; // GIT_DIR and friends were exported
  // A later `cd` cannot be followed: heredoc text, compound command or `set -P` came before.
  let unsure = false;
  let conditional = false; // `dir` is only right as long as the `&&` chain holds

  for (const { text: segment, op } of splitSegments(command)) {
    if (conditional && op !== '&&') {
      dir = null;
      conditional = false;
    }
    const { words, meta } = shellWords(segment, home);
    let start = 0;
    while (/^[A-Za-z_]\w*=/.test(words[start]?.value ?? '')) start++;
    const gitEnv = words.some((w) => GIT_ENV_RE.test(w.value));
    const name = words[start]?.value;

    if (parseGitSubcommand(segment)?.subcmd === 'commit') {
      let target = dir;
      let elsewhere = redirected || gitEnv;
      for (let i = start + 1; i < words.length && words[i]!.value !== 'commit'; i++) {
        const flag = words[i]!.value;
        if (flag === '-c') i++;
        else if (flag === '-C') {
          const arg: ShellWord | undefined = words[++i];
          // git chdirs for real, so symlinks count before `..`.
          if (!arg?.literal || (target === null && !isAbsolute(arg.value))) target = null;
          else target = physicalDir(arg.value, target ?? cwd);
        } else if (/^--(?:git-dir|work-tree)(?:=|$)/.test(flag)) elsewhere = true;
      }
      dirs.push(elsewhere ? null : target);
    } else if (name === 'cd') {
      const args: ShellWord[] = words.slice(start + 1);
      let physical = false;
      while (/^(?:-L|-P|--)$/.test(args[0]?.value ?? '')) {
        const flag = args.shift()!.value;
        if (flag !== '--') physical = flag === '-P';
      }
      const [arg] = args;
      const known = !meta && !unsure && op !== '||' && args.length === 1 && arg!.literal && !arg!.value.startsWith('-');
      if (!known || (dir === null && !isAbsolute(arg!.value))) dir = null;
      else dir = physical ? physicalDir(arg!.value, dir ?? cwd) : resolve(dir ?? cwd, arg!.value);
      conditional ||= op === '&&';
    } else if (words.some((w) => w.value === 'cd' || w.value === 'pushd' || w.value === 'popd')) {
      dir = null;
    } else if (name === 'source' || name === '.' || name === 'eval') {
      dir = null;
    } else if (gitEnv) {
      redirected = true;
    }
    const setsPhysical = name === 'set' && words.some((w) => /^-\w*P|^physical$/.test(w.value));
    if (segment.includes('<<') || setsPhysical || COMPOUND_WORDS.has(name ?? '') || /[({]/.test(meta)) unsure = true;
  }
  return dirs;
}

/** Checkout that contains `dir` and the repository it belongs to, or `null` if git cannot tell. */
export function checkoutOf(dir: string): { top: string; repo: string } | null {
  const res = spawnSync('git', ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], {
    cwd: dir,
    encoding: 'utf8',
  });
  if (res.status !== 0) return null;
  const [top, repo] = res.stdout.trim().split('\n');
  return top && repo ? { top, repo } : null;
}

const CODE_CHANGE_RE =
  /^(src\/|tests\/|scripts\/|package\.json$|tsconfig\.json$|biome\.json$|vite\.config\.ts$|index\.html$|android\/app\/build\.gradle$)/;

/** Returns true if `git status --porcelain` contains changes to code/test/config files. */
export function hasRelevantCodeChanges(porcelainOutput: string): boolean {
  for (const line of porcelainOutput.split('\n')) {
    if (line.length < 4) continue;
    const rel = line
      .slice(3)
      .replace(/^.* -> /, '')
      .trim();
    if (CODE_CHANGE_RE.test(rel)) return true;
  }
  return false;
}
