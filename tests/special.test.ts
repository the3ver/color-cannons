import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory, pickBestLaserTarget, pickBestNetTarget, playLevel } from '../src/core/bot';
import { cameraInGrid } from '../src/core/camera';
import {
  createGame,
  discard,
  dragShape,
  EXPLOSION_RADIUS,
  LASER_COOLDOWN_TICKS,
  LASER_RADIUS,
  laserHitCells,
  NET_COOLDOWN_TICKS,
  ROCKET_COOLDOWN_TICKS,
  ROCKET_TICKS,
  SANDSTORM_DURATION_TICKS,
  SANDSTORM_INTERVAL_TICKS,
  shotsNeeded,
  SLOT_COUNT,
  SPORE_COOLDOWN_TICKS,
  starsForLasers,
  starsForNets,
  starsForRockets,
  starsForSpores,
  step,
  tapFront,
  TICK_HZ,
  useItem,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import { validateLevelFormat } from '../src/core/level';
import { emptyInventory } from '../src/core/items';
import { colorHex } from '../src/core/palette';
import { Rng } from '../src/core/rng';
import { isVisible } from '../src/core/visibility';
import { LEVELS } from '../src/levels';
import { checkLevel } from '../src/levels/check';
import {
  getSpecialLevel,
  getSpecialLevelById,
  getSpecialLevelBySlug,
  getSpecialLevelsForWorld,
  SPECIAL_LEVEL_SPECS,
} from '../src/levels/special';
import { LEVEL_COUNT } from '../src/core/types';
import { themeWorldId, WORLDS } from '../src/levels/worlds';
import { specialIconSvg } from '../src/render/stage-fx';
import { isSpecialUnlocked, UNLOCK_ALL_KEY } from '../src/ui/progress';

function stepMany(state: GameState, ticks: number): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    step(state);
    out.push(...state.events);
    state.events.length = 0;
  }
  return out;
}

/** Greedy rocket clear: always aims at the remaining cube whose radius-2 sphere removes the most cubes. */
function greedyRocketClear(state: GameState): number {
  const r2 = EXPLOSION_RADIUS * EXPLOSION_RADIUS;
  while (state.status === 'playing' && state.rocketsUsed < 200) {
    let best: { x: number; y: number; z: number } | null = null;
    let bestHits = -1;
    const { x: sx, y: sy, z: sz } = state.grid.size;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          if (!state.grid.has(x, y, z)) continue;
          let hits = 0;
          for (let dy = -EXPLOSION_RADIUS; dy <= EXPLOSION_RADIUS; dy++)
            for (let dz = -EXPLOSION_RADIUS; dz <= EXPLOSION_RADIUS; dz++)
              for (let dx = -EXPLOSION_RADIUS; dx <= EXPLOSION_RADIUS; dx++)
                if (dx * dx + dy * dy + dz * dz <= r2 && state.grid.has(x + dx, y + dy, z + dz)) hits++;
          if (hits > bestHits) {
            bestHits = hits;
            best = { x, y, z };
          }
        }
      }
    }
    if (!best) break;
    expect(useItem(state, 'rocket', best)).toBe(true);
    const events = stepMany(state, ROCKET_TICKS);
    expect(events.some((e) => e.type === 'itemFound')).toBe(false);
    expect(events.some((e) => e.type === 'refill')).toBe(false);
  }
  return state.rocketsUsed;
}

