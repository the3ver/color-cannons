import { BALANCE } from './balance';

/** Base coin value for a 1-based level number: B = 20 + 5n. */
export function baseLevelCoins(levelNumber: number): number {
  if (!Number.isInteger(levelNumber) || levelNumber < 1) {
    throw new RangeError(`levelNumber must be a positive integer, got ${levelNumber}`);
  }
  return BALANCE.coins.baseOffset + BALANCE.coins.basePerLevel * levelNumber;
}

/**
 * Coin reward for clearing a level.
 * - First clear: 5 * B (independent of stars)
 * - Repeat clear: round(B * stars / 3)
 */
export function levelReward(levelNumber: number, stars: number, firstClear: boolean): number {
  if (!Number.isInteger(stars) || stars < 0 || stars > BALANCE.coins.maxStars) {
    throw new RangeError(`stars must be an integer in 0..${BALANCE.coins.maxStars}, got ${stars}`);
  }
  const base = baseLevelCoins(levelNumber);
  return firstClear
    ? BALANCE.coins.firstClearMultiplier * base
    : Math.round((base * stars) / BALANCE.coins.maxStars);
}
