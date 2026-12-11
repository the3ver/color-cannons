import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Haptics } from '@capacitor/haptics';
import { GameVibrator } from './vibrator';

/** Pause/resume hooks: Capacitor app lifecycle on Android, page visibility in the browser. */
export function onLifecycle(onPause: () => void, onResume: () => void): void {
  if (Capacitor.isNativePlatform()) {
    void App.addListener('appStateChange', ({ isActive }) => (isActive ? onResume() : onPause()));
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? onPause() : onResume()));
}

/** Vibration pattern as a list (navigator.vibrate format: on, off, on, ...). */
export function patternSteps(pattern: number | readonly number[]): number[] {
  return typeof pattern === 'number' ? [pattern] : [...pattern];
}

/** Fallback: one Haptics.vibrate per "on" step, spaced by setTimeout (Haptics sends no usage attributes). */
function hapticsPattern(steps: readonly number[]): void {
  let at = 0;
  steps.forEach((ms, i) => {
    if (i % 2 === 0 && ms > 0) {
      const pulse = () => void Haptics.vibrate({ duration: ms }).catch((e: unknown) => console.warn('haptics', e));
      if (at === 0) pulse();
      else setTimeout(pulse, at);
    }
    at += ms;
  });
}

/**
 * Vibration pattern in ms (navigator.vibrate format: on, off, on, ...).
 * Android: local GameVibrator plugin (whole pattern, explicit usage attributes), Haptics if that is missing or fails.
 * The WebView ignores navigator.vibrate.
 * Browser: Vibration API, skipped without it or before the first user gesture (browser blocks it).
 */
export function vibrate(pattern: number | readonly number[]): void {
  const steps = patternSteps(pattern);
  if (Capacitor.isNativePlatform()) {
    if (!Capacitor.isPluginAvailable('GameVibrator')) {
      hapticsPattern(steps);
      return;
    }
    GameVibrator.vibrate({ pattern: steps }).catch((e: unknown) => {
      console.warn('GameVibrator', e);
      hapticsPattern(steps);
    });
    return;
  }
  if (typeof navigator.vibrate !== 'function') return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate(steps);
}

/** Android back button: returns to the level list instead of closing the app. */
export function onBackButton(handler: () => boolean): void {
  if (!Capacitor.isNativePlatform()) return;
  void App.addListener('backButton', () => {
    if (!handler()) void App.exitApp();
  });
}
