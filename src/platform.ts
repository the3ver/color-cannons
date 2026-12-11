import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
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

let vibrationEnabled = true;

/** Enable or disable all vibrations triggered through vibrate(). */
export function setVibrationEnabled(enabled: boolean): void {
  vibrationEnabled = Boolean(enabled);
}

export function isVibrationEnabled(): boolean {
  return vibrationEnabled;
}

/**
 * Vibration pattern in ms (navigator.vibrate format: on, off, on, ...).
 * Android: local GameVibrator plugin (whole pattern, USAGE_MEDIA / USAGE_GAME attributes).
 * The WebView ignores navigator.vibrate.
 * Browser: Vibration API, skipped without it or before the first user gesture (browser blocks it).
 */
export function vibrate(pattern: number | readonly number[]): void {
  if (!vibrationEnabled) return;
  const steps = patternSteps(pattern);
  if (Capacitor.isNativePlatform()) {
    if (!Capacitor.isPluginAvailable('GameVibrator')) {
      console.warn('GameVibrator unavailable');
      return;
    }
    GameVibrator.vibrate({ pattern: steps }).catch((e: unknown) => {
      console.warn('GameVibrator', e);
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
