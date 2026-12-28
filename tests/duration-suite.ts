import { describe, expect, it } from 'vitest';
import { measureDuration } from '../src/core/duration';
import { durationLimitSeconds, durationStatus } from '../src/core/eval';
import { getLevel } from '../src/levels';
import { WORLDS } from '../src/levels/worlds';

/** One chunk per world keeps the attentive runs parallel (one vitest file `duration-<from>-<to>.test.ts` each). */
export const DURATION_CHUNKS: Readonly<Record<string, readonly [number, number]>> = Object.fromEntries(
  WORLDS.map((w) => [`${w.start}-${w.end}`, [w.start, w.end] as const]),
);

export function defineDurationSuite(chunk: string): void {
  const range = DURATION_CHUNKS[chunk];
  if (!range) throw new Error(`unknown duration chunk "${chunk}"`);
  const [from, to] = range;
  describe(`level duration, attentive strategy (levels ${from}-${to})`, () => {
    for (let id = from; id <= to; id++) {
      it(`L${id} stays within its duration limit (+20 % only warns)`, () => {
        const r = measureDuration(getLevel(id)!);
        const limit = durationLimitSeconds(id);
        const status = durationStatus(id, r.seconds);
        if (status === 'warn') {
          console.warn(`WARNUNG Dauer L${id}: ${r.seconds.toFixed(0)} s > ${limit} s (bis +20 % erlaubt)`);
        }
        expect(r.won, `L${id} won by the attentive strategy`).toBe(true);
        expect(status, `L${id}: ${r.seconds.toFixed(0)} s vs limit ${limit} s`).not.toBe('red');
      }, 120000);
    }
  });
}
