// PreToolUse hook for both Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json).
// Enforces Read-Guards, destructive Git-Guardrails, and pre-commit `scripts/check.mjs --fast`.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck } from '../check.mjs';
import { checkReadPath, checkShellCommand } from './guard-lib.ts';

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
    const res = runCheck({ cwd: REPO_ROOT, full: false, useCache: true });
    if (!res.ok) {
      respond(isAgy, false, `Pre-Commit-Check failed (commit blocked):\n${res.output}`);
    }
  }
  respond(isAgy, true);
}

// Other tools: allow
respond(isAgy, true);
