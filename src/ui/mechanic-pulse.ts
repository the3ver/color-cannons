import { cameraInGrid } from '../core/camera';
import { TICK_HZ, type GameState } from '../core/game';
import { isVisible } from '../core/visibility';
import type { MechanicDef } from './mechanics';

/** Pulse of one new mechanic lasts 2 s of simulation time (ticks, so a pause freezes it). */
export const PULSE_TICKS = 2 * TICK_HZ;
/** Diameter of a pulse ring in CSS px at full size (style.css `.pulse-ring`). */
export const PULSE_RING_PX = 96;
/** Ring centres stay at least this far apart (CSS px): 0.75 ring diameters, so neighbouring rings overlap by a quarter at most. */
export const PULSE_RING_MIN_DIST = PULSE_RING_PX * 0.75;
/** At most this many rings per step; the glow on the cubes still shows every cell. */
export const MAX_RINGS = 8;
/** Speech bubbles for at most this many mechanics of one level start; further ones only pulse. */
export const MAX_BUBBLES = 3;

export interface PulseStep {
  readonly mechanic: MechanicDef;
  /** Grid indices at level start (filter with `visiblePulseCells` each frame). */
  readonly cells: readonly number[];
  readonly bubble: boolean;
}

const ANGLES = 32;

/** True if any of the cells is visible at some rotation (32 angles, current tilt); steps without such a cell are dead. */
export function everVisible(state: GameState, cells: readonly number[]): boolean {
  const { grid } = state;
  const { x: sx, z: sz } = grid.size;
  const eyes = Array.from({ length: ANGLES }, (_, k) => cameraInGrid(grid.size, (k * 2 * Math.PI) / ANGLES, state.tilt));
  return cells.some((i) => {
    const x = i % sx;
    const z = Math.floor(i / sx) % sz;
    const y = Math.floor(i / (sx * sz));
    return grid.has(x, y, z) && eyes.some((eye) => isVisible(grid, x, y, z, eye));
  });
}

/** One step per new mechanic that has cells the player can ever see, in the order given (registry order). */
export function planPulse(fresh: readonly MechanicDef[], state: GameState): PulseStep[] {
  const steps: { mechanic: MechanicDef; cells: number[] }[] = [];
  for (const mechanic of fresh) {
    const cells = mechanic.cellsOf(state);
    if (cells.length > 0 && everVisible(state, cells)) steps.push({ mechanic, cells });
  }
  return steps.map((s, i) => ({ ...s, bubble: i < MAX_BUBBLES }));
}

/** Step running at `tick` and its progress 0..1; null before the start and after the last step. */
export function pulseAt(
  plan: readonly PulseStep[],
  startTick: number,
  tick: number,
): { index: number; progress: number } | null {
  const t = tick - startTick;
  if (t < 0) return null;
  const index = Math.floor(t / PULSE_TICKS);
  if (index >= plan.length) return null;
  return { index, progress: (t - index * PULSE_TICKS) / PULSE_TICKS };
}

/** Three beats within one step, faded in and out so the glow never pops (0..1). */
export function pulseIntensity(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  const beat = 0.5 - 0.5 * Math.cos(p * 3 * 2 * Math.PI);
  return beat * Math.sin(Math.PI * p) ** 0.5;
}

/** Cells the camera sees at the current rotation and tilt, at most `cap`, spread evenly over the list. */
export function visiblePulseCells(state: GameState, cells: readonly number[], cap: number): number[] {
  const { grid } = state;
  const eye = cameraInGrid(grid.size, state.angle, state.tilt);
  const { x: sx, z: sz } = grid.size;
  const out: number[] = [];
  for (const i of cells) {
    const x = i % sx;
    const z = Math.floor(i / sx) % sz;
    const y = Math.floor(i / (sx * sz));
    if (grid.has(x, y, z) && isVisible(grid, x, y, z, eye)) out.push(i);
  }
  if (out.length <= cap) return out;
  const stride = out.length / cap;
  return Array.from({ length: cap }, (_, k) => out[Math.floor(k * stride)]!);
}

/** Thins ring centres greedily in list order: each kept one is >= `minDist` from all kept ones, at most `max`. */
export function thinRings<T extends { x: number; y: number }>(
  pts: readonly T[],
  minDist = PULSE_RING_MIN_DIST,
  max = MAX_RINGS,
): T[] {
  const out: T[] = [];
  for (const p of pts) {
    if (out.length >= max) break;
    if (out.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= minDist)) out.push(p);
  }
  return out;
}
