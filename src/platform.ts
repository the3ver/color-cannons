import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

/** Pause/resume hooks: Capacitor app lifecycle on Android, page visibility in the browser. */
export function onLifecycle(onPause: () => void, onResume: () => void): void {
  if (Capacitor.isNativePlatform()) {
    void App.addListener('appStateChange', ({ isActive }) => (isActive ? onResume() : onPause()));
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? onPause() : onResume()));
}

/** Short vibration; skipped without Vibration API or before the first user gesture (browser blocks it). */
export function vibrate(pattern: number | readonly number[]): void {
  if (typeof navigator.vibrate !== 'function') return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate(typeof pattern === 'number' ? pattern : [...pattern]);
}

/** Android back button: returns to the level list instead of closing the app. */
export function onBackButton(handler: () => boolean): void {
  if (!Capacitor.isNativePlatform()) return;
  void App.addListener('backButton', () => {
    if (!handler()) void App.exitApp();
  });
}
