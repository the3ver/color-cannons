import { describe, expect, it } from 'vitest';
import { LEVEL_SPECS, getLevel } from '../src/levels/index';
import { mechanicsOf } from '../src/ui/mechanics';

/** Einführungs-Zeitplan (Beschluss 2026-12-18): Level -> Mechanik, die dort erstmals vorkommt. */
const EXPECTED_INTRO: Readonly<Record<number, string>> = {
  3: 'rocket-cube',
  4: 'puzzle',
  8: 'color-combo',
  13: 'pinata',
  15: 'coin-chain',
  18: 'sixth-color',
  26: 'time-cube',
  27: 'lock-stone',
  31: 'locked-column',
  35: 'three-slots',
  39: 'treasure',
  52: 'two-stage',
  56: 'niche-tilt',
  60: 'resonance',
  64: 'hidden-back-row',
  77: 'drill',
  81: 'chain-rockets',
  103: 'clam',
  128: 'shield',
};

/** Mechanik-Ids je Level. `bonus-coins` ist die Rahmenkarte der Bonus-Art und zählt nicht, `puzzle` und `sixth-color` haben keine Karte. */
function featuresOf(id: number): string[] {
  const spec = LEVEL_SPECS[id - 1]!;
  const level = getLevel(id)!;
  const ids = mechanicsOf(level, spec.kind === 'bonus' ? 'bonus' : 'normal')
    .map((m) => m.id)
    .filter((m) => m !== 'bonus-coins');
  if (spec.kind === 'puzzle') ids.push('puzzle');
  if (spec.colors >= 6) ids.push('sixth-color');
  return ids;
}

function introductions(): Map<number, string[]> {
  const seen = new Set<string>();
  const out = new Map<number, string[]>();
  for (const spec of LEVEL_SPECS) {
    const fresh = featuresOf(spec.id).filter((f) => !seen.has(f));
    for (const f of fresh) seen.add(f);
    out.set(spec.id, fresh);
  }
  return out;
}

describe('Mechanik-Zeitplan', () => {
  const intro = introductions();

  it('höchstens 1 neue Mechanik je Level', () => {
    const bad = [...intro].filter(([, f]) => f.length > 1).map(([id, f]) => `${id}: ${f.join('+')}`);
    expect(bad).toEqual([]);
  });

  it('neue Mechanik nie zusammen mit Größensprung (> 50 % Würfel)', () => {
    const bad: string[] = [];
    for (const [id, fresh] of intro) {
      if (fresh.length === 0 || id === 1) continue;
      const prev = getLevel(id - 1)!.voxels.length;
      const now = getLevel(id)!.voxels.length;
      if (now > prev * 1.5) bad.push(`${id}: ${prev} -> ${now}`);
    }
    expect(bad).toEqual([]);
  });

  it('die 6. Farbe kommt erstmals in Level 18, sonst nichts Neues', () => {
    expect(LEVEL_SPECS.findIndex((s) => s.colors >= 6) + 1).toBe(18);
    expect(intro.get(18)).toEqual(['sixth-color']);
  });

  it('Einführungen liegen exakt auf dem Zeitplan', () => {
    const actual: Record<number, string> = {};
    for (const [id, fresh] of intro) if (fresh[0]) actual[id] = fresh[0];
    expect(actual).toEqual(EXPECTED_INTRO);
  });

  it('erstes Bonus-Level hat nur Münz-Kette, Zeit-Würfel erst im nächsten', () => {
    const bonus = LEVEL_SPECS.filter((s) => s.kind === 'bonus');
    expect(bonus[0]!.mechanics?.coinChain).toBe(true);
    expect(bonus[0]!.mechanics?.marks).not.toContain('time');
    expect(bonus[1]!.mechanics?.marks).toContain('time');
  });

  it('kombiniert Kraftfeld (shields) nie mit gesperrter Spalte (lockedColumn)', () => {
    const bad = LEVEL_SPECS.filter((s) => s.mechanics?.shields && s.mechanics?.lockedColumn).map((s) => s.id);
    expect(bad).toEqual([]);
  });
});
