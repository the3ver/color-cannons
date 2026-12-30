// Stop hook for both Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json).
// Runs fast check (`tsc --noEmit` + `test:fast`) when code/test files changed, with loop protection.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck } from '../check.mjs';
import { checkoutOf, hasRelevantCodeChanges } from './guard-lib.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function readStdin() {
  try {
    return readFileSync(0, 'utf8').trim();
  } catch {
    return '';
  }
}

function allowStop(isAgy) {
  if (isAgy) console.log('{}');
  process.exit(0);
}

const raw = readStdin();
let payload = {};
if (raw) {
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = {};
  }
}

const isAgy = 'continuationActive' in payload || 'terminationReason' in payload || payload.hookEventName === 'Stop';

// Loop protection: never block twice in the same turn or on error/cancel.
if (payload.stop_hook_active === true || payload.continuationActive === true) {
  allowStop(isAgy);
}
if (
  typeof payload.terminationReason === 'string' &&
  ['USER_CANCELED', 'ERROR', 'MAX_INVOCATIONS', 'MAX_FORCED_INVOCATIONS', 'MAX_TOKEN_BUDGET_EXCEEDED'].includes(payload.terminationReason)
) {
  allowStop(isAgy);
}

// Check the checkout the session works in. Outside this repo (or unknown): the one of this hook.
const session = typeof payload.cwd === 'string' ? checkoutOf(payload.cwd) : null;
const root = session && session.repo === checkoutOf(REPO_ROOT)?.repo ? session.top : REPO_ROOT;

// Skip check when no code/test/config files were modified in the working tree.
const status = spawnSync('git', ['status', '--porcelain=v1', '-uall'], { cwd: root, encoding: 'utf8' });
if (status.status !== 0 || !hasRelevantCodeChanges(status.stdout)) {
  allowStop(isAgy);
}

const res = runCheck({ cwd: root, full: false, useCache: true });
if (res.ok) {
  allowStop(isAgy);
}

const reason = `Fast check failed (tsc + test:fast) in ${root}:\n${res.output}`;
if (isAgy) {
  console.log(JSON.stringify({ decision: 'continue', reason }));
} else {
  console.log(JSON.stringify({ decision: 'block', reason }));
}
process.exit(0);
