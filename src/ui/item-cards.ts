import { ITEMS, type ItemId } from '../core/items';
import { itemSvg } from './item-icons';
import type { MechanicDef } from './mechanics';
import { unlockWorldStart } from './shop-unlock';
import { WORLDS } from '../levels/worlds';

/** Seen-list id of the unlock card of an item (`color-cannons.seen.v1`). */
export const itemSeenId = (id: ItemId): string => `item:${id}`;

/** Card shown on the first shop visit after an item unlocked: symbol, name, effect and price, read from `ITEMS`. */
export function itemCard(id: ItemId): MechanicDef {
  const def = ITEMS[id];
  const world = WORLDS.find((w) => w.id === def.unlockWorld);
  return {
    id: itemSeenId(id),
    name: def.name,
    text: `${def.effect} Preis: ${def.price} Münzen${world ? ` (ab ${world.name}, Level ${unlockWorldStart(id)})` : ''}.`,
    icon: itemSvg(id),
    highlightable: false,
    appliesTo: () => false,
    cellsOf: () => [],
  };
}
