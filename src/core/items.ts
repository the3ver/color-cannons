import { BALANCE } from './balance';

/** Extra weapons the player holds outside the lanes (item bar). Pure data, no Three.js/DOM. */
export type ItemId = 'rocket' | 'turbo' | 'joker' | 'decay';

/** How an item is activated from the item bar: dragged onto a cube, or tapped for immediate effect. */
export type ItemTargeting = 'cube' | 'instant';

export interface ItemDef {
  id: ItemId;
  /** Player-facing name (German UI). */
  name: string;
  /** Shop price in gold coins. */
  price: number;
  /** Player-facing effect description. */
  effect: string;
  /** Activation mode in the item bar. */
  targeting: ItemTargeting;
}

/** Item bar and shop order. */
export const ITEM_IDS: readonly ItemId[] = ['rocket', 'turbo', 'joker', 'decay'];

export const ITEMS: Readonly<Record<ItemId, ItemDef>> = {
  rocket: {
    id: 'rocket',
    name: 'Rakete',
    price: BALANCE.items.prices.rocket,
    effect: `Sprengt alle Würfel im Radius ${BALANCE.items.rocket.explosionRadius} um den gewählten Würfel.`,
    targeting: 'cube',
  },
  turbo: {
    id: 'turbo',
    name: 'Turbo',
    price: BALANCE.items.prices.turbo,
    effect: `Doppelte Feuerrate für ${BALANCE.items.turbo.durationSeconds} Sekunden.`,
    targeting: 'instant',
  },
  joker: {
    id: 'joker',
    name: 'Joker-Kanone',
    price: BALANCE.items.prices.joker,
    effect: `Kanone mit ${BALANCE.items.joker.shots} Schuss, trifft jede Farbe.`,
    targeting: 'instant',
  },
  decay: {
    id: 'decay',
    name: 'Verfall',
    price: BALANCE.items.prices.decay,
    effect: 'Würfel zerfällt und steckt Nachbarn an.',
    targeting: 'cube',
  },
};

/** Lowest shop price across all items in `ITEMS`. */
export const MIN_ITEM_PRICE: number = Math.min(...ITEM_IDS.map((id) => ITEMS[id].price));

/** Whether the player can afford at least one item in the shop. */
export function canAffordAnyItem(coins: number): boolean {
  return coins >= MIN_ITEM_PRICE;
}

/** Count per item. */
export type Inventory = Record<ItemId, number>;

export function emptyInventory(): Inventory {
  return Object.fromEntries(ITEM_IDS.map((id) => [id, 0])) as Inventory;
}


/**
 * Parses `rocket:3,foo:1` into an inventory; unknown ids and counts that are not integers >= 0
 * are skipped. Proof helper (`?items=`).
 */
export function parseInventory(text: string): Inventory {
  const inv = emptyInventory();
  for (const part of text.split(',')) {
    const [id, n] = part.split(':');
    const count = Number(n);
    if (id && (ITEM_IDS as readonly string[]).includes(id) && Number.isInteger(count) && count >= 0) {
      inv[id as ItemId] = count;
    }
  }
  return inv;
}
