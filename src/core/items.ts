/** Extra weapons the player holds outside the lanes (item bar). Pure data, no Three.js/DOM. */
export type ItemId = 'rocket';

export interface ItemDef {
  id: ItemId;
  /** Player-facing name (German UI). */
  name: string;
  /** Shop price in gold coins (shop follows in a later version). */
  price: number;
  /** Player-facing effect description. */
  effect: string;
}

/** Item bar order, top to bottom. */
export const ITEM_IDS: readonly ItemId[] = ['rocket'];

export const ITEMS: Readonly<Record<ItemId, ItemDef>> = {
  rocket: { id: 'rocket', name: 'Rakete', price: 60, effect: 'Sprengt alle Würfel im Radius 2 um den gewählten Würfel.' },
};

/** Count per item. */
export type Inventory = Record<ItemId, number>;

export function emptyInventory(): Inventory {
  return { rocket: 0 };
}

