import { describe, expect, it } from 'vitest';
import type { GameMode } from '../src/core/game';
import { LEVEL_SPECS, getLevel } from '../src/levels/index';
import { previewLevel } from '../src/levels/generator';
import { SPECIAL_LEVEL_SPECS, getSpecialLevel } from '../src/levels/special';
import { mechanicsOf } from '../src/ui/mechanics';
import { TILE_MAX_ICONS, tileMechanics } from '../src/ui/tile-mechanics';

const ids = (r: ReturnType<typeof tileMechanics>) => r.shown.map((t) => t.def.id);
const spec = (id: number) => LEVEL_SPECS.find((s) => s.id === id)!;
const modeOf = (kind?: string): GameMode => (kind === 'bonus' ? 'bonus' : 'normal');

describe('previewLevel (cheap stand-in for the list)', () => {
  it('yields the same mechanics as the generated level for levels 1..100 and special levels', () => {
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
    const r = tileMechanics(spec(10), 'normal', new Set(['lock-stone']));
    expect(ids(r)).toEqual(['lock-stone', 'rocket-cube']);
    expect(r.shown.map((t) => t.isNew)).toEqual([false, true]);
    expect(r.more).toBe(0);
  });

  it('shows at most 3 and counts the rest as +N', () => {
    const r = tileMechanics(spec(85), 'bonus', new Set());
    expect(r.shown).toHaveLength(TILE_MAX_ICONS);
    expect(ids(r)).toEqual(['bonus-coins', 'coin-chain', 'time-cube']);
    expect(r.more).toBe(2);
  });

  it('"*" means everything is known', () => {
    const r = tileMechanics(spec(85), 'bonus', new Set(['*']));
    expect(r.shown.every((t) => !t.isNew)).toBe(true);
  });

  it('works for special levels by mode', () => {
    const s = SPECIAL_LEVEL_SPECS.find((x) => x.slug === 'rockets-only')!;
    const r = tileMechanics(s.levelSpec, s.mode, new Set());
    expect(ids(r)).toContain('rockets-only');
  });
});
