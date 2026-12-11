/**
 * CSS grid for the lane columns: one track per lane, plus a spacer track (`--side-gap`)
 * wherever a swung lane meets a central one. Columns are 1-based grid-column indices.
 */
export function laneGrid(yaws: readonly number[]): { template: string; columns: number[] } {
  const tracks: string[] = [];
  const columns = yaws.map((yaw, i) => {
    if (i > 0 && Math.sign(yaw) !== Math.sign(yaws[i - 1]!)) tracks.push('var(--side-gap)');
    tracks.push('minmax(0, 1fr)');
    return tracks.length;
  });
  return { template: tracks.join(' '), columns };
}
