/** How long a level takes a simulated player (limits: `durationStatus` in eval.ts). */
import { attentiveAct, isAttentiveBlocked, playWithStrategy, type StrategyResult } from './eval';
import { TICK_HZ } from './game';
import { SOLVER_MAX_NODES, searchSolution } from './solver';
import type { Level } from './types';

export interface DurationResult {
  won: boolean;
  /** Simulation seconds of the run. */
  seconds: number;
}

/**
 * Attentive run on the shipped seed; a blocked run retries the next deck seed (up to 4 runs).
 * A planning deck is meant to stall that player, so there the winning line of the eager solver is measured.
 */
export function measureDuration(level: Level): DurationResult {
  if (level.planningDeck) {
    const found = searchSolution(level, undefined, SOLVER_MAX_NODES, 'eager');
    return { won: found.won, seconds: found.ticks / TICK_HZ };
  }
  let r: StrategyResult | undefined;
  for (let k = 0; k < 4; k++) {
    r = playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, attentiveAct, undefined, isAttentiveBlocked);
    if (r.won) break;
  }
  return { won: r!.won, seconds: r!.ticks / TICK_HZ };
}
