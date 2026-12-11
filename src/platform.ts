import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Haptics } from '@capacitor/haptics';

/** Pause/resume hooks: Capacitor app lifecycle on Android, page visibility in the browser. */
export function onLifecycle(onPause: () => void, onResume: () => void): void {
  if (Capacitor.isNativePlatform()) {
    void App.addListener('appStateChange', ({ isActive }) => (isActive ? onResume() : onPause()));
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? onPause() : onResume()));
}

/**
 * Vibration pattern in ms (navigator.vibrate format: on, off, on, ...).
 * Android: native Haptics plugin, because the WebView ignores navigator.vibrate.
 * Browser: Vibration API, skipped without it or before the first user gesture (browser blocks it).
 */
export function vibrate(pattern: number | readonly number[]): void {
  const steps = typeof pattern === 'number' ? [pattern] : pattern;
  if (Capacitor.isNativePlatform()) {
    let at = 0;
    steps.forEach((ms, i) => {
      if (i % 2 === 0 && ms > 0) {
        const pulse = () => void Haptics.vibrate({ duration: ms }).catch((e: unknown) => console.warn('haptics', e));
        if (at === 0) pulse();
        else setTimeout(pulse, at);
      }
      at += ms;
    });
    return;
  }
  if (typeof navigator.vibrate !== 'function') return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate([...steps]);
}

/** Android back button: returns to the level list instead of closing the app. */
export function onBackButton(handler: () => boolean): void {
  if (!Capacitor.isNativePlatform()) return;
  void App.addListener('backButton', () => {
    if (!handler()) void App.exitApp();
  });
}
