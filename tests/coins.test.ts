import { describe, expect, it } from 'vitest';
import { baseLevelCoins, levelReward } from '../src/core/coins';
import { LEVEL_COUNT } from '../src/core/types';
import { PROGRESS_KEY } from '../src/ui/progress';
import { addCoins, buyItem, changeItemCount, loadWallet, saveWallet, WALLET_KEY, walletInventory } from '../src/ui/wallet';

function memoryStorage(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('levelReward (core)', () => {
  it('computes base B = 20 + 5*min(n,30) + 2*max(0,n-30) and first clear = 5 * B', () => {
    expect(baseLevelCoins(1)).toBe(25);
    expect(baseLevelCoins(30)).toBe(170);
    expect(baseLevelCoins(31)).toBe(172);
    expect(baseLevelCoins(50)).toBe(210);
    expect(baseLevelCoins(100)).toBe(310);
    expect(levelReward(1, 3, true)).toBe(125);
    expect(levelReward(1, 1, true)).toBe(125);
    expect(levelReward(1, 0, true)).toBe(125);
    expect(levelReward(30, 3, true)).toBe(850);
    expect(levelReward(30, 0, true)).toBe(850);
    expect(levelReward(31, 3, true)).toBe(860);
    expect(levelReward(50, 3, true)).toBe(1050);
    expect(levelReward(100, 3, true)).toBe(1550);
    for (let n = 1; n <= LEVEL_COUNT; n++) {
      expect(baseLevelCoins(n)).toBe(20 + 5 * Math.min(n, 30) + 2 * Math.max(0, n - 30));
      expect(levelReward(n, 3, true)).toBe(5 * baseLevelCoins(n));
    }
  });

  it('computes repeat clear = round(B * stars / 3)', () => {
    // Level 1: B = 25 -> 0, 8.33->8, 16.67->17, 25
    expect(levelReward(1, 0, false)).toBe(0);
    expect(levelReward(1, 1, false)).toBe(8);
    expect(levelReward(1, 2, false)).toBe(17);
    expect(levelReward(1, 3, false)).toBe(25);

    // Level 2: B = 30 -> 0, 10, 20, 30
    expect(levelReward(2, 1, false)).toBe(10);
    expect(levelReward(2, 2, false)).toBe(20);
    expect(levelReward(2, 3, false)).toBe(30);

    // Level 3: B = 35 -> 11.67->12, 23.33->23, 35
    expect(levelReward(3, 1, false)).toBe(12);
    expect(levelReward(3, 2, false)).toBe(23);
    expect(levelReward(3, 3, false)).toBe(35);

    // Level 30: B = 170 -> 0, 56.67->57, 113.33->113, 170
    expect(levelReward(30, 0, false)).toBe(0);
    expect(levelReward(30, 1, false)).toBe(57);
    expect(levelReward(30, 2, false)).toBe(113);
    expect(levelReward(30, 3, false)).toBe(170);
  });

  it('rejects invalid levelNumber or stars', () => {
    expect(() => levelReward(0, 3, true)).toThrow(RangeError);
    expect(() => levelReward(-1, 3, true)).toThrow(RangeError);
    expect(() => levelReward(1.5, 3, true)).toThrow(RangeError);
    expect(() => levelReward(NaN, 3, true)).toThrow(RangeError);
    expect(() => levelReward(1, -1, false)).toThrow(RangeError);
    expect(() => levelReward(1, 4, false)).toThrow(RangeError);
    expect(() => levelReward(1, 2.5, false)).toThrow(RangeError);
  });
});

describe('wallet storage', () => {
  it('starts empty when key is missing', () => {
    expect(WALLET_KEY).toBe('color-cannons.wallet.v1');
    expect(loadWallet(memoryStorage())).toEqual({ coins: 0, items: {} });
  });

  it('adds coins, preserves items, and does not touch progress.v1', () => {
    const s = memoryStorage({
      [PROGRESS_KEY]: JSON.stringify({ stars: { 1: 3 } }),
      [WALLET_KEY]: JSON.stringify({ coins: 50, items: { rocket: 2 } }),
    });
    const w = addCoins(s, 125);
    expect(w).toEqual({ coins: 175, items: { rocket: 2 } });
    expect(loadWallet(s)).toEqual({ coins: 175, items: { rocket: 2 } });
    expect(s.getItem(PROGRESS_KEY)).toBe(JSON.stringify({ stars: { 1: 3 } }));
  });

  it('does not write storage when adding 0 coins', () => {
    const s = memoryStorage();
    expect(addCoins(s, 0)).toEqual({ coins: 0, items: {} });
    expect(s.getItem(WALLET_KEY)).toBeNull();
  });

  it('handles corrupt, wrong-typed, or negative values robustly', () => {
    expect(loadWallet(memoryStorage({ [WALLET_KEY]: '{oops' }))).toEqual({ coins: 0, items: {} });
    expect(loadWallet(memoryStorage({ [WALLET_KEY]: 'null' }))).toEqual({ coins: 0, items: {} });
    expect(loadWallet(memoryStorage({ [WALLET_KEY]: '[]' }))).toEqual({ coins: 0, items: {} });
    expect(loadWallet(memoryStorage({ [WALLET_KEY]: '{"coins":-10,"items":null}' }))).toEqual({ coins: 0, items: {} });
    expect(loadWallet(memoryStorage({ [WALLET_KEY]: '{"coins":12.5,"items":["a"]}' }))).toEqual({ coins: 0, items: {} });
    expect(
      loadWallet(
        memoryStorage({
          [WALLET_KEY]: '{"coins":40,"items":{"ok":3,"neg":-1,"flt":1.5,"str":"2"}}',
        }),
      ),
    ).toEqual({ coins: 40, items: { ok: 3 } });
  });

  it('rejects negative or non-integer amounts', () => {
    const s = memoryStorage();
    expect(() => addCoins(s, -5)).toThrow(RangeError);
    expect(() => addCoins(s, 1.5)).toThrow(RangeError);
    expect(() => saveWallet(s, { coins: -1, items: {} })).toThrow(RangeError);
  });

  it('returns empty wallet and does not throw when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadWallet(broken)).toEqual({ coins: 0, items: {} });
    expect(() => saveWallet(broken, { coins: 100, items: {} })).not.toThrow();
    expect(() => addCoins(broken, 125)).not.toThrow();
  });

  it('buys items when coins are sufficient and persists to wallet.v1.items', () => {
    const s = memoryStorage({ [WALLET_KEY]: JSON.stringify({ coins: 1000, items: {} }) });

    const r1 = buyItem(s, 'rocket'); // 180
    expect(r1).toEqual({ ok: true, wallet: { coins: 820, items: { rocket: 1 } } });

    const r2 = buyItem(s, 'turbo'); // 150
    expect(r2).toEqual({ ok: true, wallet: { coins: 670, items: { rocket: 1, turbo: 1 } } });

    const r3 = buyItem(s, 'joker'); // 220
    expect(r3).toEqual({ ok: true, wallet: { coins: 450, items: { rocket: 1, turbo: 1, joker: 1 } } });

    expect(loadWallet(s)).toEqual({ coins: 450, items: { rocket: 1, turbo: 1, joker: 1 } });
  });

  it('rejects purchase without enough coins and leaves storage unchanged', () => {
    const s = memoryStorage({ [WALLET_KEY]: JSON.stringify({ coins: 59, items: { turbo: 1 } }) });

    expect(buyItem(s, 'rocket')).toEqual({ ok: false, wallet: { coins: 59, items: { turbo: 1 } } });
    expect(buyItem(s, 'joker')).toEqual({ ok: false, wallet: { coins: 59, items: { turbo: 1 } } });
    expect(loadWallet(s)).toEqual({ coins: 59, items: { turbo: 1 } });
  });

  it('updates item counts persistently and clamps at 0 without losing coins or other items', () => {
    const s = memoryStorage({ [WALLET_KEY]: JSON.stringify({ coins: 40, items: { rocket: 1, other: 5 } }) });

    expect(changeItemCount(s, 'rocket', 1)).toEqual({ coins: 40, items: { rocket: 2, other: 5 } });
    expect(changeItemCount(s, 'rocket', -1)).toEqual({ coins: 40, items: { rocket: 1, other: 5 } });
    expect(changeItemCount(s, 'turbo', -1)).toEqual({ coins: 40, items: { rocket: 1, turbo: 0, other: 5 } });
    expect(walletInventory(loadWallet(s))).toEqual({ rocket: 1, turbo: 0, joker: 0, recolor: 0, tractor: 0, net: 0, quake: 0 });
  });
});

describe('wallet with retired items', () => {
  it('an old wallet with a decay count loads, ignores decay and writes it away with the next change', () => {
    const s = memoryStorage({ [WALLET_KEY]: JSON.stringify({ coins: 500, items: { rocket: 2, decay: 3, laser: 1 } }) });
    expect(loadWallet(s)).toEqual({ coins: 500, items: { rocket: 2, laser: 1 } });
    expect(walletInventory(loadWallet(s))).toEqual({ rocket: 2, turbo: 0, joker: 0, recolor: 0, tractor: 0, net: 0, quake: 0 });
    buyItem(s, 'turbo');
    expect(s.getItem(WALLET_KEY)).not.toContain('decay');
    expect(JSON.parse(s.getItem(WALLET_KEY)!)).toEqual({ coins: 350, items: { rocket: 2, laser: 1, turbo: 1 } });
  });
});
