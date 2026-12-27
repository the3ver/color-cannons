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
}

/** Sections to run, in their order. `only` null = all. Otherwise the selected ids plus `baseIds` (always run). */
export function planSections<T extends SectionInfo>(
  sections: readonly T[],
  only: ReadonlySet<string> | null,
  baseIds: readonly string[],
): T[] {
  if (only) {
    const known = new Set(sections.map((s) => s.id));
    const unknown = [...only].filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`unknown proof section(s): ${unknown.join(', ')} (known: ${[...known].join(', ')})`);
  }
  const wanted = only ? new Set([...baseIds, ...only]) : null;
  return sections.filter((s) => !wanted || wanted.has(s.id));
}

/** Processes of a full run; `--only` stays in one process. */
export const DEFAULT_SHARDS = 3;

/** Set by the parent for each child process: `"<index>/<count>"`, 0-based index. */
export function parseShard(env: string | undefined): { index: number; count: number } | null {
  if (env === undefined || env === '') return null;
  const m = /^(\d+)\/(\d+)$/.exec(env);
  const index = Number(m?.[1]);
  const count = Number(m?.[2]);
  if (!m || index >= count) throw new Error(`invalid PROOF_SHARD "${env}" (expected <index>/<count>, index < count)`);
  return { index, count };
}

/** How many processes to start: `PROOF_SHARDS=n`, else 1 with `--only` and `DEFAULT_SHARDS` for the full run. */
export function shardCount(env: string | undefined, only: ReadonlySet<string> | null): number {
  if (env === undefined || env === '') return only ? 1 : DEFAULT_SHARDS;
  const n = Number(env);
  if (!Number.isInteger(n) || n < 1) throw new Error(`invalid PROOF_SHARDS "${env}" (expected a positive integer)`);
  return n;
}

/**
 * Splits `items` into `count` shards of about equal total weight (longest first onto the lightest shard).
 * Deterministic, so every child computes the same split; each shard keeps the order of `items`.
 */
export function splitShards<T>(items: readonly T[], count: number, weight: (item: T) => number): T[][] {
  const owner = new Array<number>(items.length);
  const load = new Array<number>(count).fill(0);
  const order = items.map((_, i) => i).sort((a, b) => weight(items[b]!) - weight(items[a]!) || a - b);
  for (const i of order) {
    const k = load.indexOf(Math.min(...load));
    owner[i] = k;
    load[k]! += weight(items[i]!);
  }
  return load.map((_, k) => items.filter((_, i) => owner[i] === k));
}

export interface SectionTiming {
  label: string;
  s: number;
}

/** What a child process reports back to the parent. */
export interface ShardResult {
  completed: boolean;
  timings: SectionTiming[];
  /** Sections of this shard that did not finish (the first failed one and everything after it). */
  notRun: string[];
}

/** One message per shard that did not run through; empty = the whole run is green. */
export function shardFailures(shards: ReadonlyArray<{ code: number | null; result: ShardResult | null }>): string[] {
  return shards.flatMap(({ code, result }, i) => {
    if (code === 0 && result?.completed) return [];
    const open = result?.notRun.length ? `, not finished: ${result.notRun.join(', ')}` : result ? '' : ', no result';
    return [`shard ${i + 1}/${shards.length} failed (exit ${code ?? 'signal'}${open})`];
  });
}

/** Duration table, slowest first, with the wall-clock `total` as last line. */
export function formatTimings(timings: readonly SectionTiming[], total: number): string[] {
  const w = Math.max('total'.length, ...timings.map((t) => t.label.length));
  const row = (label: string, s: number) => `[proof]   ${label.padEnd(w)}  ${s.toFixed(1).padStart(6)}`;
  return [
    '[proof] durations (s), slowest first:',
    ...[...timings].sort((a, b) => b.s - a.s).map((t) => row(t.label, t.s)),
    row('total', total),
  ];
}

/** `Date.now()` of the frozen proof clock at load (ms). */
export const PROOF_CLOCK_START = 60_000;

