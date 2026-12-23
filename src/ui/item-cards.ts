import { ITEMS, type ItemId } from '../core/items';
import { itemSvg } from './item-icons';
import type { MechanicDef } from './mechanics';
import { WORLDS } from '../levels/worlds';

/** Seen-list id of the unlock card of an item (`color-cannons.seen.v1`). */
export const itemSeenId = (id: ItemId): string => `item:${id}`;

/** Card shown on the first shop visit in the item's world: symbol, name, effect and price, read from `ITEMS`. */
export function itemCard(id: ItemId): MechanicDef {
  const def = ITEMS[id];
  const world = WORLDS.find((w) => w.id === def.world);
  return {
    id: itemSeenId(id),
    name: def.name,
    text: `${def.effect} Preis: ${def.price} Münzen${world ? `, nur in der Welt ${world.name}` : ''}.`,
    icon: itemSvg(id),
    highlightable: false,
    appliesTo: () => false,
    cellsOf: () => [],
  };
}
