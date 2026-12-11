import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { GameVibrator } from '../vibrator';

/** Clearly perceptible test pulse (ms). */
const TEST_MS = 400;

/** Result text for one vibration path: "ok", "ok: <detail>" or the error message. */
export async function outcome(run: () => unknown): Promise<string> {
  try {
    const r = await run();
    if (r === false) return 'abgelehnt (false)';
    if (r && typeof r === 'object' && 'path' in r) return `ok: ${String(r.path)}`;
    return 'ok';
  } catch (e) {
    return `Fehler: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** One line per info field, sorted as reported. */
export function infoLines(info: Record<string, unknown>): string[] {
  return Object.entries(info).map(([k, v]) => `${k}: ${v === null || v === undefined ? '-' : String(v)}`);
}

/**
 * Hints for reading the test results. Nobody can measure on the phone whether it really vibrated,
 * so the panel explains what each combination means; a touch-feedback switch reported as off is named directly.
 */
export function vibrationHints(info?: Record<string, unknown>): string[] {
  const hints: string[] = [];
  if (info?.['setting.haptic_feedback_enabled'] === '0') hints.push('System meldet: Touch-Feedback ist aus.');
  hints.push(
    'GameVibrator Medien spürbar, Haptics nicht: Touch-Feedback ist vermutlich aus; das Spiel nutzt Medien-Vibration.',
    'Auch GameVibrator Medien nicht spürbar: Medien-Vibration einschalten, z. B. Einstellungen > Ton und Vibration > Vibration und Haptik > Medien-Vibration (Menünamen je nach Hersteller anders).',
  );
  return hints;
}

interface TestPath {
  label: string;
  run: () => unknown;
}

const PATHS: TestPath[] = [
  { label: 'GameVibrator Medien', run: () => GameVibrator.vibrate({ pattern: [TEST_MS], usage: 'media' }) },
  { label: 'GameVibrator Alarm', run: () => GameVibrator.vibrate({ pattern: [TEST_MS], usage: 'alarm' }) },
  { label: 'GameVibrator ohne Attribute', run: () => GameVibrator.vibrate({ pattern: [TEST_MS], usage: 'none' }) },
  { label: 'Haptics.vibrate', run: () => Haptics.vibrate({ duration: TEST_MS }) },
  { label: 'Haptics.impact Heavy', run: () => Haptics.impact({ style: ImpactStyle.Heavy }) },
  {
    label: 'navigator.vibrate',
    run: () => {
      if (typeof navigator.vibrate !== 'function') throw new Error('nicht vorhanden');
      return navigator.vibrate([TEST_MS]);
    },
  },
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Diagnostics panel over the level list: platform facts and one button per vibration path. */
export function openVibrationDiagnose(parent: HTMLElement): void {
  const overlay = el('div', 'overlay vib-diag');
  const card = el('div', 'vib-card');
  const native = Capacitor.isNativePlatform();
  const version = document.querySelector('meta[name="app-version"]')?.getAttribute('content') ?? '?';
  const facts = el('pre', 'vib-facts');
  const baseLines = [
    `Version: ${version}`,
    `Plattform: ${native ? 'nativ' : 'nicht nativ'} (${Capacitor.getPlatform()})`,
    `GameVibrator: ${Capacitor.isPluginAvailable('GameVibrator') ? 'verfügbar' : 'fehlt'}`,
    `Haptics: ${Capacitor.isPluginAvailable('Haptics') ? 'verfügbar' : 'fehlt'}`,
  ];
  facts.textContent = [...baseLines, 'info: …'].join('\n');
  const hints = el('ul', 'vib-hints');
  const showInfo = (lines: string[], info?: Record<string, unknown>) => {
    facts.textContent = [...baseLines, ...lines].join('\n');
    hints.replaceChildren(...vibrationHints(info).map((h) => el('li', '', h)));
    overlay.dataset.info = 'done';
  };
  if (native && Capacitor.isPluginAvailable('GameVibrator')) {
    GameVibrator.info().then(
      (info) => showInfo(infoLines(info), info),
      (e: unknown) => showInfo([`info: Fehler: ${e instanceof Error ? e.message : String(e)}`]),
    );
  } else {
    showInfo(['info: nur in der App']);
  }

  const list = el('div', 'vib-paths');
  PATHS.forEach((p, i) => {
    const row = el('div', 'vib-row');
    const b = el('button', 'btn secondary vib-test', p.label);
    b.dataset.path = String(i);
    const result = el('span', 'vib-result', '–');
    b.addEventListener('click', async () => {
      result.textContent = '…';
      result.textContent = await outcome(p.run);
    });
    row.append(b, result);
    list.append(row);
  });

  const close = el('button', 'btn vib-close', 'Schließen');
  close.addEventListener('click', () => overlay.remove());
  card.append(el('h2', '', 'Vibration testen'), facts, list, hints, close);
  overlay.append(card);
  parent.append(overlay);
}
