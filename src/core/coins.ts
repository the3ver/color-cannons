/** Base coin value for a 1-based level number: B = 20 + 5n. */
export function baseLevelCoins(levelNumber: number): number {
  if (!Number.isInteger(levelNumber) || levelNumber < 1) {
    throw new RangeError(`levelNumber must be a positive integer, got ${levelNumber}`);
  }
  return 20 + 5 * levelNumber;
}

/**
 * Coin reward for clearing a level.
 * - First clear: 5 * B (independent of stars)
 * - Repeat clear: round(B * stars / 3)
 */
export function levelReward(levelNumber: number, stars: number, firstClear: boolean): number {
  if (!Number.isInteger(stars) || stars < 0 || stars > 3) {
    throw new RangeError(`stars must be an integer in 0..3, got ${stars}`);
  }
  const base = baseLevelCoins(levelNumber);
  return firstClear ? 5 * base : Math.round((base * stars) / 3);
}
