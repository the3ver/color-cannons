/**
 * Planning solver for puzzle measurements: can a level be won without discarding and without items?
 * Deterministic. It first asks the bot; if the bot fails, a depth-first search over "which column
 * next, or wait" plays copies of the real game and backtracks out of blockades.
 *
 * The search simulates ahead, so it knows the colors of hidden cannons (`hiddenBackRow`):
 * use its result for solvability only, never as a statement about human play.
 */
import { playLevel, slotShots, visibleCounts } from './bot';
import { attentiveTilt, isStuck, isTappable } from './eval';
import {
  createGame,
  firstFreeSlot,
  isBackRowHidden,
  ROTATION_TICKS,
  step,
  tapFront,
  TICK_HZ,
  type CreateGameOptions,
  type GameState,
} from './game';
import type { Level } from './types';

/** Ticks after a tap before the next decision (same cadence as the strategies). */
const TAP_TICKS = 6;
/** Ticks a "wait" move lets pass. */
const WAIT_TICKS = 2 * TICK_HZ;
/** Waits in a row without a tap: one full turn of the shape shows every side. */
const MAX_WAITS = Math.ceil(ROTATION_TICKS / WAIT_TICKS);
/** A run without any destroyed cube for this long is dead. */
const STALL_TICKS = 4 * ROTATION_TICKS;
/** Search budget in expanded decisions. */
export const SOLVER_MAX_NODES = 20000;

/** Deep copy of a running game; `level` and `lanes` are immutable and stay shared. */
export function cloneState(state: GameState): GameState {
  const seen = new Map<object, unknown>([
    [state.level, state.level],
    [state.lanes, state.lanes],
  ]);
  const copy = <T>(value: T): T => {
    if (typeof value !== 'object' || value === null) return value;
    const known = seen.get(value);
    if (known !== undefined) return known as T;
    if (ArrayBuffer.isView(value)) {
      const typed = (value as unknown as Uint8Array).slice();
      seen.set(value, typed);
      return typed as T;
    }
    if (Array.isArray(value)) {
      // `slice` copies the long number lists of the grid at once; only objects need a walk.
      const list: unknown[] = value.slice();
      seen.set(value, list);
      for (let i = 0; i < list.length; i++) if (typeof list[i] === 'object') list[i] = copy(list[i]);
      return list as T;
    }
    if (value instanceof Map) {
      const map = new Map();
      seen.set(value, map);
      for (const [k, v] of value) map.set(k, copy(v));
      return map as T;
    }
    if (value instanceof Set) {
      const set = new Set();
      seen.set(value, set);
      for (const v of value) set.add(copy(v));
      return set as T;
    }
    const object = Object.create(Object.getPrototypeOf(value));
    seen.set(value, object);
    for (const key of Object.keys(value)) {
      const property = Object.getOwnPropertyDescriptor(value, key)!;
      if ('value' in property) property.value = copy(property.value);
      Object.defineProperty(object, key, property);
    }
    return object as T;
  };
  return copy(state);
}

/** A column to tap, or -1 to wait. */
type Move = number;

/** Steps at least `minTicks` until the next decision. False when the run is lost. */
function advance(state: GameState, minTicks: number): boolean {
  let ticks = 0;
  let count = state.grid.count;
  let progress = state.tick;
  let checked = '';
  while (state.status === 'playing') {
    step(state);
    state.events.length = 0;
    ticks++;
    if (state.grid.count < count) {
      count = state.grid.count;
      progress = state.tick;
    }
    if (state.tick - progress > STALL_TICKS) return false;
    if (state.tick % TICK_HZ === 0 && state.projectiles.length === 0) attentiveTilt(state, false);
    const free = firstFreeSlot(state) >= 0;
    const tappable = state.rows[0].some((_, c) => isTappable(state, c));
    // The visibility check is costly, and its answer only changes with the cubes or the slot cannons.
    if (state.projectiles.length === 0 && state.slots.every((s) => !s || (s.active && s.landingTicks <= 0))) {
      const board = `${state.grid.count}:${state.slots.map((s) => s?.id ?? 0)}:${state.rows[0].map((c) => c?.id ?? 0)}`;
      if (board !== checked) {
        checked = board;
        if (isStuck(state)) return false;
      }
    }
    if (ticks >= minTicks && free && tappable) return true;
  }
  return true;
}

/**
 * `patient` waits for a better view before it taps a cannon the visible cubes cover only partly;
 * `eager` taps first, like a player who does not sit and watch. Patient finds wins in fewer
 * decisions, eager gives the length of a game (`measureDuration`).
 */
