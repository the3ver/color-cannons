// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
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
});
