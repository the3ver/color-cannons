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
  { name: 'L3', level: byId(3), opts: { allowDiscard: false }, expected: '873a0f51 ticks=8807 shots=179 discards=0' },
  { name: 'L3 seed 7', level: { ...byId(3), seed: 7 }, opts: { allowDiscard: false }, expected: 'bcae7c86 ticks=6839 shots=179 discards=0' },
  { name: 'L8 seed 12345', level: { ...byId(8), seed: 12345 }, opts: { allowDiscard: true }, expected: '59af29d2 ticks=28600 shots=862 discards=3' },
  { name: 'L12', level: byId(12), opts: { allowDiscard: false }, expected: 'e9557671 ticks=51878 shots=1852 discards=0' },
  { name: 'L20', level: byId(20), opts: { allowDiscard: false }, expected: 'b3f3d7bc ticks=105786 shots=3932 discards=0' },
  { name: 'L20 discard', level: byId(20), opts: { allowDiscard: true }, expected: '55bd7ca3 ticks=103223 shots=3932 discards=10' },
  { name: 'L25 seed 99', level: { ...byId(25), seed: 99 }, opts: { allowDiscard: false }, expected: 'cf48a291 ticks=103411 shots=5460 discards=0' },
  { name: 'L30', level: byId(30), opts: { allowDiscard: false }, expected: 'bdcfcb8f ticks=112499 shots=6822 discards=0' },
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
