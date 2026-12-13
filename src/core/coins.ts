import { BALANCE } from './balance';

/** Base coin value for a 1-based level number: B = 20 + 5*min(n, 30) + 2*max(0, n - 30). */
export function baseLevelCoins(levelNumber: number): number {
  if (!Number.isInteger(levelNumber) || levelNumber < 1) {
    throw new RangeError(`levelNumber must be a positive integer, got ${levelNumber}`);
  }
  const firstTier = Math.min(levelNumber, BALANCE.coins.flattenAfterLevel);
  const extraTier = Math.max(0, levelNumber - BALANCE.coins.flattenAfterLevel);
  return (
    BALANCE.coins.baseOffset +
    BALANCE.coins.basePerLevel * firstTier +
    BALANCE.coins.basePerLevelAfter * extraTier
  );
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

/**
 * Coin reward for completing a bonus level, based on collected coin cubes and optional full clear.
 * - First clear: `coinsPerCubeFirst` (5) coins per coin cube (+ `fullClearBonusFirst` (100) if full clear)
 * - Repeat clear: `coinsPerCubeRepeat` (1) coin per coin cube (+ `fullClearBonusRepeat` (20) if full clear)
 */
export function bonusReward(coinCubesCollected: number, firstClear: boolean, fullClear = false): number {
  if (!Number.isInteger(coinCubesCollected) || coinCubesCollected < 0) {
    throw new RangeError(`coinCubesCollected must be a non-negative integer, got ${coinCubesCollected}`);
  }
  const perCube = firstClear ? BALANCE.bonus.coinsPerCubeFirst : BALANCE.bonus.coinsPerCubeRepeat;
  const clearBonus = fullClear
    ? firstClear
      ? BALANCE.bonus.fullClearBonusFirst
      : BALANCE.bonus.fullClearBonusRepeat
    : 0;
  return coinCubesCollected * perCube + clearBonus;
}
