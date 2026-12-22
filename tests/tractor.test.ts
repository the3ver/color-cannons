import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { botAct, newBotMemory } from '../src/core/bot';
import { createGame, PLACE_TICKS, SLOT_COUNT, step, tapFront, tractorBeam, useItem, type GameState } from '../src/core/game';
import { ITEMS } from '../src/core/items';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { itemUnlocked, itemWorldExists } from '../src/ui/shop-unlock';

function stripes(colors: ColorId[] = [0, 1, 2], mechanics?: Level['mechanics']): Level {
  const voxels: Voxel[] = [];
  for (let x = 0; x < 6; x++) {
    for (let y = 0; y < 6; y++) {
      for (let z = 0; z < 6; z++) {
        voxels.push({ x, y, z, color: colors[x % colors.length]! });
      }
    }
  }
  return { format: 1, id: 1, name: 'tractor-test', size: { x: 6, y: 6, z: 6 }, voxels, seed: 17, kind: 'fun', mechanics };
}

function advance(state: GameState, ticks: number): void {
  for (let i = 0; i < ticks && state.status === 'playing'; i++) {
    state.events.length = 0;
    step(state);
  }
}

describe('Traktorstrahl (tractorBeam)', () => {
  it('returns an active slot cannon to the end of the deck with its remaining shots and keeps all stars', () => {
    const s = createGame(stripes());
    expect(tapFront(s, 0)).toBe(true);
    // Let the cannon land and fire a few shots so remaining shots < initial shots.
    advance(s, PLACE_TICKS + 40);
    const onSlot = s.slots[0]!;
    expect(onSlot).not.toBeNull();
    expect(onSlot.active).toBe(true);
    const expectedCannon = { kind: 'cannon' as const, id: onSlot.id, color: onSlot.color, shots: onSlot.shots };
    const deckBefore = s.deck.length;
    const starsBefore = s.stars;

    s.inventory.tractor = 1;
    s.events.length = 0;
    expect(tractorBeam(s, 0)).toBe(true);
    expect(s.slots[0]).toBeNull();
    expect(s.inventory.tractor).toBe(0);
    expect(s.stars).toBe(starsBefore);
    expect(s.deck.length).toBe(deckBefore + 1);
    expect(s.deck.at(-1)).toEqual(expectedCannon);
    expect(s.events).toContainEqual({ type: 'tractor', slot: 0, cannon: expectedCannon });
  });

  it('allows lifting a still-landing cannon and lets projectiles already in flight continue', () => {
    const s = createGame(stripes());
    expect(tapFront(s, 0)).toBe(true);
    // Still landing (active: false, landingTicks > 0).
    expect(s.slots[0]!.active).toBe(false);
    expect(s.slots[0]!.landingTicks).toBeGreaterThan(0);
    const id = s.slots[0]!.id;
    s.inventory.tractor = 2;
    expect(tractorBeam(s, 0)).toBe(true);
    expect(s.slots[0]).toBeNull();
    expect(s.deck.at(-1)!.id).toBe(id);

    // Place another cannon, wait until it fires a projectile, then lift it mid-flight.
    expect(tapFront(s, 1)).toBe(true);
    let shot = s.projectiles.find((p) => p.kind === 'shot');
    for (let i = 0; i < PLACE_TICKS + 40 && !shot; i++) {
      step(s);
      s.events.length = 0;
      shot = s.projectiles.find((p) => p.kind === 'shot');
    }
    expect(shot).toBeDefined();
    const cubesBefore = s.grid.count;
    expect(tractorBeam(s, 0)).toBe(true);
    expect(s.slots[0]).toBeNull();
    expect(s.projectiles.some((p) => p.id === shot!.id)).toBe(true);

    // Advance until the in-flight projectile lands and destroys its target cube.
    advance(s, 40);
    expect(s.projectiles.some((p) => p.id === shot!.id)).toBe(false);
    expect(s.grid.count).toBeLessThan(cubesBefore);
  });

  it('fills an empty waiting row cell via fillRows(state, true) and skips locked columns', () => {
    const s = createGame(stripes([0, 1, 2], { lockedColumn: { column: 3, keyColor: 2 } }));
    expect(tapFront(s, 0)).toBe(true);
    const cannonId = s.slots[0]!.id;
    // Empty the deck and leave row 1 col 0 and locked col 3 empty.
    s.deck.length = 0;
    s.rows[1][0] = null;
    s.rows[1][3] = null;
    s.inventory.tractor = 1;

    expect(tractorBeam(s, 0)).toBe(true);
    expect(s.slots[0]).toBeNull();
    // Returned cannon moved into the open cell (row 1, col 0); locked column 3 stayed untouched.
    expect((s.rows[1][0] as { id: number } | null)?.id).toBe(cannonId);
    expect(s.rows[1][3]).toBeNull();
    expect(s.deck.length).toBe(0);
  });

  it('is blocked without stock, on empty/invalid slot, for Joker, after win, outside normal mode, or via useItem', () => {
    const s = createGame(stripes());
    expect(tapFront(s, 0)).toBe(true);

    // No stock
    s.events.length = 0;
    expect(tractorBeam(s, 0)).toBe(false);
    expect(s.events.at(-1)).toEqual({ type: 'blocked' });

    // Empty slot & invalid slot index
    s.inventory.tractor = 3;
    s.events.length = 0;
    expect(tractorBeam(s, 1)).toBe(false);
    expect(tractorBeam(s, -1)).toBe(false);
    expect(tractorBeam(s, SLOT_COUNT)).toBe(false);
    expect(s.events.filter((e) => e.type === 'blocked')).toHaveLength(3);

    // Joker cannon on slot
    s.inventory.joker = 1;
    expect(useItem(s, 'joker')).toBe(true);
    expect(s.slots[1]!.color).toBeNull();
    s.events.length = 0;
    expect(tractorBeam(s, 1)).toBe(false);
    expect(s.slots[1]).not.toBeNull();
    expect(s.events.at(-1)).toEqual({ type: 'blocked' });

    // Direct useItem('tractor') always blocked
    s.events.length = 0;
    expect(useItem(s, 'tractor')).toBe(false);
    expect(s.events.at(-1)).toEqual({ type: 'blocked' });

    // After win
    s.status = 'won';
    s.events.length = 0;
    expect(tractorBeam(s, 0)).toBe(false);
    expect(s.events.at(-1)).toEqual({ type: 'blocked' });
    expect(s.inventory.tractor).toBe(3);

    // Non-normal modes: bonus, rockets-only, spores-only, nets-only
    for (const mode of ['bonus', 'rockets-only', 'spores-only', 'nets-only'] as const) {
      const m = createGame(stripes(), { mode });
      if (mode === 'bonus') expect(tapFront(m, 0)).toBe(true);
      m.inventory.tractor = 1;
      m.events.length = 0;
      expect(tractorBeam(m, 0)).toBe(false);
      expect(m.inventory.tractor).toBe(1);
      expect(m.events.at(-1)).toEqual({ type: 'blocked' });
    }
  });

  it('is never used by the autoplay bot', () => {
    const s = createGame(stripes());
    s.inventory.tractor = 5;
    const mem = newBotMemory();
    for (let t = 0; t < 600 && s.status === 'playing'; t++) {
      botAct(s, { allowDiscard: false }, mem);
      step(s);
    }
    expect(s.inventory.tractor).toBe(5);
  });

  it('has price 300, targeting slot, unlockWorld 6, and stays hidden until world 6 exists', () => {
    expect(BALANCE.items.prices.tractor).toBe(300);
    expect(ITEMS.tractor.targeting).toBe('slot');
    expect(ITEMS.tractor.unlockWorld).toBe(6);
    if (!itemWorldExists('tractor')) {
      expect(itemUnlocked('tractor', () => true)).toBe(false);
    }
  });
});
