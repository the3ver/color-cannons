/**
 * CSS grid for the lane columns: one track per lane, plus a spacer track (`--side-gap`)
 * wherever a swung lane meets a central one. Columns are 1-based grid-column indices.
 * With fewer lanes than `reference`, lanes keep the width they have in the reference layout and
 * the spacers take the spare width, so cannons never grow and the outer ones stay in place.
 */
export function laneGrid(yaws: readonly number[], reference: readonly number[] = yaws): { template: string; columns: number[] } {
  const fewer = yaws.length < reference.length;
  const spacers = countSpacers(reference);
  const gaps = reference.length + spacers - 1;
  const lane = fewer ? `calc((100% - ${spacers} * var(--side-gap) - ${gaps} * var(--lane-gap)) / ${reference.length})` : 'minmax(0, 1fr)';
  const spacer = fewer ? 'minmax(var(--side-gap), 1fr)' : 'var(--side-gap)';
  const tracks: string[] = [];
  const columns = yaws.map((_, i) => {
    if (needsSpacer(yaws, i)) tracks.push(spacer);
    tracks.push(lane);
    return tracks.length;
  });
  return { template: tracks.join(' '), columns };
}

/** True when lane `i` faces another way than its left neighbour. */
function needsSpacer(yaws: readonly number[], i: number): boolean {
  return i > 0 && Math.sign(yaws[i]!) !== Math.sign(yaws[i - 1]!);
}

function countSpacers(yaws: readonly number[]): number {
  return yaws.filter((_, i) => needsSpacer(yaws, i)).length;
}
