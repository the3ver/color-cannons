import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Android WebView ignores navigator.vibrate: on the native platform vibration must go through the Haptics plugin.
const hapticsVibrate = vi.fn(async (_opts: { duration: number }) => {});
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(), exitApp: vi.fn() } }));
vi.mock('@capacitor/haptics', () => ({ Haptics: { vibrate: hapticsVibrate } }));

const { vibrate } = await import('../src/platform');

describe('vibrate on Android', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hapticsVibrate.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('uses the native Haptics plugin for a single pulse', () => {
    vibrate(25);
    expect(hapticsVibrate).toHaveBeenCalledWith({ duration: 25 });
  });

  it('plays a pattern as pulses separated by the pauses', () => {
    vibrate([40, 50, 40]);
    expect(hapticsVibrate.mock.calls).toEqual([[{ duration: 40 }]]);
    vi.advanceTimersByTime(89);
    expect(hapticsVibrate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(hapticsVibrate.mock.calls).toEqual([[{ duration: 40 }], [{ duration: 40 }]]);
  });
});
