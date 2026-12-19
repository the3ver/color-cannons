/** Speicherformat-Version. Weicht der gespeicherte Wert ab, verwirft `resetOldStorage` den kompletten alten Stand (Spielstand, Geldbeutel, gesehene Karten, Einstellungen, Tutorial). */
export const STORAGE_VERSION = 2;
export const STORAGE_VERSION_KEY = 'color-cannons.storage';
const PREFIX = 'color-cannons.';

/** Entfernt alle `color-cannons.*`-Einträge, wenn sie aus einer anderen Speicherversion stammen. Gibt true zurück, wenn zurückgesetzt wurde.
 * Wirft der Speicher (Quota, gesperrt): `console.warn`, false, und die Versionsmarke bleibt aus, damit der nächste Start es erneut versucht. */
export function resetOldStorage(storage: Storage): boolean {
  try {
    if (storage.getItem(STORAGE_VERSION_KEY) === String(STORAGE_VERSION)) return false;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    let failed = 0;
    for (const k of keys) {
      try {
        storage.removeItem(k);
      } catch (e) {
        failed++;
        console.warn(`Speicher-Reset: ${k} nicht entfernt`, e);
      }
    }
    if (failed > 0) return false;
    storage.setItem(STORAGE_VERSION_KEY, String(STORAGE_VERSION));
    return true;
  } catch (e) {
    console.warn('Speicher-Reset fehlgeschlagen', e);
    return false;
  }
}
