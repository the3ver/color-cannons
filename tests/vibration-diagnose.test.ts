import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, isPluginAvailable: () => false, getPlatform: () => 'web' },
  registerPlugin: () => ({}),
}));
vi.mock('@capacitor/haptics', () => ({ Haptics: {}, ImpactStyle: { Heavy: 'HEAVY' } }));

const { outcome, infoLines, vibrationHints } = await import('../src/ui/vibration-diagnose');

describe('outcome', () => {
  it('reports ok, the native path, a refused vibration and errors', async () => {
    expect(await outcome(async () => undefined)).toBe('ok');
    expect(await outcome(() => true)).toBe('ok');
    expect(await outcome(async () => ({ path: 'api34 VibrationAttributes media' }))).toBe(
      'ok: api34 VibrationAttributes media',
    );
    expect(await outcome(() => false)).toBe('abgelehnt (false)');
    expect(await outcome(async () => Promise.reject(new Error('not implemented')))).toBe('Fehler: not implemented');
    expect(
      await outcome(() => {
        throw 'boom';
      }),
    ).toBe('Fehler: boom');
  });
});

describe('infoLines', () => {
  it('prints one line per field, missing values as -', () => {
    expect(infoLines({ sdkInt: 34, hasVibrator: true, 'setting.vibrate_on': null })).toEqual([
      'sdkInt: 34',
      'hasVibrator: true',
      'setting.vibrate_on: -',
    ]);
  });
});

describe('vibrationHints', () => {
  it('always explains touch feedback versus media vibration with an example menu path', () => {
    const h = vibrationHints().join('\n');
    expect(h).toContain('Touch-Feedback ist vermutlich aus; das Spiel nutzt Medien-Vibration');
    expect(h).toContain('z. B. Einstellungen > Ton und Vibration > Vibration und Haptik > Medien-Vibration');
  });

  it('names a touch feedback switch reported as off', () => {
    expect(vibrationHints({ 'setting.haptic_feedback_enabled': '0' })[0]).toBe('System meldet: Touch-Feedback ist aus.');
    expect(vibrationHints({ 'setting.haptic_feedback_enabled': '1' })[0]).not.toContain('System meldet');
  });
});
