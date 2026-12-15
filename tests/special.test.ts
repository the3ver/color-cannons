import { describe, expect, it } from 'vitest';
import { botAct, newBotMemory } from '../src/core/bot';
import {
  createGame,
  discard,
  EXPLOSION_RADIUS,
  ROCKET_COOLDOWN_TICKS,
  ROCKET_TICKS,
  SLOT_COUNT,
  starsForRockets,
  step,
  tapFront,
  useItem,
  type GameEvent,
  type GameState,
} from '../src/core/game';
import { validateLevelFormat } from '../src/core/level';
import { emptyInventory } from '../src/core/items';
import { LEVELS } from '../src/levels';
import { checkLevel } from '../src/levels/check';
import {
  getSpecialLevel,
  getSpecialLevelById,
  getSpecialLevelBySlug,
  getSpecialLevelsForWorld,
  SPECIAL_LEVEL_SPECS,
} from '../src/levels/special';
import { themeWorldId, WORLDS } from '../src/levels/worlds';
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
  it('ships rockets-only (id 201) in world 4 outside regular LEVELS (1..100) and passes checkLevel', () => {
    expect(SPECIAL_LEVEL_SPECS.length).toBeGreaterThanOrEqual(1);
    const { spec, level } = getSpecialLevel('rockets-only');
    expect(spec.id).toBe(201);
    expect(spec.worldId).toBe(4);
    expect(spec.unlockAfterLevel).toBe(80);
    expect(getSpecialLevelBySlug('rockets-only')).toBe(spec);
    expect(getSpecialLevelById(201)).toBe(spec);
    expect(getSpecialLevelsForWorld(4)).toEqual([spec]);
    expect(getSpecialLevelsForWorld(1)).toEqual([]);
    expect(LEVELS.some((l) => l.id === spec.id)).toBe(false);

    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
    expect(JSON.parse(JSON.stringify(level))).toEqual(level);
  });

  it('assigns every special spec a valid worldId (1..4), at most one per world, and wires themeWorldId', () => {
    const validWorldIds = new Set(WORLDS.map((w) => w.id));
    const seenWorlds = new Set<number>();
    for (const spec of SPECIAL_LEVEL_SPECS) {
      expect(validWorldIds.has(spec.worldId)).toBe(true);
      expect(seenWorlds.has(spec.worldId)).toBe(false);
      seenWorlds.add(spec.worldId);
      expect(themeWorldId(spec.id)).toBe(spec.worldId);
      expect(getSpecialLevelsForWorld(spec.worldId)).toEqual([spec]);
    }
    for (const world of WORLDS) {
      expect(getSpecialLevelsForWorld(world.id).length).toBeLessThanOrEqual(1);
    }
  });

  it('rockets-only level is winnable with 3 stars via greedy rocket aiming', () => {
    const { spec, level } = getSpecialLevel('rockets-only');
    const state = createGame(level, { mode: spec.mode, rocketPar: spec.rocketPar });
    const rockets = greedyRocketClear(state);
    expect(state.status).toBe('won');
    expect(state.grid.count).toBe(0);
    expect(rockets).toBeLessThanOrEqual(spec.rocketPar[0]);
    expect(state.stars).toBe(3);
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

describe('special level unlocking', () => {
  it('unlocks after Level 80 is cleared or when unlock-all is active', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null };
    expect(isSpecialUnlocked({ stars: {} }, 80, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 76: 3, 77: 3, 78: 3, 79: 3 } }, 80, storage)).toBe(false);
    expect(isSpecialUnlocked({ stars: { 80: 1 } }, 80, storage)).toBe(true);
    mem.set(UNLOCK_ALL_KEY, '1');
    expect(isSpecialUnlocked({ stars: {} }, 80, storage)).toBe(true);
  });
});
