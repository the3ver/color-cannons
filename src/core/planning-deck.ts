/**
 * Deck order for levels that ask the player to plan ahead (`Level.planningDeck`): cannons come
 * roughly shell by shell from outside in, and a share of the inner ones is pulled far forward.
 * Such a cannon sits in a front row while its color is still buried: to reach the cannon behind it,
 * the player gives up a slot and gets it back once that color is uncovered.
 * Which parameters give a good level is searched offline; at runtime this is one sort.
 */
import { Rng } from './rng';
import type { ColorId, PlanningDeckSpec } from './types';

/** How the deck is dealt into the waiting rows of a level. */
export interface OpeningLayout {
  /** Waiting columns (`lanesFor(level).length`). */
  columns: number;
  /** Verdeckte Kanonen: the back row shows no colors. */
  hiddenBackRow: boolean;
}

/**
 * Deck places of the opening traps (row 0 is places 0..columns-1, row 1 the next ones): first where a
 * player who only taps the left column draws from (both rows, then the next two cards), then the
 * second column, so that avoiding a column does not avoid the traps.
 * With a hidden back row nobody can plan behind a trap, so the traps only sit on the lanes, one column
 * stays free and the player sees which lanes to leave alone.
 */
export function openingPlaces({ columns, hiddenBackRow }: OpeningLayout): number[] {
  if (hiddenBackRow) return Array.from({ length: columns - 1 }, (_, i) => i);
  return [0, columns, 2 * columns, 2 * columns + 1, 1, columns + 1];
}
/** Largest `PlanningDeckSpec.open` of any layout. */
export const MAX_PLANNING_OPEN = 6;

/**
 * Pure and deterministic: the same cannons, depths and `spec` give the same order.
 * `colorDepth[c]` is the shallowest depth of color `c` below the surface (0 = visible from the start).
 */
export function orderPlanningDeck<T extends { color: ColorId }>(
  cannons: readonly T[],
  colorDepth: readonly number[],
  spec: PlanningDeckSpec,
  layout: OpeningLayout,
): T[] {
  if (!Number.isInteger(spec.open) || spec.open < 0 || spec.open > MAX_PLANNING_OPEN) {
    throw new RangeError(`planning deck: open ${spec.open} outside 0..${MAX_PLANNING_OPEN}`);
  }
  // A layout with fewer places takes fewer traps: mechanics switched on at runtime must not crash a level
  // (shipped levels are checked against their own layout by `validateLevelFormat`).
  const openings = openingPlaces(layout);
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
  const traps = Math.min(spec.open, openings.length);
  const deepest = [...ordered].sort((a, b) => colorDepth[b.color]! - colorDepth[a.color]!).slice(0, traps);
  const rest = ordered.filter((c) => !deepest.includes(c));
  const places = openings.slice(0, deepest.length).sort((a, b) => a - b);
  for (let i = 0; i < places.length; i++) rest.splice(places[i]!, 0, deepest[i]!);
  return rest;
}
