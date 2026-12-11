import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Android WebView ignores navigator.vibrate: on the native platform vibration goes through the local
// GameVibrator plugin (usage attributes), with the Haptics plugin as fallback.
const hapticsVibrate = vi.fn(async (_opts: { duration: number }) => {});
const gameVibrate = vi.fn(async (_opts: { pattern: number[] }) => ({ path: 'test' }));
const available = { GameVibrator: true };
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    isPluginAvailable: (name: string) => available[name as keyof typeof available] ?? false,
  },
  registerPlugin: () => ({ vibrate: gameVibrate, info: vi.fn() }),
}));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(), exitApp: vi.fn() } }));
vi.mock('@capacitor/haptics', () => ({ Haptics: { vibrate: hapticsVibrate } }));

const { vibrate, patternSteps } = await import('../src/platform');

const flush = () => new Promise<void>((r) => queueMicrotask(r)).then(() => Promise.resolve());

describe('vibrate on Android', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hapticsVibrate.mockClear();
    gameVibrate.mockReset();
    gameVibrate.mockResolvedValue({ path: 'test' });
    available.GameVibrator = true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('prefers the local GameVibrator plugin for a single pulse', () => {
    vibrate(25);
    expect(gameVibrate).toHaveBeenCalledWith({ pattern: [25] });
    expect(hapticsVibrate).not.toHaveBeenCalled();
  });

  it('passes the whole pattern in one native call', () => {
    vibrate([40, 50, 40]);
    vi.advanceTimersByTime(1000);
    expect(gameVibrate.mock.calls).toEqual([[{ pattern: [40, 50, 40] }]]);
    expect(hapticsVibrate).not.toHaveBeenCalled();
  });

  it('falls back to Haptics pulses when GameVibrator rejects, and warns', async () => {
    gameVibrate.mockRejectedValue(new Error('no vibrator'));
    vibrate([40, 50, 40]);
    await flush();
    expect(console.warn).toHaveBeenCalledWith('GameVibrator', expect.any(Error));
    expect(hapticsVibrate.mock.calls).toEqual([[{ duration: 40 }]]);
    vi.advanceTimersByTime(90);
    expect(hapticsVibrate.mock.calls).toEqual([[{ duration: 40 }], [{ duration: 40 }]]);
  });

  it('uses Haptics pulses separated by the pauses when GameVibrator is unavailable', () => {
    available.GameVibrator = false;
    vibrate([40, 50, 40]);
    expect(gameVibrate).not.toHaveBeenCalled();
    expect(hapticsVibrate.mock.calls).toEqual([[{ duration: 40 }]]);
    vi.advanceTimersByTime(89);
    expect(hapticsVibrate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(hapticsVibrate.mock.calls).toEqual([[{ duration: 40 }], [{ duration: 40 }]]);
  });
});

describe('patternSteps', () => {
  it('turns a number into a one-step pattern and copies arrays', () => {
    expect(patternSteps(25)).toEqual([25]);
    const p = [1, 2, 3] as const;
    expect(patternSteps(p)).toEqual([1, 2, 3]);
    expect(patternSteps(p)).not.toBe(p);
  });
});
