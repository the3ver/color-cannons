import { ITEM_IDS, ITEMS, type ItemId } from '../core/items';
import { WORLDS } from '../levels/worlds';

/** First level id of the world that unlocks `item` (from `WORLDS`, never a fixed level number). */
export function unlockWorldStart(item: ItemId): number {
  const world = WORLDS.find((w) => w.id === ITEMS[item].unlockWorld);
  if (!world) throw new RangeError(`item ${item} unlocks with unknown world ${ITEMS[item].unlockWorld}`);
  return world.start;
}

/** Whether the item's unlock world exists in `WORLDS` (an item may ship before its world's levels). */
export function itemWorldExists(item: ItemId): boolean {
  return WORLDS.some((w) => w.id === ITEMS[item].unlockWorld);
}

/**
 * An item is sold once the first level of its world is open (also while replaying older levels).
 * Items whose world is not in `WORLDS` yet stay locked.
 */
export function itemUnlocked(item: ItemId, isLevelOpen: (levelId: number) => boolean): boolean {
  return itemWorldExists(item) && isLevelOpen(unlockWorldStart(item));
}

/** Shop order (by price) of the items the player has unlocked. */
export function unlockedItemIds(isLevelOpen: (levelId: number) => boolean): ItemId[] {
  return ITEM_IDS.filter((id) => itemUnlocked(id, isLevelOpen));
}
