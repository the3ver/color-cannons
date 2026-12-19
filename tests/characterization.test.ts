import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory, type BotOptions } from '../src/core/bot';
import { createGame, step, TICK_HZ, type GameEvent } from '../src/core/game';
import type { Level } from '../src/core/types';
import { LEVELS } from '../src/levels';

/**
 * Characterization: pins the full sequence of target choices (every shot and rocket launch with
 * its target cell and tick) plus the bot result for several levels and seeds. Any change to
 * target selection or bot decisions changes the hash. Pinned with the full-scan target search (L25/L30 re-pinned on main v0.2.0, whose level changes alter them).
 * All re-pinned in v0.2.2: rockets are items, rarer, and the bot no longer uses them (more shots, longer games).
 * L8/L12/L20/L25/L30 re-pinned in v0.2.7: multi-shell puzzle levels and puzzle deck ordering (Issue #14); L3 unchanged.
 * All re-pinned in v0.2.11: cannon fire rate raised +10 % from 4.4 to 4.84 shots/s (121/1500).
 * All re-pinned in v0.3.6: redesigned L1–50 curve (Issue #37 part 3) with exact shots (#42).
 * All re-pinned in v0.4.9: automatic turbo fire rate on the last remaining color ("Endspurt", Issue #60).
 * L12/L20 re-pinned in v0.4.21: Fun world-motif shapes (flower).
 * L8/L12 re-pinned in v0.4.48: Farb-Combo moves to L8, L12 flower uses sectors (5 colors).
 */
function trace(level: Level, opts: BotOptions): { hash: string; won: boolean; ticks: number; shots: number; discards: number } {
  const state = createGame(level);
  const mem = newBotMemory();
  let h = 0x811c9dc5;
  const mix = (n: number) => {
    h ^= n & 0xffff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= n >>> 16;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  let shots = 0;
  let discards = 0;
  const log = (e: GameEvent) => {
    if (e.type === 'shot' || e.type === 'rocketLaunch') {
      const t = e.projectile.target;
      mix(e.type === 'shot' ? 1 : 2);
      mix(state.tick);
      mix(e.projectile.slot);
      mix(t.x);
      mix(t.y);
      mix(t.z);
      mix(t.color);
      if (e.type === 'shot') shots++;
    } else if (e.type === 'discard') {
      mix(3);
      mix(state.tick);
      mix(e.slot);
      discards++;
    } else if (e.type === 'explosion') {
      mix(4);
      mix(e.removed.length);
    }
  };
  while (state.status === 'playing' && state.tick < 60 * 60 * TICK_HZ) {
    botAct(state, opts, mem);
    step(state);
    for (const e of state.events) log(e);
    state.events.length = 0;
  }
  return { hash: h.toString(16).padStart(8, '0'), won: state.status === 'won', ticks: state.tick, shots, discards };
}

const byId = (id: number): Level => LEVELS[id - 1]!;

const CASES: { name: string; level: Level; opts: BotOptions; expected: string }[] = [
  { name: 'L3', level: byId(3), opts: { allowDiscard: false }, expected: 'c91c08ef ticks=11286 shots=280 discards=0' },
  { name: 'L3 seed 7', level: { ...byId(3), seed: 7 }, opts: { allowDiscard: false }, expected: '6b3b39f6 ticks=9448 shots=280 discards=0' },
  { name: 'L8 seed 12345', level: { ...byId(8), seed: 12345 }, opts: { allowDiscard: true }, expected: 'fb185739 ticks=47837 shots=673 discards=7' },
  { name: 'L12', level: byId(12), opts: { allowDiscard: false }, expected: '6adefa0a ticks=17646 shots=605 discards=0' },
  { name: 'L19', level: byId(19), opts: { allowDiscard: false }, expected: 'c25e71eb ticks=72525 shots=2263 discards=0' },
  { name: 'L20', level: byId(20), opts: { allowDiscard: false }, expected: '35f3f211 ticks=30514 shots=1206 discards=0' },
  { name: 'L20 discard', level: byId(20), opts: { allowDiscard: true }, expected: '35f3f211 ticks=30514 shots=1206 discards=0' },
  { name: 'L21', level: byId(21), opts: { allowDiscard: false }, expected: '43f1325e ticks=74001 shots=3256 discards=0' },
  { name: 'L25 seed 99', level: { ...byId(25), seed: 99 }, opts: { allowDiscard: false }, expected: 'a08fa627 ticks=58820 shots=3026 discards=0' },
  { name: 'L28', level: byId(28), opts: { allowDiscard: false }, expected: '85d92f78 ticks=76456 shots=3424 discards=0' },
  { name: 'L30', level: byId(30), opts: { allowDiscard: false }, expected: '27ce5f4c ticks=74336 shots=3584 discards=0' },
  { name: 'L50', level: byId(50), opts: { allowDiscard: false }, expected: 'aee7446b ticks=95409 shots=5460 discards=0' },
];

describe('characterization: target sequence and bot result', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const r = trace(c.level, c.opts);
      expect(r.won).toBe(true);
      expect(`${r.hash} ticks=${r.ticks} shots=${r.shots} discards=${r.discards}`).toBe(c.expected);
    }, 180000);
  }
});
