import { afterEach, describe, expect, it, vi } from 'vitest';

const isNative = vi.fn(() => false);
const isPluginAvailable = vi.fn(() => false);
const getPlatform = vi.fn(() => 'web');
const infoMock = vi.fn<() => Promise<Record<string, unknown>>>();

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: isNative, isPluginAvailable, getPlatform },
  registerPlugin: () => ({ info: infoMock }),
}));
vi.mock('@capacitor/haptics', () => ({ Haptics: {}, ImpactStyle: { Heavy: 'HEAVY' } }));

const { outcome, infoLines, vibrationHints, openVibrationDiagnose } = await import('../src/ui/vibration-diagnose');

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

interface FakeEl {
  tag: string;
  className: string;
  textContent: string;
  dataset: Record<string, string>;
  children: FakeEl[];
  append: (...nodes: FakeEl[]) => void;
  replaceChildren: (...nodes: FakeEl[]) => void;
  addEventListener: () => void;
  remove: () => void;
}

function fakeEl(tag: string): FakeEl {
  const node: FakeEl = {
    tag,
    className: '',
    textContent: '',
    dataset: {},
    children: [],
    append: (...nodes) => {
      node.children.push(...nodes);
    },
    replaceChildren: (...nodes) => {
      node.children = [...nodes];
    },
    addEventListener: () => {},
    remove: () => {},
  };
  return node;
}

function findByClass(root: FakeEl, cls: string): FakeEl | undefined {
  if (root.className.split(' ').includes(cls)) return root;
  for (const child of root.children) {
    const found = findByClass(child, cls);
    if (found) return found;
  }
  return undefined;
}

describe('openVibrationDiagnose', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    isNative.mockReturnValue(false);
    isPluginAvailable.mockReturnValue(false);
    getPlatform.mockReturnValue('web');
    infoMock.mockReset();
  });

  it('preserves literal $& in native info values without regex replacement artifacts', async () => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => fakeEl(tag),
      querySelector: () => ({ getAttribute: () => '0.1.16' }),
    });
    isNative.mockReturnValue(true);
    isPluginAvailable.mockReturnValue(true);
    getPlatform.mockReturnValue('android');
    infoMock.mockResolvedValue({ model: 'Test $& Phone' });

    const parent = fakeEl('div');
    openVibrationDiagnose(parent as unknown as HTMLElement);
    await Promise.resolve();
    await Promise.resolve();

    const facts = findByClass(parent, 'vib-facts');
    expect(facts?.textContent).toContain('model: Test $& Phone');
    expect(facts?.textContent).not.toContain('info: …');
  });
});
