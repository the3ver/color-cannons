/** Saved player wallet (coins and item counts). Format v1 in localStorage under WALLET_KEY. */
export const WALLET_KEY = 'color-cannons.wallet.v1';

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
        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && isNonNegativeInt(v)) {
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
