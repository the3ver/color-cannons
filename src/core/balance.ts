/**
 * Central balancing configuration for Color Cannons.
 * Single source of truth for gameplay probabilities, shop prices, rotation/drag speeds,
 * fire rates, coin rewards, and special-level tuning.
 * Pure data, no Three.js/DOM imports.
 */
export const BALANCE = {
  /** Simulation tick rate, fire rates, flight times, and cooldowns. */
  timing: {
    /** Fixed simulation frequency (ticks per second). */
    tickHz: 60,
    /** Base fire rate numerator: 130 shots per firePeriodSeconds (25 s) = 5.2 shots/s for a tiny level. */
    fireShots: 130,
    /** Fire rate period in seconds (1500 ticks at 60 Hz). */
    firePeriodSeconds: 25,
    /** Fire rate grows linearly with level size: x(1 + cubes / fireCubesRef). */
    fireCubesRef: 3000,
    /** Fire rate multiplier while the Turbo item is active. */
    turboFireMultiplier: 2,
    /** Landing time of a placed cannon in seconds (matches flight animation). */
    placeSeconds: 0.35,
    /** Projectile flight time from cannon to cube in seconds. */
    projectileSeconds: 0.3,
    /** Rocket flight time from item bar to target cube in seconds. */
    rocketFlightSeconds: 0.6,
    /** Minimum time between rocket launches in rockets-only mode in seconds. */
    rocketCooldownSeconds: 0.25,
    /** Minimum time between spore throws in spores-only mode in seconds. */
    sporeCooldownSeconds: 0.25,
    /** Minimum time between net casts in nets-only mode in seconds. */
    netCooldownSeconds: 0.25,
    /** Minimum time between laser cuts in lasers-only mode in seconds. */
    laserCooldownSeconds: 0.25,
    /** Pause after releasing a shape drag before auto-rotation resumes, in seconds. */
    dragPauseSeconds: 2,
  },

  /** Endspurt (one cube color left): fire rate and carousel ramp up linearly with cubes cleared since its start. */
  endspurt: {
    /** Fire-rate factor (on the level's base rate) at the start of the Endspurt. */
    fireFactorStart: 2,
    /** Fire-rate factor at the last cube. */
    fireFactorEnd: 4,
    /** Carousel period in seconds at the last cube (starts at `camera.rotationPeriodSeconds`). */
    rotationPeriodSecondsEnd: 8,
  },

  /** Level duration limits for the attentive strategy (simulation time), checked by `tests/duration-*.test.ts` and `bench:puzzles`. */
  duration: {
    /** Last level of the first limit group. */
    firstGroupLastLevel: 50,
    /** Limit in seconds for levels 1..firstGroupLastLevel. */
    limitSecondsFirst: 180,
    /** Limit in seconds for the levels after that. */
    limitSecondsLater: 300,
    /** Up to this factor over the limit only warns, beyond it the test fails. */
    warnFactor: 1.2,
  },

  /** Camera geometry, carousel rotation speed, and drag sensitivity. */
  camera: {
    /** Full carousel turn of the shape in seconds. */
    rotationPeriodSeconds: 24,
    /** Default camera elevation above horizontal in degrees. */
    elevationDeg: 28,
    /** Minimum effective camera elevation in degrees (0°: horizontal, never under y=0). */
    minElevationDeg: 0,
    /** Maximum effective camera elevation in degrees (70°: high top-down without gimbal lock). */
    maxElevationDeg: 70,
    /** Camera distance from shape centre, in multiples of the largest shape axis. */
    distanceFactor: 2.6,
    /** Rotation/tilt radians for a drag across the full screen width (half a revolution). */
    dragRadiansPerScreenWidth: Math.PI,
  },

  /** Cannon lane layout (left to right): sideways offset x (shape-size factor) and yaw (rad around Y). */
  lanes: {
    positions: [
      { x: 0, yaw: -0.75 },
      { x: -0.2, yaw: 0 },
      { x: 0.2, yaw: 0 },
      { x: 0, yaw: 0.75 },
    ] as const,
    /** Layout for levels with 3 slots: both flanks plus one central lane. */
    positions3: [
      { x: 0, yaw: -0.75 },
      { x: 0, yaw: 0 },
      { x: 0, yaw: 0.75 },
    ] as const,
  },

  /** Deck generation, cannon sizing, stars, and puzzle trap distribution. */
  deck: {
    /** Initial star count at the start of a level. */
    startStars: 3,
    /** Stars lost per discarded cannon (clamped at 0). */
    discardStarCost: 1,
    /** Cannon shot counts are quantized in steps of this size. */
    shotStep: 5,
    /** Per-color shot totals up to this threshold stay in the small 5..40 range (Levels 1..10). */
    smallColorShots: 300,
    /** Max shotStep units per cannon for small color totals (8 * 5 = 40 shots). */
    smallMaxUnits: 8,
    /** Max shotStep units per cannon for large color totals (20 * 5 = 100 shots). */
    largeMaxUnits: 20,
    /** Share of exposed-color cannons dealt before initially hidden colors enter the queue. */
    hiddenColorLead: 0.65,
    /** Max deeper-shell trap cannons placed at the front of stage 0 in puzzle levels. */
    puzzleStageTraps: 4,
    /** Active-shell cannons interleaved with the leading traps of stage 0. */
    puzzleStageLeadActive: 6,
  },

  /** Shop prices, item effects, and in-level rocket drop rate. */
  items: {
    /** Shop prices in gold coins. */
    prices: {
      turbo: 150,
      rocket: 180,
      joker: 220,
      recolor: 250,
      tractor: 300,
      net: 400,
      quake: 2000,
      decay: 300,
      wind: 600,
      icicle: 1000,
      wave: 1500,
      laser: 2200,
    } as const,
    /** World whose first level must be open before the shop sells the item (`WORLDS`); 0 = not sold yet. */
    unlockWorld: {
      rocket: 1,
      joker: 1,
      turbo: 2,
      recolor: 2,
      quake: 3,
      net: 5,
      tractor: 6,
      decay: 0,
      wind: 0,
      icicle: 0,
      wave: 0,
      laser: 0,
    } as const,
    icicle: {
      /** The Eiszapfen breaks a full-height column reaching this many cubes sideways from the target (1 = 3x3). */
      reach: 1,
    },
    wave: {
      /** The Flutwelle washes away this many cube layers, from the lowest layer that still has cubes. */
      layers: 2,
    },
    net: {
      /** The Fischernetz removes at most this many connected same-color cubes (target included). */
      maxCubes: 40,
    },
    quake: {
      /** The Farb-Beben shatters all cubes of the chosen color, outside to inside, within this time. */
      durationSeconds: 1.2,
    },
    rocket: {
      /** Explosion radius in cubes (Euclidean centre distance). */
      explosionRadius: 2,
      /** About one rocket cube per this many cubes (rounded). */
      cubesPerRocket: 500,
      /** Maximum rocket cubes spawned in a single level. */
      maxRocketCells: 1,
    },
    turbo: {
      /** Duration of double fire rate in seconds. */
      durationSeconds: 10,
    },
    joker: {
      /** Shots in a Joker-Kanone (hits any color). */
      shots: 20,
    },
    decay: {
      /** An infected cube crumbles this long after its own infection, in seconds. */
      crumbleSeconds: 1.5,
      /** Every this many seconds after its infection, an infected cube may infect its neighbours. */
      spreadSeconds: 0.5,
      /** Infection never reaches cubes farther than this from the impact (Manhattan distance in cubes). */
      radius: 4,
      /** Chance per spread beat that an infected cube infects one given 6-neighbour. */
      spreadChance: 0.5,
    },
    laser: {
      /** Laser beam radius in cubes (Euclidean distance from cube centre to the view-line ray). */
      radius: 1.8,
    },
  },

  /** Gold coin reward formula: B = baseOffset + basePerLevel * min(n, flattenAfterLevel) + basePerLevelAfter * max(0, n - flattenAfterLevel). */
  coins: {
    baseOffset: 20,
    basePerLevel: 5,
    /** Level number after which per-level base coin growth flattens. */
    flattenAfterLevel: 30,
    /** Per-level base coin increment for levels above flattenAfterLevel. */
    basePerLevelAfter: 2,
    /** Multiplier for clearing a level for the first time (independent of stars). */
    firstClearMultiplier: 5,
    /** Maximum star rating used as divisor for repeat clear rewards. */
    maxStars: 3,
  },

  /** Special-level balancing parameters. */
  special: {
    rocketsOnly: {
      /** Regular level ID that must be cleared to unlock "Nur Raketen" (5th level of Vulkanwelt). */
      unlockAfterLevel: 80,
      /** Maximum rockets launched for [3 stars, 2 stars]; above yields 1 star. */
      rocketPar: [24, 34] as readonly [number, number],
      /** Effective level tier used for coin reward calculation. */
      rewardTier: 5,
    },
    frostArmor: {
      /** Regular level ID that must be cleared to unlock "Frost-Panzer" (5th level of Eiswelt). */
      unlockAfterLevel: 55,
      /** Effective level tier used for coin reward calculation. */
      rewardTier: 55,
    },
    sandstorm: {
      /** Regular level ID that must be cleared to unlock "Sandsturm" (5th level of Wüste). */
      unlockAfterLevel: 30,
      /** Effective level tier used for coin reward calculation. */
      rewardTier: 30,
      /** Calm seconds between sandstorms. */
      intervalSeconds: 15,
      /** Duration of each sandstorm in seconds. */
      durationSeconds: 6,
    },
    spores: {
      /** Regular level ID that must be cleared to unlock "Blüten-Sporen" (5th level of Blumenwiese). */
      unlockAfterLevel: 5,
      /** Maximum spore throws for [3 stars, 2 stars]; above yields 1 star. */
      sporePar: [24, 36] as readonly [number, number],
      /** Effective level tier used for coin reward calculation. */
      rewardTier: 5,
    },
    netCatch: {
      /** Regular level ID that must be cleared to unlock "Netz-Fang" (5th level of Korallenriff). */
      unlockAfterLevel: 105,
      /** Maximum nets cast for [3 stars, 2 stars]; above yields 1 star. */
      netPar: [22, 28] as readonly [number, number],
      /** Effective level tier used for coin reward calculation. */
      rewardTier: 105,
    },
    laserCut: {
      /** Regular level ID that must be cleared to unlock "Laser-Schnitt" (5th level of Weltraum). */
      unlockAfterLevel: 130,
      /** Maximum laser shots for [3 stars, 2 stars]; above yields 1 star. */
      laserPar: [20, 26] as readonly [number, number],
      /** Effective level tier used for coin reward calculation. */
      rewardTier: 130,
    },
  },

  /** R1 two-stage cube tuning (outer color A -> inner color B on first hit). */
  twoStage: {
    /** Share of eligible cubes (within maxDepth) that carry an inner color B. */
    ratio: 0.25,
    /** Maximum BFS surface depth (inclusive) for two-stage cubes (0 = outer shell, 1 = second shell). */
    maxDepth: 1,
  },

  /** Kraftfeld tuning: surface generators that shield the cubes within `radius` around them from cannons. */
  shields: {
    /** About one generator per this many cubes. */
    cubesPerGenerator: 900,
    /** Minimum and maximum generators per level (fewer when the fields do not fit without overlapping a generator). */
    min: 3,
    max: 5,
    /** Field radius in cubes (centre distance); generators are more than twice this apart. */
    radius: 3,
    /** A generator cube must be visible from at least this many of the 32 camera angles (tilt 0). */
    minVisibleAngles: 6,
  },

  /** Muschel tuning: surface cubes in clams that open and close on a fixed beat (phase from the cell index). */
  clams: {
    /** About one clam per this many cubes. */
    cubesPerClam: 25,
    /** Minimum and maximum clams per level (fewer when the surface has fewer candidates). */
    min: 6,
    max: 18,
    /** Seconds a clam stays open, then closed; one beat = open + closed (coprime-enough to rotation period). */
    openSeconds: 3.5,
    closedSeconds: 3.5,
  },

  /** R2 lock stone tuning (colorless gray stone cubes with a colored lock; vanish when keyColor reaches 0). */
  lockStones: {
    /** Minimum visible outer-surface lock stones (added as a top crown when core shell alone has fewer). */
    minSurfaceStones: 16,
    /** Maximum visible outer-surface lock stones added on depth 0. */
    maxSurfaceStones: 36,
    /** Minimum cubes preserved in any non-key color when converting cells to lock stones. */
    minColorRemaining: 5,
  },

  /** Bonus-level balancing: 1-minute timed coin & rocket frenzy. */
  bonus: {
    /** Timer duration in seconds (3600 ticks at 60 Hz). */
    durationSeconds: 60,
    /** Target share of cubes carrying a coin. */
    coinRatio: 0.04,
    /** Minimum and maximum coin cubes spawned in a bonus level. */
    minCoinCells: 20,
    maxCoinCells: 240,
    /** About one rocket cube per this many cubes in a bonus level. */
    cubesPerRocket: 300,
    /** Minimum and maximum rocket cubes spawned in a bonus level. */
    minRocketCells: 6,
    maxRocketCells: 18,
    /** Coins awarded per collected coin cube on first clear vs. repeat clear. */
    coinsPerCubeFirst: 5,
    coinsPerCubeRepeat: 1,
    /** Extra coin bonus for clearing the entire shape before the timer expires (first vs. repeat clear). */
    fullClearBonusFirst: 100,
    fullClearBonusRepeat: 20,
    /** Cleared-cube share thresholds for [3 stars, 2 stars]; any cleared cube below yields 1 star, 0 cleared yields 0. */
    starThresholds: [0.65, 0.35] as readonly [number, number],
    /** B1 coin-chain window in seconds: consecutive coin/treasure pickups within this time ramp the multiplier. */
    coinChainWindowSeconds: 2,
    /** B1 coin-chain multiplier steps (1st pickup -> x1, 2nd -> x2, 3rd+ -> x3). */
    coinChainMultipliers: [1, 2, 3] as readonly number[],
    /** B2 hourglass time cubes spawned deep inside the shape when marker 'time' is active. */
    minTimeCells: 3,
    maxTimeCells: 5,
    /** B2 extra seconds added to the bonus timer per destroyed time cube. */
    timeCubeSeconds: 5,
    /** B2 hard cap for remaining bonus time in seconds. */
    maxTimeSeconds: 90,
    /** B3 delay in seconds before a rocket cube hit by an explosion triggers a follow-up explosion. */
    chainRocketDelaySeconds: 0.2,
    /** B4 gold treasure-core cubes bundled at maximum depth when marker 'treasure' is active. */
    minTreasureCells: 8,
    maxTreasureCells: 12,
    /** B4 coin value of a treasure cube relative to a normal coin cube (2 = double). */
    treasureCoinValue: 2,
  },

  /** Fun-level special mechanics (F1 resonance, F2 drill, F5 color combo). */
  fun: {
    /** F1 resonance: about one resonance cube per this many cubes (rounded). */
    cubesPerResonance: 400,
    /** F1 resonance: minimum and maximum resonance cubes spawned in an enabled level. */
    minResonanceCells: 3,
    maxResonanceCells: 8,
    /** F1 resonance: Manhattan distance limit for connected same-color neighbours cleared on destroy. */
    resonanceRadius: 2,
    /** F2 drill: about one drill cube per this many cubes (rounded). */
    cubesPerDrill: 500,
    /** F2 drill: minimum and maximum drill cubes spawned in an enabled level. */
    minDrillCells: 2,
    maxDrillCells: 6,
    /** F5 Farb-Combo: fire-rate multipliers by simultaneous same-color cannon count on slots (1 -> x1, 2 -> x1.35, 3 -> x1.65, 4 -> x2.0). */
    colorComboMultipliers: [1, 1.35, 1.65, 2] as readonly number[],
  },
} as const;

export type BalanceConfig = typeof BALANCE;
