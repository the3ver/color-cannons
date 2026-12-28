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
 * All re-pinned in v0.4.50 (PR A Tempo): fire rate scales with level size, Endspurt ramp, cube cap ~5200 (L50), L8 seed.
 * L12/L50 re-pinned in v0.4.86: exclusive mechanics per world (L12 Farb-Combo, L50 lock stones + locked column).
 * L8/L12 re-pinned in v0.4.48: Farb-Combo moves to L8, L12 flower uses sectors (5 colors).
 * L19/L21/L25/L28/L30/L50 re-pinned with the planning decks for all puzzle levels (issue #175).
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
  { name: 'L3', level: byId(3), opts: { allowDiscard: false }, expected: 'e096a374 ticks=11382 shots=280 discards=0' },
  {
    name: 'L3 seed 7',
    level: { ...byId(3), seed: 7 },
    opts: { allowDiscard: false },
    expected: '8615bbb9 ticks=16262 shots=280 discards=0',
  },
  {
    name: 'L8 seed 12345',
    level: { ...byId(8), seed: 12345 },
    opts: { allowDiscard: true },
    expected: '45b9cdac ticks=25061 shots=622 discards=2',
  },
  { name: 'L12', level: byId(12), opts: { allowDiscard: false }, expected: '8db2eed1 ticks=10420 shots=564 discards=0' },
  { name: 'L19', level: byId(19), opts: { allowDiscard: false }, expected: '736993e5 ticks=56403 shots=2409 discards=0' },
  { name: 'L20', level: byId(20), opts: { allowDiscard: false }, expected: 'f563458f ticks=28391 shots=1206 discards=0' },
  { name: 'L20 discard', level: byId(20), opts: { allowDiscard: true }, expected: 'f563458f ticks=28391 shots=1206 discards=0' },
  { name: 'L21', level: byId(21), opts: { allowDiscard: false }, expected: 'f817a82f ticks=41693 shots=3184 discards=0' },
  {
    name: 'L25 seed 99',
    level: { ...byId(25), seed: 99 },
    opts: { allowDiscard: false },
    expected: '1ef8d9c1 ticks=48169 shots=2947 discards=0',
  },
  { name: 'L28', level: byId(28), opts: { allowDiscard: false }, expected: 'ac893a77 ticks=35632 shots=3478 discards=0' },
  { name: 'L30', level: byId(30), opts: { allowDiscard: false }, expected: '2012961f ticks=33613 shots=3398 discards=0' },
  { name: 'L50', level: byId(50), opts: { allowDiscard: false }, expected: '44af50d2 ticks=51935 shots=3522 discards=0' },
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
