import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import {
  CAMERA_DISTANCE_FACTOR,
  CAMERA_ELEVATION,
  MAX_CAMERA_ELEVATION,
  MIN_CAMERA_ELEVATION,
  ROTATION_PERIOD_S,
} from '../src/core/camera';
import { baseLevelCoins, levelReward } from '../src/core/coins';
import {
  BONUS_TICKS,
  CUBES_PER_ROCKET,
  DECAY_RADIUS,
  DECAY_SPREAD_CHANCE,
  DECAY_SPREAD_TICKS,
  DECAY_TICKS,
  DRAG_PAUSE_TICKS,
  EXPLOSION_RADIUS,
  FIRE_PERIOD_TICKS,
  FIRE_SHOTS,
  JOKER_SHOTS,
  LANES,
  MAX_ROCKET_CELLS,
  PLACE_TICKS,
  PROJECTILE_TICKS,
  ROCKET_COOLDOWN_TICKS,
  ROCKET_TICKS,
  ROTATION_TICKS,
  SANDSTORM_DURATION_TICKS,
  SANDSTORM_INTERVAL_TICKS,
  SLOT_COUNT,
  START_STARS,
  TICK_HZ,
  TURBO_TICKS,
} from '../src/core/game';
import { ITEM_IDS, ITEMS } from '../src/core/items';
import { getSpecialLevelBySlug } from '../src/levels/special';
import { dragRadians } from '../src/ui/gesture';