export type SearchPace = 'patient' | 'eager';

/** Moves of a decision, most promising first. */
function rankMoves(state: GameState, waits: number, pace: SearchPace): Move[] {
  const counts = visibleCounts(state, 0b111111);
  const covered: [number, number][] = [];
  const partial: [number, number][] = [];
  const digging: [number, number][] = [];
  for (let c = 0; c < state.rows[0].length; c++) {
    if (!isTappable(state, c)) continue;
    const front = state.rows[0][c]!;
    const free = counts[front.color]! - slotShots(state, front.color);
    if (free > 0) {
      const share = free / Math.min(front.shots, state.remaining[front.color]!);
      (share >= 1 ? covered : partial).push([share, c]);
    } else {
      // Dig: prefer a useful cannon behind, then a small cannon that blocks the slot briefly.
      const back = state.rows[1][c];
      digging.push([(back && counts[back.color]! > 0 ? 1000 : 0) - front.shots, c]);
    }
  }
  const columns = (list: [number, number][]) => list.sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, c]) => c);
  const wait = waits < MAX_WAITS && state.slots.some((s) => s !== null) ? [-1] : [];
  const after = pace === 'patient' ? [...wait, ...columns(partial)] : [...columns(partial), ...wait];
  return [...columns(covered), ...after, ...columns(digging)];
}

/** Positions that play the same: cubes left, cannons on slots (any order), waiting rows, deck. */
function signature(state: GameState, waits: number): string {
  const slots = state.slots.map((s) => (s ? `${s.color}:${s.shots}` : '-')).sort();
  const rows = state.rows.flatMap((row) => row.map((c) => c?.id ?? 0));
  return `${state.grid.count}|${slots}|${rows}|${state.deck.length}|${waits}`;
}

export interface SearchResult {
  won: boolean;
  /** Expanded decisions. */
  nodes: number;
  /** Columns tapped on the winning line, in order (empty when not won). */
  taps: number[];
  /** Simulation ticks of the winning line (0 when not won). */
  ticks: number;
}

interface Node {
  state: GameState;
  moves: Move[];
  next: number;
  waits: number;
  /** Column tapped to reach this node, -1 for the root and after a wait. */
  tap: number;
}

/** Depth-first search without discards and items, at most `maxNodes` decisions. */
export function searchSolution(
  level: Level,
  opts?: CreateGameOptions,
  maxNodes = SOLVER_MAX_NODES,
  pace: SearchPace = 'patient',
): SearchResult {
  const root = createGame(level, opts);
  const stack: Node[] = [{ state: root, moves: rankMoves(root, 0, pace), next: 0, waits: 0, tap: -1 }];
  const seen = new Set<string>();
  let nodes = 1;
  while (stack.length > 0 && nodes < maxNodes) {
    const node = stack[stack.length - 1]!;
    const move = node.moves[node.next++];
    if (move === undefined) {
      stack.pop();
      continue;
    }
    // The last move of a node may consume its state instead of copying it.
    const state = node.next < node.moves.length ? cloneState(node.state) : node.state;
    if (move >= 0) tapFront(state, move);
    const waits = move < 0 ? node.waits + 1 : 0;
    if (!advance(state, move < 0 ? WAIT_TICKS : TAP_TICKS)) continue;
    if (state.status === 'won') {
      const taps = [...stack.map((n) => n.tap), move].filter((c) => c >= 0);
      return { won: true, nodes, taps, ticks: state.tick };
    }
    const key = signature(state, waits);
    if (seen.has(key)) continue;
    seen.add(key);
    nodes++;
    stack.push({ state, moves: rankMoves(state, waits, pace), next: 0, waits, tap: move });
  }
  return { won: false, nodes, taps: [], ticks: 0 };
}

export interface SolveResult {
  won: boolean;
  /** `bot`: the one-step bot already wins; `search`: only planning ahead did (or nothing did). */
  by: 'bot' | 'search';
  nodes: number;
  /** The result rests on knowing hidden cannon colors (search on a `hiddenBackRow` level). */
  knowsHidden: boolean;
}

/** Is the level winnable without discarding and without items? Pass `bot` when its no-discard run is already there. */
export function solveLevel(level: Level, maxNodes = SOLVER_MAX_NODES, bot = playLevel(level, { allowDiscard: false })): SolveResult {
  if (bot.won && bot.discards === 0) return { won: true, by: 'bot', nodes: 0, knowsHidden: false };
  const found = searchSolution(level, undefined, maxNodes);
  return { won: found.won, by: 'search', nodes: found.nodes, knowsHidden: isBackRowHidden({ level }) };
}
