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
  /** World (see `WORLDS`) the item belongs to: sold, shown and usable only in its levels. */
  world: number;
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
    world: BALANCE.items.world.rocket,
  },
  turbo: {
    id: 'turbo',
    name: 'Turbo',
    price: BALANCE.items.prices.turbo,
    effect: `Doppelte Feuerrate für ${BALANCE.items.turbo.durationSeconds} Sekunden.`,
    targeting: 'instant',
    world: BALANCE.items.world.turbo,
  },
  joker: {
    id: 'joker',
    name: 'Joker-Kanone',
    price: BALANCE.items.prices.joker,
    effect: `Kanone mit ${BALANCE.items.joker.shots} Schuss, trifft jede Farbe.`,
    targeting: 'instant',
    world: BALANCE.items.world.joker,
  },
  recolor: {
    id: 'recolor',
    name: 'Umfärber',
    price: BALANCE.items.prices.recolor,
    effect: 'Tippe eine wartende Kanone an und wähle eine neue Farbe. Die Schüsse bleiben.',
    targeting: 'cannon',
    world: BALANCE.items.world.recolor,
  },
  tractor: {
    id: 'tractor',
    name: 'Traktorstrahl',
    price: BALANCE.items.prices.tractor,
    effect: 'Holt eine Kanone von ihrem Platz zurück ans Ende des Decks. Restschüsse bleiben, kein Stern weg.',
    targeting: 'slot',
    world: BALANCE.items.world.tractor,
  },
  net: {
    id: 'net',
    name: 'Fischernetz',
    price: BALANCE.items.prices.net,
    effect: `Fängt bis zu ${BALANCE.items.net.maxCubes} zusammenhängende Würfel in der Farbe des gewählten Würfels.`,
    targeting: 'cube',
    world: BALANCE.items.world.net,
  },
  quake: {
    id: 'quake',
    name: 'Frost-Bruch',
    price: BALANCE.items.prices.quake,
    effect: 'Wähle eine Farbe: Alle Würfel dieser Farbe gefrieren und zerspringen von außen nach innen.',
    targeting: 'color',
    world: BALANCE.items.world.quake,
  },
  decay: {
    id: 'decay',
    name: 'Blüten-Sporen',
    price: BALANCE.items.prices.decay,
    effect: 'Steckt den gewählten Würfel an. Die Sporen springen auf Nachbarn jeder Farbe über, befallene Würfel zerfallen.',
    targeting: 'cube',
    world: BALANCE.items.world.decay,
  },
  wind: {
    id: 'wind',
    name: 'Wüstenwind',
    price: BALANCE.items.prices.wind,
    effect: 'Weht alle wartenden Kanonen zurück ins Deck, neue rücken nach. Kein Schuss geht verloren.',
    targeting: 'instant',
    world: BALANCE.items.world.wind,
  },
  icicle: {
    id: 'icicle',
    name: 'Eiszapfen',
    price: BALANCE.items.prices.icicle,
    effect: `Durchschlägt die Form von oben bis unten: ${ICICLE_WIDTH}x${ICICLE_WIDTH} Würfel breit, jede Farbe.`,
    targeting: 'cube',
    world: BALANCE.items.world.icicle,
  },
  wave: {
    id: 'wave',
    name: 'Flutwelle',
    price: BALANCE.items.prices.wave,
    effect: `Spült die untersten ${BALANCE.items.wave.layers} Würfel-Ebenen weg, jede Farbe.`,
    targeting: 'instant',
    world: BALANCE.items.world.wave,
  },
  laser: {
    id: 'laser',
    name: 'Laser-Schnitt',
    price: BALANCE.items.prices.laser,
    effect: 'Schneidet entlang deiner Blickrichtung durch die ganze Form. Dreh sie vorher günstig.',
    targeting: 'cube',
    world: BALANCE.items.world.laser,
  },
};

/** The items of a world, cheapest first. */
export function itemsOfWorld(worldId: number): ItemId[] {
  return ITEM_IDS.filter((id) => ITEMS[id].world === worldId);
}

/** Lowest price among `ids` (default: all items), Infinity for an empty list. */
export function minItemPrice(ids: readonly ItemId[] = ITEM_IDS): number {
  return Math.min(Infinity, ...ids.map((id) => ITEMS[id].price));
}

/** Whether the player can afford at least one of `ids` in the shop. */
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
