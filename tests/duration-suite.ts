import { describe, expect, it } from 'vitest';
import { durationLimitSeconds, durationStatus, measureDuration } from '../src/core/eval';
import { getLevel } from '../src/levels';

/** Four chunks keep the attentive runs parallel (one vitest file each). */
export const DURATION_CHUNKS = { '1-25': [1, 25], '26-50': [26, 50], '51-75': [51, 75], '76-100': [76, 100] } as const;

export function defineDurationSuite(chunk: keyof typeof DURATION_CHUNKS): void {
  const [from, to] = DURATION_CHUNKS[chunk];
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
