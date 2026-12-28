/**
 * Deck order for levels that ask the player to plan ahead (`Level.planningDeck`): cannons come
 * roughly shell by shell from outside in, and a share of the inner ones is pulled far forward.
 * Such a cannon sits in a front row while its color is still buried: to reach the cannon behind it,
 * the player gives up a slot and gets it back once that color is uncovered.
 * Which parameters give a good level is searched offline; at runtime this is one sort.
 */
import { Rng } from './rng';
import type { ColorId, PlanningDeckSpec } from './types';

/**
 * Deck places of the opening traps with 4 lanes (row 0 is places 0..3, row 1 is 4..7): first where a
 * player who only taps the left column draws from (both rows, then the next two cards), then the
 * second column, so that avoiding a column does not avoid the traps.
 */
const OPENING_PLACES = [0, 4, 8, 9, 1, 5];
/** Largest `PlanningDeckSpec.open`. */
export const MAX_PLANNING_OPEN = OPENING_PLACES.length;

/**
 * Pure and deterministic: the same cannons, depths and `spec` give the same order.
 * `colorDepth[c]` is the shallowest depth of color `c` below the surface (0 = visible from the start).
 */
export function orderPlanningDeck<T extends { color: ColorId }>(
  cannons: readonly T[],
  colorDepth: readonly number[],
  spec: PlanningDeckSpec,
): T[] {
  if (!Number.isInteger(spec.open) || spec.open < 0 || spec.open > MAX_PLANNING_OPEN) {
    throw new RangeError(`planning deck: open ${spec.open} outside 0..${MAX_PLANNING_OPEN}`);
  }
  const rng = new Rng(spec.seed);
  const ordered = rng
    .shuffle([...cannons])
    .sort((a, b) => colorDepth[a.color]! - colorDepth[b.color]!)
    .map((cannon, i) => {
      const pulled = colorDepth[cannon.color]! > 0 && rng.next() < spec.share;
      return { cannon, at: pulled ? i - rng.int(1, spec.reach) : i };
    })
    .sort((a, b) => a.at - b.at)
    .map((e) => e.cannon);
  // The opening: the most deeply buried cannons go first, each holds its slot until late in the level.
  const deepest = [...ordered].sort((a, b) => colorDepth[b.color]! - colorDepth[a.color]!).slice(0, spec.open);
  const rest = ordered.filter((c) => !deepest.includes(c));
  const places = OPENING_PLACES.slice(0, deepest.length).sort((a, b) => a - b);
  for (let i = 0; i < places.length; i++) rest.splice(places[i]!, 0, deepest[i]!);
  return rest;
}
