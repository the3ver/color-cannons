/** Mechanic ids whose intro card the player has seen. Format v1 in localStorage under SEEN_KEY. */
export const SEEN_KEY = 'color-cannons.seen.v1';

/** Stored in the list means "everything seen" (proof/test shortcut, never written by the game). */
export const SEEN_ALL = '*';

/** Reads the seen ids; any broken value (no JSON, no array, non-strings) yields what is usable, at worst none. */
export function loadSeen(storage: Pick<Storage, 'getItem'>): Set<string> {
  try {
    const raw = storage.getItem(SEEN_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
  } catch (err) {
    console.warn('seen list unreadable, treating as empty', err);
    return new Set();
  }
}

/** Adds ids to the stored list and returns the new set. A full or blocked storage keeps the set for this session only. */
export function markSeen(storage: Pick<Storage, 'getItem' | 'setItem'>, ids: readonly string[]): Set<string> {
  const seen = loadSeen(storage);
  for (const id of ids) seen.add(id);
  try {
    storage.setItem(SEEN_KEY, JSON.stringify([...seen]));
  } catch (err) {
    console.warn('seen list not saved', err);
  }
  return seen;
}