describe('special level specs', () => {
  it('ships rockets-only (id 201) in world 4 outside regular LEVELS (1..LEVEL_COUNT) and passes checkLevel', () => {
    expect(SPECIAL_LEVEL_SPECS.length).toBeGreaterThanOrEqual(1);
    const { spec, level } = getSpecialLevel('rockets-only');
    expect(spec.id).toBe(201);
    expect(spec.worldId).toBe(4);
    expect(spec.unlockAfterLevel).toBe(80);
    expect(getSpecialLevelBySlug('rockets-only')).toBe(spec);
    expect(getSpecialLevelById(201)).toBe(spec);
    expect(getSpecialLevelsForWorld(4)).toEqual([spec]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
    expect(JSON.parse(JSON.stringify(level))).toEqual(level);
  });

  /** Worlds whose special level ships in a follow-up PR (empty: every world has its special level). */
  const PENDING_SPECIAL_WORLDS: ReadonlySet<number> = new Set();

  it('assigns every world exactly one special level, LEVEL_COUNT + WORLDS.length total levels, and wires themeWorldId', () => {
    const validWorldIds = new Set(WORLDS.map((w) => w.id));
    const expectedWorlds = WORLDS.filter((w) => !PENDING_SPECIAL_WORLDS.has(w.id));
    const seenWorlds = new Set<number>();
    for (const spec of SPECIAL_LEVEL_SPECS) {
      expect(validWorldIds.has(spec.worldId)).toBe(true);
      expect(seenWorlds.has(spec.worldId)).toBe(false);
      seenWorlds.add(spec.worldId);
      expect(themeWorldId(spec.id)).toBe(spec.worldId);
      expect(getSpecialLevelsForWorld(spec.worldId)).toEqual([spec]);
    }
    for (const world of expectedWorlds) {
      expect(getSpecialLevelsForWorld(world.id).length).toBe(1);
    }
    for (const worldId of PENDING_SPECIAL_WORLDS) {
      expect(getSpecialLevelsForWorld(worldId).length, `world ${worldId}: remove from PENDING_SPECIAL_WORLDS`).toBe(0);
    }
    expect(LEVELS.length).toBe(LEVEL_COUNT);
    expect(SPECIAL_LEVEL_SPECS.length).toBe(expectedWorlds.length);
    expect(LEVELS.length + SPECIAL_LEVEL_SPECS.length).toBeGreaterThanOrEqual(LEVEL_COUNT + expectedWorlds.length);
  });

  it('ships frost-armor (id 202) in world 3 (Eiswelt), unlocks after L55, has its own icon, and is bot-solvable', () => {
    const { spec, level } = getSpecialLevel('frost-armor');
    expect(spec.id).toBe(202);
    expect(spec.worldId).toBe(3);
    expect(spec.unlockAfterLevel).toBe(55);
    expect(spec.icon).toBe('ice');
    expect(specialIconSvg('ice')).not.toBe(specialIconSvg('rocket'));
    expect(getSpecialLevelBySlug('frost-armor')).toBe(spec);
    expect(getSpecialLevelById(202)).toBe(spec);
    expect(getSpecialLevelsForWorld(3)).toEqual([spec]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });

    const state = createGame(level, { mode: spec.mode });
    expect(state.iceCells.size).toBeGreaterThan(0);
    expect(state.iceCells.size).toBeLessThan(level.voxels.length);
    const totalNeeded = shotsNeeded(state).reduce((a, b) => a + b, 0);
    expect(totalNeeded).toBe(level.voxels.length + state.iceCells.size);

    const mem = newBotMemory();
    let iceBreaks = 0;
    let hits = 0;
    for (let t = 0; t < 60 * 60 * TICK_HZ && state.status === 'playing'; t++) {
      botAct(state, { allowDiscard: false }, mem);
      step(state);
      for (const e of state.events) {
        if (e.type === 'iceBreak') iceBreaks++;
        if (e.type === 'hit') hits++;
      }
      state.events.length = 0;
    }
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
    expect(state.iceCells.size).toBe(0);
    expect(state.stars).toBe(3);
    expect(iceBreaks).toBeGreaterThan(0);
    expect(hits).toBe(level.voxels.length);
  });

  it('ships sandstorm (id 203) in world 2 (Wüste), unlocks after L30, has its own icon, and is bot-solvable', () => {
    const { spec, level } = getSpecialLevel('sandstorm');
    expect(spec.id).toBe(203);
    expect(spec.worldId).toBe(2);
    expect(spec.unlockAfterLevel).toBe(30);
    expect(spec.icon).toBe('sandstorm');
    expect(specialIconSvg('sandstorm')).not.toBe(specialIconSvg('rocket'));
    expect(specialIconSvg('sandstorm')).not.toBe(specialIconSvg('ice'));
    expect(getSpecialLevelBySlug('sandstorm')).toBe(spec);
    expect(getSpecialLevelById(203)).toBe(spec);
    expect(getSpecialLevelsForWorld(2)).toEqual([spec]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
    expect(JSON.parse(JSON.stringify(level))).toEqual(level);

    const state = createGame(level, { mode: spec.mode });
    expect(state.sandstormActive).toBe(false);
    expect(state.sandstormTicks).toBe(SANDSTORM_INTERVAL_TICKS);

    const mem = newBotMemory();
    let stormStarts = 0;
    let stormEnds = 0;
    for (let t = 0; t < 60 * 60 * TICK_HZ && state.status === 'playing'; t++) {
      botAct(state, { allowDiscard: false }, mem);
      step(state);
      for (const e of state.events) {
        if (e.type === 'sandstormStart') stormStarts++;
        if (e.type === 'sandstormEnd') stormEnds++;
      }
      state.events.length = 0;
    }
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
    expect(state.stars).toBe(3);
    expect(stormStarts).toBeGreaterThanOrEqual(1);
    expect(stormEnds).toBeGreaterThanOrEqual(1);
  });

  it.each([
    ['frost-armor', 4.4],
    ['sandstorm', 5.8],
  ] as const)('%s takes the bot about %d minutes (within 20 %%)', (slug, minutes) => {
    const result = playLevel(getSpecialLevel(slug).level, { allowDiscard: false });
    expect(result.won).toBe(true);
    const took = result.ticks / TICK_HZ / 60;
    expect(took).toBeGreaterThanOrEqual(minutes * 0.8);
    expect(took).toBeLessThanOrEqual(minutes * 1.2);
  });

  it('runs sandstorm timer deterministically, emits sandstormStart/End, and leaves colorHex untouched', () => {
    const { level } = getSpecialLevel('sandstorm');
    const a = createGame(level);
    const b = createGame(level);
    const colorsBefore = ([0, 1, 2, 3, 4, 5] as const).map((c) => colorHex(c, 2));

    expect(a.sandstormActive).toBe(false);
    expect(a.sandstormTicks).toBe(SANDSTORM_INTERVAL_TICKS);

    // Just before first storm: still calm, no storm event.
    const preEvents = stepMany(a, SANDSTORM_INTERVAL_TICKS - 1);
    expect(a.sandstormActive).toBe(false);
    expect(a.sandstormTicks).toBe(1);
    expect(preEvents.some((e) => e.type === 'sandstormStart')).toBe(false);

    // Exact transition tick -> sandstormStart.
    const startEvents = stepMany(a, 1);
    expect(a.sandstormActive).toBe(true);
    expect(a.sandstormTicks).toBe(SANDSTORM_DURATION_TICKS);
    expect(startEvents).toContainEqual({ type: 'sandstormStart', ticks: SANDSTORM_DURATION_TICKS });
    expect(([0, 1, 2, 3, 4, 5] as const).map((c) => colorHex(c, 2))).toEqual(colorsBefore);

    // Just before storm ends: still active.
    const midEvents = stepMany(a, SANDSTORM_DURATION_TICKS - 1);
    expect(a.sandstormActive).toBe(true);
    expect(a.sandstormTicks).toBe(1);
    expect(midEvents.some((e) => e.type === 'sandstormEnd')).toBe(false);

    // Exact storm end tick -> sandstormEnd.
    const endEvents = stepMany(a, 1);
    expect(a.sandstormActive).toBe(false);
    expect(a.sandstormTicks).toBe(SANDSTORM_INTERVAL_TICKS);
    expect(endEvents).toContainEqual({ type: 'sandstormEnd' });

    // Second cycle deterministic and identical across independent runs.
    stepMany(a, SANDSTORM_INTERVAL_TICKS);
    stepMany(b, SANDSTORM_INTERVAL_TICKS * 2 + SANDSTORM_DURATION_TICKS);
    expect(a.sandstormActive).toBe(true);
    expect(b.sandstormActive).toBe(true);
    expect(a.sandstormTicks).toBe(b.sandstormTicks);

    // Non-sandstorm level keeps sandstormTicks === null and never emits storm events.
    const normal = createGame(LEVELS[0]!);
    expect(normal.sandstormActive).toBe(false);
    expect(normal.sandstormTicks).toBeNull();
    const normalEvents = stepMany(normal, SANDSTORM_INTERVAL_TICKS + 10);
    expect(normal.sandstormActive).toBe(false);
    expect(normal.sandstormTicks).toBeNull();
    expect(normalEvents.some((e) => e.type === 'sandstormStart' || e.type === 'sandstormEnd')).toBe(false);
  });

  it('rockets-only level is winnable with 3 stars via greedy rocket aiming', () => {
    const { spec, level } = getSpecialLevel('rockets-only');
    const state = createGame(level, { mode: spec.mode, rocketPar: spec.rocketPar });
    const rockets = greedyRocketClear(state);
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
    expect(rockets).toBeLessThanOrEqual(spec.rocketPar![0]);
    expect(state.stars).toBe(3);
  });

  it('ships spores (id 204) in world 1 (Blumenwiese), unlocks after L5, has its own icon, and bot wins across seeds', () => {
    const { spec, level } = getSpecialLevel('spores');
    expect(spec.id).toBe(204);
    expect(spec.worldId).toBe(1);
    expect(spec.unlockAfterLevel).toBe(5);
    expect(spec.icon).toBe('spores');
    expect(specialIconSvg('spores')).not.toBe(specialIconSvg('rocket'));
    expect(specialIconSvg('spores')).not.toBe(specialIconSvg('ice'));
    expect(specialIconSvg('spores')).not.toBe(specialIconSvg('sandstorm'));
    expect(getSpecialLevelBySlug('spores')).toBe(spec);
    expect(getSpecialLevelById(204)).toBe(spec);
    expect(getSpecialLevelsForWorld(1)).toEqual([spec]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
    expect(JSON.parse(JSON.stringify(level))).toEqual(level);

    // Bot wins across multiple seeds without items/discards, and default seed clears within 3-star par.
    for (const seed of [level.seed, 101, 202, 303, 404, 505, 606, 707]) {
      const state = createGame(level, { mode: spec.mode, sporePar: spec.sporePar, seed });
      const mem = newBotMemory();
      let decays = 0;
      for (let t = 0; t < 20 * 60 * TICK_HZ && state.status === 'playing'; t++) {
        botAct(state, { allowDiscard: false }, mem);
        step(state);
        for (const e of state.events) {
          if (e.type === 'decay') decays += e.removed.length;
        }
        state.events.length = 0;
      }
      expect(state.status).toBe('won');
      expect(state.grid.count).toBe(0);
      expect(decays).toBe(level.voxels.length);
      expect(state.inventory).toEqual(emptyInventory());
      expect(state.stars).toBeGreaterThanOrEqual(1);
      if (seed === level.seed) {
        expect(state.sporesUsed).toBeLessThanOrEqual(spec.sporePar![0]);
        expect(state.stars).toBe(3);
      }
    }
  });

  it('ships net-catch (id 205) in world 5 (Korallenriff), unlocks after L105, has its own icon, and wins via bot and greedy nets', () => {
    const { spec, level } = getSpecialLevel('net-catch');
    expect(spec.id).toBe(205);
    expect(spec.worldId).toBe(5);
    expect(spec.unlockAfterLevel).toBe(105);
    expect(spec.icon).toBe('net');
    expect(specialIconSvg('net')).not.toBe(specialIconSvg('rocket'));
    expect(specialIconSvg('net')).not.toBe(specialIconSvg('ice'));
    expect(specialIconSvg('net')).not.toBe(specialIconSvg('sandstorm'));
    expect(specialIconSvg('net')).not.toBe(specialIconSvg('spores'));
    expect(getSpecialLevelBySlug('net-catch')).toBe(spec);
    expect(getSpecialLevelById(205)).toBe(spec);
    expect(getSpecialLevelsForWorld(5)).toEqual([spec]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
    expect(JSON.parse(JSON.stringify(level))).toEqual(level);

    // Bot wins within 3-star par without touching inventory.
    const state = createGame(level, { mode: spec.mode, netPar: spec.netPar });
    const mem = newBotMemory();
    let netRemoved = 0;
    for (let t = 0; t < 20 * 60 * TICK_HZ && state.status === 'playing'; t++) {
      botAct(state, { allowDiscard: false }, mem);
      step(state);
      for (const e of state.events) {
        if (e.type === 'net') netRemoved += e.removed.length;
      }
      state.events.length = 0;
    }
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
    expect(netRemoved).toBe(level.voxels.length);
    expect(state.inventory).toEqual(emptyInventory());
    expect(state.netsUsed).toBeLessThanOrEqual(spec.netPar![0]);
    expect(state.stars).toBe(3);

    // Greedy surface net aiming also clears within 3-star par.
    const greedy = createGame(level, { mode: spec.mode, netPar: spec.netPar });
    while (greedy.status === 'playing' && greedy.netsUsed < 200) {
      const best = pickBestNetTarget(greedy.grid, null);
      if (!best) break;
      expect(useItem(greedy, 'net', best)).toBe(true);
      const events = stepMany(greedy, NET_COOLDOWN_TICKS);
      expect(events.some((e) => e.type === 'itemFound')).toBe(false);
      expect(events.some((e) => e.type === 'refill')).toBe(false);
    }
    expect(greedy.status).toBe('won');
    expect(greedy.grid.count).toBe(0);
    expect(greedy.netsUsed).toBeLessThanOrEqual(spec.netPar![0]);
    expect(greedy.stars).toBe(3);
  });
});

describe('nets-only core mode', () => {
  it('starts with empty deck, rows, slots, and rocketCells and never refills cannons or triggers endspurt', () => {
    const { spec, level } = getSpecialLevel('net-catch');
    const state = createGame(level, { mode: spec.mode, netPar: spec.netPar });
    expect(state.mode).toBe('nets-only');
    expect(state.deck).toEqual([]);
    expect(state.rows[0].every((c) => c === null)).toBe(true);
    expect(state.rows[1].every((c) => c === null)).toBe(true);
    expect(state.slots.every((s) => s === null)).toBe(true);
    expect(state.rocketCells.size).toBe(0);
    expect(state.allowEndspurt).toBe(false);
    expect(state.inventory).toEqual(emptyInventory());
    expect(() => createGame(level, { mode: 'nets-only', presetDeck: [{ color: 0, shots: 5 }] })).toThrow(RangeError);

    const events = stepMany(state, 120);
    expect(events.some((e) => e.type === 'refill')).toBe(false);
    expect(state.deck).toEqual([]);
  });

  it('allows infinite nets without touching inventory, enforces cooldown, blocks other items, and scores par stars', () => {
    const { spec, level } = getSpecialLevel('net-catch');
    const state = createGame(level, { mode: spec.mode, netPar: [2, 4] });
    const target = level.voxels[0]!;

    expect(state.inventory.net).toBe(0);
    expect(useItem(state, 'rocket', target)).toBe(false);
    expect(useItem(state, 'turbo')).toBe(false);
    expect(useItem(state, 'joker')).toBe(false);
    expect(useItem(state, 'decay', target)).toBe(false);
    expect(tapFront(state, 0)).toBe(false);
    expect(discard(state, 0)).toBe(false);
    state.events.length = 0;

    // First net succeeds with 0 inventory.
    expect(useItem(state, 'net', target)).toBe(true);
    expect(state.inventory.net).toBe(0);
    expect(state.netsUsed).toBe(1);
    expect(state.stars).toBe(3);
    expect(state.netCooldownTicks).toBe(NET_COOLDOWN_TICKS);

    // Immediate second net is blocked by cooldown.
    const nextVoxel = level.voxels.find((v) => state.grid.has(v.x, v.y, v.z))!;
    expect(useItem(state, 'net', nextVoxel)).toBe(false);
    expect(state.netsUsed).toBe(1);

    // After cooldown expires, another net casts cleanly.
    stepMany(state, NET_COOLDOWN_TICKS);
    expect(state.netCooldownTicks).toBe(0);
    expect(useItem(state, 'net', nextVoxel)).toBe(true);
    expect(state.inventory.net).toBe(0);
    expect(state.netsUsed).toBe(2);
    expect(state.stars).toBe(3);

    // Passing par[0] drops to 2 stars, passing par[1] drops to 1 star (never 0).
    for (let i = 0; i < 3; i++) {
      stepMany(state, NET_COOLDOWN_TICKS);
      const anyVoxel = level.voxels.find((v) => state.grid.has(v.x, v.y, v.z));
      if (!anyVoxel) break;
      expect(useItem(state, 'net', anyVoxel)).toBe(true);
    }
    expect(state.netsUsed).toBe(5);
    expect(state.stars).toBe(1);
    expect(starsForNets(2, [2, 4])).toBe(3);
    expect(starsForNets(3, [2, 4])).toBe(2);
    expect(starsForNets(5, [2, 4])).toBe(1);
  });

  it('random visible net throws miss 3-star par in the majority of seeds', () => {
    const { spec, level } = getSpecialLevel('net-catch');
    const seeds = Array.from({ length: 20 }, (_, i) => i + 1);
    let threeStars = 0;
    let oneStar = 0;
    for (const seed of seeds) {
      const rng = new Rng(seed);
      const state = createGame(level, { mode: spec.mode, netPar: spec.netPar });
      while (state.status === 'playing' && state.netsUsed < 200) {
        const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
        const visible: { x: number; y: number; z: number }[] = [];
        state.grid.forEachSurfaceCell(null, (_i, x, y, z) => {
          if (isVisible(state.grid, x, y, z, eye)) visible.push({ x, y, z });
        });
        if (visible.length > 0) {
          const pick = visible[Math.floor(rng.next() * visible.length)]!;
          useItem(state, 'net', pick);
        }
        stepMany(state, TICK_HZ);
      }
      expect(state.status).toBe('won');
      if (state.stars === 3) threeStars++;
      if (state.stars === 1) oneStar++;
    }
    expect(threeStars).toBeLessThan(seeds.length / 2);
    expect(oneStar).toBeGreaterThan(0);
  });
});

describe('spores-only core mode', () => {
  it('starts with empty deck, rows, slots, and rocketCells and never refills cannons or triggers endspurt', () => {
    const { spec, level } = getSpecialLevel('spores');
    const state = createGame(level, { mode: spec.mode, sporePar: spec.sporePar });
    expect(state.mode).toBe('spores-only');
    expect(state.deck).toEqual([]);
    expect(state.rows[0].every((c) => c === null)).toBe(true);
    expect(state.rows[1].every((c) => c === null)).toBe(true);
    expect(state.slots.every((s) => s === null)).toBe(true);
    expect(state.rocketCells.size).toBe(0);
    expect(state.allowEndspurt).toBe(false);
    expect(state.inventory).toEqual(emptyInventory());
    expect(() => createGame(level, { mode: 'spores-only', presetDeck: [{ color: 0, shots: 5 }] })).toThrow(RangeError);

    const events = stepMany(state, 120);
    expect(events.some((e) => e.type === 'refill')).toBe(false);
    expect(state.deck).toEqual([]);
  });

  it('allows infinite spores without touching inventory, enforces cooldown, blocks other items, and scores par stars', () => {
    const { spec, level } = getSpecialLevel('spores');
    const state = createGame(level, { mode: spec.mode, sporePar: [2, 4] });
    const target = level.voxels[0]!;
    const target2 = level.voxels[level.voxels.length - 1]!;

    expect(useItem(state, 'rocket', target)).toBe(false);
    expect(useItem(state, 'turbo')).toBe(false);
    expect(useItem(state, 'joker')).toBe(false);
    expect(tapFront(state, 0)).toBe(false);
    expect(discard(state, 0)).toBe(false);
    state.events.length = 0;

    // First spore succeeds with 0 inventory.
    expect(useItem(state, 'decay', target)).toBe(true);
    expect(state.sporesUsed).toBe(1);
    expect(state.stars).toBe(3);
    expect(state.sporeCooldownTicks).toBe(SPORE_COOLDOWN_TICKS);

    // Immediate second spore is blocked by cooldown.
    expect(useItem(state, 'decay', target2)).toBe(false);
    expect(state.sporesUsed).toBe(1);

    // After cooldown expires, another spore launches cleanly.
    stepMany(state, SPORE_COOLDOWN_TICKS);
    expect(state.sporeCooldownTicks).toBe(0);
    expect(useItem(state, 'decay', target2)).toBe(true);
    expect(state.sporesUsed).toBe(2);
    expect(state.stars).toBe(3);

    // Passing par[0] drops to 2 stars, passing par[1] drops to 1 star (never 0).
    for (let i = 0; i < 3; i++) {
      stepMany(state, SPORE_COOLDOWN_TICKS);
      const anyVoxel = level.voxels.find((v) => state.grid.has(v.x, v.y, v.z));
      if (!anyVoxel) break;
      expect(useItem(state, 'decay', anyVoxel)).toBe(true);
    }
    expect(state.sporesUsed).toBe(5);
    expect(state.stars).toBe(1);
    expect(starsForSpores(2, [2, 4])).toBe(3);
    expect(starsForSpores(3, [2, 4])).toBe(2);
    expect(starsForSpores(5, [2, 4])).toBe(1);
  });

  it('does not increment sporesUsed for normal decay throws outside spores-only mode', () => {
    const level = LEVELS[0]!;
    const state = createGame(level);
    const target = level.voxels[0]!;

    // Spores exist only in their special level: no gameplay path throws decay in a normal level.
    expect(useItem(state, 'decay', target)).toBe(false);
    expect(state.projectiles).toHaveLength(0);
    expect(state.sporesUsed).toBe(0);
  });
});

describe('rockets-only core mode', () => {
  it('starts with empty deck, rows, slots, and rocketCells and never refills cannons', () => {
    const { spec, level } = getSpecialLevel('rockets-only');
    const state = createGame(level, { mode: spec.mode, rocketPar: spec.rocketPar });
    expect(state.mode).toBe('rockets-only');
    expect(state.deck).toEqual([]);
    expect(state.rows[0].every((c) => c === null)).toBe(true);
    expect(state.rows[1].every((c) => c === null)).toBe(true);
    expect(state.slots.every((s) => s === null)).toBe(true);
    expect(state.rocketCells.size).toBe(0);
    expect(state.inventory).toEqual(emptyInventory());

    const events = stepMany(state, 120);
    expect(events.some((e) => e.type === 'refill')).toBe(false);
    expect(state.deck).toEqual([]);
    expect(state.rows[0].every((c) => c === null)).toBe(true);
  });

  it('allows infinite rockets without touching inventory, enforces anti-spam cooldown, and blocks other actions', () => {
    const { spec, level } = getSpecialLevel('rockets-only');
    const state = createGame(level, { mode: spec.mode, rocketPar: [2, 4] });
    const target = level.voxels[0]!;
    const target2 = level.voxels[level.voxels.length - 1]!;

    expect(state.inventory.rocket).toBe(0);
    expect(useItem(state, 'turbo')).toBe(false);
    expect(useItem(state, 'joker')).toBe(false);
    expect(tapFront(state, 0)).toBe(false);
    expect(discard(state, 0)).toBe(false);
    state.events.length = 0;

    // First rocket succeeds with 0 inventory.
    expect(useItem(state, 'rocket', target)).toBe(true);
    expect(state.inventory.rocket).toBe(0);
    expect(state.rocketsUsed).toBe(1);
    expect(state.stars).toBe(3);
    expect(state.rocketCooldownTicks).toBe(ROCKET_COOLDOWN_TICKS);

    // Immediate second rocket is blocked by anti-spam cooldown.
    expect(useItem(state, 'rocket', target2)).toBe(false);
    expect(state.rocketsUsed).toBe(1);

    // After cooldown expires, another rocket launches cleanly.
    stepMany(state, ROCKET_COOLDOWN_TICKS);
    expect(state.rocketCooldownTicks).toBe(0);
    expect(useItem(state, 'rocket', target2)).toBe(true);
    expect(state.inventory.rocket).toBe(0);
    expect(state.rocketsUsed).toBe(2);
    expect(state.stars).toBe(3);

    // Passing par[0] drops to 2 stars, passing par[1] drops to 1 star (never 0).
    for (let i = 0; i < 3; i++) {
      stepMany(state, ROCKET_COOLDOWN_TICKS);
      const anyVoxel = level.voxels.find((v) => state.grid.has(v.x, v.y, v.z));
      if (!anyVoxel) break;
      expect(useItem(state, 'rocket', anyVoxel)).toBe(true);
    }
    expect(state.rocketsUsed).toBe(5);
    expect(state.stars).toBe(1);
    expect(starsForRockets(2, [2, 4])).toBe(3);
    expect(starsForRockets(3, [2, 4])).toBe(2);
    expect(starsForRockets(5, [2, 4])).toBe(1);
  });

  it('botAct is a safe no-op and presetDeck is rejected in rockets-only mode', () => {
    const { spec, level } = getSpecialLevel('rockets-only');
    expect(() => createGame(level, { mode: 'rockets-only', presetDeck: [{ color: 0, shots: 5 }] })).toThrow(RangeError);
    const state = createGame(level, { mode: spec.mode, rocketPar: spec.rocketPar });
    const mem = newBotMemory();
    for (let i = 0; i < 60; i++) {
      botAct(state, { allowDiscard: true }, mem);
      step(state);
    }
    expect(state.slots.length).toBe(SLOT_COUNT);
    expect(state.slots.every((s) => s === null)).toBe(true);
    expect(state.projectiles).toEqual([]);
  });
});

describe('lasers-only core mode', () => {
  it('ships laser-cut (id 206) in world 6 (Weltraum), unlocks after L130, has its own icon, and bot wins within 3-star par', () => {
    const { spec, level } = getSpecialLevel('laser-cut');
    expect(spec.id).toBe(206);
    expect(spec.worldId).toBe(6);
    expect(spec.unlockAfterLevel).toBe(130);
    expect(spec.icon).toBe('laser');
    expect(specialIconSvg('laser')).not.toBe(specialIconSvg('rocket'));
    expect(specialIconSvg('laser')).not.toBe(specialIconSvg('net'));
    expect(getSpecialLevelBySlug('laser-cut')).toBe(spec);
    expect(getSpecialLevelById(206)).toBe(spec);
    expect(getSpecialLevelsForWorld(6)).toEqual([spec]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
    expect(JSON.parse(JSON.stringify(level))).toEqual(level);

    const state = createGame(level, { mode: spec.mode, laserPar: spec.laserPar });
    const mem = newBotMemory();
    let laserRemoved = 0;
    for (let t = 0; t < 20 * 60 * TICK_HZ && state.status === 'playing'; t++) {
      botAct(state, { allowDiscard: false }, mem);
      step(state);
      for (const e of state.events) {
        if (e.type === 'laser') laserRemoved += e.removed.length;
      }
      state.events.length = 0;
    }
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
    expect(laserRemoved).toBe(level.voxels.length);
    expect(state.inventory).toEqual(emptyInventory());
    expect(state.lasersUsed).toBeLessThanOrEqual(spec.laserPar![0]);
    expect(state.stars).toBe(3);
  });

  it('starts with empty deck, rows, slots, and rocketCells and rejects presetDeck or laser outside lasers-only', () => {
    const { spec, level } = getSpecialLevel('laser-cut');
    const state = createGame(level, { mode: spec.mode, laserPar: spec.laserPar });
    expect(state.mode).toBe('lasers-only');
    expect(state.deck).toEqual([]);
    expect(state.rows[0].every((c) => c === null)).toBe(true);
    expect(state.rows[1].every((c) => c === null)).toBe(true);
    expect(state.slots.every((s) => s === null)).toBe(true);
    expect(state.rocketCells.size).toBe(0);
    expect(state.allowEndspurt).toBe(false);
    expect(state.inventory).toEqual(emptyInventory());
    expect(() => createGame(level, { mode: 'lasers-only', presetDeck: [{ color: 0, shots: 5 }] })).toThrow(RangeError);

    // Laser is rejected outside lasers-only mode.
    const normal = createGame(LEVELS[0]!);
    expect(useItem(normal, 'laser', LEVELS[0]!.voxels[0]!)).toBe(false);
    expect(normal.lasersUsed).toBe(0);

    const events = stepMany(state, 120);
    expect(events.some((e) => e.type === 'refill')).toBe(false);
    expect(state.deck).toEqual([]);
  });

  it('allows infinite lasers, enforces cooldown, blocks other items, and scores par stars', () => {
    const { spec, level } = getSpecialLevel('laser-cut');
    const state = createGame(level, { mode: spec.mode, laserPar: [2, 4] });
    const target = level.voxels[0]!;

    expect(useItem(state, 'rocket', target)).toBe(false);
    expect(useItem(state, 'turbo')).toBe(false);
    expect(useItem(state, 'joker')).toBe(false);
    expect(useItem(state, 'net', target)).toBe(false);
    expect(useItem(state, 'decay', target)).toBe(false);
    expect(tapFront(state, 0)).toBe(false);
    expect(discard(state, 0)).toBe(false);
    state.events.length = 0;

    expect(useItem(state, 'laser', target)).toBe(true);
    expect(state.inventory).toEqual(emptyInventory());
    expect(state.lasersUsed).toBe(1);
    expect(state.stars).toBe(3);
    expect(state.laserCooldownTicks).toBe(LASER_COOLDOWN_TICKS);

    const nextVoxel = level.voxels.find((v) => state.grid.has(v.x, v.y, v.z))!;
    expect(useItem(state, 'laser', nextVoxel)).toBe(false);
    expect(state.lasersUsed).toBe(1);

    stepMany(state, LASER_COOLDOWN_TICKS);
    expect(state.laserCooldownTicks).toBe(0);
    expect(useItem(state, 'laser', nextVoxel)).toBe(true);
    expect(state.lasersUsed).toBe(2);
    expect(state.stars).toBe(3);

    for (let i = 0; i < 3; i++) {
      stepMany(state, LASER_COOLDOWN_TICKS);
      const anyVoxel = level.voxels.find((v) => state.grid.has(v.x, v.y, v.z));
      if (!anyVoxel) break;
      expect(useItem(state, 'laser', anyVoxel)).toBe(true);
    }
    expect(state.lasersUsed).toBe(5);
    expect(state.stars).toBe(1);
    expect(starsForLasers(2, [2, 4])).toBe(3);
    expect(starsForLasers(3, [2, 4])).toBe(2);
    expect(starsForLasers(5, [2, 4])).toBe(1);
  });

  it('cuts exact view-line cylinder within LASER_RADIUS in grid-index order, varies with angle, and is deterministic', () => {
    const { spec, level } = getSpecialLevel('laser-cut');
    const a = createGame(level, { mode: spec.mode, laserPar: spec.laserPar });
    const b = createGame(level, { mode: spec.mode, laserPar: spec.laserPar });
    const eyeA = cameraInGrid(a.level.size, a.angle, a.tilt);
    const target = pickBestLaserTarget(a.grid, eyeA)!;
    const expected = laserHitCells(a.grid, eyeA, target, LASER_RADIUS);
    expect(expected.length).toBeGreaterThan(10);

    // Every hit is within LASER_RADIUS of the camera->target line and in ascending grid-index order.
    const tx = target.x + 0.5;
    const ty = target.y + 0.5;
    const tz = target.z + 0.5;
    const len = Math.hypot(tx - eyeA.x, ty - eyeA.y, tz - eyeA.z);
    const ux = (tx - eyeA.x) / len;
    const uy = (ty - eyeA.y) / len;
    const uz = (tz - eyeA.z) / len;
    let prevIdx = -1;
    for (const v of expected) {
      const idx = a.grid.index(v.x, v.y, v.z);
      expect(idx).toBeGreaterThan(prevIdx);
      prevIdx = idx;
      const wx = v.x + 0.5 - eyeA.x;
      const wy = v.y + 0.5 - eyeA.y;
      const wz = v.z + 0.5 - eyeA.z;
      const proj = wx * ux + wy * uy + wz * uz;
      const d2 = (wx - proj * ux) ** 2 + (wy - proj * uy) ** 2 + (wz - proj * uz) ** 2;
      expect(d2).toBeLessThanOrEqual(LASER_RADIUS * LASER_RADIUS + 1e-9);
    }

    // Determinism across two fresh states.
    expect(useItem(a, 'laser', target)).toBe(true);
    expect(useItem(b, 'laser', target)).toBe(true);
    const evA = a.events.find((e) => e.type === 'laser');
    const evB = b.events.find((e) => e.type === 'laser');
    expect(evA).toEqual(evB);
    expect(evA?.type === 'laser' ? evA.removed : []).toEqual(expected);

    // Rotating the shape changes the view-line ray and the cubes it cuts.
    const rotated = createGame(level, { mode: spec.mode, laserPar: spec.laserPar });
    dragShape(rotated, Math.PI / 2);
    const eyeRot = cameraInGrid(rotated.level.size, rotated.angle, rotated.tilt);
    const rotHits = laserHitCells(rotated.grid, eyeRot, target, LASER_RADIUS);
    expect(rotHits.map((v) => rotated.grid.index(v.x, v.y, v.z))).not.toEqual(expected.map((v) => a.grid.index(v.x, v.y, v.z)));
  });

  it('random visible laser shots reach 3-star par in at most 10% of 100 seeds at 20, 60 and 150 ticks wait', () => {
    const { spec, level } = getSpecialLevel('laser-cut');
    // 15 ticks is the laser cooldown, the fastest a player can fire.
    for (const waitTicks of [LASER_COOLDOWN_TICKS, 20, 60, 150]) {
      let threeStars = 0;
      for (let seed = 1; seed <= 100; seed++) {
        const rng = new Rng(seed);
        const state = createGame(level, { mode: spec.mode, laserPar: spec.laserPar });
        while (state.status === 'playing' && state.lasersUsed < 200) {
          const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
          const visible: { x: number; y: number; z: number }[] = [];
          state.grid.forEachSurfaceCell(null, (_i, x, y, z) => {
            if (isVisible(state.grid, x, y, z, eye)) visible.push({ x, y, z });
          });
          if (visible.length > 0) {
            const pick = visible[Math.floor(rng.next() * visible.length)]!;
            useItem(state, 'laser', pick);
          }
          stepMany(state, waitTicks);
        }
        expect(state.status).toBe('won');
        if (state.stars === 3) threeStars++;
      }
      expect(threeStars, `wait=${waitTicks} ticks: ${threeStars}/100 reached 3★`).toBeLessThanOrEqual(10);
    }
  });
});

describe('special level unlocking', () => {
  it('unlocks after Level 80 is cleared or when unlock-all is active', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null };
    expect(isSpecialUnlocked({ stars: {} }, 80, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 76: 3, 77: 3, 78: 3, 79: 3 } }, 80, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 80: 1 } }, 80, storage)).toBe(true);
    expect(isSpecialUnlocked({ stars: { 54: 3 } }, 55, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 55: 1 } }, 55, storage)).toBe(true);
    expect(isSpecialUnlocked({ stars: { 29: 3 } }, 30, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 30: 1 } }, 30, storage)).toBe(true);
    expect(isSpecialUnlocked({ stars: { 4: 3 } }, 5, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 5: 1 } }, 5, storage)).toBe(true);
    mem.set(UNLOCK_ALL_KEY, '1');
    expect(isSpecialUnlocked({ stars: {} }, 80, storage)).toBe(true);
    expect(isSpecialUnlocked({ stars: {} }, 55, storage)).toBe(true);
    expect(isSpecialUnlocked({ stars: {} }, 30, storage)).toBe(true);
    expect(isSpecialUnlocked({ stars: {} }, 5, storage)).toBe(true);
  });
});
