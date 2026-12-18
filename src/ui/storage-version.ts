/** Speicherformat-Version. Weicht der gespeicherte Wert ab, verwirft `resetOldStorage` den kompletten alten Stand (Spielstand, Geldbeutel, gesehene Karten, Einstellungen, Tutorial). */
export const STORAGE_VERSION = 2;
export const STORAGE_VERSION_KEY = 'color-cannons.storage';
const PREFIX = 'color-cannons.';

/** Entfernt alle `color-cannons.*`-Einträge, wenn sie aus einer anderen Speicherversion stammen. Gibt true zurück, wenn zurückgesetzt wurde. */
export function resetOldStorage(storage: Storage): boolean {
  try {
    if (storage.getItem(STORAGE_VERSION_KEY) === String(STORAGE_VERSION)) return false;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
    storage.setItem(STORAGE_VERSION_KEY, String(STORAGE_VERSION));
    return true;
  } catch {
    return false;
  }
}
