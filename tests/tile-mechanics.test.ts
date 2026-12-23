import { describe, expect, it } from 'vitest';
import type { GameMode } from '../src/core/game';
import { LEVEL_SPECS, getLevel } from '../src/levels/index';
import { previewLevel } from '../src/levels/generator';
import { SPECIAL_LEVEL_SPECS, getSpecialLevel } from '../src/levels/special';
import { MECHANICS, isHighlighted, mechanicsOf } from '../src/ui/mechanics';
import { TILE_MAX_ICONS, tileMechanics } from '../src/ui/tile-mechanics';

const ids = (r: ReturnType<typeof tileMechanics>) => r.shown.map((t) => t.def.id);
const spec = (id: number) => LEVEL_SPECS.find((s) => s.id === id)!;
const modeOf = (kind?: string): GameMode => (kind === 'bonus' ? 'bonus' : 'normal');

describe('previewLevel (cheap stand-in for the list)', () => {
  it('yields the same mechanics as the generated level for levels 1..LEVEL_COUNT and special levels', () => {
    for (const s of LEVEL_SPECS) {
      const real = mechanicsOf(getLevel(s.id)!, modeOf(s.kind)).map((m) => m.id);
      const preview = mechanicsOf(previewLevel(s), modeOf(s.kind)).map((m) => m.id);
      expect(preview, `level ${s.id}`).toEqual(real);
    }
    for (const s of SPECIAL_LEVEL_SPECS) {
      const real = mechanicsOf(getSpecialLevel(s.slug).level, s.mode).map((m) => m.id);
      const preview = mechanicsOf(previewLevel(s.levelSpec), s.mode).map((m) => m.id);
      expect(preview, s.slug).toEqual(real);
    }
  });
});

describe('tileMechanics', () => {
  it('level without mechanics shows nothing', () => {
    const r = tileMechanics(spec(1), 'normal', new Set());
    expect(r.shown).toEqual([]);
    expect(r.more).toBe(0);
  });

  it('keeps registry order and marks unseen ones as new, seen ones as known', () => {
    const r = tileMechanics(spec(48), 'normal', new Set(['lock-stone', 'locked-column']));
    expect(ids(r)).toEqual(['lock-stone', 'locked-column']);
    expect(r.shown.map((t) => t.isNew)).toEqual([false, false]);
    expect(r.more).toBe(0);
  });

  it('unseen mechanics come first, known ones last, so new symbols never hide behind "+N"', () => {
    const r = tileMechanics(spec(81), 'bonus', new Set(['bonus-coins', 'coin-chain']));
    expect(r.shown.map((t) => t.isNew)).toEqual([...r.shown.map((t) => t.isNew)].sort((a, b) => Number(b) - Number(a)));
    expect(r.shown[0]!.isNew).toBe(true);
    const all = mechanicsOf(previewLevel(spec(81)), 'bonus');
    const newOnes = all.filter((m) => isHighlighted(m, new Set(['bonus-coins', 'coin-chain'])));
    expect(r.shown.filter((t) => t.isNew).map((t) => t.def.id)).toEqual(newOnes.slice(0, TILE_MAX_ICONS).map((m) => m.id));
  });

  it('a level with clams shows the clam symbol as new (Kunstlevel until PR C2)', () => {
    const s = spec(40);
    const r = tileMechanics({ ...s, mechanics: { ...s.mechanics, clams: true } }, 'normal', new Set());
    expect(r.shown.find((t) => t.def.id === 'clam')?.isNew).toBe(true);
  });

  it('rocket-cube is never highlighted (registry flag), the other mechanics are', () => {
    expect(MECHANICS.filter((m) => !isHighlighted(m, new Set())).map((m) => m.id)).toEqual(['rocket-cube']);
  });

  it('empty seen, tiles 1..30: tiles with only rocket-cube carry no highlight, level 27 does, count bounded by the registry', () => {
    const expected = LEVEL_SPECS.filter((s) => s.id <= 30)
      .filter((s) => mechanicsOf(getLevel(s.id)!, modeOf(s.kind)).some((m) => isHighlighted(m, new Set())))
      .map((s) => s.id);
    const lit = LEVEL_SPECS.filter((s) => s.id <= 30)
      .filter((s) => tileMechanics(s, modeOf(s.kind), new Set()).shown.some((t) => t.isNew))
      .map((s) => s.id);
    expect(lit).toEqual(expected);
    expect(lit).toContain(27);
    expect(lit).not.toContain(3);
    expect(lit.length).toBeLessThan(30);
  });

  it('shows at most 3 and counts the rest as +N', () => {
    const r = tileMechanics(spec(81), 'bonus', new Set());
    expect(r.shown).toHaveLength(TILE_MAX_ICONS);
    expect(ids(r)).toEqual(['bonus-coins', 'coin-chain', 'time-cube']);
    expect(r.more).toBe(2);
  });

  it('"*" means everything is known', () => {
    const r = tileMechanics(spec(81), 'bonus', new Set(['*']));
    expect(r.shown.every((t) => !t.isNew)).toBe(true);
  });

  it('works for special levels by mode', () => {
    const s = SPECIAL_LEVEL_SPECS.find((x) => x.slug === 'rockets-only')!;
    const r = tileMechanics(s.levelSpec, s.mode, new Set());
    expect(ids(r)).toContain('rockets-only');
  });
});
