// Core timing for `npm run bench`: bot plays a level headless (no Three.js) and reports
// CPU time per simulated tick, per hit (botAct + step / cubes destroyed) and per findTarget call.
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, findTarget, LANES, step, type GameState } from '../src/core/game';
import type { ColorId } from '../src/core/types';
import { LEVELS } from '../src/levels';

export interface CoreRow {
  level: number;
  cubes: number;
  ticks: number;
  hits: number;
  msPerTick: number;
  usPerHit: number;
  usPerFindTarget: number;
}

function timeFindTarget(states: GameState[]): number {
  let calls = 0;
  const t0 = performance.now();
  for (let rep = 0; rep < 3; rep++)
    for (const s of states)
      for (let slot = 0; slot < LANES.length; slot++) {
        for (let c = 0; c < s.remaining.length; c++) {
          if (s.remaining[c] === 0) continue;
          findTarget(s, slot, c as ColorId);
          calls++;
        }
        findTarget(s, slot, null);
        calls++;
      }
  return ((performance.now() - t0) * 1000) / calls;
}

export function benchLevel(id: number): CoreRow {
  const level = LEVELS[id - 1]!;
  const state = createGame(level);
  const mem = newBotMemory();
  const snapshots: GameState[] = [];
  let hits = 0;
  let ms = 0;
  while (state.status === 'playing' && state.tick < 60 * 60 * 60) {
    const t0 = performance.now();
    botAct(state, { allowDiscard: false }, mem);
    step(state);
    ms += performance.now() - t0;
    for (const e of state.events) {
      if (e.type === 'hit') hits++;
      else if (e.type === 'explosion') hits += e.removed.length;
    }
    state.events.length = 0;
    if (state.tick % 3000 === 0) snapshots.push(structuredCloneState(state));
  }
  return {
    level: id,
    cubes: level.voxels.length,
    ticks: state.tick,
    hits,
    msPerTick: ms / state.tick,
    usPerHit: (ms * 1000) / hits,
    usPerFindTarget: timeFindTarget(snapshots),
  };
}

/** Independent copy of the state for findTarget sampling (grid is rebuilt from its voxels). */
function structuredCloneState(state: GameState): GameState {
  const copy = createGame({ ...state.level, voxels: state.grid.voxels() });
  copy.angle = state.angle;
  copy.reserved = new Set(state.reserved);
  return copy;
}