interface FreezablePage {
  clock: { pauseAt(time: number): Promise<unknown> };
  addInitScript(script: () => void): Promise<unknown>;
}

/**
 * Fake clock that stands still from before the first load: time only passes through `clock.runFor`, so loading
 * takes no game time, and CSS and Web Animations follow that clock too. Call before the first `goto`.
 */
export async function installFrozenClock(page: FreezablePage): Promise<void> {
  // No `clock.install` first: the real milliseconds between it and `pauseAt` would end up in `performance.now()`.
  await page.clock.pauseAt(PROOF_CLOCK_START);
  // After the clock's own init script, so `performance` and `requestAnimationFrame` are the faked ones.
  await page.addInitScript(animationsOnFakeClock);
}

/**
 * Init script (runs in the page, so self-contained): every animation is held and its time set from the fake clock
 * once per fake frame. Chromium's compositor clock would otherwise run them in real time.
 *
 * `:active` rules never match: Chromium sets and releases the state after a tap on real timers, and the transition
 * it starts would reach a screenshot at a load-dependent point.
 */
export function animationsOnFakeClock(): void {
  const state = new WeakMap<Animation, { last: number; t: number }>();
  const track = (a: Animation) => {
    let s = state.get(a);
    if (!s) {
      s = { last: performance.now(), t: 0 };
      state.set(a, s);
    }
    return s;
  };
  const patched = new WeakSet<CSSStyleSheet>();
  const ignorePress = (rules: CSSRuleList) => {
    for (const rule of rules as unknown as Iterable<CSSStyleRule & CSSGroupingRule>) {
      // `:not(*)` matches nothing, and keeps `:not(:active)` true.
      if (rule.selectorText?.includes(':active')) rule.selectorText = rule.selectorText.replaceAll(':active', ':not(*)');
      if (rule.cssRules?.length) ignorePress(rule.cssRules);
    }
  };
  const sync = () => {
    for (const sheet of document.styleSheets ?? []) {
      if (patched.has(sheet)) continue;
      patched.add(sheet);
      ignorePress(sheet.cssRules);
    }
    const now = performance.now();
    // The game pauses its own Web Animations with the game; CSS animations keep running there.
    const gamePaused = document.getElementById('app')?.dataset.paused === 'true';
    for (const a of document.getAnimations()) {
      const s = track(a);
      if (!gamePaused || a instanceof CSSAnimation || a instanceof CSSTransition) s.t += (now - s.last) * a.playbackRate;
      s.last = now;
      const end = a.effect?.getComputedTiming().endTime;
      if (typeof end === 'number' && s.t >= end) {
        a.finish();
        // Chromium reports the end with its next real frame; the game's clean-up has to run on the fake clock.
        const done = a.onfinish;
        a.onfinish = null;
        done?.call(a, undefined as unknown as AnimationPlaybackEvent);
      } else {
        a.pause();
        a.currentTime = s.t;
      }
    }
  };
  // A short animation must not end in real time before the next fake frame: hold it from the start.
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const a = animate.apply(this, args);
    a.pause();
    a.currentTime = 0;
    track(a);
    return a;
  };
  const style = () => {
    const el = document.createElement('style');
    el.textContent = '*, *::before, *::after { animation-play-state: paused !important; }';
    document.documentElement.append(el);
  };
  if (document.documentElement) style();
  else document.addEventListener('DOMContentLoaded', style, { once: true });
  const frame = () => {
    sync();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  (window as unknown as { __proofSyncAnimations?: () => void }).__proofSyncAnimations = sync;
}

/**
 * Init script for PvP pages (self-contained). The host's random draws are fixed: room code `ABCDEF` and one match
 * seed, so both show the same values in every run.
 */
export function fixPvpRandom(): void {
  const random = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
    if (array instanceof Uint32Array && array.length === 1) array.fill(28);
    else if (array instanceof Uint8Array && array.length === 6) array.set([0, 1, 2, 3, 4, 5]);
    else return random(array as Uint8Array<ArrayBuffer>) as unknown as T;
    return array;
  };
}

