import { describe, expect, it } from 'vitest';
import { LEVEL_SPECS, getLevel } from '../src/levels/index';
import { worldForLevel, WORLDS } from '../src/levels/worlds';
import { createGame } from '../src/core/game';
import { mechanicsOf } from '../src/ui/mechanics';

/** Einführungs-Zeitplan (Beschluss 2026-12-23): Level -> Mechanik, die dort erstmals vorkommt. */
const EXPECTED_INTRO: Readonly<Record<number, string>> = {
  4: 'puzzle',
  8: 'color-combo',
  13: 'pinata',
  15: 'coin-chain',
  18: 'sixth-color',
  26: 'time-cube',
  27: 'lock-stone',
  31: 'locked-column',
  39: 'treasure',
  52: 'two-stage',
  56: 'niche-tilt',
  60: 'resonance',
  76: 'rocket-cube',
  77: 'drill',
  81: 'chain-rockets',
  103: 'clam',
  105: 'hidden-back-row',
  128: 'shield',
  130: 'three-slots',
};

/** Jede Mechanik gehört genau einer Welt (Beschluss Frank 2026-12-23). */
const WORLD_MECHANICS: Readonly<Record<number, readonly string[]>> = {
  1: ['color-combo', 'pinata'],
  2: ['lock-stone', 'locked-column'],
  3: ['two-stage', 'niche-tilt', 'resonance'],
  4: ['rocket-cube', 'drill', 'chain-rockets'],
  5: ['clam', 'hidden-back-row'],
  6: ['shield', 'three-slots'],
};

/** Regeln, die in jeder Welt vorkommen dürfen. */
const EVERYWHERE: readonly string[] = ['puzzle', 'sixth-color', 'coin-chain', 'time-cube', 'treasure'];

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

  it('jede Mechanik kommt nur in ihrer Welt vor', () => {
    const bad: string[] = [];
    for (const spec of LEVEL_SPECS) {
      const world = worldForLevel(spec.id).id;
      const allowed = [...EVERYWHERE, ...WORLD_MECHANICS[world]!];
      for (const f of featuresOf(spec.id)) if (!allowed.includes(f)) bad.push(`L${spec.id} (Welt ${world}): ${f}`);
    }
    expect(bad).toEqual([]);
  });

  it('jede Welt nutzt jede ihrer Mechaniken in mindestens 2 Leveln', () => {
    for (const world of WORLDS) {
      const used = LEVEL_SPECS.filter((s) => s.id >= world.start && s.id <= world.end).flatMap((s) => featuresOf(s.id));
      for (const id of WORLD_MECHANICS[world.id]!) {
        expect(used.filter((f) => f === id).length, `Welt ${world.id}: ${id}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('jedes normale Level der Vulkanwelt hat genau 1 Raketen-Würfel, alle anderen Welten keinen', () => {
    for (const spec of LEVEL_SPECS) {
      if (spec.kind === 'bonus') continue;
      const cells = createGame(getLevel(spec.id)!).marks.rocket.size;
      expect(cells, `L${spec.id}`).toBe(worldForLevel(spec.id).id === 4 ? 1 : 0);
    }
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
