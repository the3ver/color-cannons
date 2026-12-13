import type { GameState } from '../core/game';

/** Lane whose front cannon the proof activates first (`?rocketdemo=1`). */
export const DEMO_LANE = 1;
/** Level the proof uses with `?rocketdemo=1`: fun level whose demo colour is visible from lane 1 at every angle. */
export const DEMO_LEVEL = 5;

/**
 * Rocket cells for `?rocketdemo=1`: every surface cube in the colour of the front cannon of
 * DEMO_LANE. Whatever cube that cannon's first shot hits releases a rocket, independent of
 * timing, so the proof runs the real chain deterministically.
 */
export function rocketDemoCells(state: GameState): Set<number> {
  const front = state.rows[0][DEMO_LANE];
  const cells = new Set<number>();
  if (front?.kind !== 'cannon') return cells;
  const { grid } = state;
  for (let y = 0; y < grid.size.y; y++)
    for (let z = 0; z < grid.size.z; z++)
      for (let x = 0; x < grid.size.x; x++) {
        if (grid.color(x, y, z) === front.color && grid.isSurface(x, y, z)) cells.add(grid.index(x, y, z));
      }
  return cells;
}
