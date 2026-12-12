import { LEVEL_COUNT } from '../core/types';

/** Saved stars per level. Format v1 in localStorage under PROGRESS_KEY. */
export const PROGRESS_KEY = 'color-cannons.progress.v1';
export const UNLOCK_ALL_KEY = 'color-cannons.unlock-all.v1';

export interface Progress {
  /** Best stars (0..3) per cleared level id. Missing id = not cleared. */
  stars: Record<number, number>;
}

export function loadProgress(storage: Pick<Storage, 'getItem'>): Progress {
  try {
    const raw = storage.getItem(PROGRESS_KEY);
    if (!raw) return { stars: {} };
    const parsed = JSON.parse(raw) as Partial<Progress>;
    const stars: Record<number, number> = {};
    for (const [id, n] of Object.entries(parsed.stars ?? {})) {
      if (Number.isInteger(Number(id)) && Number.isInteger(n) && n >= 0 && n <= 3) stars[Number(id)] = n;
    }
    return { stars };
  } catch (err) {
    console.warn('progress unreadable, starting fresh', err);
    return { stars: {} };
  }
}

/** Records a win; keeps the best result. Returns the new progress. */
export function recordWin(storage: Pick<Storage, 'getItem' | 'setItem'>, levelId: number, stars: number): Progress {
  const p = loadProgress(storage);
  p.stars[levelId] = Math.max(p.stars[levelId] ?? 0, stars);
  try {
    storage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch (err) {
    // Full or blocked storage must not break the win screen; progress stays for this session only.
    console.warn('progress not saved', err);
  }
  return p;
}

export function hasUnlockAll(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(UNLOCK_ALL_KEY) === '1';
  } catch (err) {
    console.warn('storage read failed', err);
    return false;
  }
}

export function setUnlockAll(storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(UNLOCK_ALL_KEY, '1');
  } catch (err) {
    console.warn('storage write failed', err);
  }
}

/** Level 1 is always open; level n opens once level n-1 is cleared. */
export function isUnlocked(p: Progress, levelId: number, storage?: Pick<Storage, 'getItem'>): boolean {
  return levelId === 1 || p.stars[levelId - 1] !== undefined || (storage !== undefined && hasUnlockAll(storage));
}

/** Special level opens once `unlockAfterLevel` is cleared, or when unlock-all is active. */
export function isSpecialUnlocked(
  p: Progress,
  unlockAfterLevel: number,
  storage?: Pick<Storage, 'getItem'>,
): boolean {
  return (
    unlockAfterLevel <= 0 ||
    p.stars[unlockAfterLevel] !== undefined ||
    (storage !== undefined && hasUnlockAll(storage))
  );
}

/** Highest unlocked regular level id (1..LEVEL_COUNT). */
export function maxUnlockedLevel(p: Progress, unlockAll = false, storage?: Pick<Storage, 'getItem'>): number {
  if (unlockAll || (storage !== undefined && hasUnlockAll(storage))) return LEVEL_COUNT;
  let max = 1;
  for (let id = 2; id <= LEVEL_COUNT; id++) {
    if (p.stars[id - 1] !== undefined) max = id;
  }
  return max;
}
