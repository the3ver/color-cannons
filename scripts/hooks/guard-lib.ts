// Pure guard logic for Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json).
// Erasable TypeScript only: Node loads this file directly, Vitest tests it.
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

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
 * Returns a human-readable deny reason if reading `filePath` is blocked by Read-Guards,
 * or `null` if allowed. `repoRoot` is the checkout of the hook script, `sessionCwd` the
 * working directory from the hook payload. Inside its own worktree (the one of `repoRoot`
 * or of `sessionCwd`) the rules apply relative to that worktree, everywhere else relative
 * to the main checkout.
 */
export function checkReadPath(filePath: string, repoRoot: string = process.cwd(), sessionCwd?: string): string | null {
  if (!filePath) return null;
  const repo = resolve(repoRoot);
  const mainRoot = repo.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '');
  const cwd = sessionCwd ? resolve(sessionCwd) : repo;
  const target = resolve(cwd, filePath);
  const ownWorktrees = [repo === mainRoot ? null : repo, worktreeOf(mainRoot, cwd)];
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

export interface ShellGuardDecision {
  action: 'allow' | 'deny' | 'check-commit';
  reason?: string;
}

/** Splits a shell command line into top-level command segments (best-effort outside quotes). */
function splitSegments(command: string): string[] {
  const segments: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote && command[i - 1] !== '\\') quote = null;
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';' || ch === '\n') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

/** Strips leading env assignments (e.g. `FOO=1 git ...`) and `git` global flags (`-C dir`, `-c k=v`). */
function parseGitSubcommand(segment: string): { subcmd: string; rest: string } | null {
  const trimmed = segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s+)*/, '');
  const m = /^git(?:\s+(?:-[Cc]\s+\S+|--git-dir(?:=\S+|\s+\S+)|--work-tree(?:=\S+|\s+\S+)|--no-pager))*\s+([a-z-]+)(.*)$/s.exec(trimmed);
  if (!m) return null;
  return { subcmd: m[1]!, rest: m[2] ?? '' };
}

/**
 * Inspects a shell command for destructive git operations (deny) or `git commit` (run check first).
 */
export function checkShellCommand(command: string): ShellGuardDecision {
  if (!command?.trim()) return { action: 'allow' };

  let needsCommitCheck = false;

  for (const seg of splitSegments(command)) {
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