/** What `holdPvpMessages` leaves in the page as `__pvpHold`. */
export interface PvpHold {
  /** Whether a PvP channel is open here. */
  listening(): boolean;
  /** Sends `id` after everything posted so far; false if nothing was posted since the last mark. */
  mark(id: string): boolean;
  /** Whether mark `id` of another page is here, and with it everything that page posted before it. */
  arrived(id: string): boolean;
  /** Hands the held messages to the game; returns how many. */
  flush(): number;
}

/**
 * Init script for PvP pages (self-contained): what arrives on a PvP BroadcastChannel is held until `flush`, so it
 * takes effect at the game time the proof chooses, not when the browser delivers it. A channel never receives its
 * own posts.
 */
export function holdPvpMessages(): void {
  const prefix = 'color-cannons-pvp:';
  const Native = globalThis.BroadcastChannel;
  const channels = new Set<BroadcastChannel>();
  const held: (() => void)[] = [];
  const marks = new Set<string>();
  let posted = false;
  globalThis.BroadcastChannel = class extends Native {
    constructor(name: string) {
      super(name);
      if (name.startsWith(prefix)) channels.add(this);
    }
    override postMessage(message: unknown): void {
      if (this.name.startsWith(prefix)) posted = true;
      super.postMessage(message);
    }
    override addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
      if (type !== 'message' || !this.name.startsWith(prefix)) {
        super.addEventListener(type, listener);
        return;
      }
      super.addEventListener(type, (event) => {
        const mark = (event as MessageEvent).data?.proofMark;
        if (mark) marks.add(mark);
        else held.push(() => (typeof listener === 'function' ? listener.call(this, event) : listener.handleEvent(event)));
      });
    }
    override close(): void {
      channels.delete(this);
      super.close();
    }
  };
  (globalThis as unknown as { __pvpHold: PvpHold }).__pvpHold = {
    listening: () => channels.size > 0,
    mark(id) {
      if (!posted || channels.size === 0) return false;
      posted = false;
      for (const c of channels) Native.prototype.postMessage.call(c, { proofMark: id });
      return true;
    },
    arrived: (id) => marks.has(id),
    flush() {
      const due = held.splice(0);
      for (const deliver of due) deliver();
      return due.length;
    },
  };
}

/**
 * Runs in the page right before a screenshot (self-contained). `settle`: finite animations jump to their end and
 * endless ones to their start. On a frozen clock Web Animations keep their fake time (they are the game's motion).
 * The FPS overlay shows fixed numbers. `releaseCapture` undoes what would change the page afterwards.
 */
export function freezeForCapture(settle: boolean): void {
  const w = window as unknown as { __proofSyncAnimations?: () => void; __proofRelease?: () => void };
  // A screenshot that failed was never released: a retry starts from the untouched page.
  w.__proofRelease?.();
  const tracked = w.__proofSyncAnimations !== undefined;
  w.__proofSyncAnimations?.();
  const held: Animation[] = [];
  if (settle) {
    for (const a of document.getAnimations()) {
      if (a.effect?.getComputedTiming().endTime === Infinity) {
        if (!tracked && a.playState === 'running') held.push(a);
        a.pause();
        a.currentTime = 0;
      } else if (!tracked || a instanceof CSSAnimation || a instanceof CSSTransition) a.finish();
    }
  }
  let style: HTMLStyleElement | undefined;
  const perf = document.querySelector('.perf-overlay');
  if (perf) {
    style = document.createElement('style');
    const text = '"60 fps  16.7/16.7 ms  cpu 1.0/1.0\\A 100 calls  10k tris  px 1.00"';
    style.textContent = `.perf-overlay { font-size: 0 !important; } .perf-overlay::before { font-size: ${getComputedStyle(perf).fontSize}; content: ${text}; }`;
    document.documentElement.append(style);
  }
  w.__proofRelease = () => {
    style?.remove();
    for (const a of held) a.play();
  };
}

