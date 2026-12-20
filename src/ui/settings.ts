/** Saved user settings. Format v1 in localStorage under SETTINGS_KEY. */
export const SETTINGS_KEY = 'color-cannons.settings.v1';

export interface Settings {
  sound: boolean;
  vibration: boolean;
  perf: boolean;
  colorSymbols: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  sound: true,
  vibration: true,
  perf: false,
  colorSymbols: true,
};

export function loadSettings(storage: Pick<Storage, 'getItem'>): Settings {
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS };
    }
    const rec = parsed as Record<string, unknown>;
    return {
      sound: typeof rec.sound === 'boolean' ? rec.sound : DEFAULT_SETTINGS.sound,
      vibration: typeof rec.vibration === 'boolean' ? rec.vibration : DEFAULT_SETTINGS.vibration,
      perf: typeof rec.perf === 'boolean' ? rec.perf : DEFAULT_SETTINGS.perf,
      colorSymbols: typeof rec.colorSymbols === 'boolean' ? rec.colorSymbols : DEFAULT_SETTINGS.colorSymbols,
    };
  } catch (err) {
    console.warn('settings unreadable, using defaults', err);
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage: Pick<Storage, 'setItem'>, settings: Settings): void {
  try {
    storage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        sound: Boolean(settings.sound),
        vibration: Boolean(settings.vibration),
        perf: Boolean(settings.perf),
        colorSymbols: Boolean(settings.colorSymbols),
      }),
    );
  } catch (err) {
    // Full or blocked storage must not break toggling; settings stay active for this session.
    console.warn('settings not saved', err);
  }
}
