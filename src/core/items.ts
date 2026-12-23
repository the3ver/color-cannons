import { BALANCE } from './balance';

/** Extra weapons the player holds outside the lanes (item bar). Pure data, no Three.js/DOM. */
export type ItemId =
  'rocket' | 'turbo' | 'joker' | 'recolor' | 'tractor' | 'net' | 'quake' | 'decay' | 'wind' | 'icicle' | 'wave' | 'laser';

/** How an item is activated from the item bar: dragged onto a cube, or tapped for immediate effect/choice. */
export type ItemTargeting = 'cube' | 'instant' | 'cannon' | 'color' | 'slot';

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
  /** World (see `WORLDS`) whose first level must be open before the shop offers the item. */
  unlockWorld: number;
}

/** Item bar and shop order. */
export const ITEM_IDS: readonly ItemId[] = (Object.keys(BALANCE.items.prices) as ItemId[]).sort(
  (a, b) => BALANCE.items.prices[a] - BALANCE.items.prices[b],
);

const ICICLE_WIDTH = 2 * BALANCE.items.icicle.reach + 1;

export const ITEMS: Readonly<Record<ItemId, ItemDef>> = {
  rocket: {
    id: 'rocket',
    name: 'Rakete',
    price: BALANCE.items.prices.rocket,
    effect: `Sprengt alle Würfel im Radius ${BALANCE.items.rocket.explosionRadius} um den gewählten Würfel.`,
    targeting: 'cube',
    unlockWorld: BALANCE.items.unlockWorld.rocket,
  },
  turbo: {
    id: 'turbo',
    name: 'Turbo',
    price: BALANCE.items.prices.turbo,
    effect: `Doppelte Feuerrate für ${BALANCE.items.turbo.durationSeconds} Sekunden.`,
    targeting: 'instant',
    unlockWorld: BALANCE.items.unlockWorld.turbo,
  },
  joker: {
    id: 'joker',
    name: 'Joker-Kanone',
    price: BALANCE.items.prices.joker,
    effect: `Kanone mit ${BALANCE.items.joker.shots} Schuss, trifft jede Farbe.`,
    targeting: 'instant',
    unlockWorld: BALANCE.items.unlockWorld.joker,
  },
  recolor: {
    id: 'recolor',
    name: 'Umfärber',
    price: BALANCE.items.prices.recolor,
    effect: 'Tippe eine wartende Kanone an und wähle eine neue Farbe. Die Schüsse bleiben.',
    targeting: 'cannon',
    unlockWorld: BALANCE.items.unlockWorld.recolor,
  },
  tractor: {
    id: 'tractor',
    name: 'Traktorstrahl',
    price: BALANCE.items.prices.tractor,
    effect: 'Holt eine Kanone von ihrem Platz zurück ans Ende des Decks. Restschüsse bleiben, kein Stern weg.',
    targeting: 'slot',
    unlockWorld: BALANCE.items.unlockWorld.tractor,
  },
  net: {
    id: 'net',
    name: 'Fischernetz',
    price: BALANCE.items.prices.net,
    effect: `Fängt bis zu ${BALANCE.items.net.maxCubes} zusammenhängende Würfel in der Farbe des gewählten Würfels.`,
    targeting: 'cube',
    unlockWorld: BALANCE.items.unlockWorld.net,
  },
  quake: {
    id: 'quake',
    name: 'Farb-Beben',
    price: BALANCE.items.prices.quake,
    effect: 'Wähle eine Farbe: Alle Würfel dieser Farbe zerspringen von außen nach innen.',
    targeting: 'color',
    unlockWorld: BALANCE.items.unlockWorld.quake,
  },
  decay: {
    id: 'decay',
    name: 'Blüten-Sporen',
    price: BALANCE.items.prices.decay,
    effect: 'Steckt den gewählten Würfel an. Die Sporen springen auf Nachbarn jeder Farbe über, befallene Würfel zerfallen.',
    targeting: 'cube',
    unlockWorld: BALANCE.items.unlockWorld.decay,
  },
  wind: {
    id: 'wind',
    name: 'Wüstenwind',
    price: BALANCE.items.prices.wind,
    effect: 'Weht alle wartenden Kanonen zurück ins Deck, neue rücken nach. Kein Schuss geht verloren.',
    targeting: 'instant',
    unlockWorld: BALANCE.items.unlockWorld.wind,
  },
  icicle: {
    id: 'icicle',
    name: 'Eiszapfen',
    price: BALANCE.items.prices.icicle,
    effect: `Durchschlägt die Form von oben bis unten: ${ICICLE_WIDTH}x${ICICLE_WIDTH} Würfel breit, jede Farbe.`,
    targeting: 'cube',
    unlockWorld: BALANCE.items.unlockWorld.icicle,
  },
  wave: {
    id: 'wave',
    name: 'Flutwelle',
    price: BALANCE.items.prices.wave,
    effect: `Spült die untersten ${BALANCE.items.wave.layers} Würfel-Ebenen weg, jede Farbe.`,
    targeting: 'instant',
    unlockWorld: BALANCE.items.unlockWorld.wave,
  },
  laser: {
    id: 'laser',
    name: 'Laser-Schnitt',
    price: BALANCE.items.prices.laser,
    effect: 'Schneidet entlang deiner Blickrichtung durch die ganze Form. Dreh sie vorher günstig.',
    targeting: 'cube',
    unlockWorld: BALANCE.items.unlockWorld.laser,
  },
};

/** Lowest price among `ids` (default: all items), Infinity for an empty list. */
export function minItemPrice(ids: readonly ItemId[] = ITEM_IDS): number {
  return Math.min(Infinity, ...ids.map((id) => ITEMS[id].price));
}

/** Whether the player can afford at least one of `ids` (the unlocked items) in the shop. */
export function canAffordAnyItem(coins: number, ids: readonly ItemId[] = ITEM_IDS): boolean {
  return coins >= minItemPrice(ids);
}

/** Count per item. */
export type Inventory = Record<ItemId, number>;

export function emptyInventory(): Inventory {
  return Object.fromEntries(ITEM_IDS.map((id) => [id, 0])) as Inventory;
}

/** Formats an inventory map as `id:count,...` in `ITEM_IDS` order (matches `data-items` and `?items=`). */
export function itemsText(counts: Partial<Record<ItemId, number>> = {}): string {
  return ITEM_IDS.map((id) => `${id}:${counts[id] ?? 0}`).join(',');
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

/** Lowest price across all items in `ITEMS`. */
export const MIN_ITEM_PRICE: number = minItemPrice();