describe('centralized balance config', () => {
  it('re-exports timing and gameplay constants from BALANCE without drift', () => {
    expect(TICK_HZ).toBe(BALANCE.timing.tickHz);
    expect(FIRE_SHOTS).toBe(BALANCE.timing.fireShots);
    expect(FIRE_PERIOD_TICKS).toBe(BALANCE.timing.tickHz * BALANCE.timing.firePeriodSeconds);
    expect(PLACE_TICKS).toBe(Math.round(BALANCE.timing.tickHz * BALANCE.timing.placeSeconds));
    expect(PROJECTILE_TICKS).toBe(Math.round(BALANCE.timing.tickHz * BALANCE.timing.projectileSeconds));
    expect(ROCKET_TICKS).toBe(Math.round(BALANCE.timing.tickHz * BALANCE.timing.rocketFlightSeconds));
    expect(ROCKET_COOLDOWN_TICKS).toBe(Math.round(BALANCE.timing.tickHz * BALANCE.timing.rocketCooldownSeconds));
    expect(DRAG_PAUSE_TICKS).toBe(BALANCE.timing.dragPauseSeconds * BALANCE.timing.tickHz);
    expect(TURBO_TICKS).toBe(BALANCE.items.turbo.durationSeconds * BALANCE.timing.tickHz);
    expect(JOKER_SHOTS).toBe(BALANCE.items.joker.shots);
    expect(DECAY_TICKS).toBe(Math.round(BALANCE.timing.tickHz * BALANCE.items.decay.crumbleSeconds));
    expect(DECAY_SPREAD_TICKS).toBe(Math.round(BALANCE.timing.tickHz * BALANCE.items.decay.spreadSeconds));
    expect(DECAY_RADIUS).toBe(BALANCE.items.decay.radius);
    expect(DECAY_SPREAD_CHANCE).toBe(BALANCE.items.decay.spreadChance);
    expect(EXPLOSION_RADIUS).toBe(BALANCE.items.rocket.explosionRadius);
    expect(CUBES_PER_ROCKET).toBe(BALANCE.items.rocket.cubesPerRocket);
    expect(MAX_ROCKET_CELLS).toBe(BALANCE.items.rocket.maxRocketCells);
    expect(BONUS_TICKS).toBe(BALANCE.bonus.durationSeconds * BALANCE.timing.tickHz);
    expect(SANDSTORM_INTERVAL_TICKS).toBe(Math.round(BALANCE.special.sandstorm.intervalSeconds * BALANCE.timing.tickHz));
    expect(SANDSTORM_DURATION_TICKS).toBe(Math.round(BALANCE.special.sandstorm.durationSeconds * BALANCE.timing.tickHz));
    expect(START_STARS).toBe(BALANCE.deck.startStars);
    expect(LANES).toBe(BALANCE.lanes.positions);
    expect(SLOT_COUNT).toBe(BALANCE.lanes.positions.length);
  });

  it('re-exports camera and drag sensitivity constants from BALANCE', () => {
    expect(ROTATION_PERIOD_S).toBe(BALANCE.camera.rotationPeriodSeconds);
    expect(ROTATION_TICKS).toBe(BALANCE.camera.rotationPeriodSeconds * BALANCE.timing.tickHz);
    expect(CAMERA_ELEVATION).toBe((BALANCE.camera.elevationDeg * Math.PI) / 180);
    expect(MIN_CAMERA_ELEVATION).toBe((BALANCE.camera.minElevationDeg * Math.PI) / 180);
    expect(MAX_CAMERA_ELEVATION).toBe((BALANCE.camera.maxElevationDeg * Math.PI) / 180);
    expect(CAMERA_DISTANCE_FACTOR).toBe(BALANCE.camera.distanceFactor);
    expect(dragRadians(400, 400)).toBe(BALANCE.camera.dragRadiansPerScreenWidth);
  });

  it('wires shop prices, coin formula, and special-level tuning from BALANCE', () => {
    for (const id of ITEM_IDS) {
      expect(ITEMS[id].price).toBe(BALANCE.items.prices[id]);
    }
    expect(baseLevelCoins(1)).toBe(BALANCE.coins.baseOffset + BALANCE.coins.basePerLevel);
    expect(baseLevelCoins(31)).toBe(
      BALANCE.coins.baseOffset + BALANCE.coins.basePerLevel * BALANCE.coins.flattenAfterLevel + BALANCE.coins.basePerLevelAfter,
    );
    expect(levelReward(1, 3, true)).toBe(BALANCE.coins.firstClearMultiplier * baseLevelCoins(1));
    expect(levelReward(1, 3, false)).toBe(baseLevelCoins(1));

    const rocketsOnly = getSpecialLevelBySlug('rockets-only');
    expect(rocketsOnly).toBeDefined();
    expect(rocketsOnly!.unlockAfterLevel).toBe(BALANCE.special.rocketsOnly.unlockAfterLevel);
    expect(rocketsOnly!.rocketPar).toEqual(BALANCE.special.rocketsOnly.rocketPar);
    expect(rocketsOnly!.rewardTier).toBe(BALANCE.special.rocketsOnly.rewardTier);

    const frostArmor = getSpecialLevelBySlug('frost-armor');
    expect(frostArmor).toBeDefined();
    expect(frostArmor!.unlockAfterLevel).toBe(BALANCE.special.frostArmor.unlockAfterLevel);
    expect(frostArmor!.rewardTier).toBe(BALANCE.special.frostArmor.rewardTier);

    const sandstorm = getSpecialLevelBySlug('sandstorm');
    expect(sandstorm).toBeDefined();
    expect(sandstorm!.unlockAfterLevel).toBe(BALANCE.special.sandstorm.unlockAfterLevel);
    expect(sandstorm!.rewardTier).toBe(BALANCE.special.sandstorm.rewardTier);

    const spores = getSpecialLevelBySlug('spores');
    expect(spores).toBeDefined();
    expect(spores!.unlockAfterLevel).toBe(BALANCE.special.spores.unlockAfterLevel);
    expect(spores!.sporePar).toEqual(BALANCE.special.spores.sporePar);
    expect(spores!.rewardTier).toBe(BALANCE.special.spores.rewardTier);

    const netCatch = getSpecialLevelBySlug('net-catch');
    expect(netCatch).toBeDefined();
    expect(netCatch!.unlockAfterLevel).toBe(BALANCE.special.netCatch.unlockAfterLevel);
    expect(netCatch!.netPar).toEqual(BALANCE.special.netCatch.netPar);
    expect(netCatch!.rewardTier).toBe(BALANCE.special.netCatch.rewardTier);

    const laserCut = getSpecialLevelBySlug('laser-cut');
    expect(laserCut).toBeDefined();
    expect(laserCut!.unlockAfterLevel).toBe(BALANCE.special.laserCut.unlockAfterLevel);
    expect(laserCut!.laserPar).toEqual(BALANCE.special.laserCut.laserPar);
    expect(laserCut!.rewardTier).toBe(BALANCE.special.laserCut.rewardTier);
  });

  it('keeps balancing invariants valid', () => {
    expect(BALANCE.camera.minElevationDeg).toBeLessThan(BALANCE.camera.elevationDeg);
    expect(BALANCE.camera.elevationDeg).toBeLessThan(BALANCE.camera.maxElevationDeg);
    expect(BALANCE.special.rocketsOnly.rocketPar[0]).toBeLessThan(BALANCE.special.rocketsOnly.rocketPar[1]);
    expect(BALANCE.deck.smallMaxUnits).toBeLessThan(BALANCE.deck.largeMaxUnits);
    expect(BALANCE.deck.hiddenColorLead).toBeGreaterThan(0);
    expect(BALANCE.deck.hiddenColorLead).toBeLessThan(1);
    expect(BALANCE.bonus.durationSeconds).toBe(60);
    expect(BALANCE.bonus.coinsPerCubeFirst).toBe(5);
    expect(BALANCE.bonus.coinsPerCubeRepeat).toBe(1);
    expect(BALANCE.bonus.fullClearBonusFirst).toBe(100);
    expect(BALANCE.bonus.fullClearBonusRepeat).toBe(20);
    expect(BALANCE.bonus.starThresholds).toEqual([0.65, 0.35]);
    expect(BALANCE.bonus.starThresholds[0]).toBeGreaterThan(BALANCE.bonus.starThresholds[1]);
    expect(BALANCE.bonus.coinsPerCubeFirst).toBeGreaterThan(BALANCE.bonus.coinsPerCubeRepeat);
    expect(BALANCE.twoStage.ratio).toBeGreaterThan(0);
    expect(BALANCE.twoStage.ratio).toBeLessThanOrEqual(1);
    expect(BALANCE.twoStage.maxDepth).toBeGreaterThanOrEqual(0);
    expect(BALANCE.special.sandstorm.intervalSeconds).toBe(15);
    expect(BALANCE.special.sandstorm.durationSeconds).toBe(6);
    expect(BALANCE.special.spores.unlockAfterLevel).toBe(5);
    expect(BALANCE.special.spores.sporePar[0]).toBeLessThan(BALANCE.special.spores.sporePar[1]);
    expect(BALANCE.special.netCatch.unlockAfterLevel).toBe(105);
    expect(BALANCE.special.netCatch.netPar[0]).toBeLessThan(BALANCE.special.netCatch.netPar[1]);
    expect(BALANCE.special.laserCut.unlockAfterLevel).toBe(130);
    expect(BALANCE.special.laserCut.laserPar[0]).toBeLessThan(BALANCE.special.laserCut.laserPar[1]);
  });
});
