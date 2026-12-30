// PreToolUse hook for both Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json).
// Enforces Read-Guards, destructive Git-Guardrails, and pre-commit `scripts/check.mjs --fast`.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck } from '../check.mjs';
import { checkoutOf, checkReadPath, checkShellCommand, commitDirs } from './guard-lib.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function readStdin() {
  try {
    return readFileSync(0, 'utf8').trim();
  } catch {
    return '';
  }
}

function respond(isAgy, allowed, reason) {
  if (isAgy) {
    console.log(JSON.stringify(allowed ? { decision: 'allow' } : { decision: 'deny', reason }));
    process.exit(0);
  }
  if (!allowed) {
    console.error(reason);
    process.exit(2);
  }
  process.exit(0);
}

/** Runs the check in the checkout of this repo that `command` commits to. */
function checkCommit(command) {
  // Antigravity sends the directory of the command as `Cwd`, Claude Code only the session's `cwd`.
  const session = typeof payload.cwd === 'string' ? payload.cwd : REPO_ROOT;
  const cwd = typeof args.Cwd === 'string' ? resolve(session, args.Cwd) : session;
  const own = checkoutOf(REPO_ROOT);
  const dirs = commitDirs(command, cwd, homedir());
  const targets = new Set();
  for (const dir of dirs.length ? dirs : [null]) {
    const checkout = dir === null ? null : checkoutOf(dir);
    if (!own || !checkout) {
      return `Cannot determine which checkout this commit goes to${dir === null ? '' : ` (${dir})`}: commit blocked. Run "git -C <absolute path> commit" as a command of its own.`;
    }
    if (checkout.repo === own.repo) targets.add(checkout.top);
  }
  // Two checks can outlast the hook timeout, and a timed out hook lets the command through.
  if (targets.size > 1) return `Commits to ${targets.size} checkouts in one command: commit blocked. Commit one checkout per command.`;
  const [top] = targets;
  if (!top) return null;
  const res = runCheck({ cwd: top, full: false, useCache: true });
  return res.ok ? null : `Pre-Commit-Check failed in ${top} (commit blocked):\n${res.output}`;
}

const raw = readStdin();
if (!raw) process.exit(0);

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const isAgy = Boolean(payload.toolCall);
const toolName = isAgy ? payload.toolCall.name : payload.tool_name;
const args = isAgy ? (payload.toolCall.args ?? {}) : (payload.tool_input ?? {});

if (toolName === 'Read' || toolName === 'read_file') {
  const filePath = args.file_path ?? args.Path ?? args.path ?? '';
  // Claude Code and Antigravity both send the session's working directory as `cwd`.
  const cwd = typeof payload.cwd === 'string' ? payload.cwd : undefined;
  const reason = checkReadPath(filePath, REPO_ROOT, cwd);
  if (reason) respond(isAgy, false, reason);
  respond(isAgy, true);
}

if (toolName === 'Bash' || toolName === 'run_command') {
  const command = args.command ?? args.CommandLine ?? '';
  const decision = checkShellCommand(command);
  if (decision.action === 'deny') {
    respond(isAgy, false, decision.reason);
  }
  if (decision.action === 'check-commit') {
    const reason = checkCommit(command);
    if (reason) respond(isAgy, false, reason);
  }
  respond(isAgy, true);
}

// Other tools: allow
respond(isAgy, true);