/**
 * Rasters the page once and throws the image away, so a capture inherits nothing from earlier frames. Chromium keeps
 * layers (`will-change`) and tiles rastered while something moved, at moments that depend on real time; only a change
 * of the device scale drops them all. So a capture at scale 1 takes this throwaway at scale 2.
 */
export async function rasterAfresh(dpr: number, setScale: (scale: number) => Promise<unknown>, throwaway: () => Promise<unknown>) {
  await setScale(dpr === 1 ? 2 : dpr);
  await throwaway();
  if (dpr === 1) await setScale(1);
}

/** Runs in the page after the screenshot. */
export function releaseCapture(): void {
  const w = window as unknown as { __proofRelease?: () => void };
  w.__proofRelease?.();
  delete w.__proofRelease;
}

/** `work`, or an error naming it after `ms`: `page.evaluate` has no timeout, so a promise that never settles would hang the run. */
export async function withTimeLimit<T>(name: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} hangs: not finished after ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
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

export interface ProofExitGuard {
  setCurrentSection(label: string): void;
  markCompleted(): void;
  isCompleted(): boolean;
  lastSection(): string | null;
  onBeforeExit(): void;
  onBrowserDisconnected(): void;
  onError(err: unknown): void;
  onFatalError(kind: string, err: unknown): void;
}

export interface ProofGuardHooks {
  logError: (msg: string) => void;
  setExitCode: (code: number) => void;
  exit?: (code: number) => void;
}

/**
 * Ensures the proof runner never exits silently with code 0 when a section aborts,
 * the browser disconnects, or an unhandled error drains the event loop before completion.
 */
export function createProofExitGuard(hooks: ProofGuardHooks): ProofExitGuard {
  let completed = false;
  let currentSection: string | null = null;
  let failed = false;
  let loggedError = false;

  const fail = (message: string, forceExit: boolean, isError = false) => {
    if (completed) return;
    if (!failed || (isError && !loggedError)) {
      failed = true;
      if (isError) loggedError = true;
      hooks.logError(message);
    }
    hooks.setExitCode(1);
    if (forceExit && hooks.exit) hooks.exit(1);
  };

  return {
    setCurrentSection(label: string) {
      currentSection = label;
    },
    markCompleted() {
      completed = true;
    },
    isCompleted() {
      return completed;
    },
    lastSection() {
      return currentSection;
    },
    onBeforeExit() {
      if (!completed) {
        fail(`[proof] FATAL: process exiting before completion (last section: ${currentSection ?? 'startup'})`, false);
      }
    },
    onBrowserDisconnected() {
      if (!completed) {
        fail(`[proof] FATAL: browser disconnected unexpectedly (last section: ${currentSection ?? 'startup'})`, false);
      }
    },
    onError(err: unknown) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      fail(`[proof] FATAL: section error (last section: ${currentSection ?? 'startup'}): ${detail}`, false, true);
    },
    onFatalError(kind: string, err: unknown) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      fail(`[proof] FATAL: ${kind} (last section: ${currentSection ?? 'startup'}): ${detail}`, true, true);
    },
  };
}

/** Wires `createProofExitGuard` to the current Node `process` events and returns the guard. */
export function installProofExitGuard(
  proc: Pick<NodeJS.Process, 'on'> & { exitCode?: number | string | null; exit: (code?: number) => never } = process,
  logError: (msg: string) => void = (msg) => console.error(msg),
): ProofExitGuard {
  const guard = createProofExitGuard({
    logError,
    setExitCode: (code) => {
      proc.exitCode = code;
    },
    exit: (code) => {
      proc.exit(code);
    },
  });
  proc.on('beforeExit', () => guard.onBeforeExit());
  proc.on('unhandledRejection', (err) => guard.onFatalError('unhandledRejection', err));
  proc.on('uncaughtException', (err) => guard.onFatalError('uncaughtException', err));
  return guard;
}
