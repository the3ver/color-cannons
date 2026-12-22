import type { GameEvent } from '../core/game';

/** A short hint shown when a mechanic fires. `key` groups repeats for the throttle. */
export interface MechanicToast {
  readonly key: string;
  readonly text: string;
  /** Minimum ticks before this key may show again; default TOAST_KEY_GAP_TICKS. */
  readonly keyGapTicks?: number;
}

/**
 * Text for a game event that deserves a hint, or null. Frequent events (plain hits, stage hits)
 * and ones with their own display (time bonus toast, endspurt/combo banner) give none.
 */
export function toastForEvent(e: GameEvent): MechanicToast | null {
  switch (e.type) {
    case 'resonance':
      return { key: 'resonance', text: 'Resonanz!' };
    case 'drill':
      return { key: 'drill', text: 'Bohrer!' };
    case 'iceBreak':
      return { key: 'ice', text: 'Eis gebrochen' };
    case 'unlock':
      return { key: 'unlock', text: 'Aufgeschlossen!' };
    case 'clamOpen':
      return { key: 'clam', text: 'Muschel offen!', keyGapTicks: CLAM_TOAST_GAP_TICKS };
    case 'shieldDown':
      return { key: 'shield', text: 'Kraftfeld aus!' };
    case 'columnUnlock':
      return { key: 'column', text: 'Spalte frei!' };
    case 'colorCombo':
      return { key: 'combo', text: `Combo ×${e.count}` };
    case 'sandstormStart':
      return { key: 'sandstorm', text: 'Sandsturm!' };
    case 'coinFound':
      if (e.treasure) return { key: 'treasure', text: 'Schatz!' };
      if ((e.multiplier ?? 1) > 1) return { key: 'chain', text: `Kette ×${e.multiplier}!` };
      return null;
    default:
      return null;
  }
}

/** Ticks a toast stays visible. */
export const TOAST_SHOW_TICKS = 84;
/** Minimum ticks between any two toasts. */
export const TOAST_GAP_TICKS = 48;
/** Minimum ticks before the same key may show again. */
export const TOAST_KEY_GAP_TICKS = 180;

/** Clams open every few seconds somewhere on the shape: their toast repeats much more rarely. */
export const CLAM_TOAST_GAP_TICKS = 20 * 60;

/** Decides whether a toast may show now (simulation ticks, so pause and speed factors behave). */
export class ToastThrottle {
  private lastAny = -Infinity;
  private readonly lastByKey = new Map<string, number>();

  allow(key: string, tick: number, keyGapTicks = TOAST_KEY_GAP_TICKS): boolean {
    if (tick < this.lastAny + TOAST_GAP_TICKS) return false;
    const last = this.lastByKey.get(key);
    if (last !== undefined && tick < last + keyGapTicks) return false;
    this.lastAny = tick;
    this.lastByKey.set(key, tick);
    return true;
  }

  reset(): void {
    this.lastAny = -Infinity;
    this.lastByKey.clear();
  }
}
