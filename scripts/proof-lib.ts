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

export interface ProofLevels {
  /** First fun level (intro / win / shop flows). */
  intro: number;
  /** Mid-sized fun level (id >= 5) whose front cannons fire immediately. */
  fun: number;
  /** Second mid-sized fun level (different from `fun`, for drag/gesture variety). */
  funAlt: number;
  /** First three puzzle levels (for puzzle peel proof). */
  puzzles: [number, number, number];
}

/** Picks proof level ids by `kind` from `LEVEL_SPECS` so curve rearrangements do not break proof steps. */
export function pickProofLevels(specs: readonly { id: number; kind: string }[]): ProofLevels {
  const intro = specs.find((s) => s.kind === 'fun');
  const midFuns = specs.filter((s) => s.kind === 'fun' && s.id >= 5);
  const puzzles = specs.filter((s) => s.kind === 'puzzle');
  if (!intro) throw new Error('proof requires at least one fun level');
  if (midFuns.length < 2) throw new Error(`proof requires at least 2 fun levels with id >= 5 (found ${midFuns.length})`);
  if (puzzles.length < 3) throw new Error(`proof requires at least 3 puzzle levels (found ${puzzles.length})`);
  return {
    intro: intro.id,
    fun: midFuns[0]!.id,
    funAlt: midFuns[1]!.id,
    puzzles: [puzzles[0]!.id, puzzles[1]!.id, puzzles[2]!.id],
  };
}

export interface MechanicLevels {
  /** First level with Schloss-Steine. */
  lockStones: number;
  /** First level with a locked column (Gitter + Schlüssel-Zähler). */
  lockedColumn: number;
  /** First level with Farb-Combo. */
  colorCombo: number;
  /** First level with Verdeckte Kanonen (hidden back row). */
  hiddenBackRow: number;
}

/** Picks proof level ids by mechanic from the schedule, so moving an introduction does not break proof steps. */
export function pickMechanicLevels(
  specs: readonly {
    id: number;
    mechanics?: { lockStones?: boolean; lockedColumn?: unknown; colorCombo?: boolean; hiddenBackRow?: boolean };
  }[],
): MechanicLevels {
  const first = (name: string, f: (m: NonNullable<(typeof specs)[number]['mechanics']>) => unknown): number => {
    const id = specs.find((s) => s.mechanics && f(s.mechanics))?.id;
    if (id === undefined) throw new Error(`proof requires a level with ${name}`);
    return id;
  };
  return {
    lockStones: first('lockStones', (m) => m.lockStones),
    lockedColumn: first('lockedColumn', (m) => m.lockedColumn),
    colorCombo: first('colorCombo', (m) => m.colorCombo),
    hiddenBackRow: first('hiddenBackRow', (m) => m.hiddenBackRow),
  };
}

/** Extracts all numeric `?level=<N>` literals from `scripts/proof.mjs` source text. */
export function extractLiteralProofLevelIds(source: string): number[] {
  const ids: number[] = [];
  for (const m of source.matchAll(/\?level=(\d+)/g)) {
    ids.push(Number(m[1]));
  }
  return ids;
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
