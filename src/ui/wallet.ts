import { emptyInventory, ITEM_IDS, ITEMS, type Inventory, type ItemId } from '../core/items';

/** Saved player wallet (coins and item counts). Format v1 in localStorage under WALLET_KEY. */
export const WALLET_KEY = 'color-cannons.wallet.v1';

/** Items that left the shop; old saves may still carry their counts, which are dropped on load (and so vanish at the next write). */
const RETIRED_ITEMS: readonly string[] = ['decay'];

export interface Wallet {
  coins: number;
  items: Record<string, number>;
}

function emptyWallet(): Wallet {
  return { coins: 0, items: {} };
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

export function loadWallet(storage: Pick<Storage, 'getItem'>): Wallet {
  try {
    const raw = storage.getItem(WALLET_KEY);
    if (!raw) return emptyWallet();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyWallet();
    }
    const rec = parsed as Record<string, unknown>;
    const coins = isNonNegativeInt(rec.coins) ? rec.coins : 0;
    const items: Record<string, number> = {};
    if (rec.items && typeof rec.items === 'object' && !Array.isArray(rec.items)) {
      for (const [k, v] of Object.entries(rec.items as Record<string, unknown>)) {
        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && !RETIRED_ITEMS.includes(k) && isNonNegativeInt(v)) {
          items[k] = v;
        }
      }
    }
    return { coins, items };
  } catch (err) {
    console.warn('wallet unreadable, starting fresh', err);
    return emptyWallet();
  }
}

export function saveWallet(storage: Pick<Storage, 'setItem'>, wallet: Wallet): void {
  if (!isNonNegativeInt(wallet.coins)) {
    throw new RangeError(`wallet.coins must be a non-negative integer, got ${wallet.coins}`);
  }
  try {
    storage.setItem(WALLET_KEY, JSON.stringify({ coins: wallet.coins, items: wallet.items }));
  } catch (err) {
    // Full or blocked storage must not break gameplay; wallet stays in memory for this session.
    console.warn('wallet not saved', err);
  }
}

/** Credits `amount` coins to the stored wallet while preserving existing items. */
export function addCoins(storage: Pick<Storage, 'getItem' | 'setItem'>, amount: number): Wallet {
  if (!isNonNegativeInt(amount)) {
    throw new RangeError(`amount must be a non-negative integer, got ${amount}`);
  }
  const wallet = loadWallet(storage);
  if (amount === 0) return wallet;
  const updated: Wallet = { coins: wallet.coins + amount, items: wallet.items };
  saveWallet(storage, updated);
  return updated;
}

/** Extracts a full gameplay Inventory from a stored Wallet (missing or invalid entries default to 0). */
export function walletInventory(wallet: Wallet): Inventory {
  const inv = emptyInventory();
  for (const id of ITEM_IDS) {
    const n = wallet.items[id];
    if (isNonNegativeInt(n)) inv[id] = n;
  }
  return inv;
}

/**
 * Buys one unit of `item` for `ITEMS[item].price` coins.
 * Rejects without modifying storage if the wallet has fewer coins than the price.
 */
export function buyItem(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  item: ItemId,
): { ok: boolean; wallet: Wallet } {
  const wallet = loadWallet(storage);
  const price = ITEMS[item].price;
  if (wallet.coins < price) return { ok: false, wallet };
  const updated: Wallet = {
    coins: wallet.coins - price,
    items: { ...wallet.items, [item]: (wallet.items[item] ?? 0) + 1 },
  };
  saveWallet(storage, updated);
  return { ok: true, wallet: updated };
}

/** Adjusts the stored count of `item` by `delta` (clamped at 0), preserving coins and other items. */
export function changeItemCount(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  item: ItemId,
  delta: number,
): Wallet {
  if (!Number.isInteger(delta)) {
    throw new RangeError(`delta must be an integer, got ${delta}`);
  }
  const wallet = loadWallet(storage);
  if (delta === 0) return wallet;
  const next = Math.max(0, (wallet.items[item] ?? 0) + delta);
  const updated: Wallet = {
    coins: wallet.coins,
    items: { ...wallet.items, [item]: next },
  };
  saveWallet(storage, updated);
  return updated;
}
