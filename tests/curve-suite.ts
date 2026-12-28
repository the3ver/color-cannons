/** The difficulty curve of the puzzle levels (src/levels/puzzle-curve.ts), one test file per world. */
import { describe, expect, it } from 'vitest';
import { measureDuration } from '../src/core/duration';
import { durationLimitSeconds, evaluatePlanning, PLANNING_MAX_BLIND_WIN_RATE, type PlanningEval } from '../src/core/eval';
import { solveLevel } from '../src/core/solver';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { CURVE_DEVIATIONS, curveGoal, curveWindow, WORLD_WINS } from '../src/levels/puzzle-curve';
import { worldForLevel } from '../src/levels/worlds';

const TIMEOUT_MS = 180000;
export function defineCurveSuite(worldId: number): void {
  const ids = LEVEL_SPECS.filter((s) => s.kind === 'puzzle' && worldForLevel(s.id).id === worldId).map((s) => s.id);
  const measured = new Map<number, PlanningEval>();
  const planning = (id: number): PlanningEval => {
    let ev = measured.get(id);
    if (!ev) {
      ev = evaluatePlanning(getLevel(id)!);
      measured.set(id, ev);
    }
    return ev;
  };

  describe(`puzzle curve, world ${worldId}`, () => {
    for (const id of ids) {
      it(
        `L${id} meets its goal "${curveGoal(id)}" and the limits`,
        () => {
          const level = getLevel(id)!;
          const ev = planning(id);
          const rate = ev.attentiveWins / ev.runs;
          const [min, max] = curveWindow(id);
          const deviation = CURVE_DEVIATIONS[id];
          if (deviation === undefined) {
            expect(rate, `L${id} rule of thumb`).toBeGreaterThanOrEqual(min);
            expect(rate, `L${id} rule of thumb`).toBeLessThanOrEqual(max);
          } else {
            expect(ev.attentiveWins, `L${id} known deviation`).toBe(deviation);
            expect(rate < min || rate > max, `L${id} is inside its window: remove it from CURVE_DEVIATIONS`).toBe(true);
          }
          for (const [avoid, wins] of ev.blindWins.entries()) {
            expect(wins / ev.runs, `L${id} color-blind, column ${avoid} avoided`).toBeLessThanOrEqual(PLANNING_MAX_BLIND_WIN_RATE);
          }
          expect(solveLevel(level).won, `L${id} winnable without discards and items`).toBe(true);
          const duration = measureDuration(level);
          expect(duration.won, `L${id} winning line`).toBe(true);
          expect(duration.seconds, `L${id} duration`).toBeLessThanOrEqual(durationLimitSeconds(id));
        },
        TIMEOUT_MS,
      );
    }

    it(
      'has the pinned mean win rate of its world',
      () => {
        const wins = ids.reduce((sum, id) => sum + planning(id).attentiveWins, 0);
        expect(wins).toBe(WORLD_WINS[worldId - 1]);
      },
      TIMEOUT_MS * ids.length,
    );
  });
}
