/**
 * Adaptive pixel ratio: lowers the render resolution in steps while frames stay slow and raises
 * it again once they stay fast. Pure rule, no DOM or three.js.
 */

/** Smoothed frame time above this (ms) counts as slow. */
export const SLOW_MS = 20;
/** Smoothed frame time below this (ms) counts as fast. */
export const FAST_MS = 12;
/** Time (ms) the average must stay slow before the ratio drops one step. */
export const SLOW_HOLD_MS = 1000;
/** Time (ms) the average must stay fast before the ratio rises one step (slower up than down). */
export const FAST_HOLD_MS = 3000;
export const RATIO_STEP = 0.25;
export const MIN_RATIO = 1;
/**
 * The frame interval is quantized by vsync (about 16.7 ms at 60 Hz), so it never drops below
 * FAST_MS there. Raising therefore also accepts an interval up to this value as long as the CPU
 * time per frame stays below FAST_CPU_MS.
 */
export const VSYNC_OK_MS = 18;
export const FAST_CPU_MS = 8;
/** After a step down, no step up for this long (ms). Doubles when the step down follows a step up within PROBE_MS. */
export const UP_LOCK_MS = 30000;
const MAX_UP_LOCK_MS = 240000;
/** A step down this soon after a step up means the higher ratio did not work. */
const PROBE_MS = 10000;
/** Weight of the newest frame in the moving average. */
const SMOOTHING = 0.1;
/** Single frames are clamped to this, so one stall (tab switch, GC) does not dominate. */
const MAX_FRAME_MS = 100;

export interface PixelRatioState {
  ratio: number;
  /** Exponential moving average of the frame time in ms. */
  avgMs: number;
  /** How long (ms) the average has been slow / fast without a break. */
  slowMs: number;
  fastMs: number;
  /** Exponential moving average of the CPU time per frame in ms. */
  avgCpuMs: number;
  /** Remaining time (ms) in which the ratio must not rise (anti-oscillation lock). */
  lockMs: number;
  /** Lock length applied at the next step down. */
  nextLockMs: number;
  /** Time (ms) since the last step up. */
  sinceUpMs: number;
}

/** Highest render ratio for a device pixel ratio: the DPR, capped at 2. */
export function pixelRatioCap(devicePixelRatio: number): number {
  return Math.min(devicePixelRatio || 1, 2);
}

export function initialPixelRatio(maxRatio: number): PixelRatioState {
  return { ratio: maxRatio, avgMs: 1000 / 60, slowMs: 0, fastMs: 0, avgCpuMs: 0, lockMs: 0, nextLockMs: UP_LOCK_MS, sinceUpMs: Infinity };
}

/**
 * Next state after a frame whose interval was `frameMs` and whose JS work took `cpuMs`.
 * `maxRatio` caps the ratio (device pixel ratio, at most 2).
 */
export function nextPixelRatio(
  s: PixelRatioState,
  frameMs: number,
  maxRatio: number,
  cpuMs = frameMs,
): PixelRatioState {
  const ms = Math.min(MAX_FRAME_MS, Math.max(0, frameMs));
  const avgMs = s.avgMs + (ms - s.avgMs) * SMOOTHING;
  const avgCpuMs = s.avgCpuMs + (Math.min(MAX_FRAME_MS, Math.max(0, cpuMs)) - s.avgCpuMs) * SMOOTHING;
  let { ratio, lockMs, nextLockMs, sinceUpMs } = s;
  sinceUpMs += ms;
  lockMs = Math.max(0, lockMs - ms);
  let slowMs = avgMs > SLOW_MS ? s.slowMs + ms : 0;
  const fast = avgMs < FAST_MS || (avgMs <= VSYNC_OK_MS && avgCpuMs < FAST_CPU_MS);
  let fastMs = fast && lockMs === 0 ? s.fastMs + ms : 0;
  const floor = Math.min(MIN_RATIO, maxRatio);
  if (slowMs >= SLOW_HOLD_MS && ratio > floor) {
    ratio = Math.max(floor, ratio - RATIO_STEP);
    slowMs = 0;
    if (sinceUpMs > PROBE_MS) nextLockMs = UP_LOCK_MS;
    lockMs = nextLockMs;
    nextLockMs = Math.min(MAX_UP_LOCK_MS, nextLockMs * 2);
  } else if (fastMs >= FAST_HOLD_MS && ratio < maxRatio) {
    ratio = Math.min(maxRatio, ratio + RATIO_STEP);
    fastMs = 0;
    sinceUpMs = 0;
  }
  return { ratio: Math.min(ratio, maxRatio), avgMs, slowMs, fastMs, avgCpuMs, lockMs, nextLockMs, sinceUpMs };
}
