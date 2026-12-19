// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROGRESS_KEY } from '../src/ui/progress';
import { SEEN_KEY } from '../src/ui/seen';
import { resetOldStorage, STORAGE_VERSION, STORAGE_VERSION_KEY } from '../src/ui/storage-version';
import { WALLET_KEY } from '../src/ui/wallet';

describe('Speicherformat-Version', () => {
  beforeEach(() => localStorage.clear());

  it('verwirft den alten Stand ohne Versionsmarke komplett', () => {
    localStorage.setItem(PROGRESS_KEY, '{"1":{"stars":3}}');
    localStorage.setItem(WALLET_KEY, '{"coins":500,"items":{}}');
    localStorage.setItem(SEEN_KEY, '["lock-stone"]');
    localStorage.setItem('fremd', 'bleibt');
    expect(resetOldStorage(localStorage)).toBe(true);
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
    expect(localStorage.getItem(WALLET_KEY)).toBeNull();
    expect(localStorage.getItem(SEEN_KEY)).toBeNull();
    expect(localStorage.getItem('fremd')).toBe('bleibt');
    expect(localStorage.getItem(STORAGE_VERSION_KEY)).toBe(String(STORAGE_VERSION));
  });

  it('verwirft auch einen Stand mit älterer Version', () => {
    localStorage.setItem(STORAGE_VERSION_KEY, String(STORAGE_VERSION - 1));
    localStorage.setItem(PROGRESS_KEY, '{"1":{"stars":3}}');
    expect(resetOldStorage(localStorage)).toBe(true);
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
  });

  it('lässt einen Stand der aktuellen Version unberührt', () => {
    localStorage.setItem(STORAGE_VERSION_KEY, String(STORAGE_VERSION));
    localStorage.setItem(PROGRESS_KEY, '{"1":{"stars":3}}');
    expect(resetOldStorage(localStorage)).toBe(false);
    expect(localStorage.getItem(PROGRESS_KEY)).toBe('{"1":{"stars":3}}');
  });

  describe('Speicher wirft', () => {
    const stub = (throwOn: 'setItem' | 'removeItem'): Storage => {
      const real = localStorage;
      return {
        get length() {
          return real.length;
        },
        key: (i) => real.key(i),
        getItem: (k) => real.getItem(k),
        setItem: (k, v) => {
          if (throwOn === 'setItem') throw new DOMException('quota', 'QuotaExceededError');
          real.setItem(k, v);
        },
        removeItem: (k) => {
          if (throwOn === 'removeItem') throw new DOMException('gesperrt', 'SecurityError');
          real.removeItem(k);
        },
        clear: () => real.clear(),
      };
    };
    afterEach(() => vi.restoreAllMocks());

    it('removeItem wirft: warnt, setzt keine Versionsmarke, damit der nächste Start es erneut versucht', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      localStorage.setItem(PROGRESS_KEY, '{"1":{"stars":3}}');
      expect(resetOldStorage(stub('removeItem'))).toBe(false);
      expect(warn).toHaveBeenCalled();
      expect(localStorage.getItem(STORAGE_VERSION_KEY)).toBeNull();
    });

    it('setItem wirft: warnt und meldet false, obwohl der alte Stand schon weg ist', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      localStorage.setItem(PROGRESS_KEY, '{"1":{"stars":3}}');
      expect(resetOldStorage(stub('setItem'))).toBe(false);
      expect(warn).toHaveBeenCalled();
      expect(localStorage.getItem(STORAGE_VERSION_KEY)).toBeNull();
    });
  });
});
