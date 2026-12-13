// Pure helpers for scripts/proof.mjs: section selection (`--only`) and the one-proof-at-a-time lock.
// Erasable TypeScript only: Node loads this file directly (type stripping), vitest tests it.
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';

/** Section ids from `--only 17,18`, `--only=17,18` or `PROOF_ONLY=17,18`; null = run everything. */
export function parseOnly(argv: readonly string[], env: string | undefined): Set<string> | null {
  let raw: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--only') raw = argv[i + 1];
    else if (a.startsWith('--only=')) raw = a.slice('--only='.length);
  }
  raw ??= env;
  if (raw === undefined || raw.trim() === '') return null;
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export interface SectionInfo {
  id: string;
  /** Id of the section whose end state this one starts from. */
  after?: string;
}

/**
 * Sections to run, in their order. `only` null = all. Otherwise the selected ids plus `baseIds`
 * (always run). A section whose `after` section does not run gets `setup: true` and sets its
 * start state itself.
 */
export function planSections<T extends SectionInfo>(
  sections: readonly T[],
  only: ReadonlySet<string> | null,
  baseIds: readonly string[],
): Array<{ section: T; setup: boolean }> {
  if (only) {
    const known = new Set(sections.map((s) => s.id));
    const unknown = [...only].filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`unknown proof section(s): ${unknown.join(', ')} (known: ${[...known].join(', ')})`);
  }
  const wanted = only ? new Set([...baseIds, ...only]) : null;
  const picked = sections.filter((s) => !wanted || wanted.has(s.id));
  const ran = new Set<string>();
  return picked.map((section) => {
    const setup = section.after !== undefined && !ran.has(section.after);
    ran.add(section.id);
    return { section, setup };
  });
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A lock file without a pid this old was left by a process that died between create and write. */
const EMPTY_LOCK_STALE_MS = 10000;

/**
 * Exclusive lock file holding the owner's pid. Waits (no timeout) while a live process holds it,
 * calls `onWait(pid)` whenever the owner changes, and takes over a lock whose owner is dead.
 * Returns the release function.
 */
export async function acquireLock(
  path: string,
  { onWait = (_pid: number) => {}, pollMs = 1000 }: { onWait?: (pid: number) => void; pollMs?: number } = {},
): Promise<() => void> {
  let lastOwner = -1;
  for (;;) {
    try {
      const fd = openSync(path, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return () => {
        try {
          if (readFileSync(path, 'utf8').trim() === String(process.pid)) unlinkSync(path);
        } catch {
          // already gone
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    let content: string;
    let ageMs: number;
    try {
      content = readFileSync(path, 'utf8').trim();
      ageMs = Date.now() - statSync(path).mtimeMs;
    } catch {
      continue; // released between open and read
    }
    const pid = Number(content);
    const stale = content === '' ? ageMs > EMPTY_LOCK_STALE_MS : !Number.isInteger(pid) || pid <= 0 || !pidAlive(pid);
    if (stale) {
      try {
        // Only remove the lock we judged stale, not one a faster waiter just created.
        if (readFileSync(path, 'utf8').trim() === content) unlinkSync(path);
      } catch {
        // someone else removed it
      }
      continue;
    }
    if (content !== '' && pid !== lastOwner) {
      lastOwner = pid;
      onWait(pid);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
