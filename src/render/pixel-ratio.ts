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
}

export function initialPixelRatio(maxRatio: number): PixelRatioState {
  return { ratio: maxRatio, avgMs: 1000 / 60, slowMs: 0, fastMs: 0 };
}

/** Next state after a frame that took `frameMs`. `maxRatio` caps the ratio (device pixel ratio, at most 2). */
export function nextPixelRatio(s: PixelRatioState, frameMs: number, maxRatio: number): PixelRatioState {
  const ms = Math.min(MAX_FRAME_MS, Math.max(0, frameMs));
  const avgMs = s.avgMs + (ms - s.avgMs) * SMOOTHING;
  let { ratio } = s;
  let slowMs = avgMs > SLOW_MS ? s.slowMs + ms : 0;
  let fastMs = avgMs < FAST_MS ? s.fastMs + ms : 0;
  const floor = Math.min(MIN_RATIO, maxRatio);
  if (slowMs >= SLOW_HOLD_MS && ratio > floor) {
    ratio = Math.max(floor, ratio - RATIO_STEP);
    slowMs = 0;
  } else if (fastMs >= FAST_HOLD_MS && ratio < maxRatio) {
    ratio = Math.min(maxRatio, ratio + RATIO_STEP);
    fastMs = 0;
  }
  return { ratio: Math.min(ratio, maxRatio), avgMs, slowMs, fastMs };
}
