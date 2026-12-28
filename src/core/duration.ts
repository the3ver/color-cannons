/** How long a level takes a simulated player (limits: `durationStatus` in eval.ts). */
import { attentiveAct, isAttentiveBlocked, playWithStrategy, type StrategyResult } from './eval';
import { TICK_HZ } from './game';
import type { Level } from './types';

export interface DurationResult {
  won: boolean;
  /** Simulation seconds of the attentive run. */
  seconds: number;
  /** Simulation seconds from the Endspurt start to the win (0 without Endspurt). */
  endspurtSeconds: number;
}

/** Attentive run on the shipped seed; a blocked run retries the next deck seed (up to 4 runs). */
export function measureDuration(level: Level): DurationResult {
  let r: StrategyResult | undefined;
  for (let k = 0; k < 4; k++) {
    r = playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, attentiveAct, undefined, isAttentiveBlocked);
    if (r.won) break;
  }
  const res = r!;
  return {
    won: res.won,
    seconds: res.ticks / TICK_HZ,
    endspurtSeconds: res.endspurtTick < 0 ? 0 : (res.ticks - res.endspurtTick) / TICK_HZ,
  };
}
